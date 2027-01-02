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

//! The composite operations (engine ADR 1529): merge cells, distribute
//! columns, a guide grid, a guide to another page, swatches into a group,
//! another master, clipping masks, clear overrides, a live polygon, edits of
//! several anchors, a cut path, a barcode, styles from a text, a
//! selection's formatting, the artboard grid and names, a template field with its tag,
//! what a design constraint's fix moves, the edits of a slide deck (engine
//! ADR 1580), and breaks, page setup, headers and footers, media and an item
//! in another's place (engine ADR 1581).
//!
//! Each reads the document when it applies and answers the wire operations it
//! is made of; [`CanvasModel::apply_mutation`] applies those as one batch, so
//! it is one undo step and passes the checks each of them passes. No
//! operations: it changes nothing and leaves no step.

use std::collections::BTreeMap;

use paged_model::live_shape::{polygon_anchors_in, PolygonShape};
use paged_model::{Bounds, FrameRef, Page, Spread};
use paged_mutate::operation::{GuideOrientationSpec, PathAnchorSpec};
use paged_mutate::{ColorGroupSpec, PropertyPath, Value, ZOrderTarget};
use paged_wire::composite_ops::{
    AddArtboard, AnchorEdit, CreateCellStyleFrom, CreateGuides, EditAnchors, GuideFit,
    InsertPolygon, LineUp, MergeCells, MergedText, MoveSwatchesToGroup, PlacedPage, PlannedGuide,
    ReplaceMaster, SetTemplateField,
};
use paged_wire::item_ops::{ItemChange, TransformItems};
use paged_wire::{Address, TextCellAddr};

use super::item_ops::{self_id, stack_of};
use super::*;
use crate::element_selection::ElementId;
use crate::explain::ValueSource;

mod barcode;
mod cut;
mod placing;
mod sections;
mod slide_content;
mod slides;
mod styles;
mod text;

type Ops = Result<Vec<Mutation>, String>;

/// A width or a position this close to another is the same.
const SAME: f32 = 1e-3;

/// The page label an artboard's name is kept under, as the envelope
/// `{"v":1,"data":{"name":…}}`.
const ARTBOARD_LABEL: &str = "x-paged:paged.artboard";

/// Between an artboard and the one added beside it, pt.
const ARTBOARD_GAP: f32 = 72.0;

fn label_artboard(page: PageId, name: Option<&str>) -> Mutation {
    let label = |name| serde_json::json!({ "v": 1, "data": { "name": name } }).to_string();
    Mutation::SetPageMetadata {
        page,
        key: ARTBOARD_LABEL.into(),
        value: name.map(label).map(|l| paged_fmt::json::ascii(&l)),
        caller: None,
    }
}

/// To a hundredth of a point, as a person would type it.
fn hundredth(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

/// The formatting `createCellStyleFrom` takes from a cell.
const CELL_FORMATTING: [&str; 11] = [
    "cellFillColor",
    "cellFillTint",
    "cellTopEdgeStrokeColor",
    "cellTopEdgeStrokeWeight",
    "cellBottomEdgeStrokeColor",
    "cellBottomEdgeStrokeWeight",
    "cellLeftEdgeStrokeColor",
    "cellLeftEdgeStrokeWeight",
    "cellRightEdgeStrokeColor",
    "cellRightEdgeStrokeWeight",
    "cellVerticalJustification",
];

/// A master's id without its `MasterSpread/`, as its key is spelled.
fn bare_master(id: &str) -> &str {
    id.strip_prefix("MasterSpread/").unwrap_or(id)
}

/// The master `page` applies.
fn applied(page: &Page) -> Option<&str> {
    page.applied_master.as_deref().map(bare_master)
}

/// The edges between `count` cells of `[start, end]` split by `gutter`: both
/// edges of every gutter, or the one where it is nothing. None when the
/// gutters leave the cells no room.
fn cell_edges(start: f32, end: f32, count: u32, gutter: f32) -> Option<Vec<f32>> {
    let n = count.max(1);
    let gutter = gutter.max(0.0);
    let cell = (end - start - (n - 1) as f32 * gutter) / n as f32;
    if cell <= 0.0 || !cell.is_finite() {
        return None;
    }
    let mut out = Vec::new();
    for i in 1..n {
        let before = start + i as f32 * cell + (i - 1) as f32 * gutter;
        out.push(hundredth(before));
        if gutter > 0.0 {
            out.push(hundredth(before + gutter));
        }
    }
    Some(out)
}

/// The layer a page item is on; a group's is its top-most member's.
fn layer_of(spread: &Spread, r: FrameRef) -> Option<&str> {
    match r {
        FrameRef::TextFrame(i) => spread.text_frames.get(i)?.item_layer.as_deref(),
        FrameRef::Rectangle(i) => spread.rectangles.get(i)?.item_layer.as_deref(),
        FrameRef::Oval(i) => spread.ovals.get(i)?.item_layer.as_deref(),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i)?.item_layer.as_deref(),
        FrameRef::Polygon(i) => spread.polygons.get(i)?.item_layer.as_deref(),
        FrameRef::Instance(i) => spread.instances.get(i)?.item_layer.as_deref(),
        FrameRef::Group(i) => layer_of(spread, *spread.groups.get(i)?.members.last()?),
    }
}

/// The group `r` is a member of.
fn group_around(spread: &Spread, r: FrameRef) -> Option<FrameRef> {
    let i = spread.groups.iter().position(|g| g.members.contains(&r))?;
    Some(FrameRef::Group(i))
}

