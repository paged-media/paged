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

//! The steps of a blend: two outlines given the same nodes, and what lies
//! between them.

use crate::locate::split;
use crate::path::{dist, lerp, Node, Table, P};

/// A colour, 0 to 255 per channel.
pub type Rgb = [f64; 3];

fn number(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// Two outlines with the same contours, and the same nodes in each.
#[derive(Debug, Clone, PartialEq)]
pub struct Pair {
    from: Table,
    to: Table,
}

fn length(a: &Node, b: &Node) -> f64 {
    dist(a.anchor, a.right) + dist(a.right, b.left) + dist(b.left, b.anchor)
}

/// `run` with `count` nodes: its longest segment is halved until there are
/// enough. Its shape stays.
fn with_nodes(run: &[Node], closed: bool, count: usize) -> Vec<Node> {
    let mut out = run.to_vec();
    if let [only] = run {
        return vec![*only; count.max(1)];
    }
    while !out.is_empty() && out.len() < count {
        let n = out.len();
        let segments = if closed { n } else { n - 1 };
        let mut best = (0, f64::NEG_INFINITY);
        for s in 0..segments {
            let l = length(&out[s], &out[(s + 1) % n]);
            if l > best.1 {
                best = (s, l);
            }
        }
        let (i, j) = (best.0, (best.0 + 1) % n);
        let (a, b) = split(
            [out[i].anchor, out[i].right, out[j].left, out[j].anchor],
            0.5,
        );
        out[i].right = a[1];
        out[j].left = b[2];
        let mid = Node {
            anchor: a[3],
            left: a[2],
            right: b[1],
        };
        out.insert(i + 1, mid);
    }
    out
}

fn middle(run: &[Node]) -> P {
    let n = run.len().max(1) as f64;
    let sum = run
        .iter()
        .fold([0.0, 0.0], |s, p| [s[0] + p.anchor[0], s[1] + p.anchor[1]]);
    sum.map(|v| v / n)
}

/// Closed `b`, with as many nodes as `a`, started and turned so its nodes lie
/// nearest to those of `a`.
fn aligned(a: &[Node], b: Vec<Node>) -> Vec<Node> {
    let n = a.len();
    if n < 2 {
        return b;
    }
    let (ca, cb) = (middle(a), middle(&b));
    let backward: Vec<Node> = b.iter().rev().map(Node::swapped).collect();
    let mut best = (f64::INFINITY, b.clone());
    for candidate in [b, backward] {
        for shift in 0..n {
            let cost: f64 = (0..n)
                .map(|i| {
                    let (p, q) = (a[i].anchor, candidate[(i + shift) % n].anchor);
                    let d = [0, 1].map(|k| p[k] - ca[k] - (q[k] - cb[k]));
                    d[0] * d[0] + d[1] * d[1]
                })
                .sum();
            if cost < best.0 - 1e-9 {
                let mut turned = candidate.clone();
                turned.rotate_left(shift);
                best = (cost, turned);
            }
        }
    }
    best.1
}

/// `from` and `to` with the same nodes: contours one of them lacks grow out
/// of the middle of the other's. An error where one contour is open and the
/// other closed.
pub fn matched(from: &Table, to: &Table) -> Result<Pair, String> {
    let runs = |t: &Table| -> Vec<(Vec<Node>, bool)> {
        let of = t.contours().into_iter();
        of.map(|c| (t.nodes[c.from..c.to].to_vec(), c.open))
            .collect()
    };
    let (mut a, mut b) = (runs(from), runs(to));
    let point = |(run, open): &(Vec<Node>, bool)| {
        (vec![Node::corner(middle(run)); run.len().max(1)], *open)
    };
    while a.len() < b.len() {
        a.push(point(&b[a.len()]));
    }
    while b.len() < a.len() {
        b.push(point(&a[b.len()]));
    }
    let mut pair = Pair {
        from: Table::default(),
        to: Table::default(),
    };
    for (at, ((ra, open), (rb, other))) in a.into_iter().zip(b).enumerate() {
        if open != other {
            return Err(format!(
                "contour {} is open in one shape and closed in the other",
                at + 1
            ));
        }
        let n = ra.len().max(rb.len());
        let differ = ra.len() != rb.len();
        let ra = with_nodes(&ra, !open, n);
        let mut rb = with_nodes(&rb, !open, n);
        if differ && !open {
            rb = aligned(&ra, rb);
        }
        for (table, run) in [(&mut pair.from, ra), (&mut pair.to, rb)] {
            table.starts.push(table.nodes.len());
            table.open.push(open);
            table.nodes.extend(run);
        }
    }
    Ok(pair)
}

impl Pair {
    /// The outline `t` of the way between the two.
    pub fn at(&self, t: f64) -> Table {
        let nodes = self.from.nodes.iter().zip(&self.to.nodes);
        let between = nodes.map(|(a, b)| Node {
            anchor: lerp(a.anchor, b.anchor, t),
            left: lerp(a.left, b.left, t),
            right: lerp(a.right, b.right, t),
        });
        Table {
            nodes: between.collect(),
            ..self.from.clone()
        }
    }
}

/// The colour `t` of the way between two.
pub fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb {
    let t = if t.is_finite() { t } else { 0.0 }.clamp(0.0, 1.0);
    [0, 1, 2].map(|i| number(a[i], b[i], t).round().clamp(0.0, 255.0))
}

/// The steps that let one colour run into the other: the largest difference
/// of a channel.
pub fn smooth_steps(a: Rgb, b: Rgb) -> usize {
    let most = (0..3).map(|i| (a[i] - b[i]).abs()).fold(0.0, f64::max);
    most.round() as usize
}

/// A colour of a gradient, its place on the ramp and where, from the stop
/// before it, the colour is halfway; both 0 to 100.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stop {
    pub rgb: Rgb,
    pub location: f64,
    pub midpoint: f64,
}

