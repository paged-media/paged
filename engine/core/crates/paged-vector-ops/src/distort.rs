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

//! The two distortions an operation applies to whole paths: a drag of the
//! Liquify brush and a puppet warp. The kernels are `paged_warp`'s; here they
//! are fed with paths, and what a brush touched is fitted again.

use paged_geom::kurbo_kernel::simplify_path_with_corners;
use paged_model::PathAnchor;
use paged_warp::liquify::{self, Anchor, Brush, State};
pub use paged_warp::liquify::{Kind, Params};
use paged_warp::mesh::{auto_pins, locate, map_located, triangulate_rings, Located};
pub use paged_warp::puppet::PuppetMode as Kernel;
use paged_warp::puppet::{solve_with, vertex_pins, VertexPin, VECTOR_SOLVE};

use crate::path::{box_of, dist, flatten, sub, Box4, Node, Table, P};

/// A corner this sharp, in degrees, stays one when a path is fitted again.
const CORNER: f32 = 120.0;
/// A pin nearer than this to another one is that one.
const PICK: f64 = 4.0;

/// The brush of a drag, without where it is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Nib {
    pub width: f64,
    pub height: f64,
    /// In degrees, against the clock.
    pub angle: f64,
    /// 1 to 10: how finely a path is divided under the brush.
    pub detail: f64,
}

/// The brush at one moment: where it is, and how strong, 0 to 1. The same
/// place again is the brush resting there.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub at: P,
    pub strength: f64,
}

/// A path after a drag of the brush over it, fitted again within `tolerance`;
/// none for one it did not reach.
pub fn liquified(
    table: &Table,
    nib: &Nib,
    params: &Params,
    samples: &[Sample],
    tolerance: f64,
) -> Option<Table> {
    let brush = |s: &Sample| Brush {
        center: s.at,
        width: nib.width.max(1.0),
        height: nib.height.max(1.0),
        angle_deg: nib.angle,
        strength: s.strength.clamp(0.0, 1.0),
    };
    let mut state = liquify::start(to_warp(table));
    for (i, s) in samples.iter().enumerate() {
        if params.kind != Kind::Warp {
            state = liquify::step(&state, &brush(s), params, nib.detail);
            continue;
        }
        // The brush stands where a move starts, so it carries along what is
        // under it.
        let Some(from) = i.checked_sub(1).map(|i| &samples[i]) else {
            continue;
        };
        let delta = sub(s.at, from.at);
        if delta != [0.0, 0.0] {
            let params = Params { delta, ..*params };
            state = liquify::step(&state, &brush(from), &params, nib.detail);
        }
    }
    liquify::changed(&state).then(|| refitted(&state, tolerance))
}

fn to_warp(table: &Table) -> liquify::Table {
    let contours = table.contours();
    liquify::Table {
        anchors: table
            .nodes
            .iter()
            .map(|n| Anchor {
                anchor: n.anchor,
                left: n.left,
                right: n.right,
            })
            .collect(),
        subpath_starts: contours.iter().map(|c| c.from as u32).collect(),
        subpath_open: contours.iter().map(|c| c.open).collect(),
    }
}

fn fitted(run: &[Node], closed: bool, tolerance: f64) -> Vec<Node> {
    let anchors: Vec<PathAnchor> = run.iter().map(PathAnchor::from).collect();
    match simplify_path_with_corners(&anchors, &[0], &[!closed], tolerance as f32, CORNER) {
        Some((nodes, ..)) => nodes.iter().map(Node::from).collect(),
        None => run.to_vec(),
    }
}

/// Every run of touched anchors fitted again; the others, and the outer
/// handles of the ones beside a run, stay as they are.
fn refitted(state: &State, tolerance: f64) -> Table {
    let table = Table {
        nodes: state
            .table
            .anchors
            .iter()
            .map(|a| Node {
                anchor: a.anchor,
                left: a.left,
                right: a.right,
            })
            .collect(),
        starts: state
            .table
            .subpath_starts
            .iter()
            .map(|s| *s as usize)
            .collect(),
        open: state.table.subpath_open.clone(),
    };
    let mut out = Table {
        nodes: Vec::new(),
        starts: Vec::new(),
        open: Vec::new(),
    };
    for c in table.contours() {
        out.starts.push(out.nodes.len());
        out.open.push(c.open);
        let run = &table.nodes[c.from..c.to];
        let touched = &state.touched[c.from..c.to];
        out.nodes
            .extend(refitted_run(run, touched, !c.open, tolerance));
    }
    out
}

