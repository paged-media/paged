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

//! The perspective grid: one, two or three vanishing points, the three planes
//! they make, and what artwork on a plane looks like on the page.
//!
//! The horizon is the line `y = horizon_y`; the vanishing points sit on it,
//! and a grid of three has one more straight above or below its origin. The
//! origin is the point of the ground where the planes meet. From it every
//! plane runs along two axes. One to a vanishing point foreshortens towards
//! it, a point of the plane being a point of the page at the origin; the
//! others are parallel to the picture.
//!
//! Artwork on a plane is kept flat, in the plane's own frame: x to the right
//! and y down, as it is drawn, the grid's origin at zero. The left plane runs
//! the other way round, so nothing on it reads mirrored.

use paged_geom::KAPPA;
use paged_warp::Homography;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::along::translate;
use crate::path::{dist, Box4, Node, Table, P};

/// How far the drawn curve may be from the true one, in points.
pub const TOLERANCE: f64 = 0.1;

/// How close a vanishing point or the horizon may come to the origin.
const APART: f64 = 4.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Plane {
    Left,
    Right,
    Floor,
}

impl Plane {
    pub const ALL: [Plane; 3] = [Plane::Left, Plane::Right, Plane::Floor];

    pub fn name(self) -> &'static str {
        match self {
            Plane::Left => "left",
            Plane::Right => "right",
            Plane::Floor => "floor",
        }
    }

    pub fn named(name: &str) -> Option<Plane> {
        Plane::ALL.into_iter().find(|p| p.name() == name)
    }
}

/// A point of the grid that can be dragged.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Handle {
    Origin,
    Horizon,
    VpLeft,
    VpRight,
    VpCenter,
    VpVertical,
    ExtentLeft,
    ExtentRight,
    ExtentHeight,
    Cell,
}

/// The grid of a page, in its coordinates.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grid {
    /// How many vanishing points: 1, 2 or 3.
    pub kind: u8,
    pub horizon_y: f64,
    pub origin: P,
    pub vp_left: f64,
    pub vp_right: f64,
    /// The one of a grid with one vanishing point.
    pub vp_center: f64,
    /// The height of the third one.
    pub vp_vertical: f64,
    /// The side of a cell, on a plane at the origin.
    pub cell: f64,
    /// How many cells the planes run along the ground, and up.
    pub extent_left: f64,
    pub extent_right: f64,
    pub extent_height: f64,
    pub visible: bool,
    pub locked: bool,
    #[serde(serialize_with = "plane_or_none")]
    pub active_plane: Option<Plane>,
}

fn plane_or_none<S: serde::Serializer>(of: &Option<Plane>, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(of.map_or("none", Plane::name))
}

/// Where a plane runs from its origin.
#[derive(Clone, Copy)]
enum Axis {
    /// To a vanishing point.
    To(P),
    /// Parallel to the picture.
    Along(P),
}

impl Axis {
    /// The point `s` along the axis from `o`.
    fn at(self, o: P, s: f64) -> P {
        let (by, k) = match self {
            Axis::Along(d) => (d, s),
            Axis::To(vp) => match dist(vp, o) {
                d if d < 1e-9 => return o,
                d => ([vp[0] - o[0], vp[1] - o[1]], s / (s + d)),
            },
        };
        [o[0] + by[0] * k, o[1] + by[1] * k]
    }

    /// A second point of the line from `p` the way this axis runs.
    fn beyond(self, p: P) -> P {
        match self {
            Axis::Along(d) => [p[0] + d[0], p[1] + d[1]],
            Axis::To(vp) => vp,
        }
    }
}

/// Where the lines through two points each cross.
fn crossing([p, p2]: [P; 2], [q, q2]: [P; 2]) -> Option<P> {
    let r = [p2[0] - p[0], p2[1] - p[1]];
    let s = [q2[0] - q[0], q2[1] - q[1]];
    let across = r[0] * s[1] - r[1] * s[0];
    let t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / across;
    (across.abs() >= 1e-12).then(|| [p[0] + r[0] * t, p[1] + r[1] * t])
}

fn through(h: &Homography, [x, y]: P) -> Option<P> {
    let (x, y) = paged_warp::apply(h, (x, y));
    (x.is_finite() && y.is_finite()).then_some([x, y])
}

