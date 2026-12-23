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

//! The DRAWN EDGES of an arrangement (engine ADR 1508): what a person sees
//! as one edge, the part of a path between two places where paths meet.
//!
//! The face walk splits a path at every anchor as well as at every
//! crossing, so its edges are pieces. Here the pieces are chained through
//! the vertices nothing else meets, and each chain is an open path (a
//! closed one, when a path meets nothing at all) with the faces on its two
//! sides. The segment that only closes an open subpath is an edge nobody
//! drew: it is listed, and says so.

use std::collections::{BTreeMap, HashMap};

use paged_model::PathAnchor;

use crate::planar_dcel::{Dcel, P};

/// One edge between two meeting points.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanarEdge {
    /// The id of its first piece in the pieces' own order
    /// ([`crate::planar::PlanarFace::edge_ids`]): stable for the same
    /// inputs, and no two edges share a piece.
    pub id: String,
    /// The inputs that draw it (more than one where they coincide).
    pub inputs: Vec<usize>,
    /// The curve, open unless `closed`.
    pub anchors: Vec<PathAnchor>,
    /// The path meets nothing: the edge is its whole outline.
    pub closed: bool,
    /// Some input draws it. `false` for the segment that only closes an
    /// open subpath.
    pub drawn: bool,
    /// Every piece of it, in walk order.
    pub pieces: Vec<String>,
    /// The faces it bounds (none, one or two; a face on both sides once).
    pub face_ids: Vec<String>,
}

fn point(p: P) -> (f32, f32) {
    (p.0 as f32, p.1 as f32)
}

