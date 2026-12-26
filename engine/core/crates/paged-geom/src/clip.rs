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

//! Cutting one filled shape by another under the subject's own fill rule,
//! and the outline of a dashed stroke (engine ADR 1509).
//!
//! The Pathfinder booleans ([`crate::pathfinder`]) read every input
//! even-odd, which is what a designed shape means. A filled SVG path and
//! an expanded stroke wind non-zero and may cross themselves, so a cut
//! that read them even-odd would open holes where they overlap.

use kurbo::{BezPath, PathEl, Point, Shape as _};
use paged_model::PathAnchor;

use crate::kurbo_kernel::{
    anchors_to_bezpath, bezpath_to_anchors, outline_stroke, StrokeCap, StrokeJoin,
};
use crate::planar::build_arrangement;

/// The part of `subject` (filled by `even_odd` or non-zero) inside `clip`
/// (a simple closed shape). Empty when nothing is left; `None` when the
/// arrangement refuses its size.
pub fn clip_fill(
    subject: &[PathAnchor],
    subpath_starts: &[usize],
    even_odd: bool,
    clip: (&[PathAnchor], &[usize]),
) -> Option<(Vec<PathAnchor>, Vec<usize>)> {
    if subject.len() < 2 || clip.0.len() < 2 {
        return Some((Vec::new(), Vec::new()));
    }
    let inputs = [
        (subject.to_vec(), subpath_starts.to_vec()),
        (clip.0.to_vec(), clip.1.to_vec()),
    ];
    let arrangement = match build_arrangement(&inputs) {
        Ok(a) => a,
        Err(crate::planar::PlanarError::NoGeometry) => return Some((Vec::new(), Vec::new())),
        Err(_) => return None,
    };
    let path = anchors_to_bezpath(subject, subpath_starts, &[]);
    let kept: Vec<&str> = arrangement
        .faces
        .iter()
        .filter(|f| f.signature.contains(&1))
        .filter(|f| {
            f.signature.contains(&0)
                || (!even_odd
                    && interior_point(&f.anchors, &f.subpath_starts)
                        .is_some_and(|p| path.winding(p) != 0))
        })
        .map(|f| f.id.as_str())
        .collect();
    if kept.is_empty() {
        return Some((Vec::new(), Vec::new()));
    }
    Some(arrangement.union_of(&kept))
}