impl Grid {
    /// The grid a page of this size starts with.
    pub fn new(kind: u8, [w, h]: P) -> Grid {
        let one = kind == 1;
        Grid {
            kind,
            horizon_y: h * 0.45,
            origin: [w * if one { 0.2 } else { 0.5 }, h * 0.72],
            vp_left: -w * 0.35,
            vp_right: w * 1.35,
            vp_center: w * 0.5,
            vp_vertical: h * 2.6,
            cell: 24.0,
            extent_left: if one { 12.0 } else { 10.0 },
            extent_right: 10.0,
            extent_height: 8.0,
            visible: true,
            locked: false,
            active_plane: Some(Plane::Left),
        }
    }

    /// A stored grid; what is missing or unreadable in it has its default.
    pub fn read(of: &Value) -> Option<Grid> {
        let kind = of.get("kind")?.as_u64().filter(|k| (1..=3).contains(k))?;
        let origin = of.get("origin")?.as_array().filter(|o| o.len() == 2)?;
        let was = Grid::new(kind as u8, [612.0, 792.0]);
        let num = |key: &str, or: f64| of.get(key).and_then(Value::as_f64).unwrap_or(or);
        let least = |key: &str, or: f64, least: f64| num(key, or).max(least);
        let plane = of.get("activePlane").and_then(Value::as_str);
        Some(Grid {
            horizon_y: num("horizonY", was.horizon_y),
            origin: [0, 1].map(|i| origin[i].as_f64().unwrap_or(was.origin[i])),
            vp_left: num("vpLeft", was.vp_left),
            vp_right: num("vpRight", was.vp_right),
            vp_center: num("vpCenter", was.vp_center),
            vp_vertical: num("vpVertical", was.vp_vertical),
            cell: least("cell", was.cell, 2.0),
            extent_left: least("extentLeft", was.extent_left, 1.0),
            extent_right: least("extentRight", was.extent_right, 1.0),
            extent_height: least("extentHeight", was.extent_height, 1.0),
            visible: of.get("visible") != Some(&Value::Bool(false)),
            locked: of.get("locked") == Some(&Value::Bool(true)),
            active_plane: match plane {
                Some("none") => None,
                Some(name) => Plane::named(name).or(was.active_plane),
                None => was.active_plane,
            },
            ..was
        })
    }

    fn axes(&self, plane: Plane) -> [Axis; 2] {
        let right = Axis::Along([1.0, 0.0]);
        let up = Axis::Along([0.0, -1.0]);
        let to = |x: f64| Axis::To([x, self.horizon_y]);
        if self.kind == 1 {
            return match plane {
                Plane::Left => [right, up],
                Plane::Right => [to(self.vp_center), up],
                Plane::Floor => [right, to(self.vp_center)],
            };
        }
        let up = match self.kind {
            3 => Axis::To([self.origin[0], self.vp_vertical]),
            _ => up,
        };
        match plane {
            Plane::Left => [to(self.vp_left), up],
            Plane::Right => [to(self.vp_right), up],
            Plane::Floor => [to(self.vp_right), to(self.vp_left)],
        }
    }

    /// Where a plane starts: at the origin, but the side wall of a grid with
    /// one vanishing point stands at the end of the front one.
    fn start(&self, plane: Plane) -> P {
        let [x, y] = self.origin;
        match (self.kind, plane) {
            (1, Plane::Right) => [x + self.extent_left * self.cell, y],
            _ => [x, y],
        }
    }

    /// Whether the plane's first axis runs to the left.
    fn mirrored(&self, plane: Plane) -> bool {
        plane == Plane::Left && self.kind != 1
    }

    /// The point `u`, `v` along the plane's axes, on the page.
    fn point(&self, plane: Plane, u: f64, v: f64) -> Option<P> {
        let [a, b] = self.axes(plane);
        let o = self.start(plane);
        let (p, q) = (a.at(o, u), b.at(o, v));
        match (a, b) {
            (Axis::Along(d), Axis::Along(_)) => Some([q[0] + d[0] * u, q[1] + d[1] * u]),
            _ => crossing([p, b.beyond(p)], [q, a.beyond(q)]),
        }
    }

    /// The map from the plane's own frame to the page; none for a grid with a
    /// vanishing point on its origin.
    fn to_page(&self, plane: Plane) -> Option<Homography> {
        let s = self.cell.max(1.0) * 4.0;
        let flat = [(0.0, 0.0), (s, 0.0), (s, -s), (0.0, -s)];
        let mut there = [(0.0, 0.0); 4];
        for (to, (x, y)) in there.iter_mut().zip(flat) {
            let u = if self.mirrored(plane) { -x } else { x };
            let [px, py] = self.point(plane, u, -y)?;
            *to = (px, py);
        }
        paged_warp::from_quads(flat, there)
    }

