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

//! kurbo-backed geometry kernel (B-05, decision 5 of 2026-06-06).
//!
//! kurbo is Vello's own geometry vocabulary, so this is a promotion
//! into `paged-mutate`, not a new tree entry. It supplies what
//! `flo_curves` (booleans + Schneider fitting) does not:
//!
//!   - [`outline_stroke`] — stroke expansion (stroked path → filled
//!     outline), the §13.3 Tier-A op and the bake path for
//!     variable-width strokes later.
//!   - [`simplify_path`] — anchor reduction at a max-deviation
//!     tolerance (kurbo's `simplify_bezpath`).
//!   - [`offset_closed_path`] — parametric inset/outset for CLOSED
//!     contours, with the join the caller asked for on the corners the
//!     offset opens (bevel from exact per-segment parallels, miter and
//!     round from the stroker's two sides at `2·|delta|`), every
//!     candidate resolved through the flo_curves boolean kernel.
//!     Compound and open paths are offset by
//!     [`crate::stroke_kernel::offset_path`] on top of it (engine ADR
//!     1019): per contour by nesting, and an open contour as a two-sided
//!     band or a one-sided parallel path.
//!   - [`nearest_point_on_path`] — closest point on the path's
//!     cubics (B-06): collapses the third TS copy of `closestTOnCubic`
//!     once exposed as a worker query.
//!
//! All functions speak the document's anchor-table dialect
//! (`PathAnchor` + `subpath_starts` + `subpath_open`) and return the
//! same, so apply arms stay thin. Math runs in f64 (kurbo) and
//! converts back to the model's f32 at the boundary.

use kurbo::{
    simplify::{simplify_bezpath, SimplifyOptions},
    BezPath, CubicBez, ParamCurve, ParamCurveNearest, PathEl, PathSeg, Point,
    Stroke as KurboStroke, StrokeOpts,
};
use paged_model::PathAnchor;

/// Stroke joins the wire/ops layer can request. Mirrors IDML's
/// stroke-join vocabulary (miter/round/bevel).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StrokeJoin {
    Miter,
    Round,
    Bevel,
}

/// Stroke caps for open contours.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StrokeCap {
    Butt,
    Round,
    Square,
}

/// Result of [`nearest_point_on_path`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NearestPoint {
    /// Flat index of the segment's START anchor.
    pub seg_start: usize,
    /// Flat index of the segment's END anchor (wraps to the subpath
    /// start on a closing segment).
    pub seg_end: usize,
    /// Curve parameter on that segment, 0..=1.
    pub t: f32,
    /// The on-curve point.
    pub point: (f32, f32),
    /// Euclidean distance from the query point.
    pub distance: f32,
}

const EPS: f64 = 1e-6;
/// Flattening/expansion tolerance, pt. Stroke expansion and simplify
/// both take a max-deviation accuracy; 0.05 pt is far below visual
/// threshold at print sizes while keeping output anchor counts sane.
const TOLERANCE: f64 = 0.05;

fn pt(p: (f32, f32)) -> Point {
    Point::new(f64::from(p.0), f64::from(p.1))
}

fn xy(p: Point) -> (f32, f32) {
    (p.x as f32, p.y as f32)
}

/// Iterate `(start, end)` flat-index pairs per subpath, including
/// the wraparound closing pair for closed subpaths. Mirrors the
/// segment enumeration the path-edit overlay and the draw planner
/// use.
fn segment_pairs(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
) -> Vec<(usize, usize)> {
    let n = anchors.len();
    let starts: Vec<usize> = if subpath_starts.is_empty() {
        vec![0]
    } else {
        subpath_starts.to_vec()
    };
    let mut out = Vec::new();
    for (si, &sub_start) in starts.iter().enumerate() {
        let sub_end = starts.get(si + 1).copied().unwrap_or(n);
        for i in sub_start..sub_end.saturating_sub(1) {
            out.push((i, i + 1));
        }
        let open = subpath_open.get(si).copied().unwrap_or(false);
        if !open && sub_end - sub_start >= 2 {
            out.push((sub_end - 1, sub_start));
        }
    }
    out
}

fn cubic_for(a: &PathAnchor, b: &PathAnchor) -> CubicBez {
    CubicBez::new(pt(a.anchor), pt(a.right), pt(b.left), pt(b.anchor))
}

/// Anchor table → kurbo `BezPath`. Collapsed handles emit `LineTo`
/// so downstream algorithms see true lines, not degenerate cubics.
pub fn anchors_to_bezpath(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
) -> BezPath {
    let n = anchors.len();
    let starts: Vec<usize> = if subpath_starts.is_empty() {
        vec![0]
    } else {
        subpath_starts.to_vec()
    };
    let mut path = BezPath::new();
    for (si, &sub_start) in starts.iter().enumerate() {
        let sub_end = starts.get(si + 1).copied().unwrap_or(n);
        if sub_end <= sub_start {
            continue;
        }
        let open = subpath_open.get(si).copied().unwrap_or(false);
        path.move_to(pt(anchors[sub_start].anchor));
        let emit = |path: &mut BezPath, a: &PathAnchor, b: &PathAnchor| {
            let straight = (pt(a.right) - pt(a.anchor)).hypot() < EPS
                && (pt(b.left) - pt(b.anchor)).hypot() < EPS;
            if straight {
                path.line_to(pt(b.anchor));
            } else {
                path.curve_to(pt(a.right), pt(b.left), pt(b.anchor));
            }
        };
        for i in sub_start..sub_end - 1 {
            emit(&mut path, &anchors[i], &anchors[i + 1]);
        }
        if !open && sub_end - sub_start >= 2 {
            emit(&mut path, &anchors[sub_end - 1], &anchors[sub_start]);
            path.close_path();
        }
    }
    path
}