/// The clip group `r` is, or the innermost one around it.
fn clip_group_of(spread: &Spread, r: FrameRef) -> Option<FrameRef> {
    let mut at = Some(r);
    // As many steps as there are groups, in case a file holds a cycle.
    for _ in 0..=spread.groups.len() {
        match at? {
            FrameRef::Group(i) if spread.groups[i].clip => return at,
            here => at = group_around(spread, here),
        }
    }
    None
}

/// The outermost group around `r`, or `r` itself.
fn outermost(spread: &Spread, r: FrameRef) -> FrameRef {
    let mut at = r;
    for _ in 0..=spread.groups.len() {
        match group_around(spread, at) {
            Some(g) => at = g,
            None => break,
        }
    }
    at
}

/// A field's name as an XML tag name: what a tag may not hold becomes `_`,
/// and one that may not start a tag is put behind one.
fn tag_name_for(field: &str) -> String {
    let mut name = String::new();
    for c in field.trim().chars() {
        if c.is_alphanumeric() || matches!(c, '_' | '-' | '.') {
            name.push(c);
        } else if !name.ends_with('_') {
            name.push('_');
        }
    }
    match paged_mutate::apply::xml::is_tag_name(&name) {
        true => name,
        false => format!("_{name}"),
    }
}

impl CanvasModel {
    /// The operations `mutation` is made of, when it is one of those here (on
    /// the pages or, a clipping mask, on a master).
    pub(super) fn lower_composite(&self, mutation: &Mutation) -> Option<Ops> {
        let (on, master) = match mutation {
            Mutation::OnMaster { master, mutation } => (&**mutation, Some(master.as_str())),
            other => (other, None),
        };
        let ops = match on {
            Mutation::MakeClippingMask { items } => self.make_clipping_mask(items, master),
            Mutation::ReleaseClippingMask { items } => self.release_clipping_mask(items, master),
            _ if master.is_some() => return None,
            Mutation::MergeCells(m) => self.merge_cells(m),
            Mutation::DistributeColumns { table_id } => self.distribute_columns(table_id),
            Mutation::RepairConstraint { constraint_id } => self.repair_constraint(constraint_id),
            Mutation::CreateCellStyleFrom(c) => self.create_cell_style_from(c),
            Mutation::CreateGuides(g) => self.create_guides(g),
            Mutation::MoveGuide {
                guide_id,
                position,
                page: Some(page),
            } => self.move_guide_to(guide_id, *position, page),
            Mutation::MoveSwatchesToGroup(m) => self.move_swatches_to_group(m),
            Mutation::ReplaceMaster(r) => self.replace_master(r),
            Mutation::ClearOverrides { address } => self.clear_overrides(address),
            Mutation::InsertPolygon(p) => insert_polygon(p),
            Mutation::EditAnchors(e) => self.edit_anchors(e),
            Mutation::ArrangeArtboards(a) => self.arrange_artboards(a.columns, a.spacing),
            Mutation::ResizeArtboard(r) => self.resize_artboard(&r.page, r.rect),
            Mutation::NameArtboard(n) => self.name_artboard(&n.page, n.name.as_deref()),
            Mutation::AddArtboard(a) => self.add_artboard(a),
            Mutation::OrderArtboard(o) => self.order_artboard(&o.page, o.after.as_ref()),
            Mutation::SetTemplateField(f) => self.set_template_field(f),
            Mutation::MakeAlternates(a) => self.make_alternates(&a.items, &a.field),
            Mutation::CutPathAt(c) => self.cut_path_at(c),
            Mutation::InsertBarcode(b) => self.insert_barcode(b),
            Mutation::RedefineStyle(r) => self.redefine_style(r),
            Mutation::CreateParagraphStyleFrom(c) => self.create_paragraph_style_from(c),
            Mutation::FormatText(f) => self.format_text(f),
            Mutation::InsertMedia(m) => self.insert_media(m),
            Mutation::ReplaceItem(r) => self.replace_item(r),
            other => {
                return self
                    .lower_slide_op(other)
                    .or_else(|| self.lower_section_op(other))
                    .or_else(|| self.lower_vector(other));
            }
        };
        let Some(master) = master else {
            return Some(ops);
        };
        Some(ops.map(|ops| {
            ops.into_iter()
                .map(|op| Mutation::OnMaster {
                    master: master.to_string(),
                    mutation: Box::new(op),
                })
                .collect()
        }))
    }

    fn repair_constraint(&self, id: &str) -> Ops {
        use crate::constraints::{measure, ConstraintFix, ConstraintStatus};
        let ids = [id.to_string()];
        let found = measure(self, Some(&ids)).pop();
        let found = found.ok_or_else(|| format!("repairConstraint: no constraint {id}"))?;
        match found.fix {
            Some(ConstraintFix::Move { moves }) => Ok(moves
                .into_iter()
                .map(|m| {
                    let translate = Some([m.dx, m.dy]);
                    Mutation::TransformItems(TransformItems {
                        items: vec![m.member],
                        change: ItemChange {
                            translate,
                            ..ItemChange::default()
                        },
                        about: None,
                        each: false,
                        random: None,
                    })
                })
                .collect()),
            None if found.status == ConstraintStatus::Holds => Ok(Vec::new()),
            None => Err(format!("repairConstraint: {id} cannot be measured")),
            Some(_) => Err(format!("repairConstraint: no move makes {id} hold")),
        }
    }

    // ------------------------------------------------------------ tables

