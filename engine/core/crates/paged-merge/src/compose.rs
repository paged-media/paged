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

//! Engine ADR 1385 — Repeat with data: a group repeated once per record,
//! each copy filled from its record, measured by the composer and set in
//! columns and rows onto as many pages as the copies take. Every host
//! composes through [`compose`]: the command line and the job host with the
//! records of the document's own query, a plug-in (`doc.dataCompose({
//! records })`) with the records it queried.
//!
//! The copies are filled the way Data Merge fills a template (engine ADR
//! 1350): every `<<field>>` placeholder of the group's text frames becomes
//! the record's field, in place, so it keeps the placeholder's style, and
//! each picture placeholder (a frame Data Merge marks, or one the caller
//! names) is linked to the record's picture, fitted as Data Merge fits it. Each
//! copy is laid out in a sandbox first (engine ADR 1310): an auto-sizing
//! frame grows to its record's text, what sits below it moves with it and a
//! background stretches (`data_lower::repeat::settle_copy`); the copies'
//! heights then decide the rows and pages (`plan_repeat`). A copy taller
//! than a page is refused by name, with nothing written.
//!
//! The template stays in the document, hidden: copy 1 takes its place. Each
//! copy's members carry the stamp `{ kind: "repeat", layout, record }` (and
//! the record's key where key fields are given, and the page when the run
//! added it), so a second run finds exactly what the first one made,
//! removes it and the pages it added, and composes again. A run is one undo
//! step; an error takes everything back.

use data_core::RecordSet;
use data_lower::merge::{field_text, placeholder_spans, same_field};
use data_lower::repeat::{
    plan_repeat, settle_copy, MemberBox, RepeatArea, RepeatSpec, SettledCopy,
};
use paged_canvas::channel::Mutation;
use paged_canvas::model::MutationOutcome;
use paged_canvas::{CanvasModel, PageId};
use paged_model::FrameRef;
use paged_mutate::{PropertyPath, Value as MutateValue};
use paged_wire::ElementId;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::inline_picture;
use crate::template::{image_placeholders, page_items, story_text, transform_bounds};
use crate::write::{image_uri, LABEL_KEY};

/// What to repeat and how the copies are set.
#[derive(Debug, Clone, Default)]
pub struct ComposeSpec {
    /// The template group's id; it names the layout, so a later run finds
    /// the copies this one made.
    pub group: String,
    /// The query whose records the copies show, for the report.
    pub query: String,
    /// Copies in a row.
    pub columns: u32,
    /// Between the copies of a row, pt.
    pub column_gap: f64,
    /// Between rows, pt.
    pub row_gap: f64,
    /// Compose in a copy of the document and answer the report only: each
    /// copy's measured height and place before anything is written.
    pub preview: bool,
    /// Picture placeholders beyond the template's own (a frame a hyperlink
    /// to `IMG_<field>` starts from, as InDesign's Data Merge marks them):
    /// template frame id → field.
    pub image_fields: std::collections::BTreeMap<String, String>,
    /// How pictures fit their frames (an IDML fitting; default
    /// `Proportionally`, as Data Merge's).
    pub fit: Option<String>,
    /// The base relative picture references resolve against.
    pub image_base: Option<String>,
    /// Text kept in a record's copy instead of what the data says (engine
    /// ADR 1387); the copy's key stays the data's.
    pub kept: Vec<KeptValue>,
}

/// One record's field as its copy shows it, whatever the data says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptValue {
    /// The record's row in the records composed.
    pub row: usize,
    pub field: String,
    pub value: String,
}

impl ComposeSpec {
    /// What record `row`'s copy shows for `field`: the text kept there,
    /// else the data's.
    fn shown(&self, records: &RecordSet, row: usize, field: &str) -> String {
        self.kept
            .iter()
            .find(|k| k.row == row && same_field(&k.field, field))
            .map_or_else(|| value_of(records, row, field), |k| lines(&k.value))
    }
}

/// Compose `spec` over `records`, in their order, each copy stamped with
/// its record's `keys` fields: the report, as one undo step, or an error
/// and nothing written. A preview composes in a copy of the document
/// (engine ADR 1310) and leaves this one as it is.
pub fn compose(
    model: &mut CanvasModel,
    records: &RecordSet,
    spec: &ComposeSpec,
    keys: &[String],
) -> Result<Value, String> {
    if spec.preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, spec, records, keys)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    let mark = model.last_applied_seq();
    match write(model, spec, records, keys) {
        Ok(report) => {
            model.group_undo_runs_since(mark, |_| true);
            Ok(report)
        }
        Err(e) => {
            model.group_undo_runs_since(mark, |_| true);
            if model.last_applied_seq() != mark {
                model.undo();
            }
            Err(e)
        }
    }
}

fn mutate(model: &mut CanvasModel, m: Mutation, what: &str) -> Result<MutationOutcome, String> {
    model.apply_mutation(&m).map_err(|e| format!("{what}: {e}"))
}

