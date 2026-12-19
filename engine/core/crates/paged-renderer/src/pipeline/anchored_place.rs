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

//! Engine ADR 1500 — where a custom anchored object stands: the reference
//! its settings name, the corner of the object that meets it and the
//! offsets, read on its page as InDesign reads them.

use super::anchored::{LineRefMetrics, PageMarginBox};
use super::*;

/// Engine ADR 1500 — an anchored object as the build drew it: its id and
/// its box, page-local pt `[x, y, w, h]` (the `cell_rects` space). What
/// `elementGeometry` answers for it and where Release puts it.
#[derive(Debug, Clone, PartialEq)]
pub struct AnchoredBox {
    pub self_id: String,
    pub rect: [f32; 4],
}

/// A custom object's horizontal settings as they apply on its page.
///
/// Asked of InDesign 2025 (20.x; `anchored-spine` probe, engine ADR 1500):
/// - the X offset runs away from a left-aligned reference: `LeftAlign`
///   puts the object's anchor point at the reference minus the offset,
///   `CenterAlign` and `RightAlign` at the reference plus it;
/// - with Relative to Spine set in a facing document, the settings are
///   those of a left-hand page; on a right-hand page the anchor point and
///   the alignment mirror (left for right), so an object in the outside
///   margin stays outside when its text reflows across the spine. A
///   centred object keeps its offset's direction and mirrors its corner;
/// - a single-sided document never mirrors.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Horizontal<'a> {
    pub reference: &'a str,
    pub alignment: &'a str,
    pub anchor_point: &'a str,
    /// The offset in page x: positive to the right.
    pub dx: f32,
}

impl<'a> Horizontal<'a> {
    /// `setting` on a page that is a right-hand page of a facing document
    /// (`mirrored`) or not.
    pub(super) fn of(setting: Option<&'a paged_model::AnchoredObjectSetting>, recto: bool) -> Self {
        let reference = setting
            .and_then(|s| s.horizontal_reference_point.as_deref())
            .unwrap_or("AnchorLocation");
        let alignment = setting
            .and_then(|s| s.horizontal_alignment.as_deref())
            .unwrap_or("LeftAlign");
        let anchor_point = setting
            .and_then(|s| s.anchor_point.as_deref())
            .unwrap_or("BottomLeftAnchor");
        let x = setting.map_or(0.0, |s| s.anchor_x_offset);
        let mirrored = recto && setting.is_some_and(|s| s.spine_relative);
        let (alignment, anchor_point) = if mirrored {
            (
                mirror_alignment(alignment),
                mirror_anchor_point(anchor_point),
            )
        } else {
            (alignment, anchor_point)
        };
        let dx = if alignment == "LeftAlign" { -x } else { x };
        Horizontal {
            reference,
            alignment,
            anchor_point,
            dx,
        }
    }
}

/// Whether Relative to Spine mirrors an object on `page`: a right-hand page
/// (the spine on its left) of a facing document. InDesign reads an absent
/// `FacingPages` as facing.
pub(super) fn mirrors_on(document: &paged_scene::Document, page: &BuiltPage) -> bool {
    document.designmap.document_preference.facing_pages != Some(false)
        && page.binding_edge() == super::metrics::BindingEdge::Left
}

fn mirror_alignment(alignment: &str) -> &str {
    match alignment {
        "LeftAlign" => "RightAlign",
        "RightAlign" => "LeftAlign",
        other => other,
    }
}

fn mirror_anchor_point(point: &str) -> &str {
    match point {
        "TopLeftAnchor" => "TopRightAnchor",
        "TopRightAnchor" => "TopLeftAnchor",
        "LeftCenterAnchor" => "RightCenterAnchor",
        "RightCenterAnchor" => "LeftCenterAnchor",
        "BottomLeftAnchor" => "BottomRightAnchor",
        "BottomRightAnchor" => "BottomLeftAnchor",
        other => other,
    }
}