    fn merge_cells(&self, m: &MergeCells) -> Ops {
        let (story_id, table) = self
            .table_and_story(&m.table_id)
            .ok_or_else(|| format!("mergeCells: no table {}", m.table_id))?;
        let rows = table.header_row_count + table.body_row_count + table.footer_row_count;
        let inside = |at: u32, span: u32, of: u32| {
            span > 0 && at.checked_add(span).is_some_and(|end| end <= of)
        };
        if !inside(m.row, m.rows, rows) || !inside(m.col, m.columns, table.column_count) {
            return Err(format!(
                "mergeCells: {} by {} cells from row {}, column {} are not all in the table",
                m.rows, m.columns, m.row, m.col
            ));
        }
        let at = |row, col| {
            Some(TextCellAddr {
                table_id: m.table_id.clone(),
                row,
                col,
            })
        };
        let text_of = |row, col| self.cell_text(&m.table_id, row, col).map(|(_, text)| text);
        let mut ops = Vec::new();
        if m.keep == MergedText::All {
            let first = text_of(m.row, m.col).unwrap_or_default();
            let mut moved = Vec::new();
            for row in m.row..m.row + m.rows {
                for col in m.col..m.col + m.columns {
                    let text = text_of(row, col).filter(|t| !t.is_empty());
                    if let Some(text) = text.filter(|_| (row, col) != (m.row, m.col)) {
                        moved.push((row, col, text));
                    }
                }
            }
            if !moved.is_empty() {
                let texts: Vec<&str> = moved.iter().map(|(_, _, t)| t.as_str()).collect();
                let break_before = if first.is_empty() { "" } else { "\n" };
                ops.push(Mutation::InsertText {
                    story_id: story_id.clone(),
                    offset: first.len() as u32,
                    text: format!("{break_before}{}", texts.join("\n")),
                    cell: at(m.row, m.col),
                });
            }
            for (row, col, text) in moved {
                ops.push(Mutation::DeleteRange {
                    story_id: story_id.clone(),
                    start: 0,
                    end: text.len() as u32,
                    cell: at(row, col),
                });
            }
        }
        ops.push(Mutation::SetCellSpan {
            story_id,
            table_id: m.table_id.clone(),
            row: m.row,
            col: m.col,
            row_span: m.rows,
            column_span: m.columns,
        });
        Ok(ops)
    }

    fn distribute_columns(&self, table_id: &str) -> Ops {
        let (story_id, table) = self
            .table_and_story(table_id)
            .ok_or_else(|| format!("distributeColumns: no table {table_id}"))?;
        let widths: Option<Vec<f32>> = table
            .columns
            .iter()
            .map(|c| c.single_column_width)
            .collect();
        let widths = widths
            .filter(|w| !w.is_empty())
            .ok_or("distributeColumns: a column has no width of its own")?;
        let each = widths.iter().sum::<f32>() / widths.len() as f32;
        if widths.iter().all(|w| (w - each).abs() < SAME) {
            return Ok(Vec::new());
        }
        Ok((0..widths.len() as u32)
            .map(|col| Mutation::SetColumnWidth {
                story_id: story_id.clone(),
                table_id: table_id.to_string(),
                col,
                width: Some(each),
            })
            .collect())
    }

    fn create_cell_style_from(&self, c: &CreateCellStyleFrom) -> Ops {
        let what = |e: String| format!("createCellStyleFrom: {e}");
        let address = |a: &str| Address::parse(a).map_err(|e| what(e.to_string()));
        let cell = self
            .target_of(&address(&c.cell)?)
            .map_err(|e| what(e.to_string()))?;
        if !matches!(cell, paged_wire::VirtualTarget::Cell { .. }) {
            return Err(what(format!("{}: not a table cell", c.cell)));
        }
        let styles = &self.scene.styles.cell_styles;
        let self_id = (1..)
            .map(|n| format!("CellStyle/u{n}"))
            .find(|id| !styles.contains_key(id))
            .expect("the numbers do not run out");
        let style = address(&format!("style:cell/{self_id}"))?;
        let mut ops = vec![Mutation::CreateCellStyle {
            self_id: Some(self_id.clone()),
            name: Some(c.name.clone()),
            based_on: None,
        }];
        for path in CELL_FORMATTING {
            let value = self
                .get_property(&cell, path)
                .map_err(|e| what(e.to_string()))?;
            // A value the cell takes from its style is none of its own.
            if matches!(
                value,
                Value::Length(None) | Value::ColorRef(None) | Value::Bool(false)
            ) || matches!(&value, Value::Text(t) if t.is_empty())
            {
                continue;
            }
            ops.push(Mutation::Set {
                address: style.clone(),
                path: path.to_string(),
                value,
            });
        }
        for to in &c.apply_to {
            ops.push(Mutation::Set {
                address: address(to)?,
                path: "appliedCellStyle".to_string(),
                value: Value::Text(self_id.clone()),
            });
        }
        Ok(ops)
    }

    // ------------------------------------------------- pages and guides

    /// The spread that holds page `id`, the page's place on it, and the page.
    fn page_of(&self, id: &PageId) -> Option<(&Spread, u32, &Page)> {
        self.scene.spreads.iter().find_map(|s| {
            let pages = &s.spread.pages;
            let i = pages
                .iter()
                .position(|p| p.self_id.as_deref() == Some(id.0.as_str()))?;
            Some((&s.spread, i as u32, &pages[i]))
        })
    }

