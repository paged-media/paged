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

//! Positions along a path by its length: where the objects of a recipe
//! stand on it, and which way they face.

use paged_geom::affine64::Affine64;

use crate::path::{cubic_at, dist, lerp, Node, P};

/// Points a curve is measured by.
const PER_SEGMENT: usize = 24;

/// A path as a polyline whose points know how far along it they are.
#[derive(Debug, Clone, PartialEq)]
pub struct Metric {
    stations: Vec<(P, f64)>,
    pub length: f64,
    pub closed: bool,
}

/// A place on a path.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Slot {
    pub point: P,
    /// The path's direction there, in degrees.
    pub tangent: f64,
    /// Which slot of the distribution it is, counted from the path's start.
    pub index: i64,
    /// How far along the path, from 0 to 1.
    pub at: f64,
}

impl Metric {
    pub fn of_run(run: &[Node], closed: bool) -> Metric {
        let Some(first) = run.first() else {
            return Metric::of_line([0.0, 0.0], [0.0, 0.0]);
        };
        let mut stations = vec![(first.anchor, 0.0)];
        let mut s = 0.0;
        let mut push = |p: P| {
            s += dist(p, stations[stations.len() - 1].0);
            stations.push((p, s));
        };
        let segments = if closed { run.len() } else { run.len() - 1 };
        for i in 0..segments {
            let (a, b) = (&run[i], &run[(i + 1) % run.len()]);
            if a.right == a.anchor && b.left == b.anchor {
                push(b.anchor);
                continue;
            }
            for k in 1..=PER_SEGMENT {
                let t = k as f64 / PER_SEGMENT as f64;
                push(cubic_at(a.anchor, a.right, b.left, b.anchor, t));
            }
        }
        Metric {
            stations,
            length: s,
            closed,
        }
    }

    pub fn of_line(from: P, to: P) -> Metric {
        let length = dist(from, to);
        Metric {
            stations: vec![(from, 0.0), (to, length)],
            length,
            closed: false,
        }
    }

    /// The place `s` along the path, held to its ends.
    pub fn place(&self, s: f64) -> Slot {
        if self.stations.len() < 2 || self.length <= 0.0 {
            return Slot {
                point: self.stations[0].0,
                tangent: 0.0,
                index: 0,
                at: 0.0,
            };
        }
        let want = if s.is_finite() { s } else { 0.0 }.clamp(0.0, self.length);
        let after = self.stations.partition_point(|(_, at)| *at <= want);
        let mut hi = after.clamp(1, self.stations.len() - 1);
        // Points that lie on each other have no direction between them.
        while hi > 1 && self.stations[hi].1 <= self.stations[hi - 1].1 {
            hi -= 1;
        }
        let ((a, from), (b, to)) = (self.stations[hi - 1], self.stations[hi]);
        let span = to - from;
        let t = if span > 0.0 {
            (want - from) / span
        } else {
            0.0
        };
        Slot {
            point: if t == 1.0 { b } else { lerp(a, b, t) },
            tangent: (b[1] - a[1]).atan2(b[0] - a[0]).to_degrees(),
            index: 0,
            at: want / self.length,
        }
    }

    fn slot(&self, s: f64, index: i64) -> Slot {
        let s = match self.closed && self.length > 0.0 {
            true => s.rem_euclid(self.length),
            false => s,
        };
        Slot {
            index,
            ..self.place(s)
        }
    }

    /// `count` places from end to end of the path, or, with `inside`, without
    /// its ends. A place `offset` takes off an open path is left out.
    pub fn by_count(&self, count: usize, offset: f64, inside: bool) -> Vec<Slot> {
        let count = count.max(1);
        let place = |j: usize| {
            let u = match (inside, self.closed) {
                (true, _) => (j + 1) as f64 / (count + 1) as f64,
                (false, true) => j as f64 / count as f64,
                (false, false) if count == 1 => 0.0,
                (false, false) => j as f64 / (count - 1) as f64,
            };
            let s = u * self.length + offset;
            let off = !self.closed && (s < 0.0 || s > self.length + 1e-9);
            (!off).then(|| Slot {
                at: u,
                ..self.slot(s, j as i64)
            })
        };
        (0..count).filter_map(place).collect()
    }

