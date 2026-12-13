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

//! Engine ADR 1385 — Repeat with data: a group repeated once per record of
//! a query, each copy filled from its record, measured by the composer and
//! set in columns and rows onto as many pages as the copies take.
//!
//! The copies are filled the way Data Merge fills a template (engine ADR
//! 1350): every `<<field>>` placeholder of the group's text frames becomes
//! the record's field, in place, so it keeps the placeholder's style. Each
//! copy is laid out in a sandbox first (engine ADR 1310): an auto-sizing
//! frame grows to its record's text, what sits below it moves with it and a
//! background stretches (`data_lower::repeat::settle_copy`); the copies'
//! heights then decide the rows and pages (`plan_repeat`). A copy taller
//! than a page is refused by name, with nothing written.
//!
//! The template stays in the document, hidden: copy 1 takes its place. Each
//! copy's members carry the stamp `{ kind: "repeat", layout, record }` (and
//! the record's key where the query names key fields, and the page when the
//! run added it), so a second run finds exactly what the first one made,
//! removes it and the pages it added, and composes again. A run is one undo
//! step; an error takes everything back.

use anyhow::{anyhow, bail, Context, Result};
use data_core::{QueryId, RecordSet};
use data_lower::merge::{field_text, placeholder_spans};
use data_lower::repeat::{
    plan_repeat, settle_copy, MemberBox, RepeatArea, RepeatSpec, SettledCopy,
};
use paged_canvas::channel::{MintedElement, Mutation, PageSummary};
use paged_canvas::{CanvasModel, PageId};
use paged_merge::template::{page_items, story_text, transform_bounds};
use paged_model::FrameRef;
use paged_mutate::{PropertyPath, Value as MutateValue};
use paged_wire::ElementId;
use serde_json::{json, Map, Value};

use super::apply::{load, ApplyRun};
use super::{envelope, mutate, Session, DATA_LABEL_KEY};

/// What to repeat, over which records, and how the copies are set.
#[derive(Debug, Clone)]
pub struct ComposeSpec {
    /// The template group's id.
    pub group: String,
    /// The query whose records the copies show, in its order.
    pub query: String,
    /// Copies in a row.
    pub columns: u32,
    /// Between the copies of a row, pt.
    pub column_gap: f64,
    /// Between rows, pt.
    pub row_gap: f64,
}

/// One member of a group, in the group's order.
#[derive(Debug, Clone)]
struct Leaf {
    id: ElementId,
    story: Option<String>,
}

/// The leaves of group `group`, nested groups walked, in member order.
fn group_leaves(model: &CanvasModel, group: &str) -> Option<Vec<Leaf>> {
    model.scene().spreads.iter().find_map(|parsed| {
        let s = &parsed.spread;
        let g = s
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(group))?;
        let mut out = Vec::new();
        walk(s, FrameRef::Group(g), &mut out, 0);
        Some(out)
    })
}

fn walk(s: &paged_model::Spread, item: FrameRef, out: &mut Vec<Leaf>, depth: usize) {
    let mut leaf = |own: &Option<String>, id: fn(String) -> ElementId, story: Option<String>| {
        if let Some(raw) = own {
            out.push(Leaf {
                id: id(raw.clone()),
                story,
            });
        }
    };
    match item {
        FrameRef::TextFrame(i) => {
            if let Some(f) = s.text_frames.get(i) {
                leaf(&f.self_id, ElementId::TextFrame, f.parent_story.clone());
            }
        }
        FrameRef::Rectangle(i) => {
            if let Some(f) = s.rectangles.get(i) {
                leaf(&f.self_id, ElementId::Rectangle, None);
            }
        }
        FrameRef::Oval(i) => {
            if let Some(f) = s.ovals.get(i) {
                leaf(&f.self_id, ElementId::Oval, None);
            }
        }
        FrameRef::Polygon(i) => {
            if let Some(f) = s.polygons.get(i) {
                leaf(&f.self_id, ElementId::Polygon, None);
            }
        }
        FrameRef::GraphicLine(i) => {
            if let Some(f) = s.graphic_lines.get(i) {
                leaf(&f.self_id, ElementId::GraphicLine, None);
            }
        }
        FrameRef::Group(i) if depth < 32 => {
            if let Some(g) = s.groups.get(i) {
                for m in &g.members {
                    walk(s, *m, out, depth + 1);
                }
            }
        }
        FrameRef::Group(_) | FrameRef::Instance(_) => {}
    }
}