    /// The guides `g` makes, across the page first; an error when it names no
    /// page or its gutters leave no room.
    pub(crate) fn guide_grid(&self, g: &CreateGuides) -> Result<Vec<PlannedGuide>, String> {
        let (spread, _, page) = self
            .page_of(&g.page)
            .ok_or_else(|| format!("createGuides: no page {}", g.page.0))?;
        let (w, h) = (page.bounds.width(), page.bounds.height());
        let margins = (g.fit == GuideFit::Margins)
            .then(|| spread.page_margins.get(&g.page.0))
            .flatten();
        let [x0, y0, x1, y1] = margins.map_or([0.0, 0.0, w, h], |m| {
            [m.left, m.top, w - m.right, h - m.bottom]
        });
        let edges = |orientation, a, b, count, gutter| {
            let edges = cell_edges(a, b, count, gutter)
                .ok_or("createGuides: the gutters leave no room between them")?;
            Ok::<_, String>(edges.into_iter().map(move |position| PlannedGuide {
                orientation,
                position,
            }))
        };
        use GuideOrientationSpec::{Horizontal, Vertical};
        let across = edges(Horizontal, y0, y1, g.rows, g.row_gutter)?;
        let down = edges(Vertical, x0, x1, g.columns, g.column_gutter)?;
        Ok(across.chain(down).collect())
    }

    fn create_guides(&self, g: &CreateGuides) -> Ops {
        let guides = self.guide_grid(g)?;
        let (spread, page_index, _) = self.page_of(&g.page).ok_or("createGuides: no page")?;
        let spread_id = spread
            .self_id
            .as_ref()
            .ok_or("createGuides: the page's spread has no id")?;
        Ok(guides
            .into_iter()
            .map(|guide| Mutation::InsertGuide {
                spread_id: spread_id.clone(),
                orientation: guide.orientation,
                position: guide.position,
                page_index,
                spread: false,
            })
            .collect())
    }

    fn move_guide_to(&self, guide_id: &str, position: f32, page: &PageId) -> Ops {
        let missing = || format!("moveGuide: no guide {guide_id}");
        let (from, index) = guide_id
            .strip_prefix("Guide/")
            .and_then(|rest| rest.rsplit_once('/'))
            .ok_or_else(missing)?;
        let guide = self
            .scene
            .spreads
            .iter()
            .find(|s| s.spread.self_id.as_deref() == Some(from))
            .and_then(|s| s.spread.guides.get(index.parse::<usize>().ok()?))
            .ok_or_else(missing)?;
        if guide.locked {
            return Err(format!("moveGuide: {guide_id} is locked"));
        }
        let (spread, page_index, _) = self
            .page_of(page)
            .ok_or_else(|| format!("moveGuide: no page {}", page.0))?;
        if spread.self_id.as_deref() == Some(from)
            && (guide.page_index == page_index || guide.spread)
        {
            return Ok(vec![Mutation::MoveGuide {
                guide_id: guide_id.to_string(),
                position,
                page: None,
            }]);
        }
        // Made there first: it is put after the others, so this one's id
        // still names it.
        Ok(vec![
            Mutation::InsertGuide {
                spread_id: spread
                    .self_id
                    .clone()
                    .ok_or("moveGuide: the page's spread has no id")?,
                orientation: GuideOrientationSpec::from_parse(guide.orientation),
                position,
                page_index,
                spread: guide.spread,
            },
            Mutation::DeleteGuide {
                guide_id: guide_id.to_string(),
            },
        ])
    }

    fn replace_master(&self, r: &ReplaceMaster) -> Ops {
        let from = bare_master(&r.master);
        let masters = &self.scene.master_spreads;
        let known = |id: &str| {
            masters
                .contains_key(id)
                .then_some(())
                .ok_or_else(|| format!("replaceMaster: no master {id}"))
        };
        known(from)?;
        let with = r.with.as_deref().map(bare_master);
        // What `with` is based on, up the chain: none of it may be `from`.
        let mut at = with;
        for _ in 0..=masters.len() {
            let Some(id) = at else { break };
            known(id)?;
            if id == from {
                return Err(format!(
                    "replaceMaster: {} is based on {from}",
                    with.unwrap()
                ));
            }
            at = masters[id].spread.pages.iter().find_map(applied);
        }
        let on_masters = masters.values().flat_map(|m| &m.spread.pages);
        let on_pages = self.scene.spreads.iter().flat_map(|s| &s.spread.pages);
        let mut ops: Vec<Mutation> = on_pages
            .chain(on_masters)
            .filter(|p| applied(p) == Some(from))
            .filter_map(|p| p.self_id.clone())
            .map(|page| Mutation::ApplyMasterToPage {
                page: PageId(page),
                master: r.with.clone(),
            })
            .collect();
        if r.delete {
            ops.push(Mutation::DeleteMaster {
                master: r.master.clone(),
            });
        }
        Ok(ops)
    }

