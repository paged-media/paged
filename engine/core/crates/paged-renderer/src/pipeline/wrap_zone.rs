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
//! Engine ADR 1501 — a text wrap's zone across a line's band.
//!
//! Asked of InDesign 2025 (a 200 pt square with an 80 pt hole over the
//! gutter of a two-column frame, 10/14 pt text, leading first baseline):
//!
//! - A contour wrap keeps text out of its outline grown by its reach, and
//!   a hole in the outline is open to text where the line's band lies
//!   within the hole less the reach: each column then sets a line on both
//!   sides of the bar it holds, as two pieces of one row. A frame's own
//!   path always opens its holes; a contour taken from the frame's
//!   picture opens them with `IncludeInsideEdges`.
//! - An inverted wrap keeps text inside its zone instead: a line whose
//!   band lies clear of the zone keeps its full measure, one whose band
//!   lies within the outline less the reach stands inside it (minus the
//!   holes grown by the reach), and one whose band crosses the zone's top
//!   or bottom edge has no room and moves down a row. A bounding box keeps
//!   its offsets inside it. InDesign turns a contour inside out only
//!   around an item with no picture in it.
//! - A line with no room beside a wrap (a full-width object) moves down a
//!   row at a time until it clears, as a jump-object wrap moves it.

use super::geom::{WrapContour, WrapShape, WrapSide, WrapSource, CONTOUR_STEP_PT};

/// Below this, two edges meet (pt).
const EPS: f32 = 0.01;

/// One path of a contour, in spread coords.
#[derive(Debug)]
pub(crate) struct WrapRing {
    /// Sampled at most `CONTOUR_STEP_PT` apart.
    pub(super) points: Vec<(f32, f32)>,
    /// The flattened path.
    pub(super) vertices: Vec<(f32, f32)>,
    pub(super) closed: bool,
    /// Inside an odd number of the other closed paths.
    pub(super) hole: bool,
    top: f32,
    bottom: f32,
}

/// What a wrap leaves of a line's band.
pub(super) enum Carve {
    Segments(Vec<(f32, f32)>),
    /// The band crosses the edge of an inverted zone, or the wrap covers
    /// the measure: the line moves down a row.
    NoRoom,
}

/// Where a band stands against an inverted zone.
enum Inside {
    Clear,
    Crossing,
    Within(Vec<(f32, f32)>),
}

impl WrapContour {
    /// The contour of `paths` (each path's points and whether it closes),
    /// with the zone's `reach`; `None` for no points.
    pub(super) fn of_paths(
        paths: Vec<(Vec<(f32, f32)>, bool)>,
        reach: f32,
        open_holes: bool,
    ) -> Option<WrapContour> {
        let paths: Vec<(Vec<(f32, f32)>, bool)> =
            paths.into_iter().filter(|(p, _)| !p.is_empty()).collect();
        if paths.is_empty() {
            return None;
        }
        let rings = paths
            .iter()
            .enumerate()
            .map(|(i, (vertices, closed))| {
                let first = vertices[0];
                let around = paths
                    .iter()
                    .enumerate()
                    .filter(|(j, (other, c))| *j != i && *c && contains(other, first))
                    .count();
                let (top, bottom) = vertices
                    .iter()
                    .fold((f32::INFINITY, f32::NEG_INFINITY), |(t, b), p| {
                        (t.min(p.1), b.max(p.1))
                    });
                WrapRing {
                    points: sampled(vertices, *closed),
                    vertices: vertices.clone(),
                    closed: *closed,
                    hole: *closed && around % 2 == 1,
                    top,
                    bottom,
                }
            })
            .collect();
        Some(WrapContour {
            rings,
            reach,
            open_holes,
        })
    }

    /// The spans text loses across the band `t..b`: each outer path grown
    /// by the reach, less each open hole's room.
    fn spans(&self, t: f32, b: f32) -> Vec<(f32, f32)> {
        let mut spans: Vec<(f32, f32)> = self
            .rings
            .iter()
            .filter(|r| !r.hole)
            .filter_map(|r| r.grown_extent(t, b, self.reach, false))
            .collect();
        spans = merged(spans);
        if self.open_holes {
            for hole in self.rings.iter().filter(|r| r.hole) {
                if let Some(room) = hole.eroded_chord(t, b, self.reach) {
                    spans = subtract(&spans, room);
                }
            }
        }
        spans
    }

