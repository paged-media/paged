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

//! Edge ids and gaps of the planar arrangement (engine ADR 1395).
//!
//! The face walk ([`crate::planar_dcel`]) already holds every edge of
//! the arrangement. This module names them and finds the GAPS.
//!
//! **Edge ids.** `"<toggles>~<n>"`: the inputs the edge separates
//! (the same sorted, `-`-joined index list a face id starts with) and
//! the edge's place among the edges of that set, ordered by its rounded
//! end points and midpoint. The same input geometry gives the same ids,
//! the way face ids work.
//!
//! **Gaps.** Every input subpath is arranged CLOSED: an open one is shut
//! by the segment from its last anchor back to its first, which nobody
//! drew. Where that closing segment is an edge of the arrangement that
//! no other input draws, and at least one of the open path's ends meets
//! no other edge, the boundary has a gap. The faces the gap OPENS are the
//! ones that reach the outside (or an area no input covers) once the
//! undrawn pieces stop separating anything: their outline is closed only
//! by a segment no one drew.

use std::collections::HashMap;

use flo_curves::bezier::path::SimpleBezierPath;
use flo_curves::Coordinate2D;
use paged_model::PathAnchor;

use crate::planar_dcel::{dist, dist_to_polyline, Cubic, Dcel, COINCIDENT_EPS, MERGE_EPS, P};

/// A gap in the arrangement's boundary: an open subpath whose closing
/// segment no input draws, with at least one end that meets no other
/// edge.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanarGap {
    /// `"<input>/<subpath>"`: the open subpath the gap belongs to.
    pub id: String,
    /// The input (index into the request's inputs) the open subpath is
    /// part of.
    pub input: usize,
    /// The subpath's index within that input.
    pub subpath: usize,
    /// Where the drawn path stops: its last anchor.
    pub from: (f32, f32),
    /// Where it starts: its first anchor. The gap spans `from` → `to`.
    pub to: (f32, f32),
    /// Whether `from` / `to` meet no other edge.
    pub dangling: [bool; 2],
    /// The drawn edges of the open subpath that end at the gap.
    pub edge_ids: Vec<String>,
    /// The arrangement edges only the closing segment makes.
    pub chord_edge_ids: Vec<String>,
    /// The faces whose outline the closing segment completes and that
    /// reach the outside without it: the faces the gap opens.
    pub face_ids: Vec<String>,
}

/// The closing segment of one open subpath, on the arrangement's grid.
pub(crate) struct OpenChord {
    input: usize,
    subpath: usize,
    cubic: Cubic,
    flat: Vec<P>,
    bbox: [f64; 4],
}

/// Rounded to the 1/64 pt grid every input is snapped onto.
fn grid(p: P) -> (i64, i64) {
    ((p.0 * 64.0).round() as i64, (p.1 * 64.0).round() as i64)
}

/// One id per edge of `dcel` (module header).
pub(crate) fn edge_ids(dcel: &Dcel) -> Vec<String> {
    let key = |e: usize| {
        let c = &dcel.edges[e].cubic;
        let (a, b) = (grid(c.p0), grid(c.p3));
        let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
        (lo, hi, grid(c.eval(0.5)))
    };
    let mut order: Vec<usize> = (0..dcel.edges.len()).collect();
    order.sort_by(|a, b| {
        dcel.edges[*a]
            .toggles
            .cmp(&dcel.edges[*b].toggles)
            .then_with(|| key(*a).cmp(&key(*b)))
            .then(a.cmp(b))
    });
    let mut ids = vec![String::new(); dcel.edges.len()];
    let mut prev: Option<&[u32]> = None;
    let mut n = 0usize;
    for e in order {
        let toggles = dcel.edges[e].toggles.as_slice();
        if prev != Some(toggles) {
            n = 0;
            prev = Some(toggles);
        }
        let set = toggles
            .iter()
            .map(|i| i.to_string())
            .collect::<Vec<_>>()
            .join("-");
        ids[e] = format!("{set}~{n}");
        n += 1;
    }
    ids
}

