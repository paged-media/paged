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

//! The module's commands that need the data and no page, by their short name
//! (`media.paged.data.<name>`).

use data_automation::BatchMode;
use data_core::{BindingId, Query, QueryId, ResultShape};
use data_store::Format;
use serde_json::{json, Map, Value};

use super::{Answer, Held, Refusal};
use crate::saved::StoredFile;

type Args = Map<String, Value>;

const COMMANDS: [&str; 12] = [
    "captureDataSet",
    "captureEveryRecord",
    "checkExpression",
    "defineBinding",
    "defineSource",
    "exportVariableLibrary",
    "importVariableLibrary",
    "planBatch",
    "previewQuery",
    "previewRecordFlow",
    "refreshDiff",
    "useRecords",
];

/// Whether [`Held::command`] runs the command `name`.
pub fn is_command(name: &str) -> bool {
    COMMANDS.contains(&name)
}

/// A text argument, `""` when it is not given.
pub fn need_text<'a>(args: &'a Args, name: &str) -> &'a str {
    args.get(name).and_then(Value::as_str).unwrap_or_default()
}

fn failed(why: impl std::fmt::Display) -> Refusal {
    Refusal {
        code: "failed",
        reason: why.to_string(),
    }
}

/// A source's name from its file's: letters, digits and `_`, not beginning
/// with a digit.
fn source_name(file: &str) -> String {
    let base = file.rsplit(['/', '\\']).next().unwrap_or(file);
    let stem = base.rsplit_once('.').map_or(base, |(stem, _)| stem);
    let clean: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    match clean.as_bytes().first() {
        None => "data".into(),
        Some(b'0'..=b'9') => format!("_{clean}"),
        Some(_) => clean,
    }
}

/// The format of a file by its name.
fn format_of_file(file: &str) -> Option<&'static str> {
    let (stem, extension) = file.rsplit_once('.')?;
    let known = match extension.to_ascii_lowercase().as_str() {
        "csv" => "csv",
        "tsv" => "tsv",
        "json" | "ndjson" | "jsonl" => "json",
        "parquet" => "parquet",
        "xlsx" => "xlsx",
        _ => return None,
    };
    (!stem.is_empty()).then_some(known)
}

impl Held {
    /// Run the command `name` with `args`.
    pub fn command(&mut self, name: &str, args: &Args) -> Answer<Value> {
        let text = |key: &str| need_text(args, key);
        let given = |key: &str| Some(text(key)).filter(|t| !t.is_empty());
        let number = |key: &str| {
            let n = args.get(key).and_then(Value::as_u64);
            n.and_then(|n| usize::try_from(n).ok()).unwrap_or(0)
        };
        match name {
            "defineSource" => {
                self.define_text(text("name"), text("csv"), None)?;
                self.refresh();
                Ok(json!(self.list("source")))
            }
            "defineBinding" => {
                self.define_binding(args)?;
                Ok(json!({ "id": text("id"), "kind": text("kind") }))
            }
            "captureDataSet" => {
                self.data.capture_data_set(text("name"), number("record"));
                Ok(json!(self.data.list_data_sets()))
            }
            "captureEveryRecord" => {
                let prefix = given("prefix").unwrap_or("Data Set");
                let query = self.known_query(text("query"))?;
                let names = self
                    .data
                    .capture_every_record(&query, prefix, given("nameColumn"));
                Ok(json!(names))
            }
            "exportVariableLibrary" => Ok(json!(self.data.export_variable_library())),
            "importVariableLibrary" => {
                let read = self.data.import_variable_library(text("xml"));
                Ok(json!(read.map_err(|e| Refusal::invalid(e.to_string()))?))
            }
            "previewQuery" => {
                let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(50);
                let limit = usize::try_from(limit).unwrap_or(usize::MAX);
                Ok(self.preview_query(text("sql"), limit))
            }
            "checkExpression" => {
                let query = given("query").map(QueryId::from);
                let check = self.data.check_expression(text("expr"), query.as_ref());
                let mut answer = json!({
                    "ok": check.ok,
                    "fields": check.fields,
                    "unknownFields": check.unknown_fields,
                });
                if let Some(e) = check.error {
                    answer["error"] = json!(e);
                }
                Ok(answer)
            }
            "refreshDiff" => {
                self.refresh();
                let report = self.data.refresh_change_report();
                let entries = report.entries.iter().map(|e| {
                    let mut row = json!({ "binding": e.binding, "change": e.kind });
                    for (key, value) in [("before", &e.before), ("after", &e.after)] {
                        if let Some(value) = value {
                            row[key] = json!(value);
                        }
                    }
                    row
                });
                Ok(entries.collect())
            }
            "previewRecordFlow" => self.preview_flow(text("binding")),
            "planBatch" => self.plan(args, given("query")),
            "useRecords" => {
                let named = self.query_or_first(given("query"));
                let used = named.and_then(|q| self.data.result_ref(&QueryId::from(q.as_str())));
                let used = used.ok_or_else(|| {
                    Refusal::invalid("no query's records to use: define a query first")
                })?;
                self.used = Some(used.clone());
                Ok(json!(used))
            }
            other => Err(failed(format!("{other} is no command of the data"))),
        }
    }