const MIDDLE: f64 = 50.0;

/// One colour as a gradient.
pub fn solid(rgb: Rgb) -> Vec<Stop> {
    [0.0, 100.0]
        .map(|location| Stop {
            rgb,
            location,
            midpoint: MIDDLE,
        })
        .to_vec()
}

fn color_at(stops: &[Stop], location: f64) -> Rgb {
    let (Some(first), Some(last)) = (stops.first(), stops.last()) else {
        return [0.0; 3];
    };
    if location <= first.location {
        return first.rgb;
    }
    let span = stops
        .windows(2)
        .find(|w| location >= w[0].location && location <= w[1].location);
    let Some([p, q]) = span.filter(|_| location < last.location) else {
        return last.rgb;
    };
    let wide = q.location - p.location;
    let t = if wide <= 0.0 {
        0.0
    } else {
        (location - p.location) / wide
    };
    let m = q.midpoint.clamp(1.0, 99.0) / 100.0;
    let t = if t <= m {
        t / m * 0.5
    } else {
        0.5 + (t - m) / (1.0 - m) * 0.5
    };
    [0, 1, 2].map(|i| number(p.rgb[i], q.rgb[i], t).round())
}

/// Two gradients with their stops in the same places. An error where that
/// would move a midpoint.
pub fn matched_ramps(a: &[Stop], b: &[Stop]) -> Result<(Vec<Stop>, Vec<Stop>), String> {
    if a.is_empty() || b.is_empty() {
        return Err("a gradient has no stops".to_string());
    }
    let sorted = |stops: &[Stop]| {
        let mut out = stops.to_vec();
        out.sort_by(|p, q| p.location.total_cmp(&q.location));
        out
    };
    let (a, b) = (sorted(a), sorted(b));
    let near = |(p, q): (&Stop, &Stop)| (p.location - q.location).abs() < 1e-6;
    if a.len() == b.len() && a.iter().zip(&b).all(near) {
        return Ok((a, b));
    }
    let moved = |stops: &[Stop]| {
        let ends = stops.iter().skip(1);
        ends.into_iter().any(|s| (s.midpoint - MIDDLE).abs() > 1e-6)
    };
    if moved(&a) || moved(&b) {
        return Err(
            "the gradients have their stops in different places, and one has a midpoint that is \
             not at 50 %"
                .to_string(),
        );
    }
    let mut places: Vec<f64> = a.iter().chain(&b).map(|s| s.location).collect();
    places.sort_by(f64::total_cmp);
    places.dedup();
    let at = |stops: &[Stop]| -> Vec<Stop> {
        let stop = |location: &f64| Stop {
            rgb: color_at(stops, *location),
            location: *location,
            midpoint: MIDDLE,
        };
        places.iter().map(stop).collect()
    };
    Ok((at(&a), at(&b)))
}