/// Phase 5 — resolve the horizontal reference x for a `Custom`-
/// positioned anchored frame, accounting for `HorizontalReferencePoint`
/// and `HorizontalAlignment`. Returns the page-local pt x that the
/// frame's anchor corner attaches to BEFORE the AnchoredObjectSetting
/// offset and the corner-of-frame correction are applied.
///
/// Supported references:
/// - `AnchorLocation` (default): the anchor character's x on its line
///   (`anchor_x`; the paragraph's origin where the line is not set yet).
/// - `ColumnEdge`: the paragraph's column left edge.
/// - `TextFrame`: the host text frame's spread-projected left edge,
///   page-local.
/// - `PageMargins`: the page's margin box left/right, from the W0.6
///   `<MarginPreference>` side map. Falls back to the page edge when the
///   host page declared no margins.
/// - `PageEdge`: the page bounds.
///
/// `HorizontalAlignment` shifts the resolved x by the reference
/// rectangle's width: `LeftAlign` keeps the left, `CenterAlign`
/// centers, `RightAlign` snaps to the right.
pub(super) fn horizontal_reference_x(
    place: &Horizontal<'_>,
    anchor_x: f32,
    frame: &paged_model::TextFrame,
    page: &BuiltPage,
    margin_box: Option<PageMarginBox>,
) -> f32 {
    let (reference, alignment) = (place.reference, place.alignment);
    let frame_spread_bounds = transform_bounds(frame.bounds, frame.item_transform);
    let (ref_left, ref_right) = match reference {
        "AnchorLocation" => (anchor_x, anchor_x),
        "ColumnEdge" => {
            // Column edges = the paragraph's effective text box; for
            // single-column frames that's the inset-adjusted frame.
            let insets = frame.inset_spacing.unwrap_or([0.0; 4]);
            let (sx, _sy) = (frame_spread_bounds.left, frame_spread_bounds.top);
            let left_page = sx - page.spread_origin.0 + insets[1];
            let width = (frame_spread_bounds.right - frame_spread_bounds.left).max(0.0)
                - insets[1]
                - insets[3];
            (left_page, left_page + width)
        }
        "TextFrame" => {
            let left = frame_spread_bounds.left - page.spread_origin.0;
            let right = frame_spread_bounds.right - page.spread_origin.0;
            (left, right)
        }
        // PageMargins resolves against the parsed margin box; absent
        // margins degenerate to the page edge.
        "PageMargins" => page_margin_span_h(margin_box, page.width_pt),
        "PageEdge" => (0.0, page.width_pt),
        _ => (anchor_x, anchor_x),
    };
    align_in_span(ref_left, ref_right, alignment)
}

/// Horizontal `[near, far]` span for the `PageMargins` reference: the
/// margin box's left/right when the page declared margins, else the page
/// edge `[0, page_width]`. Pure so the margins-vs-page-edge divergence is
/// unit-testable without a `BuiltPage`.
pub(super) fn page_margin_span_h(margin_box: Option<PageMarginBox>, page_width: f32) -> (f32, f32) {
    match margin_box {
        Some(m) => (m.left, m.right),
        None => (0.0, page_width),
    }
}

/// Vertical analogue of [`page_margin_span_h`].
pub(super) fn page_margin_span_v(
    margin_box: Option<PageMarginBox>,
    page_height: f32,
) -> (f32, f32) {
    match margin_box {
        Some(m) => (m.top, m.bottom),
        None => (0.0, page_height),
    }
}

/// Pure alignment selection within a `[near, far]` reference span,
/// shared by the horizontal and vertical reference resolvers. Maps an
/// IDML `HorizontalAlignment` / `VerticalAlignment` token to the point
/// in the span the frame's anchor corner attaches to:
/// - `CenterAlign` ⇒ the span's midpoint,
/// - `RightAlign` / `BottomAlign` / `AwayFromBindingSide` ⇒ the far edge,
/// - everything else (`LeftAlign`, `TopAlign`, `TextAlign`,
///   `ToBindingSide`, unknown) ⇒ the near edge.
///
/// `BottomAlign` and `RightAlign` are spelled differently in the two
/// axes but both mean "far edge"; accepting both keeps this one
/// function usable for either axis.
pub(super) fn align_in_span(near: f32, far: f32, alignment: &str) -> f32 {
    match alignment {
        "CenterAlign" => (near + far) * 0.5,
        "RightAlign" | "BottomAlign" | "AwayFromBindingSide" => far,
        _ => near,
    }
}