/// kurbo `BezPath` → anchor table. Quads elevate to cubics; a closing
/// segment whose endpoint coincides with the subpath start folds its
/// incoming handle into the start anchor's `left` (the IDML seam
/// convention the parser uses for closed contours).
pub fn bezpath_to_anchors(path: &BezPath) -> (Vec<PathAnchor>, Vec<usize>, Vec<bool>) {
    let mut anchors: Vec<PathAnchor> = Vec::new();
    let mut starts: Vec<usize> = Vec::new();
    let mut open_flags: Vec<bool> = Vec::new();
    let mut sub_start: Option<usize> = None;

    let corner = |p: Point| PathAnchor {
        anchor: xy(p),
        left: xy(p),
        right: xy(p),
    };

    let mut finish_subpath =
        |closed: bool, sub_start: &mut Option<usize>, anchors: &mut Vec<PathAnchor>| {
            if let Some(s) = sub_start.take() {
                if closed && anchors.len() > s + 1 {
                    // Fold the duplicated seam point: stroke/simplify
                    // output traces back to the start before ClosePath.
                    let first = anchors[s].anchor;
                    let last = anchors.last().expect("non-empty subpath");
                    let coincide = (pt(last.anchor) - pt(first)).hypot() < 1e-3;
                    if coincide {
                        let left = last.left;
                        anchors[s].left = left;
                        anchors.pop();
                    }
                }
                open_flags.push(!closed);
            }
        };

    for el in path.elements() {
        match *el {
            PathEl::MoveTo(p) => {
                finish_subpath(false, &mut sub_start, &mut anchors);
                starts.push(anchors.len());
                sub_start = Some(anchors.len());
                anchors.push(corner(p));
            }
            PathEl::LineTo(p) => {
                anchors.push(corner(p));
            }
            PathEl::QuadTo(c, p) => {
                // Elevate to cubic: controls at 2/3 along each quad
                // hull edge (exact representation of the quadratic).
                let prev = anchors.last_mut().expect("QuadTo after MoveTo");
                let p0 = pt(prev.anchor);
                let c1 = p0 + (c - p0) * (2.0 / 3.0);
                let c2 = p + (c - p) * (2.0 / 3.0);
                prev.right = xy(c1);
                let mut a = corner(p);
                a.left = xy(c2);
                anchors.push(a);
            }
            PathEl::CurveTo(c1, c2, p) => {
                let prev = anchors.last_mut().expect("CurveTo after MoveTo");
                prev.right = xy(c1);
                let mut a = corner(p);
                a.left = xy(c2);
                anchors.push(a);
            }
            PathEl::ClosePath => {
                finish_subpath(true, &mut sub_start, &mut anchors);
            }
        }
    }
    finish_subpath(false, &mut sub_start, &mut anchors);
    (anchors, starts, open_flags)
}

fn kurbo_join(j: StrokeJoin) -> kurbo::Join {
    match j {
        StrokeJoin::Miter => kurbo::Join::Miter,
        StrokeJoin::Round => kurbo::Join::Round,
        StrokeJoin::Bevel => kurbo::Join::Bevel,
    }
}

fn kurbo_cap(c: StrokeCap) -> kurbo::Cap {
    match c {
        StrokeCap::Butt => kurbo::Cap::Butt,
        StrokeCap::Round => kurbo::Cap::Round,
        StrokeCap::Square => kurbo::Cap::Square,
    }
}

/// Outline Stroke (§13.3): expand a stroked path into the filled
/// outline shape. Output contours are CLOSED by construction.
pub fn outline_stroke(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    width: f32,
    cap: StrokeCap,
    join: StrokeJoin,
    miter_limit: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    if anchors.is_empty() || width <= 0.0 {
        return None;
    }
    let path = anchors_to_bezpath(anchors, subpath_starts, subpath_open);
    let mut style = KurboStroke::new(f64::from(width));
    style.join = kurbo_join(join);
    style.miter_limit = f64::from(miter_limit.max(1.0));
    style.start_cap = kurbo_cap(cap);
    style.end_cap = kurbo_cap(cap);
    let outline = kurbo::stroke(path, &style, &StrokeOpts::default(), TOLERANCE);
    // RAW expansion output. kurbo draws conservative inner joins
    // that loop through source vertices — correct under the nonzero
    // fill rule, IDML's and the default, so we keep the anchors as
    // emitted rather than running a winding-sensitive resolve. (An item
    // whose `fill_rule` is `EvenOdd` would need a cleanup pass; engine
    // ADR 1006.)
    let (mut a, s, _o) = bezpath_to_anchors(&outline);
    if a.len() < 2 {
        return None;
    }
    let closed = vec![false; s.len().max(1)];
    // C-81 — Illustrator's Outline Stroke comes back clockwise on the
    // page; holes (the inside of a stroked closed path) the other way.
    crate::orientation::orient_contours(&mut a, &s, &closed, crate::orientation::Turn::Clockwise);
    Some((a, s, closed))
}

/// Variable-width stroke outline (B-08, §13.12): `widths[i]` is the FULL
/// stroke width sampled at width-stop `i` (the editor's Pen maps its
/// per-anchor pressure profile through `vector-tools`
/// `strokeWidthFromPressure`), spread over each subpath's normalised arc
/// length.
///
/// Since engine ADR 1019 this honours `cap` at open ends and `join` /
/// `miter_limit` at every corner, and outlines every subpath (a closed
/// one as a ring); the construction is
/// [`crate::stroke_kernel::variable_width_outline`]. `None` on degenerate
/// input (< 2 anchors, no width stops, zero-length path).
pub fn variable_width_outline_stroke(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    widths: &[f32],
    cap: StrokeCap,
    join: StrokeJoin,
    miter_limit: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    crate::stroke_kernel::variable_width_outline(
        anchors,
        subpath_starts,
        subpath_open,
        widths,
        cap,
        join,
        miter_limit,
    )
}

/// Perpendicular distance from `p` to the segment `a`→`b` (the
/// infinite-line distance; a degenerate segment falls back to the
/// point distance). Used by the RDP decimation pass.
fn perp_distance(p: (f32, f32), a: (f32, f32), b: (f32, f32)) -> f64 {
    let (px, py) = (f64::from(p.0), f64::from(p.1));
    let (ax, ay) = (f64::from(a.0), f64::from(a.1));
    let (bx, by) = (f64::from(b.0), f64::from(b.1));
    let dx = bx - ax;
    let dy = by - ay;
    let len = dx.hypot(dy);
    if len < EPS {
        return (px - ax).hypot(py - ay);
    }
    ((dx * (ay - py) - (ax - px) * dy) / len).abs()
}

/// Ramer–Douglas–Peucker over a slice of anchor INDICES (positions
/// read from `anchors[idx].anchor`). Keeps the endpoints and every
/// interior index whose perpendicular deviation exceeds `tol`. Returns
/// the kept indices in order.
fn rdp_indices(anchors: &[PathAnchor], idx: &[usize], tol: f64) -> Vec<usize> {
    if idx.len() < 3 {
        return idx.to_vec();
    }
    let first = idx[0];
    let last = idx[idx.len() - 1];
    let mut max_d = 0.0_f64;
    let mut max_i = 0usize;
    for (k, &i) in idx.iter().enumerate().take(idx.len() - 1).skip(1) {
        let d = perp_distance(
            anchors[i].anchor,
            anchors[first].anchor,
            anchors[last].anchor,
        );
        if d > max_d {
            max_d = d;
            max_i = k;
        }
    }
    if max_d <= tol {
        // Every interior point collapses onto the chord — drop them all.
        return vec![first, last];
    }
    let mut left = rdp_indices(anchors, &idx[..=max_i], tol);
    let right = rdp_indices(anchors, &idx[max_i..], tol);
    left.pop(); // the split index is shared between halves
    left.extend(right);
    left
}