/// The closing segments of the subpaths `open` flags, read off `flo`
/// (the snapped inputs the arrangement was built from) so they are the
/// very curves the collision pass split. `open[i][s]` flags subpath `s`
/// of input `i`; a missing entry is a closed subpath.
pub(crate) fn open_chords(
    inputs: &[(Vec<PathAnchor>, Vec<usize>)],
    open: &[Vec<bool>],
    flo: &[Vec<SimpleBezierPath>],
) -> Vec<OpenChord> {
    let mut out = Vec::new();
    for (i, (anchors, starts)) in inputs.iter().enumerate() {
        let Some(flags) = open.get(i) else { continue };
        if !flags.iter().any(|o| *o) || anchors.is_empty() {
            continue;
        }
        // The subpath ranges exactly as `idml_path_to_flo` reads them, so
        // the k-th valid range is `flo[i][k]`.
        let ranges: Vec<(usize, usize)> = if starts.is_empty() {
            vec![(0, anchors.len())]
        } else {
            (0..starts.len())
                .map(|s| {
                    (
                        starts[s],
                        starts.get(s + 1).copied().unwrap_or(anchors.len()),
                    )
                })
                .collect()
        };
        let mut k = 0usize;
        for (s, (start, end)) in ranges.into_iter().enumerate() {
            if start >= anchors.len() || end > anchors.len() || start >= end {
                continue;
            }
            let path = flo.get(i).and_then(|paths| paths.get(k));
            k += 1;
            let (Some(path), true) = (path, flags.get(s).copied().unwrap_or(false)) else {
                continue;
            };
            let segments = &path.1;
            if segments.len() < 2 {
                continue;
            }
            let from = segments[segments.len() - 2].2;
            let (c1, c2, to) = segments[segments.len() - 1];
            let cubic = Cubic {
                p0: (from.x(), from.y()),
                c1: (c1.x(), c1.y()),
                c2: (c2.x(), c2.y()),
                p3: (to.x(), to.y()),
            };
            let reach = dist(cubic.p0, cubic.c1)
                .max(dist(cubic.p0, cubic.c2))
                .max(dist(cubic.p0, cubic.p3));
            // Ends that meet: the subpath is closed in all but its flag.
            if reach < MERGE_EPS {
                continue;
            }
            let flat = cubic.flatten();
            let mut bbox = [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ];
            for p in &flat {
                bbox[0] = bbox[0].min(p.0 - COINCIDENT_EPS);
                bbox[1] = bbox[1].min(p.1 - COINCIDENT_EPS);
                bbox[2] = bbox[2].max(p.0 + COINCIDENT_EPS);
                bbox[3] = bbox[3].max(p.1 + COINCIDENT_EPS);
            }
            out.push(OpenChord {
                input: i,
                subpath: s,
                cubic,
                flat,
                bbox,
            });
        }
    }
    out
}

/// Does edge `e` lie on the closing segment `c`?
fn on_chord(dcel: &Dcel, e: usize, c: &OpenChord) -> bool {
    let edge = &dcel.edges[e];
    if edge.toggles.binary_search(&(c.input as u32)).is_err() {
        return false;
    }
    let inside =
        |p: P| p.0 >= c.bbox[0] && p.0 <= c.bbox[2] && p.1 >= c.bbox[1] && p.1 <= c.bbox[3];
    if !inside(edge.cubic.p0) || !inside(edge.cubic.p3) {
        return false;
    }
    [0.0, 0.25, 0.5, 0.75, 1.0]
        .iter()
        .all(|t| dist_to_polyline(edge.cubic.eval(*t), &c.flat) < COINCIDENT_EPS)
}

/// The edges nobody draws: every input such an edge separates only closes
/// a subpath there.
pub(crate) fn undrawn_edges(dcel: &Dcel, chords: &[OpenChord]) -> Vec<bool> {
    (0..dcel.edges.len())
        .map(|e| {
            !chords.is_empty()
                && !dcel.edges[e].toggles.is_empty()
                && dcel.edges[e].toggles.iter().all(|t| {
                    chords
                        .iter()
                        .any(|c| c.input as u32 == *t && on_chord(dcel, e, c))
                })
        })
        .collect()
}

