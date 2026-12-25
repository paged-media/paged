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

//! Geometry + style helpers: page-margin box, matrix/transform, wrap-rect collection, style-id predicates, path hashing. Extracted from pipeline/mod.rs (1.6b).

use super::*;
use std::collections::HashMap;

use paged_compose::{DisplayList, GlyphCacheKey, GlyphOutliner, Transform};
use paged_model::PathAnchor;
use paged_scene::Document;

/// Resolve the host page's `<MarginPreference>` margin box into a
/// page-local pt rectangle for the anchored `PageMargins` reference
/// point. The margins live on the parsed `Spread` as a side map
/// (`page_margins`) keyed by the page's `Self` id (W0.6); `BuiltPage::id`
/// carries that same id. Page `Self` ids are document-unique, so a flat
/// scan across spreads finds the one owning this page. Margins inset the
/// page rectangle, so the box is `[left, top, width-right, height-bottom]`
/// in the page's own (0,0)-top-left coordinate frame. Returns `None` when
/// the page declared no margins (the reference then degenerates to the
/// page edge).
pub(super) fn resolve_page_margin_box(
    document: &Document,
    page: &BuiltPage,
) -> Option<anchored::PageMarginBox> {
    let page_self = page.id.0.as_str();
    if page_self.is_empty() {
        return None;
    }
    let m = document
        .spreads
        .iter()
        .find_map(|s| s.spread.page_margins.get(page_self))?;
    Some(anchored::PageMarginBox {
        left: m.left,
        top: m.top,
        right: (page.width_pt - m.right).max(m.left),
        bottom: (page.height_pt - m.bottom).max(m.top),
    })
}

/// Wraps a page's bounds for centre-point routing + its master
/// reference for master-spread application + its position in the
/// document so the master pass can read back per-page state
/// (MasterPageTransform).
pub(super) struct PageGeom {
    pub(super) bounds_in_spread: paged_model::Bounds,
    pub(super) applied_master: Option<String>,
    pub(super) host_spread_idx: usize,
    pub(super) local_page_idx: usize,
}

/// Local mirror of `paged_compose::text::get_or_intern_glyph_outline`,
/// which is private. Same caching key (font_id × glyph_id) so glyphs
/// emitted via the body-text path and the text-on-path path share
/// outlines.
pub(super) fn list_get_or_intern_glyph_outline<O: GlyphOutliner>(
    font_id: u32,
    glyph_id: u32,
    outliner: &O,
    list: &mut DisplayList,
) -> Option<paged_compose::PathId> {
    let key = GlyphCacheKey { font_id, glyph_id };
    if let Some(existing) = list.paths.find_glyph(key) {
        return Some(existing);
    }
    let outline = outliner.outline(glyph_id)?;
    let (id, _) = list.paths.intern_glyph(key, outline);
    Some(id)
}

/// Cheap content-derived cache key for polygons that don't carry a
/// `Self` id (synthetic / minified IDMLs). FNV-1a of the
/// concatenated anchor coordinates.
pub(crate) fn path_signature(anchors: &[PathAnchor]) -> u64 {
    let mut h: u64 = paged_pixel::FNV1A_64_OFFSET;
    for a in anchors {
        for v in [
            a.anchor.0, a.anchor.1, a.left.0, a.left.1, a.right.0, a.right.1,
        ] {
            h = paged_pixel::fnv1a_64_update(h, &v.to_le_bytes());
        }
    }
    h
}

pub(crate) fn fnv_1a_u64(bytes: &[u8]) -> u64 {
    paged_pixel::fnv1a_64(bytes)
}

/// Decode the UTF-8 character starting at byte offset `i` in `bytes`.
/// Returns `None` when `i` is past the end or doesn't sit on a UTF-8
/// boundary. Used by the optical-margin pass to look up the
/// leftmost / rightmost glyph's source codepoint by cluster, since
/// `PositionedGlyph::cluster` is a byte offset into the paragraph's
/// concatenated source text.
pub(super) fn char_at_byte(bytes: &[u8], i: usize) -> Option<char> {
    if i >= bytes.len() {
        return None;
    }
    // Walk forward up to 4 bytes — the maximum UTF-8 sequence
    // length — and decode lazily via std::str::from_utf8.
    let end = (i + 4).min(bytes.len());
    let slice = &bytes[i..end];
    std::str::from_utf8(slice)
        .ok()
        .and_then(|s| s.chars().next())
        .or_else(|| {
            // If the 4-byte window straddled an invalid boundary
            // (rare — clusters can land on byte-start of any
            // codepoint), fall back to a slower scan from byte 0.
            std::str::from_utf8(&bytes[..end])
                .ok()
                .and_then(|s| s[i..].chars().next())
        })
}

/// Apply a 6-element IDML affine `[a b c d e f]` to `(x, y)`.
/// Per IDML spec §10.3.3 the matrix maps inner→parent coords:
/// `x' = a*x + c*y + e`, `y' = b*x + d*y + f`.
pub(super) use paged_geom::affine::apply as apply_matrix;

/// Transform an axis-aligned `Bounds` by an IDML affine and return
/// the AABB of the result. Identity (`None`) is the no-op.
/// For pure translation (the common Page.ItemTransform case) this
/// preserves width/height; for the 90° page rotations the spec
/// allows on whole spreads, the AABB swaps width/height — the right
/// behaviour for routing + canvas sizing.
/// W1.9 — the LINEAR part (rotation / scale) of a spread-level
/// `<Spread ItemTransform>`, with the translation dropped (it cancels
/// against the spread-inner page origin in `frame_outer_transform`).
/// Returns `Transform::IDENTITY` when the transform is absent or is a
/// pure translation (`[1 0 0 1 tx ty]`) — the overwhelmingly common
/// case — so the per-page composition stays byte-identical to the
/// pre-W1.9 path. Applied *about the page origin*, so only the 2×2
/// linear block matters here.
pub(super) fn spread_linear_transform(m: Option<[f32; 6]>) -> Transform {
    match m {
        Some([a, b, c, d, _, _]) => {
            let is_identity_linear = (a - 1.0).abs() < 1e-6
                && b.abs() < 1e-6
                && c.abs() < 1e-6
                && (d - 1.0).abs() < 1e-6;
            if is_identity_linear {
                Transform::IDENTITY
            } else {
                Transform([a, b, c, d, 0.0, 0.0])
            }
        }
        None => Transform::IDENTITY,
    }
}

/// Engine ADR 1026 — one master a page shows: the master, which of its
/// pages lies under the body page, that page's bounds in master-spread
/// coordinates, and the master items hidden at this level (the body page's
/// `OverrideList` and those of the master pages above this one).
pub(super) struct MasterLevel<'a> {
    pub(super) master: &'a paged_scene::ParsedMasterSpread,
    pub(super) page: usize,
    pub(super) page_bounds: Vec<paged_model::Bounds>,
    pub(super) overrides: std::collections::HashSet<&'a str>,
}

/// Engine ADR 1026 — the masters a body page shows, nearest first: the
/// master it applies, then the master that master's page applies ("Based
/// on Master"), and so on, at most [`paged_scene::MAX_MASTER_DEPTH`] deep.
/// A master met twice (a cycle) ends the walk. A master page with
/// `ShowMasterItems="false"` shows none of the masters below it. Each
/// level's page is routed from the level above it by the same rule a body
/// page uses ([`master_page_index`]).
pub(super) fn master_levels<'a>(
    document: &'a Document,
    applied_master: Option<&str>,
    body_page: Option<&'a paged_model::Page>,
    body_page_bounds: &[paged_model::Bounds],
    local_page_idx: usize,
) -> Vec<MasterLevel<'a>> {
    let mut out: Vec<MasterLevel<'a>> = Vec::new();
    let Some(mut master) = applied_master.and_then(|r| document.master_spread(r)) else {
        return out;
    };
    let mut overrides: std::collections::HashSet<&'a str> = body_page
        .map(|p| p.override_list.iter().map(String::as_str).collect())
        .unwrap_or_default();
    let mut above_bounds: Vec<paged_model::Bounds> = body_page_bounds.to_vec();
    let mut above_idx = local_page_idx;
    loop {
        if master.spread.pages.is_empty()
            || out.len() == paged_scene::MAX_MASTER_DEPTH
            || out.iter().any(|l| l.master.self_id == master.self_id)
        {
            break;
        }
        let page_bounds: Vec<paged_model::Bounds> = master
            .spread
            .pages
            .iter()
            .map(|p| transform_bounds(p.bounds, p.item_transform))
            .collect();
        let page = master_page_index(&above_bounds, above_idx, &page_bounds);
        let mpage = &master.spread.pages[page];
        out.push(MasterLevel {
            master,
            page,
            page_bounds: page_bounds.clone(),
            overrides: overrides.clone(),
        });
        if mpage.show_master_items == Some(false) {
            break;
        }
        let Some(parent) = mpage
            .applied_master
            .as_deref()
            .and_then(|r| document.master_spread(r))
        else {
            break;
        };
        overrides.extend(mpage.override_list.iter().map(String::as_str));
        above_bounds = page_bounds;
        above_idx = page;
        master = parent;
    }
    out
}

