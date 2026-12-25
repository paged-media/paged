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

//! The gradient paints: their stops, their geometry in a path's own
//! coordinates, and where that lies on the page.

use crate::display_list::{Color, Transform};

/// One stop in a gradient: a colour at a normalised offset (0..=1).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GradientStop {
    pub offset: f32,
    pub color: Color,
    /// The process inks (CMYK, 0..=1) the stop is defined in, where every
    /// stop of its ramp has some: what a PDF writes. The rasterizers draw
    /// `color`, which is these inks through the document's profile.
    pub ink: Option<[f32; 4]>,
}

impl GradientStop {
    /// A stop known only by the colour it shows.
    pub fn new(offset: f32, color: Color) -> Self {
        Self {
            offset,
            color,
            ink: None,
        }
    }
}

/// Linear gradient definition. Endpoints are in the path's own
/// coordinates: for the shared unit rect `(0, 0)..(1, 0)` is left →
/// right and `(0, 0)..(0, 1)` top → bottom. The path's transform maps
/// them to the page ([`LinearGradient::on_page`]), so the same gradient
/// reused on N rectangles renders correctly on each.
#[derive(Debug, Clone)]
pub struct LinearGradient {
    pub start: (f32, f32),
    pub end: (f32, f32),
    pub stops: Vec<GradientStop>,
}

/// Radial gradient definition. `center` is in unit-rect coords
/// (`(0.5, 0.5)` is the centre of the path's local rect); `radius`
/// is in the same coord space (`0.5` covers half the unit rect).
/// IDML's `GradientFillStart` + `GradientFillLength` translate to
/// page-space center + half-length, but the renderer currently
/// places the radial gradient at the unit-rect centre with full
/// radius — that matches the common case (Oval-with-radial fills).
#[derive(Debug, Clone)]
pub struct RadialGradient {
    pub center: (f32, f32),
    pub radius: f32,
    pub stops: Vec<GradientStop>,
}

/// Sweep (conic) gradient definition. Colours ramp by polar angle
/// around `center`, beginning at `start_angle` (radians, measured from
/// the +x axis and turning clockwise in our y-down space) and wrapping
/// once around the full turn. `center` is in the path's local
/// coordinates — the fill's `transform` maps it into page space, so
/// the same gradient reused on N paths places correctly on each, like
/// [`LinearGradient`] / [`RadialGradient`]. This is the third gradient
/// pool; both rasterizers map it to `peniko::Gradient::new_sweep`
/// (radians, one full turn from `start_angle`).
#[derive(Debug, Clone)]
pub struct SweepGradient {
    pub center: (f32, f32),
    pub start_angle: f32,
    pub stops: Vec<GradientStop>,
}

/// Where a gradient lies on the page: the one rule every rasterizer and
/// the PDF writer place a ramp by. Its geometry is mapped as points, so a
/// ramp's bands stay square to its axis under any transform.
impl LinearGradient {
    /// The endpoints under the fill's `transform`.
    pub fn on_page(&self, transform: &Transform) -> ((f32, f32), (f32, f32)) {
        (
            transform.apply(self.start.0, self.start.1),
            transform.apply(self.end.0, self.end.1),
        )
    }
}

impl RadialGradient {
    /// The centre and radius under the fill's `transform`: one circle for a
    /// non-square unit rect, the two mapped per-axis radii averaged. `None`
    /// when no circle is left, and nothing is drawn.
    pub fn on_page(&self, transform: &Transform) -> Option<((f32, f32), f32)> {
        let [a, b, c, d, _, _] = transform.0;
        let rx = (a * self.radius).hypot(b * self.radius);
        let ry = (c * self.radius).hypot(d * self.radius);
        let radius = (rx + ry) * 0.5;
        (radius.is_finite() && radius > 0.0)
            .then(|| (transform.apply(self.center.0, self.center.1), radius))
    }
}

impl SweepGradient {
    /// The centre and start angle under the fill's `transform`. The angle is
    /// the path's own, so it turns with the transform's rotation (engine ADR
    /// 1007: a conic fill on a rotated frame turns with it); a scale alone
    /// leaves it.
    pub fn on_page(&self, transform: &Transform) -> ((f32, f32), f32) {
        let [a, b, ..] = transform.0;
        let turn = if a.hypot(b) < 1e-9 { 0.0 } else { b.atan2(a) };
        (
            transform.apply(self.center.0, self.center.1),
            self.start_angle + turn,
        )
    }
}