/// The gaps of an arrangement, each with the output faces it opens
/// (indices into the arrangement's faces). `face_of[f]` is the output
/// face elementary face `f` belongs to; `None` for a face no input
/// covers.
pub(crate) fn detect_gaps(
    dcel: &Dcel,
    chords: &[OpenChord],
    edge_ids: &[String],
    face_of: &[Option<usize>],
    face_ids: &[String],
) -> Vec<(PlanarGap, Vec<usize>)> {
    if chords.is_empty() {
        return Vec::new();
    }
    // Which closing segments each edge lies on (by input).
    let pieces: Vec<Vec<usize>> = chords
        .iter()
        .map(|c| {
            (0..dcel.edges.len())
                .filter(|e| on_chord(dcel, *e, c))
                .collect()
        })
        .collect();
    let mut covered: HashMap<usize, Vec<u32>> = HashMap::new();
    for (c, list) in chords.iter().zip(&pieces) {
        for e in list {
            covered.entry(*e).or_default().push(c.input as u32);
        }
    }
    // An edge nobody draws: every input it separates only closes a
    // subpath there.
    let undrawn = |e: usize| -> bool {
        covered
            .get(&e)
            .is_some_and(|by| dcel.edges[e].toggles.iter().all(|t| by.contains(t)))
    };
    let mut incident: HashMap<u32, Vec<usize>> = HashMap::new();
    for (e, edge) in dcel.edges.iter().enumerate() {
        incident.entry(edge.v0).or_default().push(e);
        if edge.v1 != edge.v0 {
            incident.entry(edge.v1).or_default().push(e);
        }
    }

    struct Found {
        gap: PlanarGap,
        undrawn: Vec<usize>,
    }
    let mut found: Vec<Found> = Vec::new();
    for (c, list) in chords.iter().zip(&pieces) {
        let virt: Vec<usize> = list.iter().copied().filter(|e| undrawn(*e)).collect();
        if virt.is_empty() {
            // Another input draws the whole closing segment.
            continue;
        }
        // The vertex at each end: one of the closing segment's pieces
        // starts or ends there.
        let vertex_at = |p: P| -> Option<u32> {
            list.iter()
                .flat_map(|e| [dcel.edges[*e].v0, dcel.edges[*e].v1])
                .map(|v| (dist(dcel.verts[v as usize], p), v))
                .filter(|(d, _)| *d < 2.0 * COINCIDENT_EPS)
                .min_by(|a, b| a.0.total_cmp(&b.0))
                .map(|(_, v)| v)
        };
        let mut dangling = [true, true];
        let mut ends: Vec<usize> = Vec::new();
        for (k, p) in [c.cubic.p0, c.cubic.p3].into_iter().enumerate() {
            let Some(v) = vertex_at(p) else { continue };
            let drawn: Vec<usize> = incident
                .get(&v)
                .map(|es| es.iter().copied().filter(|e| !undrawn(*e)).collect())
                .unwrap_or_default();
            dangling[k] = drawn.len() <= 1;
            for e in drawn {
                if dcel.edges[e]
                    .toggles
                    .binary_search(&(c.input as u32))
                    .is_ok()
                    && !ends.contains(&e)
                {
                    ends.push(e);
                }
            }
        }
        if !dangling[0] && !dangling[1] {
            // Both ends meet other edges: they close the boundary.
            continue;
        }
        let f = |p: P| (p.0 as f32, p.1 as f32);
        found.push(Found {
            gap: PlanarGap {
                id: format!("{}/{}", c.input, c.subpath),
                input: c.input,
                subpath: c.subpath,
                from: f(c.cubic.p0),
                to: f(c.cubic.p3),
                dangling,
                edge_ids: ends.iter().map(|e| edge_ids[*e].clone()).collect(),
                chord_edge_ids: virt.iter().map(|e| edge_ids[*e].clone()).collect(),
                face_ids: Vec::new(),
            },
            undrawn: virt,
        });
    }

    // Which faces leak: join the faces on either side of every undrawn
    // piece of a reported gap; a class that holds the outside (or an
    // area no input covers) is open.
    let nf = dcel.faces.len();
    let outside = nf as u32;
    let slot = |f: u32| if (f as usize) < nf { f } else { outside };
    let mut parent: Vec<u32> = (0..=nf as u32).collect();
    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            let p = parent[x as usize];
            parent[x as usize] = parent[p as usize];
            x = p;
        }
        x
    }
    for g in &found {
        for e in &g.undrawn {
            let (a, b) = (slot(dcel.he_face[2 * e]), slot(dcel.he_face[2 * e + 1]));
            let (ra, rb) = (find(&mut parent, a), find(&mut parent, b));
            if ra != rb {
                parent[ra.max(rb) as usize] = ra.min(rb);
            }
        }
    }
    let mut leaks = vec![false; nf + 1];
    for x in 0..=nf as u32 {
        let empty = x == outside || dcel.faces[x as usize].signature.is_empty();
        if empty {
            let r = find(&mut parent, x);
            leaks[r as usize] = true;
        }
    }

    found
        .into_iter()
        .map(|mut g| {
            let mut opened: Vec<usize> = Vec::new();
            for e in &g.undrawn {
                for h in [2 * e, 2 * e + 1] {
                    let elem = dcel.he_face[h];
                    if (elem as usize) >= nf {
                        continue;
                    }
                    let r = find(&mut parent, elem);
                    if !leaks[r as usize] {
                        continue;
                    }
                    if let Some(face) = face_of[elem as usize] {
                        if !opened.contains(&face) {
                            opened.push(face);
                        }
                    }
                }
            }
            opened.sort_unstable();
            g.gap.face_ids = opened.iter().map(|f| face_ids[*f].clone()).collect();
            (g.gap, opened)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::planar::{build_arrangement, build_arrangement_open, face_at_point_open};

    /// One input: its anchors and where each subpath starts.
    type Contours = (Vec<PathAnchor>, Vec<usize>);

    fn corner(x: f32, y: f32) -> PathAnchor {
        PathAnchor {
            anchor: (x, y),
            left: (x, y),
            right: (x, y),
        }
    }

    /// A square drawn top-left, top-right, bottom-right, bottom-left.
    fn square(left: f32, top: f32, size: f32) -> Contours {
        let (r, b) = (left + size, top + size);
        (
            vec![
                corner(left, top),
                corner(r, top),
                corner(r, b),
                corner(left, b),
            ],
            vec![0],
        )
    }

    /// The same square drawn from its bottom-right corner, so that
    /// flagged open its undrawn closing segment is the RIGHT side
    /// (top-right → bottom-right).
    fn square_open_right(left: f32, top: f32, size: f32) -> Contours {
        let (r, b) = (left + size, top + size);
        (
            vec![
                corner(r, b),
                corner(left, b),
                corner(left, top),
                corner(r, top),
            ],
            vec![0],
        )
    }

    /// The Live Paint panel's claim fixture (draw-bundle
    /// `test/panels/live-paint-gap.dom.test.tsx`): nine 40 pt squares,
    /// 30 pt apart in a row so each overlaps the next, and a tenth on its
    /// own — 18 faces, `8#0` the 17th. `open_ninth` redraws the ninth
    /// square from its bottom-right corner and flags it open.
    fn chain(open_ninth: bool) -> (Vec<Contours>, Vec<Vec<bool>>) {
        let mut inputs: Vec<Contours> = (0..9)
            .map(|k| square(40.0 + 30.0 * k as f32, 40.0, 40.0))
            .collect();
        inputs.push(square(40.0, 140.0, 40.0));
        let mut open = vec![vec![false]; 10];
        if open_ninth {
            inputs[8] = square_open_right(280.0, 40.0, 40.0);
            open[8] = vec![true];
        }
        (inputs, open)
    }

    #[test]
    fn every_face_lists_its_edges_and_neighbours_share_one() {
        let arr = build_arrangement(&[square(0.0, 0.0, 40.0), square(20.0, 20.0, 40.0)])
            .expect("arrangement");
        let ids: Vec<&str> = arr.faces.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids, ["0#0", "0-1#0", "1#0"]);
        for f in &arr.faces {
            assert!(!f.edge_ids.is_empty(), "{} lists no edge", f.id);
            assert!(f.gap_ids.is_empty());
        }
        let (a, ab) = (&arr.faces[0], &arr.faces[1]);
        // The piece of input 1's outline inside input 0 separates `0#0`
        // from `0-1#0`: it toggles input 1 only.
        let shared: Vec<&String> = a
            .edge_ids
            .iter()
            .filter(|e| ab.edge_ids.contains(e))
            .collect();
        assert_eq!(shared.len(), 2, "{:?} / {:?}", a.edge_ids, ab.edge_ids);
        assert!(shared.iter().all(|e| e.starts_with("1~")), "{shared:?}");
        assert!(arr.gaps.is_empty());
    }

    #[test]
    fn edge_ids_are_stable_and_unique() {
        let (inputs, open) = chain(true);
        let a = build_arrangement_open(&inputs, &open).expect("arrangement");
        let b = build_arrangement_open(&inputs, &open).expect("arrangement");
        let edges = |arr: &crate::planar::PlanarArrangement| -> Vec<Vec<String>> {
            arr.faces.iter().map(|f| f.edge_ids.clone()).collect()
        };
        assert_eq!(edges(&a), edges(&b));
        assert_eq!(a.gaps, b.gaps);
        // A face lists each of its edges once.
        for f in &a.faces {
            let mut sorted = f.edge_ids.clone();
            sorted.sort();
            sorted.dedup();
            assert_eq!(sorted.len(), f.edge_ids.len(), "{}", f.id);
        }
    }

    #[test]
    fn open_flags_change_no_face() {
        let (closed, _) = chain(false);
        let (inputs, open) = chain(true);
        let before = build_arrangement(&closed).expect("closed");
        let after = build_arrangement_open(&inputs, &open).expect("open");
        let summary = |arr: &crate::planar::PlanarArrangement| -> Vec<(String, i64)> {
            arr.faces
                .iter()
                .map(|f| (f.id.clone(), f.area.round() as i64))
                .collect()
        };
        assert_eq!(summary(&before), summary(&after));
        assert!(before.gaps.is_empty());
    }

    /// The answer the Live Paint panel's claim test feeds its host
    /// (`live-paint-gap.dom.test.tsx`): one gap, `8/0`, down the ninth
    /// square's right side, both ends dangling, opening `8#0` — the 17th
    /// of 18 faces — and nothing else.
    #[test]
    fn an_opened_side_is_a_gap_that_opens_its_face() {
        let (inputs, open) = chain(true);
        let arr = build_arrangement_open(&inputs, &open).expect("arrangement");
        assert_eq!(arr.faces.len(), 18);
        assert_eq!(arr.faces[16].id, "8#0");
        assert_eq!(arr.faces[15].id, "7-8#0");
        assert_eq!(arr.faces[17].id, "9#0");
        assert_eq!(arr.gaps.len(), 1, "{:?}", arr.gaps);
        let gap = &arr.gaps[0];
        assert_eq!(gap.id, "8/0");
        assert_eq!((gap.input, gap.subpath), (8, 0));
        assert_eq!(gap.from, (320.0, 40.0));
        assert_eq!(gap.to, (320.0, 80.0));
        assert_eq!(gap.dangling, [true, true]);
        assert_eq!(gap.face_ids, ["8#0"]);
        // The edges input 8 alone draws, named in order: its left side
        // inside square 7 (`8~0`), the top and bottom from x = 290 (`8~1`,
        // `8~2`, which end at the gap) and the undrawn right side (`8~3`).
        assert_eq!(gap.chord_edge_ids, ["8~3"], "{gap:?}");
        assert_eq!(gap.edge_ids, ["8~1", "8~2"], "{gap:?}");
        let opened: Vec<&str> = arr
            .faces
            .iter()
            .filter(|f| !f.gap_ids.is_empty())
            .map(|f| f.id.as_str())
            .collect();
        assert_eq!(opened, ["8#0"]);
        assert_eq!(arr.faces[16].gap_ids, ["8/0"]);
        // The undrawn side is an edge of the face it opens.
        assert!(arr.faces[16].edge_ids.contains(&gap.chord_edge_ids[0]));
        for e in &gap.edge_ids {
            assert!(arr.faces[16].edge_ids.contains(e), "{e}");
        }

        // The hover query answers the same face with its gap.
        let (face, gaps) = face_at_point_open(&inputs, &open, (300.0, 60.0))
            .expect("query")
            .expect("a face");
        assert_eq!(face.id, "8#0");
        assert_eq!(gaps, arr.gaps);
    }

    #[test]
    fn a_gap_inside_another_shape_opens_nothing() {
        // A U opened along its top, inside a closed square: the paint
        // would run into the square's own region, not out of it.
        let outer = square(0.0, 0.0, 100.0);
        let u = (
            vec![
                corner(70.0, 30.0),
                corner(70.0, 70.0),
                corner(30.0, 70.0),
                corner(30.0, 30.0),
            ],
            vec![0],
        );
        let arr = build_arrangement_open(&[outer, u], &[vec![false], vec![true]]).expect("arr");
        assert_eq!(arr.gaps.len(), 1);
        assert_eq!(arr.gaps[0].dangling, [true, true]);
        assert!(arr.gaps[0].face_ids.is_empty(), "{:?}", arr.gaps[0]);
        assert!(arr.faces.iter().all(|f| f.gap_ids.is_empty()));
    }

    #[test]
    fn a_closing_segment_another_input_draws_is_no_gap() {
        // A U above a square, its open side lying on the square's top.
        let base = square(0.0, 0.0, 100.0);
        let u = (
            vec![
                corner(20.0, 0.0),
                corner(20.0, -50.0),
                corner(80.0, -50.0),
                corner(80.0, 0.0),
            ],
            vec![0],
        );
        let arr = build_arrangement_open(&[base, u], &[vec![false], vec![true]]).expect("arr");
        assert!(arr.gaps.is_empty(), "{:?}", arr.gaps);
    }

    #[test]
    fn ends_that_meet_other_edges_close_the_boundary() {
        // A V whose ends land on the square's left and right sides.
        let base = square(0.0, 0.0, 100.0);
        let v = (
            vec![corner(0.0, 50.0), corner(50.0, 150.0), corner(100.0, 50.0)],
            vec![0],
        );
        let arr =
            build_arrangement_open(&[base.clone(), v], &[vec![false], vec![true]]).expect("arr");
        assert!(arr.gaps.is_empty(), "{:?}", arr.gaps);

        // One end lands on the side, the other stops inside: a gap, with
        // only that end dangling.
        let v = (
            vec![corner(0.0, 50.0), corner(50.0, 150.0), corner(60.0, 50.0)],
            vec![0],
        );
        let arr = build_arrangement_open(&[base, v], &[vec![false], vec![true]]).expect("arr");
        assert_eq!(arr.gaps.len(), 1, "{:?}", arr.gaps);
        assert_eq!(arr.gaps[0].from, (60.0, 50.0));
        assert_eq!(arr.gaps[0].dangling, [true, false]);
    }

    #[test]
    fn an_open_path_alone_opens_its_own_face() {
        let tri = (
            vec![corner(0.0, 0.0), corner(50.0, 80.0), corner(100.0, 0.0)],
            vec![0],
        );
        let arr = build_arrangement_open(&[tri], &[vec![true]]).expect("arr");
        assert_eq!(arr.faces.len(), 1);
        assert_eq!(arr.gaps.len(), 1);
        assert_eq!(arr.gaps[0].face_ids, ["0#0"]);
        assert_eq!(arr.faces[0].gap_ids, ["0/0"]);
        // A straight open line encloses nothing and leaves no gap.
        let line = (vec![corner(0.0, 0.0), corner(100.0, 0.0)], vec![0]);
        let sq = square(20.0, -20.0, 40.0);
        let arr = build_arrangement_open(&[sq, line], &[vec![false], vec![true]]).expect("arr");
        assert!(arr.gaps.is_empty(), "{:?}", arr.gaps);
    }
}