/// Decimate near-collinear interior anchors per subpath (RDP over the
/// anchor positions), preserving each survivor's handles. This is the
/// point-reduction lane the curve-fit below CANNOT do on a corner
/// polyline (kurbo's `simplify_bezpath` re-fits curves but keeps every
/// corner — the v0.43 "simplify is a no-op on corner runs" finding,
/// RFI B-20). Closed subpaths keep their first anchor as the fixed
/// chord endpoint and RDP the loop back to it.
fn rdp_decimate(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    tol: f64,
) -> (Vec<PathAnchor>, Vec<usize>, Vec<bool>) {
    let n = anchors.len();
    let starts: Vec<usize> = if subpath_starts.is_empty() {
        vec![0]
    } else {
        subpath_starts.to_vec()
    };
    let mut out_anchors: Vec<PathAnchor> = Vec::new();
    let mut out_starts: Vec<usize> = Vec::new();
    let mut out_open: Vec<bool> = Vec::new();
    for (si, &sub_start) in starts.iter().enumerate() {
        let sub_end = starts.get(si + 1).copied().unwrap_or(n);
        let open = subpath_open.get(si).copied().unwrap_or(false);
        out_starts.push(out_anchors.len());
        out_open.push(open);
        let span: Vec<usize> = (sub_start..sub_end).collect();
        let kept: Vec<usize> = if open {
            rdp_indices(anchors, &span, tol)
        } else if span.len() >= 3 {
            // Closed: anchor the chord at the first point + a duplicate
            // tail so RDP treats the loop as an open run start→…→start,
            // then drop the synthetic tail.
            let mut loop_idx = span.clone();
            loop_idx.push(span[0]);
            let mut r = rdp_indices(anchors, &loop_idx, tol);
            r.pop(); // remove the synthetic duplicate of the first point
            r
        } else {
            span
        };
        for i in kept {
            out_anchors.push(anchors[i]);
        }
    }
    (out_anchors, out_starts, out_open)
}

/// Simplify (§13.1): re-express the path within `tolerance` pt of the
/// original with (typically far) fewer anchors.
pub fn simplify_path(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    tolerance: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    if anchors.len() < 3 || tolerance <= 0.0 {
        return None;
    }
    // RDP point-decimation FIRST (drops near-collinear interior anchors —
    // the corner-polyline case kurbo's curve-fit leaves untouched, B-20),
    // then the curve-fit smooths the survivors.
    let (da, ds, doo) = rdp_decimate(anchors, subpath_starts, subpath_open, f64::from(tolerance));
    let path = anchors_to_bezpath(&da, &ds, &doo);
    let simplified = simplify_bezpath(path, f64::from(tolerance), &SimplifyOptions::default());
    let (a, s, o) = bezpath_to_anchors(&simplified);
    if a.len() < 2 {
        return None;
    }
    Some((a, s, o))
}

/// Simplify with a CORNER ANGLE (degrees, 0–180: Illustrator's "Corner
/// Point Angle Threshold", draw's Simplify `cornerAngle`): an anchor whose
/// interior angle (`interior_angle_at`) is at most `corner_angle` stays
/// a sharp corner where it is, and every run between two kept corners (an
/// open contour's ends count as kept) is re-fitted SMOOTH within
/// `tolerance` pt by kurbo's `simplify_bezpath`, the corners it holds
/// included (no corner threshold inside a run). A run of one segment is
/// kept as it is, and a contour the fit would give more anchors than it
/// has is kept as it is: a simplify never adds anchors. A closed contour
/// with no kept corner is one run round it, cut at its straightest anchor
/// so the seam bends least.
///
/// `corner_angle <= 0` (or not a number) is [`simplify_path`] unchanged:
/// RDP decimation, then kurbo's fit, which keeps every corner it meets.
pub fn simplify_path_with_corners(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    tolerance: f32,
    corner_angle: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    // Not above 0, NaN included: the plain simplify.
    if corner_angle.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
        return simplify_path(anchors, subpath_starts, subpath_open, tolerance);
    }
    if anchors.len() < 3 || tolerance <= 0.0 {
        return None;
    }
    let threshold = f64::from(corner_angle.min(180.0));
    let tol = f64::from(tolerance);
    let n = anchors.len();
    let starts: Vec<usize> = if subpath_starts.is_empty() {
        vec![0]
    } else {
        subpath_starts.to_vec()
    };
    let mut out_anchors: Vec<PathAnchor> = Vec::new();
    let mut out_starts: Vec<usize> = Vec::new();
    let mut out_open: Vec<bool> = Vec::new();
    for (si, &from) in starts.iter().enumerate() {
        let to = starts.get(si + 1).copied().unwrap_or(n);
        if to <= from {
            continue;
        }
        let open = subpath_open.get(si).copied().unwrap_or(false);
        out_starts.push(out_anchors.len());
        out_open.push(open);
        out_anchors.extend(simplify_contour_with_corners(
            &anchors[from..to],
            !open,
            tol,
            threshold,
        ));
    }
    if out_anchors.len() < 2 {
        return None;
    }
    Some((out_anchors, out_starts, out_open))
}

/// The interior angle at anchor `i` of one contour, in degrees: 180 is a
/// straight continuation, 90 a square corner, 0 the path doubling back.
/// Each direction is its segment's own tangent at the anchor (towards the
/// first control point that is not on the anchor); an open contour's ends
/// and an anchor with no direction on a side answer 180.
fn interior_angle_at(contour: &[PathAnchor], closed: bool, i: usize) -> f64 {
    let n = contour.len();
    let here = pt(contour[i].anchor);
    let unit = |v: kurbo::Vec2| {
        let l = v.hypot();
        (l >= EPS).then(|| v / l)
    };
    let incoming = if n < 2 || (!closed && i == 0) {
        None
    } else {
        let prev = &contour[(i + n - 1) % n];
        [pt(contour[i].left), pt(prev.right), pt(prev.anchor)]
            .into_iter()
            .find(|q| (here - *q).hypot() >= EPS)
            .and_then(|q| unit(here - q))
    };
    let outgoing = if n < 2 || (!closed && i + 1 >= n) {
        None
    } else {
        let next = &contour[(i + 1) % n];
        [pt(contour[i].right), pt(next.left), pt(next.anchor)]
            .into_iter()
            .find(|q| (*q - here).hypot() >= EPS)
            .and_then(|q| unit(q - here))
    };
    match (incoming, outgoing) {
        (Some(a), Some(b)) => 180.0 - a.dot(b).clamp(-1.0, 1.0).acos().to_degrees(),
        _ => 180.0,
    }
}

