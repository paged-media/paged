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

//! The envelope an outline describes: the sixteen control points of the patch
//! whose edge it is, and the part of a patch over a part of its square.

use crate::locate::{sub_cubic, Cubic};
use crate::path::{box_of, cubic_at, dist, flatten, lerp, reversed_run, signed_area, Node, P};

/// A patch of cubics: four rows of four points, `u` along a row.
pub type Patch = [P; 16];

const PER_SEGMENT: usize = 24;

/// The patch over `[u0, u1]` by `[v0, v1]` of the square of `patch`.
pub fn part(patch: &Patch, [u0, u1]: [f64; 2], [v0, v1]: [f64; 2]) -> Patch {
    let rows = [0, 1, 2, 3].map(|i| {
        let at = |j: usize| patch[i * 4 + j];
        sub_cubic([at(0), at(1), at(2), at(3)], u0, u1)
    });
    let columns = [0, 1, 2, 3].map(|j| sub_cubic(rows.map(|row| row[j]), v0, v1));
    std::array::from_fn(|k| columns[k % 4][k / 4])
}

/// The patch with these edges: `top` and `bottom` from the left, `left` and
/// `right` from the top. Between them it is their Coons patch, which over
/// cubics is one of cubics.
fn coons(top: Cubic, right: Cubic, bottom: Cubic, left: Cubic) -> Patch {
    std::array::from_fn(|k| {
        let (i, j) = (k / 4, k % 4);
        match (i, j) {
            (0, _) => return top[j],
            (3, _) => return bottom[j],
            (_, 0) => return left[i],
            (_, 3) => return right[i],
            _ => {}
        }
        let (u, v) = (j as f64 / 3.0, i as f64 / 3.0);
        let across = lerp(top[j], bottom[j], v);
        let down = lerp(left[i], right[i], u);
        let corners = lerp(lerp(top[0], top[3], u), lerp(bottom[0], bottom[3], u), v);
        [0, 1].map(|a| across[a] + down[a] - corners[a])
    })
}

fn bernstein(t: f64) -> [f64; 4] {
    let s = 1.0 - t;
    [s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t]
}

/// The inner points of the cubic from the first to the last of `points` that
/// passes them best, each at its place of `at`.
fn inner(points: &[P], at: &[f64]) -> Option<[P; 2]> {
    let (first, last) = (points[0], points[points.len() - 1]);
    let (mut aa, mut ab, mut bb) = (0.0, 0.0, 0.0);
    let (mut ra, mut rb) = ([0.0; 2], [0.0; 2]);
    for (p, t) in points.iter().zip(at) {
        let [b0, b1, b2, b3] = bernstein(*t);
        aa += b1 * b1;
        ab += b1 * b2;
        bb += b2 * b2;
        for c in 0..2 {
            let rest = p[c] - b0 * first[c] - b3 * last[c];
            ra[c] += b1 * rest;
            rb[c] += b2 * rest;
        }
    }
    let det = aa * bb - ab * ab;
    (det.abs() >= 1e-12).then(|| {
        [
            [0, 1].map(|c| (bb * ra[c] - ab * rb[c]) / det),
            [0, 1].map(|c| (aa * rb[c] - ab * ra[c]) / det),
        ]
    })
}

/// The place of the cubic `c` nearest `p`.
fn nearest(c: Cubic, p: P) -> f64 {
    let off = |t: f64| dist(cubic_at(c[0], c[1], c[2], c[3], t), p);
    let mut best = (0..=32)
        .map(|k| f64::from(k) / 32.0)
        .min_by(|a, b| off(*a).total_cmp(&off(*b)))
        .unwrap_or(0.0);
    let mut step = 1.0 / 64.0;
    while step > 1e-7 {
        let around = [best - step, best, best + step].map(|t| t.clamp(0.0, 1.0));
        let next = around
            .into_iter()
            .min_by(|a, b| off(*a).total_cmp(&off(*b)));
        best = next.unwrap_or(best);
        step /= 2.0;
    }
    best
}

/// The cubic from the first to the last of `points` that passes them best
/// (Schneider: places by length first, then by where the last fit came
/// nearest).
fn fitted(points: &[P]) -> Cubic {
    let (first, last) = (points[0], points[points.len() - 1]);
    let straight = [
        first,
        lerp(first, last, 1.0 / 3.0),
        lerp(first, last, 2.0 / 3.0),
        last,
    ];
    if points.len() < 3 {
        return straight;
    }
    let mut run = 0.0;
    let mut at = vec![0.0];
    at.extend(points.windows(2).map(|w| {
        run += dist(w[0], w[1]);
        run
    }));
    if run <= 0.0 {
        return straight;
    }
    at.iter_mut().for_each(|s| *s /= run);
    let Some(mut fit) = inner(points, &at) else {
        return straight;
    };
    for _ in 0..40 {
        let of = [first, fit[0], fit[1], last];
        let n = at.len() - 1;
        for (k, t) in at.iter_mut().enumerate().take(n).skip(1) {
            *t = nearest(of, points[k]);
        }
        match inner(points, &at) {
            Some(next) => fit = next,
            None => break,
        }
    }
    [first, fit[0], fit[1], last]
}

fn nearest_of(points: impl Iterator<Item = P>, to: P) -> usize {
    let mut best = (0, f64::INFINITY);
    for (k, p) in points.enumerate() {
        let d = dist(p, to);
        if d < best.1 - 1e-9 {
            best = (k, d);
        }
    }
    best.0
}