    /// An inverted contour across the band `t..b`.
    fn inside(&self, t: f32, b: f32) -> Inside {
        let outer: Vec<&WrapRing> = self
            .rings
            .iter()
            .filter(|r| r.closed && !r.hole)
            .filter(|r| t < r.bottom && b > r.top)
            .collect();
        if outer.is_empty() {
            return Inside::Clear;
        }
        let mut spans = Vec::new();
        for r in outer {
            match r.eroded_chord(t, b, self.reach) {
                Some(span) => spans.push(span),
                None => return Inside::Crossing,
            }
        }
        let mut spans = merged(spans);
        // A band exactly the reach from a hole still loses the hole's
        // width there (InDesign 2025).
        for hole in self.rings.iter().filter(|r| r.hole) {
            if let Some(out) = hole.grown_extent(t, b, self.reach, true) {
                spans = subtract(&spans, out);
            }
        }
        Inside::Within(spans)
    }
}

impl WrapRing {
    /// The path grown by `reach` across the band: every sampled point
    /// `dy` above or below the band still covers `sqrt(reach² − dy²)`
    /// either side of it. `touching`: a path exactly `reach` from the
    /// band still counts, with no width beyond its own points.
    fn grown_extent(&self, t: f32, b: f32, reach: f32, touching: bool) -> Option<(f32, f32)> {
        let apart = if touching {
            self.bottom + reach < t || self.top - reach > b
        } else {
            self.bottom + reach <= t || self.top - reach >= b
        };
        if apart {
            return None;
        }
        let mut span: Option<(f32, f32)> = None;
        for &(x, y) in &self.points {
            let dy = if y < t {
                t - y
            } else if y > b {
                y - b
            } else {
                0.0
            };
            if dy > reach {
                continue;
            }
            let half = (reach * reach - dy * dy).max(0.0).sqrt();
            span = Some(match span {
                Some((l, r)) => (l.min(x - half), r.max(x + half)),
                None => (x - half, x + half),
            });
        }
        span
    }

    /// The path's inside across the band, the narrowest it gets there,
    /// less `reach` either side; `None` unless the band lies within the
    /// path's height less the reach.
    fn eroded_chord(&self, t: f32, b: f32, reach: f32) -> Option<(f32, f32)> {
        if !self.closed || t < self.top + reach - EPS || b > self.bottom - reach - EPS {
            return None;
        }
        let (mut l, mut r) = (f32::NEG_INFINITY, f32::INFINITY);
        let inner = self
            .vertices
            .iter()
            .map(|p| p.1)
            .filter(|y| *y > t && *y < b);
        for y in [t, b].into_iter().chain(inner) {
            let (a, c) = chord_at(&self.vertices, y)?;
            l = l.max(a);
            r = r.min(c);
        }
        let (l, r) = (l + reach, r - reach);
        (r > l).then_some((l, r))
    }
}

impl WrapShape {
    /// What this wrap leaves of `segments`, the line's open pieces across
    /// the band `t..b` of a text area from `left` to `right`; `snap` puts
    /// a contour's span on the text area's whole-point grid.
    pub(super) fn carve(
        &self,
        segments: Vec<(f32, f32)>,
        t: f32,
        b: f32,
        left: f32,
        right: f32,
        snap: impl Fn(f32, f32) -> (f32, f32),
    ) -> Carve {
        if self.invert {
            let inside = match &self.contour {
                Some(c) => c.inside(t, b),
                None => self.box_inside(t, b),
            };
            return match inside {
                Inside::Clear => Carve::Segments(segments),
                Inside::Crossing => Carve::NoRoom,
                Inside::Within(spans) => Carve::Segments(intersect(&segments, &spans)),
            };
        }
        let spans: Vec<(f32, f32)> = match &self.contour {
            Some(c) => c.spans(t, b).into_iter().map(|(a, z)| snap(a, z)).collect(),
            None => self.box_extent(t, b).into_iter().collect(),
        };
        let (Some(first), Some(last)) = (spans.first(), spans.last()) else {
            return Carve::Segments(segments);
        };
        if self.side != WrapSide::Both {
            let (wl, wr) = self.side.exclusion(first.0, last.1, left, right);
            return Carve::Segments(subtract(&segments, (wl, wr)));
        }
        Carve::Segments(spans.iter().fold(segments, |s, span| subtract(&s, *span)))
    }

