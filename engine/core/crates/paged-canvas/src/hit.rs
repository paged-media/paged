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

//! Hit testing.
//!
//! Given a document-space point inside a known page, return the
//! topmost *selectable* element under the pointer. "Topmost" means the
//! same paint order the renderer follows — layer order first
//! (`paged_scene::layer_z_index`), then document order within a layer.
//!
//! Z-order direction (cycle-8): the renderer paints layers in
//! **ascending** `layer_z` (designmap[0] = backmost, paints first; the
//! highest-z layer paints last and lands on top). So "topmost" is the
//! **highest** `layer_z`, then the **last**-painted (highest
//! `doc_order`) item within that layer. This hit-tester must sort that
//! way or selection disagrees with what the user sees on multi-layer
//! documents.
//!
//! Containment is **oriented**: the point is inverse-transformed into
//! each candidate frame's content-box space and tested against its raw
//! `bounds`. A 45°-rotated frame's empty AABB corners are correctly
//! excluded (AC-E-12).
//!
//! Layer gating mirrors the renderer's `visible && printable` rule for
//! visibility, and additionally drops items on `locked` layers — the
//! selection layer is the first consumer of `locked` (per IDML spec,
//! the renderer ignores it).
//!
//! Group descent: when iterating, group members are enqueued at the
//! group's document position. Group members' `item_transform` already
//! composes the group's transform (per
//! `crates/paged-parse/src/spread.rs:141-144`), so no additional
//! composition is needed. The topmost hit returned is the **leaf**, and
//! the containing group ancestry is reported via `group_chain` so the
//! UI can support an "enter group" gesture.

use crate::hit_reach::{at_least, within_reach};
use std::collections::HashMap;

use paged_model::{Bounds, FrameRef, Group, Spread};
use paged_renderer::{BuiltDocument, BuiltPage, LineLayout, PageId};

use crate::channel::HitFilter;
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// Result of a hit test. Element-aware shape — the typed `element`
/// field is the new canonical identifier (Phase A), while
/// `frame_id` is kept as a back-compat alias for callers that haven't
/// migrated. `group_chain` is the outer-most group id first; empty
/// when the leaf is not nested in any group. `item_transform` is the
/// composed affine on the hit element so the overlay can draw an
/// oriented selection chrome.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct HitTestResult {
    pub element: Option<ElementId>,
    pub frame_id: Option<String>,
    pub story_id: Option<String>,
    /// AABB of the transformed corners, in page-local coords. Useful
    /// for callers that want a quick rectangle (e.g. a hover badge);
    /// for the oriented selection chrome use `bounds` + `item_transform`.
    pub frame_bounds: Option<[f32; 4]>,
    /// The frame's raw `GeometricBounds` (content-box space), in IDML
    /// `[top, left, bottom, right]` order. Combine with
    /// `item_transform` (page space: the hit page's origin folded in) to
    /// draw an oriented box on the page.
    pub bounds: Option<[f32; 4]>,
    pub item_transform: Option<[f32; 6]>,
    pub group_chain: Vec<String>,
    pub offset_within_story: Option<u32>,
    /// W3.A1 — set when the doc-point landed inside a table cell of the
    /// hit frame's story. Carries `(tableId, row, col)` so the canvas
    /// can select / mutate the cell. `None` when the hit frame has no
    /// table, or the point fell in the frame but outside the table grid.
    pub table_context: Option<TableHitContext>,
}

/// W3.A1 — the table cell a hit landed in. Page-local cell geometry is
/// retained on the `BuiltPage` at table-emit time (`cell_rects`); the
/// hit-tester resolves the topmost cell whose rect contains the
/// page-local point.
#[derive(Debug, Clone, PartialEq)]
pub struct TableHitContext {
    /// `<Table Self="…">` id.
    pub table_id: String,
    /// Zero-based row (template row; header / footer replays resolve to
    /// their source row).
    pub row: u32,
    /// Zero-based column.
    pub col: u32,
}

/// v79 (engine ADR 1011, amendment 1) — how a marquee takes an item
/// (`UXI-SEL-008`): `Intersect`, everything its rectangle touches (the
/// default, and what a marquee always did); `Contain`, only what lies
/// wholly inside it. The editor picks one by the drag's direction.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    PartialEq,
    Eq,
    serde::Serialize,
    serde::Deserialize,
    tsify_next::Tsify,
)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum MarqueeMode {
    #[default]
    Intersect,
    Contain,
}

/// v79 (engine ADR 1011, amendment 1) — what a marquee answers with, the
/// rule a click follows (`UXI-SEL-009`, `UXI-SEL-011`). Without a scope a
/// marquee answers the leaves it took, as it always did.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, tsify_next::Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum MarqueeScope {
    /// The document's top level: each leaf counts as its outermost group
    /// (or itself, ungrouped).
    Document,
    /// Inside the entered group `id`: only its members are taken, each
    /// leaf counting as the child of `id` that holds it.
    Group { id: String },
}

impl CanvasModel {
    /// Marquee-select every selectable element whose oriented bounds
    /// intersect `rect_in_page` (page-local coords,
    /// `[top, left, bottom, right]`). Returns element ids in paint
    /// order, top-first — same ordering as `hit_test`. Layer-visibility
    /// and locked gating mirror `hit_test`. Group descent already
    /// applied; returned ids are leaves.
    ///
    /// Intersection uses the Separating Axis Theorem so a marquee
    /// that crosses only an edge of a rotated frame (no corners
    /// inside) is correctly counted. AC-E-11.
    pub fn marquee_hits(&self, page_id: &PageId, rect_in_page: [f32; 4]) -> Vec<ElementId> {
        self.marquee_hits_with(page_id, rect_in_page, MarqueeMode::Intersect, None)
    }

