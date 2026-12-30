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

//! Shapes drawn from numbers: arcs, spirals, grids and the parts of a flare,
//! and the scattering all of them and the Symbol Sprayer share. Angles are in
//! radians, from the right towards the bottom of the page.

use std::f64::consts::{PI, TAU};

use paged_geom::ellipse::{arc_handle, arc_split};

use crate::path::{Node, Table, P};
use crate::perspective::ellipse;

/// The most lines, rings or spokes of a grid.
pub const LINES: u32 = 200;
/// The most turns of a spiral, and anchors in one.
pub const TURNS: f64 = 50.0;
pub const TURN_ANCHORS: u32 = 64;
/// The most rays and rings of a flare.
pub const RAYS: u32 = 200;
pub const RINGS: u32 = 50;

/// Numbers from 0 to 1 that a seed fixes.
pub struct Scatter(u32);

impl Scatter {
    pub fn new(seed: u32) -> Scatter {
        Scatter(seed)
    }

    pub fn draw(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(self.0) / 4_294_967_296.0
    }
}

/// A smooth run through `count` + 1 points of a curve: `at` answers a point
/// and its derivative for a step, and `step` is the angle between two.
fn along(count: usize, step: f64, at: impl Fn(usize) -> (P, P)) -> Vec<Node> {
    let k = arc_handle(step);
    let nodes = (0..=count).map(|i| {
        let (p, t) = at(i);
        let handle = |k: f64| [p[0] + k * t[0], p[1] + k * t[1]];
        Node {
            anchor: p,
            left: if i > 0 { handle(-k) } else { p },
            right: if i < count { handle(k) } else { p },
        }
    });
    nodes.collect()
}

/// A part of an ellipse, at most all of it; `closed` by its chord. None for no
/// radius or no sweep.
pub fn arc(centre: P, [rx, ry]: P, start: f64, sweep: f64, closed: bool) -> Option<Table> {
    if !(rx > 0.0 && ry > 0.0) || sweep == 0.0 || !(start + sweep).is_finite() {
        return None;
    }
    let (count, step) = arc_split(sweep.clamp(-TAU, TAU));
    let [cx, cy] = centre;
    let run = along(count, step, |i| {
        let (sin, cos) = (start + i as f64 * step).sin_cos();
        ([cx + rx * cos, cy + ry * sin], [-rx * sin, ry * cos])
    });
    Some(Table::of_run(run, !closed))
}

/// A spiral that starts at `radius` and is `decay` times as wide after every
/// turn.
pub fn spiral(centre: P, radius: f64, decay: f64, turns: f64, anchors: u32) -> Option<Table> {
    if !(radius > 0.0 && decay > 0.0 && turns > 0.0) {
        return None;
    }
    let per_turn = f64::from(anchors.clamp(2, TURN_ANCHORS));
    let count = (turns.min(TURNS) * per_turn).round().max(1.0) as usize;
    let step = TAU / per_turn;
    let shrink = decay.ln() / TAU;
    let [cx, cy] = centre;
    let run = along(count, step, |i| {
        let angle = i as f64 * step;
        let (sin, cos) = angle.sin_cos();
        let r = radius * decay.powf(angle / TAU);
        let slope = r * shrink;
        (
            [cx + r * cos, cy + r * sin],
            [slope * cos - r * sin, slope * sin + r * cos],
        )
    });
    Some(Table::of_run(run, true))
}

pub fn line(a: P, b: P) -> Table {
    Table::of_run(vec![Node::corner(a), Node::corner(b)], true)
}

/// The lines of a grid of `rows` by `columns` cells, its border with them:
/// the horizontal ones first.
pub fn grid([x, y]: P, [width, height]: P, rows: u32, columns: u32) -> Vec<Table> {
    if !(width > 0.0 && height > 0.0) {
        return Vec::new();
    }
    let (rows, columns) = (rows.clamp(1, LINES), columns.clamp(1, LINES));
    let part = |i: u32, of: u32| f64::from(i) / f64::from(of);
    let across = (0..=rows).map(|i| {
        let at = y + height * part(i, rows);
        line([x, at], [x + width, at])
    });
    let down = (0..=columns).map(|i| {
        let at = x + width * part(i, columns);
        line([at, y], [at, y + height])
    });
    across.chain(down).collect()
}

/// Rings round a centre, the inner ones first, and spokes from it to the rim.
pub fn polar_grid(centre: P, radius: f64, rings: u32, spokes: u32) -> Vec<Table> {
    if radius.is_nan() || radius <= 0.0 {
        return Vec::new();
    }
    let (rings, spokes) = (rings.min(LINES), spokes.min(LINES));
    let round = (1..=rings).map(|i| circle(centre, radius * f64::from(i) / f64::from(rings)));
    let [cx, cy] = centre;
    let out = (0..spokes).map(|i| {
        let (sin, cos) = (TAU * f64::from(i) / f64::from(spokes)).sin_cos();
        line(centre, [cx + radius * cos, cy + radius * sin])
    });
    round.chain(out).collect()
}

