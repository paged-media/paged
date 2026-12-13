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

//! Engine ADR 1385 — Repeat with data on the host: the records of the
//! document's own query, read from the run's sources by the recipe, handed
//! to the one composition (`paged_merge::compose`), with the key fields the
//! recipe gives the query. A run keeps its layout in the recipe; a run that
//! names no group, and every apply, composes the layouts the recipe keeps.

use anyhow::{anyhow, bail, Result};
use data_core::QueryId;
use data_session::core::layouts::RepeatLayout;
use data_session::core::DataSession;
use paged_merge::ComposeSpec;
use serde_json::{json, Value};

use super::apply::{load, write_recipe, ApplyRun};
use super::Session;

/// The key fields the recipe gives `query`, if any.
fn key_fields(payload: &Value, query: &str) -> Vec<String> {
    payload["queries"]
        .as_array()
        .and_then(|qs| qs.iter().find(|q| q["id"] == query))
        .and_then(|q| q["key"].as_array())
        .map(|k| {
            k.iter()
                .filter_map(|f| f.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// The composition a kept layout asks for, its pictures resolved against
/// `base`.
fn spec_of(l: &RepeatLayout, base: Option<&str>) -> ComposeSpec {
    ComposeSpec {
        group: l.group.clone(),
        query: l.query.clone(),
        columns: l.columns.max(1),
        column_gap: l.column_gap_pt,
        row_gap: l.row_gap_pt,
        preview: false,
        image_fields: l.image_fields.clone(),
        fit: l.fit.clone(),
        image_base: base.map(str::to_string),
    }
}

/// What the recipe keeps of a run: not its preview or its picture base,
/// which are the run's.
fn layout_of(spec: &ComposeSpec) -> RepeatLayout {
    RepeatLayout {
        group: spec.group.clone(),
        query: spec.query.clone(),
        columns: spec.columns,
        column_gap_pt: spec.column_gap,
        row_gap_pt: spec.row_gap,
        image_fields: spec.image_fields.clone(),
        fit: spec.fit.clone(),
    }
}

/// Where a run's relative picture references resolve: beside its first
/// source's file, as a Data Merge source run resolves them.
pub(super) fn source_base(run: &ApplyRun<'_>) -> Option<String> {
    let (_, file, _) = run.sources.first()?;
    let dir = std::path::Path::new(file).parent()?.to_string_lossy();
    (!dir.is_empty()).then(|| dir.into_owned())
}

/// Compose `spec` over `data`'s records of its query.
fn compose_one(
    session: &mut Session,
    data: &DataSession,
    payload: &Value,
    spec: &ComposeSpec,
) -> Result<Value> {
    let records = data
        .merge_records(&QueryId::from(spec.query.as_str()))
        .map_err(|e| anyhow!("the query {}: {e}", spec.query))?
        .clone();
    let keys = key_fields(payload, &spec.query);
    paged_merge::compose(session.model_mut()?, &records, spec, &keys).map_err(|e| anyhow!(e))
}

/// Compose every layout the recipe keeps over `data`'s records (an apply's
/// last step; or a preview of them): each one's report, or `{ layout,
/// query, error }`.
pub(super) fn compose_kept(
    session: &mut Session,
    data: &DataSession,
    payload: &Value,
    preview: bool,
    base: Option<&str>,
) -> Vec<Value> {
    data.layouts()
        .iter()
        .map(|l| {
            let spec = ComposeSpec {
                preview,
                ..spec_of(l, base)
            };
            compose_one(session, data, payload, &spec).unwrap_or_else(
                |e| json!({ "layout": l.group, "query": l.query, "error": e.to_string() }),
            )
        })
        .collect()
}

/// What a compose run asks for: `spec` composed and kept in the recipe; or,
/// with no spec, the layouts the recipe keeps composed again. A preview
/// writes and keeps nothing. Relative picture references resolve against
/// `image_base` when given, else beside the run's first source.
pub enum Compose {
    /// One layout, given whole or completed from the one the recipe keeps
    /// for its group (`query` empty; the spec's `preview` and `image_base`
    /// stand).
    One(ComposeSpec),
    /// Every layout the recipe keeps; `preview`: in a copy only.
    Kept {
        preview: bool,
        image_base: Option<String>,
    },
}

/// Run `what` over the run's records: one undo step, or nothing.
pub fn compose(session: &mut Session, run: &mut ApplyRun<'_>, what: &Compose) -> Result<Value> {
    let mark = session.model_mut()?.last_applied_seq();
    let beside = source_base(run);
    let result = (|| -> Result<Value> {
        let mut loaded = load(session, run, false)?;
        let payload = loaded.recipe.payload.clone();
        match what {
            Compose::Kept {
                preview,
                image_base,
            } => {
                if loaded.data.layouts().is_empty() {
                    bail!("the document keeps no repeat layout: name --group and --query");
                }
                let base = image_base.as_deref().or(beside.as_deref());
                let layouts = compose_kept(session, &loaded.data, &payload, *preview, base);
                if let Some(e) = layouts.iter().find_map(|l| l["error"].as_str()) {
                    bail!("{e}");
                }
                Ok(json!({ "layouts": layouts }))
            }
            Compose::One(given) => {
                let spec = if given.query.is_empty() {
                    let kept = loaded
                        .data
                        .layouts()
                        .iter()
                        .find(|l| l.group == given.group)
                        .ok_or_else(|| {
                            anyhow!(
                                "the document keeps no layout of group {}: name --query",
                                given.group
                            )
                        })?;
                    ComposeSpec {
                        preview: given.preview,
                        ..spec_of(kept, given.image_base.as_deref())
                    }
                } else {
                    given.clone()
                };
                let mut spec = spec;
                if spec.image_base.is_none() {
                    spec.image_base = beside.clone();
                }
                let report = compose_one(session, &loaded.data, &payload, &spec)?;
                if !spec.preview {
                    loaded.data.set_layout(layout_of(&spec));
                    write_recipe(
                        session,
                        "layouts",
                        serde_json::to_value(loaded.data.layouts())?,
                    )?;
                }
                Ok(report)
            }
        }
    })();
    match result {
        Ok(report) => {
            session.group_since(mark)?;
            Ok(report)
        }
        Err(e) => {
            session.take_back(mark);
            Err(e)
        }
    }
}