    /// v79 (engine ADR 1011, amendment 1) — the marquee with its `mode`
    /// and `scope`, across pages and from the pasteboard.
    ///
    /// `rect_in_page` is in `page_id`'s page-local pt and is NOT clamped
    /// to the page: it may start on the pasteboard and cross other pages.
    /// It is a rectangle on the canvas (each page sits at its
    /// `canvas_origin`, engine ADR 1011), and every page sees it through
    /// its own place there: an item is taken by what the rectangle covers
    /// of a page that draws it (a page it overlaps; the nearest page of
    /// its spread for an item on the pasteboard), so the marquee takes
    /// what the user sees under it, page or pasteboard.
    ///
    /// The answer, top-first, is promoted by `scope` (see
    /// [`MarqueeScope`]). In `Contain` mode a promoted group is taken
    /// when every member the marquee may take lies inside the rectangle.
    pub fn marquee_hits_with(
        &self,
        page_id: &PageId,
        rect_in_page: [f32; 4],
        mode: MarqueeMode,
        scope: Option<&MarqueeScope>,
    ) -> Vec<ElementId> {
        let Some(anchor) = self.page(page_id) else {
            return Vec::new();
        };
        let [t, l, bm, r] = rect_in_page;
        if ![t, l, bm, r].iter().all(|v| v.is_finite()) {
            return Vec::new();
        }
        // The rectangle on the canvas.
        let (ax, ay) = anchor.canvas_origin;
        let canvas = [
            (l + ax, t + ay),
            (r + ax, t + ay),
            (r + ax, bm + ay),
            (l + ax, bm + ay),
        ];
        // The rectangle as `page` sees it, in its spread's coordinates.
        // W1.9 — a spread with a rotation/scale (`spread_transform`) maps
        // the corners back through its inverse and takes their AABB, a
        // conservative over-approximation of the rotated rectangle.
        let rect_on = |page: &BuiltPage| -> [f32; 4] {
            let (cx, cy) = page.canvas_origin;
            let (ox, oy) = page.spread_origin;
            let (mut min_x, mut min_y, mut max_x, mut max_y) = (
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            );
            for &(x, y) in &canvas {
                let (sx, sy) = invert_spread_transform(page.spread_transform, (x - cx, y - cy));
                min_x = min_x.min(sx);
                min_y = min_y.min(sy);
                max_x = max_x.max(sx);
                max_y = max_y.max(sy);
            }
            [min_y + oy, min_x + ox, max_y + oy, max_x + ox]
        };

        let scene = self.scene();
        let designmap = &scene.designmap;
        let layer_renders = paged_scene::build_layer_render_map(designmap);
        let layer_lockeds = paged_scene::build_layer_locked_map(designmap);
        let layer_z = paged_scene::layer_z_index(designmap);
        // Engine ADR 1000 — a marquee takes only what the session may select.
        let selectability = self.selectability();
        let hide_nonprinting = self.view_settings().hide_nonprinting;

        struct Leaf {
            order: (usize, usize),
            id: ElementId,
            chain: Vec<String>,
            touched: bool,
            inside: bool,
        }
        let mut leaves: Vec<Leaf> = Vec::new();
        for parsed in &scene.spreads {
            // This spread's built pages, with their boxes in spread space.
            let pages: Vec<(&BuiltPage, Bounds)> = parsed
                .spread
                .pages
                .iter()
                .filter_map(|p| {
                    let id = p.self_id.as_deref()?;
                    let built = self.built().pages.iter().find(|b| b.id.as_str() == id)?;
                    Some((built, transform_bbox(p.bounds, p.item_transform)))
                })
                .collect();
            if pages.is_empty() {
                continue;
            }
            let rects: Vec<[f32; 4]> = pages.iter().map(|(p, _)| rect_on(p)).collect();
            for c in &collect_candidates(&parsed.spread, &layer_z) {
                if !paged_scene::lookup_layer_render_visible(
                    &layer_renders,
                    c.item_layer.as_deref(),
                ) {
                    continue;
                }
                if paged_scene::lookup_layer_locked(&layer_lockeds, c.item_layer.as_deref()) {
                    continue;
                }
                if !selectability.allows(c.element_id.raw_id()) {
                    continue;
                }
                if hide_nonprinting && c.nonprinting {
                    continue;
                }
                let bbox = transform_bbox(c.bounds, c.item_transform);
                let drawn_on = drawn_on_pages(bbox, &pages);
                let mut leaf = Leaf {
                    order: (c.layer_z, c.doc_order),
                    id: c.element_id.clone(),
                    chain: c.group_chain.clone(),
                    touched: false,
                    inside: false,
                };
                for i in drawn_on {
                    let rect = rects[i];
                    leaf.touched |= obb_intersects_aabb(c.bounds, c.item_transform, rect);
                    leaf.inside |= obb_inside_aabb(c.bounds, c.item_transform, rect);
                }
                leaves.push(leaf);
            }
        }

        // Promote each leaf to what the scope answers with; a leaf out of
        // the scope is not taken.
        let promoted = |leaf: &Leaf| -> Option<ElementId> {
            match scope {
                None => Some(leaf.id.clone()),
                Some(MarqueeScope::Document) => Some(match leaf.chain.first() {
                    Some(outer) => ElementId::Group(outer.clone()),
                    None => leaf.id.clone(),
                }),
                Some(MarqueeScope::Group { id }) => {
                    let at = leaf.chain.iter().position(|g| g == id)?;
                    Some(match leaf.chain.get(at + 1) {
                        Some(child) => ElementId::Group(child.clone()),
                        None => leaf.id.clone(),
                    })
                }
            }
        };
        // (id, its top-most leaf's paint order, any leaf touched, every
        // leaf inside)
        let mut taken: Vec<(ElementId, (usize, usize), bool, bool)> = Vec::new();
        for leaf in &leaves {
            let Some(id) = promoted(leaf) else { continue };
            match taken.iter_mut().find(|(t, ..)| *t == id) {
                Some(entry) => {
                    entry.1 = entry.1.max(leaf.order);
                    entry.2 |= leaf.touched;
                    entry.3 &= leaf.inside;
                }
                None => taken.push((id, leaf.order, leaf.touched, leaf.inside)),
            }
        }
        let mut hits: Vec<((usize, usize), ElementId)> = taken
            .into_iter()
            .filter(|(_, _, touched, inside)| match mode {
                MarqueeMode::Intersect => *touched,
                MarqueeMode::Contain => *inside,
            })
            .map(|(id, order, ..)| (order, id))
            .collect();
        // Top-first (cycle-8): the renderer paints ascending layer_z
        // (designmap[0] = backmost), so the topmost item is the
        // HIGHEST layer_z, then the last-painted (highest doc_order)
        // within that layer.
        hits.sort_by_key(|(order, _)| std::cmp::Reverse(*order));
        hits.into_iter().map(|(_, id)| id).collect()
    }