/// Engine ADR 1397 — one master a body page shows, for a reader outside
/// the build (the `masterItems` lookup): the master's `Self` id, which of
/// its pages lies under the body page, every master page's bounds in
/// master-spread coordinates, the master items hidden at this level, and
/// the map from master-spread coordinates to the body page's own (its
/// top-left the origin), as the overlay stamps the master's items.
#[derive(Debug, Clone)]
pub struct PageMaster {
    pub master_id: String,
    pub page: usize,
    pub page_bounds: Vec<paged_model::Bounds>,
    pub overrides: Vec<String>,
    pub to_page: [f32; 6],
}

/// The masters page `local` of spread `spread` shows, nearest first, as
/// the master overlay walks them ([`master_levels`]); none for a page that
/// hides its master items.
pub fn page_masters(document: &Document, spread: usize, local: usize) -> Vec<PageMaster> {
    let Some(host) = document.spreads.get(spread) else {
        return Vec::new();
    };
    let Some(page) = host.spread.pages.get(local) else {
        return Vec::new();
    };
    if page.show_master_items == Some(false) {
        return Vec::new();
    }
    let body_bounds: Vec<paged_model::Bounds> = host
        .spread
        .pages
        .iter()
        .map(|p| transform_bounds(p.bounds, p.item_transform))
        .collect();
    master_levels(
        document,
        page.applied_master.as_deref(),
        Some(page),
        &body_bounds,
        local,
    )
    .into_iter()
    .map(|level| {
        let origin = &level.page_bounds[level.page];
        let to_page = Transform(
            page.master_page_transform
                .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
        )
        .compose(&spread_linear_transform(level.master.spread.item_transform))
        .compose(&Transform::translate(-origin.left, -origin.top));
        let mut overrides: Vec<String> = level.overrides.iter().map(|s| s.to_string()).collect();
        overrides.sort();
        PageMaster {
            master_id: level.master.self_id.clone(),
            page: level.page,
            page_bounds: level.page_bounds,
            overrides,
            to_page: to_page.0,
        }
    })
    .collect()
}

/// Whether a master item whose box in master-spread coordinates is `b`
/// shows on the master page `target` of `master_pages` (each page's bounds
/// in those coordinates): its centroid lands on that page (an item outside
/// every page goes to the page nearest it across), or it is a full-bleed
/// background — at least half a page's area — that overlaps the page.
/// The second arm keeps a spread-spanning background whose centroid lands
/// across the fold on both pages. One rule for the master overlay and for
/// what a page reports it shows (engine ADR 1397).
pub fn master_item_on_page(
    master_pages: &[paged_model::Bounds],
    target: usize,
    b: paged_model::Bounds,
) -> bool {
    let cx = (b.left + b.right) * 0.5;
    let cy = (b.top + b.bottom) * 0.5;
    let on = master_pages
        .iter()
        .position(|mb| cx >= mb.left && cx <= mb.right && cy >= mb.top && cy <= mb.bottom)
        .or_else(|| {
            master_pages
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    let da = ((a.left + a.right) * 0.5 - cx).abs();
                    let db = ((b.left + b.right) * 0.5 - cx).abs();
                    da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
                })
                .map(|(idx, _)| idx)
        })
        .unwrap_or(0);
    if on == target {
        return true;
    }
    let Some(page) = master_pages.get(target) else {
        return false;
    };
    let page_area = (page.right - page.left).max(0.0) * (page.bottom - page.top).max(0.0);
    let item_area = (b.right - b.left).max(0.0) * (b.bottom - b.top).max(0.0);
    if page_area <= 0.0 || item_area < 0.5 * page_area {
        return false;
    }
    b.right > page.left && b.left < page.right && b.bottom > page.top && b.top < page.bottom
}

/// Which page of a master spread the body page `local` (an index into
/// `body`) takes: the master page on the same side of the spine, counted
/// out from it. `body` and `master` are page bounds in their own spread's
/// coordinates, where the spine is x = 0 — InDesign lays a spread's pages
/// out around it, left-hand pages at negative x.
///
/// The side, not the index: a spread holding one page right of the spine
/// (`BindingLocation="0"`) holds a right-hand page, and InDesign gives it
/// the master's right page; as index 0 it used to take the left one. A
/// master with no page on that side (a one-page master under a verso)
/// falls back to the index, and so does a page ON the spine — a
/// single-sided document's, centred on x = 0 — which belongs to neither
/// side: InDesign 20.0.1 prints a two-page master's LEFT page on it
/// (tooling/oracle/indesign/master-items-probe, whose single-sided page
/// keeps the default facing master).
pub(super) fn master_page_index(
    body: &[paged_model::Bounds],
    local: usize,
    master: &[paged_model::Bounds],
) -> usize {
    let by_index = local.min(master.len().saturating_sub(1));
    let Some(page) = body.get(local) else {
        return by_index;
    };
    if page.left < 0.0 && page.right > 0.0 {
        return by_index;
    }
    let centre = |b: &paged_model::Bounds| (b.left + b.right) * 0.5;
    let right_of_spine = |b: &paged_model::Bounds| centre(b) >= 0.0;
    let side = right_of_spine(page);
    // How many pages on this side sit nearer the spine than this one.
    let ordinal = body
        .iter()
        .filter(|b| right_of_spine(b) == side && centre(b).abs() < centre(page).abs())
        .count();
    let mut same_side: Vec<usize> = (0..master.len())
        .filter(|&i| right_of_spine(&master[i]) == side)
        .collect();
    if same_side.is_empty() {
        return by_index;
    }
    same_side.sort_by(|&a, &b| {
        centre(&master[a])
            .abs()
            .total_cmp(&centre(&master[b]).abs())
    });
    same_side[ordinal.min(same_side.len() - 1)]
}

pub(crate) fn transform_bounds(b: paged_model::Bounds, m: Option<[f32; 6]>) -> paged_model::Bounds {
    let Some(m) = m else { return b };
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
    paged_model::Bounds {
        top: min_y,
        left: min_x,
        bottom: max_y,
        right: max_x,
    }
}

/// A text-wrap obstacle: AABB bounds plus the four corner points of
/// the (possibly rotated) source rectangle in spread coords. The
/// AABB drives fast vertical/horizontal rejection and the simple
/// side-shrink heuristic; the polygon corners drive per-line carve
/// against rotated obstacles so a rotated rect's wrap follows its
/// actual angled edges instead of its much wider unrotated AABB.
#[derive(Debug, Clone)]
pub(super) struct WrapShape {
    pub(super) bounds: paged_model::Bounds,
    pub(super) corners: [(f32, f32); 4],
    pub(super) kind: WrapKind,
    /// The side of the obstacle a line may use, resolved for its page.
    pub(super) side: WrapSide,
    /// A contour wrap's outline; `None` for a bounding-box wrap.
    pub(super) contour: Option<std::sync::Arc<WrapContour>>,
    /// Engine ADR 1501 — `Inverse`: text stands inside the zone, not
    /// around it (`wrap_zone`).
    pub(super) invert: bool,
}

/// A contour wrap's zone: every point within `reach` of the outline
/// (the outline grown with round joins), as InDesign draws it. Asked of
/// InDesign 20.0.1 (`text-wrap-sides` pages 12 and 13, ADR 151): the
/// reach is the wrap's top offset plus the outer half of a visible
/// stroke, and a triangle's corner reaches exactly that far.
#[derive(Debug)]
pub(super) struct WrapContour {
    /// Engine ADR 1501 — each path of the outline in spread coords.
    pub(super) rings: Vec<super::wrap_zone::WrapRing>,
    pub(super) reach: f32,
    /// Engine ADR 1501 — text may stand in the outline's holes: always
    /// for a frame's own path, with `IncludeInsideEdges` for a contour
    /// taken from its picture.
    pub(super) open_holes: bool,
}

/// The densest a contour's outline is sampled, in pt.
pub(super) const CONTOUR_STEP_PT: f32 = 0.25;

/// The side of a wrap obstacle a line may use (`TextWrapSide`), with
/// the spine sides resolved for the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum WrapSide {
    Both,
    /// Text stands left of the obstacle only.
    Left,
    /// Text stands right of the obstacle only.
    Right,
    /// Whichever side has more room on the line.
    Largest,
}

impl WrapSide {
    /// Asked of InDesign 20.0.1 (`text-wrap-sides` pages 2–9): a verso's
    /// spine is on its right, so text towards it stands right of the
    /// obstacle there and left of it on a recto.
    pub(super) fn resolve(side: Option<paged_model::TextWrapSide>, verso: bool) -> Self {
        use paged_model::TextWrapSide as S;
        match side {
            None | Some(S::BothSides) => WrapSide::Both,
            Some(S::LeftSide) => WrapSide::Left,
            Some(S::RightSide) => WrapSide::Right,
            Some(S::LargestArea) => WrapSide::Largest,
            Some(S::SideTowardsSpine) if verso => WrapSide::Right,
            Some(S::SideTowardsSpine) => WrapSide::Left,
            Some(S::SideAwayFromSpine) if verso => WrapSide::Left,
            Some(S::SideAwayFromSpine) => WrapSide::Right,
        }
    }