    /// Where `arrangeArtboards` puts every page, in page order.
    pub(crate) fn artboard_grid(
        &self,
        columns: u32,
        spacing: f32,
    ) -> Result<Vec<PlacedPage>, String> {
        if columns == 0 || spacing.is_nan() || spacing < 0.0 {
            return Err("arrangeArtboards: at least one column, and a spacing of 0 or more".into());
        }
        let origins = self.page_origins_pt();
        let pages: Vec<(PageId, (f32, f32))> = self
            .page_ids()
            .filter_map(|id| {
                let (_, _, page) = self.page_of(id)?;
                Some((id.clone(), (page.bounds.width(), page.bounds.height())))
            })
            .collect();
        let cols = columns as usize;
        let (mut widths, mut heights) = (BTreeMap::new(), BTreeMap::new());
        for (i, (_, (w, h))) in pages.iter().enumerate() {
            let col = widths.entry(i % cols).or_insert(0.0_f32);
            *col = col.max(*w);
            let row = heights.entry(i / cols).or_insert(0.0_f32);
            *row = row.max(*h);
        }
        let (x0, y0) = origins.first().copied().unwrap_or_default();
        let before = |sizes: &BTreeMap<usize, f32>, i: usize| {
            sizes.range(..i).map(|(_, s)| s + spacing).sum::<f32>()
        };
        Ok(pages
            .iter()
            .enumerate()
            .map(|(i, (page, _))| PlacedPage {
                page: page.clone(),
                origin_pt: (
                    x0 + before(&widths, i % cols),
                    y0 + before(&heights, i / cols),
                ),
            })
            .collect())
    }

    fn arrange_artboards(&self, columns: u32, spacing: f32) -> Ops {
        let places = self.artboard_grid(columns, spacing)?;
        Ok(places
            .into_iter()
            .map(|at| Mutation::PlacePage {
                page: at.page,
                origin_pt: Some(at.origin_pt),
            })
            .collect())
    }

    fn resize_artboard(&self, id: &PageId, [x, y, w, h]: [f32; 4]) -> Ops {
        let missing = || format!("resizeArtboard: no page {}", id.0);
        let (_, _, page) = self.page_of(id).ok_or_else(missing)?;
        let at = self.page_position(id).ok_or_else(missing)?;
        let (from_x, from_y) = self.page_origins_pt()[at];
        if !(w > 0.0 && h > 0.0) {
            return Err("resizeArtboard: a width and a height above 0".into());
        }
        let b = page.bounds;
        let (dx, dy) = (x - from_x, y - from_y);
        let still = |v: f32| v.abs() < SAME;
        let moved = !(still(dx) && still(dy));
        if !moved && still(w - b.width()) && still(h - b.height()) {
            return Ok(Vec::new());
        }
        // The board's own edges move with it, so what is on it stays put.
        let (top, left) = (b.top + dy, b.left + dx);
        let mut ops = vec![Mutation::ResizePage {
            page_id: id.clone(),
            bounds: (
                hundredth(top),
                hundredth(left),
                hundredth(top + h),
                hundredth(left + w),
            ),
        }];
        if moved || page.canvas_origin.is_some() {
            ops.push(Mutation::PlacePage {
                page: id.clone(),
                origin_pt: Some((x, y)),
            });
        }
        Ok(ops)
    }

    /// The name is a label of the page (`ARTBOARD_LABEL`), which goes where
    /// the page goes: a copy, `.paged`, IDML.
    fn name_artboard(&self, id: &PageId, name: Option<&str>) -> Ops {
        let (spread, _, _) = self
            .page_of(id)
            .ok_or_else(|| format!("nameArtboard: no page {}", id.0))?;
        let labels = spread.labels.get(&id.0).into_iter().flatten();
        let current = labels
            .filter(|(key, _)| key == ARTBOARD_LABEL)
            .find_map(|(_, json)| serde_json::from_str::<serde_json::Value>(json).ok());
        let name = name.map(str::trim).filter(|n| !n.is_empty());
        if current.as_ref().and_then(|c| c["data"]["name"].as_str()) == name {
            return Ok(Vec::new());
        }
        Ok(vec![label_artboard(id.clone(), name)])
    }

    /// The artboards in `range` of the order that nobody placed, placed where
    /// they are: a page's default slot follows the order, which is about to
    /// change.
    fn hold_artboards(&self, range: std::ops::RangeInclusive<usize>) -> Vec<Mutation> {
        let places = self.page_ids().zip(self.page_origins_pt()).enumerate();
        places
            .filter(|(i, _)| range.contains(i))
            .filter(|(_, (id, _))| {
                let page = self.page_of(id);
                page.is_some_and(|(_, _, p)| p.canvas_origin.is_none())
            })
            .map(|(_, (id, origin))| Mutation::PlacePage {
                page: id.clone(),
                origin_pt: Some(origin),
            })
            .collect()
    }

