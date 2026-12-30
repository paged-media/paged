/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! The data a `paged script --source` run reads as `paged.data.*` (PM-0015).

use anyhow::{anyhow, Context, Result};
use data_session::core::DataSession;
use serde_json::{json, Value};

use super::{clock_day, format_of, held, parse_source, Session};

/// The data a `paged script` run reads as `paged.data.*` (PM-0015): the
/// document's recipe, its sources imported from `--source` files and else
/// from those the document carries, its queries run through the guard.
pub struct ScriptDataSession {
    data: DataSession,
    /// What each of the recipe's queries did when the run began.
    runs: Vec<data_session::core::QueryRun>,
}

/// Build the run's data from the document's binding labels and `--source`
/// files, as `apply` does. A `--source` the recipe does not declare is
/// imported under its id by the file's extension, so a script can read a
/// file into a document that binds nothing yet. `None` when there is
/// neither a label nor a `--source`: the run gets no data door.
pub fn script_data(session: &mut Session, sources: &[String]) -> Result<Option<ScriptDataSession>> {
    let document = held::Document::read(session)?;
    let from_elements = document.recipe.from_elements;
    let mut open = document.open(session, clock_day())?;
    let payload = open.held.data.payload();
    let labelled = from_elements > 0
        || !payload.sources.is_empty()
        || !payload.queries.is_empty()
        || !payload.bindings.is_empty();
    if !labelled && sources.is_empty() {
        return Ok(None);
    }
    let mut given = Vec::new();
    let declared = open.recipe.payload["sources"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for spec in sources {
        let (id, file) = parse_source(spec)?;
        let source = declared
            .iter()
            .find(|s| s.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .cloned()
            .unwrap_or(Value::Null);
        let bytes = std::fs::read(&file).with_context(|| format!("read {}", file.display()))?;
        let format = format_of(&source, &file.to_string_lossy())?;
        let data = &mut open.held.data;
        data.store_import(&id, format, &bytes, None)
            .map_err(|e| anyhow!("import {id}: {e}"))?;
        given.push(id);
    }
    open.held
        .import_stored(&|path| held::part(session.model().ok()?, path), &given);
    let mut data = open.held.data;
    let runs = data.refresh_queries();
    Ok(Some(ScriptDataSession { data, runs }))
}

impl paged_script::ScriptData for ScriptDataSession {
    fn tables(&mut self) -> Result<Value, String> {
        let tables = self.data.store_tables().map_err(|e| e.to_string())?;
        let payload = self.data.payload();
        let sources: Vec<Value> = payload
            .sources
            .iter()
            .map(|s| {
                let id = s.id.as_str();
                json!({ "id": id, "imported": tables.iter().any(|t| t == id) })
            })
            .collect();
        let queries: Vec<Value> = payload
            .queries
            .iter()
            .map(|q| {
                let mut row = json!({
                    "id": q.id.as_str(),
                    "sql": q.sql,
                    "rowCount": self.data.query_record_count(&q.id),
                });
                if let Some(Err(e)) = self
                    .runs
                    .iter()
                    .find(|r| r.query == q.id)
                    .map(|r| &r.outcome)
                {
                    row["error"] = json!(e);
                }
                row
            })
            .collect();
        Ok(json!({ "sources": sources, "queries": queries, "tables": tables }))
    }

    fn records(
        &mut self,
        table: &str,
        offset: usize,
        limit: Option<usize>,
    ) -> Result<Value, String> {
        self.data
            .store_records(table, offset, limit)
            .map_err(|e| e.to_string())
    }

    fn query(&mut self, sql: &str) -> Result<Value, String> {
        // A script's SQL is held to the rule a document's queries are.
        data_store::guard::check_query(sql).map_err(|e| format!("not run: {e}"))?;
        self.data
            .store_query_records(data_store::guard::trim_sql(sql))
            .map_err(|e| e.to_string())
    }

    fn evaluate(&mut self, query: &str, expr: &str, record: usize) -> Result<Value, String> {
        let preview = self
            .data
            .evaluate_at(&data_core::QueryId::new(query), expr, record);
        serde_json::to_value(preview).map_err(|e| e.to_string())
    }
}