    /// The span a line in the text area `left..right` loses to an
    /// obstacle whose zone on the line is `wl..wr`.
    pub(super) fn exclusion(self, wl: f32, wr: f32, left: f32, right: f32) -> (f32, f32) {
        let text_left = (wl, f32::INFINITY);
        let text_right = (f32::NEG_INFINITY, wr);
        match self {
            WrapSide::Both => (wl, wr),
            WrapSide::Left => text_left,
            WrapSide::Right => text_right,
            WrapSide::Largest if wl - left >= right - wr => text_left,
            WrapSide::Largest => text_right,
        }
    }
}

/// What a wrap obstacle's zone is built from: its geometry and the
/// stroke a contour reaches past.
pub(super) struct WrapSource<'a> {
    pub(super) bounds: paged_model::Bounds,
    pub(super) item_transform: Option<[f32; 6]>,
    pub(super) anchors: &'a [PathAnchor],
    pub(super) subpath_starts: &'a [usize],
    pub(super) subpath_open: &'a [bool],
    pub(super) oval: bool,
    pub(super) stroke_color: Option<&'a str>,
    pub(super) stroke_weight: Option<f32>,
}

impl WrapSource<'_> {
    /// The zone `wrap` keeps text out of around this item, on a page
    /// that is a verso or not; `None` for no active wrap.
    pub(super) fn shape(&self, wrap: paged_model::TextWrap, verso: bool) -> Option<WrapShape> {
        self.shape_with(wrap, verso, None)
    }

    /// [`Self::shape`] for an item holding `graphic`, whose contour may
    /// come from the picture (engine ADR 1501).
    pub(super) fn shape_with(
        &self,
        wrap: paged_model::TextWrap,
        verso: bool,
        graphic: Option<&super::wrap_zone::WrapGraphic<'_>>,
    ) -> Option<WrapShape> {
        use paged_model::TextWrapMode as M;
        if !wrap.mode.is_active() {
            return None;
        }
        // Bounding box and contour narrow the lines; jump object and
        // next column move them instead (`WrapKind`).
        let kind = match wrap.mode {
            M::BoundingBoxTextWrap | M::ContourTextWrap => WrapKind::Around,
            M::JumpObjectTextWrap => WrapKind::JumpObject,
            M::NextColumnTextWrap => WrapKind::NextColumn,
            _ => return None,
        };
        let side = WrapSide::resolve(wrap.side, verso);
        // InDesign 2025 turns a contour inside out only around an item
        // with no picture in it (engine ADR 1501).
        let invert = wrap.invert == Some(true) && kind == WrapKind::Around;
        if wrap.mode == M::ContourTextWrap {
            let contour = match graphic {
                Some(g) => super::wrap_zone::picture_contour(self, g, wrap),
                None => None,
            };
            if let Some(mut contour) = contour.or_else(|| self.contour(wrap)) {
                let invert = invert && graphic.is_none();
                if invert {
                    contour.reach = self.inverted_reach(wrap);
                }
                return Some(WrapShape {
                    invert,
                    ..WrapShape::from_contour(contour, kind, side)
                });
            }
        }
        let offsets = if invert {
            inward(wrap.offsets)
        } else {
            wrap.offsets
        };
        Some(WrapShape {
            kind,
            side,
            invert,
            ..WrapShape::from_inner(self.bounds, self.item_transform, offsets)
        })
    }

    /// The item's outline through its transform, flattened: each line's
    /// points and whether it closes.
    pub(super) fn outline(&self) -> Vec<(Vec<(f32, f32)>, bool)> {
        let path = if self.oval {
            super::shapes::ellipse_outline_path(Rect {
                x: self.bounds.left,
                y: self.bounds.top,
                w: self.bounds.width(),
                h: self.bounds.height(),
            })
        } else if self.anchors.is_empty() {
            super::shapes::axis_rect_path(Rect {
                x: self.bounds.left,
                y: self.bounds.top,
                w: self.bounds.width(),
                h: self.bounds.height(),
            })
        } else {
            super::text_path::polygon_path_from_anchors_with_open(
                self.anchors,
                self.subpath_starts,
                self.subpath_open,
            )
        };
        let map = |(x, y): (f32, f32)| match self.item_transform {
            Some(m) => apply_matrix(&m, x, y),
            None => (x, y),
        };
        super::stroke_geom::flatten_path(&path, 32)
            .into_iter()
            .map(|line| (line.points.iter().copied().map(map).collect(), line.closed))
            .collect()
    }

    /// The item's outline in spread coords, densely sampled, with the
    /// wrap's reach: InDesign uses only the top offset for a contour. Its
    /// holes are open to text (InDesign 2025, engine ADR 1501).
    fn contour(&self, wrap: paged_model::TextWrap) -> Option<WrapContour> {
        WrapContour::of_paths(self.outline(), self.reach(wrap), true)
    }

    /// How far a contour's zone reaches past the outline: the top offset
    /// and the outer half of a visible stroke.
    pub(super) fn reach(&self, wrap: paged_model::TextWrap) -> f32 {
        let stroke = self.stroke_weight.unwrap_or(0.0);
        let stroke_reach = if frame_stroke_is_visible(self.stroke_color, stroke) {
            stroke * 0.5
        } else {
            0.0
        };
        (wrap.offsets[0] + stroke_reach).max(0.0)
    }

    /// An inverted contour's reach into the outline: the top offset
    /// whatever its sign (InDesign 2025 stores an inverted wrap's offsets
    /// negative) and the half of a visible stroke.
    pub(super) fn inverted_reach(&self, wrap: paged_model::TextWrap) -> f32 {
        let inverted = paged_model::TextWrap {
            offsets: wrap.offsets.map(f32::abs),
            ..wrap
        };
        self.reach(inverted)
    }
}

/// Engine ADR 1501 — an inverted wrap's offsets count into the item,
/// whatever their sign: InDesign 2025 stores them negative, this editor's
/// panel as typed.
fn inward(offsets: [f32; 4]) -> [f32; 4] {
    offsets.map(|o| -o.abs())
}

/// Engine ADR 1394 — a page item as a text-wrap obstacle, for
/// [`wrap_outline`]: its geometry (bounds and path in its own coordinates,
/// the transform out of them) and its stroke.
pub struct WrapItem<'a> {
    pub bounds: paged_model::Bounds,
    pub item_transform: Option<[f32; 6]>,
    pub anchors: &'a [PathAnchor],
    pub subpath_starts: &'a [usize],
    pub subpath_open: &'a [bool],
    pub oval: bool,
    pub stroke_color: Option<&'a str>,
    pub stroke_weight: Option<f32>,
    /// Engine ADR 1501 — the picture the item holds, if any.
    pub picture: Option<WrapGraphic<'a>>,
}

pub use super::wrap_alpha::{AlphaPaths, AlphaWrapCache};
pub use super::wrap_zone::{ContourSource, WrapGraphic};

/// Engine ADR 1394 — what [`wrap_outline`] answers: the outline text keeps
/// out of, through the item's transform, and how far past it the zone
/// reaches.
#[derive(Debug, Clone, PartialEq)]
pub struct WrapOutline {
    /// A bounding box's offset box (four corners), or a contour's outline
    /// (each path of the item, flattened).
    pub polygons: Vec<Vec<[f32; 2]>>,
    /// A contour's reach past its outline (its top offset and half a
    /// visible stroke); 0 for a box, whose offsets are in its corners.
    pub reach: f32,
    /// Engine ADR 1501 — where a contour's outline comes from; `None`
    /// for a box.
    pub source: Option<ContourSource>,
    /// Engine ADR 1501 — which of `polygons` are holes, and whether text
    /// may stand in them.
    pub holes: Vec<bool>,
    pub open_holes: bool,
}

/// Engine ADR 1394 — the zone `wrap` keeps text out of around `item`, as
/// the composer builds it (a Text Wrap panel's contour); `None` when the
/// wrap is off.
pub fn wrap_outline(item: &WrapItem<'_>, wrap: paged_model::TextWrap) -> Option<WrapOutline> {
    if !wrap.mode.is_active() {
        return None;
    }
    let src = WrapSource {
        bounds: item.bounds,
        item_transform: item.item_transform,
        anchors: item.anchors,
        subpath_starts: item.subpath_starts,
        subpath_open: item.subpath_open,
        oval: item.oval,
        stroke_color: item.stroke_color,
        stroke_weight: item.stroke_weight,
    };
    let point = |(x, y): &(f32, f32)| [*x, *y];
    if wrap.mode == paged_model::TextWrapMode::ContourTextWrap {
        let source = super::wrap_zone::contour_source(wrap, item.picture.as_ref());
        let inverted = wrap.invert == Some(true) && item.picture.is_none();
        let reach = if inverted {
            src.inverted_reach(wrap)
        } else {
            src.reach(wrap)
        };
        let contour = item
            .picture
            .as_ref()
            .and_then(|p| super::wrap_zone::picture_contour(&src, p, wrap))
            .or_else(|| WrapContour::of_paths(src.outline(), reach, true));
        if let Some(c) = contour {
            return Some(WrapOutline {
                polygons: c
                    .rings
                    .iter()
                    .map(|r| r.vertices.iter().map(point).collect())
                    .collect(),
                reach: c.reach,
                source,
                holes: c.rings.iter().map(|r| r.hole).collect(),
                open_holes: c.open_holes,
            });
        }
    }
    let offsets = if wrap.invert == Some(true) {
        inward(wrap.offsets)
    } else {
        wrap.offsets
    };
    let shape = WrapShape::from_inner(item.bounds, item.item_transform, offsets);
    Some(WrapOutline {
        polygons: vec![shape.corners.iter().map(point).collect()],
        reach: 0.0,
        source: None,
        holes: vec![false],
        open_holes: false,
    })
}