    /// The item that draws `rect` (page-local `[top, left, bottom, right]`)
    /// on the page: the one whose box is `rect`'s to a few points, else the
    /// smallest one around its middle. Unlike a hit test it finds locked
    /// items and those under others. For a check that measured the drawn
    /// page and names what it found.
    pub fn item_drawing(&self, page_id: &PageId, rect: [f32; 4]) -> Option<ElementId> {
        const SAME_BOX_PT: f32 = 4.0;
        let page = self.page(page_id)?;
        let [t, l, b, r] = rect;
        let corners = [(l, t), (r, t), (r, b), (l, b)].map(|p| {
            let (x, y) = invert_spread_transform(page.spread_transform, p);
            (x + page.spread_origin.0, y + page.spread_origin.1)
        });
        let fold = |f: fn(f32, f32) -> f32, i: f32, x: bool| {
            corners.iter().map(|c| if x { c.0 } else { c.1 }).fold(i, f)
        };
        let (l, r) = (
            fold(f32::min, f32::INFINITY, true),
            fold(f32::max, f32::NEG_INFINITY, true),
        );
        let (t, b) = (
            fold(f32::min, f32::INFINITY, false),
            fold(f32::max, f32::NEG_INFINITY, false),
        );
        let (cx, cy) = ((l + r) * 0.5, (t + b) * 0.5);
        let designmap = &self.scene().designmap;
        let renders = paged_scene::build_layer_render_map(designmap);
        let layer_z = paged_scene::layer_z_index(designmap);
        let spread = self.scene().spreads.iter().find(|s| {
            s.spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(page_id.as_str()))
        })?;
        let mut same: Option<(f32, ElementId)> = None;
        let mut around: Option<(f32, ElementId)> = None;
        for c in collect_candidates(&spread.spread, &layer_z) {
            if !paged_scene::lookup_layer_render_visible(&renders, c.item_layer.as_deref()) {
                continue;
            }
            let q = transform_bbox(c.bounds, c.item_transform);
            let off = [q.left - l, q.right - r, q.top - t, q.bottom - b]
                .into_iter()
                .fold(0.0f32, |m, d| m.max(d.abs()));
            if off <= SAME_BOX_PT && same.as_ref().is_none_or(|(o, _)| off < *o) {
                same = Some((off, c.element_id.clone()));
            }
            let area = (q.right - q.left) * (q.bottom - q.top);
            if q.left <= cx
                && cx <= q.right
                && q.top <= cy
                && cy <= q.bottom
                && around.as_ref().is_none_or(|(a, _)| area < *a)
            {
                around = Some((area, c.element_id.clone()));
            }
        }
        same.or(around).map(|(_, id)| id)
    }

    /// Hit-test a document-space point inside a page. Returns the
    /// topmost selectable element under the point, in paint order.
    ///
    /// `doc_point` is in page-inner coords — the same space the
    /// renderer's `BuiltPage::list` commands use.
    pub fn hit_test(&self, page_id: &PageId, doc_point: (f32, f32)) -> HitTestResult {
        self.hit_test_filtered(page_id, doc_point, HitFilter::Any)
    }

    /// Hit-test with an explicit filter. The text tool sends
    /// `HitFilter::Text`; the select tool sends `Frame` or `Any`.
    pub fn hit_test_filtered(
        &self,
        page_id: &PageId,
        doc_point: (f32, f32),
        filter: HitFilter,
    ) -> HitTestResult {
        let Some(built_page) = self.page(page_id) else {
            return HitTestResult::default();
        };
        let (page_origin_x, page_origin_y) = built_page.spread_origin;
        // W1.9 — undo the spread-level rotation/scale the renderer applied
        // about the page origin (`frame_outer_transform` =
        // spread_transform ∘ translate(-origin) ∘ item_transform), so the
        // page-local pointer lands back in spread-inner coords where the
        // candidate frames' `item_transform`s live. IDENTITY (the common
        // case) makes this the plain `doc_point + spread_origin` shift.
        let local = invert_spread_transform(built_page.spread_transform, doc_point);
        let spread_point = (local.0 + page_origin_x, local.1 + page_origin_y);

        let scene = self.scene();
        let designmap = &scene.designmap;
        let layer_renders = paged_scene::build_layer_render_map(designmap);
        let layer_lockeds = paged_scene::build_layer_locked_map(designmap);
        let layer_z = paged_scene::layer_z_index(designmap);

        // Engine ADR 1000 — a session that may not select an item does not
        // hit it; the point falls through to what lies beneath.
        let selectability = self.selectability();
        let hide_nonprinting = self.view_settings().hide_nonprinting;
        let reach = self.hit_reach();
        for parsed in &scene.spreads {
            let on_this_spread = parsed
                .spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(page_id.as_str()) || p.self_id.is_none());
            if !on_this_spread {
                continue;
            }

            let mut candidates = collect_candidates(&parsed.spread, &layer_z);
            // Top-first (cycle-8): the renderer paints ascending
            // layer_z (designmap[0] = backmost), so the topmost item is
            // the HIGHEST layer_z, then the last-painted (highest
            // doc_order) within that layer. Returning the first
            // point-containing candidate then yields the visually
            // topmost frame.
            candidates
                .sort_by_key(|c| (std::cmp::Reverse(c.layer_z), std::cmp::Reverse(c.doc_order)));

            for c in &candidates {
                if !paged_scene::lookup_layer_render_visible(
                    &layer_renders,
                    c.item_layer.as_deref(),
                ) {
                    continue;
                }
                if paged_scene::lookup_layer_locked(&layer_lockeds, c.item_layer.as_deref()) {
                    continue;
                }
                if !filter_allows(filter, c) {
                    continue;
                }
                if !selectability.allows(c.element_id.raw_id()) {
                    continue;
                }
                // Engine ADR 1306 — an item the screen leaves off is not
                // hit, as a hidden one is not (F-41).
                if hide_nonprinting && c.nonprinting {
                    continue;
                }
                let hit_box = within_reach(c.hit_bounds, c.item_transform, reach);
                if !point_in_oriented_frame(spread_point, hit_box, c.item_transform) {
                    continue;
                }

                // W3.A1 — resolve the table cell under the pointer, if
                // the hit frame's story owns a table whose cells landed
                // on this page. `doc_point` and `cell_rects` are both
                // page-local pt.
                let table_context = c
                    .parent_story
                    .as_deref()
                    .and_then(|sid| table_cell_at_point(built_page, sid, doc_point));
                // W1.13 — when the click landed in a cell, the caret
                // offset is CELL-LOCAL (into that cell's paragraph
                // stream), not a body offset. Resolve it against the
                // cell's own LineLayout set so a click maps to the right
                // glyph inside the cell. Outside any cell, fall back to
                // the body story offset.
                let offset = match (c.parent_story.as_deref(), table_context.as_ref()) {
                    (Some(sid), Some(tc)) => {
                        let addr = paged_renderer::CellAddr {
                            table_id: tc.table_id.clone(),
                            row: tc.row,
                            col: tc.col,
                        };
                        Some(cell_offset_at_point(self.built(), sid, &addr, doc_point))
                    }
                    (Some(sid), None) => story_offset_at_point(
                        self.built(),
                        sid,
                        page_id,
                        Some(c.element_id.raw_id()),
                        doc_point,
                    ),
                    (None, _) => None,
                };
                let bbox = transform_bbox(c.bounds, c.item_transform);
                return HitTestResult {
                    element: Some(c.element_id.clone()),
                    frame_id: Some(c.element_id.raw_id().to_string()),
                    story_id: c.parent_story.clone(),
                    frame_bounds: Some(bbox_to_page_local(bbox, page_origin_x, page_origin_y)),
                    bounds: Some([c.bounds.top, c.bounds.left, c.bounds.bottom, c.bounds.right]),
                    // In the hit page's space, like `frame_bounds`.
                    item_transform: crate::model::page_space_transform(
                        Some(built_page),
                        c.item_transform,
                    ),
                    group_chain: c.group_chain.clone(),
                    offset_within_story: offset,
                    table_context,
                };
            }
        }
        HitTestResult::default()
    }
}

