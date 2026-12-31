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

//! The brush of the symbolism tools: what one drag does to the instances of a
//! symbol under it, and where the Symbol Sprayer puts new ones. The same place
//! twice in a drag is the brush resting there.

use std::f64::consts::TAU;

use paged_geom::affine64::{multiply, Affine64};

use crate::parametric::Scatter;
use crate::path::{dist, map, sub, Box4, P};

/// The smallest scale the brush leaves an instance.
const SMALLEST: f64 = 0.01;

/// What a drag changes, with how much of it one step at the centre does at
/// full rate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Change {
    /// Move along with the brush.
    Shift,
    /// A tenth of the way to the brush.
    Scrunch,
    /// A twentieth larger.
    Size,
    /// Half of the turn into the direction of the drag.
    Spin,
    /// A tenth more of this colour, 0 to 1 each.
    Stain([f64; 3]),
    /// Ten points less opacity.
    Screen,
}

/// One instance, on the page.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Instance {
    pub matrix: Affine64,
    /// The symbol's box, in its own space.
    pub own: Box4,
    /// Red, green, blue and how much of them, 0 to 1 each.
    pub tint: Option<[f64; 4]>,
    /// In percent.
    pub opacity: f64,
}

impl Instance {
    pub fn centre(&self) -> P {
        let [top, left, bottom, right] = self.own;
        map(&self.matrix, [(left + right) / 2.0, (top + bottom) / 2.0])
    }

    fn moved(&mut self, by: P) {
        self.matrix[4] += by[0];
        self.matrix[5] += by[1];
    }

    /// `inner` done about the centre.
    fn about(&mut self, inner: Affine64) {
        let [cx, cy] = self.centre();
        let there = multiply(
            &inner,
            &multiply(&[1.0, 0.0, 0.0, 1.0, -cx, -cy], &self.matrix),
        );
        self.matrix = multiply(&[1.0, 0.0, 0.0, 1.0, cx, cy], &there);
    }
}

/// How much of the brush reaches a point `d` from its centre: all of it in the
/// middle, none at the rim.
pub fn weight(d: f64, diameter: f64) -> f64 {
    let r = diameter / 2.0;
    match r > 0.0 && d < r {
        true => 1.0 - (d / r) * (d / r),
        false => 0.0,
    }
}

/// `instances` after a drag of the brush along `path`. `intensity` is 1 to 10;
/// `reverse` does the opposite.
pub fn brushed(
    instances: &[Instance],
    path: &[P],
    change: Change,
    diameter: f64,
    intensity: f64,
    reverse: bool,
) -> Vec<Instance> {
    let rate = intensity.clamp(1.0, 10.0) / 10.0;
    let mut out = instances.to_vec();
    for (i, at) in path.iter().enumerate() {
        let moved = sub(*at, path[i.saturating_sub(1)]);
        for one in &mut out {
            let k = weight(dist(one.centre(), *at), diameter) * rate;
            if k > 0.0 {
                step(one, change, *at, moved, k, reverse);
            }
        }
    }
    out
}

fn step(one: &mut Instance, change: Change, at: P, [dx, dy]: P, k: f64, reverse: bool) {
    let sign = if reverse { -1.0 } else { 1.0 };
    match change {
        Change::Shift => one.moved([dx * k, dy * k]),
        Change::Scrunch => {
            let [x, y] = sub(at, one.centre());
            one.moved([x * 0.1 * k * sign, y * 0.1 * k * sign]);
        }
        Change::Size => {
            let grow = 1.0 + 0.05 * k;
            let by = if reverse { 1.0 / grow } else { grow };
            let now = one.matrix[0].hypot(one.matrix[1]);
            let by = if now * by < SMALLEST {
                SMALLEST / now
            } else {
                by
            };
            one.about([by, 0.0, 0.0, by, 0.0, 0.0]);
        }
        Change::Spin if dx.hypot(dy) >= 1e-9 => {
            let turn = dy.atan2(dx) - one.matrix[1].atan2(one.matrix[0]);
            let turn = turn.sin().atan2(turn.cos()) * 0.5 * k;
            let (sin, cos) = turn.sin_cos();
            one.about([cos, sin, -sin, cos, 0.0, 0.0]);
        }
        Change::Spin => {}
        Change::Stain([r, g, b]) => {
            let add = 0.1 * k;
            let Some([r0, g0, b0, was]) = one.tint else {
                if !reverse {
                    one.tint = Some([r, g, b, add.min(1.0)]);
                }
                return;
            };
            if reverse {
                let left = (was - add).max(0.0);
                one.tint = (left > 1e-6).then_some([r0, g0, b0, left]);
                return;
            }
            // The colour goes as far towards the new one as that adds to it.
            let amount = (was + add).min(1.0);
            let f = add / amount.max(1e-9);
            let mix = |a: f64, b: f64| a + (b - a) * f;
            one.tint = Some([mix(r0, r), mix(g0, g), mix(b0, b), amount]);
        }
        Change::Screen => one.opacity = (one.opacity - 10.0 * k * sign).clamp(0.0, 100.0),
    }
}

