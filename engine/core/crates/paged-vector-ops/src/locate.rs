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

//! Places on a path: a segment and how far along it, and the run between two
//! of them.

use crate::path::{cubic_at, dist, lerp, Node, P};

/// A place on a run: `segment + t`, `0 <= t <= 1`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub segment: usize,
    pub t: f64,
}

impl Place {
    pub fn scalar(self) -> f64 {
        self.segment as f64 + self.t
    }

    /// The place `s` segments along a run of `segments`.
    pub fn at(s: f64, segments: usize) -> Place {
        let s = s.clamp(0.0, segments as f64);
        let segment = (s.floor() as usize).min(segments - 1);
        Place {
            segment,
            t: s - segment as f64,
        }
    }
}

pub type Cubic = [P; 4];

/// Segment `i` of `run`, the last one of a closed run ending at its start.
pub fn segment(run: &[Node], i: usize) -> Cubic {
    let (a, b) = (&run[i], &run[(i + 1) % run.len()]);
    [a.anchor, a.right, b.left, b.anchor]
}

pub fn segment_count(nodes: usize, closed: bool) -> usize {
    match nodes {
        0 | 1 => 0,
        n if closed => n,
        n => n - 1,
    }
}

pub fn point_at(run: &[Node], at: Place) -> P {
    let [a, b, c, d] = segment(run, at.segment);
    cubic_at(a, b, c, d, at.t)
}

/// `per_segment` points along every segment, each with its place.
pub fn samples(run: &[Node], closed: bool, per_segment: usize) -> Vec<(P, Place)> {
    let segments = segment_count(run.len(), closed);
    if segments == 0 {
        return Vec::new();
    }
    let mut out = vec![(run[0].anchor, Place { segment: 0, t: 0.0 })];
    for i in 0..segments {
        for s in 1..=per_segment {
            let at = Place {
                segment: i,
                t: s as f64 / per_segment as f64,
            };
            out.push((point_at(run, at), at));
        }
    }
    out
}

/// The five points de Casteljau's step puts between the ends of a cubic.
pub fn split(c: Cubic, t: f64) -> (Cubic, Cubic) {
    let [a, b, d, e] = c;
    let (q0, q1, q2) = (lerp(a, b, t), lerp(b, d, t), lerp(d, e, t));
    let (r0, r1) = (lerp(q0, q1, t), lerp(q1, q2, t));
    let mid = lerp(r0, r1, t);
    ([a, q0, r0, mid], [mid, r1, q2, e])
}

/// The part of `c` between `t0` and `t1`.
pub fn sub_cubic(c: Cubic, t0: f64, t1: f64) -> Cubic {
    let mut out = c;
    if t1 < 1.0 {
        out = split(out, t1).0;
    }
    if t0 > 0.0 {
        out = split(out, if t1 > 0.0 { t0 / t1 } else { 0.0 }).1;
    }
    out
}

const SAME: f64 = 1e-9;

/// The open run of `run` from one place to another, over the seam of a closed
/// one where `to` is before `from`. None where nothing is between them.
pub fn between(run: &[Node], closed: bool, from: Place, to: Place) -> Option<Vec<Node>> {
    let segments = segment_count(run.len(), closed);
    if segments == 0 {
        return None;
    }
    let (s0, mut s1) = (from.scalar(), to.scalar());
    if s1 < s0 - SAME {
        if !closed {
            return None;
        }
        s1 += segments as f64;
    }
    if s1 - s0 <= SAME {
        return None;
    }
    let mut pieces: Vec<Cubic> = Vec::new();
    let mut k = s0.floor();
    while k < s1 - SAME {
        let (t0, t1) = ((s0 - k).max(0.0), (s1 - k).min(1.0));
        if t1 - t0 > SAME {
            pieces.push(sub_cubic(segment(run, k as usize % segments), t0, t1));
        }
        k += 1.0;
    }
    let (first, last) = (pieces.first()?, pieces.last()?);
    let mut out = vec![Node {
        anchor: first[0],
        left: first[0],
        right: first[1],
    }];
    for pair in pieces.windows(2) {
        out.push(Node {
            anchor: pair[0][3],
            left: pair[0][2],
            right: pair[1][1],
        });
    }
    out.push(Node {
        anchor: last[3],
        left: last[2],
        right: last[3],
    });
    Some(out)
}