/// W1.9 — map a page-local point back through the inverse of the page's
/// spread-level rotation/scale (`spread_transform`, applied by the
/// renderer about the page origin). For the common identity transform
/// this returns the point unchanged, so the hit-test math is exactly the
/// pre-W1.9 plain origin shift. A singular transform (never produced by a
/// real IDML spread) also falls through unchanged.
fn invert_spread_transform(
    spread_transform: paged_compose::Transform,
    point: (f32, f32),
) -> (f32, f32) {
    if spread_transform == paged_compose::Transform::IDENTITY {
        return point;
    }
    match spread_transform.inverse() {
        Some(inv) => inv.apply(point.0, point.1),
        None => point,
    }
}

fn filter_allows(filter: HitFilter, c: &Candidate) -> bool {
    match filter {
        HitFilter::Any | HitFilter::Frame => true,
        HitFilter::Text => c.is_text,
    }
}

/// W3.A1 — find the table cell whose retained page-local rect contains
/// `doc_point` (page-local pt), restricting to cells of `story_id`.
/// Returns the LAST matching cell in emit order — header / footer
/// replays are pushed after body rows, but a body row and a replayed
/// header never overlap geometrically, so the order doesn't change the
/// result; the explicit last-match is just a deterministic tiebreak for
/// the (degenerate) zero-area-rect case. `None` when the point isn't in
/// any of this story's cells.
fn table_cell_at_point(
    page: &BuiltPage,
    story_id: &str,
    doc_point: (f32, f32),
) -> Option<TableHitContext> {
    let (px, py) = doc_point;
    let mut found: Option<TableHitContext> = None;
    for cr in &page.cell_rects {
        if cr.story_id != story_id {
            continue;
        }
        let [x, y, w, h] = cr.rect;
        if px >= x && px < x + w && py >= y && py < y + h {
            found = Some(TableHitContext {
                table_id: cr.table_id.clone(),
                row: cr.row,
                col: cr.col,
            });
        }
    }
    found
}

/// One selectable item, in spread-coord geometry.
#[derive(Debug, Clone)]
pub(crate) struct Candidate {
    pub element_id: ElementId,
    pub bounds: Bounds,
    /// Engine ADR 1042 — where the item can be hit: its bounds, grown to
    /// what its live vector effects draw (a Zig Zag past the edge, a
    /// Transform copy beside it). Selection still reports `bounds`.
    pub hit_bounds: Bounds,
    pub item_transform: Option<[f32; 6]>,
    pub item_layer: Option<String>,
    pub is_text: bool,
    pub parent_story: Option<String>,
    pub group_chain: Vec<String>,
    pub layer_z: usize,
    pub doc_order: usize,
    /// The item is marked nonprinting: off the screen, and so not hit,
    /// while the view hides nonprinting items (engine ADR 1306).
    pub nonprinting: bool,
}

pub(crate) fn collect_candidates(
    spread: &Spread,
    layer_z: &HashMap<&str, usize>,
) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let mut doc_order: usize = 0;

    // The parser fills `frames_in_order` with top-level frames + group
    // markers in XML order (group members live inside the group, not
    // in this vec). Legacy fixtures whose parser revision predates the
    // field fall back to a flat per-kind concatenation.
    let order: Vec<FrameRef> = if !spread.frames_in_order.is_empty() {
        spread.frames_in_order.clone()
    } else {
        let mut v: Vec<FrameRef> = Vec::new();
        for i in 0..spread.text_frames.len() {
            v.push(FrameRef::TextFrame(i));
        }
        for i in 0..spread.rectangles.len() {
            v.push(FrameRef::Rectangle(i));
        }
        for i in 0..spread.ovals.len() {
            v.push(FrameRef::Oval(i));
        }
        for i in 0..spread.graphic_lines.len() {
            v.push(FrameRef::GraphicLine(i));
        }
        for i in 0..spread.polygons.len() {
            v.push(FrameRef::Polygon(i));
        }
        v
    };

    for fr in &order {
        push_frame_ref(spread, *fr, &[], layer_z, &mut out, &mut doc_order);
    }
    out
}

/// `bounds` grown to an effected outline's box, if there is one.
fn effected_bounds(
    bounds: Bounds,
    fx: Option<std::sync::Arc<paged_vector_fx::Effected>>,
) -> Bounds {
    let Some(b) = fx.and_then(|fx| fx.shape.bounds()) else {
        return bounds;
    };
    Bounds {
        top: bounds.top.min(b.y0 as f32),
        left: bounds.left.min(b.x0 as f32),
        bottom: bounds.bottom.max(b.y1 as f32),
        right: bounds.right.max(b.x1 as f32),
    }
}

fn push_frame_ref(
    spread: &Spread,
    fr: FrameRef,
    group_chain: &[String],
    layer_z: &HashMap<&str, usize>,
    out: &mut Vec<Candidate>,
    doc_order: &mut usize,
) {
    match fr {
        FrameRef::TextFrame(i) => {
            if let Some(f) = spread.text_frames.get(i) {
                // A hidden item (Object ▸ Hide, IDML `Visible="false"`) is not
                // drawn, so nothing may land on it (F-41).
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::TextFrame(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: effected_bounds(
                        f.bounds,
                        paged_vector_fx::bake::text_frame_effected(f),
                    ),
                    item_transform: f.item_transform,
                    item_layer: f.item_layer.clone(),
                    is_text: f.parent_story.is_some(),
                    parent_story: f.parent_story.clone(),
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: f.nonprinting,
                });
                *doc_order += 1;
            }
        }
        FrameRef::Rectangle(i) => {
            if let Some(f) = spread.rectangles.get(i) {
                // A hidden item (Object ▸ Hide, IDML `Visible="false"`) is not
                // drawn, so nothing may land on it (F-41).
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::Rectangle(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: effected_bounds(
                        f.bounds,
                        paged_vector_fx::bake::rectangle_effected(f),
                    ),
                    item_transform: f.item_transform,
                    item_layer: f.item_layer.clone(),
                    is_text: false,
                    parent_story: None,
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: f.nonprinting,
                });
                *doc_order += 1;
            }
        }
        FrameRef::Oval(i) => {
            if let Some(f) = spread.ovals.get(i) {
                // A hidden item (Object ▸ Hide, IDML `Visible="false"`) is not
                // drawn, so nothing may land on it (F-41).
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::Oval(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: effected_bounds(f.bounds, paged_vector_fx::bake::oval_effected(f)),
                    item_transform: f.item_transform,
                    item_layer: f.item_layer.clone(),
                    is_text: false,
                    parent_story: None,
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: f.nonprinting,
                });
                *doc_order += 1;
            }
        }
        FrameRef::GraphicLine(i) => {
            if let Some(f) = spread.graphic_lines.get(i) {
                // A hidden item (Object ▸ Hide, IDML `Visible="false"`) is not
                // drawn, so nothing may land on it (F-41).
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::GraphicLine(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: at_least(f.bounds, f.stroke_weight.unwrap_or(0.0) * 0.5),
                    item_transform: f.item_transform,
                    item_layer: f.item_layer.clone(),
                    is_text: false,
                    parent_story: None,
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: f.nonprinting,
                });
                *doc_order += 1;
            }
        }
        FrameRef::Polygon(i) => {
            if let Some(f) = spread.polygons.get(i) {
                // A hidden item (Object ▸ Hide, IDML `Visible="false"`) is not
                // drawn, so nothing may land on it (F-41).
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::Polygon(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: effected_bounds(
                        f.bounds,
                        paged_vector_fx::bake::polygon_effected(f),
                    ),
                    item_transform: f.item_transform,
                    item_layer: f.item_layer.clone(),
                    is_text: false,
                    parent_story: None,
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: f.nonprinting,
                });
                *doc_order += 1;
            }
        }
        FrameRef::Group(i) => {
            if let Some(g) = spread.groups.get(i) {
                push_group_members(spread, g, group_chain, layer_z, out, doc_order);
            }
        }
        // Engine ADR 1039 — an instance is hit inside its definition's
        // bounds, oriented by its transform.
        FrameRef::Instance(i) => {
            if let Some(f) = spread.instances.get(i) {
                if !f.visible {
                    return;
                }
                let Some(id) = f.self_id.as_ref() else {
                    return;
                };
                let z = lookup_z(layer_z, f.item_layer.as_deref());
                out.push(Candidate {
                    element_id: ElementId::Instance(id.clone()),
                    bounds: f.bounds,
                    hit_bounds: f.bounds,
                    item_transform: Some(f.item_transform),
                    item_layer: f.item_layer.clone(),
                    is_text: false,
                    parent_story: None,
                    group_chain: group_chain.to_vec(),
                    layer_z: z,
                    doc_order: *doc_order,
                    nonprinting: false,
                });
                *doc_order += 1;
            }
        }
    }
}