/// How text treats a wrap obstacle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum WrapKind {
    /// Bounding box and contour: lines are narrowed around it.
    Around,
    /// `JumpObjectTextWrap`: no line sits beside it; a line whose slug
    /// meets it moves down a leading at a time until it clears.
    JumpObject,
    /// `NextColumnTextWrap`: the line that meets it, and the rest of
    /// the story, continue in the next column.
    NextColumn,
}

impl WrapShape {
    /// Build from an inner-coord `Bounds`, an optional ItemTransform,
    /// and per-side wrap offsets `[top, left, bottom, right]`. The
    /// offsets inflate the unrotated source rect *before* the
    /// transform applies so the polygon stays aligned with the host's
    /// rotation (offset is in inner-coord points, same as InDesign).
    pub(super) fn from_inner(
        b: paged_model::Bounds,
        m: Option<[f32; 6]>,
        offsets: [f32; 4],
    ) -> Self {
        let inner = paged_model::Bounds {
            top: b.top - offsets[0],
            left: b.left - offsets[1],
            bottom: b.bottom + offsets[2],
            right: b.right + offsets[3],
        };
        let corners = match m {
            Some(m) => [
                apply_matrix(&m, inner.left, inner.top),
                apply_matrix(&m, inner.right, inner.top),
                apply_matrix(&m, inner.right, inner.bottom),
                apply_matrix(&m, inner.left, inner.bottom),
            ],
            None => [
                (inner.left, inner.top),
                (inner.right, inner.top),
                (inner.right, inner.bottom),
                (inner.left, inner.bottom),
            ],
        };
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
        let bounds = paged_model::Bounds {
            top: min_y,
            left: min_x,
            bottom: max_y,
            right: max_x,
        };
        Self {
            bounds,
            corners,
            kind: WrapKind::Around,
            side: WrapSide::Both,
            contour: None,
            invert: false,
        }
    }

    /// Engine ADR 1050 — the contour zone of a closed polygon given in
    /// spread coords (a float's `wrap_polygon`): its edges sampled as an
    /// item's outline is, grown by `reach`. `None` for fewer than three
    /// points.
    pub(super) fn from_polygon(points: &[(f32, f32)], reach: f32, side: WrapSide) -> Option<Self> {
        if points.len() < 3 {
            return None;
        }
        let contour = WrapContour::of_paths(vec![(points.to_vec(), true)], reach, true)?;
        Some(Self::from_contour(contour, WrapKind::Around, side))
    }

    /// A contour wrap's zone: its bounds are the outline's grown by the
    /// reach.
    fn from_contour(contour: WrapContour, kind: WrapKind, side: WrapSide) -> Self {
        let r = contour.reach;
        let (mut l, mut t, mut rt, mut b) = (
            f32::INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NEG_INFINITY,
        );
        for &(x, y) in contour.rings.iter().flat_map(|r| &r.points) {
            l = l.min(x);
            rt = rt.max(x);
            t = t.min(y);
            b = b.max(y);
        }
        let bounds = paged_model::Bounds {
            top: t - r,
            left: l - r,
            bottom: b + r,
            right: rt + r,
        };
        Self {
            bounds,
            corners: [
                (bounds.left, bounds.top),
                (bounds.right, bounds.top),
                (bounds.right, bounds.bottom),
                (bounds.left, bounds.bottom),
            ],
            kind,
            side,
            contour: Some(std::sync::Arc::new(contour)),
            invert: false,
        }
    }
}

/// Compose `translate(dx, dy)` *after* an existing IDML affine.
/// `translate ∘ inner` applied to a point: first inner maps the
/// point, then translate shifts it by (dx, dy). Used by the master-
/// overlay pass to push master-spread coords into the live spread.
/// `None` becomes a pure translation.
/// Stamp a master item: compose its inner `item_transform` (item →
/// master-spread coords) under the page's outer master-overlay
/// transform (`translate(live origin) ∘ MasterPageTransform ∘
/// translate(-master origin)`), yielding the item's transform in
/// live-page space. Generalises the former translation-only stamp so a
/// `MasterPageTransform` carrying rotation/scale is honoured; an
/// identity MPT reduces to the same `(dx, dy)` shift as before.
pub(super) fn compose_outer_matrix(outer: Transform, inner: Option<[f32; 6]>) -> [f32; 6] {
    let inner_t = inner.map(Transform).unwrap_or(Transform::IDENTITY);
    outer.compose(&inner_t).0
}

/// Walk the document's spreads and build per-page wrap-exclusion
/// rectangles in spread coords. Each shape with
/// `TextWrapMode != "None"` contributes its spread-coord bounds
/// inflated by the wrap's offsets. Items without TextWrap, items on
/// no specific page (centroid outside every page bound), and items
/// with active mode `JumpObjectTextWrap` / `NextColumnTextWrap`
/// (which the simple side-shrink heuristic can't model) are skipped.
pub(super) fn collect_wrap_rects_per_page(
    document: &Document,
    spread_page_ranges: &[std::ops::Range<usize>],
    auto_sized_bounds: &HashMap<String, paged_model::Bounds>,
    options: &PipelineOptions<'_>,
) -> Vec<Vec<WrapShape>> {
    let own = AlphaWrapCache::default();
    let traced = options.alpha_wrap_cache.unwrap_or(&own);
    let total_pages: usize = spread_page_ranges.last().map(|r| r.end).unwrap_or(0);
    let mut out: Vec<Vec<WrapShape>> = (0..total_pages).map(|_| Vec::new()).collect();
    for (spread_idx, parsed) in document.spreads.iter().enumerate() {
        let range = spread_page_ranges[spread_idx].clone();
        if range.is_empty() {
            continue;
        }
        // Local page bounds for centroid containment routing.
        let page_bounds: Vec<paged_model::Bounds> = parsed
            .spread
            .pages
            .iter()
            .map(|p| transform_bounds(p.bounds, p.item_transform))
            .collect();
        let route = |aabb: paged_model::Bounds| -> Option<usize> {
            let cx = (aabb.left + aabb.right) * 0.5;
            let cy = (aabb.top + aabb.bottom) * 0.5;
            page_bounds
                .iter()
                .position(|b| cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom)
        };
        let verso: Vec<bool> = page_bounds
            .iter()
            .map(|b| {
                super::metrics::BindingEdge::of_page(b.left, b.width())
                    == super::metrics::BindingEdge::Right
            })
            .collect();
        let mut push = |src: WrapSource<'_>,
                        wrap: Option<paged_model::TextWrap>,
                        graphic: Option<super::wrap_zone::WrapGraphic<'_>>| {
            let Some(wrap) = wrap else {
                return;
            };
            // Route by the item's own box; the zone may lean past it.
            let routed = WrapShape::from_inner(src.bounds, src.item_transform, [0.0; 4]);
            let Some(local_idx) = route(routed.bounds) else {
                return;
            };
            let Some(shape) = src.shape_with(wrap, verso[local_idx], graphic.as_ref()) else {
                return;
            };
            let page_idx = range.start + local_idx;
            if page_idx < out.len() {
                out[page_idx].push(shape);
            }
        };
        let styles = &document.styles;
        for f in &parsed.spread.text_frames {
            // W1.7 Phase B: a neighbouring frame wraps around the
            // GROWN box of an auto-sized frame, not its authored
            // undersized rect. Substitute the precomputed grown
            // inner-coord bounds when this frame auto-sizes so the
            // exclusion rect matches the painted box.
            let grown = f
                .self_id
                .as_deref()
                .and_then(|id| auto_sized_bounds.get(id))
                .copied();
            push(
                WrapSource {
                    bounds: grown.unwrap_or(f.bounds),
                    item_transform: f.item_transform,
                    anchors: if grown.is_some() { &[] } else { &f.anchors },
                    subpath_starts: &f.subpath_starts,
                    subpath_open: &f.subpath_open,
                    oval: false,
                    stroke_color: f.stroke_color.as_deref(),
                    stroke_weight: f.stroke_weight,
                },
                styles.item_text_wrap(f.text_wrap, f.applied_object_style.as_deref()),
                None,
            );
        }
        for r in &parsed.spread.rectangles {
            push(
                WrapSource {
                    bounds: r.bounds,
                    item_transform: r.item_transform,
                    anchors: &r.anchors,
                    subpath_starts: &r.subpath_starts,
                    subpath_open: &r.subpath_open,
                    oval: false,
                    stroke_color: r.stroke_color.as_deref(),
                    stroke_weight: r.stroke_weight,
                },
                styles.item_text_wrap(r.text_wrap, r.applied_object_style.as_deref()),
                wrap_graphic(
                    r.image_link.is_some() || r.image_bytes.is_some() || r.has_image_element,
                    r.image_item_transform,
                    r.image_clip.as_ref(),
                    (r.image_link.as_deref(), r.image_bytes.as_deref()),
                    styles.item_text_wrap(r.text_wrap, r.applied_object_style.as_deref()),
                    traced,
                    options.assets,
                ),
            );
        }
        for o in &parsed.spread.ovals {
            push(
                WrapSource {
                    bounds: o.bounds,
                    item_transform: o.item_transform,
                    anchors: &[],
                    subpath_starts: &[],
                    subpath_open: &[],
                    oval: true,
                    stroke_color: o.stroke_color.as_deref(),
                    stroke_weight: o.stroke_weight,
                },
                styles.item_text_wrap(o.text_wrap, o.applied_object_style.as_deref()),
                wrap_graphic(
                    o.image_link.is_some() || o.image_bytes.is_some() || o.has_image_element,
                    o.image_item_transform,
                    o.image_clip.as_ref(),
                    (o.image_link.as_deref(), o.image_bytes.as_deref()),
                    styles.item_text_wrap(o.text_wrap, o.applied_object_style.as_deref()),
                    traced,
                    options.assets,
                ),
            );
        }
        for p in &parsed.spread.polygons {
            push(
                WrapSource {
                    bounds: p.bounds,
                    item_transform: p.item_transform,
                    anchors: &p.anchors,
                    subpath_starts: &p.subpath_starts,
                    subpath_open: &p.subpath_open,
                    oval: false,
                    stroke_color: p.stroke_color.as_deref(),
                    stroke_weight: p.stroke_weight,
                },
                styles.item_text_wrap(p.text_wrap, p.applied_object_style.as_deref()),
                wrap_graphic(
                    p.image_link.is_some() || p.image_bytes.is_some(),
                    p.image_item_transform,
                    p.image_clip.as_ref(),
                    (p.image_link.as_deref(), p.image_bytes.as_deref()),
                    styles.item_text_wrap(p.text_wrap, p.applied_object_style.as_deref()),
                    traced,
                    options.assets,
                ),
            );
        }
        for l in &parsed.spread.graphic_lines {
            push(
                WrapSource {
                    bounds: l.bounds,
                    item_transform: l.item_transform,
                    anchors: &l.anchors,
                    subpath_starts: &l.subpath_starts,
                    subpath_open: &l.subpath_open,
                    oval: false,
                    stroke_color: l.stroke_color.as_deref(),
                    stroke_weight: l.stroke_weight,
                },
                styles.item_text_wrap(l.text_wrap, l.applied_object_style.as_deref()),
                None,
            );
        }
        // Engine ADR 1397 — a group's own wrap keeps text out of the
        // group's box (its members' union, in spread space); a contour
        // wrap of a group wraps that box too.
        for (gi, g) in parsed.spread.groups.iter().enumerate() {
            let Some(bounds) = g.text_wrap.and(paged_model::group_bounds::group_union_aabb(
                &parsed.spread,
                gi,
            )) else {
                continue;
            };
            push(
                WrapSource {
                    bounds,
                    item_transform: None,
                    anchors: &[],
                    subpath_starts: &[],
                    subpath_open: &[],
                    oval: false,
                    stroke_color: None,
                    stroke_weight: None,
                },
                g.text_wrap,
                None,
            );
        }
    }
    out
}