    fn add_artboard(&self, add: &AddArtboard) -> Ops {
        let boards: Vec<(&PageId, [f32; 4])> = self
            .page_ids()
            .zip(self.page_origins_pt())
            .filter_map(|(id, (x, y))| {
                let (_, _, page) = self.page_of(id)?;
                Some((id, [x, y, page.bounds.width(), page.bounds.height()]))
            })
            .collect();
        let i = match &add.after {
            Some(id) => boards.iter().position(|(board, _)| *board == id),
            None => boards.len().checked_sub(1),
        };
        let i = i.ok_or_else(|| match &add.after {
            Some(id) => format!("addArtboard: no page {}", id.0),
            None => "addArtboard: no page to follow".into(),
        })?;
        let (beside, [bx, by, bw, bh]) = boards[i];
        let [w, h] = add.size.unwrap_or([bw, bh]);
        if !(w > 0.0 && h > 0.0) {
            return Err("addArtboard: a width and a height above 0".into());
        }
        let [x, y] = add.at.unwrap_or_else(|| {
            let mut x = bx + bw + ARTBOARD_GAP;
            let covers = |x: f32, [ox, oy, ow, oh]: [f32; 4]| {
                x < ox + ow && ox < x + w && by < oy + oh && oy < by + h
            };
            while let Some((_, [ox, _, ow, _])) = boards.iter().find(|(_, b)| covers(x, *b)) {
                x = ox + ow + ARTBOARD_GAP;
            }
            [x, by]
        });
        let board = || PageId("$h:artboard".into());
        let mut ops = self.hold_artboards(i + 1..=boards.len());
        ops.push(Mutation::InsertPage {
            after_page_id: Some(beside.clone()),
            master_id: None,
        });
        ops.push(Mutation::BindCreated {
            handle: "artboard".into(),
        });
        if add.size.is_some() {
            ops.push(Mutation::ResizePage {
                page_id: board(),
                bounds: (0.0, 0.0, h, w),
            });
        }
        ops.push(Mutation::PlacePage {
            page: board(),
            origin_pt: Some((x, y)),
        });
        if let Some(name) = add.name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            ops.push(label_artboard(board(), Some(name)));
        }
        Ok(ops)
    }

    fn order_artboard(&self, id: &PageId, after: Option<&PageId>) -> Ops {
        let position = |id: &PageId| {
            self.page_position(id)
                .ok_or_else(|| format!("orderArtboard: no page {}", id.0))
        };
        let from = position(id)?;
        let to = match after.map(position).transpose()? {
            None => 0,
            Some(a) if a < from => a + 1,
            Some(a) => a,
        };
        if to == from {
            return Ok(Vec::new());
        }
        let mut ops = self.hold_artboards(from.min(to)..=from.max(to));
        ops.push(Mutation::MovePage {
            page: id.clone(),
            after: after.cloned(),
        });
        Ok(ops)
    }

    // ------------------------------------------------------------ colour

    fn move_swatches_to_group(&self, m: &MoveSwatchesToGroup) -> Ops {
        if m.group.is_some() && m.new_group.is_some() {
            return Err("moveSwatchesToGroup: group or newGroup, not both".into());
        }
        let groups = &self.scene.palette.color_groups;
        if let Some(id) = m.group.as_ref().filter(|id| !groups.contains_key(*id)) {
            return Err(format!("moveSwatchesToGroup: no colour group {id}"));
        }
        let mut moving: Vec<String> = Vec::new();
        for s in &m.swatches {
            if !moving.contains(s) {
                moving.push(s.clone());
            }
        }
        let mut ops = Vec::new();
        if let Some(name) = &m.new_group {
            ops.push(Mutation::CreateColorGroup {
                spec: ColorGroupSpec {
                    self_id: None,
                    name: Some(name.clone()),
                    members: moving.clone(),
                },
            });
        }
        for (id, group) in groups {
            let mut members = group.members.clone();
            if m.group.as_ref() == Some(id) {
                let new = moving.iter().filter(|s| !group.members.contains(s));
                members.extend(new.cloned());
            } else {
                members.retain(|s| !moving.contains(s));
            }
            if members != group.members {
                ops.push(Mutation::EditColorGroup {
                    group_id: id.clone(),
                    spec: ColorGroupSpec {
                        self_id: Some(id.clone()),
                        name: group.name.clone(),
                        members,
                    },
                });
            }
        }
        Ok(ops)
    }

    // ---------------------------------------------------- clipping masks

    fn make_clipping_mask(&self, items: &[ElementId], master: Option<&str>) -> Ops {
        let found = self.named_slots(items, master)?;
        let [(spread, named)] = &found[..] else {
            return Err("makeClippingMask: items of one spread".into());
        };
        if named.len() < 2 {
            return Err("makeClippingMask: at least two items, the top one clips the rest".into());
        }
        let (stack, order) = stack_of(spread, named[0]);
        if named.iter().any(|r| stack_of(spread, *r).0 != stack) {
            return Err(
                "makeClippingMask: items beside each other: none, or all, of one group".into(),
            );
        }
        let layers = paged_scene::layer_z_index(&self.scene.designmap);
        let place = |r: &FrameRef| {
            let layer = layer_of(spread, *r).and_then(|l| layers.get(l).copied());
            (layer.unwrap_or(0), order.iter().position(|o| o == r))
        };
        let mut back_to_front = named.clone();
        back_to_front.sort_by_key(place);
        let member_ids: Vec<ElementId> = back_to_front
            .iter()
            .map(|r| crate::scope::element_of(spread, *r).ok_or("an item with no id"))
            .collect::<Result<_, _>>()?;
        let mut ops = Vec::new();
        // The group clips by its last member in stacking order, which knows
        // no layers: the one on the top layer goes there first.
        let top = *back_to_front.last().expect("two at least");
        if !matches!(
            top,
            FrameRef::Rectangle(_) | FrameRef::Oval(_) | FrameRef::Polygon(_)
        ) {
            let item = &member_ids[member_ids.len() - 1];
            return Err(format!(
                "the topmost object, {} {}, cannot be a clipping path; only a rectangle, an \
                 ellipse or a path can. Bring one of those to the front",
                item.noun(),
                item.raw_id()
            ));
        }
        let front = named
            .iter()
            .filter_map(|r| order.iter().position(|o| o == r))
            .max();
        if let Some(index) = front.filter(|i| order[*i] != top) {
            ops.push(Mutation::ReorderElement {
                element_id: member_ids[member_ids.len() - 1].clone(),
                to: ZOrderTarget::Index(index),
            });
        }
        ops.push(Mutation::CreateGroup {
            member_ids,
            clip: true,
        });
        Ok(ops)
    }

    fn release_clipping_mask(&self, items: &[ElementId], master: Option<&str>) -> Ops {
        let mut ops = Vec::new();
        let mut groups = Vec::new();
        for (spread, named) in self.named_slots(items, master)? {
            let element = |r: FrameRef| {
                crate::scope::element_of(spread, r)
                    .ok_or("releaseClippingMask: an item with no id cannot be addressed")
            };
            // The stacking order as it will be when each operation applies.
            let (_, mut order) = stack_of(spread, outermost(spread, named[0]));
            let mut placed = Vec::new();
            for r in named {
                if let Some(group) = clip_group_of(spread, r) {
                    let id = self_id(spread, group).unwrap_or_default().to_string();
                    if !groups.contains(&id) {
                        groups.push(id);
                    }
                    continue;
                }
                let pasted = self_id(spread, r).and_then(|id| spread.nested_children.get(id));
                for child in pasted.into_iter().flatten() {
                    ops.push(Mutation::ReleaseFrom {
                        child_id: element(*child)?,
                    });
                    order.push(*child);
                    placed.push((outermost(spread, r), *child));
                }
            }
            for (frame, child) in placed {
                order.retain(|r| *r != child);
                let Some(index) = order.iter().position(|r| *r == frame) else {
                    continue;
                };
                order.insert(index, child);
                ops.push(Mutation::ReorderElement {
                    element_id: element(child)?,
                    to: ZOrderTarget::Index(index),
                });
            }
        }
        // Last: a dissolved group's members take its place in the order.
        ops.extend(
            groups
                .into_iter()
                .map(|group_id| Mutation::DissolveGroup { group_id }),
        );
        if ops.is_empty() {
            return Err("releaseClippingMask: no clipping mask, and nothing pasted in".into());
        }
        Ok(ops)
    }

    // -------------------------------------------------------------- text

    fn clear_overrides(&self, address: &str) -> Ops {
        let target = Address::parse(address).map_err(|e| format!("clearOverrides: {e}"))?;
        let report = self.provenance(&crate::provenance::ProvenanceQuery {
            items: vec![crate::provenance::ProvenanceItem {
                address: address.to_string(),
                paths: Vec::new(),
            }],
        });
        let item = &report.items[0];
        if !item.found {
            let why = item.error.as_deref().unwrap_or("nothing is there");
            return Err(format!("clearOverrides: {address}: {why}"));
        }
        let mut paths: Vec<&String> = Vec::new();
        for fact in item
            .facts
            .iter()
            .chain(item.runs.iter().flat_map(|r| &r.properties))
        {
            let own = matches!(
                fact.source,
                ValueSource::Character | ValueSource::Paragraph | ValueSource::Item
            );
            if let Some(path) = fact.path.as_ref().filter(|p| own && !paths.contains(p)) {
                paths.push(path);
            }
        }
        Ok(paths
            .into_iter()
            .map(|path| Mutation::ClearProperty {
                address: target.clone(),
                path: path.clone(),
            })
            .collect())
    }

    // ------------------------------------------------------------- paths

    fn edit_anchors(&self, e: &EditAnchors) -> Ops {
        let id = e.item.raw_id();
        let path = self
            .path_anchors(&e.item)
            .ok_or_else(|| format!("editAnchors: {id} has no path"))?;
        let mut picked = e.anchors.clone();
        picked.sort_unstable();
        picked.dedup();
        if let Some(i) = picked.iter().find(|i| **i as usize >= path.anchors.len()) {
            return Err(format!("editAnchors: {id} has no anchor {i}"));
        }
        let to_page = path
            .item_transform
            .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let inner = |dx: f32, dy: f32| {
            let [a, b, c, d, ..] = to_page;
            let det = a * d - b * c;
            match det == 0.0 || !det.is_finite() {
                true => (dx, dy),
                false => ((d * dx - c * dy) / det, (a * dy - b * dx) / det),
            }
        };
        let shift = |i: u32, (dx, dy): (f32, f32)| {
            use paged_mutate::PathPointRole as Role;
            let p = &path.anchors[i as usize];
            [
                (Role::Anchor, p.anchor),
                (Role::Left, p.left),
                (Role::Right, p.right),
            ]
            .map(|(role, [x, y])| Mutation::PathPointSet {
                element_id: e.item.clone(),
                index: i,
                role,
                position: [x + dx, y + dy],
            })
        };
        Ok(match &e.edit {
            AnchorEdit::Move([dx, dy]) if *dx == 0.0 && *dy == 0.0 => Vec::new(),
            AnchorEdit::Move([dx, dy]) => {
                let by = inner(*dx, *dy);
                picked.into_iter().flat_map(|i| shift(i, by)).collect()
            }
            AnchorEdit::LineUp(axis) => {
                let on_page = |i: &u32| {
                    let [x, y] = path.anchors[*i as usize].anchor;
                    let [a, b, c, d, tx, ty] = to_page;
                    match axis {
                        LineUp::Horizontal => b * x + d * y + ty,
                        LineUp::Vertical => a * x + c * y + tx,
                    }
                };
                if picked.len() < 2 {
                    return Ok(Vec::new());
                }
                let mean = picked.iter().map(on_page).sum::<f32>() / picked.len() as f32;
                picked
                    .iter()
                    .map(|i| (*i, mean - on_page(i)))
                    .filter(|(_, off)| off.abs() > 1e-6)
                    .flat_map(|(i, off)| match axis {
                        LineUp::Horizontal => shift(i, inner(0.0, off)),
                        LineUp::Vertical => shift(i, inner(off, 0.0)),
                    })
                    .collect()
            }
            AnchorEdit::Smooth(smooth) => picked
                .into_iter()
                .map(|index| Mutation::PathPointCurveType {
                    element_id: e.item.clone(),
                    index,
                    smooth: *smooth,
                })
                .collect(),
            // The last first: each one gone moves those after it.
            AnchorEdit::Remove => picked
                .into_iter()
                .rev()
                .map(|index| Mutation::PathPointRemove {
                    element_id: e.item.clone(),
                    index,
                })
                .collect(),
        })
    }

    // ---------------------------------------------------------- template

    fn set_template_field(&self, f: &SetTemplateField) -> Ops {
        let item = f.item.raw_id().to_string();
        let mut ops = vec![Mutation::SetPluginMetadata {
            element_id: f.item.clone(),
            key: paged_template::TEMPLATE_KEY.to_string(),
            value: f.policy.as_ref().map(paged_template::write_envelope),
            caller: None,
        }];
        let field = f.policy.as_ref().and_then(|p| p.field.as_ref());
        let Some(field) = field else {
            if paged_mutate::apply::xml::is_tagged(&self.scene, &item) {
                ops.push(Mutation::UntagItem { item });
            }
            return Ok(ops);
        };
        ops.push(Mutation::SetElementProperty {
            element_id: f.item.clone(),
            path: PropertyPath::ItemName,
            value: Value::Text(field.name.clone()),
        });
        use paged_template::TemplateFieldKind as Kind;
        if matches!(field.kind, Kind::Text | Kind::Image) {
            ops.push(Mutation::TagItem {
                item: item.clone(),
                tag: tag_name_for(&field.name),
                self_id: None,
            });
            for (name, value) in paged_template::field_attributes(field) {
                ops.push(Mutation::SetXmlAttribute {
                    element: item.clone(),
                    name,
                    value,
                });
            }
        }
        Ok(ops)
    }

    fn make_alternates(&self, items: &[ElementId], field: &str) -> Ops {
        let field = field.trim();
        if field.is_empty() || items.len() < 2 {
            return Err("makeAlternates: a field name and at least two items".into());
        }
        let mut members = Vec::new();
        let mut ops = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let has = match self.get_property(
                &paged_wire::VirtualTarget::Element {
                    element_id: item.clone(),
                },
                "itemName",
            ) {
                Ok(Value::Text(name)) => Some(name).filter(|n| !n.trim().is_empty()),
                Ok(_) => None,
                Err(e) => return Err(format!("makeAlternates: {e}")),
            };
            let name = has.clone().unwrap_or_else(|| format!("{field}-{}", i + 1));
            if has.is_none() {
                ops.push(Mutation::SetElementProperty {
                    element_id: item.clone(),
                    path: PropertyPath::ItemName,
                    value: Value::Text(name.clone()),
                });
            }
            ops.push(Mutation::SetElementProperty {
                element_id: item.clone(),
                path: PropertyPath::ElementVisible,
                value: Value::Bool(i == 0),
            });
            members.push(name);
        }
        let (index, _) = paged_template::PolicyIndex::build(&self.scene);
        let mut policy = index.document().cloned().unwrap_or_default();
        policy.order.retain(|n| n != field);
        policy.order.push(field.to_string());
        policy.alternates.insert(
            field.to_string(),
            paged_template::FieldDef {
                members,
                ..paged_template::FieldDef::new(
                    field,
                    paged_template::TemplateFieldKind::Alternates,
                )
            },
        );
        ops.push(Mutation::SetDocumentMetadata {
            key: paged_template::TEMPLATE_KEY.to_string(),
            value: Some(paged_template::write_envelope(&policy)),
            caller: None,
        });
        Ok(ops)
    }
}