fn push_group_members(
    spread: &Spread,
    group: &Group,
    parent_chain: &[String],
    layer_z: &HashMap<&str, usize>,
    out: &mut Vec<Candidate>,
    doc_order: &mut usize,
) {
    let mut chain: Vec<String> = parent_chain.to_vec();
    if let Some(id) = group.self_id.as_ref() {
        chain.push(id.clone());
    }
    for member in &group.members {
        push_frame_ref(spread, *member, &chain, layer_z, out, doc_order);
    }
}

fn lookup_z(layer_z: &HashMap<&str, usize>, item_layer_ref: Option<&str>) -> usize {
    match item_layer_ref {
        Some(id) => layer_z.get(id).copied().unwrap_or(usize::MAX),
        None => usize::MAX,
    }
}

/// Invert a 2D affine `[a b c d tx ty]`. Returns `None` for a
/// degenerate matrix (zero determinant — shouldn't occur in well-formed
/// IDML but we handle it defensively).
pub(crate) fn invert_affine(m: [f32; 6]) -> Option<[f32; 6]> {
    paged_geom::affine::invert_if(&m, |det| det == 0.0 || !det.is_finite())
}

/// True iff `point` (in spread/world coords) lies within the oriented
/// rectangle defined by `bounds` (content-box coords) and the
/// composed `item_transform`. Matches the un-rotated AABB result for
/// transform-free or pure-translation matrices.
pub(crate) fn point_in_oriented_frame(
    point: (f32, f32),
    bounds: Bounds,
    item_transform: Option<[f32; 6]>,
) -> bool {
    let local = match item_transform {
        Some(m) => match invert_affine(m) {
            Some(inv) => apply_matrix(&inv, point.0, point.1),
            // Degenerate matrix — fall back to AABB so we don't reject
            // a hit on a frame whose transform parser declared zero
            // scale by mistake.
            None => point,
        },
        None => point,
    };
    local.0 >= bounds.left
        && local.0 <= bounds.right
        && local.1 >= bounds.top
        && local.1 <= bounds.bottom
}

/// Apply a 2D affine to the four corners of `b` and return the
/// axis-aligned bbox of the transformed corners. Kept for callers that
/// only want a quick rectangle (e.g. the `frame_bounds` field of
/// `HitTestResult`).
pub(crate) fn transform_bbox(b: Bounds, m: Option<[f32; 6]>) -> Bounds {
    let Some(m) = m else {
        return b;
    };
    let corners = [
        apply_matrix(&m, b.left, b.top),
        apply_matrix(&m, b.right, b.top),
        apply_matrix(&m, b.right, b.bottom),
        apply_matrix(&m, b.left, b.bottom),
    ];
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
    );
    for (x, y) in corners {
        if x < min_x {
            min_x = x;
        }
        if x > max_x {
            max_x = x;
        }
        if y < min_y {
            min_y = y;
        }
        if y > max_y {
            max_y = y;
        }
    }
    Bounds {
        top: min_y,
        left: min_x,
        bottom: max_y,
        right: max_x,
    }
}

pub(crate) use paged_geom::affine::apply as apply_matrix;

/// Step 5 — closest anchor / Bezier-handle hit for path-edit mode.
///
/// `point_in_page` is page-local pt (the caller already shifted by
/// the page origin). `tol_pt` is the hit radius in doc-space pt —
/// the caller typically passes `tol_px / camera_scale` so the
/// effective hit area stays a constant screen size at any zoom.
///
/// Walks every anchor's three points (the anchor itself and its two
/// Bezier handles), projects them through the polygon's
/// `item_transform`, and returns the closest within `tol_pt`. Ties
/// break by role priority (anchor > right > left) so dragging on
/// top of an anchor doesn't accidentally grab a handle.
pub fn hit_path_anchor(
    anchors: &[(f32, f32, f32, f32, f32, f32)],
    item_transform: Option<[f32; 6]>,
    point_in_page: (f32, f32),
    tol_pt: f32,
) -> Option<paged_mutate::PathPointAddress> {
    let tol_sq = tol_pt * tol_pt;
    let identity = [1.0_f32, 0.0, 0.0, 1.0, 0.0, 0.0];
    let m = item_transform.unwrap_or(identity);
    let mut best: Option<(f32, paged_mutate::PathPointAddress, u8)> = None;
    for (i, &(ax, ay, lx, ly, rx, ry)) in anchors.iter().enumerate() {
        let cands = [
            // (role, world-x, world-y, role-priority — higher wins on tie)
            (
                paged_mutate::PathPointRole::Anchor,
                apply_matrix(&m, ax, ay),
                2_u8,
            ),
            (
                paged_mutate::PathPointRole::Right,
                apply_matrix(&m, rx, ry),
                1_u8,
            ),
            (
                paged_mutate::PathPointRole::Left,
                apply_matrix(&m, lx, ly),
                0_u8,
            ),
        ];
        for (role, (wx, wy), prio) in cands {
            let dx = wx - point_in_page.0;
            let dy = wy - point_in_page.1;
            let d2 = dx * dx + dy * dy;
            if d2 > tol_sq {
                continue;
            }
            let addr = paged_mutate::PathPointAddress { index: i, role };
            match best {
                Some((bd, _, bp)) if bd < d2 || (bd == d2 && bp >= prio) => {}
                _ => best = Some((d2, addr, prio)),
            }
        }
    }
    best.map(|(_, addr, _)| addr)
}