/// How the Symbol Sprayer scatters.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Spray {
    pub diameter: f64,
    /// 1 to 10: how many go into one puff.
    pub intensity: f64,
    /// 1 to 10: puffs for every diameter the brush moves.
    pub density: f64,
    /// 0 to 100 percent.
    pub size_scatter: f64,
    /// 0 to 180 degrees.
    pub rotation_scatter: f64,
    /// Turn each along the drag.
    pub follow: bool,
    pub seed: u32,
}

/// Where the instances of a symbol land that are sprayed along `path`.
pub fn sprayed(spray: &Spray, path: &[P]) -> Vec<Affine64> {
    let gap = (spray.diameter / spray.density.clamp(1.0, 10.0)).max(1e-3);
    let count = (spray.intensity.clamp(1.0, 10.0) / 5.0).round().max(1.0) as usize;
    let mut scatter = Scatter::new(spray.seed);
    let mut out = Vec::new();
    let mut puff = |at: P, direction: f64| {
        for _ in 0..count {
            let (sin, cos) = (scatter.draw() * TAU).sin_cos();
            let d = scatter.draw().sqrt() * spray.diameter / 2.0;
            let size = spray.size_scatter.clamp(0.0, 100.0) / 100.0;
            let scale = (1.0 + (scatter.draw() * 2.0 - 1.0) * size).max(SMALLEST);
            let turn = spray.rotation_scatter.clamp(0.0, 180.0).to_radians();
            let base = if spray.follow { direction } else { 0.0 };
            let (s, c) = (base + (scatter.draw() * 2.0 - 1.0) * turn).sin_cos();
            let [a, b] = [c * scale, s * scale];
            out.push([a, b, -b, a, at[0] + cos * d, at[1] + sin * d]);
        }
    };
    let Some(first) = path.first() else {
        return out;
    };
    puff(*first, 0.0);
    let mut carried = 0.0;
    for pair in path.windows(2) {
        let [dx, dy] = sub(pair[1], pair[0]);
        let long = dx.hypot(dy);
        if long < 1e-9 {
            puff(pair[1], 0.0);
            continue;
        }
        let mut gone = gap - carried;
        while gone <= long {
            let t = gone / long;
            puff([pair[0][0] + dx * t, pair[0][1] + dy * t], dy.atan2(dx));
            gone += gap;
        }
        carried = long - (gone - gap);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(x: f64, y: f64) -> Instance {
        Instance {
            matrix: [1.0, 0.0, 0.0, 1.0, x, y],
            own: [-5.0, -5.0, 5.0, 5.0],
            tint: None,
            opacity: 100.0,
        }
    }

    fn drag(change: Change, path: &[P], reverse: bool) -> Vec<Instance> {
        brushed(
            &[one(0.0, 0.0), one(200.0, 0.0)],
            path,
            change,
            100.0,
            10.0,
            reverse,
        )
    }

    #[test]
    fn the_brush_reaches_what_is_under_it() {
        let moved = drag(Change::Shift, &[[0.0, 0.0], [10.0, 0.0]], false);
        let k = weight(10.0, 100.0);
        assert!((moved[0].matrix[4] - 10.0 * k).abs() < 1e-9);
        assert_eq!(moved[1], one(200.0, 0.0));
    }

    #[test]
    fn resting_goes_on_and_reverse_goes_back() {
        let rest = [[0.0, 0.0]; 3];
        let grown = drag(Change::Size, &rest, false)[0].matrix[0];
        assert!((grown - 1.05f64.powi(3)).abs() < 1e-9);
        assert!(drag(Change::Size, &rest, true)[0].matrix[0] < 1.0);
        assert_eq!(drag(Change::Screen, &rest, false)[0].opacity, 70.0);
        let red = Change::Stain([1.0, 0.0, 0.0]);
        let tint = drag(red, &rest, false)[0].tint.unwrap();
        assert!((tint[3] - 0.3).abs() < 1e-9 && tint[0] == 1.0);
        assert_eq!(drag(red, &rest, true)[0].tint, None);
        // Nothing to go along with.
        assert_eq!(drag(Change::Spin, &rest, false)[0], one(0.0, 0.0));
    }

    #[test]
    fn spraying_lands_in_the_brush_and_a_seed_fixes_it() {
        let spray = Spray {
            diameter: 50.0,
            intensity: 5.0,
            density: 5.0,
            size_scatter: 50.0,
            rotation_scatter: 90.0,
            follow: true,
            seed: 7,
        };
        let path = [[100.0, 100.0], [200.0, 100.0]];
        let made = sprayed(&spray, &path);
        assert_eq!(made.len(), 1 + 10);
        assert!(made.iter().all(|m| (75.0..=125.0).contains(&m[5])));
        assert_eq!(made, sprayed(&spray, &path));
        // Each sample of a drag in two parts goes on from the one before.
        let halfway = [path[0], [147.0, 100.0], path[1]];
        assert_eq!(sprayed(&spray, &halfway).len(), made.len());
    }
}