fn circle([cx, cy]: P, r: f64) -> Table {
    ellipse([cy - r, cx - r, cy + r, cx + r])
}

/// What a flare is drawn from.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Flare {
    pub centre: P,
    pub radius: f64,
    /// The halo's radius over the centre's.
    pub halo: f64,
    pub rays: u32,
    /// The longest ray.
    pub ray_length: f64,
    pub rings: u32,
    /// Where the line of rings ends.
    pub end: P,
    /// The largest ring.
    pub ring_radius: f64,
}

/// The four parts of a flare, as they are painted.
pub struct FlareParts {
    pub centre: Table,
    pub halo: Table,
    pub rays: Vec<Table>,
    pub rings: Vec<Table>,
}

pub fn flare(f: &Flare) -> FlareParts {
    let mut scatter = Scatter::new(0x0f1a2e);
    let r = f.radius.abs().max(0.1);
    let [cx, cy] = f.centre;
    let rays = f.rays.min(RAYS);
    let rays = (0..rays).map(|i| {
        let angle = f64::from(i) * 2.0 * PI / f64::from(rays) + scatter.draw() * 0.15;
        let long = f.ray_length.abs() * (1.0 / 3.0 + 2.0 / 3.0 * scatter.draw());
        line(f.centre, [cx + long * angle.cos(), cy + long * angle.sin()])
    });
    let rays: Vec<Table> = rays.collect();
    let count = f.rings.min(RINGS);
    let rings = (0..count).map(|i| {
        // The last one is where the line ends.
        let at = match i + 1 == count {
            true => 1.0,
            false => 0.15 + 0.85 * (f64::from(i) + 0.5 * scatter.draw()) / f64::from(count),
        };
        let r = (f.ring_radius.abs() * (0.2 + 0.8 * scatter.draw())).max(0.5);
        circle([cx + (f.end[0] - cx) * at, cy + (f.end[1] - cy) * at], r)
    });
    FlareParts {
        rings: rings.collect(),
        centre: circle(f.centre, r),
        halo: circle(f.centre, (r * f.halo.max(1.0)).max(r * 1.01)),
        rays,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::FRAC_PI_2;

    fn near(a: P, b: P) -> bool {
        crate::path::dist(a, b) < 1e-9
    }

    #[test]
    fn a_quarter_arc_has_the_handles_of_a_circle() {
        let t = arc([0.0, 0.0], [100.0, 50.0], 0.0, FRAC_PI_2, false).unwrap();
        assert_eq!(t.nodes.len(), 2);
        assert!(near(t.nodes[0].anchor, [100.0, 0.0]) && near(t.nodes[1].anchor, [0.0, 50.0]));
        let k = paged_geom::KAPPA;
        assert!(near(t.nodes[0].right, [100.0, 50.0 * k]));
        assert!(near(t.nodes[1].left, [100.0 * k, 50.0]));
        assert!(t.contours()[0].open);
        assert!(arc([0.0, 0.0], [0.0, 5.0], 0.0, 1.0, false).is_none());
        assert!(arc([0.0, 0.0], [5.0, 5.0], 0.0, 0.0, false).is_none());
    }

    #[test]
    fn a_spiral_is_as_wide_as_its_decay_says_after_a_turn() {
        let t = spiral([0.0, 0.0], 100.0, 0.5, 2.0, 8).unwrap();
        assert_eq!(t.nodes.len(), 17);
        assert!(near(t.nodes[8].anchor, [50.0, 0.0]));
        assert!(near(t.nodes[16].anchor, [25.0, 0.0]));
    }

    #[test]
    fn grids_have_their_border() {
        assert_eq!(grid([0.0, 0.0], [100.0, 100.0], 4, 3).len(), 5 + 4);
        assert_eq!(polar_grid([0.0, 0.0], 100.0, 3, 6).len(), 9);
        assert!(polar_grid([0.0, 0.0], 100.0, 0, 0).is_empty());
        assert!(grid([0.0, 0.0], [0.0, 100.0], 4, 3).is_empty());
    }

    #[test]
    fn a_flares_last_ring_is_at_the_end_of_its_line() {
        let f = Flare {
            centre: [100.0, 100.0],
            radius: 10.0,
            halo: 3.0,
            rays: 5,
            ray_length: 90.0,
            rings: 4,
            end: [300.0, 200.0],
            ring_radius: 20.0,
        };
        let parts = flare(&f);
        assert_eq!((parts.rays.len(), parts.rings.len()), (5, 4));
        let [t, l, b, r] = parts.rings[3].bounds().unwrap();
        assert!(near([(l + r) / 2.0, (t + b) / 2.0], f.end));
    }
}