/// The nearest point of `line` to `p`: the point, how far it is, and how far
/// along the line. None for no line.
pub fn nearest_on_line(p: P, line: &[P]) -> Option<(P, f64, f64)> {
    let first = *line.first()?;
    let mut best = (first, dist(p, first), 0.0);
    let mut along = 0.0;
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let d = [b[0] - a[0], b[1] - a[1]];
        let len2 = d[0] * d[0] + d[1] * d[1];
        let u = if len2 > 0.0 {
            (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let q = [a[0] + u * d[0], a[1] + u * d[1]];
        let far = dist(p, q);
        if far < best.1 {
            best = (q, far, along + u * len2.sqrt());
        }
        along += len2.sqrt();
    }
    Some(best)
}

/// How far `p` is from `line`; without a line, further than anything.
pub fn line_distance(p: P, line: &[P]) -> f64 {
    nearest_on_line(p, line).map_or(f64::INFINITY, |(_, far, _)| far)
}

pub fn line_length(line: &[P]) -> f64 {
    line.windows(2).map(|w| dist(w[0], w[1])).sum()
}

/// Where two polylines cross: the point, and the place on each as its segment
/// plus how far along it.
pub fn crossings(a: &[P], b: &[P]) -> Vec<(P, f64, f64)> {
    let mut out = Vec::new();
    for (i, w) in a.windows(2).enumerate() {
        let (p, r) = (w[0], [w[1][0] - w[0][0], w[1][1] - w[0][1]]);
        for (j, v) in b.windows(2).enumerate() {
            let (q, s) = (v[0], [v[1][0] - v[0][0], v[1][1] - v[0][1]]);
            let den = r[0] * s[1] - r[1] * s[0];
            if den.abs() < 1e-12 {
                continue;
            }
            let d = [q[0] - p[0], q[1] - p[1]];
            let u = (d[0] * s[1] - d[1] * s[0]) / den;
            let v = (d[0] * r[1] - d[1] * r[0]) / den;
            if (0.0..=1.0).contains(&u) && (0.0..=1.0).contains(&v) {
                let at = [p[0] + u * r[0], p[1] + u * r[1]];
                out.push((at, i as f64 + u, j as f64 + v));
            }
        }
    }
    out
}

/// The place `f` samples along `taken`.
pub fn place_among(taken: &[(P, Place)], f: f64) -> Place {
    let last = taken.len() - 1;
    let i = (f.floor().max(0.0) as usize).min(last);
    let u = f - i as f64;
    let (a, b) = (taken[i].1, taken[(i + 1).min(last)].1);
    if a.segment == b.segment {
        Place {
            segment: a.segment,
            t: a.t + (b.t - a.t) * u,
        }
    } else {
        Place {
            segment: b.segment,
            t: b.t * u,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square() -> Vec<Node> {
        crate::Table::of_box([0.0, 0.0, 10.0, 10.0]).nodes
    }

    #[test]
    fn a_run_over_the_seam_keeps_the_corner_between() {
        let run = between(
            &square(),
            true,
            Place { segment: 3, t: 0.5 },
            Place { segment: 0, t: 0.5 },
        );
        let points: Vec<P> = run.unwrap().iter().map(|n| n.anchor).collect();
        assert_eq!(points, [[0.0, 5.0], [0.0, 0.0], [5.0, 0.0]]);
    }

    #[test]
    fn nothing_lies_between_a_place_and_itself() {
        let at = Place {
            segment: 1,
            t: 0.25,
        };
        assert_eq!(between(&square(), true, at, at), None);
        let before = Place { segment: 0, t: 0.0 };
        assert_eq!(between(&square(), false, at, before), None);
    }

    #[test]
    fn two_lines_cross_once() {
        let found = crossings(&[[0.0, 0.0], [10.0, 10.0]], &[[0.0, 10.0], [10.0, 0.0]]);
        assert_eq!(found, [([5.0, 5.0], 0.5, 0.5)]);
    }
}