/// Separating Axis Theorem: do the OBB defined by (`bounds`,
/// `item_transform`) and the AABB `aabb = [top, left, bottom, right]`
/// (both in the same coordinate space) intersect? Catches edge-only
/// overlaps that a simpler any-corner-inside test would miss.
pub(crate) fn obb_intersects_aabb(
    bounds: Bounds,
    item_transform: Option<[f32; 6]>,
    aabb: [f32; 4],
) -> bool {
    let [top, left, bottom, right] = aabb;
    let m = item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let obb = [
        apply_matrix(&m, bounds.left, bounds.top),
        apply_matrix(&m, bounds.right, bounds.top),
        apply_matrix(&m, bounds.right, bounds.bottom),
        apply_matrix(&m, bounds.left, bounds.bottom),
    ];
    let aabb_corners = [(left, top), (right, top), (right, bottom), (left, bottom)];
    // Test four candidate separating axes: the two AABB world axes
    // plus the two OBB edge directions (the transformed x and y unit
    // vectors). For axis-aligned + axis-aligned this collapses to a
    // standard rectangle overlap; for rotated OBBs the OBB axes catch
    // edge-only intersections.
    let axes = [
        (1.0_f32, 0.0_f32),
        (0.0_f32, 1.0_f32),
        (m[0], m[1]),
        (m[2], m[3]),
    ];
    for axis in axes {
        if axis.0 == 0.0 && axis.1 == 0.0 {
            continue;
        }
        let (mut amin, mut amax) = (f32::INFINITY, f32::NEG_INFINITY);
        for p in obb {
            let d = p.0 * axis.0 + p.1 * axis.1;
            amin = amin.min(d);
            amax = amax.max(d);
        }
        let (mut bmin, mut bmax) = (f32::INFINITY, f32::NEG_INFINITY);
        for p in aabb_corners {
            let d = p.0 * axis.0 + p.1 * axis.1;
            bmin = bmin.min(d);
            bmax = bmax.max(d);
        }
        if amax < bmin || bmax < amin {
            return false;
        }
    }
    true
}

/// v79 — does the oriented box `bounds` × `item_transform` lie wholly
/// inside the AABB `[top, left, bottom, right]` (same space)? A marquee in
/// `Contain` mode takes such an item.
pub(crate) fn obb_inside_aabb(
    bounds: Bounds,
    item_transform: Option<[f32; 6]>,
    aabb: [f32; 4],
) -> bool {
    let [top, left, bottom, right] = aabb;
    let m = item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    [
        (bounds.left, bounds.top),
        (bounds.right, bounds.top),
        (bounds.right, bounds.bottom),
        (bounds.left, bounds.bottom),
    ]
    .into_iter()
    .all(|(x, y)| {
        let (px, py) = apply_matrix(&m, x, y);
        px >= left && px <= right && py >= top && py <= bottom
    })
}

/// v79 — the pages of a spread that draw an item whose spread-space box is
/// `bbox`: every page it overlaps, else the nearest one (the renderer's
/// routing, `frame_ref_local_pages`). Indices into `pages`, never empty
/// when `pages` is not.
fn drawn_on_pages(bbox: Bounds, pages: &[(&BuiltPage, Bounds)]) -> Vec<usize> {
    let overlapping: Vec<usize> = pages
        .iter()
        .enumerate()
        .filter(|(_, (_, p))| {
            bbox.left <= p.right
                && bbox.right >= p.left
                && bbox.top <= p.bottom
                && bbox.bottom >= p.top
        })
        .map(|(i, _)| i)
        .collect();
    if !overlapping.is_empty() {
        return overlapping;
    }
    let (cx, cy) = (
        (bbox.left + bbox.right) * 0.5,
        (bbox.top + bbox.bottom) * 0.5,
    );
    let distance = |p: &Bounds| {
        let dx = (p.left - cx).max(cx - p.right).max(0.0);
        let dy = (p.top - cy).max(cy - p.bottom).max(0.0);
        dx.hypot(dy)
    };
    pages
        .iter()
        .enumerate()
        .min_by(|(_, (_, a)), (_, (_, b))| distance(a).total_cmp(&distance(b)))
        .map(|(i, _)| vec![i])
        .unwrap_or_default()
}

/// Convert a spread-coord bbox into a page-local bbox by subtracting
/// the page's origin in spread coords. Returns `[left, top, right, bottom]`.
pub(crate) fn bbox_to_page_local(b: Bounds, page_origin_x: f32, page_origin_y: f32) -> [f32; 4] {
    [
        b.left - page_origin_x,
        b.top - page_origin_y,
        b.right - page_origin_x,
        b.bottom - page_origin_y,
    ]
}

/// Compute the story-local byte offset under a page-local point.
///
/// Walks the story's lines (filtered by host page + frame), picks the
/// line vertically closest to the click, then bisects its clusters
/// by `x_pt`. Returns the story-global byte (paragraph_byte_start +
/// cluster_byte), where paragraph_byte_start accounts for synthetic
/// `\n` per inter-paragraph boundary per the story-offset contract
/// in `selection.rs`.
///
/// Snap rules:
/// - Click past end of line → snap to `byte_range.end`.
/// - Click between lines → snap to *vertically nearest* line; then
///   bisect x.
/// - Click in empty frame (no lines for this story on this page) →
///   `Some(0)` so the caret has a valid offset.
pub(crate) fn story_offset_at_point(
    built: &BuiltDocument,
    story_id: &str,
    page_id: &PageId,
    frame_id: Option<&str>,
    doc_point: (f32, f32),
) -> Option<u32> {
    let lines: Vec<&LineLayout> = built
        .story_layout(story_id)
        .into_iter()
        // W1.13 — body hits address the body flow only. Cell lines live
        // in a disjoint stream (the caller routes in-cell clicks through
        // `cell_offset_at_point` instead), so excluding them here keeps
        // a body click near a table from snapping onto cell text and
        // returning a bogus body offset.
        .filter(|l| l.cell.is_none())
        .filter(|l| &l.page_id == page_id)
        .filter(|l| match (frame_id, l.frame_id.as_deref()) {
            (Some(f), Some(lf)) => f == lf,
            _ => true,
        })
        .collect();
    if lines.is_empty() {
        return Some(0);
    }

    let mut best: &LineLayout = lines[0];
    let mut best_distance = vertical_distance_to(best, doc_point.1);
    for line in &lines[1..] {
        let d = vertical_distance_to(line, doc_point.1);
        if d < best_distance {
            best = line;
            best_distance = d;
        }
    }

    let cluster_byte = pick_cluster_byte(best, doc_point.0);
    Some(paragraph_byte_offset(built, story_id, best.paragraph_idx) + cluster_byte)
}