    /// Places every `spacing` from `offset` on, at most `most` of them.
    pub fn by_spacing(&self, spacing: f64, offset: f64, most: usize) -> Vec<Slot> {
        if self.length <= 0.0 {
            return vec![self.place(0.0)];
        }
        if spacing.is_nan() || spacing <= 0.0 {
            return Vec::new();
        }
        let first = match self.closed {
            true => 0,
            false => first_on_path(offset, spacing),
        };
        let mut out = Vec::new();
        for j in (first..).take(most.max(1)) {
            let s = offset + j as f64 * spacing;
            let walked = if self.closed { j as f64 * spacing } else { s };
            let limit = self.length + if self.closed { -1e-9 } else { 1e-9 };
            if walked > limit {
                break;
            }
            if self.closed || s >= 0.0 {
                out.push(self.slot(s, j));
            }
        }
        out
    }
}

/// The first step from `offset` that is on the path.
fn first_on_path(offset: f64, spacing: f64) -> i64 {
    if offset >= 0.0 {
        return 0;
    }
    let mut j = (-offset / spacing).ceil() as i64;
    if offset + j as f64 * spacing < 0.0 {
        j += 1;
    } else if j > 0 && offset + (j - 1) as f64 * spacing >= 0.0 {
        j -= 1;
    }
    j
}

/// How a run of values moves from its start to its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Easing {
    #[default]
    Linear,
    In,
    Out,
    InOut,
}

impl Easing {
    /// `t` (0 to 1) moved; `strength` 0 leaves it as it is.
    pub fn at(self, t: f64, strength: f64) -> f64 {
        let held = |v: f64| if v.is_finite() { v } else { 0.0 }.clamp(0.0, 1.0);
        let (x, k) = (held(t), held(strength));
        let curved = match self {
            Easing::Linear => x,
            Easing::In => x * x,
            Easing::Out => 1.0 - (1.0 - x) * (1.0 - x),
            Easing::InOut if x < 0.5 => 2.0 * x * x,
            Easing::InOut => 1.0 - 2.0 * (1.0 - x) * (1.0 - x),
        };
        x + (curved - x) * k
    }
}

pub fn translate([x, y]: P) -> Affine64 {
    [1.0, 0.0, 0.0, 1.0, x, y]
}

/// Turned by `degrees` about a point.
pub fn rotate(degrees: f64, [cx, cy]: P) -> Affine64 {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let to = [cx - (cos * cx - sin * cy), cy - (sin * cx + cos * cy)];
    [cos, sin, -sin, cos, to[0], to[1]]
}

/// Mirrored in the line through a point at `degrees`.
pub fn reflect(degrees: f64, [cx, cy]: P) -> Affine64 {
    let (sin, cos) = (2.0 * degrees.to_radians()).sin_cos();
    let to = [cx - (cos * cx + sin * cy), cy - (sin * cx - cos * cy)];
    [cos, sin, sin, -cos, to[0], to[1]]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line() -> Metric {
        Metric::of_line([0.0, 0.0], [100.0, 0.0])
    }

    fn at(slots: &[Slot]) -> Vec<f64> {
        slots.iter().map(|s| s.point[0].round()).collect()
    }

    #[test]
    fn places_by_count_reach_both_ends_of_an_open_path() {
        assert_eq!(at(&line().by_count(3, 0.0, false)), [0.0, 50.0, 100.0]);
        assert_eq!(at(&line().by_count(3, 0.0, true)), [25.0, 50.0, 75.0]);
        assert_eq!(at(&line().by_count(3, 60.0, false)), [60.0]);
    }

    #[test]
    fn places_by_spacing_start_on_the_path() {
        assert_eq!(at(&line().by_spacing(40.0, 0.0, 9)), [0.0, 40.0, 80.0]);
        assert_eq!(at(&line().by_spacing(40.0, -50.0, 9)), [30.0, 70.0]);
        assert!(line().by_spacing(0.0, 0.0, 9).is_empty());
    }

    #[test]
    fn a_closed_path_wraps_and_does_not_meet_its_start_twice() {
        let corners = [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let square = Metric::of_run(&corners.map(Node::corner), true);
        assert_eq!(square.length, 40.0);
        let slots = square.by_count(4, 5.0, false);
        let points: Vec<P> = slots.iter().map(|s| s.point).collect();
        assert_eq!(points, [[5.0, 0.0], [10.0, 5.0], [5.0, 10.0], [0.0, 5.0]]);
        assert_eq!(square.by_spacing(10.0, 0.0, 99).len(), 4);
        assert_eq!(slots[1].tangent, 90.0);
    }

    #[test]
    fn easing_keeps_the_ends_and_strength_nought_is_linear() {
        for easing in [Easing::In, Easing::Out, Easing::InOut] {
            assert_eq!(easing.at(0.0, 1.0), 0.0);
            assert_eq!(easing.at(1.0, 1.0), 1.0);
            assert_eq!(easing.at(0.3, 0.0), 0.3);
        }
        assert!(Easing::In.at(0.5, 1.0) < 0.5);
    }
}