/// One contour of [`simplify_path_with_corners`].
fn simplify_contour_with_corners(
    contour: &[PathAnchor],
    closed: bool,
    tol: f64,
    threshold: f64,
) -> Vec<PathAnchor> {
    let m = contour.len();
    let segs = if closed { m } else { m.saturating_sub(1) };
    if segs < 2 {
        return contour.to_vec();
    }
    let mut breaks: Vec<usize> = (0..m)
        .filter(|&i| {
            (!closed && (i == 0 || i == m - 1))
                || interior_angle_at(contour, closed, i) <= threshold
        })
        .collect();
    if breaks.is_empty() {
        // Closed, no kept corner: one run round the contour from its
        // straightest anchor back to it.
        let seam = (0..m)
            .max_by(|&a, &b| {
                interior_angle_at(contour, true, a).total_cmp(&interior_angle_at(contour, true, b))
            })
            .unwrap_or(0);
        breaks.push(seam);
    }
    let runs = if closed {
        breaks.len()
    } else {
        breaks.len() - 1
    };
    let mut path = BezPath::new();
    path.move_to(pt(contour[breaks[0]].anchor));
    for r in 0..runs {
        let from = breaks[r];
        let to = breaks.get(r + 1).copied().unwrap_or(breaks[0] + m);
        let run: Vec<PathAnchor> = (from..=to).map(|k| contour[k % m]).collect();
        append_smooth_run(&mut path, &run, tol);
    }
    if closed {
        path.close_path();
    }
    let (out, ..) = bezpath_to_anchors(&path);
    if out.len() < 2 || out.len() > m {
        contour.to_vec()
    } else {
        out
    }
}

/// Append `run` (an open run of anchors, its first one the path's current
/// point) re-fitted smooth within `tol`; a run of one segment, or one the
/// fit answers nothing for, as it is. The run's last anchor is hit
/// exactly, so the next run starts on it.
fn append_smooth_run(path: &mut BezPath, run: &[PathAnchor], tol: f64) {
    // RDP decimation first, as the plain simplify does: fitted as it is, a
    // polyline zig-zag comes back with more segments than it had, and the
    // run would be kept unchanged although nothing in it is a corner. RDP
    // keeps the run's two ends, so the next run still starts on its last.
    let (run, ..) = rdp_decimate(run, &[0], &[true], tol);
    let verbatim = |path: &mut BezPath| {
        for w in run.windows(2) {
            emit_segment(path, &w[0], &w[1]);
        }
    };
    if run.len() < 3 {
        verbatim(path);
        return;
    }
    let source = anchors_to_bezpath(&run, &[0], &[true]);
    let smooth = SimplifyOptions::default().angle_thresh(f64::INFINITY);
    let fitted: Vec<PathSeg> = simplify_bezpath(source.clone(), tol, &smooth)
        .segments()
        .collect();
    if fitted.iter().any(|seg| strays(seg, &source, tol)) {
        let middle = run.len() / 2;
        append_smooth_run(path, &run[..=middle], tol);
        append_smooth_run(path, &run[middle..], tol);
        return;
    }
    let Some(last) = fitted.len().checked_sub(1) else {
        verbatim(path);
        return;
    };
    let end = pt(run[run.len() - 1].anchor);
    for (k, seg) in fitted.into_iter().enumerate() {
        let at = |p: Point| if k == last { end } else { p };
        match seg {
            PathSeg::Line(l) => path.line_to(at(l.p1)),
            PathSeg::Quad(q) => path.quad_to(q.p1, at(q.p2)),
            PathSeg::Cubic(c) => path.curve_to(c.p1, c.p2, at(c.p3)),
        }
    }
}

/// Whether a fitted cubic leaves `source`. kurbo's fit compares areas and
/// looks from the source towards the cubic only, so on a nearly straight run
/// a cubic with a handle longer than its chord may pass its end and come back.
fn strays(seg: &PathSeg, source: &BezPath, tol: f64) -> bool {
    let PathSeg::Cubic(c) = seg else {
        return false;
    };
    let handle = (c.p1 - c.p0).hypot().max((c.p2 - c.p3).hypot());
    let far = (2.0 * tol).powi(2);
    handle > (c.p3 - c.p0).hypot()
        && (1..16).any(|i| {
            let at = c.eval(f64::from(i) / 16.0);
            !source
                .segments()
                .any(|s| s.nearest(at, tol / 4.0).distance_sq <= far)
        })
}

/// One original segment `a → b`, as [`anchors_to_bezpath`] writes it.
fn emit_segment(path: &mut BezPath, a: &PathAnchor, b: &PathAnchor) {
    let straight =
        (pt(a.right) - pt(a.anchor)).hypot() < EPS && (pt(b.left) - pt(b.anchor)).hypot() < EPS;
    if straight {
        path.line_to(pt(b.anchor));
    } else {
        path.curve_to(pt(a.right), pt(b.left), pt(b.anchor));
    }
}

