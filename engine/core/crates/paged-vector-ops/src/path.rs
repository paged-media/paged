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

//! Paths as the operations pass them on: a table of anchors with the starts
//! of its contours and which of them are open.

use paged_geom::affine64::{self, Affine64};
use paged_model::PathAnchor;

use crate::locate::{segment, segment_count, split, Cubic};

/// A point, `[x, y]`.
pub type P = [f64; 2];

/// `[top, left, bottom, right]`.
pub type Box4 = [f64; 4];

pub fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1]]
}

pub fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}

/// Points along `line`, its corners and one at least every `step` between
/// them.
pub fn walked(line: &[P], step: f64) -> Vec<P> {
    let mut out: Vec<P> = line.first().copied().into_iter().collect();
    for w in line.windows(2) {
        let n = (dist(w[0], w[1]) / step).ceil().clamp(1.0, 10_000.0) as usize;
        out.extend((1..=n).map(|k| {
            let t = k as f64 / n as f64;
            [
                w[0][0] + (w[1][0] - w[0][0]) * t,
                w[0][1] + (w[1][1] - w[0][1]) * t,
            ]
        }));
    }
    out
}

pub fn dist(a: P, b: P) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

pub fn lerp(a: P, b: P, t: f64) -> P {
    [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}

/// The image of `p` under `m`.
pub fn map(m: &Affine64, p: P) -> P {
    let (x, y) = affine64::apply(m, (p[0], p[1]));
    [x, y]
}

/// How much `m` enlarges a length, on average over its two axes; 1 for a map
/// that flattens everything.
pub fn scale_of(m: &Affine64) -> f64 {
    let s = (m[0].hypot(m[1]) + m[2].hypot(m[3])) / 2.0;
    if s > 0.0 {
        s
    } else {
        1.0
    }
}

/// An anchor with the handle of the segment before it (`left`) and of the one
/// after it (`right`), both absolute.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub anchor: P,
    pub left: P,
    pub right: P,
}

impl Node {
    pub fn corner(p: P) -> Node {
        Node {
            anchor: p,
            left: p,
            right: p,
        }
    }

    pub fn map(&self, m: &Affine64) -> Node {
        Node {
            anchor: map(m, self.anchor),
            left: map(m, self.left),
            right: map(m, self.right),
        }
    }

    /// Moved by `d`, its handles with it.
    pub fn moved(&self, d: P) -> Node {
        Node {
            anchor: add(self.anchor, d),
            left: add(self.left, d),
            right: add(self.right, d),
        }
    }

    /// Walked the other way.
    pub fn swapped(&self) -> Node {
        Node {
            anchor: self.anchor,
            left: self.right,
            right: self.left,
        }
    }
}

impl From<&PathAnchor> for Node {
    fn from(a: &PathAnchor) -> Node {
        let p = |(x, y): (f32, f32)| [f64::from(x), f64::from(y)];
        Node {
            anchor: p(a.anchor),
            left: p(a.left),
            right: p(a.right),
        }
    }
}

impl From<&Node> for PathAnchor {
    fn from(n: &Node) -> PathAnchor {
        let p = |[x, y]: P| (x as f32, y as f32);
        PathAnchor {
            anchor: p(n.anchor),
            left: p(n.left),
            right: p(n.right),
        }
    }
}

/// A contour's place in a [`Table`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Contour {
    pub from: usize,
    pub to: usize,
    pub open: bool,
}

/// A path of one or more contours. No `starts`: one contour. A contour with no
/// flag is closed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Table {
    pub nodes: Vec<Node>,
    pub starts: Vec<usize>,
    pub open: Vec<bool>,
}

impl Table {
    pub fn of_run(nodes: Vec<Node>, open: bool) -> Table {
        Table {
            nodes,
            starts: vec![0],
            open: vec![open],
        }
    }

    /// The four corners of `[top, left, bottom, right]`, closed.
    pub fn of_box([top, left, bottom, right]: Box4) -> Table {
        let corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
        Table::of_run(corners.map(Node::corner).to_vec(), false)
    }

    /// The contours that hold an anchor, in order.
    pub fn contours(&self) -> Vec<Contour> {
        let n = self.nodes.len();
        if n == 0 {
            return Vec::new();
        }
        let starts = if self.starts.is_empty() {
            &[0][..]
        } else {
            &self.starts[..]
        };
        starts
            .iter()
            .enumerate()
            .filter_map(|(i, &from)| {
                let to = starts.get(i + 1).copied().unwrap_or(n);
                let open = self.open.get(i).copied().unwrap_or(false);
                (to > from && to <= n).then_some(Contour { from, to, open })
            })
            .collect()
    }

    /// The contour anchor `index` is in.
    pub fn contour_of(&self, index: usize) -> Option<Contour> {
        self.contours()
            .into_iter()
            .find(|c| (c.from..c.to).contains(&index))
    }