/// Whether a composite makes a page item a later child of its batch can name.
pub(super) fn creates(m: &Mutation) -> bool {
    match m {
        Mutation::InsertPolygon { .. }
        | Mutation::InsertBarcode { .. }
        | Mutation::MakeClippingMask { .. }
        | Mutation::InsertPlaceholder { .. }
        | Mutation::InsertMedia { .. }
        | Mutation::ReplaceItem { .. }
        | Mutation::InsertArc(_)
        | Mutation::InsertSpiral(_)
        | Mutation::InsertFlare(_)
        | Mutation::ReplaceWithPicture(_)
        | Mutation::TraceImage(_) => true,
        Mutation::PaintStroke(p) => p.unite_with.is_empty(),
        _ => false,
    }
}

fn insert_polygon(p: &InsertPolygon) -> Ops {
    let [top, left, bottom, right] = p.bounds;
    if !(bottom > top && right > left) {
        return Err("insertPolygon: bounds are [top, left, bottom, right]".into());
    }
    let circle = Bounds {
        top,
        left,
        bottom,
        right,
    };
    let shape = PolygonShape::new(p.sides, p.star_inset);
    let anchors = polygon_anchors_in(circle, PolygonShape::new(shape.sides, 0.0));
    let created = ElementId::Polygon("$created".into());
    let set = |path, value| Mutation::SetElementProperty {
        element_id: created.clone(),
        path,
        value: Value::Length(Some(value)),
    };
    let mut ops = vec![
        Mutation::InsertPath {
            page_id: p.page_id.clone(),
            anchors: anchors.iter().map(PathAnchorSpec::from_parse).collect(),
            open: false,
            smooth: false,
        },
        set(PropertyPath::FrameShapeSides, shape.sides as f32),
    ];
    if shape.is_star() {
        ops.push(set(PropertyPath::FrameShapeStarInset, shape.star_inset));
    }
    Ok(ops)
}
