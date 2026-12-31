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

//! PM-0023 D9 — the one table writer: a lowered data table as a native
//! table, its cells filled, in the story of a text frame. The editor (the
//! table a data engine lowered, handed over through `doc.dataApply`) and
//! `paged data apply` (the table it lowered from the recipe) both call it.
//!
//! Where the table goes: the text frame the caller names (a table dropped on
//! the user's frame, or the frame a recipe's binding sits on), else the text
//! frame an earlier run labelled for this binding, else a fresh frame on the
//! page the caller names. The table an earlier run placed — its id is kept in
//! the frame's label, under `extra.<binding>.tableId`, or named by the caller
//! as `tableId` — is replaced in the same story, so the user's frame (moved,
//! resized) stays. A labelled frame whose table cannot be found any more is
//! replaced by a fresh frame where it stood; further labelled frames of the
//! binding (older runs' duplicates) go with their stories. One undo step; an
//! error takes everything back.

use data_lower::LoweredTable;
use paged_canvas::channel::{MintedElement, Mutation};
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, PageId};
use paged_wire::TextCellAddr;
use serde_json::{json, Map, Value};

use crate::compose::envelope;
use crate::template::transform_bounds;
use crate::write::LABEL_KEY;

/// Where a fresh frame goes when nothing says where: the start of the page's
/// content, as the module placed it.
const INSET_PT: f64 = 36.0;

/// What the caller says about where the table goes.
#[derive(Debug, Clone, Copy, Default)]
pub struct TableAt<'a> {
    /// The text frame (`Self` or address) the table goes in.
    pub frame: Option<&'a str>,
    /// The table an earlier run placed in that frame, as the caller saw it.
    pub table_id: Option<&'a str>,
    /// The page a fresh frame goes on.
    pub page: Option<&'a str>,
}

/// A text frame of the document: its `Self`, its story, its label's data.
struct TextFrame {
    id: String,
    story: Option<String>,
    data: Option<Map<String, Value>>,
}

fn label_data(raw: &str) -> Option<Map<String, Value>> {
    serde_json::from_str::<Value>(raw).ok()?["data"]
        .as_object()
        .cloned()
}

fn text_frames(model: &CanvasModel) -> Vec<TextFrame> {
    let mut out = Vec::new();
    for parsed in &model.scene().spreads {
        let s = &parsed.spread;
        for f in &s.text_frames {
            let Some(id) = f.self_id.clone() else {
                continue;
            };
            let data = s
                .labels
                .get(&id)
                .and_then(|l| l.iter().find(|(k, _)| k == LABEL_KEY))
                .and_then(|(_, raw)| label_data(raw));
            out.push(TextFrame {
                id,
                story: f.parent_story.clone(),
                data,
            });
        }
    }
    out
}

fn stamped(f: &TextFrame, binding: &str) -> bool {
    f.data.as_ref().is_some_and(|d| {
        d.get("kind") == Some(&json!("table")) && d.get("binding") == Some(&json!(binding))
    })
}