/// A data label's `{v, data}` envelope, as paged.data writes it: JSON with
/// every non-ASCII character escaped.
pub(crate) fn envelope(data: Value) -> String {
    let text = json!({ "v": 1, "data": data }).to_string();
    let mut out = String::with_capacity(text.len());
    let mut units = [0u16; 2];
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            for u in c.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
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

fn placed(model: &CanvasModel, leaves: &[Leaf]) -> Result<Vec<Placed>, String> {
    let ids: Vec<ElementId> = leaves.iter().map(|l| l.id.clone()).collect();
    let geometry = model.element_geometry(&ids);
    leaves
        .iter()
        .map(|leaf| {
            let g = geometry
                .iter()
                .find(|g| g.id == leaf.id)
                .ok_or_else(|| format!("{} has no geometry", leaf.id.raw_id()))?;
            let page = g
                .page_id
                .clone()
                .ok_or_else(|| format!("{} is on no page", leaf.id.raw_id()))?;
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
    lines(&field_text(records, row, field).unwrap_or_default())
}

/// `text` with its line breaks as the engine counts them.
fn lines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// Fill one copy: every text placeholder of its stories replaced in place,
/// last first so the earlier offsets hold, a `<<@field>>` by an inline
/// frame with the record's picture (none for an empty reference). The ops,
/// and the pictures they link. Graphic frames are filled by the caller.
fn fill_ops(
    model: &CanvasModel,
    leaves: &[Leaf],
    records: &RecordSet,
    row: usize,
    spec: &ComposeSpec,
) -> (Vec<Mutation>, Vec<String>) {
    let (mut ops, mut images) = (Vec::new(), Vec::new());
    for leaf in leaves {
        let Some(story) = &leaf.story else { continue };
        let text = story_text(model, story);
        for span in placeholder_spans(&text).into_iter().rev() {
            let value = spec.shown(records, row, &span.field);
            if span.image {
                let (start, end) = (span.start as u32, span.end as u32);
                let at = inline_picture::stand(model, story, span.start);
                ops.push(Mutation::DeleteRange {
                    story_id: story.clone(),
                    start,
                    end,
                    cell: None,
                });
                let (reference, Some(at)) = (value.trim(), at) else {
                    continue;
                };
                if reference.is_empty() {
                    continue;
                }
                let side = inline_picture::type_size(model, story, start, end);
                let uri = image_uri(reference, spec.image_base.as_deref());
                ops.extend(inline_picture::insert(
                    story,
                    at,
                    [side, side],
                    &format!("r{row}p{}", images.len()),
                    Some((&uri, spec.fit.as_deref().unwrap_or(DEFAULT_FIT))),
                ));
                images.push(uri);
                continue;
            }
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
    (ops, images)
}

/// How a picture sits in its frame when the layout names no fit.
const DEFAULT_FIT: &str = "Proportionally";

/// Every frame of a copy a picture may go in, the same ones in the same
/// order for the template and its copies: its members, each followed by the
/// graphic frames standing in its text (InDesign's inline placeholders).
fn graphics(model: &CanvasModel, leaves: &[Leaf]) -> Vec<String> {
    leaves
        .iter()
        .flat_map(|l| {
            let inline = l
                .story
                .iter()
                .flat_map(|s| inline_picture::frames(model, s))
                .map(|f| f.id);
            std::iter::once(l.id.raw_id().to_string()).chain(inline)
        })
        .collect()
}

/// The stamps of the copies a previous run made of `layout`: each stamped
/// item, and the pages the run added.
fn previous(model: &CanvasModel, layout: &str) -> (Vec<String>, Vec<String>) {
    let (mut items, mut pages) = (Vec::new(), Vec::new());
    for parsed in &model.scene().spreads {
        for (id, labels) in &parsed.spread.labels {
            let Some((_, raw)) = labels.iter().find(|(k, _)| k == LABEL_KEY) else {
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
fn clear(model: &mut CanvasModel, layout: &str) -> Result<(usize, usize), String> {
    let (items, pages) = previous(model, layout);
    if items.is_empty() {
        return Ok((0, 0));
    }
    // Every member of a copy carries the stamp; a group goes with its last
    // member.
    let copies = roots_of(model, &items).len();
    let ops = items
        .iter()
        .map(|id| Mutation::DeleteFrame {
            frame_id: id.clone(),
            with_story: true,
        })
        .collect();
    mutate(
        model,
        Mutation::Batch { ops, label: None },
        "remove the previous copies",
    )?;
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
        mutate(
            model,
            Mutation::Batch { ops, label: None },
            "remove the pages the previous run added",
        )?;
    }
    Ok((copies, removed))
}

/// Paste `n` copies of `snippet`, copy `i` onto `pages[i]` in place; the
/// copies' group ids.
fn paste(model: &mut CanvasModel, snippet: &str, pages: &[PageId]) -> Result<Vec<String>, String> {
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
    let minted = mutate(
        model,
        Mutation::Batch { ops, label: None },
        "paste the copies",
    )?
    .minted;
    (0..pages.len())
        .map(|i| {
            let handle = format!("copy{i}");
            minted
                .iter()
                .find(|m| m.handle.as_deref() == Some(handle.as_str()))
                .map(|m| m.element.raw_id().to_string())
                .ok_or_else(|| format!("copy {} was not pasted", i + 1))
        })
        .collect()
}

/// Lay every copy out in a sandbox: each one's settled members and height.
fn measure(
    model: &CanvasModel,
    snippet: &str,
    page: &PageId,
    records: &RecordSet,
    spec: &ComposeSpec,
    top: f64,
) -> Result<Vec<SettledCopy>, String> {
    let mut sandbox = model
        .sandbox()
        .map_err(|e| format!("copy the document: {e:?}"))?;
    let n = records.row_count;
    let copies = paste(&mut sandbox, snippet, &vec![page.clone(); n])?;
    let mut ops = Vec::new();
    let mut leaves_of = Vec::with_capacity(n);
    for (row, copy) in copies.iter().enumerate() {
        let leaves = group_leaves(&sandbox, copy)
            .ok_or_else(|| format!("copy {} has no members", row + 1))?;
        ops.extend(fill_ops(&sandbox, &leaves, records, row, spec).0);
        leaves_of.push(leaves);
    }
    if !ops.is_empty() {
        mutate(
            &mut sandbox,
            Mutation::Batch { ops, label: None },
            "fill the copies",
        )?;
    }
    let model = &sandbox;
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

fn write(
    model: &mut CanvasModel,
    spec: &ComposeSpec,
    records: &RecordSet,
    keys: &[String],
) -> Result<Value, String> {
    let (removed_copies, removed_pages) = clear(model, &spec.group)?;
    let template = group_leaves(model, &spec.group)
        .filter(|l| !l.is_empty())
        .ok_or_else(|| format!("no group {} with members in the document", spec.group))?;
    let at = placed(model, &template)?;
    // Each template member's picture field, if it is a picture placeholder.
    let marked = image_placeholders(model);
    let pictures: Vec<Option<String>> = graphics(model, &template)
        .iter()
        .map(|raw| {
            spec.image_fields
                .get(raw)
                .or_else(|| marked.get(raw))
                .cloned()
        })
        .collect();
    let fit = spec.fit.as_deref().unwrap_or(DEFAULT_FIT);
    let page = at[0].page.clone();
    let pages = model.pages();
    let index = pages
        .iter()
        .position(|p| p.self_id == page.0)
        .ok_or_else(|| format!("the template's page {} is gone", page.0))?;
    let summary = &pages[index];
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
        .map_err(|e| format!("copy the group: {e}"))?;

    let settled = measure(model, &snippet, &page, records, spec, top)?;
    let heights: Vec<f64> = settled.iter().map(|s| s.height).collect();
    let plan = plan_repeat(&heights, &area).map_err(|e| e.to_string())?;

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
        let added =
            mutate(model, Mutation::Batch { ops, label: None }, "add the pages")?.created_pages;
        page_ids.extend(added.into_iter().map(|p| p.0));
        if page_ids.len() != plan.pages {
            return Err("the added pages are not where expected".into());
        }
    }
    let on: Vec<PageId> = plan
        .places
        .iter()
        .map(|p| PageId(page_ids[p.page].clone()))
        .collect();
    let copies = paste(model, &snippet, &on)?;

    // Place, settle, fill, show and stamp every copy; hide the template.
    let mut ops = Vec::new();
    let mut placements = Vec::with_capacity(copies.len());
    for (row, copy) in copies.iter().enumerate() {
        let leaves =
            group_leaves(model, copy).ok_or_else(|| format!("copy {} has no members", row + 1))?;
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
                key: LABEL_KEY.to_string(),
                value: Some(envelope(Value::Object(stamp.clone()))),
                caller: None,
            });
        }
        let (fill, mut images) = fill_ops(model, &leaves, records, row, spec);
        ops.extend(fill);
        // A copy's members are the template's, in its order: each picture
        // placeholder takes its record's reference, linked as Data Merge
        // links it. An empty reference leaves the frame as designed.
        for (frame, field) in graphics(model, &leaves).into_iter().zip(&pictures) {
            let Some(field) = field else { continue };
            let reference = spec.shown(records, row, field);
            let reference = reference.trim();
            if reference.is_empty() {
                continue;
            }
            let uri = image_uri(reference, spec.image_base.as_deref());
            ops.push(Mutation::PlaceImage {
                element_id: frame,
                uri: uri.clone(),
                fit: Some(fit.to_string()),
            });
            images.push(uri);
        }
        let mut placement = json!({
            "record": row,
            "page": page_ids[place.page],
            "pageIndex": place.page,
            "height": (settle.height * 100.0).round() / 100.0,
        });
        if !key.is_empty() {
            placement["key"] = Value::Object(key);
        }
        if !images.is_empty() {
            placement["images"] = json!(images);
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
    mutate(
        model,
        Mutation::Batch { ops, label: None },
        "place and fill the copies",
    )?;
    Ok(json!({
        "layout": spec.group,
        "query": spec.query,
        "copies": copies.len(),
        "pages": page_ids,
        "removed": { "copies": removed_copies, "pages": removed_pages },
        "placements": placements,
    }))
}
