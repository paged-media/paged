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

//! Where a gradient fill lies when the item names no start of its own
//! (InDesign's defaults). One answer for the renderer that draws it and for
//! the edits that must keep it where it is while the item's box changes
//! (engine ADR 1506).

/// `(start, length)` of a linear gradient on the box `[x, y, w, h]` with no
/// stated start: the bottom-left corner and the box's width for an upright
/// item, [`rotated_linear_default`] for a turned one.
pub fn linear_default(bbox: [f32; 4], item_transform: Option<[f32; 6]>) -> ([f32; 2], f32) {
    let [x, y, w, h] = bbox;
    rotated_linear_default(bbox, item_transform).unwrap_or(([x, y + h], w))
}

/// Where InDesign starts a linear gradient on a ROTATED frame that states
/// no `GradientFillStart`, and how long it makes it: `(start, length)` in
/// the frame's inner coordinates, or `None` for a frame at 0°, which keeps
/// the upright default ([`linear_default`]:
/// the inner box's bottom-left corner, the box's width).
///
/// Asked of InDesign 20.0.1 by opening frames turned every 15° and reading
/// back the start and length it writes (ADR 147). Only the rotation θ of
/// the item's transform counts — a scale, shear or flip leaves the answer
/// of the rotation alone (a horizontal flip is θ = 180°). With the box
/// turned by θ into its parent's axes:
///
/// * the length is the width of that turned box;
/// * at exactly 90°, 180° and 270° the start is a corner of the inner box:
///   top-right, bottom-right and bottom-left;
/// * strictly between 0° and 180° it is the left-centre of the turned box,
///   carried back into inner coordinates;
/// * strictly between 180° and 360° it is the inner corner the turn puts
///   furthest left.
///
/// The angle stays the frame's `GradientFillAngle`, in inner coordinates,
/// so the axis turns with the frame from that start.
pub fn rotated_linear_default(
    [x, y, w, h]: [f32; 4],
    item_transform: Option<[f32; 6]>,
) -> Option<([f32; 2], f32)> {
    let [a, b, ..] = item_transform?;
    if a.hypot(b) < 1e-6 {
        return None;
    }
    let theta = (-b).atan2(a).to_degrees().rem_euclid(360.0);
    const EPS: f32 = 1e-3;
    let near = |t: f32| (theta - t).abs() < EPS;
    if near(0.0) || near(360.0) {
        return None;
    }
    let (sin, cos) = theta.to_radians().sin_cos();
    // Inner → parent, rotation only (an IDML transform maps the inner
    // y-down plane with `b = −sin θ`, `c = sin θ`).
    let turn = |x: f32, y: f32| (cos * x + sin * y, -sin * x + cos * y);
    let (x0, y0, x1, y1) = (x, y, x + w, y + h);
    let corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)];
    let turned = corners.map(|(x, y)| turn(x, y));
    let min_x = turned.iter().map(|p| p.0).fold(f32::INFINITY, f32::min);
    let max_x = turned.iter().map(|p| p.0).fold(f32::NEG_INFINITY, f32::max);
    let min_y = turned.iter().map(|p| p.1).fold(f32::INFINITY, f32::min);
    let max_y = turned.iter().map(|p| p.1).fold(f32::NEG_INFINITY, f32::max);
    let length = max_x - min_x;
    let start = if near(90.0) {
        [x1, y0]
    } else if near(180.0) {
        [x1, y1]
    } else if near(270.0) {
        [x0, y1]
    } else if theta < 180.0 {
        let (px, py) = (min_x, (min_y + max_y) * 0.5);
        [cos * px - sin * py, sin * px + cos * py]
    } else {
        let i = (0..4)
            .min_by(|&i, &j| turned[i].0.total_cmp(&turned[j].0))
            .unwrap_or(0);
        [corners[i].0, corners[i].1]
    };
    Some((start, length))
}