/// Phase 5 — vertical analogue of [`horizontal_reference_x`]. Maps
/// `VerticalReferencePoint` + `VerticalAlignment` to the y the frame's
/// anchor corner sits against.
///
/// Supported references:
/// - `LineBaseline` (default): the anchor line's baseline.
/// - `LineXHeight`: the anchor line's x-height (top of the lowercase x).
/// - `LineCapHeight`: the anchor line's cap-height (top of the capitals).
/// - `TopOfLeading`: the top of the anchor line's leading slug.
///   All three come from the head font's metrics threaded in as
///   [`LineRefMetrics`]; each is a zero-width span at its y (anchoring
///   against a horizontal text line, not a rectangle).
/// - `Column`: the host text frame's top (≈ column top).
/// - `TextFrame`: the host text frame's top.
/// - `PageMargins`: the page's margin box top/bottom, from the W0.6
///   `<MarginPreference>` side map; falls back to the page edge when the
///   host page declared no margins.
/// - `PageEdge`: page bounds.
pub(super) fn vertical_reference_y(
    setting: Option<&paged_model::AnchoredObjectSetting>,
    baseline_y_pt: f32,
    frame: &paged_model::TextFrame,
    page: &BuiltPage,
    para_origin_y: f32,
    line_metrics: LineRefMetrics,
    margin_box: Option<PageMarginBox>,
) -> f32 {
    let _ = para_origin_y;
    let reference = setting
        .and_then(|s| s.vertical_reference_point.as_deref())
        .unwrap_or("LineBaseline");
    let alignment = setting
        .and_then(|s| s.vertical_alignment.as_deref())
        .unwrap_or("TopAlign");
    let frame_spread_bounds = transform_bounds(frame.bounds, frame.item_transform);
    let (ref_top, ref_bottom) = match reference {
        "LineBaseline" => (baseline_y_pt, baseline_y_pt),
        // The three line-relative references resolve against the anchor
        // line's real metrics now (degenerate spans — a text line has no
        // height to align within, so near == far).
        "LineXHeight" => (line_metrics.x_height_y, line_metrics.x_height_y),
        "LineCapHeight" => (line_metrics.cap_height_y, line_metrics.cap_height_y),
        "TopOfLeading" => (line_metrics.top_of_leading_y, line_metrics.top_of_leading_y),
        "Column" | "TextFrame" => {
            let top = frame_spread_bounds.top - page.spread_origin.1;
            let bottom = frame_spread_bounds.bottom - page.spread_origin.1;
            (top, bottom)
        }
        // PageMargins resolves against the parsed margin box; absent
        // margins degenerate to the page edge.
        "PageMargins" => page_margin_span_v(margin_box, page.height_pt),
        "PageEdge" => (0.0, page.height_pt),
        _ => (baseline_y_pt, baseline_y_pt),
    };
    align_in_span(ref_top, ref_bottom, alignment)
}

/// Vertical offset from an anchored frame's top to the reference
/// edge / center named by `anchor_point`. Returns `0` for any
/// `Top*Anchor` (frame's top at the anchor's y), `h/2` for any
/// `*CenterAnchor`, and `h` for any `Bottom*Anchor` / unknown values
/// (frame's bottom at the anchor's y — the legacy default that
/// matched the original anchored-frame placement).
pub(super) fn anchor_vertical_corner_offset(anchor_point: &str, h: f32) -> f32 {
    match anchor_point {
        "TopLeftAnchor" | "TopCenterAnchor" | "TopRightAnchor" => 0.0,
        "LeftCenterAnchor" | "CenterAnchor" | "RightCenterAnchor" => h * 0.5,
        // Bottom* and unknown values fall through to the legacy
        // bottom-anchored placement (frame's bottom at the anchor y).
        _ => h,
    }
}

/// Horizontal analogue of [`anchor_vertical_corner_offset`]: the
/// offset from an anchored frame's left edge to the column of the
/// named `anchor_point`. `0` for any `*LeftAnchor` (frame's left at
/// the anchor x), `w/2` for any `*CenterAnchor` / `CenterAnchor`, and
/// `w` for any `*RightAnchor` (frame's right at the anchor x). Unknown
/// values default to `0` (left-anchored) — the conservative choice
/// that leaves the frame at the reference x rather than off to the
/// left of it.
pub(super) fn anchor_horizontal_corner_offset(anchor_point: &str, w: f32) -> f32 {
    match anchor_point {
        "TopRightAnchor" | "RightCenterAnchor" | "BottomRightAnchor" => w,
        "TopCenterAnchor" | "CenterAnchor" | "BottomCenterAnchor" => w * 0.5,
        // Left* and unknown values keep the frame's left edge on the
        // anchor x.
        _ => 0.0,
    }
}