    /// A box's x-extent within the band: the corners inside it and the
    /// edges crossing its top and bottom, so a turned box carves only
    /// what it covers at that height.
    fn box_extent(&self, t: f32, b: f32) -> Option<(f32, f32)> {
        if self.bounds.bottom <= t || self.bounds.top >= b {
            return None;
        }
        let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
        let mut visit = |x: f32| {
            lo = lo.min(x);
            hi = hi.max(x);
        };
        for (x, y) in self.corners {
            if y >= t && y <= b {
                visit(x);
            }
        }
        for i in 0..4 {
            let (x0, y0) = self.corners[i];
            let (x1, y1) = self.corners[(i + 1) % 4];
            for y in [t, b] {
                if (y0 - y) * (y1 - y) <= 0.0 && (y0 - y1).abs() > 1e-6 {
                    let k = (y - y0) / (y1 - y0);
                    if (0.0..=1.0).contains(&k) {
                        visit(x0 + k * (x1 - x0));
                    }
                }
            }
        }
        (lo.is_finite() && hi.is_finite() && lo < hi).then_some((lo, hi))
    }

    /// An inverted box (its offsets already inside it) across the band:
    /// an edge the band meets counts as clear of it.
    fn box_inside(&self, t: f32, b: f32) -> Inside {
        let z = self.bounds;
        if b <= z.top + EPS || t >= z.bottom - EPS {
            Inside::Clear
        } else if t >= z.top - EPS && b <= z.bottom + EPS {
            Inside::Within(vec![(z.left, z.right)])
        } else {
            Inside::Crossing
        }
    }
}

/// Engine ADR 1501 — the rows a line moved down past, for want of room
/// beside a wrap: `skipped_before` holds, once per row passed, the index of
/// the first line set after it. Each line, with the pieces of its row,
/// moves down a leading per row passed before it.
pub(super) fn skip_rows(
    lines: &mut [paged_text::layout::LaidOutLine],
    skipped_before: &[usize],
    leading_exact: f64,
) {
    if skipped_before.is_empty() || leading_exact <= 0.0 {
        return;
    }
    for (i, line) in lines.iter_mut().enumerate() {
        let rows = skipped_before.iter().filter(|k| **k <= i).count();
        if rows == 0 {
            continue;
        }
        let exact = if line.baseline_exact.round() as i32 == line.baseline_y {
            line.baseline_exact
        } else {
            line.baseline_y as f64
        };
        let moved = exact + rows as f64 * leading_exact;
        let dy = moved.round() as i32 - line.baseline_y;
        line.baseline_y += dy;
        line.baseline_exact = moved;
        for g in &mut line.glyphs {
            g.y += dy;
        }
    }
}

/// Engine ADR 1501 — the picture a frame holds, for a contour taken from
/// it.
#[derive(Debug, Clone)]
pub struct WrapGraphic<'a> {
    /// The picture's `ItemTransform`: its pixels into the frame's inner
    /// space.
    pub image_transform: Option<[f32; 6]>,
    /// Its clipping path, a path saved with it.
    pub clip: Option<&'a paged_model::ClippingPathSettings>,
    /// Its alpha channel's outline in picture space, when the wrap asks
    /// for it (`wrap_alpha::alpha_paths`).
    pub alpha: Option<super::wrap_alpha::AlphaPaths>,
}

/// The contour `wrap` takes from the frame's picture: its alpha channel
/// for Alpha Channel, its saved clipping path for Same As Clipping,
/// Photoshop Path and a user-modified path; `None` when the type names the
/// frame (Graphic Frame, none), or asks for what the document does not
/// carry (detected edges, a path held only in the image file, a picture
/// without alpha) — the frame's path then stands in, and the contour
/// lookup says the source is not available.
pub(super) fn picture_contour(
    item: &WrapSource<'_>,
    graphic: &WrapGraphic<'_>,
    wrap: paged_model::TextWrap,
) -> Option<WrapContour> {
    use paged_model::ContourOptionType as C;
    let map = |(x, y): (f32, f32)| {
        let (x, y) = match graphic.image_transform {
            Some(m) => super::geom::apply_matrix(&m, x, y),
            None => (x, y),
        };
        match item.item_transform {
            Some(m) => super::geom::apply_matrix(&m, x, y),
            None => (x, y),
        }
    };
    let paths: Vec<(Vec<(f32, f32)>, bool)> = match wrap.contour_type {
        Some(C::AlphaChannel) => graphic
            .alpha
            .as_ref()?
            .iter()
            .map(|p| (p.iter().copied().map(map).collect(), true))
            .collect(),
        Some(C::SameAsClipping | C::PhotoshopPath | C::UserModifiedPath) => {
            let clip = graphic.clip.filter(|c| !c.clip_anchors.is_empty())?;
            let path = super::text_path::polygon_path_from_anchors_with_open(
                &clip.clip_anchors,
                &clip.clip_subpath_starts,
                &clip.clip_subpath_open,
            );
            super::stroke_geom::flatten_path(&path, 32)
                .into_iter()
                .map(|line| (line.points.iter().copied().map(map).collect(), line.closed))
                .collect()
        }
        _ => return None,
    };
    WrapContour::of_paths(
        paths,
        item.reach(wrap),
        wrap.include_inside_edges == Some(true),
    )
}