/// Offset Path (§13.3) for a SINGLE closed contour. `delta > 0`
/// outsets, `delta < 0` insets.
///
/// An offset has two kinds of corner. Where the two offset edges CROSS
/// (the reflex corners of an outset, the convex ones of an inset) they
/// are trimmed at the crossing, and there is nothing to choose. Where
/// they part and leave a GAP (the convex corners of an outset, the
/// reflex ones of an inset) the gap is filled by the JOIN:
///
///   * `Bevel` — a straight connector across the gap;
///   * `Miter` — both edges extended to their intersection, unless the
///     miter ratio `1 / sin(θ/2)` exceeds `miter_limit`, in which case
///     that corner bevels;
///   * `Round` — an arc of radius `|delta|` about the source vertex.
///
/// Construction: two candidate contours, one on each side of the path,
/// each resolved with one nonzero-winding pass
/// (`path_remove_interior_points`) that trims the crossings. Because
/// the parser's contour winding is not normalized, the side is chosen
/// by enclosed area: the inset is the candidate smaller than the
/// original, the outset the larger one. An inset past the medial axis
/// resolves to nothing → None.
///
/// Where the candidates come from depends on the join. `Bevel` builds
/// them from EXACT per-segment parallel curves (flo's least-mean-squares
/// `offset`) joined by straight connectors — the connector IS the bevel.
/// `Miter` and `Round` take them from kurbo's stroker, the two sides of
/// the path stroked at `2·|delta|`: that is where this crate's joins
/// already come from ([`outline_stroke`], through [`kurbo_join`]), so
/// the miter limit and the round arc mean here exactly what they mean
/// on a stroke, and there is one implementation of a join, not two.
///
/// Multi-subpath (holes) and open inputs: [`crate::stroke_kernel::offset_path`].
pub fn offset_closed_path(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    delta: f32,
    join: StrokeJoin,
    miter_limit: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    use flo_curves::bezier::path::{path_remove_interior_points, SimpleBezierPath};
    use flo_curves::bezier::{offset, BezierCurveFactory, Curve};
    use flo_curves::geo::Coord2;
    use kurbo::Shape;

    if anchors.len() < 3 || delta == 0.0 {
        return None;
    }
    let single_closed = subpath_starts.len() <= 1 && !subpath_open.iter().any(|open| *open);
    if !single_closed {
        return None; // single closed contour only, v1 by design
    }

    let c2 = |p: (f32, f32)| Coord2(f64::from(p.0), f64::from(p.1));
    let original_area = anchors_to_bezpath(anchors, subpath_starts, subpath_open)
        .area()
        .abs();

    // Resolve one raw candidate contour: trim its crossings and return
    // the largest resolved contour with its area.
    let resolve = |raw: SimpleBezierPath| -> Option<(Vec<PathAnchor>, f64)> {
        // C-21: `path_remove_interior_points` ends in `exterior_paths`
        // like every other flo_curves boolean, so its input has to be on
        // the boolean grid or the point sort can abort the process. These
        // coordinates come out of curve OFFSETTING, so they are arbitrary
        // reals and can cluster arbitrarily tightly in x — exactly the
        // shape of input that trips it. The 1/64 pt snap sits well inside
        // this module's own 0.05 pt TOLERANCE.
        let mut raw: Vec<SimpleBezierPath> = vec![raw];
        crate::bezier_conv::snap_paths_to_grid(&mut raw, crate::bezier_conv::BOOLEAN_GRID);
        let resolved: Vec<SimpleBezierPath> =
            path_remove_interior_points(&raw, crate::bezier_conv::BOOLEAN_GRID);
        if resolved.is_empty() {
            return None;
        }
        let (ra, rs) = crate::bezier_conv::flo_to_idml_path(&resolved);
        // Largest resolved contour is the candidate boundary.
        let n = ra.len();
        let mut best: Option<(f64, usize, usize)> = None;
        for (si, &cs) in rs.iter().enumerate() {
            let ce = rs.get(si + 1).copied().unwrap_or(n);
            if ce - cs < 3 {
                continue;
            }
            let area = anchors_to_bezpath(&ra[cs..ce], &[0], &[false]).area().abs();
            if best.map(|(ba, ..)| area > ba).unwrap_or(true) {
                best = Some((area, cs, ce));
            }
        }
        let (area, cs, ce) = best?;
        Some((ra[cs..ce].to_vec(), area))
    };

    // BEVEL — one signed candidate: offset every segment, connect the
    // runs with straight connectors (the bevel), resolve.
    let candidate = |d: f64| -> Option<(Vec<PathAnchor>, f64)> {
        let mut segs: Vec<(Coord2, Coord2, Coord2)> = Vec::new();
        let mut start: Option<Coord2> = None;
        let mut prev_end: Option<Coord2> = None;
        for (s, e) in segment_pairs(anchors, subpath_starts, subpath_open) {
            let a = &anchors[s];
            let b = &anchors[e];
            let curve = Curve::from_points(c2(a.anchor), (c2(a.right), c2(b.left)), c2(b.anchor));
            let pieces = offset(&curve, d, d);
            if pieces.is_empty() {
                return None;
            }
            for (pi, piece) in pieces.iter().enumerate() {
                let (ps, (cp1, cp2), pe) =
                    (piece.start_point, piece.control_points, piece.end_point);
                if pi == 0 {
                    match (start, prev_end) {
                        (None, _) => start = Some(ps),
                        (Some(_), Some(prev)) => {
                            // Straight connector across the corner gap.
                            let l1 = Coord2(
                                prev.0 + (ps.0 - prev.0) / 3.0,
                                prev.1 + (ps.1 - prev.1) / 3.0,
                            );
                            let l2 = Coord2(
                                prev.0 + (ps.0 - prev.0) * 2.0 / 3.0,
                                prev.1 + (ps.1 - prev.1) * 2.0 / 3.0,
                            );
                            segs.push((l1, l2, ps));
                        }
                        _ => {}
                    }
                }
                segs.push((cp1, cp2, pe));
                prev_end = Some(pe);
            }
        }
        let start = start?;
        let prev = prev_end?;
        // Closing connector back to the start.
        let l1 = Coord2(
            prev.0 + (start.0 - prev.0) / 3.0,
            prev.1 + (start.1 - prev.1) / 3.0,
        );
        let l2 = Coord2(
            prev.0 + (start.0 - prev.0) * 2.0 / 3.0,
            prev.1 + (start.1 - prev.1) * 2.0 / 3.0,
        );
        segs.push((l1, l2, start));
        resolve((start, segs))
    };

    // MITER / ROUND — the two sides of the path stroked at 2·|delta|.
    // kurbo emits one closed contour per side of a closed path; each is
    // a candidate exactly as the two signed bevel offsets are, with the
    // join already drawn on the corners that side opens and a
    // conservative loop on the ones it closes, which `resolve` trims.
    let stroked_candidates = |d: f64| -> Vec<(Vec<PathAnchor>, f64)> {
        let path = anchors_to_bezpath(anchors, subpath_starts, subpath_open);
        let mut style = KurboStroke::new(2.0 * d);
        style.join = kurbo_join(join);
        style.miter_limit = f64::from(miter_limit.max(1.0));
        let outline = kurbo::stroke(path, &style, &StrokeOpts::default(), TOLERANCE);
        let (oa, os, _) = bezpath_to_anchors(&outline);
        let n = oa.len();
        os.iter()
            .enumerate()
            .filter_map(|(si, &cs)| {
                let ce = os.get(si + 1).copied().unwrap_or(n);
                let raw = crate::bezier_conv::idml_subpath_to_flo(&oa[cs..ce])?;
                resolve(raw)
            })
            .collect()
    };

    let d = f64::from(delta.abs());
    let mut options: Vec<(Vec<PathAnchor>, f64)> = match join {
        StrokeJoin::Bevel => [candidate(d), candidate(-d)]
            .into_iter()
            .flatten()
            .collect(),
        StrokeJoin::Miter | StrokeJoin::Round => stroked_candidates(d),
    };
    let picked = if delta > 0.0 {
        options.retain(|(_, area)| *area > original_area + 1e-3);
        options.sort_by(|x, y| x.1.total_cmp(&y.1));
        options.pop()
    } else {
        options.retain(|(_, area)| *area > 1e-3 && *area < original_area - 1e-3);
        options.sort_by(|x, y| x.1.total_cmp(&y.1));
        options.into_iter().next()
    }?;
    if picked.0.len() < 3 {
        return None;
    }
    if delta < 0.0 {
        // Reject inverted artifacts an over-deep inset can resolve
        // into: every point of a TRUE depth-d inset keeps distance
        // ~d from the original boundary (0.9·d tolerance absorbs the
        // LMS fitting error).
        let min_clearance = picked
            .0
            .iter()
            .filter_map(|a| nearest_point_on_path(anchors, subpath_starts, subpath_open, a.anchor))
            .map(|hit| hit.distance)
            .fold(f32::MAX, f32::min);
        if min_clearance < delta.abs() * 0.9 {
            return None;
        }
    }
    // C-81 — Illustrator's Offset Path comes back clockwise on the page
    // whichever way the input ran and whichever sign the offset had.
    let mut out = picked.0;
    crate::orientation::orient_contours(
        &mut out,
        &[0],
        &[false],
        crate::orientation::Turn::Clockwise,
    );
    Some((out, vec![0], vec![false]))
}

/// One outline of [`path_crossings`]: its anchors, subpath starts and
/// open flags, in one coordinate space.
pub type OutlineRef<'a> = (&'a [PathAnchor], &'a [usize], &'a [bool]);