    /// The point of the plane that is seen at `p` of the page.
    pub fn on_plane(&self, plane: Plane, p: P) -> Option<P> {
        through(&paged_warp::invert(self.to_page(plane)?)?, p)
    }

    /// Where the plane ends, `[top, left, bottom, right]` of its own frame.
    fn extent(&self, plane: Plane) -> Box4 {
        let of = |cells: f64| cells * self.cell;
        let up = -of(self.extent_height);
        match plane {
            Plane::Left if self.mirrored(plane) => [up, -of(self.extent_left), 0.0, 0.0],
            Plane::Left => [up, 0.0, 0.0, of(self.extent_left)],
            Plane::Right => [up, 0.0, 0.0, of(self.extent_right)],
            Plane::Floor => [-of(self.extent_left), 0.0, 0.0, of(self.extent_right)],
        }
    }

    /// The plane's four corners on the page.
    pub fn corners(&self, plane: Plane) -> Option<[P; 4]> {
        let [top, left, bottom, right] = self.extent(plane);
        let h = self.to_page(plane)?;
        let mut out = [[0.0; 2]; 4];
        let corners = [[left, bottom], [right, bottom], [right, top], [left, top]];
        for (to, p) in out.iter_mut().zip(corners) {
            *to = through(&h, p)?;
        }
        Some(out)
    }

    /// The lines of the plane's cells on the page.
    pub fn lines(&self, plane: Plane) -> Vec<[P; 2]> {
        let Some(h) = self.to_page(plane) else {
            return Vec::new();
        };
        let [top, left, bottom, right] = self.extent(plane);
        let steps = |from: f64, to: f64| {
            let cells = ((to - from) / self.cell).round().max(0.0) as usize;
            (0..=cells).map(move |k| from + k as f64 * self.cell)
        };
        let across = steps(left, right).map(|x| [[x, top], [x, bottom]]);
        let along = steps(top, bottom).map(|y| [[left, y], [right, y]]);
        let on_page = |[a, b]: [P; 2]| Some([through(&h, a)?, through(&h, b)?]);
        across.chain(along).filter_map(on_page).collect()
    }

    /// The points of the grid that can be dragged, on the page.
    pub fn handles(&self) -> Vec<(Handle, P)> {
        let on_horizon = |x: f64| [x, self.horizon_y];
        let mut out = vec![(Handle::Origin, self.origin)];
        if self.kind == 1 {
            out.push((Handle::VpCenter, on_horizon(self.vp_center)));
        } else {
            out.push((Handle::VpLeft, on_horizon(self.vp_left)));
            out.push((Handle::VpRight, on_horizon(self.vp_right)));
        }
        out.push((Handle::Horizon, on_horizon(self.origin[0])));
        if self.kind == 3 {
            out.push((Handle::VpVertical, [self.origin[0], self.vp_vertical]));
        }
        let way = if self.mirrored(Plane::Left) {
            -1.0
        } else {
            1.0
        };
        let c = self.cell;
        let on_planes = [
            (
                Handle::ExtentLeft,
                Plane::Left,
                [way * self.extent_left * c, 0.0],
            ),
            (
                Handle::ExtentRight,
                Plane::Right,
                [self.extent_right * c, 0.0],
            ),
            (
                Handle::ExtentHeight,
                Plane::Right,
                [0.0, -self.extent_height * c],
            ),
            (Handle::Cell, Plane::Right, [c, -c]),
        ];
        out.extend(
            on_planes.into_iter().filter_map(|(handle, plane, p)| {
                Some((handle, through(&self.to_page(plane)?, p)?))
            }),
        );
        out
    }

    /// The grid with `handle` dragged to `to`: the origin takes all of it
    /// along, the vanishing points keep to the horizon and off the origin,
    /// the planes end at whole cells.
    pub fn dragged(&self, handle: Handle, to: P) -> Grid {
        let mut out = self.clone();
        let [x, y] = self.origin;
        let clear = |v: f64, was: f64| if (v - y).abs() < APART { was } else { v };
        let on = |plane: Plane| self.on_plane(plane, to);
        let cells = |length: f64| (length / self.cell).round().max(1.0);
        match handle {
            Handle::Origin => {
                let (dx, dy) = (to[0] - x, to[1] - y);
                out.origin = to;
                out.horizon_y += dy;
                out.vp_vertical += dy;
                out.vp_left += dx;
                out.vp_right += dx;
                out.vp_center += dx;
            }
            Handle::Horizon => out.horizon_y = clear(to[1], self.horizon_y),
            Handle::VpLeft => out.vp_left = to[0].min(x - APART),
            Handle::VpRight => out.vp_right = to[0].max(x + APART),
            Handle::VpCenter => out.vp_center = to[0],
            Handle::VpVertical => out.vp_vertical = clear(to[1], self.vp_vertical),
            Handle::ExtentLeft => {
                let way = if self.mirrored(Plane::Left) {
                    -1.0
                } else {
                    1.0
                };
                out.extent_left = on(Plane::Left).map_or(out.extent_left, |p| cells(way * p[0]));
            }
            Handle::ExtentRight => {
                out.extent_right = on(Plane::Right).map_or(out.extent_right, |p| cells(p[0]));
            }
            Handle::ExtentHeight => {
                out.extent_height = on(Plane::Right).map_or(out.extent_height, |p| cells(-p[1]));
            }
            Handle::Cell => {
                let side = on(Plane::Right).map(|p| ((p[0] - p[1]) / 2.0).clamp(2.0, 500.0));
                out.cell = side.unwrap_or(out.cell);
            }
        }
        out
    }