/// The patch a closed outline is the edge of. It is cut into four sides at
/// the anchors nearest the corners of its box when those are four, one after
/// the other; an ellipse or a blob has no such anchors and is cut where it
/// comes nearest them. A side of one segment is kept as it is, a longer one
/// is fitted. None for an outline without an area.
pub fn patch(outline: &[Node]) -> Option<Patch> {
    let [top, left, bottom, right] = box_of(flatten(outline, true, 64))?;
    if right - left <= 1e-6 || bottom - top <= 1e-6 {
        return None;
    }
    let run = match signed_area(outline) < 0.0 {
        true => reversed_run(outline, true),
        false => outline.to_vec(),
    };
    let n = run.len();
    let corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    let anchors = corners.map(|c| nearest_of(run.iter().map(|a| a.anchor), c));
    let steps = |k: usize| (anchors[(k + 1) % 4] + n - anchors[k]) % n;
    let four = (0..4).all(|k| steps(k) > 0) && (0..4).map(steps).sum::<usize>() == n;

    let segment = |k: usize| crate::locate::segment(&run, k % n);
    let line: Vec<P> = (0..n * PER_SEGMENT)
        .map(|k| {
            let [a, b, c, d] = segment(k / PER_SEGMENT);
            cubic_at(a, b, c, d, (k % PER_SEGMENT) as f64 / PER_SEGMENT as f64)
        })
        .collect();
    let cuts = match four {
        true => anchors.map(|k| k * PER_SEGMENT),
        false => corners.map(|c| nearest_of(line.iter().copied(), c)),
    };
    let side = |k: usize| {
        if four && steps(k) == 1 {
            return segment(anchors[k]);
        }
        let (from, to) = (cuts[k], cuts[(k + 1) % 4]);
        let along = (to + line.len() - from) % line.len();
        let points: Vec<P> = (0..=along).map(|i| line[(from + i) % line.len()]).collect();
        fitted(&points)
    };
    let back = |[a, b, c, d]: Cubic| [d, c, b, a];
    Some(coons(side(0), side(1), back(side(2)), back(side(3))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::Table;

    fn near(a: P, b: P, by: f64) -> bool {
        dist(a, b) < by
    }

    fn at(p: &Patch, u: f64, v: f64) -> P {
        let (a, b) = (bernstein(u), bernstein(v));
        let mut out = [0.0; 2];
        for (k, q) in p.iter().enumerate() {
            let w = b[k / 4] * a[k % 4];
            out = [out[0] + w * q[0], out[1] + w * q[1]];
        }
        out
    }

    #[test]
    fn a_rectangle_is_the_flat_patch() {
        let run = Table::of_box([20.0, 10.0, 80.0, 110.0]).nodes;
        for run in [run.clone(), reversed_run(&run, true)] {
            let p = patch(&run).unwrap();
            for (u, v) in [(0.0, 0.0), (0.25, 0.5), (1.0, 1.0), (0.6, 0.1)] {
                let there = [10.0 + 100.0 * smooth(u), 20.0 + 60.0 * smooth(v)];
                assert!(near(at(&p, u, v), there, 1e-9), "{u} {v}");
            }
        }
    }

    /// Where a straight segment with its handles on its ends is at `t`.
    fn smooth(t: f64) -> f64 {
        t * t * (3.0 - 2.0 * t)
    }

    #[test]
    fn a_bent_side_is_kept_as_it_is() {
        let mut run = Table::of_box([0.0, 0.0, 60.0, 100.0]).nodes;
        run[0].right = [30.0, -40.0];
        run[1].left = [70.0, -40.0];
        let p = patch(&run).unwrap();
        assert_eq!(
            p[..4],
            [[0.0, 0.0], [30.0, -40.0], [70.0, -40.0], [100.0, 0.0]]
        );
    }

    #[test]
    fn an_ellipse_is_cut_where_it_comes_nearest_the_corners() {
        let run = crate::perspective::ellipse([0.0, 0.0, 100.0, 200.0]).nodes;
        let p = patch(&run).unwrap();
        for k in 0..=20 {
            let t = f64::from(k) / 20.0;
            for q in [
                at(&p, t, 0.0),
                at(&p, t, 1.0),
                at(&p, 0.0, t),
                at(&p, 1.0, t),
            ] {
                let r = ((q[0] - 100.0) / 100.0).hypot((q[1] - 50.0) / 50.0);
                assert!((r - 1.0).abs() < 0.02, "{t}: {r}");
            }
        }
    }

    #[test]
    fn a_part_of_a_patch_draws_the_same_surface() {
        let run = crate::perspective::ellipse([0.0, 0.0, 100.0, 200.0]).nodes;
        let whole = patch(&run).unwrap();
        let quarter = part(&whole, [0.25, 0.75], [0.0, 0.5]);
        for (u, v) in [(0.0, 0.0), (0.5, 0.5), (1.0, 0.3)] {
            let there = at(&whole, 0.25 + 0.5 * u, 0.5 * v);
            assert!(near(at(&quarter, u, v), there, 1e-9));
        }
    }

    #[test]
    fn a_line_describes_no_patch() {
        let run = [[0.0, 0.0], [50.0, 0.0], [100.0, 0.0]].map(Node::corner);
        assert!(patch(&run).is_none());
    }
}