/// Where two outlines cross within `radius` of `near` (editor ADR 287:
/// the point snapper's intersection targets). Each segment of `a` is
/// intersected exactly (kurbo's `intersect_line`) with the flattened
/// segments of `b` that come near the point; segments far from it are
/// skipped, so a query costs what lies around the pointer.
pub fn path_crossings(
    a: OutlineRef<'_>,
    b: OutlineRef<'_>,
    near: (f32, f32),
    radius: f32,
) -> Vec<(f32, f32)> {
    let q = pt(near);
    let r = f64::from(radius.max(0.0));
    let close = |bb: kurbo::Rect| {
        q.x >= bb.x0 - r && q.x <= bb.x1 + r && q.y >= bb.y0 - r && q.y <= bb.y1 + r
    };
    let seg_of = |anchors: &[PathAnchor], s: usize, e: usize| {
        let (pa, pb) = (&anchors[s], &anchors[e]);
        if pa.right == pa.anchor && pb.left == pb.anchor {
            PathSeg::Line(kurbo::Line::new(pt(pa.anchor), pt(pb.anchor)))
        } else {
            PathSeg::Cubic(cubic_for(pa, pb))
        }
    };
    use kurbo::Shape as _;
    let mut lines: Vec<kurbo::Line> = Vec::new();
    for (s, e) in segment_pairs(b.0, b.1, b.2) {
        let seg = seg_of(b.0, s, e);
        if !close(seg.bounding_box()) {
            continue;
        }
        match seg {
            PathSeg::Line(l) => lines.push(l),
            other => {
                let mut path = BezPath::new();
                path.move_to(other.start());
                path.push(other.as_path_el());
                let mut last = other.start();
                kurbo::flatten(&path, 0.02, |el| match el {
                    PathEl::MoveTo(p) => last = p,
                    PathEl::LineTo(p) => {
                        lines.push(kurbo::Line::new(last, p));
                        last = p;
                    }
                    _ => {}
                });
            }
        }
    }
    let mut out = Vec::new();
    for (s, e) in segment_pairs(a.0, a.1, a.2) {
        let seg = seg_of(a.0, s, e);
        if !close(seg.bounding_box()) {
            continue;
        }
        for line in &lines {
            for hit in seg.intersect_line(*line) {
                let p = line.eval(hit.line_t);
                if (p - q).hypot() <= r {
                    out.push(xy(p));
                }
            }
        }
    }
    out
}