/// Pure placement math for a `Custom` / `Anchored` frame: given a
/// resolved reference rectangle (in page-local pt), the named anchor
/// corner, the frame's size, and the X/Y offsets, return the frame's
/// top-left. This is exactly the composition the Custom branch of
/// [`emit_anchored_frames_for_paragraph`] performs once the reference
/// rect has been projected and the alignment applied — factored out so
/// the reference-point math is unit-testable without a `BuiltPage` /
/// `TextFrame`.
///
/// `ref_x` / `ref_y` are the post-alignment reference point (the
/// output of [`align_in_span`] on each axis); `anchor_point` selects
/// which corner of the frame attaches there; `(w, h)` is the frame's
/// size; `(offset_x, offset_y)` are the `AnchorXoffset` /
/// `AnchorYoffset` nudges.
pub(super) fn resolve_custom_anchor_pos(
    ref_x: f32,
    ref_y: f32,
    anchor_point: &str,
    w: f32,
    h: f32,
    offset_x: f32,
    offset_y: f32,
) -> (f32, f32) {
    let dx = anchor_horizontal_corner_offset(anchor_point, w);
    let dy = anchor_vertical_corner_offset(anchor_point, h);
    (ref_x + offset_x - dx, ref_y + offset_y - dy)
}

#[cfg(test)]
mod tests {
    use super::*;

    const X: f32 = 11.338583; // 4 mm
    const W: f32 = 50.0;

    fn setting(point: &str, align: &str, spine: bool) -> paged_model::AnchoredObjectSetting {
        paged_model::AnchoredObjectSetting {
            anchored_position: Some("Anchored".into()),
            spine_relative: spine,
            anchor_x_offset: X,
            anchor_point: Some(point.into()),
            horizontal_reference_point: Some("ColumnEdge".into()),
            horizontal_alignment: Some(align.into()),
            ..Default::default()
        }
    }

    /// The object's left edge in a column `left..right`, as placed.
    fn left_edge(place: Horizontal<'_>, left: f32, right: f32) -> f32 {
        let at = align_in_span(left, right, place.alignment);
        resolve_custom_anchor_pos(at, 0.0, place.anchor_point, W, 30.0, place.dx, 0.0).0
    }

    /// InDesign 2025 (`anchored-spine` probe): top-left, left-aligned to the
    /// column edge, X 4 mm: its left edge 4 mm LEFT of the column's, on a
    /// left-hand page and on any page of a single-sided document.
    #[test]
    fn a_left_aligned_offset_runs_left() {
        let s = setting("TopLeftAnchor", "LeftAlign", false);
        let x = left_edge(Horizontal::of(Some(&s), false), 100.0, 400.0);
        assert!((x - (100.0 - X)).abs() < 0.01, "{x}");
        // Right-aligned, it runs right of the column's right edge.
        let s = setting("TopLeftAnchor", "RightAlign", false);
        let x = left_edge(Horizontal::of(Some(&s), false), 100.0, 400.0);
        assert!((x - (400.0 + X)).abs() < 0.01, "{x}");
    }

    /// Relative to Spine on a right-hand page: the corner and the alignment
    /// mirror, so the object stands 4 mm outside the column's right edge
    /// (InDesign: 956.61..1006.61 in a 695.28..995.28 column).
    #[test]
    fn spine_relative_mirrors_on_a_right_hand_page() {
        let s = setting("TopLeftAnchor", "LeftAlign", true);
        let left = Horizontal::of(Some(&s), false);
        let right = Horizontal::of(Some(&s), true);
        assert_eq!(
            (right.alignment, right.anchor_point),
            ("RightAlign", "TopRightAnchor")
        );
        assert!((left_edge(left, 100.0, 400.0) - 88.66).abs() < 0.01);
        assert!((left_edge(right, 695.28, 995.28) - 956.62).abs() < 0.01);
        // Without the switch a right-hand page reads the settings as given.
        let s = setting("TopLeftAnchor", "LeftAlign", false);
        assert_eq!(Horizontal::of(Some(&s), true), left);
    }

    /// A centred object mirrors its corner but keeps its offset's direction
    /// (InDesign: 806.61..856.61 around the 845.28 centre).
    #[test]
    fn a_centred_object_mirrors_its_corner_only() {
        let s = setting("TopLeftAnchor", "CenterAlign", true);
        let right = Horizontal::of(Some(&s), true);
        assert_eq!(right.anchor_point, "TopRightAnchor");
        assert!((right.dx - X).abs() < 1e-6);
        assert!((left_edge(right, 695.28, 995.28) - 806.62).abs() < 0.01);
    }
}