fn vertical_distance_to(line: &LineLayout, y: f32) -> f32 {
    let top = line.baseline_y_pt - line.ascent_pt;
    let bot = line.baseline_y_pt + line.descent_pt;
    if y >= top && y <= bot {
        0.0
    } else if y < top {
        top - y
    } else {
        y - bot
    }
}

fn pick_cluster_byte(line: &LineLayout, x: f32) -> u32 {
    if line.clusters.is_empty() {
        return line.byte_range.start;
    }
    if x <= line.clusters[0].x_pt {
        return line.clusters[0].byte;
    }
    for win in line.clusters.windows(2) {
        let c = win[0];
        let next = win[1];
        if x >= c.x_pt && x < next.x_pt {
            let mid = c.x_pt + c.advance_pt * 0.5;
            return if x < mid { c.byte } else { next.byte };
        }
    }
    let last = *line.clusters.last().unwrap();
    let last_right = last.x_pt + last.advance_pt;
    if x >= last_right {
        line.byte_range.end
    } else {
        let mid = last.x_pt + last.advance_pt * 0.5;
        if x < mid {
            last.byte
        } else {
            line.byte_range.end
        }
    }
}

/// Body-stream byte offset of paragraph `paragraph_idx`'s start. Sums
/// each prior BODY paragraph's max line end + 1 synthetic `\n`. W1.13:
/// cell lines are excluded (they live in a disjoint stream); use
/// [`cell_paragraph_byte_offset`] for cell-local offsets.
pub(crate) fn paragraph_byte_offset(
    built: &BuiltDocument,
    story_id: &str,
    paragraph_idx: u32,
) -> u32 {
    if let Some(start) = built.paragraph_start(story_id, paragraph_idx) {
        return start;
    }
    paragraph_byte_offset_from_lines(
        built
            .story_layout(story_id)
            .into_iter()
            .filter(|l| l.cell.is_none()),
        paragraph_idx,
    )
}

/// W1.13 — cell-local byte offset of `paragraph_idx`'s start within the
/// cell named by `addr`. Same accumulation rule as the body variant but
/// over the cell's own LineLayout set, so offsets index the cell's
/// paragraph stream (matching `mutate::locate` over `cell.paragraphs`).
pub(crate) fn cell_paragraph_byte_offset(
    built: &BuiltDocument,
    story_id: &str,
    addr: &paged_renderer::CellAddr,
    paragraph_idx: u32,
) -> u32 {
    paragraph_byte_offset_from_lines(built.cell_layout(story_id, addr).into_iter(), paragraph_idx)
}

/// Shared accumulator: the byte offset at which `paragraph_idx` starts,
/// given a set of lines already restricted to ONE paragraph stream
/// (body or a single cell).
///
/// EVERY paragraph before it counts, lines or not: a paragraph that laid
/// out no line still owns its separator. Summing only the paragraphs
/// with lines put every selection after a blank paragraph one character
/// early per blank paragraph.
fn paragraph_byte_offset_from_lines<'a>(
    lines: impl Iterator<Item = &'a LineLayout>,
    paragraph_idx: u32,
) -> u32 {
    if paragraph_idx == 0 {
        return 0;
    }
    let mut max_end: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
    for line in lines {
        if line.paragraph_idx >= paragraph_idx {
            continue;
        }
        let entry = max_end.entry(line.paragraph_idx).or_insert(0);
        if line.byte_range.end > *entry {
            *entry = line.byte_range.end;
        }
    }
    // One synthetic inter-paragraph `\n` per paragraph before this one.
    max_end.values().sum::<u32>() + paragraph_idx
}