/// The source of a contour wrap's outline, as the Text Wrap panel names it
/// (engine ADR 1501): `None` when the wrap is no contour.
pub fn contour_source(
    wrap: paged_model::TextWrap,
    picture: Option<&WrapGraphic<'_>>,
) -> Option<ContourSource> {
    use paged_model::ContourOptionType as C;
    if wrap.mode != paged_model::TextWrapMode::ContourTextWrap {
        return None;
    }
    let Some(picture) = picture else {
        return Some(ContourSource::Frame);
    };
    let saved = picture.clip.is_some_and(|c| !c.clip_anchors.is_empty());
    Some(match wrap.contour_type {
        None | Some(C::GraphicFrame | C::BoundingBox | C::Other) => ContourSource::Frame,
        Some(C::SameAsClipping | C::PhotoshopPath | C::UserModifiedPath) if saved => {
            ContourSource::ClippingPath
        }
        Some(C::AlphaChannel) if picture.alpha.is_some() => ContourSource::AlphaChannel,
        Some(_) => ContourSource::NotAvailable,
    })
}

/// Where a contour wrap's outline comes from (engine ADR 1501).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContourSource {
    /// The frame's own path.
    Frame,
    /// The picture's saved clipping path.
    ClippingPath,
    /// The picture's alpha channel.
    AlphaChannel,
    /// The type asks for what the document does not carry (detected
    /// edges, a path held only in the image file, a picture without
    /// alpha): the frame's path stands in.
    NotAvailable,
}

/// Is `p` inside the closed polygon `poly` (even-odd)?
fn contains(poly: &[(f32, f32)], p: (f32, f32)) -> bool {
    let mut inside = false;
    let n = poly.len();
    for k in 0..n {
        let (x0, y0) = poly[k];
        let (x1, y1) = poly[(k + 1) % n];
        if (y0 > p.1) != (y1 > p.1) && p.0 < x0 + (p.1 - y0) / (y1 - y0) * (x1 - x0) {
            inside = !inside;
        }
    }
    inside
}

/// The closed polygon's outermost crossings with the line at height `y`.
fn chord_at(poly: &[(f32, f32)], y: f32) -> Option<(f32, f32)> {
    let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
    let n = poly.len();
    for k in 0..n {
        let (x0, y0) = poly[k];
        let (x1, y1) = poly[(k + 1) % n];
        if (y0 <= y && y < y1) || (y1 <= y && y < y0) {
            let x = x0 + (y - y0) / (y1 - y0) * (x1 - x0);
            lo = lo.min(x);
            hi = hi.max(x);
        } else if y0 == y && y1 == y {
            lo = lo.min(x0.min(x1));
            hi = hi.max(x0.max(x1));
        }
    }
    (lo < hi).then_some((lo, hi))
}

/// `vertices` with points every `CONTOUR_STEP_PT` along each edge.
fn sampled(vertices: &[(f32, f32)], closed: bool) -> Vec<(f32, f32)> {
    let mut points = vec![vertices[0]];
    let closing = closed.then(|| (vertices[vertices.len() - 1], vertices[0]));
    for (a, b) in vertices.windows(2).map(|w| (w[0], w[1])).chain(closing) {
        let n = ((b.0 - a.0).hypot(b.1 - a.1) / CONTOUR_STEP_PT)
            .ceil()
            .max(1.0);
        for k in 1..=n as usize {
            let t = k as f32 / n;
            points.push((a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t));
        }
    }
    points
}

