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

//! Data ADR 555, engine ADR 1014 amendment 4, PM-0023 D9 — a record flow:
//! the composition's third kind, the records of a query set one after the
//! other in text, paginated by the data engine (`lower_record_flow`: its
//! breaks keep a record whole and repeat a group's header) and written
//! here, one text frame per paginated frame: the first on the start page,
//! the rest on pages added after it. Every host writes a flow through
//! [`record_flow`]: `paged data apply` paginates the flows of the recipe,
//! a plug-in hands over the flow its data engine paginated
//! (`doc.dataCompose({ binding, page, flow })`).
//!
//! Each frame holds exactly the blocks the paginator put there, so its
//! breaks are the data engine's; the frames are not threaded (a thread
//! would let the text re-break). Every frame is stamped `{ kind:
//! "recordFlow", binding, frame, records }` (`createdPage` on the added
//! pages' frames), so a second run removes the frames of the first, and
//! the pages it added once nothing else is on them, before it places its
//! own. The binding's own copy (its persistence keys) rides the first
//! frame. One undo step; an error takes everything back.

use paged_canvas::channel::{MintedElement, Mutation, PageSummary};
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, PageId};
use serde_json::{json, Map, Value};

use crate::compose::envelope;
use crate::template::page_items;
use crate::write::LABEL_KEY;

/// The keys of a binding's own copy that ride its flow's first frame.
const CARRIED: [&str; 5] = ["oid", "bind", "queries", "sources", "extra"];

/// A paginated frame's text: one paragraph per header, record field line
/// and footer; a re-emitted header is marked continued. The blocks are the
/// paginator's own JSON (`FlowBlock`).
pub fn flow_frame_text(blocks: &[Value]) -> String {
    let cells = |b: &Value| -> Vec<String> {
        b["cells"]
            .as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|c| c.as_str().unwrap_or("").to_string())
            .collect()
    };
    let mut lines: Vec<String> = Vec::new();
    for b in blocks {
        match b["block"].as_str() {
            Some("groupHeader") => {
                let text = b["text"].as_str().unwrap_or("");
                lines.push(if b["continued"] == json!(true) {
                    format!("{text} (continued)")
                } else {
                    text.to_string()
                });
            }
            Some("record") => lines.extend(cells(b)),
            Some("groupFooter") => lines.push(cells(b).join("\t")),
            _ => {}
        }
    }
    lines.join("\n")
}

/// The rows of the result a paginated frame shows (editor ADR 291's record
/// markers), as its label carries them.
fn flow_records(blocks: &[Value]) -> Vec<u64> {
    blocks
        .iter()
        .filter(|b| b["block"] == "record")
        .filter_map(|b| b["record"].as_u64())
        .collect()
}

/// A page's margin box, page-local `[top, left, bottom, right]` (a margin
/// the page does not report counts as none).
pub fn margin_box(page: &PageSummary) -> [f32; 4] {
    let [w, h] = page.size_pt;
    [
        page.margin_top_pt,
        page.margin_left_pt,
        h - page.margin_bottom_pt,
        w - page.margin_right_pt,
    ]
}

/// The frames an earlier run of flow `binding` placed, in their order, with
/// their label data.
fn previous(model: &CanvasModel, binding: &str) -> Vec<(String, Map<String, Value>)> {
    let mut out: Vec<(String, Map<String, Value>)> = Vec::new();
    for parsed in &model.scene().spreads {
        for (id, labels) in &parsed.spread.labels {
            let Some((_, raw)) = labels.iter().find(|(k, _)| k == LABEL_KEY) else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<Value>(raw) else {
                continue;
            };
            let Some(d) = v["data"].as_object() else {
                continue;
            };
            if d.get("kind") == Some(&json!("recordFlow"))
                && d.get("binding") == Some(&json!(binding))
            {
                out.push((id.clone(), d.clone()));
            }
        }
    }
    out.sort_by_key(|(_, d)| d.get("frame").and_then(Value::as_u64).unwrap_or(0));
    out
}

/// Write the paginated `flow` of binding `binding` from page `start` on:
/// the report, as one undo step, or an error and nothing written. A
/// preview writes in a copy of the document (engine ADR 1310).
pub fn record_flow(
    model: &mut CanvasModel,
    binding: &str,
    start: &str,
    flow: &Value,
    preview: bool,
) -> Result<Value, String> {
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, binding, start, flow)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    let mark = model.last_applied_seq();
    let out = write(model, binding, start, flow);
    model.group_undo_runs_since(mark, |_| true);
    if out.is_err() && model.last_applied_seq() != mark {
        model.undo();
    }
    out
}