    pub fn map(&self, m: &Affine64) -> Table {
        Table {
            nodes: self.nodes.iter().map(|n| n.map(m)).collect(),
            starts: self.starts.clone(),
            open: self.open.clone(),
        }
    }

    /// The table through a map that bends it, none when a point has no image.
    /// A straight segment stays one; a curve is halved until its image is
    /// within `tolerance` of what is drawn, halfway along each part.
    pub fn through(&self, map: impl Fn(P) -> Option<P>, tolerance: f64) -> Option<Table> {
        let mut out = Table {
            open: self.open.clone(),
            ..Table::default()
        };
        for c in self.contours() {
            let run = &self.nodes[c.from..c.to];
            let first = out.nodes.len();
            out.starts.push(first);
            let node = &run[0];
            out.nodes.push(Node {
                anchor: map(node.anchor)?,
                left: map(node.left)?,
                right: map(node.right)?,
            });
            let segments = segment_count(run.len(), !c.open);
            for i in 0..segments {
                let parts = parts_through(segment(run, i), &map, tolerance)?;
                let last = parts.len() - 1;
                for (k, [_, right, left, anchor]) in parts.into_iter().enumerate() {
                    let before = out.nodes.len() - 1;
                    out.nodes[before].right = right;
                    if k == last && i + 1 == segments && !c.open {
                        out.nodes[first].left = left;
                    } else {
                        out.nodes.push(Node {
                            anchor,
                            left,
                            right: anchor,
                        });
                    }
                }
            }
            if c.open {
                let end = out.nodes.len() - 1;
                out.nodes[end].right = map(run[run.len() - 1].right)?;
            }
        }
        Some(out)
    }

    /// The box around every anchor and handle.
    pub fn bounds(&self) -> Option<Box4> {
        let points = self.nodes.iter().flat_map(|n| [n.anchor, n.left, n.right]);
        box_of(points)
    }

    /// Every contour walked the other way, each in its own place: an open one
    /// from its other end, a closed one from the anchor it started at.
    pub fn reversed(&self) -> Table {
        let mut nodes = Vec::with_capacity(self.nodes.len());
        for c in self.contours() {
            nodes.extend(reversed_run(&self.nodes[c.from..c.to], !c.open));
        }
        Table {
            nodes,
            starts: self.starts.clone(),
            open: self.open.clone(),
        }
    }
}

/// How far a handle may be off the chord of a segment that counts as
/// straight: the engine keeps coordinates to 1/64 pt.
const STRAIGHT: f64 = 0.02;

fn is_straight([a, b, c, d]: Cubic) -> bool {
    let by = sub(d, a);
    let long = by[0].hypot(by[1]);
    let off = |p: P| match long > 0.0 {
        true => (by[0] * (p[1] - a[1]) - by[1] * (p[0] - a[0])).abs() / long,
        false => dist(p, a),
    };
    off(b) <= STRAIGHT && off(c) <= STRAIGHT
}

/// The images of the parts of a segment.
fn parts_through(of: Cubic, map: &impl Fn(P) -> Option<P>, tolerance: f64) -> Option<Vec<Cubic>> {
    let image = |[a, b, c, d]: Cubic| Some([map(a)?, map(b)?, map(c)?, map(d)?]);
    let middle = |[a, b, c, d]: Cubic| cubic_at(a, b, c, d, 0.5);
    if is_straight(of) {
        return Some(vec![image(of)?]);
    }
    let mut out = Vec::new();
    let mut waiting = vec![of];
    while let Some(part) = waiting.pop() {
        let there = image(part)?;
        let off = dist(middle(there), map(middle(part))?);
        if off > tolerance && out.len() + waiting.len() < 256 {
            let (head, tail) = split(part, 0.5);
            waiting.extend([tail, head]);
        } else {
            out.push(there);
        }
    }
    Some(out)
}

/// The box around `points`; none for none.
pub fn box_of(points: impl IntoIterator<Item = P>) -> Option<Box4> {
    let mut out: Option<Box4> = None;
    for [x, y] in points {
        let b = out.get_or_insert([y, x, y, x]);
        *b = [b[0].min(y), b[1].min(x), b[2].max(y), b[3].max(x)];
    }
    out
}

/// The box around `b` drawn through `m`.
pub fn box_through(b: Box4, m: &Affine64) -> Box4 {
    let [top, left, bottom, right] = b;
    let corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    box_of(corners.map(|p| map(m, p))).unwrap_or(b)
}

/// Whether two boxes share a point, an edge included.
pub fn boxes_meet(a: Box4, b: Box4) -> bool {
    a[1] <= b[3] && b[1] <= a[3] && a[0] <= b[2] && b[0] <= a[2]
}

/// `b` with `r` more on every side.
pub fn grown(b: Box4, r: f64) -> Box4 {
    [b[0] - r, b[1] - r, b[2] + r, b[3] + r]
}