fn refitted_run(run: &[Node], touched: &[bool], closed: bool, tolerance: f64) -> Vec<Node> {
    let n = run.len();
    if n < 3 || !touched.contains(&true) {
        return run.to_vec();
    }
    // A closed contour starts at an anchor that stays.
    let first = match touched.iter().position(|t| !t) {
        Some(first) if closed => first,
        None if closed => return fitted(run, true, tolerance),
        _ => 0,
    };
    let at = |i: usize| run[(first + i) % n];
    let moves = |i: usize| touched[(first + i) % n] && (closed || (i != 0 && i != n - 1));
    let mut out: Vec<Node> = Vec::new();
    let mut i = 0;
    while i < n {
        if !moves(i) {
            out.push(at(i));
            i += 1;
            continue;
        }
        let end = (i..n).find(|j| !moves(*j)).unwrap_or(n);
        let from = out.len() - 1;
        let mut piece = vec![out[from]];
        piece.extend((i..end).map(at));
        piece.push(if end < n { at(end) } else { out[0] });
        let piece = fitted(&piece, false, tolerance);
        let [start, middle @ .., last] = piece.as_slice() else {
            break;
        };
        out[from].right = start.right;
        out.extend_from_slice(middle);
        if end < n {
            out.push(Node {
                left: last.left,
                ..at(end)
            });
        } else {
            out[0].left = last.left;
        }
        i = end + 1;
    }
    out
}

/// A pin of a puppet warp: where it is put, where it is moved, and how far the
/// artwork is turned about it, in radians.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PuppetPin {
    pub at: P,
    pub to: P,
    pub angle: Option<f64>,
}

/// How the piece of rubber bends.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rubber {
    pub mode: Kernel,
    /// How many triangles lie along the diagonal of the artwork.
    pub divisions: f64,
    /// The most vertices the mesh has.
    pub vertices: usize,
}