/// Nearest on-curve point (B-06): the engine-side answer to the
/// `closestTOnCubic` math currently triplicated in TS.
pub fn nearest_point_on_path(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    query: (f32, f32),
) -> Option<NearestPoint> {
    let q = pt(query);
    let mut best: Option<NearestPoint> = None;
    for (s, e) in segment_pairs(anchors, subpath_starts, subpath_open) {
        let seg = cubic_for(&anchors[s], &anchors[e]);
        let nearest = PathSeg::Cubic(seg).nearest(q, 1e-4);
        let p = seg.eval(nearest.t);
        let d = (p - q).hypot();
        if best.map(|b| d < f64::from(b.distance)).unwrap_or(true) {
            best = Some(NearestPoint {
                seg_start: s,
                seg_end: e,
                t: nearest.t as f32,
                point: xy(p),
                distance: d as f32,
            });
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn corner(x: f32, y: f32) -> PathAnchor {
        PathAnchor {
            anchor: (x, y),
            left: (x, y),
            right: (x, y),
        }
    }

    /// Closed unit-square fixture, one subpath.
    fn square() -> (Vec<PathAnchor>, Vec<usize>, Vec<bool>) {
        (
            vec![
                corner(0.0, 0.0),
                corner(100.0, 0.0),
                corner(100.0, 100.0),
                corner(0.0, 100.0),
            ],
            vec![0],
            vec![false],
        )
    }

    fn bbox(anchors: &[PathAnchor]) -> (f32, f32, f32, f32) {
        let xs = anchors.iter().map(|a| a.anchor.0);
        let ys = anchors.iter().map(|a| a.anchor.1);
        (
            xs.clone().fold(f32::MAX, f32::min),
            ys.clone().fold(f32::MAX, f32::min),
            xs.fold(f32::MIN, f32::max),
            ys.fold(f32::MIN, f32::max),
        )
    }

    #[test]
    fn anchors_bezpath_round_trip_closed() {
        let (a, s, o) = square();
        let path = anchors_to_bezpath(&a, &s, &o);
        let (a2, s2, o2) = bezpath_to_anchors(&path);
        assert_eq!(a2.len(), 4, "seam fold keeps 4 anchors");
        assert_eq!(s2, vec![0]);
        assert_eq!(o2, vec![false]);
        for (x, y) in a.iter().zip(a2.iter()) {
            assert!((pt(x.anchor) - pt(y.anchor)).hypot() < 1e-3);
        }
    }

    #[test]
    fn outline_stroke_of_a_line_is_a_closed_band() {
        let anchors = vec![corner(0.0, 0.0), corner(100.0, 0.0)];
        let (a, _s, o) = outline_stroke(
            &anchors,
            &[0],
            &[true],
            10.0,
            StrokeCap::Butt,
            StrokeJoin::Miter,
            4.0,
        )
        .expect("outline");
        assert!(o.iter().all(|open| !open), "outline contours are closed");
        let (x0, y0, x1, y1) = bbox(&a);
        // A 10pt butt-capped stroke of a 100pt horizontal line is a
        // 100 × 10 band centred on the line.
        assert!((x0 - 0.0).abs() < 0.5 && (x1 - 100.0).abs() < 0.5);
        assert!((y0 + 5.0).abs() < 0.5 && (y1 - 5.0).abs() < 0.5);
    }

    #[test]
    fn variable_width_outline_tapers_along_the_centreline() {
        // B-08 — a horizontal centreline whose width grows 2pt → 8pt.
        let anchors = vec![corner(0.0, 0.0), corner(50.0, 0.0), corner(100.0, 0.0)];
        let (a, _s, o) = variable_width_outline_stroke(
            &anchors,
            &[0],
            &[true],
            &[2.0, 8.0],
            StrokeCap::Butt,
            StrokeJoin::Miter,
            4.0,
        )
        .expect("variable-width outline");
        assert!(o.iter().all(|open| !open), "outline contour is closed");

        // Band half-thickness at an x position = max |y| over the
        // contour vertices near that x. At the start (x≈0) the full
        // width is ~2 (half ~1); at the end (x≈100) it is ~8 (half ~4).
        let near = |x: f32| {
            a.iter()
                .filter(|p| (p.anchor.0 - x).abs() < 1.0)
                .map(|p| p.anchor.1.abs())
                .fold(0.0f32, f32::max)
        };
        let start_half = near(0.0);
        let end_half = near(100.0);
        assert!(
            (start_half - 1.0).abs() < 0.6,
            "start half-width ~1, got {start_half}"
        );
        assert!(
            (end_half - 4.0).abs() < 0.6,
            "end half-width ~4, got {end_half}"
        );
        assert!(end_half > start_half * 2.0, "the stroke tapers wider");
    }

    #[test]
    fn variable_width_outline_rejects_degenerate_input() {
        assert!(
            variable_width_outline_stroke(
                &[corner(0.0, 0.0)],
                &[0],
                &[true],
                &[2.0],
                StrokeCap::Butt,
                StrokeJoin::Miter,
                4.0
            )
            .is_none(),
            "a single anchor has no centreline"
        );
        assert!(
            variable_width_outline_stroke(
                &[corner(0.0, 0.0), corner(10.0, 0.0)],
                &[0],
                &[true],
                &[],
                StrokeCap::Butt,
                StrokeJoin::Miter,
                4.0
            )
            .is_none(),
            "no width stops → None"
        );
    }

    #[test]
    fn simplify_collapses_redundant_collinear_anchors() {
        // 11 anchors along one straight line → simplify to its ends.
        let anchors: Vec<PathAnchor> = (0..=10).map(|i| corner(i as f32 * 10.0, 0.0)).collect();
        let (a, _s, o) = simplify_path(&anchors, &[0], &[true], 0.25).expect("simplify");
        assert!(o[0], "stays open");
        assert!(
            a.len() <= 3,
            "collinear run should collapse, got {} anchors",
            a.len()
        );
        assert!((pt(a[0].anchor) - Point::new(0.0, 0.0)).hypot() < 1e-3);
        assert!((pt(a.last().unwrap().anchor) - Point::new(100.0, 0.0)).hypot() < 1e-3);
    }

    #[test]
    fn simplify_decimates_within_tolerance_corner_polyline() {
        // RFI B-20 fix: an interior corner anchor deviating 2 pt from the
        // chord is WITHIN a 30 pt tolerance, so simplify must DROP it
        // (kurbo's curve-fit alone kept every corner — the no-op finding).
        let anchors = vec![corner(0.0, 0.0), corner(50.0, 2.0), corner(100.0, 0.0)];
        let (a, ..) = simplify_path(&anchors, &[0], &[true], 30.0).expect("simplify");
        assert!(
            a.len() < 3,
            "near-collinear interior anchor should drop, got {}",
            a.len()
        );

        // A dense 9-point jittery run collapses to far fewer anchors.
        let dense: Vec<PathAnchor> = (0..9)
            .map(|i| corner(i as f32 * 20.0, if i % 2 == 0 { 0.0 } else { 1.0 }))
            .collect();
        let (b, ..) = simplify_path(&dense, &[0], &[true], 10.0).expect("simplify dense");
        assert!(
            b.len() < dense.len(),
            "dense run should reduce, got {}",
            b.len()
        );

        // A genuine corner (deviation FAR past tolerance) is PRESERVED.
        let sharp = vec![corner(0.0, 0.0), corner(50.0, 80.0), corner(100.0, 0.0)];
        let (c, ..) = simplify_path(&sharp, &[0], &[true], 5.0).expect("simplify sharp");
        assert_eq!(c.len(), 3, "a real corner past tolerance is kept");
    }

    /// A smooth handle pair through `(x, y)`, tangent along +x.
    fn smooth(x: f32, y: f32, h: f32) -> PathAnchor {
        PathAnchor {
            anchor: (x, y),
            left: (x - h, y),
            right: (x + h, y),
        }
    }

    #[test]
    fn simplify_with_no_corner_angle_is_the_plain_simplify() {
        let dense: Vec<PathAnchor> = (0..9)
            .map(|i| corner(i as f32 * 20.0, if i % 2 == 0 { 0.0 } else { 1.0 }))
            .collect();
        // `PathAnchor` derives no `PartialEq`: compare as tuples.
        let key = |r: Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)>| {
            r.map(|(a, s, o)| {
                let a: Vec<_> = a.iter().map(|p| (p.anchor, p.left, p.right)).collect();
                (a, s, o)
            })
        };
        for angle in [0.0, -5.0, f32::NAN] {
            assert_eq!(
                key(simplify_path_with_corners(
                    &dense,
                    &[0],
                    &[true],
                    10.0,
                    angle
                )),
                key(simplify_path(&dense, &[0], &[true], 10.0)),
                "corner angle {angle}"
            );
        }
    }

    #[test]
    fn simplify_keeps_corners_at_least_as_sharp_as_the_corner_angle() {
        // A closed square: four 90° corners.
        let (a, s, o) = square();
        let (k, ks, ko) = simplify_path_with_corners(&a, &s, &o, 50.0, 100.0).expect("kept");
        assert_eq!((ks, ko), (vec![0], vec![false]));
        assert_eq!(
            k.iter().map(|p| p.anchor).collect::<Vec<_>>(),
            a.iter().map(|p| p.anchor).collect::<Vec<_>>(),
            "every 90° corner stays where it is"
        );
        // A V whose tip is far inside a 100 pt tolerance: the plain
        // simplify drops it, a 120° corner angle keeps it (its interior
        // angle is about 103°).
        let v = vec![corner(0.0, 0.0), corner(50.0, 40.0), corner(100.0, 0.0)];
        let plain = simplify_path(&v, &[0], &[true], 100.0).expect("plain");
        assert_eq!(plain.0.len(), 2, "the plain simplify drops the tip");
        let kept = simplify_path_with_corners(&v, &[0], &[true], 100.0, 120.0).expect("kept");
        assert_eq!(kept.0.len(), 3);
        assert_eq!(kept.0[1].anchor, (50.0, 40.0));
        assert!((interior_angle_at(&v, false, 1) - 102.7).abs() < 0.1);
        assert_eq!(interior_angle_at(&v, false, 0), 180.0, "an open end");
    }

    #[test]
    fn a_nearly_straight_run_is_not_fitted_past_its_end() {
        let node = |[a, l, r]: [[f32; 2]; 3]| PathAnchor {
            anchor: a.into(),
            left: l.into(),
            right: r.into(),
        };
        let run = [
            [[175.04, 259.26], [175.04, 259.26], [204.22, 257.26]],
            [[233.41, 255.27], [204.22, 257.26], [237.05, 255.02]],
            [[244.29, 254.52], [240.7, 254.77], [247.88, 254.27]],
            [[254.84, 253.8], [251.42, 254.03], [258.26, 253.56]],
            [[264.7, 253.12], [261.56, 253.34], [267.83, 252.91]],
            [[273.53, 252.55], [270.8, 252.71], [279.01, 252.2]],
            [[286.76, 251.73], [283.56, 251.86], [289.96, 251.6]],
        ]
        .map(node);
        for tolerance in [0.004, 0.02, 0.1, 0.5] {
            let (fit, ..) =
                simplify_path_with_corners(&run, &[0], &[true], tolerance, 120.0).expect("fit");
            let path = anchors_to_bezpath(&fit, &[0], &[true]);
            let left = kurbo::Shape::bounding_box(&path).x0;
            assert!(left > 175.0, "{tolerance}: {left} {fit:?}");
        }
    }

    #[test]
    fn simplify_refits_the_corners_below_the_angle_smooth() {
        // An open zig-zag of 8 pt wobble: its interior angles are about
        // 136°, so a 120° corner angle keeps only the ends, and a 30 pt
        // tolerance re-fits the run as one smooth segment.
        let zig: Vec<PathAnchor> = (0..7)
            .map(|i| corner(i as f32 * 20.0, if i % 2 == 0 { 0.0 } else { 8.0 }))
            .collect();
        assert!(interior_angle_at(&zig, false, 1) > 120.0);
        let (a, s, o) = simplify_path_with_corners(&zig, &[0], &[true], 30.0, 120.0).expect("fit");
        assert_eq!((s, o), (vec![0], vec![true]));
        assert!(a.len() < zig.len(), "got {} anchors", a.len());
        assert_eq!(a[0].anchor, (0.0, 0.0), "the ends stay exact");
        assert_eq!(a[a.len() - 1].anchor, (120.0, 0.0));
        // A corner angle past them (150°) keeps every zig: nothing to do.
        let all = simplify_path_with_corners(&zig, &[0], &[true], 30.0, 150.0).expect("all");
        assert_eq!(all.0.len(), zig.len());
    }

    #[test]
    fn an_open_zigzag_blunter_than_the_corner_angle_simplifies() {
        // Draw's Path Options test path: 40 pt runs, 8 pt of wobble, so
        // every inner anchor turns by about 23 degrees (an interior angle of
        // about 157). At a corner angle of 120 none of them is a corner, and
        // a tolerance past the wobble leaves fewer anchors.
        let anchors: Vec<PathAnchor> = [80.0, 88.0, 80.0, 88.0, 80.0, 88.0, 80.0]
            .iter()
            .enumerate()
            .map(|(i, y)| corner(250.0 + 40.0 * i as f32, *y))
            .collect();
        let plain = simplify_path(&anchors, &[0], &[true], 20.0).expect("plain");
        let (out, _, _) =
            simplify_path_with_corners(&anchors, &[0], &[true], 20.0, 120.0).expect("corners");
        assert!(plain.0.len() < 7, "plain: {}", plain.0.len());
        assert!(out.len() < 7, "with corners at 120: {} anchors", out.len());
    }

    #[test]
    fn simplify_with_a_corner_angle_never_adds_anchors_and_keeps_contours() {
        // A smooth closed contour of many anchors on a circle, and a
        // second contour (the square): the circle loses anchors, the
        // square keeps its corners, the table keeps both contours.
        let r = 50.0_f32;
        let k = 4.0 / 3.0 * (std::f32::consts::PI / 32.0).tan() * r;
        let circle: Vec<PathAnchor> = (0..16)
            .map(|i| {
                let t = i as f32 * std::f32::consts::PI / 8.0;
                let (sin, cos) = t.sin_cos();
                let (x, y) = (200.0 + r * cos, r * sin);
                PathAnchor {
                    anchor: (x, y),
                    left: (x + k * sin, y - k * cos),
                    right: (x - k * sin, y + k * cos),
                }
            })
            .collect();
        let (sq, ..) = square();
        let both: Vec<PathAnchor> = circle.iter().chain(sq.iter()).copied().collect();
        let (a, s, o) =
            simplify_path_with_corners(&both, &[0, 16], &[false, false], 0.5, 100.0).expect("fit");
        assert_eq!(o, vec![false, false]);
        assert!(s[1] < 16, "the circle simplified to {} anchors", s[1]);
        assert_eq!(a.len() - s[1], 4, "the square keeps its four corners");
        // A tolerance too tight to re-fit a short smooth run keeps it.
        let gentle = vec![
            smooth(0.0, 0.0, 5.0),
            smooth(20.0, 1.0, 5.0),
            smooth(40.0, 0.0, 5.0),
        ];
        let (g, ..) =
            simplify_path_with_corners(&gentle, &[0], &[true], 0.001, 30.0).expect("gentle");
        assert!(g.len() <= gentle.len());
    }

    #[test]
    fn offset_outset_and_inset_move_the_bbox_by_delta() {
        let (a, s, o) = square();
        let (oa, ..) =
            offset_closed_path(&a, &s, &o, 10.0, StrokeJoin::Miter, 4.0).expect("outset");
        let (x0, y0, x1, y1) = bbox(&oa);
        assert!((x0 + 10.0).abs() < 0.5 && (y0 + 10.0).abs() < 0.5);
        assert!((x1 - 110.0).abs() < 0.5 && (y1 - 110.0).abs() < 0.5);

        let (ia, ..) =
            offset_closed_path(&a, &s, &o, -10.0, StrokeJoin::Miter, 4.0).expect("inset");
        let (x0, y0, x1, y1) = bbox(&ia);
        assert!((x0 - 10.0).abs() < 0.5 && (y0 - 10.0).abs() < 0.5);
        assert!((x1 - 90.0).abs() < 0.5 && (y1 - 90.0).abs() < 0.5);
    }

    #[test]
    fn offset_rejects_open_paths_and_total_inset() {
        let open = (
            vec![corner(0.0, 0.0), corner(100.0, 0.0)],
            vec![0],
            vec![true],
        );
        assert!(
            offset_closed_path(&open.0, &open.1, &open.2, 5.0, StrokeJoin::Miter, 4.0).is_none()
        );
        let (a, s, o) = square();
        assert!(
            offset_closed_path(&a, &s, &o, -60.0, StrokeJoin::Miter, 4.0).is_none(),
            "inset past the medial axis consumes the shape"
        );
    }

    #[test]
    fn open_path_offset_delegates_to_a_closed_outline_band() {
        // B-21: the apply layer routes an OPEN-path offset to
        // `outline_stroke(2·|δ|)` — a both-sides band. Here we prove the
        // delegation target: outlining an open 2-point line yields a
        // CLOSED contour (the band) with more than the 2 input anchors.
        let line = vec![corner(0.0, 0.0), corner(100.0, 0.0)];
        let (a, _s, o) = outline_stroke(
            &line,
            &[0],
            &[true],
            2.0 * 3.0_f32.abs(),
            StrokeCap::Butt,
            StrokeJoin::Miter,
            4.0,
        )
        .expect("open line outlines to a band");
        assert!(
            a.len() >= 4,
            "a band has at least 4 anchors, got {}",
            a.len()
        );
        assert!(!o.iter().any(|open| *open), "the offset band is closed");
    }

    #[test]
    fn nearest_point_projects_onto_the_curve() {
        let (a, s, o) = square();
        // Query right of the right edge midpoint.
        let hit = nearest_point_on_path(&a, &s, &o, (130.0, 50.0)).expect("hit");
        assert_eq!((hit.seg_start, hit.seg_end), (1, 2), "right edge");
        assert!((hit.point.0 - 100.0).abs() < 1e-2);
        assert!((hit.point.1 - 50.0).abs() < 1e-2);
        assert!((hit.distance - 30.0).abs() < 1e-2);
        assert!((hit.t - 0.5).abs() < 1e-2);
    }
}
