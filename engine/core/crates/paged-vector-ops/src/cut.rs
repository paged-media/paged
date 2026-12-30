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

//! Cutting closed paths along a line. The line becomes a sliver a sixteenth
//! of a point wide, the arrangement of the path and the sliver says which
//! regions are the path's alone, and the edges the sliver left are drawn back
//! onto the line, so two pieces meet along it.

use paged_geom::planar;
use paged_model::PathAnchor;

use crate::compound::oriented_for_holes;
use crate::locate::nearest_on_line;
use crate::path::{add, dist, sub, Node, Table, P};

/// How wide the sliver is, in points.
pub const WIDTH: f64 = 1.0 / 16.0;
const SNAP: f64 = WIDTH / 2.0 + 1.0 / 64.0;
/// A region smaller than this is no piece.
const SMALLEST: f64 = 4.0 * WIDTH * WIDTH;
/// How far a corner of the sliver may reach, in half widths.
const MITRE: f64 = 4.0;
/// How far an anchor may slide along its edge to reach the line, in snaps.
const SLIDE: f64 = 16.0;

fn without_repeats(line: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &p in line {
        if out.last().is_none_or(|last| dist(p, *last) > 1e-9) {
            out.push(p);
        }
    }
    out
}

/// The outline of a stroke `width` wide along `line`, its corners mitred. None
/// for a line of one point.
pub fn sliver(line: &[P], width: f64) -> Option<Vec<P>> {
    let line = without_repeats(line);
    if line.len() < 2 || !(width > 0.0 && width.is_finite()) {
        return None;
    }
    let h = width / 2.0;
    let normals: Vec<P> = line
        .windows(2)
        .map(|w| {
            let d = sub(w[1], w[0]);
            let len = d[0].hypot(d[1]);
            [-d[1] / len, d[0] / len]
        })
        .collect();
    let mut left = Vec::with_capacity(line.len() * 2);
    let mut right = Vec::with_capacity(line.len());
    for (i, p) in line.iter().enumerate() {
        let before = normals[i.saturating_sub(1)];
        let after = normals[i.min(normals.len() - 1)];
        let m = add(before, after);
        let len = m[0].hypot(m[1]);
        let off = if len < 1e-9 {
            [before[0] * h, before[1] * h]
        } else {
            let to = [m[0] / len, m[1] / len];
            let cos = before[0] * to[0] + before[1] * to[1];
            let reach = (h / cos.max(1e-9)).min(MITRE * h);
            [to[0] * reach, to[1] * reach]
        };
        left.push(add(*p, off));
        right.push(sub(*p, off));
    }
    left.extend(right.into_iter().rev());
    Some(left)
}

/// Where the line through `from` along `along` meets `line`, nearest first.
fn meets(from: P, along: P, line: &[P]) -> Option<P> {
    let len = along[0].hypot(along[1]);
    if len < 1e-12 {
        return None;
    }
    let d = [along[0] / len, along[1] / len];
    let mut best: Option<f64> = None;
    for w in line.windows(2) {
        let e = sub(w[1], w[0]);
        let den = d[0] * e[1] - d[1] * e[0];
        if den.abs() < 1e-12 {
            continue;
        }
        let to = sub(w[0], from);
        let s = (to[0] * e[1] - to[1] * e[0]) / den;
        let u = (to[0] * d[1] - to[1] * d[0]) / den;
        if (-1e-9..=1.0 + 1e-9).contains(&u) && best.is_none_or(|b| s.abs() < b.abs()) {
            best = Some(s);
        }
    }
    best.map(|s| [from[0] + d[0] * s, from[1] + d[1] * s])
}

/// Which way the edge from `a` to its neighbour `n` leaves `a`.
fn edge_direction(a: &Node, n: &Node, to_next: bool) -> P {
    let (own, facing) = if to_next {
        (a.right, n.left)
    } else {
        (a.left, n.right)
    };
    for p in [own, facing] {
        if dist(p, a.anchor) > 1e-9 {
            return sub(p, a.anchor);
        }
    }
    sub(n.anchor, a.anchor)
}