/// W1.13 — map a page-local click inside a table cell to the cell-local
/// caret byte offset. Mirrors [`story_offset_at_point`] but walks the
/// cell's own LineLayout set (`cell_layout`) and bases the result on
/// [`cell_paragraph_byte_offset`]. Empty cell (no lines) → 0.
pub(crate) fn cell_offset_at_point(
    built: &BuiltDocument,
    story_id: &str,
    addr: &paged_renderer::CellAddr,
    doc_point: (f32, f32),
) -> u32 {
    let lines = built.cell_layout(story_id, addr);
    if lines.is_empty() {
        return 0;
    }
    let mut best: &LineLayout = lines[0];
    let mut best_distance = vertical_distance_to(best, doc_point.1);
    for line in &lines[1..] {
        let d = vertical_distance_to(line, doc_point.1);
        if d < best_distance {
            best = line;
            best_distance = d;
        }
    }
    let cluster_byte = pick_cluster_byte(best, doc_point.0);
    cell_paragraph_byte_offset(built, story_id, addr, best.paragraph_idx) + cluster_byte
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invert_identity() {
        let id = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        let inv = invert_affine(id).unwrap();
        for i in 0..6 {
            assert!((inv[i] - id[i]).abs() < 1e-6);
        }
    }

    #[test]
    fn invert_translation_round_trips() {
        let m = [1.0, 0.0, 0.0, 1.0, 10.0, 20.0];
        let inv = invert_affine(m).unwrap();
        // applying m then inv should be identity
        let p = (5.0, 7.0);
        let q = apply_matrix(&m, p.0, p.1);
        let r = apply_matrix(&inv, q.0, q.1);
        assert!((r.0 - p.0).abs() < 1e-4);
        assert!((r.1 - p.1).abs() < 1e-4);
    }

    #[test]
    fn invert_45_degree_rotation_round_trips() {
        // 45° rotation matrix [cos, sin, -sin, cos, 0, 0].
        let c = std::f32::consts::FRAC_PI_4.cos();
        let s = std::f32::consts::FRAC_PI_4.sin();
        let m = [c, s, -s, c, 0.0, 0.0];
        let inv = invert_affine(m).unwrap();
        let p = (3.0, 4.0);
        let q = apply_matrix(&m, p.0, p.1);
        let r = apply_matrix(&inv, q.0, q.1);
        assert!((r.0 - p.0).abs() < 1e-4);
        assert!((r.1 - p.1).abs() < 1e-4);
    }

    #[test]
    fn invert_degenerate_returns_none() {
        // det = a*d - b*c = 0
        assert!(invert_affine([0.0, 0.0, 0.0, 0.0, 0.0, 0.0]).is_none());
        assert!(invert_affine([1.0, 0.0, 1.0, 0.0, 0.0, 0.0]).is_none());
    }

    #[test]
    fn invert_spread_transform_identity_is_noop() {
        // W1.9 — the common (identity spread) case returns the point
        // unchanged, so hit-test math stays the plain origin shift.
        let p = (12.0, -7.0);
        let got = invert_spread_transform(paged_compose::Transform::IDENTITY, p);
        assert_eq!(got, p);
    }

    #[test]
    fn invert_spread_transform_undoes_rotation() {
        // 90° CW rotation (renderer applies x'=-y, y'=x). The inverse
        // maps the rotated point back: a frame painted at (-125, 125)
        // came from inner (125, 125).
        let s = paged_compose::Transform([0.0, 1.0, -1.0, 0.0, 0.0, 0.0]);
        let got = invert_spread_transform(s, (-125.0, 125.0));
        assert!((got.0 - 125.0).abs() < 1e-3, "x={}", got.0);
        assert!((got.1 - 125.0).abs() < 1e-3, "y={}", got.1);
    }

    fn b(top: f32, left: f32, bottom: f32, right: f32) -> Bounds {
        Bounds {
            top,
            left,
            bottom,
            right,
        }
    }

    #[test]
    fn unrotated_oriented_matches_aabb() {
        let bounds = b(0.0, 0.0, 100.0, 100.0);
        // No transform: behaves like the original AABB test.
        assert!(point_in_oriented_frame((50.0, 50.0), bounds, None));
        assert!(!point_in_oriented_frame((-1.0, 50.0), bounds, None));
        assert!(!point_in_oriented_frame((50.0, 101.0), bounds, None));
    }

    #[test]
    fn rotated_45_excludes_aabb_corner() {
        // A 100×100 frame, centered at origin, rotated 45° about (0,0).
        // Raw bounds in content-box: [-50..50]×[-50..50]. The AABB of
        // the rotated corners extends to ±70.7; a click at (60, 60)
        // lies in that AABB but **outside** the rotated rect.
        let bounds = b(-50.0, -50.0, 50.0, 50.0);
        let c = std::f32::consts::FRAC_PI_4.cos();
        let s = std::f32::consts::FRAC_PI_4.sin();
        let m = [c, s, -s, c, 0.0, 0.0];
        // (0, 0) is the rotation center and clearly inside.
        assert!(point_in_oriented_frame((0.0, 0.0), bounds, Some(m)));
        // (60, 60) is in the AABB of the rotated rect but not in the
        // rotated rect itself. AC-E-12.
        assert!(!point_in_oriented_frame((60.0, 60.0), bounds, Some(m)));
        // (50, 0) is on the right edge of the rotated rect in world
        // coords — i.e. corresponds to a point on the diagonal of the
        // raw bounds. Should hit.
        let q = apply_matrix(&m, 40.0, 0.0);
        assert!(point_in_oriented_frame(q, bounds, Some(m)));
    }

    #[test]
    fn lookup_z_defaults_for_unknown() {
        let map: HashMap<&str, usize> = HashMap::new();
        assert_eq!(lookup_z(&map, None), usize::MAX);
        assert_eq!(lookup_z(&map, Some("missing")), usize::MAX);
    }

    #[test]
    fn sat_aabb_overlaps_aabb() {
        let bounds = b(0.0, 0.0, 100.0, 100.0);
        // Identical rect → hit.
        assert!(obb_intersects_aabb(bounds, None, [0.0, 0.0, 100.0, 100.0]));
        // Partial overlap → hit.
        assert!(obb_intersects_aabb(
            bounds,
            None,
            [50.0, 50.0, 150.0, 150.0]
        ));
        // Disjoint to the right → miss.
        assert!(!obb_intersects_aabb(
            bounds,
            None,
            [0.0, 200.0, 100.0, 300.0]
        ));
        // Disjoint above → miss.
        assert!(!obb_intersects_aabb(
            bounds,
            None,
            [-200.0, 0.0, -100.0, 100.0]
        ));
    }

    #[test]
    fn sat_rotated_edge_only_intersection() {
        // 100×100 frame centered at origin, rotated 45°.
        let bounds = b(-50.0, -50.0, 50.0, 50.0);
        let c = std::f32::consts::FRAC_PI_4.cos();
        let s = std::f32::consts::FRAC_PI_4.sin();
        let m = [c, s, -s, c, 0.0, 0.0];
        // Marquee rect that straddles only an edge of the rotated rect.
        // The OBB extends to roughly y = ±70.7 along the world y-axis;
        // a rect from y=40 to y=90, x=-5 to x=5 sits in the AABB but
        // also touches the rotated edge.
        assert!(obb_intersects_aabb(
            bounds,
            Some(m),
            [40.0, -5.0, 90.0, 5.0]
        ));
        // A rect far outside even the AABB → miss.
        assert!(!obb_intersects_aabb(
            bounds,
            Some(m),
            [200.0, 200.0, 300.0, 300.0]
        ));
        // A rect that lies in the AABB-corner that the OBB does NOT
        // occupy (e.g. (60, 60)–(70, 70) — outside the rotated rect).
        // AABB test would say "maybe" but SAT correctly rules it out.
        assert!(!obb_intersects_aabb(
            bounds,
            Some(m),
            [60.0, 60.0, 70.0, 70.0]
        ));
    }

    #[test]
    fn sat_marquee_fully_inside_rotated() {
        let bounds = b(-50.0, -50.0, 50.0, 50.0);
        let c = std::f32::consts::FRAC_PI_4.cos();
        let s = std::f32::consts::FRAC_PI_4.sin();
        let m = [c, s, -s, c, 0.0, 0.0];
        // Tiny marquee centered at origin — fully inside the OBB.
        assert!(obb_intersects_aabb(bounds, Some(m), [-5.0, -5.0, 5.0, 5.0]));
    }

    #[test]
    fn path_anchor_picks_closest_role() {
        // One anchor at (0,0) with handles at (-10,0) and (10,0).
        let anchors = [(0.0_f32, 0.0, -10.0, 0.0, 10.0, 0.0)];
        // Click right on the anchor.
        let hit = super::hit_path_anchor(&anchors, None, (0.0, 0.0), 4.0).expect("anchor hit");
        assert_eq!(hit.index, 0);
        assert_eq!(hit.role, paged_mutate::PathPointRole::Anchor);
        // Click near the left handle.
        let hit = super::hit_path_anchor(&anchors, None, (-10.5, 0.0), 4.0).expect("left hit");
        assert_eq!(hit.role, paged_mutate::PathPointRole::Left);
        // Click far away — no hit.
        assert!(super::hit_path_anchor(&anchors, None, (50.0, 50.0), 4.0).is_none());
    }

    #[test]
    fn path_anchor_respects_item_transform() {
        // Anchor at (10, 0) in inner coords; transform shifts +5 in x.
        let anchors = [(10.0_f32, 0.0, 0.0, 0.0, 20.0, 0.0)];
        let m = [1.0, 0.0, 0.0, 1.0, 5.0, 0.0]; // translate +5x
                                                // World position of the anchor is (15, 0); the click must
                                                // land there, not at (10, 0).
        assert!(super::hit_path_anchor(&anchors, Some(m), (10.0, 0.0), 1.0).is_none());
        let hit = super::hit_path_anchor(&anchors, Some(m), (15.0, 0.0), 1.0)
            .expect("hit after transform");
        assert_eq!(hit.role, paged_mutate::PathPointRole::Anchor);
    }
}