/// A leaf as placed: its page, its authored page-local box and inner
/// bounds, its page-local transform, and the box the composer laid it out
/// at (page-local).
#[derive(Debug, Clone)]
struct Placed {
    page: PageId,
    inner: [f32; 4],
    transform: [f32; 6],
    authored: [f64; 4],
    laid_out: [f64; 4],
}

const IDENTITY: [f32; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn placed(model: &CanvasModel, leaves: &[Leaf]) -> Result<Vec<Placed>> {
    let ids: Vec<ElementId> = leaves.iter().map(|l| l.id.clone()).collect();
    let geometry = model.element_geometry(&ids);
    leaves
        .iter()
        .map(|leaf| {
            let g = geometry
                .iter()
                .find(|g| g.id == leaf.id)
                .ok_or_else(|| anyhow!("{} has no geometry", leaf.id.raw_id()))?;
            let page = g
                .page_id
                .clone()
                .ok_or_else(|| anyhow!("{} is on no page", leaf.id.raw_id()))?;
            let authored = transform_bounds(g.bounds, g.item_transform);
            let (ox, oy) = model
                .built()
                .pages
                .iter()
                .find(|p| p.id.as_str() == page.0.as_str())
                .map_or((0.0, 0.0), |p| p.spread_origin);
            let laid_out = model
                .laid_out_bounds(leaf.id.raw_id())
                .map_or(authored, |b| {
                    [
                        f64::from(b.top - oy),
                        f64::from(b.left - ox),
                        f64::from(b.bottom - oy),
                        f64::from(b.right - ox),
                    ]
                });
            Ok(Placed {
                page,
                inner: g.bounds,
                transform: g.item_transform.unwrap_or(IDENTITY),
                authored,
                laid_out,
            })
        })
        .collect()
}

/// The text a placeholder takes: the record's field as Data Merge prints
/// it (nothing for a field the records lack), line breaks as the engine
/// counts them.
fn value_of(records: &RecordSet, row: usize, field: &str) -> String {
    field_text(records, row, field)
        .unwrap_or_default()
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

/// Fill one copy: every text placeholder of its stories replaced in place,
/// last first so the earlier offsets hold. Image placeholders are left.
fn fill_ops(
    model: &CanvasModel,
    leaves: &[Leaf],
    records: &RecordSet,
    row: usize,
) -> Vec<Mutation> {
    let mut ops = Vec::new();
    for leaf in leaves {
        let Some(story) = &leaf.story else { continue };
        let text = story_text(model, story);
        for span in placeholder_spans(&text).into_iter().rev() {
            if span.image {
                continue;
            }
            let value = value_of(records, row, &span.field);
            let (start, end, len) = (span.start as u32, span.end as u32, value.len() as u32);
            // Insert first, then delete the placeholder after it: the value
            // takes the placeholder's style.
            if len > 0 {
                ops.push(Mutation::InsertText {
                    story_id: story.clone(),
                    offset: start,
                    text: value,
                    cell: None,
                });
            }
            ops.push(Mutation::DeleteRange {
                story_id: story.clone(),
                start: start + len,
                end: end + len,
                cell: None,
            });
        }
    }
    ops
}

/// The stamps of the copies a previous run made of `layout`: each stamped
/// item, and the pages the run added.
fn previous(model: &CanvasModel, layout: &str) -> (Vec<String>, Vec<String>) {
    let (mut items, mut pages) = (Vec::new(), Vec::new());
    for parsed in &model.scene().spreads {
        for (id, labels) in &parsed.spread.labels {
            let Some((_, raw)) = labels.iter().find(|(k, _)| k == DATA_LABEL_KEY) else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<Value>(raw) else {
                continue;
            };
            let d = &v["data"];
            if d["kind"] != "repeat" || d["layout"] != layout {
                continue;
            }
            items.push(id.clone());
            if let Some(p) = d["createdPage"].as_str() {
                if !pages.iter().any(|q| q == p) {
                    pages.push(p.to_string());
                }
            }
        }
    }
    (items, pages)
}

/// The top-level groups holding any of `items`, and the items in none: the
/// copies they belong to.
fn roots_of(model: &CanvasModel, items: &[String]) -> Vec<ElementId> {
    let mut out: Vec<ElementId> = Vec::new();
    for parsed in &model.scene().spreads {
        let s = &parsed.spread;
        for item in &s.frames_in_order {
            let mut leaves = Vec::new();
            walk(s, *item, &mut leaves, 0);
            if !leaves
                .iter()
                .any(|l| items.iter().any(|i| i == l.id.raw_id()))
            {
                continue;
            }
            let root = match item {
                FrameRef::Group(g) => s
                    .groups
                    .get(*g)
                    .and_then(|g| g.self_id.clone())
                    .map(ElementId::Group),
                _ => leaves.first().map(|l| l.id.clone()),
            };
            out.extend(root);
        }
    }
    out
}

/// Remove what a previous run made: its copies, then the pages it added
/// that are left empty.
fn clear(session: &mut Session, layout: &str) -> Result<(usize, usize)> {
    let (items, pages) = previous(session.model()?, layout);
    if items.is_empty() {
        return Ok((0, 0));
    }
    // Every member of a copy carries the stamp; a group goes with its last
    // member.
    let copies = roots_of(session.model()?, &items).len();
    let ops = items
        .iter()
        .map(|id| Mutation::DeleteFrame {
            frame_id: id.clone(),
            with_story: true,
        })
        .collect();
    mutate(session, Mutation::Batch { ops }).context("remove the previous copies")?;
    let model = session.model()?;
    let all = model.pages();
    let empty: Vec<String> = pages
        .into_iter()
        .filter(|p| {
            all.iter()
                .position(|s| &s.self_id == p)
                .is_some_and(|i| page_items(model, i).is_empty())
        })
        .collect();
    let removed = empty.len();
    if removed > 0 {
        let ops = empty
            .into_iter()
            .map(|p| Mutation::DeletePage { page_id: PageId(p) })
            .collect();
        mutate(session, Mutation::Batch { ops })
            .context("remove the pages the previous run added")?;
    }
    Ok((copies, removed))
}

/// Paste `n` copies of `snippet`, copy `i` onto `pages[i]` in place; the
/// copies' group ids.
fn paste(session: &mut Session, snippet: &str, pages: &[PageId]) -> Result<Vec<String>> {
    let mut ops = Vec::with_capacity(pages.len() * 2);
    for (i, page) in pages.iter().enumerate() {
        ops.push(Mutation::PasteElements {
            snippet: snippet.to_string(),
            page_id: page.clone(),
            center: None,
        });
        ops.push(Mutation::BindCreated {
            handle: format!("copy{i}"),
        });
    }
    let minted: Vec<MintedElement> =
        mutate(session, Mutation::Batch { ops }).context("paste the copies")?;
    (0..pages.len())
        .map(|i| {
            let handle = format!("copy{i}");
            minted
                .iter()
                .find(|m| m.handle.as_deref() == Some(handle.as_str()))
                .map(|m| m.element.raw_id().to_string())
                .ok_or_else(|| anyhow!("copy {} was not pasted", i + 1))
        })
        .collect()
}

/// Lay every copy out in a sandbox: each one's settled members and height.
fn measure(
    session: &Session,
    snippet: &str,
    page: &PageId,
    records: &RecordSet,
    top: f64,
) -> Result<Vec<SettledCopy>> {
    let mut sandbox = session.sandbox()?;
    let n = records.row_count;
    let copies = paste(&mut sandbox, snippet, &vec![page.clone(); n])?;
    let mut ops = Vec::new();
    let mut leaves_of = Vec::with_capacity(n);
    for (row, copy) in copies.iter().enumerate() {
        let model = sandbox.model()?;
        let leaves =
            group_leaves(model, copy).ok_or_else(|| anyhow!("copy {} has no members", row + 1))?;
        ops.extend(fill_ops(model, &leaves, records, row));
        leaves_of.push(leaves);
    }
    if !ops.is_empty() {
        mutate(&mut sandbox, Mutation::Batch { ops }).context("fill the copies")?;
    }
    let model = sandbox.model()?;
    leaves_of
        .iter()
        .map(|leaves| {
            let members: Vec<MemberBox> = placed(model, leaves)?
                .iter()
                .map(|p| MemberBox {
                    top: p.authored[0],
                    left: p.authored[1],
                    bottom: p.authored[2],
                    right: p.authored[3],
                    laid_out_top: p.laid_out[0],
                    laid_out_bottom: p.laid_out[2],
                })
                .collect();
            Ok(settle_copy(&members, top))
        })
        .collect()
}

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

/// Compose `spec` over the run's records: one undo step, or nothing.
pub fn compose(session: &mut Session, run: &mut ApplyRun<'_>, spec: &ComposeSpec) -> Result<Value> {
    let loaded = load(session, run, false)?;
    let query = QueryId::from(spec.query.as_str());
    let records = loaded
        .data
        .merge_records(&query)
        .map_err(|e| anyhow!("the query {}: {e}", spec.query))?
        .clone();
    let keys = key_fields(&loaded.recipe.payload, &spec.query);
    let mark = session.model()?.last_applied_seq();
    match write(session, spec, &records, &keys) {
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

fn write(
    session: &mut Session,
    spec: &ComposeSpec,
    records: &RecordSet,
    keys: &[String],
) -> Result<Value> {
    let (removed_copies, removed_pages) = clear(session, &spec.group)?;
    let model = session.model()?;
    let template = group_leaves(model, &spec.group)
        .filter(|l| !l.is_empty())
        .ok_or_else(|| anyhow!("no group {} with members in the document", spec.group))?;
    let at = placed(model, &template)?;
    let page = at[0].page.clone();
    let pages = model.pages();
    let index = pages
        .iter()
        .position(|p| p.self_id == page.0)
        .ok_or_else(|| anyhow!("the template's page {} is gone", page.0))?;
    let summary: &PageSummary = &pages[index];
    let top = at
        .iter()
        .map(|p| p.authored[0])
        .fold(f64::INFINITY, f64::min);
    let left = at
        .iter()
        .map(|p| p.authored[1])
        .fold(f64::INFINITY, f64::min);
    let right = at
        .iter()
        .map(|p| p.authored[3])
        .fold(f64::NEG_INFINITY, f64::max);
    let height = f64::from(summary.size_pt[1]);
    let bottom = height - f64::from(summary.margin_bottom_pt);
    let area = RepeatSpec {
        columns: spec.columns.max(1),
        width: right - left,
        column_gap: spec.column_gap,
        row_gap: spec.row_gap,
        first: RepeatArea { top, bottom },
        next: RepeatArea {
            top: f64::from(summary.margin_top_pt),
            bottom,
        },
    };
    let master = summary.applied_master.clone();
    let (snippet, _, _) = model
        .export_elements(&[ElementId::Group(spec.group.clone())])
        .map_err(|e| anyhow!("copy the group: {e}"))?;

    let settled = measure(session, &snippet, &page, records, top)?;
    let heights: Vec<f64> = settled.iter().map(|s| s.height).collect();
    let plan = plan_repeat(&heights, &area).map_err(|e| anyhow!("{e}"))?;

    // The pages the copies need beyond the template's, each after the last.
    let mut page_ids = vec![page.0.clone()];
    if plan.pages > 1 {
        let mut ops = Vec::new();
        for i in 1..plan.pages {
            let after = if i == 1 {
                page.0.clone()
            } else {
                format!("$h:page{}", i - 1)
            };
            ops.push(Mutation::InsertPage {
                after_page_id: Some(PageId(after)),
                master_id: master.clone(),
            });
            ops.push(Mutation::BindCreated {
                handle: format!("page{i}"),
            });
        }
        mutate(session, Mutation::Batch { ops }).context("add the pages")?;
        let now = session.model()?.pages();
        page_ids.extend(
            now.iter()
                .skip(index + 1)
                .take(plan.pages - 1)
                .map(|p| p.self_id.clone()),
        );
        if page_ids.len() != plan.pages {
            bail!("the added pages are not where expected");
        }
    }
    let on: Vec<PageId> = plan
        .places
        .iter()
        .map(|p| PageId(page_ids[p.page].clone()))
        .collect();
    let copies = paste(session, &snippet, &on)?;

    // Place, settle, fill, show and stamp every copy; hide the template.
    let model = session.model()?;
    let mut ops = Vec::new();
    let mut placements = Vec::with_capacity(copies.len());
    for (row, copy) in copies.iter().enumerate() {
        let leaves =
            group_leaves(model, copy).ok_or_else(|| anyhow!("copy {} has no members", row + 1))?;
        let here = placed(model, &leaves)?;
        let (place, settle) = (&plan.places[row], &settled[row]);
        let mut stamp = Map::new();
        stamp.insert("kind".into(), json!("repeat"));
        stamp.insert("layout".into(), json!(spec.group));
        stamp.insert("record".into(), json!(row));
        let key: Map<String, Value> = keys
            .iter()
            .map(|f| (f.clone(), json!(value_of(records, row, f))))
            .collect();
        if !key.is_empty() {
            stamp.insert("key".into(), Value::Object(key.clone()));
        }
        if place.page > 0 {
            stamp.insert("createdPage".into(), json!(page_ids[place.page]));
        }
        for (k, (leaf, p)) in leaves.iter().zip(&here).enumerate() {
            let m = settle.moves.get(k).copied().unwrap_or_default();
            let mut t = p.transform;
            t[4] += place.dx as f32;
            t[5] += (place.dy + m.dy) as f32;
            ops.push(Mutation::MoveFrame {
                frame_id: leaf.id.raw_id().to_string(),
                transform: t,
            });
            if m.stretch.abs() > 1e-3 {
                let b = p.inner;
                ops.push(Mutation::ResizeFrame {
                    frame_id: leaf.id.raw_id().to_string(),
                    bounds: (b[0], b[1], b[2] + m.stretch as f32, b[3]),
                });
            }
            ops.push(Mutation::SetElementProperty {
                element_id: leaf.id.clone(),
                path: PropertyPath::ElementVisible,
                value: MutateValue::Bool(true),
            });
            ops.push(Mutation::SetPluginMetadata {
                element_id: leaf.id.clone(),
                key: DATA_LABEL_KEY.to_string(),
                value: Some(envelope(Value::Object(stamp.clone()))),
                caller: None,
            });
        }
        ops.extend(fill_ops(model, &leaves, records, row));
        let mut placement = json!({
            "record": row,
            "page": page_ids[place.page],
            "height": (settle.height * 100.0).round() / 100.0,
        });
        if !key.is_empty() {
            placement["key"] = Value::Object(key);
        }
        placements.push(placement);
    }
    for leaf in &template {
        ops.push(Mutation::SetElementProperty {
            element_id: leaf.id.clone(),
            path: PropertyPath::ElementVisible,
            value: MutateValue::Bool(false),
        });
    }
    mutate(session, Mutation::Batch { ops }).context("place and fill the copies")?;
    Ok(json!({
        "layout": spec.group,
        "query": spec.query,
        "copies": copies.len(),
        "pages": page_ids,
        "removed": { "copies": removed_copies, "pages": removed_pages },
        "placements": placements,
    }))
}