/// `table` with every anchor within `tolerance` of `line` drawn onto it: along
/// its own edge where one neighbour is off the line, else straight.
fn snapped(table: &Table, line: &[P], tolerance: f64) -> Table {
    let line = without_repeats(line);
    let near = |p: P| nearest_on_line(p, &line).is_some_and(|(_, far, _)| far <= tolerance);
    let snap = |i: usize, a: &Node| {
        let (nearest, far, _) = nearest_on_line(a.anchor, &line)?;
        if far > tolerance || far == 0.0 {
            return None;
        }
        let c = table.contour_of(i)?;
        let len = c.to - c.from;
        let at = i - c.from;
        let prev = &table.nodes[c.from + (at + len - 1) % len];
        let next = &table.nodes[c.from + (at + 1) % len];
        let (prev_near, next_near) = (near(prev.anchor), near(next.anchor));
        let mut target = nearest;
        if len >= 3 && prev_near != next_near {
            let far_one = if next_near { prev } else { next };
            let direction = edge_direction(a, far_one, prev_near);
            if let Some(hit) = meets(a.anchor, direction, &line) {
                if dist(hit, a.anchor) <= SLIDE * tolerance {
                    target = hit;
                }
            }
        }
        let mut out = a.moved(sub(target, a.anchor));
        out.anchor = target;
        Some(out)
    };
    Table {
        nodes: table
            .nodes
            .iter()
            .enumerate()
            .map(|(i, a)| snap(i, a).unwrap_or(*a))
            .collect(),
        starts: table.starts.clone(),
        open: table.open.clone(),
    }
}

/// The region `face` bounds, as a closed path.
pub fn face_table(face: &planar::PlanarFace) -> Table {
    let starts = match face.subpath_starts.is_empty() {
        true => vec![0],
        false => face.subpath_starts.clone(),
    };
    Table {
        nodes: face.anchors.iter().map(Node::from).collect(),
        open: vec![false; starts.len()],
        starts,
    }
}

/// The pieces `line` cuts `path` into, the largest first; fewer than two where
/// it cuts nothing off. `Err`: why the regions could not be found.
pub fn pieces(path: &Table, line: &[P]) -> Result<Vec<Table>, String> {
    let Some(sliver) = sliver(line, WIDTH) else {
        return Ok(Vec::new());
    };
    let inputs = [
        (
            path.nodes.iter().map(PathAnchor::from).collect::<Vec<_>>(),
            path.starts.clone(),
        ),
        (
            sliver
                .into_iter()
                .map(|p| PathAnchor::from(&Node::corner(p)))
                .collect(),
            vec![0],
        ),
    ];
    let found = planar::build_arrangement(&inputs).map_err(|e| e.to_string())?;
    let mut faces: Vec<_> = found
        .faces
        .iter()
        .filter(|f| f.signature == [0] && f.area > SMALLEST && f.anchors.len() >= 3)
        .collect();
    faces.sort_by(|a, b| b.area.total_cmp(&a.area));
    Ok(faces
        .into_iter()
        .map(|f| {
            let piece = snapped(&face_table(f), line, SNAP);
            if piece.contours().len() > 1 {
                oriented_for_holes(&piece)
            } else {
                piece
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::signed_area;

    #[test]
    fn a_square_cut_across_is_two_halves_that_meet_on_the_line() {
        let square = Table::of_box([0.0, 0.0, 10.0, 10.0]);
        let cut = pieces(&square, &[[5.0, -5.0], [5.0, 15.0]]).unwrap();
        assert_eq!(cut.len(), 2);
        for piece in &cut {
            assert!((signed_area(&piece.nodes).abs() - 50.0).abs() < 1e-3);
            assert_eq!(piece.nodes.iter().filter(|n| n.anchor[0] == 5.0).count(), 2);
        }
    }

    #[test]
    fn a_line_that_ends_inside_cuts_nothing_off() {
        let square = Table::of_box([0.0, 0.0, 10.0, 10.0]);
        let cut = pieces(&square, &[[5.0, -5.0], [5.0, 5.0]]).unwrap();
        assert_eq!(cut.len(), 1);
    }

    #[test]
    fn a_corner_of_the_sliver_is_mitred() {
        let s = sliver(&[[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]], 2.0).unwrap();
        assert_eq!(s.len(), 6);
        assert!(dist(s[1], [9.0, 1.0]) < 1e-9, "{:?}", s[1]);
    }
}