/// Engine ADR 1501 — the picture a frame holds, when it holds one, with
/// its alpha outline when its wrap asks for it.
fn wrap_graphic<'a>(
    holds: bool,
    image_transform: Option<[f32; 6]>,
    clip: Option<&'a paged_model::ClippingPathSettings>,
    picture: (Option<&str>, Option<&[u8]>),
    wrap: Option<paged_model::TextWrap>,
    traced: &AlphaWrapCache,
    assets: Option<&dyn crate::asset::AssetResolver>,
) -> Option<super::wrap_zone::WrapGraphic<'a>> {
    let alpha_wrap = wrap.is_some_and(|w| {
        w.mode == paged_model::TextWrapMode::ContourTextWrap
            && w.contour_type == Some(paged_model::ContourOptionType::AlphaChannel)
    });
    holds.then(|| super::wrap_zone::WrapGraphic {
        image_transform,
        clip,
        alpha: alpha_wrap
            .then(|| traced.paths(picture.0, picture.1, assets))
            .flatten(),
    })
}

/// `CellStyle/$ID/[None]` is IDML's "no style" sentinel. Treat it
/// as absent so the region cascade kicks in.
pub(super) fn is_none_style_id(id: &str) -> bool {
    id == "CellStyle/$ID/[None]" || id == "CellStyle/n" || id.is_empty()
}

/// True for swatch IDs that resolve to "no paint" — used by per-cell
/// stroke override to fall through to the cascaded cell-style colour
/// when the inline `<Cell>` attribute carries `Swatch/None`.
pub(super) fn is_none_swatch_id(id: &str) -> bool {
    // Concept 2 — routed through the shared reserved-swatch
    // classifier; behaviour identical (plus the `Color/None`
    // spelling the canvas-side sites match).
    paged_model::ReservedSwatch::is_none(id)
}

/// True when an `Option<String>` FillColor on a page item should be
/// treated as fully transparent — i.e. no background rect should be
/// emitted at all. Mirrors InDesign's behaviour for both "FillColor
/// attribute absent" and `FillColor="Swatch/None"`. Distinct from the
/// "palette lookup miss" case — when an id is present but unresolved
/// the renderer still falls back to the gray preview swatch.
pub(crate) fn frame_fill_is_transparent(id: Option<&str>) -> bool {
    match id {
        None => true,
        Some(s) => is_none_swatch_id(s),
    }
}

/// True when the frame's stroke would actually paint pixels — i.e.
/// `StrokeColor` resolves to a non-`Swatch/None` paint AND
/// `StrokeWeight > 0`. The drop-shadow module uses this to gate
/// stroke shadows: a stroke shadow without a visible stroke would
/// otherwise leak as a stamped rectangle behind an outline that
/// isn't drawn.
pub(crate) fn frame_stroke_is_visible(stroke_color: Option<&str>, stroke_weight: f32) -> bool {
    if stroke_weight <= 0.0 {
        return false;
    }
    match stroke_color {
        None => false,
        Some(s) => !is_none_swatch_id(s),
    }
}

/// Map an IDML `FontStyle` attribute string to a numeric wght axis
/// value (CSS / fvar convention: 100=Thin, 400=Regular, 700=Bold,
/// 900=Black). Unknown values fall through to 400. Italic / Bold
/// Italic are matched on substring so combined styles still get
/// the right weight; the italic axis is handled separately by
/// loading a different font file (resolver-side).
pub(crate) fn wght_for_font_style(style: Option<&str>) -> f32 {
    let s = match style {
        Some(s) => s,
        None => return 400.0,
    };
    let lower = s.to_ascii_lowercase();
    if lower.contains("thin") || lower.contains("hairline") {
        100.0
    } else if lower.contains("extralight")
        || lower.contains("extra light")
        || lower.contains("ultralight")
    {
        200.0
    } else if lower.contains("light") {
        300.0
    } else if lower.contains("medium") {
        500.0
    } else if lower.contains("semibold")
        || lower.contains("semi bold")
        || lower.contains("demibold")
        || lower.contains("demi bold")
    {
        600.0
    } else if lower.contains("extrabold")
        || lower.contains("extra bold")
        || lower.contains("ultrabold")
    {
        800.0
    } else if lower.contains("bold") {
        700.0
    } else if lower.contains("black") || lower.contains("heavy") {
        900.0
    } else {
        400.0
    }
}

/// Split a paragraph at every `\n` boundary in any run's text into
/// a sequence of sub-paragraphs, each inheriting the parent's
/// style. A `\n` is IDML's paragraph mark `<Br/>`, so each piece is a
/// paragraph of its own: the layout engine sees each one
/// independently, so successive bullet items / address lines / etc.
/// land on their own rows rather than collapsing into
/// glue-separated runs of one paragraph.
///
/// Every piece keeps the range's `SpaceBefore` and `SpaceAfter`, as
/// every paragraph of a range has them: InDesign sets two paragraphs of
/// one range (SpaceBefore 12, SpaceAfter 9, 12 pt Open Sans) 35.4 pt
/// apart, the leading plus both, and an empty paragraph between them
/// takes the same (InDesign 20.0.1,
/// `tooling/oracle/indesign/footnote-paragraphs-probe`, `bodyparas` and
/// `bodyempty`). `tab_list` and other paragraph metadata copy through
/// unchanged.
///
/// A [`FORCED_LINE_BREAK`] splits the same way; the segments record it
/// so the emitter can treat the pieces as lines of ONE paragraph (and
/// count it once in the build's stats) — the emitter withholds the
/// spacing there (`SegmentState::mask`).
#[cfg(test)]
pub(super) fn split_paragraph_at_breaks(
    paragraph: &paged_model::Paragraph,
) -> Vec<paged_model::Paragraph> {
    split_paragraph_into_segments(paragraph)
        .into_iter()
        .map(|s| s.paragraph)
        .collect()
}