/// The gradient `t` of the way between two whose stops match.
pub fn mix_ramps(a: &[Stop], b: &[Stop], t: f64) -> Vec<Stop> {
    let between = a.iter().zip(b).map(|(p, q)| Stop {
        rgb: mix(p.rgb, q.rgb, t),
        location: number(p.location, q.location, t),
        midpoint: number(p.midpoint, q.midpoint, t),
    });
    between.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::Table;

    fn run(points: &[P]) -> Table {
        Table::of_run(points.iter().copied().map(Node::corner).collect(), false)
    }

    #[test]
    fn a_triangle_gets_the_nodes_of_a_square_and_keeps_its_shape() {
        let square = Table::of_box([0.0, 0.0, 10.0, 10.0]);
        let triangle = run(&[[30.0, 0.0], [40.0, 0.0], [30.0, 30.0]]);
        let pair = matched(&square, &triangle).unwrap();
        assert_eq!(pair.to.nodes.len(), 4);
        assert_eq!(pair.to.bounds(), triangle.bounds());
        assert_eq!(pair.at(0.0), pair.from);
        assert_eq!(pair.at(0.5).bounds().unwrap()[1], 15.0);
    }

    #[test]
    fn a_contour_one_shape_lacks_grows_from_a_point() {
        let mut ring = Table::of_box([0.0, 0.0, 10.0, 10.0]);
        let hole = Table::of_box([4.0, 4.0, 6.0, 6.0]);
        ring.starts.push(4);
        ring.open.push(false);
        ring.nodes.extend(hole.nodes);
        let pair = matched(&Table::of_box([0.0, 20.0, 10.0, 30.0]), &ring).unwrap();
        assert_eq!(pair.at(0.0).nodes[4].anchor, [5.0, 5.0]);
        let open = Table::of_run(vec![Node::corner([0.0, 0.0]); 2], true);
        assert!(matched(&ring, &open).is_err());
    }

    #[test]
    fn colours_mix_and_the_steps_follow_the_widest_channel() {
        assert_eq!(mix([0.0; 3], [255.0, 0.0, 1.0], 0.5), [128.0, 0.0, 1.0]);
        assert_eq!(smooth_steps([0.0, 9.0, 0.0], [10.0, 0.0, 0.0]), 10);
    }

    #[test]
    fn gradients_get_each_others_stops() {
        let a = solid([0.0; 3]);
        let mut b = solid([200.0; 3]);
        b.insert(
            1,
            Stop {
                rgb: [0.0; 3],
                location: 50.0,
                midpoint: 50.0,
            },
        );
        let (a, b) = matched_ramps(&a, &b).unwrap();
        assert_eq!((a.len(), b.len()), (3, 3));
        assert_eq!(mix_ramps(&a, &b, 0.5)[0].rgb, [100.0; 3]);
        let mut moved = b.clone();
        moved[1].midpoint = 20.0;
        assert!(matched_ramps(&moved, &solid([0.0; 3])).is_err());
    }
}