    /// Flat artwork as it is seen on the plane.
    pub fn drawn(&self, plane: Plane, flat: &Table) -> Option<Table> {
        let h = self.to_page(plane)?;
        flat.through(|p| through(&h, p), TOLERANCE)
    }

    /// Artwork of the page put on the plane so that its point `grab` is seen
    /// at `drop`: flat, and as it is seen.
    pub fn put(&self, plane: Plane, art: &Table, grab: P, drop: P) -> Option<[Table; 2]> {
        let at = self.on_plane(plane, drop)?;
        self.shifted(plane, art, [at[0] - grab[0], at[1] - grab[1]])
    }

    /// Flat artwork moved along the plane as far as from `from` to `to` of the
    /// page: flat, and as it is seen.
    pub fn moved(&self, plane: Plane, flat: &Table, from: P, to: P) -> Option<[Table; 2]> {
        let (a, b) = (self.on_plane(plane, from)?, self.on_plane(plane, to)?);
        self.shifted(plane, flat, [b[0] - a[0], b[1] - a[1]])
    }

    fn shifted(&self, plane: Plane, art: &Table, by: P) -> Option<[Table; 2]> {
        let flat = art.map(&translate(by));
        let seen = self.drawn(plane, &flat)?;
        Some([flat, seen])
    }

    /// The shape dragged on the plane from `from` to `to` of the page, a
    /// rectangle or an ellipse: flat, and as it is seen. None when it has no
    /// area.
    pub fn dragged_out(&self, plane: Plane, oval: bool, from: P, to: P) -> Option<[Table; 2]> {
        let (a, b) = (self.on_plane(plane, from)?, self.on_plane(plane, to)?);
        if a[0] == b[0] || a[1] == b[1] {
            return None;
        }
        let [top, bottom] = [a[1].min(b[1]), a[1].max(b[1])];
        let [left, right] = [a[0].min(b[0]), a[0].max(b[0])];
        let around = [top, left, bottom, right];
        let flat = if oval {
            ellipse(around)
        } else {
            Table::of_box(around)
        };
        let seen = self.drawn(plane, &flat)?;
        Some([flat, seen])
    }
}