/// The ids of the tables in `story`, in story order.
fn tables_in(model: &CanvasModel, story: &str) -> Vec<String> {
    model
        .query(&format!("story:{story} > table"))
        .map(|list| {
            list.iter()
                .filter_map(|a| a.to_string().strip_prefix("table:").map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// The page and top-left a frame stands at.
fn origin(model: &CanvasModel, id: &str) -> Option<(String, f64, f64)> {
    let g = model
        .element_geometry(&[ElementId::TextFrame(id.to_string())])
        .into_iter()
        .next()?;
    let page = g.page_id?.0;
    let [top, left, ..] = transform_bounds(g.bounds, g.item_transform);
    Some((page, top, left))
}

/// Place `table` for table binding `binding` where `at` says: the report, as
/// one undo step, or an error and nothing written. `stamp` holds the
/// caller's keys for the frame's label (laid over what the frame carries). A
/// preview places it in a copy of the document and reports what it would
/// do.
pub fn table(
    model: &mut CanvasModel,
    binding: &str,
    table: &LoweredTable,
    at: TableAt<'_>,
    stamp: &Map<String, Value>,
    preview: bool,
) -> Result<Value, String> {
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, binding, table, at, stamp)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    let mark = model.last_applied_seq();
    let out = write(model, binding, table, at, stamp);
    match out {
        Ok(_) => _ = model.group_undo_runs_since(mark, |_| true),
        Err(_) => model.take_back_since(mark),
    }
    out
}

fn apply(
    model: &mut CanvasModel,
    ops: Vec<Mutation>,
    what: &str,
) -> Result<Vec<MintedElement>, String> {
    model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .map(|o| o.minted)
        .map_err(|e| format!("{what}: {e}"))
}

fn write(
    model: &mut CanvasModel,
    binding: &str,
    table: &LoweredTable,
    at: TableAt<'_>,
    stamp: &Map<String, Value>,
) -> Result<Value, String> {
    let frames = text_frames(model);
    let named = match at.frame {
        Some(f) => {
            let raw = f.strip_prefix("textFrame:").unwrap_or(f);
            if f.contains(':') && !f.starts_with("textFrame:") {
                return Err(format!("{f} is not a text frame"));
            }
            let Some(frame) = frames.iter().find(|t| t.id == raw) else {
                return Err(format!("no text frame {raw} in the document"));
            };
            Some(frame)
        }
        None => None,
    };
    let reused = named.or_else(|| frames.iter().find(|t| stamped(t, binding)));

    // The table an earlier run placed there: the caller's id, else the
    // label's, when that table is still in the frame's story.
    let previous = reused.and_then(|f| {
        let story = f.story.as_deref()?;
        let here = tables_in(model, story);
        let label = f
            .data
            .as_ref()
            .and_then(|d| d.get("extra")?.get(binding)?.get("tableId")?.as_str());
        at.table_id
            .into_iter()
            .chain(label)
            .find(|t| here.iter().any(|h| h == t))
            .map(str::to_string)
    });
    // A labelled frame (not one the caller named) whose table is gone is
    // replaced by a fresh frame where it stood.
    let (into, replaced_frame) = match reused {
        Some(f) if named.is_some() || previous.is_some() => (Some(f), None),
        Some(f) => (None, Some(f)),
        None => (None, None),
    };
    if let Some(f) = into {
        if f.story.is_none() {
            return Err(format!("the text frame {} has no story", f.id));
        }
    }
    let fresh_at = match (into, replaced_frame) {
        (Some(_), _) => None,
        (None, Some(f)) => Some(
            origin(model, &f.id)
                .ok_or_else(|| format!("the text frame {} stands on no page", f.id))?,
        ),
        (None, None) => {
            let page = at.page.ok_or("name the table's frame or a page")?;
            if !model.pages().iter().any(|p| p.self_id == page) {
                return Err(format!("no page {page} in the document"));
            }
            Some((page.to_string(), INSET_PT, INSET_PT))
        }
    };
    let removed: Vec<String> = frames
        .iter()
        .filter(|t| stamped(t, binding) && into.is_none_or(|f| f.id != t.id))
        .map(|t| t.id.clone())
        .collect();

    // 1. One batch: the fresh frame, the old table's removal, the new table
    //    and its cells, then the removals (core refuses inserts that follow
    //    deletes of the same spread's items).
    let story = match into {
        Some(f) => f.story.clone().unwrap_or_default(),
        None => "$h:frame".to_string(),
    };
    let mut ops = Vec::new();
    if let Some((page, top, left)) = &fresh_at {
        let (w, h) = (table.bounds.width_pt, table.bounds.height_pt);
        ops.push(Mutation::InsertTextFrame {
            page_id: PageId(page.clone()),
            bounds: (
                *top as f32,
                *left as f32,
                (top + h) as f32,
                (left + w) as f32,
            ),
        });
        ops.push(Mutation::BindCreated {
            handle: "frame".into(),
        });
    }
    if let Some(old) = &previous {
        ops.push(Mutation::DeleteTable {
            story_id: story.clone(),
            table_id: old.clone(),
        });
    }
    ops.push(Mutation::InsertTable {
        story_id: story.clone(),
        rows: table.rows.len() as u32,
        cols: table.columns.len() as u32,
        header_rows: u32::from(table.rows.first().is_some_and(|r| r.header)),
        footer_rows: 0,
        column_widths: table.columns.iter().map(|c| c.width_pt as f32).collect(),
        row_heights: Vec::new(),
        cell: None,
        paragraph: None,
        word: None,
    });
    ops.push(Mutation::BindCreated {
        handle: "table".into(),
    });
    for (r, row) in table.rows.iter().enumerate() {
        for (c, text) in row.cells.iter().enumerate() {
            if text.is_empty() {
                continue;
            }
            ops.push(Mutation::InsertText {
                story_id: story.clone(),
                offset: 0,
                text: text.clone(),
                cell: Some(TextCellAddr {
                    table_id: "$h:table".into(),
                    row: r as u32,
                    col: c as u32,
                }),
            });
        }
    }
    for id in &removed {
        ops.push(Mutation::DeleteFrame {
            frame_id: id.clone(),
            with_story: true,
        });
    }
    let minted = apply(model, ops, "the table batch was refused")?;
    let table_id = minted
        .iter()
        .find_map(|m| match &m.element {
            ElementId::Table { table_id, .. } => Some(table_id.clone()),
            _ => None,
        })
        .ok_or("the table batch applied but named no table")?;
    let (frame, story) = match into {
        Some(f) => (f.id.clone(), f.story.clone()),
        None => minted
            .iter()
            .find_map(|m| match &m.element {
                ElementId::TextFrame(raw) => Some((raw.clone(), m.story_id.clone())),
                _ => None,
            })
            .ok_or("the table batch applied but named no frame")?,
    };

    // 2. The frame's label: what it carries, the caller's stamp over it, and
    //    where the table now is, for the next run to replace it.
    let mut label = into.and_then(|f| f.data.clone()).unwrap_or_default();
    for (k, v) in stamp {
        label.insert(k.clone(), v.clone());
    }
    label.insert("kind".into(), json!("table"));
    label.insert("binding".into(), json!(binding));
    label.insert(
        "region".into(),
        serde_json::to_value(&table.region).unwrap_or(Value::Null),
    );
    let extra = label.entry("extra").or_insert_with(|| json!({}));
    if !extra.is_object() {
        *extra = json!({});
    }
    let slot = &mut extra[binding];
    if !slot.is_object() {
        *slot = json!({});
    }
    slot["tableId"] = json!(table_id);
    apply(
        model,
        vec![Mutation::SetPluginMetadata {
            element_id: ElementId::TextFrame(frame.clone()),
            key: LABEL_KEY.into(),
            value: Some(envelope(Value::Object(label))),
            caller: None,
        }],
        "label the table's frame",
    )?;

    Ok(json!({
        "binding": binding,
        "frame": format!("textFrame:{frame}"),
        "story": story,
        "tableId": table_id,
        "rows": table.rows.len(),
        "cols": table.columns.len(),
        "placed": if previous.is_some() { "inPlace" } else if into.is_some() { "into" } else { "fresh" },
        "replaced": previous,
        "page": fresh_at.map(|(p, ..)| p),
        "removed": removed.iter().map(|id| format!("textFrame:{id}")).collect::<Vec<_>>(),
        "targets": [format!("textFrame:{frame}")],
    }))
}