/// A forced line break: U+2028, InDesign's Shift+Enter, spelled as the
/// character itself inside IDML `<Content>`. The line ends but the
/// paragraph goes on.
pub(super) const FORCED_LINE_BREAK: char = '\u{2028}';

/// One piece of a paragraph split by [`split_paragraph_into_segments`].
pub(super) struct BreakSegment {
    pub paragraph: paged_model::Paragraph,
    /// Byte offset, in the source paragraph's run text, where this
    /// segment's text begins — so its lines can report paragraph-local
    /// bytes like an unsplit paragraph's.
    pub byte_base: u32,
    /// `false` when a forced line break precedes the segment: it is the
    /// same paragraph's next line, not a paragraph of its own.
    pub opens_paragraph: bool,
    /// `false` when the segment ends at a forced line break.
    pub closes_paragraph: bool,
}

/// The template of a segment that continues a split paragraph: the
/// paragraph's whole-paragraph attributes, without what only its first
/// segment carries (the drop cap, the anchored objects, the
/// footnotes and index markers, which ride the first segment).
fn continuation(paragraph: &paged_model::Paragraph) -> paged_model::Paragraph {
    paged_model::Paragraph {
        tracked_deletions: Vec::new(),
        paragraph_style: paragraph.paragraph_style.clone(),
        justification: paragraph.justification,
        first_line_indent: paragraph.first_line_indent,
        // W0.2 — whole-paragraph attributes carry to every
        // split sub-paragraph (kinsoku convention).
        left_indent: paragraph.left_indent,
        right_indent: paragraph.right_indent,
        hyphenation: paragraph.hyphenation,
        hyphenation_zone: paragraph.hyphenation_zone,
        hyphenate_after_first: paragraph.hyphenate_after_first,
        hyphenate_before_last: paragraph.hyphenate_before_last,
        hyphenate_words_longer_than: paragraph.hyphenate_words_longer_than,
        hyphenate_capitalized_words: paragraph.hyphenate_capitalized_words,
        hyphenate_last_word: paragraph.hyphenate_last_word,
        hyphenate_across_columns: paragraph.hyphenate_across_columns,
        hyphenate_ladder_limit: paragraph.hyphenate_ladder_limit,
        hyphen_weight: paragraph.hyphen_weight,
        composer: paragraph.composer.clone(),
        keep_lines_together: paragraph.keep_lines_together,
        keep_with_next: paragraph.keep_with_next,
        start_paragraph: paragraph.start_paragraph,
        span_columns: paragraph.span_columns,
        line_setting: paragraph.line_setting,
        grid_alignment: paragraph.grid_alignment,
        grid_align_first_line_only: paragraph.grid_align_first_line_only,
        keep_all_lines_together: paragraph.keep_all_lines_together,
        keep_first_lines: paragraph.keep_first_lines,
        keep_last_lines: paragraph.keep_last_lines,
        rule_above: paragraph.rule_above.clone(),
        rule_below: paragraph.rule_below.clone(),
        shading: paragraph.shading.clone(),
        direction: paragraph.direction,
        border: paragraph.border.clone(),
        // The lists are already layered into the runs (and a segment
        // never recomputes them); they ride along for the read side.
        nested_styles: paragraph.nested_styles.clone(),
        line_styles: paragraph.line_styles.clone(),
        grep_styles: paragraph.grep_styles.clone(),
        space_before: paragraph.space_before,
        space_after: paragraph.space_after,
        tab_list: paragraph.tab_list.clone(),
        bullets_list_type: paragraph.bullets_list_type.clone(),
        bullet_character: paragraph.bullet_character,
        numbering_format: paragraph.numbering_format.clone(),
        bullets_text_after: paragraph.bullets_text_after.clone(),
        numbering_expression: paragraph.numbering_expression.clone(),
        numbering_start_at: paragraph.numbering_start_at,
        numbering_continue: paragraph.numbering_continue,
        list_level: paragraph.list_level,
        bullets_character_style: paragraph.bullets_character_style.clone(),
        bullets_and_numbering_digits_character_style: paragraph
            .bullets_and_numbering_digits_character_style
            .clone(),
        applied_numbering_list: paragraph.applied_numbering_list.clone(),
        // Drop cap + anchored frames are first-paragraph-only;
        // sub-paragraphs after a `\n` reset to defaults.
        drop_cap_characters: 0,
        drop_cap_lines: 0,
        drop_cap_detail: 0,
        // Spacing set on the range carries to every segment.
        minimum_word_spacing: paragraph.minimum_word_spacing,
        desired_word_spacing: paragraph.desired_word_spacing,
        maximum_word_spacing: paragraph.maximum_word_spacing,
        minimum_letter_spacing: paragraph.minimum_letter_spacing,
        desired_letter_spacing: paragraph.desired_letter_spacing,
        maximum_letter_spacing: paragraph.maximum_letter_spacing,
        minimum_glyph_scaling: paragraph.minimum_glyph_scaling,
        desired_glyph_scaling: paragraph.desired_glyph_scaling,
        maximum_glyph_scaling: paragraph.maximum_glyph_scaling,
        overprint_fill: paragraph.overprint_fill,
        overprint_stroke: paragraph.overprint_stroke,
        // Kinsoku / Mojikumi apply to the whole paragraph.
        kinsoku_set: paragraph.kinsoku_set.clone(),
        kinsoku_type: paragraph.kinsoku_type.clone(),
        mojikumi_table: paragraph.mojikumi_table.clone(),
        mojikumi_set: paragraph.mojikumi_set.clone(),
        anchored_frames: Vec::new(),
        anchored_frame_offsets: Vec::new(),
        runs: Vec::new(),
        table: None,
        table_anchor: None,
        // Sub-paragraphs after a `\n` reset markers too
        // (matches anchored-frame convention above).
        footnotes: Vec::new(),
        index_markers: Vec::new(),
        toc: None,
        mark_revision: None,
        props_change: None,
        // Engine ADR 1090 — set before the split, as in-line objects.
        equations: Vec::new(),
        endnote_references: Vec::new(),
        endnote_ranges: Vec::new(),
        notes: Vec::new(),
    }
}