    fn known_query(&self, id: &str) -> Answer<QueryId> {
        let query = QueryId::from(id);
        match self.data.query_sql(&query) {
            Some(_) => Ok(query),
            None => Err(Refusal::invalid(format!("no query {id}"))),
        }
    }

    /// Import `csv` as the source `name`; `file`, the name and the delimiter
    /// (`csv`, `tsv`) of the file it is from.
    fn define_text(&mut self, name: &str, csv: &str, file: Option<(&str, &str)>) -> Answer<()> {
        if name.is_empty() {
            return Err(Refusal::invalid("a source needs a name"));
        }
        // The delimiter is read from the text, as the editor reads it.
        self.data
            .store_import(name, Format::Csv, csv.as_bytes(), None)
            .map_err(|e| Refusal::invalid(format!("Import of \"{name}\" failed: {e}")))?;
        let source = json!({
            "id": name,
            "kind": { "kind": "inlineSeed", "table": name },
            "capability": "inline",
        });
        let source = serde_json::from_value(source).map_err(failed)?;
        self.data.define_source(source);
        let stored = StoredFile {
            source: name.into(),
            format: "csv".into(),
            file_name: file.map(|(name, _)| name.into()),
            delimiter: file.map(|(_, delimiter)| delimiter.into()),
            ..StoredFile::default()
        };
        self.store_file(stored, csv.as_bytes());
        Ok(())
    }

    /// `media.paged.data.importSource`: import a file as the source `name`
    /// (else one named after the file), and run the queries again.
    pub fn import_source(
        &mut self,
        file: &str,
        bytes: &[u8],
        name: Option<&str>,
        sheet: Option<&str>,
    ) -> Answer<Value> {
        let name = name.map_or_else(|| source_name(file), str::to_string);
        let format = format_of_file(file).ok_or_else(|| {
            Refusal::invalid(format!(
                "\"{file}\" is not a file that is imported as data (CSV, TSV, JSON, Parquet or \
                 XLSX)"
            ))
        })?;
        let mut answer = json!({ "source": name, "format": format });
        if matches!(format, "csv" | "tsv") {
            let read = data_store::text::decode(bytes);
            self.define_text(&name, &read.text, Some((file, format)))?;
            if let Some(note) = read.note {
                answer["note"] = json!(note);
            }
        } else {
            let kind = Format::parse(format).expect("a format of the store");
            let report = self
                .data
                .store_import(&name, kind, bytes, sheet)
                .map_err(|e| Refusal::invalid(format!("Import of \"{file}\" failed: {e}")))?;
            let source = json!({
                "id": name,
                "kind": {
                    "kind": "file",
                    "format": if format == "xlsx" { "excel" } else { format },
                    "name": file,
                },
                "capability": "file-import",
                "refresh": self.policy(&name),
            });
            let source = serde_json::from_value(source).map_err(failed)?;
            self.data.define_source(source);
            if let Some(sheet) = &report.sheet {
                answer["sheet"] = json!(sheet);
            }
            if report.error_cells > 0 {
                answer["note"] = json!(format!(
                    "{} error cell(s) were read as empty",
                    report.error_cells
                ));
            }
            let stored = StoredFile {
                source: name.clone(),
                format: format.into(),
                file_name: Some(file.into()),
                sheet: report.sheet,
                ..StoredFile::default()
            };
            self.store_file(stored, bytes);
        }
        self.refresh();
        Ok(answer)
    }