/// The filled outline of a stroke drawn in `dashes` (empty: solid) from
/// `offset` on, as [`outline_stroke`] draws each piece. Fills non-zero.
#[allow(clippy::too_many_arguments)]
pub fn outline_dashed_stroke(
    anchors: &[PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    width: f32,
    cap: StrokeCap,
    join: StrokeJoin,
    miter_limit: f32,
    dashes: &[f32],
    offset: f32,
) -> Option<(Vec<PathAnchor>, Vec<usize>, Vec<bool>)> {
    let period: f32 = dashes.iter().sum();
    if dashes.is_empty() || !period.is_finite() || period <= 0.0 {
        return outline_stroke(
            anchors,
            subpath_starts,
            subpath_open,
            width,
            cap,
            join,
            miter_limit,
        );
    }
    let path = anchors_to_bezpath(anchors, subpath_starts, subpath_open);
    let dashes: Vec<f64> = dashes.iter().map(|d| f64::from(*d)).collect();
    let dashed = BezPath::from_iter(kurbo::dash(path.iter(), f64::from(offset), &dashes));
    let (a, s, o) = bezpath_to_anchors(&dashed);
    outline_stroke(&a, &s, &o, width, cap, join, miter_limit)
}

/// A point inside a face: the middle of the widest span the face covers on
/// the best of a few horizontal lines through it.
fn interior_point(anchors: &[PathAnchor], starts: &[usize]) -> Option<Point> {
    let path = anchors_to_bezpath(anchors, starts, &[]);
    let b = path.bounding_box();
    let mut lines: Vec<(Point, Point)> = Vec::new();
    let (mut first, mut at) = (Point::ZERO, Point::ZERO);
    let step = (b.width().max(b.height()) * 1e-3).max(1e-6);
    kurbo::flatten(path.iter(), step, |el| match el {
        PathEl::MoveTo(p) => (first, at) = (p, p),
        PathEl::LineTo(p) => {
            lines.push((at, p));
            at = p;
        }
        PathEl::ClosePath => {
            lines.push((at, first));
            at = first;
        }
        _ => {}
    });
    let mut best: Option<(f64, Point)> = None;
    for k in [0.5, 0.31, 0.71, 0.13, 0.89, 0.03, 0.97] {
        let y = b.y0 + b.height() * k;
        let mut xs: Vec<f64> = lines
            .iter()
            .filter(|(p, q)| (p.y <= y) != (q.y <= y))
            .map(|(p, q)| p.x + (y - p.y) / (q.y - p.y) * (q.x - p.x))
            .collect();
        xs.sort_by(f64::total_cmp);
        for pair in xs.as_chunks::<2>().0 {
            let w = pair[1] - pair[0];
            if best.is_none_or(|(bw, _)| w > bw) {
                best = Some((w, Point::new((pair[0] + pair[1]) / 2.0, y)));
            }
        }
    }
    best.map(|(_, p)| p)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn poly(points: &[(f32, f32)]) -> Vec<PathAnchor> {
        points
            .iter()
            .map(|&p| PathAnchor {
                anchor: p,
                left: p,
                right: p,
            })
            .collect()
    }

    fn rect(x0: f32, y0: f32, x1: f32, y1: f32) -> Vec<PathAnchor> {
        poly(&[(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
    }

    fn covers(p: &(Vec<PathAnchor>, Vec<usize>), x: f64, y: f64) -> bool {
        anchors_to_bezpath(&p.0, &p.1, &[]).winding(Point::new(x, y)) != 0
    }

    #[test]
    fn a_doubly_wound_region_stays_filled_under_non_zero() {
        // Two overlapping squares of one path: even-odd opens the overlap.
        let mut s = rect(0.0, 0.0, 20.0, 20.0);
        s.extend(rect(10.0, 10.0, 30.0, 30.0));
        let clip = rect(5.0, 5.0, 25.0, 25.0);
        let nz = clip_fill(&s, &[0, 4], false, (&clip, &[0])).unwrap();
        assert!(covers(&nz, 15.0, 15.0), "the overlap");
        assert!(covers(&nz, 7.0, 7.0) && covers(&nz, 23.0, 23.0));
        assert!(!covers(&nz, 2.0, 2.0), "outside the clip");
        assert!(!covers(&nz, 22.0, 8.0), "outside the shape");
        let eo = clip_fill(&s, &[0, 4], true, (&clip, &[0])).unwrap();
        assert!(!covers(&eo, 15.0, 15.0));
    }

    #[test]
    fn a_hole_and_a_miss() {
        let mut ring = rect(0.0, 0.0, 30.0, 30.0);
        ring.extend(poly(&[
            (10.0, 10.0),
            (10.0, 20.0),
            (20.0, 20.0),
            (20.0, 10.0),
        ]));
        let clip = rect(5.0, 5.0, 25.0, 40.0);
        let cut = clip_fill(&ring, &[0, 4], false, (&clip, &[0])).unwrap();
        assert!(covers(&cut, 7.0, 15.0) && !covers(&cut, 15.0, 15.0));
        let far = rect(100.0, 100.0, 110.0, 110.0);
        let none = clip_fill(&ring, &[0, 4], false, (&far, &[0])).unwrap();
        assert!(none.0.is_empty());
    }

    #[test]
    fn dashes_leave_their_gaps() {
        let line = poly(&[(0.0, 0.0), (100.0, 0.0)]);
        let (a, s, _) = outline_dashed_stroke(
            &line,
            &[0],
            &[true],
            4.0,
            StrokeCap::Butt,
            StrokeJoin::Miter,
            4.0,
            &[10.0, 10.0],
            0.0,
        )
        .unwrap();
        let p = (a, s);
        assert!(covers(&p, 5.0, 1.0) && !covers(&p, 15.0, 1.0) && covers(&p, 25.0, 1.0));
    }
}