/// Paths bent as one piece of rubber held at `pins` and at `automatic` more
/// spread over them; none when they enclose nothing.
pub fn puppet_warped(
    tables: &[Table],
    pins: &[PuppetPin],
    automatic: usize,
    rubber: &Rubber,
) -> Option<Vec<Table>> {
    let mut rings: Vec<Vec<P>> = Vec::new();
    let mut points: Vec<P> = Vec::new();
    for table in tables {
        for c in table.contours() {
            // An open contour is closed as its fill is.
            let mut ring = flatten(&table.nodes[c.from..c.to], !c.open, 16);
            if !c.open && ring.len() > 1 {
                ring.pop();
            }
            points.extend(&ring);
            if ring.len() >= 3 {
                rings.push(ring);
            }
        }
    }
    let [top, left, bottom, right]: Box4 = box_of(points)?;
    let spacing = ((right - left).hypot(bottom - top) / rubber.divisions).max(1.0);
    let mesh = triangulate_rings(&rings, spacing, rubber.vertices).mesh;
    if mesh.triangles.is_empty() {
        return None;
    }
    let mut held: Vec<VertexPin> = auto_pins(&mesh, automatic)
        .into_iter()
        .map(|vertex| VertexPin {
            vertex,
            to: mesh.vertices[vertex as usize],
            angle: None,
        })
        .collect();
    for pin in pins {
        let vertex = mesh.nearest(pin.at)?;
        let near = held.iter().enumerate().filter_map(|(i, h)| {
            let d = dist(mesh.vertices[h.vertex as usize], pin.at);
            (d <= PICK || h.vertex as usize == vertex).then_some((i, d))
        });
        let near = near.min_by(|a, b| a.1.total_cmp(&b.1)).map(|(i, _)| i);
        let i = near.unwrap_or_else(|| {
            held.push(VertexPin {
                vertex: vertex as u32,
                to: mesh.vertices[vertex],
                angle: None,
            });
            held.len() - 1
        });
        let rest = mesh.vertices[held[i].vertex as usize];
        let [dx, dy] = sub(pin.to, pin.at);
        held[i].to = [rest[0] + dx, rest[1] + dy];
        held[i].angle = pin.angle;
    }
    let bent = solve_with(&mesh, &vertex_pins(&mesh, &held), rubber.mode, VECTOR_SOLVE);
    let place = |p: P| {
        let found: Option<Located> = locate(&mesh.vertices, &mesh.triangles, p);
        found.map_or(p, |l| map_located(&mesh.triangles, &bent, l))
    };
    let bend = |t: &Table| Table {
        nodes: t
            .nodes
            .iter()
            .map(|n| Node {
                anchor: place(n.anchor),
                left: place(n.left),
                right: place(n.right),
            })
            .collect(),
        starts: t.starts.clone(),
        open: t.open.clone(),
    };
    Some(tables.iter().map(bend).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NIB: Nib = Nib {
        width: 60.0,
        height: 60.0,
        angle: 0.0,
        detail: 4.0,
    };

    const RUBBER: Rubber = Rubber {
        mode: Kernel::Rigid,
        divisions: 24.0,
        vertices: 320,
    };

    fn line(points: &[P]) -> Vec<Sample> {
        let sample = |p: &P| Sample {
            at: *p,
            strength: 1.0,
        };
        points.iter().map(sample).collect()
    }

    #[test]
    fn a_warp_carries_the_edge_along_and_leaves_the_rest() {
        let square = Table::of_box([0.0, 0.0, 200.0, 200.0]);
        let samples = line(&[[200.0, 100.0], [220.0, 100.0], [240.0, 100.0]]);
        let params = Params::new(Kind::Warp);
        let bent = liquified(&square, &NIB, &params, &samples, 0.5).unwrap();
        let [_, _, _, right] = bent.bounds().unwrap();
        assert!(right > 215.0, "{right}");
        for corner in [[0.0, 0.0], [200.0, 0.0], [200.0, 200.0], [0.0, 200.0]] {
            assert!(bent.nodes.iter().any(|n| n.anchor == corner), "{corner:?}");
        }
        assert!(bent.nodes.len() < 24, "{}", bent.nodes.len());
    }

    #[test]
    fn one_press_of_a_warp_moves_nothing_and_one_of_a_bloat_does() {
        let square = Table::of_box([0.0, 0.0, 200.0, 200.0]);
        let press = line(&[[200.0, 100.0]]);
        let with = |kind| liquified(&square, &NIB, &Params::new(kind), &press, 0.5);
        assert!(with(Kind::Warp).is_none());
        assert!(with(Kind::Bloat).is_some());
        let far = line(&[[500.0, 100.0]]);
        assert!(liquified(&square, &NIB, &Params::new(Kind::Bloat), &far, 0.5).is_none());
    }

    #[test]
    fn a_contour_the_brush_covers_is_fitted_whole() {
        let square = Table::of_box([0.0, 0.0, 40.0, 40.0]);
        let nib = Nib {
            width: 300.0,
            height: 300.0,
            ..NIB
        };
        let params = Params::new(Kind::Pucker);
        let press = line(&[[20.0, 20.0]]);
        let bent = liquified(&square, &nib, &params, &press, 0.5).unwrap();
        assert_eq!(bent.contours().len(), 1);
        let [top, _, bottom, _] = bent.bounds().unwrap();
        assert!(bottom - top < 40.0);
    }

    #[test]
    fn an_open_path_keeps_its_ends_and_a_contour_out_of_reach_stays() {
        let run = vec![Node::corner([0.0, 200.0]), Node::corner([400.0, 200.0])];
        let samples = line(&[[200.0, 200.0], [200.0, 160.0]]);
        let nib = Nib {
            width: 200.0,
            height: 200.0,
            ..NIB
        };
        let params = Params::new(Kind::Warp);
        let warped = |t: &Table| liquified(t, &nib, &params, &samples, 0.2).unwrap();
        let bent = warped(&Table::of_run(run.clone(), true));
        assert!(bent.contours()[0].open);
        let ends = [
            bent.nodes[0].anchor,
            bent.nodes[bent.nodes.len() - 1].anchor,
        ];
        assert_eq!(ends, [[0.0, 200.0], [400.0, 200.0]]);

        let far = Table::of_box([600.0, 600.0, 700.0, 700.0]);
        let two = Table {
            nodes: [run, far.nodes.clone()].concat(),
            starts: vec![0, 2],
            open: vec![true, false],
        };
        let bent = warped(&two);
        let [_, second] = bent.contours()[..] else {
            panic!("two contours stay two");
        };
        assert_eq!(bent.nodes[second.from..second.to], far.nodes);
    }

    #[test]
    fn a_moved_pin_takes_its_end_along_and_a_held_one_stays() {
        let bar = Table::of_box([0.0, 0.0, 30.0, 240.0]);
        let at = |p: P| PuppetPin {
            at: p,
            to: p,
            angle: None,
        };
        let moved = PuppetPin {
            to: [240.0, 75.0],
            ..at([240.0, 15.0])
        };
        let pins = [at([0.0, 15.0]), at([120.0, 15.0]), moved];
        let bent = puppet_warped(&[bar], &pins, 0, &RUBBER).unwrap();
        let [.., bottom, _] = bent[0].bounds().unwrap();
        assert!(bottom > 60.0, "{bottom}");
        let near = |p: P| {
            let nodes = bent[0].nodes.iter();
            nodes.map(|n| dist(n.anchor, p)).fold(f64::MAX, f64::min)
        };
        assert!(near([0.0, 0.0]) < 12.0, "{}", near([0.0, 0.0]));
    }

    #[test]
    fn a_line_has_nothing_to_warp() {
        let line = Table::of_run(
            vec![Node::corner([0.0, 0.0]), Node::corner([9.0, 0.0])],
            true,
        );
        assert!(puppet_warped(&[line], &[], 3, &RUBBER).is_none());
    }
}