/// `run` walked the other way: a closed one keeps its first anchor first.
pub fn reversed_run(run: &[Node], closed: bool) -> Vec<Node> {
    match run {
        [first, rest @ ..] if closed => std::iter::once(first)
            .chain(rest.iter().rev())
            .map(Node::swapped)
            .collect(),
        _ => run.iter().rev().map(Node::swapped).collect(),
    }
}

/// The point at `t` of the cubic `p0 p1 p2 p3`.
pub fn cubic_at(p0: P, p1: P, p2: P, p3: P, t: f64) -> P {
    let s = 1.0 - t;
    let w = [s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t];
    let axis = |i: usize| w[0] * p0[i] + w[1] * p1[i] + w[2] * p2[i] + w[3] * p3[i];
    [axis(0), axis(1)]
}

/// Points along `run`, `samples` to a curved segment and none inside a
/// straight one; `close` adds the segment back to the start.
pub fn flatten(run: &[Node], close: bool, samples: usize) -> Vec<P> {
    let n = run.len();
    let Some(first) = run.first() else {
        return Vec::new();
    };
    let mut out = vec![first.anchor];
    for i in 0..if close { n } else { n - 1 } {
        let (a, b) = (&run[i], &run[(i + 1) % n]);
        if a.right == a.anchor && b.left == b.anchor {
            out.push(b.anchor);
            continue;
        }
        for s in 1..=samples {
            let t = s as f64 / samples as f64;
            out.push(cubic_at(a.anchor, a.right, b.left, b.anchor, t));
        }
    }
    out
}

/// How finely [`flatten`] is asked where nothing says otherwise.
pub const SAMPLES: usize = 12;

/// The area `run` encloses, signed by the way it is walked.
pub fn signed_area(run: &[Node]) -> f64 {
    if run.len() < 2 {
        return 0.0;
    }
    let ring = flatten(run, true, SAMPLES);
    let mut sum = 0.0;
    let mut prev = ring[ring.len() - 1];
    for &p in &ring {
        sum += prev[0] * p[1] - p[0] * prev[1];
        prev = p;
    }
    sum / 2.0
}

/// Whether `p` is inside the polygon `ring` (even-odd).
pub fn in_polygon(p: P, ring: &[P]) -> bool {
    if ring.len() < 3 {
        return false;
    }
    let mut inside = false;
    let mut j = ring[ring.len() - 1];
    for &i in ring {
        if (i[1] > p[1]) != (j[1] > p[1])
            && p[0] < (j[0] - i[0]) * (p[1] - i[1]) / (j[1] - i[1]) + i[0]
        {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// The contours of `table` as polygons, each closed.
pub fn rings(table: &Table) -> Vec<Vec<P>> {
    let contours = table.contours();
    let ring = |c: &Contour| flatten(&table.nodes[c.from..c.to], true, SAMPLES);
    contours.iter().map(ring).collect()
}

/// Whether `p` is inside `rings` (even-odd).
pub fn in_rings(p: P, rings: &[Vec<P>]) -> bool {
    rings.iter().filter(|ring| in_polygon(p, ring)).count() % 2 == 1
}

/// Whether `p` is inside `table` (even-odd over its contours, each closed).
pub fn in_table(p: P, table: &Table) -> bool {
    in_rings(p, &rings(table))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn curved(p: P, l: P, r: P) -> Node {
        Node {
            anchor: p,
            left: l,
            right: r,
        }
    }

    #[test]
    fn a_closed_contour_keeps_its_start_when_reversed_and_an_open_one_does_not() {
        let a = curved([0.0, 0.0], [-1.0, 0.0], [1.0, 0.0]);
        let b = Node::corner([10.0, 0.0]);
        let c = Node::corner([10.0, 10.0]);
        let table = |open| Table {
            nodes: vec![a, b, c, a, b],
            starts: vec![0, 3],
            open: vec![open, true],
        };
        let closed = table(false).reversed();
        assert_eq!(closed.nodes[..3], [a.swapped(), c, b]);
        assert_eq!(closed.nodes[3..], [b, a.swapped()]);
        assert_eq!(table(true).reversed().nodes[..3], [c, b, a.swapped()]);
        assert_eq!(table(true).reversed().reversed(), table(true));
    }

    #[test]
    fn a_hole_is_outside_the_table() {
        let mut t = Table::of_box([0.0, 0.0, 10.0, 10.0]);
        t.nodes.extend(Table::of_box([4.0, 4.0, 6.0, 6.0]).nodes);
        t.starts.push(4);
        assert!(in_table([1.0, 1.0], &t));
        assert!(!in_table([5.0, 5.0], &t));
        assert_eq!(signed_area(&t.nodes[..4]), 100.0);
    }

    #[test]
    fn a_start_past_the_end_is_no_contour() {
        let t = Table {
            nodes: vec![Node::corner([0.0, 0.0]); 2],
            starts: vec![0, 2],
            open: vec![],
        };
        assert_eq!(t.contours().len(), 1);
    }
}