/// [`split_paragraph_at_breaks`], keeping where each piece came from and
/// whether a `\n` (a paragraph boundary) or a [`FORCED_LINE_BREAK`] (a
/// line boundary inside one paragraph) delimits it.
pub(super) fn split_paragraph_into_segments(
    paragraph: &paged_model::Paragraph,
) -> Vec<BreakSegment> {
    // Walk runs in order; for each run, split text at each break and
    // emit the leading segment into the in-progress sub-paragraph,
    // then close the sub-paragraph and start a new one.
    let mut subs: Vec<BreakSegment> = Vec::new();
    let mut current = paged_model::Paragraph {
        tracked_deletions: Vec::new(),
        paragraph_style: paragraph.paragraph_style.clone(),
        justification: paragraph.justification,
        first_line_indent: paragraph.first_line_indent,
        // W0.2 — left/right indent and the rule structs are
        // whole-paragraph attributes; every split sub-paragraph
        // inherits them (same convention as kinsoku / indents below).
        left_indent: paragraph.left_indent,
        right_indent: paragraph.right_indent,
        hyphenation: paragraph.hyphenation,
        hyphenation_zone: paragraph.hyphenation_zone,
        hyphenate_after_first: paragraph.hyphenate_after_first,
        hyphenate_before_last: paragraph.hyphenate_before_last,
        hyphenate_words_longer_than: paragraph.hyphenate_words_longer_than,
        hyphenate_capitalized_words: paragraph.hyphenate_capitalized_words,
        hyphenate_last_word: paragraph.hyphenate_last_word,
        hyphenate_across_columns: paragraph.hyphenate_across_columns,
        hyphenate_ladder_limit: paragraph.hyphenate_ladder_limit,
        hyphen_weight: paragraph.hyphen_weight,
        composer: paragraph.composer.clone(),
        keep_lines_together: paragraph.keep_lines_together,
        keep_with_next: paragraph.keep_with_next,
        start_paragraph: paragraph.start_paragraph,
        span_columns: paragraph.span_columns,
        line_setting: paragraph.line_setting,
        grid_alignment: paragraph.grid_alignment,
        grid_align_first_line_only: paragraph.grid_align_first_line_only,
        keep_all_lines_together: paragraph.keep_all_lines_together,
        keep_first_lines: paragraph.keep_first_lines,
        keep_last_lines: paragraph.keep_last_lines,
        rule_above: paragraph.rule_above.clone(),
        rule_below: paragraph.rule_below.clone(),
        shading: paragraph.shading.clone(),
        direction: paragraph.direction,
        border: paragraph.border.clone(),
        // The lists are already layered into the runs (and a segment
        // never recomputes them); they ride along for the read side.
        nested_styles: paragraph.nested_styles.clone(),
        line_styles: paragraph.line_styles.clone(),
        grep_styles: paragraph.grep_styles.clone(),
        space_before: paragraph.space_before,
        space_after: paragraph.space_after,
        tab_list: paragraph.tab_list.clone(),
        bullets_list_type: paragraph.bullets_list_type.clone(),
        bullet_character: paragraph.bullet_character,
        numbering_format: paragraph.numbering_format.clone(),
        bullets_text_after: paragraph.bullets_text_after.clone(),
        numbering_expression: paragraph.numbering_expression.clone(),
        numbering_start_at: paragraph.numbering_start_at,
        numbering_continue: paragraph.numbering_continue,
        list_level: paragraph.list_level,
        bullets_character_style: paragraph.bullets_character_style.clone(),
        bullets_and_numbering_digits_character_style: paragraph
            .bullets_and_numbering_digits_character_style
            .clone(),
        applied_numbering_list: paragraph.applied_numbering_list.clone(),
        // Drop-cap + anchored frames carry on the FIRST sub-paragraph
        // only; the splits below clone from the source paragraph and
        // overwrite these to defaults so the cap doesn't repeat.
        drop_cap_characters: paragraph.drop_cap_characters,
        drop_cap_lines: paragraph.drop_cap_lines,
        drop_cap_detail: paragraph.drop_cap_detail,
        // Spacing set on the range carries to every segment.
        minimum_word_spacing: paragraph.minimum_word_spacing,
        desired_word_spacing: paragraph.desired_word_spacing,
        maximum_word_spacing: paragraph.maximum_word_spacing,
        minimum_letter_spacing: paragraph.minimum_letter_spacing,
        desired_letter_spacing: paragraph.desired_letter_spacing,
        maximum_letter_spacing: paragraph.maximum_letter_spacing,
        minimum_glyph_scaling: paragraph.minimum_glyph_scaling,
        desired_glyph_scaling: paragraph.desired_glyph_scaling,
        maximum_glyph_scaling: paragraph.maximum_glyph_scaling,
        overprint_fill: paragraph.overprint_fill,
        overprint_stroke: paragraph.overprint_stroke,
        // Kinsoku / Mojikumi apply to the whole paragraph; every
        // split sub-paragraph inherits the same set.
        kinsoku_set: paragraph.kinsoku_set.clone(),
        kinsoku_type: paragraph.kinsoku_type.clone(),
        mojikumi_table: paragraph.mojikumi_table.clone(),
        mojikumi_set: paragraph.mojikumi_set.clone(),
        anchored_frames: paragraph.anchored_frames.clone(),
        anchored_frame_offsets: paragraph.anchored_frame_offsets.clone(),
        runs: Vec::new(),
        table: None,
        table_anchor: None,
        // Phase 5 — footnotes / index markers ride the FIRST
        // sub-paragraph only (matches the anchored-frame +
        // drop-cap convention above); subsequent splits start with
        // empty vecs so the markers don't duplicate.
        footnotes: paragraph.footnotes.clone(),
        index_markers: paragraph.index_markers.clone(),
        toc: paragraph.toc.clone(),
        mark_revision: None,
        props_change: None,
        // Engine ADR 1090 — set before the split, as in-line objects.
        equations: Vec::new(),
        endnote_references: Vec::new(),
        endnote_ranges: Vec::new(),
        notes: Vec::new(),
    };
    let is_break = |c: char| c == '\n' || c == FORCED_LINE_BREAK;
    // The table stands at a character of the paragraph, on a line of its
    // own (asked of InDesign 20.0.1, `table-inline-text`): its place is a
    // cut that ends the line before it — not the paragraph — and the
    // table is a segment of its own between the two lines.
    let mut table_byte: Option<usize> = paragraph.table.as_ref().map(|_| {
        let total: u32 = paragraph
            .runs
            .iter()
            .map(|r| r.text.chars().count() as u32)
            .sum();
        paragraph.byte_of_char_offset(paragraph.table_anchor.unwrap_or(total).min(total))
    });
    // Set from the table's segment until something follows it: a break
    // right after the table ends the TABLE's line (a paragraph mark also
    // ends its paragraph), so it opens no empty line of its own.
    let mut after_table = false;
    // Byte offset of the current run within the paragraph's text, and
    // where/how the in-progress segment began.
    let mut pos: usize = 0;
    let mut current_opens = true;
    let mut current_base: u32 = 0;
    for run in &paragraph.runs {
        let table_here = table_byte
            .filter(|&t| t >= pos && t < pos + run.text.len())
            .map(|t| t - pos);
        if table_here.is_none() && !run.text.contains(is_break) {
            if !run.text.is_empty() {
                after_table = false;
            }
            current.runs.push(run.clone());
            pos += run.text.len();
            continue;
        }
        // The cuts in this run, in text order; the table goes before a
        // break at the same byte (it stands before that character).
        let mut cuts: Vec<(usize, Option<char>)> = run
            .text
            .char_indices()
            .filter(|(_, c)| is_break(*c))
            .map(|(i, c)| (i, Some(c)))
            .collect();
        if let Some(k) = table_here {
            let at = cuts.partition_point(|&(i, _)| i < k);
            cuts.insert(at, (k, None));
            table_byte = None;
        }
        let mut seg_start = 0;
        for (i, cut) in cuts {
            let seg = &run.text[seg_start..i];
            if !seg.is_empty() {
                let mut copy = run.clone();
                copy.text = seg.to_string();
                current.runs.push(copy);
                after_table = false;
            }
            let Some(ch) = cut else {
                push_table_segment(
                    paragraph,
                    &mut subs,
                    &mut current,
                    &mut current_opens,
                    (current_base, (pos + i) as u32),
                );
                after_table = true;
                seg_start = i;
                current_base = (pos + i) as u32;
                continue;
            };
            if after_table && current.runs.is_empty() {
                // The break right after the table ends the table's line.
                if let Some(table_seg) = subs.last_mut() {
                    table_seg.closes_paragraph = ch == '\n';
                }
                after_table = false;
                current_opens = ch == '\n';
                seg_start = i + ch.len_utf8();
                current_base = (pos + seg_start) as u32;
                continue;
            }
            after_table = false;
            // If the about-to-be-closed sub-paragraph has no runs
            // (the previous segment ended with a break and produced
            // a terminator straight away), surface the run's
            // character attributes via a zero-text run so the
            // empty-paragraph emit branch can read its PointSize.
            // Without this, an empty paragraph inside a 24pt
            // `<Br/><Br/>` falls through to the paragraph style's
            // PointSize (or the default 12pt), collapsing the leading
            // from 28.8pt to 14.4pt.
            if current.runs.is_empty() {
                let mut hint = run.clone();
                hint.text = String::new();
                current.runs.push(hint);
            }
            // Close the current sub-paragraph and start a new one.
            let mut next = continuation(paragraph);
            std::mem::swap(&mut current, &mut next);
            // Keep empty sub-paragraphs — `<Br/><Br/>` and similar
            // patterns mean "advance one line of vertical space".
            // The emitter renders them as a single line-height step
            // (no glyphs) so the surrounding text keeps its rhythm.
            subs.push(BreakSegment {
                paragraph: next,
                byte_base: current_base,
                opens_paragraph: current_opens,
                closes_paragraph: ch == '\n',
            });
            current_opens = ch == '\n';
            seg_start = i + ch.len_utf8();
            current_base = (pos + seg_start) as u32;
        }
        let tail = &run.text[seg_start..];
        if !tail.is_empty() {
            let mut copy = run.clone();
            copy.text = tail.to_string();
            current.runs.push(copy);
            after_table = false;
        }
        pos += run.text.len();
    }
    // A table after all of the text (or with no anchor) ends the
    // paragraph: the model's "runs, then table" paragraph.
    if table_byte.is_some() {
        push_table_segment(
            paragraph,
            &mut subs,
            &mut current,
            &mut current_opens,
            (current_base, pos as u32),
        );
        after_table = true;
        current_base = pos as u32;
    }
    if after_table && current.runs.iter().all(|r| r.text.is_empty()) {
        current.runs.clear();
        if let Some(table_seg) = subs.last_mut() {
            table_seg.closes_paragraph = true;
        }
    }
    // A forced line break that ends the paragraph still leaves the empty
    // line after it (the paragraph mark stands on it), so that segment
    // stays even with no runs.
    if current.runs.is_empty() && !current_opens && !after_table {
        if let Some(run) = paragraph.runs.last() {
            let mut hint = run.clone();
            hint.text = String::new();
            current.runs.push(hint);
        }
    }
    // Flush the trailing sub-paragraph.
    if !current.runs.is_empty() {
        subs.push(BreakSegment {
            paragraph: current,
            byte_base: current_base,
            opens_paragraph: current_opens,
            closes_paragraph: true,
        });
    }
    // P-25 guard: drop a trailing sub-paragraph whose every run is
    // empty or `\n`-only. The split loop above already discards the
    // `current` working sub when its runs vec is empty, but a
    // pathological run carrying ONLY `\n` characters in its text
    // would seed a sub with a zero-text hint run that has no visible
    // glyphs yet still triggers bullet-marker emission for
    // NumberedList paragraphs. Drop those at the tail so the
    // numbering counter doesn't double-fire on the visible line.
    // Stops short of dropping interior empty sub-paragraphs because
    // consecutive `<Br/>` pairs intentionally render as empty
    // vertical-leading slots — and never drops the line a trailing
    // forced line break leaves.
    while subs.len() > 1
        && subs
            .last()
            .map(|s| {
                s.opens_paragraph
                    && s.paragraph.table.is_none()
                    && s.paragraph
                        .runs
                        .iter()
                        .all(|r| r.text.is_empty() || r.text.chars().all(|c| c == '\n'))
            })
            .unwrap_or(false)
    {
        subs.pop();
        if let Some(last) = subs.last_mut() {
            last.closes_paragraph = true;
        }
    }
    if subs.is_empty() {
        // Defensive: the original was all `\n`s. Return a single
        // empty paragraph to keep the upstream loop's stat
        // bookkeeping consistent without rendering anything.
        subs.push(BreakSegment {
            byte_base: 0,
            opens_paragraph: true,
            closes_paragraph: true,
            paragraph: paged_model::Paragraph {
                tracked_deletions: Vec::new(),
                paragraph_style: paragraph.paragraph_style.clone(),
                justification: paragraph.justification,
                first_line_indent: paragraph.first_line_indent,
                // W0.2 — whole-paragraph attributes (carry from source).
                left_indent: paragraph.left_indent,
                right_indent: paragraph.right_indent,
                hyphenation: paragraph.hyphenation,
                hyphenation_zone: paragraph.hyphenation_zone,
                hyphenate_after_first: paragraph.hyphenate_after_first,
                hyphenate_before_last: paragraph.hyphenate_before_last,
                hyphenate_words_longer_than: paragraph.hyphenate_words_longer_than,
                hyphenate_capitalized_words: paragraph.hyphenate_capitalized_words,
                hyphenate_last_word: paragraph.hyphenate_last_word,
                hyphenate_across_columns: paragraph.hyphenate_across_columns,
                hyphenate_ladder_limit: paragraph.hyphenate_ladder_limit,
                hyphen_weight: paragraph.hyphen_weight,
                composer: paragraph.composer.clone(),
                keep_lines_together: paragraph.keep_lines_together,
                keep_with_next: paragraph.keep_with_next,
                start_paragraph: paragraph.start_paragraph,
                span_columns: paragraph.span_columns,
                line_setting: paragraph.line_setting,
                grid_alignment: paragraph.grid_alignment,
                grid_align_first_line_only: paragraph.grid_align_first_line_only,
                keep_all_lines_together: paragraph.keep_all_lines_together,
                keep_first_lines: paragraph.keep_first_lines,
                keep_last_lines: paragraph.keep_last_lines,
                rule_above: paragraph.rule_above.clone(),
                rule_below: paragraph.rule_below.clone(),
                shading: paragraph.shading.clone(),
                direction: paragraph.direction,
                border: paragraph.border.clone(),
                // The lists are already layered into the runs (and a segment
                // never recomputes them); they ride along for the read side.
                nested_styles: paragraph.nested_styles.clone(),
                line_styles: paragraph.line_styles.clone(),
                grep_styles: paragraph.grep_styles.clone(),
                space_before: paragraph.space_before,
                space_after: paragraph.space_after,
                tab_list: paragraph.tab_list.clone(),
                bullets_list_type: paragraph.bullets_list_type.clone(),
                bullet_character: paragraph.bullet_character,
                numbering_format: paragraph.numbering_format.clone(),
                bullets_text_after: paragraph.bullets_text_after.clone(),
                numbering_expression: paragraph.numbering_expression.clone(),
                numbering_start_at: paragraph.numbering_start_at,
                numbering_continue: paragraph.numbering_continue,
                list_level: paragraph.list_level,
                bullets_character_style: paragraph.bullets_character_style.clone(),
                bullets_and_numbering_digits_character_style: paragraph
                    .bullets_and_numbering_digits_character_style
                    .clone(),
                applied_numbering_list: paragraph.applied_numbering_list.clone(),
                // All-`\n` source paragraph: defensive placeholder.
                // Drop cap + anchored frames don't apply to a glyph-less
                // paragraph; default them.
                drop_cap_characters: 0,
                drop_cap_lines: 0,
                drop_cap_detail: 0,
                // Spacing set on the range carries to every segment.
                minimum_word_spacing: paragraph.minimum_word_spacing,
                desired_word_spacing: paragraph.desired_word_spacing,
                maximum_word_spacing: paragraph.maximum_word_spacing,
                minimum_letter_spacing: paragraph.minimum_letter_spacing,
                desired_letter_spacing: paragraph.desired_letter_spacing,
                maximum_letter_spacing: paragraph.maximum_letter_spacing,
                minimum_glyph_scaling: paragraph.minimum_glyph_scaling,
                desired_glyph_scaling: paragraph.desired_glyph_scaling,
                maximum_glyph_scaling: paragraph.maximum_glyph_scaling,
                overprint_fill: paragraph.overprint_fill,
                overprint_stroke: paragraph.overprint_stroke,
                kinsoku_set: paragraph.kinsoku_set.clone(),
                kinsoku_type: paragraph.kinsoku_type.clone(),
                mojikumi_table: paragraph.mojikumi_table.clone(),
                mojikumi_set: paragraph.mojikumi_set.clone(),
                anchored_frames: Vec::new(),
                anchored_frame_offsets: Vec::new(),
                runs: Vec::new(),
                table: None,
                table_anchor: None,
                footnotes: Vec::new(),
                index_markers: Vec::new(),
                toc: None,
                mark_revision: None,
                props_change: None,
                // Engine ADR 1090 — set before the split, as in-line objects.
                equations: Vec::new(),
                endnote_references: Vec::new(),
                endnote_ranges: Vec::new(),
                notes: Vec::new(),
            },
        });
    }
    // ADR 170 — each segment takes the endnote entries its own markers
    // stand for, in order (the k-th marker of a segment is its k-th).
    if !paragraph.endnote_references.is_empty() || !paragraph.endnote_ranges.is_empty() {
        let mut refs = paragraph.endnote_references.iter().cloned();
        let mut ranges = paragraph.endnote_ranges.iter().cloned();
        for seg in subs.iter_mut() {
            let count = |marker: char| {
                seg.paragraph
                    .runs
                    .iter()
                    .map(|r| r.text.matches(marker).count())
                    .sum::<usize>()
            };
            let (n_ref, n_num) = (
                count(paged_model::ENDNOTE_REFERENCE_MARKER),
                count(paged_model::ENDNOTE_NUMBER_MARKER),
            );
            seg.paragraph.endnote_references = refs.by_ref().take(n_ref).collect();
            seg.paragraph.endnote_ranges = ranges.by_ref().take(n_num).collect();
        }
    }
    subs
}

