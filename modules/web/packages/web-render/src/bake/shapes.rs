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

//! What a painted path is: a rectangle, a rectangle with one corner radius,
//! or its subpaths.

use super::{dec, round3, Anchor, Bounds};
use crate::js;
use crate::wire::ScenePathSeg;

/// The control point distance of a quarter circle, per radius.
const KAPPA: f64 = 0.552_284_749_830_793_6;

/// The bounds of a path that is an upright rectangle: four corners (a fifth
/// point may repeat the first), two x and two y, no curve.
pub fn as_rect(path: &[ScenePathSeg]) -> Option<Bounds> {
    let mut xs: Vec<f64> = Vec::new();
    let mut ys: Vec<f64> = Vec::new();
    let mut points = 0;
    let note = |list: &mut Vec<f64>, v: f32| {
        let v = js::round(dec(v) * 1000.0) / 1000.0;
        if !list.contains(&v) {
            list.push(v);
        }
    };
    for seg in path {
        match seg {
            ScenePathSeg::Close => {}
            ScenePathSeg::CubicTo { .. } => return None,
            ScenePathSeg::MoveTo { x, y } | ScenePathSeg::LineTo { x, y } => {
                note(&mut xs, *x);
                note(&mut ys, *y);
                points += 1;
            }
        }
    }
    if !(4..=5).contains(&points) || xs.len() != 2 || ys.len() != 2 {
        return None;
    }
    Some([
        ys[0].min(ys[1]),
        xs[0].min(xs[1]),
        ys[0].max(ys[1]),
        xs[0].max(xs[1]),
    ])
}

/// The bounds and the corner radius of a path that is an upright rectangle
/// with four equal quarter-circle corners, as a box with one
/// `border-radius` paints.
pub fn as_rounded_rect(path: &[ScenePathSeg]) -> Option<(Bounds, f64)> {
    let Some(ScenePathSeg::MoveTo { x, y }) = path.first().filter(|_| path.len() >= 5) else {
        return None;
    };
    let bounds = bounds_of(path)?;
    let [t, l, b, r] = bounds;
    let near = |a: f64, c: f64, tolerance: f64| (a - c).abs() <= tolerance;
    let eq = |a: f64, c: f64| near(a, c, 0.01);
    let on_x = |x: f64| eq(x, l) || eq(x, r);
    let on_y = |y: f64| eq(y, t) || eq(y, b);
    let (mut x, mut y) = (dec(*x), dec(*y));
    let mut radius: Option<f64> = None;
    let mut corners: Vec<(bool, bool)> = Vec::new();
    for (i, seg) in path.iter().enumerate().skip(1) {
        match seg {
            ScenePathSeg::Close if i == path.len() - 1 => {}
            ScenePathSeg::Close | ScenePathSeg::MoveTo { .. } => return None,
            ScenePathSeg::LineTo { x: nx, y: ny } => {
                let (nx, ny) = (dec(*nx), dec(*ny));
                if !eq(nx, x) && !eq(ny, y) {
                    return None;
                }
                (x, y) = (nx, ny);
            }
            ScenePathSeg::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x: nx,
                y: ny,
            } => {
                let (nx, ny) = (dec(*nx), dec(*ny));
                let (rx, ry) = ((nx - x).abs(), (ny - y).abs());
                if rx <= 0.01 || !eq(rx, ry) {
                    return None;
                }
                // From one edge of the bounds to the one beside it.
                let (cx, cy) = if on_x(x) && on_y(ny) {
                    (x, ny)
                } else if on_y(y) && on_x(nx) {
                    (nx, y)
                } else {
                    return None;
                };
                let tolerance = (0.02 * rx).max(0.01);
                let toward = |from: f64, corner: f64| from + KAPPA * (corner - from);
                if !near(dec(*cx1), toward(x, cx), tolerance)
                    || !near(dec(*cy1), toward(y, cy), tolerance)
                    || !near(dec(*cx2), toward(nx, cx), tolerance)
                    || !near(dec(*cy2), toward(ny, cy), tolerance)
                    || radius.is_some_and(|r| !eq(r, rx))
                {
                    return None;
                }
                radius.get_or_insert(rx);
                let corner = (eq(cx, l), eq(cy, t));
                if !corners.contains(&corner) {
                    corners.push(corner);
                }
                (x, y) = (nx, ny);
            }
        }
    }
    let radius = radius.filter(|_| corners.len() == 4)?;
    (radius <= (r - l).min(b - t) / 2.0 + 0.01).then(|| (bounds, round3(radius)))
}

/// The bounds of a path's points and handles.
pub fn bounds_of(path: &[ScenePathSeg]) -> Option<Bounds> {
    let mut out: Option<Bounds> = None;
    let mut add = |x: f32, y: f32| {
        let (x, y) = (dec(x), dec(y));
        out = Some(match out {
            None => [y, x, y, x],
            Some([t, l, b, r]) => [t.min(y), l.min(x), b.max(y), r.max(x)],
        });
    };
    for seg in path {
        match *seg {
            ScenePathSeg::Close => {}
            ScenePathSeg::MoveTo { x, y } | ScenePathSeg::LineTo { x, y } => add(x, y),
            ScenePathSeg::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                add(x, y);
                add(cx1, cy1);
                add(cx2, cy2);
            }
        }
    }
    out
}

/// A path's subpaths and whether it is open (nothing closes it). `None` when
/// one of them has fewer than two points or a segment has no start.
pub fn subpaths(path: &[ScenePathSeg]) -> Option<(Vec<Vec<Anchor>>, bool)> {
    let mut out: Vec<Vec<Anchor>> = Vec::new();
    let mut open = true;
    let corner = |x: f32, y: f32| {
        let p = [dec(x), dec(y)];
        Anchor {
            anchor: p,
            left: p,
            right: p,
        }
    };
    for seg in path {
        match *seg {
            ScenePathSeg::MoveTo { x, y } => out.push(vec![corner(x, y)]),
            ScenePathSeg::LineTo { x, y } => out.last_mut()?.push(corner(x, y)),
            ScenePathSeg::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                let current = out.last_mut()?;
                current.last_mut()?.right = [dec(cx1), dec(cy1)];
                current.push(Anchor {
                    left: [dec(cx2), dec(cy2)],
                    ..corner(x, y)
                });
            }
            ScenePathSeg::Close => open = false,
        }
    }
    (!out.is_empty() && out.iter().all(|s| s.len() >= 2)).then_some((out, open))
}