/// Every edge of `dcel`, in the order of the ids. `names` are the pieces'
/// ids, `undrawn` the pieces no input draws, `face_of` the output face of
/// each elementary face.
pub(crate) fn drawn_edges(
    dcel: &Dcel,
    names: &[String],
    undrawn: &[bool],
    face_of: &[Option<usize>],
    face_ids: &[String],
) -> Vec<PlanarEdge> {
    let mut incident: HashMap<u32, Vec<usize>> = HashMap::new();
    for (e, edge) in dcel.edges.iter().enumerate() {
        incident.entry(edge.v0).or_default().push(e);
        incident.entry(edge.v1).or_default().push(e);
    }
    // The piece that carries on from `e` through `v`: the only other one
    // there, drawn by the same inputs.
    let onward = |e: usize, v: u32| -> Option<usize> {
        let [a, b] = incident[&v][..] else {
            return None;
        };
        let other = if a == e { b } else { a };
        (other != e
            && dcel.edges[other].toggles == dcel.edges[e].toggles
            && undrawn[other] == undrawn[e])
            .then_some(other)
    };

    let mut taken = vec![false; dcel.edges.len()];
    let mut out: BTreeMap<(Vec<u32>, usize), PlanarEdge> = BTreeMap::new();
    for start in 0..dcel.edges.len() {
        if taken[start] {
            continue;
        }
        // Back to where the chain begins, then forward along it.
        let (mut first, mut from) = (start, dcel.edges[start].v0);
        let mut closed = dcel.edges[start].v0 == dcel.edges[start].v1;
        while let Some(prev) = onward(first, from) {
            if prev == start {
                closed = true;
                (first, from) = (start, dcel.edges[start].v0);
                break;
            }
            let edge = &dcel.edges[prev];
            from = if edge.v0 == from { edge.v1 } else { edge.v0 };
            first = prev;
        }
        let mut walk: Vec<u32> = Vec::new();
        let (mut e, mut at) = (first, from);
        loop {
            taken[e] = true;
            let forward = dcel.edges[e].v0 == at;
            walk.push((2 * e + usize::from(!forward)) as u32);
            at = if forward {
                dcel.edges[e].v1
            } else {
                dcel.edges[e].v0
            };
            match onward(e, at) {
                Some(next) if !taken[next] => e = next,
                _ => break,
            }
        }

        let curves: Vec<_> = walk.iter().map(|h| dcel.cubic(*h)).collect();
        let last = curves[curves.len() - 1];
        let mut anchors: Vec<PathAnchor> = Vec::with_capacity(curves.len() + 1);
        for (i, c) in curves.iter().enumerate() {
            let left = match i {
                0 if closed => last.c2,
                0 => c.p0,
                _ => curves[i - 1].c2,
            };
            anchors.push(PathAnchor {
                anchor: point(c.p0),
                left: point(left),
                right: point(c.c1),
            });
        }
        if !closed {
            anchors.push(PathAnchor {
                anchor: point(last.p3),
                left: point(last.c2),
                right: point(last.p3),
            });
        }

        let mut faces: Vec<usize> = walk
            .iter()
            .flat_map(|h| [dcel.he_face[*h as usize], dcel.he_face[(*h ^ 1) as usize]])
            .filter_map(|f| face_of.get(f as usize).copied().flatten())
            .collect();
        faces.sort_unstable();
        faces.dedup();
        let rank = |piece: usize| -> usize {
            names[piece]
                .rsplit('~')
                .next()
                .and_then(|n| n.parse().ok())
                .unwrap_or(usize::MAX)
        };
        let lowest = walk
            .iter()
            .map(|h| (*h >> 1) as usize)
            .min_by_key(|p| rank(*p))
            .unwrap_or(first);
        let toggles = dcel.edges[lowest].toggles.clone();
        out.insert(
            (toggles.clone(), rank(lowest)),
            PlanarEdge {
                id: names[lowest].clone(),
                inputs: toggles.iter().map(|i| *i as usize).collect(),
                anchors,
                closed,
                drawn: !undrawn[lowest],
                pieces: walk
                    .iter()
                    .map(|h| names[(*h >> 1) as usize].clone())
                    .collect(),
                face_ids: faces.iter().map(|f| face_ids[*f].clone()).collect(),
            },
        );
    }
    out.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::planar::build_arrangement_open;

    fn corner(x: f32, y: f32) -> PathAnchor {
        PathAnchor {
            anchor: (x, y),
            left: (x, y),
            right: (x, y),
        }
    }

    fn square(x: f32, y: f32, side: f32) -> (Vec<PathAnchor>, Vec<usize>) {
        (
            vec![
                corner(x, y),
                corner(x + side, y),
                corner(x + side, y + side),
                corner(x, y + side),
            ],
            vec![0],
        )
    }

    fn ends(e: &PlanarEdge) -> [(f32, f32); 2] {
        let mut ends = [e.anchors[0].anchor, e.anchors[e.anchors.len() - 1].anchor];
        ends.sort_by(|a, b| a.partial_cmp(b).unwrap());
        ends
    }

    #[test]
    fn two_squares_have_four_edges_between_their_two_crossings() {
        let inputs = vec![square(0.0, 0.0, 60.0), square(30.0, 30.0, 60.0)];
        let arr = build_arrangement_open(&inputs, &[]).expect("arrangement");
        let edges = arr.edges();
        assert_eq!(edges.len(), 4, "{edges:?}");
        for e in &edges {
            assert!(e.drawn && !e.closed);
            assert_eq!(ends(e), [(30.0, 60.0), (60.0, 30.0)], "{e:?}");
            assert_eq!(e.inputs.len(), 1);
            assert!(!e.face_ids.is_empty());
        }
        // Inside: one corner. Outside: three.
        let mut corners: Vec<(usize, usize)> = edges
            .iter()
            .map(|e| (e.inputs[0], e.anchors.len() - 2))
            .collect();
        corners.sort_unstable();
        assert_eq!(corners, [(0, 1), (0, 3), (1, 1), (1, 3)]);
        // The corner of one square inside the other parts two faces.
        assert_eq!(edges.iter().filter(|e| e.face_ids.len() == 2).count(), 2);
        // The edges are the faces' pieces, each in one edge.
        let mut pieces: Vec<String> = edges.iter().flat_map(|e| e.pieces.clone()).collect();
        let n = pieces.len();
        pieces.sort();
        pieces.dedup();
        assert_eq!(pieces.len(), n);
        for id in arr.faces.iter().flat_map(|f| &f.edge_ids) {
            assert!(pieces.contains(id), "{id}");
        }
        // Asked again, the same.
        let again = build_arrangement_open(&inputs, &[]).expect("again").edges();
        assert_eq!(edges, again);
    }

    #[test]
    fn a_path_that_meets_nothing_is_one_closed_edge() {
        let inputs = vec![square(0.0, 0.0, 100.0), square(20.0, 20.0, 40.0)];
        let edges = build_arrangement_open(&inputs, &[])
            .expect("arrangement")
            .edges();
        assert_eq!(edges.len(), 2);
        for e in &edges {
            assert!(e.closed && e.drawn);
            assert_eq!(e.anchors.len(), 4);
        }
        assert_eq!(edges[0].face_ids.len(), 1);
        assert_eq!(edges[1].face_ids.len(), 2);
    }

    #[test]
    fn a_side_two_paths_share_belongs_to_both() {
        let inputs = vec![square(0.0, 0.0, 50.0), square(50.0, 0.0, 50.0)];
        let edges = build_arrangement_open(&inputs, &[])
            .expect("arrangement")
            .edges();
        let shared: Vec<_> = edges.iter().filter(|e| e.inputs == [0, 1]).collect();
        assert_eq!(shared.len(), 1, "{edges:?}");
        assert_eq!(ends(shared[0]), [(50.0, 0.0), (50.0, 50.0)]);
        assert_eq!(shared[0].face_ids.len(), 2);
        assert_eq!(edges.len(), 3);
    }

    #[test]
    fn the_segment_that_closes_an_open_path_is_not_drawn() {
        let mut open = square(0.0, 0.0, 50.0);
        open.0.rotate_left(1); // from the top right round to the top left
        let inputs = vec![open, square(200.0, 0.0, 10.0)];
        let arr = build_arrangement_open(&inputs, &[vec![true], vec![false]]).expect("arrangement");
        let edges = arr.edges();
        let undrawn: Vec<_> = edges.iter().filter(|e| !e.drawn).collect();
        assert_eq!(undrawn.len(), 1);
        assert_eq!(ends(undrawn[0]), [(0.0, 0.0), (50.0, 0.0)]);
        assert_eq!(arr.gaps[0].chord_edge_ids, undrawn[0].pieces);
        let drawn = edges.iter().find(|e| e.drawn && e.inputs == [0]).unwrap();
        assert_eq!(drawn.anchors.len(), 4);
        assert!(!drawn.closed);
    }
}