/// Close the line before a table (when it holds text: it ends the line,
/// not the paragraph) and push the table's own segment at `byte_base`.
/// The text after the table continues the paragraph on a new line; when
/// the table opens the paragraph, the text after it no longer does.
///
/// A table with no anchor keeps the reading the engine had before the
/// anchor existed: its text is a paragraph of its own and the table
/// follows it.
fn push_table_segment(
    paragraph: &paged_model::Paragraph,
    subs: &mut Vec<BreakSegment>,
    current: &mut paged_model::Paragraph,
    current_opens: &mut bool,
    (current_base, byte_base): (u32, u32),
) {
    let anchored = paragraph.table_anchor.is_some();
    if current.runs.iter().any(|r| !r.text.is_empty()) {
        let text = std::mem::replace(current, continuation(paragraph));
        subs.push(BreakSegment {
            byte_base: current_base,
            paragraph: text,
            opens_paragraph: *current_opens,
            closes_paragraph: !anchored,
        });
        *current_opens = !anchored;
    } else {
        // Nothing before the table on its line: the table's line is the
        // paragraph's first when the paragraph opens here.
        current.runs.clear();
        current.space_before = None;
        current.drop_cap_characters = 0;
        current.drop_cap_lines = 0;
        current.drop_cap_detail = 0;
    }
    subs.push(BreakSegment {
        paragraph: paged_model::Paragraph {
            table: paragraph.table.clone(),
            ..continuation(paragraph)
        },
        byte_base,
        opens_paragraph: *current_opens,
        closes_paragraph: false,
    });
    *current_opens = false;
}

/// Axis-aligned bounding box of `rect` after `outer` is applied to its
/// four corners. The corners may rotate / shear under non-uniform
/// transforms, so we union all four projections rather than just the
/// top-left + bottom-right.
pub(super) fn rect_bounds_in_page(
    rect: paged_compose::Rect,
    outer: Transform,
) -> paged_compose::Rect {
    let pts = [
        outer.apply(rect.x, rect.y),
        outer.apply(rect.x + rect.w, rect.y),
        outer.apply(rect.x + rect.w, rect.y + rect.h),
        outer.apply(rect.x, rect.y + rect.h),
    ];
    let mut minx = pts[0].0;
    let mut miny = pts[0].1;
    let mut maxx = minx;
    let mut maxy = miny;
    for &(x, y) in &pts[1..] {
        minx = minx.min(x);
        miny = miny.min(y);
        maxx = maxx.max(x);
        maxy = maxy.max(y);
    }
    paged_compose::Rect {
        x: minx,
        y: miny,
        w: (maxx - minx).max(0.0),
        h: (maxy - miny).max(0.0),
    }
}