/// The batch's mutations are built typed: deserializing `Mutation` from
/// JSON would link its whole deserializer into the editor's wasm.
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
    start: &str,
    flow: &Value,
) -> Result<Value, String> {
    let pages = model.pages();
    let first = pages
        .iter()
        .find(|p| p.self_id == start)
        .ok_or_else(|| format!("no page {start} in the document"))?;
    let bounds = margin_box(first);
    let frames = flow["frames"].as_array().map_or(&[][..], Vec::as_slice);
    let (placed, total) = (
        flow["placed"].as_u64().unwrap_or(0),
        flow["total"].as_u64().unwrap_or(0),
    );
    let overflow = flow["overflow"] == json!(true);

    // 1. What the last run placed: its frames, then the pages it added that
    //    hold nothing else once those are gone (never the start page).
    let old = previous(model, binding);
    let carried: Map<String, Value> = old
        .iter()
        .find(|(_, d)| d.contains_key("bind"))
        .map(|(_, d)| {
            d.iter()
                .filter(|(k, _)| CARRIED.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect()
        })
        .unwrap_or_default();
    let ids: Vec<ElementId> = old
        .iter()
        .map(|(id, _)| ElementId::TextFrame(id.clone()))
        .collect();
    let mut added: Vec<String> = Vec::new();
    for (g, (_, d)) in model.element_geometry(&ids).iter().zip(&old) {
        if let Some(p) = g.page_id.as_ref().map(|p| p.0.clone()) {
            if d.get("createdPage") == Some(&json!(true)) && p != start && !added.contains(&p) {
                added.push(p);
            }
        }
    }
    if !old.is_empty() {
        let ops = old
            .iter()
            .map(|(id, _)| Mutation::DeleteFrame {
                frame_id: id.clone(),
                with_story: true,
            })
            .collect();
        apply(model, ops, "remove the previous flow's frames")?;
    }
    let now = model.pages();
    added.retain(|p| {
        now.iter()
            .position(|s| &s.self_id == p)
            .is_some_and(|i| page_items(model, i).is_empty())
    });
    if !added.is_empty() {
        let ops = added
            .iter()
            .map(|p| Mutation::DeletePage {
                page_id: PageId(p.clone()),
            })
            .collect();
        apply(model, ops, "remove the pages the previous flow added")?;
    }
    let mut report = json!({
        "binding": binding,
        "page": start,
        "frames": frames.len(),
        "targets": [],
        "pages": [],
        "addedPages": frames.len().saturating_sub(1),
        "placed": placed,
        "total": total,
        "overflow": overflow,
        "overset": [],
        "replaced": old.len(),
        "removedPages": added.len(),
    });
    if frames.is_empty() {
        return Ok(report);
    }

    // 2. The pages (a page minted in a batch cannot be named in it), then
    //    the frames, each holding its blocks and its stamp.
    if frames.len() > 1 {
        let ops = (1..frames.len())
            .map(|_| Mutation::InsertPage {
                after_page_id: Some(PageId(start.to_string())),
                master_id: None,
            })
            .collect();
        apply(model, ops, "add the flow's pages")?;
    }
    let after = model.pages();
    let at = after.iter().position(|p| p.self_id == start).unwrap_or(0);
    let on: Vec<String> = after
        .iter()
        .skip(at)
        .take(frames.len())
        .map(|p| p.self_id.clone())
        .collect();
    if on.len() != frames.len() {
        return Err("the added pages are not where expected".into());
    }
    let mut ops = Vec::new();
    for (i, f) in frames.iter().enumerate() {
        let h = format!("flow{i}");
        let blocks = f["blocks"].as_array().map_or(&[][..], Vec::as_slice);
        let text = flow_frame_text(blocks);
        let [top, left, bottom, right] = bounds;
        ops.push(Mutation::InsertTextFrame {
            page_id: PageId(on[i].clone()),
            bounds: (top, left, bottom, right),
        });
        ops.push(Mutation::BindCreated { handle: h.clone() });
        if !text.is_empty() {
            ops.push(Mutation::InsertText {
                story_id: format!("$h:{h}"),
                offset: 0,
                text,
                cell: None,
            });
        }
        let mut stamp = if i == 0 { carried.clone() } else { Map::new() };
        stamp.insert("kind".into(), json!("recordFlow"));
        stamp.insert("binding".into(), json!(binding));
        stamp.insert("frame".into(), json!(i));
        let records = flow_records(blocks);
        if !records.is_empty() {
            stamp.insert("records".into(), json!(records));
        }
        if i > 0 {
            stamp.insert("createdPage".into(), json!(true));
        }
        ops.push(Mutation::SetPluginMetadata {
            element_id: ElementId::TextFrame(format!("$h:{h}")),
            key: LABEL_KEY.into(),
            value: Some(envelope(Value::Object(stamp))),
            caller: None,
        });
    }
    let minted = apply(model, ops, "place the flow's frames")?;

    // 3. The paginator measures with the template's line height; the
    //    engine's own layout says whether a frame's text really fits.
    let made: Vec<&MintedElement> = minted
        .iter()
        .filter(|m| matches!(m.element, ElementId::TextFrame(_)))
        .collect();
    let overset: Vec<usize> = made
        .iter()
        .enumerate()
        .filter(|(_, m)| {
            m.story_id
                .as_deref()
                .is_some_and(|s| model.frame_chain(s).iter().any(|l| l.overflow))
        })
        .map(|(i, _)| i)
        .collect();
    report["targets"] = json!(made
        .iter()
        .filter_map(|m| match &m.element {
            ElementId::TextFrame(raw) => Some(format!("textFrame:{raw}")),
            _ => None,
        })
        .collect::<Vec<_>>());
    report["pages"] = json!(on);
    report["overset"] = json!(overset);
    Ok(report)
}