/// `spans` sorted, the overlapping ones joined.
fn merged(mut spans: Vec<(f32, f32)>) -> Vec<(f32, f32)> {
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out: Vec<(f32, f32)> = Vec::with_capacity(spans.len());
    for (a, b) in spans {
        match out.last_mut() {
            Some(last) if a <= last.1 => last.1 = last.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

/// `segments` less `cut`.
fn subtract(segments: &[(f32, f32)], (wl, wr): (f32, f32)) -> Vec<(f32, f32)> {
    let mut out = Vec::with_capacity(segments.len() + 1);
    for &(a, b) in segments {
        if wr <= a || wl >= b {
            out.push((a, b));
            continue;
        }
        if wl > a {
            out.push((a, wl));
        }
        if wr < b {
            out.push((wr, b));
        }
    }
    out
}

/// The pieces `segments` and `spans` share.
fn intersect(segments: &[(f32, f32)], spans: &[(f32, f32)]) -> Vec<(f32, f32)> {
    let mut out = Vec::new();
    for &(a, b) in segments {
        for &(c, d) in spans {
            let (l, r) = (a.max(c), b.min(d));
            if r > l {
                out.push((l, r));
            }
        }
    }
    out.sort_by(|x, y| x.0.total_cmp(&y.0));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The oracle's ring: a 200 pt square at (206, 200) with an 80 pt hole
    /// in its middle.
    fn ring(reach: f32, open_holes: bool) -> WrapContour {
        let square = |l: f32, t: f32, s: f32| vec![(l, t), (l + s, t), (l + s, t + s), (l, t + s)];
        WrapContour::of_paths(
            vec![
                (square(206.0, 200.0, 200.0), true),
                (square(266.0, 260.0, 80.0), true),
            ],
            reach,
            open_holes,
        )
        .expect("a contour")
    }

    #[test]
    fn a_hole_is_found_and_opens_where_the_band_lies_within_it() {
        let c = ring(0.0, true);
        assert!(!c.rings[0].hole && c.rings[1].hole);
        // The band of the 282 pt line: the bars only.
        assert_eq!(c.spans(268.0, 282.0), vec![(206.0, 266.0), (346.0, 406.0)]);
        // The 268 pt line's band crosses the hole's top: all of it.
        assert_eq!(c.spans(254.0, 268.0), vec![(206.0, 406.0)]);
        // Closed holes (a picture's contour without inside edges).
        assert_eq!(ring(0.0, false).spans(268.0, 282.0), vec![(206.0, 406.0)]);
    }

    #[test]
    fn an_inverted_contour_holds_its_lines_inside_and_passes_its_edges() {
        let c = ring(0.0, true);
        assert!(matches!(c.inside(184.0, 198.0), Inside::Clear));
        assert!(matches!(c.inside(198.0, 212.0), Inside::Crossing));
        let Inside::Within(spans) = c.inside(212.0, 226.0) else {
            panic!("within");
        };
        assert_eq!(spans, vec![(206.0, 406.0)]);
        let Inside::Within(spans) = c.inside(254.0, 268.0) else {
            panic!("within");
        };
        assert_eq!(spans, vec![(206.0, 266.0), (346.0, 406.0)]);
        assert!(matches!(c.inside(394.0, 408.0), Inside::Crossing));
        // With a 6 pt reach (InDesign 2025): the 254 pt line keeps clear of
        // the hole's top edge, the 268 pt line of its grown sides.
        let c = ring(6.0, true);
        let Inside::Within(spans) = c.inside(240.0, 254.0) else {
            panic!("within");
        };
        assert_eq!(spans, vec![(212.0, 266.0), (346.0, 400.0)]);
        let Inside::Within(spans) = c.inside(254.0, 268.0) else {
            panic!("within");
        };
        assert_eq!(spans, vec![(212.0, 260.0), (352.0, 400.0)]);
        assert!(matches!(c.inside(380.0, 394.0), Inside::Crossing));
    }

    #[test]
    fn rows_passed_move_every_later_line_down() {
        let line = |y: i32| paged_text::layout::LaidOutLine {
            byte_range: 0..0,
            baseline_y: y,
            baseline_exact: y as f64,
            width: 0,
            ratio: 0.0,
            hyphenated: false,
            glyphs: Vec::new(),
        };
        let mut lines = vec![line(0), line(14), line(28)];
        skip_rows(&mut lines, &[1, 1, 2], 14.0);
        let ys: Vec<i32> = lines.iter().map(|l| l.baseline_y).collect();
        assert_eq!(ys, vec![0, 42, 70]);
    }
}