    fn preview_query(&mut self, sql: &str, limit: usize) -> Value {
        let nothing = |why: String| json!({ "columns": [], "rows": [], "problem": why });
        if let Err(why) = data_store::guard::check_query(sql) {
            return nothing(why.to_string());
        }
        match self
            .data
            .store_preview(data_store::guard::trim_sql(sql), limit)
        {
            Err(e) => nothing(e.to_string()),
            Ok(p) => {
                let columns: Vec<&str> = p.columns.iter().map(|c| c.name.as_str()).collect();
                let rows: Vec<Vec<&str>> = p
                    .rows
                    .iter()
                    .map(|r| r.iter().map(|c| c.as_deref().unwrap_or_default()).collect())
                    .collect();
                json!({ "columns": columns, "rows": rows, "total": p.count })
            }
        }
    }

    /// The blocks of a record flow, in the order they are placed.
    fn preview_flow(&mut self, binding: &str) -> Answer<Value> {
        let id = BindingId::from(binding);
        if self.data.record_flow(&id).is_none() {
            return Err(Refusal::invalid(format!("\"{binding}\" is no record flow")));
        }
        // One frame every record lands in.
        let chain = json!([{ "frame": "preview", "page": "preview", "heightPt": 9e15 }]);
        let chain = serde_json::from_value(chain).map_err(failed)?;
        let opts = self.data.flow_layout(&id).unwrap_or_default();
        let flow = self
            .data
            .read_record_flow(&id, chain, opts)
            .map_err(failed)?;
        let flow = serde_json::to_value(flow).map_err(failed)?;
        let frames = flow["frames"].as_array();
        let blocks = frames.into_iter().flatten();
        let blocks = blocks.flat_map(|f| f["blocks"].as_array().into_iter().flatten());
        let texts = blocks.filter_map(|b| match b["block"].as_str()? {
            "record" | "groupFooter" => {
                let cells = b["cells"].as_array()?.iter().filter_map(Value::as_str);
                Some(cells.collect::<Vec<_>>().join(" · "))
            }
            "groupHeader" => Some(b["text"].as_str().unwrap_or_default().to_string()),
            _ => None,
        });
        Ok(json!({ "total": flow["total"], "blocks": texts.collect::<Vec<_>>() }))
    }

    fn plan(&mut self, args: &Args, query: Option<&str>) -> Answer<Value> {
        let mode = need_text(args, "mode");
        let by: Vec<String> = args
            .get("by")
            .and_then(|b| serde_json::from_value(b.clone()).ok())
            .unwrap_or_default();
        if mode == "perGroup" && by.is_empty() {
            return Err(Refusal::invalid("perGroup needs the columns to group by"));
        }
        let query = self
            .query_or_first(query)
            .ok_or_else(|| Refusal::invalid("no query to plan a batch over"))?;
        let mut spec = json!({ "mode": mode });
        if mode == "perGroup" {
            spec["by"] = json!(by);
        }
        let spec: BatchMode =
            serde_json::from_value(spec).map_err(|e| Refusal::invalid(e.to_string()))?;
        let id = QueryId::from(query.as_str());
        let used = self.used.as_ref().filter(|r| r.query == query);
        let plan = match used {
            Some(r) => self.data.plan_batch_of(r, spec),
            None => self.data.plan_batch(&id, spec),
        };
        let plan = plan.map_err(|e| Refusal::invalid(e.to_string()))?;
        let units: Vec<Value> = plan
            .units
            .iter()
            .map(|u| json!({ "label": u.label, "records": u.record_indices }))
            .collect();
        Ok(json!({
            "query": query,
            "mode": mode,
            "totalRecords": plan.total_records,
            "units": units,
        }))
    }

    /// A query over a table of the store, for a merge that names the source.
    pub fn query_of_source(&mut self, source: &str) -> Query {
        let id = QueryId::from(source);
        let table = source.replace('"', "\"\"");
        let query = Query {
            id,
            sql: format!("SELECT * FROM \"{table}\""),
            params: Vec::new(),
            shape: ResultShape::RecordStream,
            key: Vec::new(),
        };
        self.data.define_query(query.clone());
        query
    }
}