/// The ellipse in a box, from its right-hand point on.
pub fn ellipse([top, left, bottom, right]: Box4) -> Table {
    let [cx, cy] = [(left + right) / 2.0, (top + bottom) / 2.0];
    let [rx, ry] = [(right - left) / 2.0, (bottom - top) / 2.0];
    let nodes = [[1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [0.0, -1.0]].map(|[x, y]: P| {
        let at = |x: f64, y: f64| [cx + rx * x, cy + ry * y];
        Node {
            anchor: at(x, y),
            left: at(x + KAPPA * y, y - KAPPA * x),
            right: at(x - KAPPA * y, y + KAPPA * x),
        }
    });
    Table::of_run(nodes.to_vec(), false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::map;

    const PAGE: P = [612.0, 792.0];

    fn near(a: P, b: P) -> bool {
        dist(a, b) < 1e-6
    }

    #[test]
    fn the_map_of_a_plane_agrees_with_its_construction() {
        for kind in 1..=3 {
            let g = Grid::new(kind, PAGE);
            for plane in Plane::ALL {
                let h = g.to_page(plane).unwrap();
                for (u, v) in [(0.0, 0.0), (30.0, 12.0), (200.0, 150.0), (7.0, 180.0)] {
                    let x = if g.mirrored(plane) { -u } else { u };
                    let seen = through(&h, [x, -v]).unwrap();
                    assert!(
                        near(seen, g.point(plane, u, v).unwrap()),
                        "{kind} {plane:?}"
                    );
                    assert!(near(g.on_plane(plane, seen).unwrap(), [x, -v]));
                }
            }
        }
    }

    #[test]
    fn a_square_shrinks_towards_the_vanishing_point() {
        let g = Grid::new(2, PAGE);
        let [_, seen] = g
            .put(
                Plane::Right,
                &Table::of_box([-48.0, 0.0, 0.0, 48.0]),
                [0.0, 0.0],
                g.origin,
            )
            .unwrap();
        // Straight sides stay straight, the far one is shorter.
        assert_eq!(seen.nodes.len(), 4);
        let near_side = dist(seen.nodes[0].anchor, seen.nodes[3].anchor);
        let far_side = dist(seen.nodes[1].anchor, seen.nodes[2].anchor);
        assert!(near(seen.nodes[3].anchor, g.origin));
        assert!(far_side < near_side && near_side <= 48.0 + 1e-6);
    }

    #[test]
    fn moving_there_and_back_ends_where_it_began() {
        let g = Grid::new(3, PAGE);
        let (from, to) = ([400.0, 500.0], [450.0, 480.0]);
        let [flat, seen] = g
            .dragged_out(Plane::Right, true, [330.0, 560.0], [380.0, 500.0])
            .unwrap();
        assert!(seen.nodes.len() > 4, "the curves were cut");
        let [there, _] = g.moved(Plane::Right, &flat, from, to).unwrap();
        let [back, again] = g.moved(Plane::Right, &there, to, from).unwrap();
        for (a, b) in flat.nodes.iter().zip(&back.nodes) {
            assert!(near(a.anchor, b.anchor));
        }
        assert_eq!(again.nodes.len(), seen.nodes.len());
        assert!(g.dragged_out(Plane::Right, false, from, from).is_none());
    }

    #[test]
    fn a_curve_stays_within_the_tolerance() {
        let g = Grid::new(1, PAGE);
        let flat = ellipse([-180.0, 10.0, -20.0, 190.0]);
        let seen = g.drawn(Plane::Floor, &flat).unwrap();
        let h = g.to_page(Plane::Floor).unwrap();
        let line = crate::path::flatten(&seen.nodes, true, 24);
        for p in crate::path::flatten(&flat.nodes, true, 40) {
            let p = through(&h, p).unwrap();
            assert!(crate::locate::line_distance(p, &line) < TOLERANCE + 0.05);
        }
    }

    #[test]
    fn the_origin_takes_the_grid_along_and_the_points_stay_off_it() {
        let g = Grid::new(2, PAGE);
        let by = [30.0, -12.0];
        let moved = g.dragged(Handle::Origin, map(&translate(by), g.origin));
        assert_eq!(moved.vp_left, g.vp_left + 30.0);
        assert_eq!(moved.horizon_y, g.horizon_y - 12.0);
        let past = g.dragged(Handle::VpLeft, [900.0, 0.0]);
        assert_eq!(past.vp_left, g.origin[0] - APART);
        let flat = g.dragged(Handle::Horizon, [0.0, g.origin[1] + 1.0]);
        assert_eq!(flat, g);
        // A handle dragged to where it is changes nothing.
        for (handle, at) in g.handles() {
            let same = g.dragged(handle, at);
            assert!((same.cell - g.cell).abs() < 1e-9, "{handle:?}");
            assert_eq!(same.extent_left, g.extent_left);
        }
    }

    #[test]
    fn a_stored_grid_is_read_with_what_it_lacks() {
        let kept = Grid::new(3, PAGE);
        let read = Grid::read(&serde_json::to_value(&kept).unwrap());
        assert_eq!(read, Some(kept));
        let sparse = serde_json::json!({ "kind": 2, "origin": [10, 20], "activePlane": "none" });
        let grid = Grid::read(&sparse).unwrap();
        assert_eq!((grid.origin, grid.active_plane), ([10.0, 20.0], None));
        assert!(grid.visible && !grid.locked);
        assert!(Grid::read(&serde_json::json!({ "kind": 4, "origin": [0, 0] })).is_none());
    }

    #[test]
    fn every_plane_has_its_lines_and_corners() {
        let g = Grid::new(1, PAGE);
        assert_eq!(g.lines(Plane::Left).len(), 13 + 9);
        let corners = g.corners(Plane::Left).unwrap();
        assert!(near(corners[0], g.origin));
        assert!(near(corners[1], g.corners(Plane::Right).unwrap()[0]));
        assert_eq!(g.handles().len(), 7);
        assert_eq!(Grid::new(3, PAGE).handles().len(), 9);
    }
}
