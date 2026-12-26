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

//! The colours and ramps of a placed PDF page as display-list paints
//! (engine ADR 154, amendment of 2026-12-25).

use hayro_interpret::color::ColorSpace;
use hayro_interpret::pattern::{Pattern, ShadingPattern};
use hayro_interpret::shading::ShadingType;
use hayro_interpret::Paint as PdfPaint;
use kurbo13::{Affine, Point};
use paged_color::math::srgb_to_linear as linear;
use paged_compose::{Color, DisplayList, GradientStop, LinearGradient, Paint, RadialGradient};

/// How many pieces a shading's function is read in.
const RAMP_PIECES: usize = 64;

/// A colour and the inks it names. DeviceCMYK and DeviceGray keep their inks,
/// so a PDF export prints the plates the placed file asks for (black text on
/// the black plate alone); CMYK shows through the document's profile `icc`,
/// as the document's own swatches do. Any other colour is the sRGB hayro
/// hands over, in the linear light the list composites in.
fn resolve(
    space: &ColorSpace,
    values: &[f32],
    opacity: f32,
    icc: Option<&paged_color::IccTransform>,
) -> (Color, Option<[f32; 4]>) {
    let [r, g, b, a] = space.to_rgba(values, opacity).components();
    let shown = Color::rgba(linear(r), linear(g), linear(b), a);
    let [c, m, y, k] = match *values {
        [gray] if space.is_device_gray() => return (shown, Some([0.0, 0.0, 0.0, 1.0 - gray])),
        [c, m, y, k] if space.is_device_cmyk() => [c, m, y, k],
        _ => return (shown, None),
    };
    let Some(icc) = icc else {
        return (shown, Some([c, m, y, k]));
    };
    let paged_color::LinearRgb([r, g, b]) = icc.cmyk_percent_to_linear_rgb(paged_color::Cmyk {
        c: c * 100.0,
        m: m * 100.0,
        y: y * 100.0,
        k: k * 100.0,
    });
    (Color::rgba(r, g, b, a), Some([c, m, y, k]))
}

/// The paint of an object drawn in the space `transform` maps to the placed
/// page, or `None` for one the list cannot draw (a tile, a mesh). `inks` off
/// takes the colours as they show: in a mask's artwork they are its values.
pub(super) fn paint(
    p: &PdfPaint<'_>,
    transform: Affine,
    icc: Option<&paged_color::IccTransform>,
    inks: bool,
    list: &mut DisplayList,
) -> Option<Paint> {
    match p {
        PdfPaint::Color(color) => Some(
            match resolve(
                color.color_space(),
                color.components(),
                color.to_rgba().components()[3],
                icc,
            ) {
                (rgb, Some([c, m, y, k])) if inks => Paint::Cmyk {
                    c,
                    m,
                    y,
                    k,
                    rgb,
                    spot: None,
                },
                (shown, _) => Paint::Solid(shown),
            },
        ),
        PdfPaint::Pattern(pattern) => match &**pattern {
            Pattern::Shading(s) => ramp(s, transform, icc, inks, list),
            Pattern::Tiling(_) => None,
        },
    }
}

/// An axial shading as a linear ramp and a radial one as a radial ramp, in
/// the space `transform` maps to the page. A radial shading between circles
/// of different centres, a mesh and a function of the plane have no ramp.
fn ramp(
    s: &ShadingPattern,
    transform: Affine,
    icc: Option<&paged_color::IccTransform>,
    inks: bool,
    list: &mut DisplayList,
) -> Option<Paint> {
    let ShadingType::RadialAxial {
        coords,
        domain,
        function,
        extend,
        axial,
    } = &*s.shading.shading_type
    else {
        return None;
    };
    if s.transfer_function.is_some() || transform.determinant().abs() < 1e-12 {
        return None;
    }
    let to_path = transform.inverse() * s.matrix;
    let at = |x: f32, y: f32| {
        let p = to_path * Point::new(f64::from(x), f64::from(y));
        (p.x as f32, p.y as f32)
    };
    let mut stops = Vec::with_capacity(RAMP_PIECES + 3);
    let mut values = vec![0.0; function.num_outputs()];
    for i in 0..=RAMP_PIECES {
        let offset = i as f32 / RAMP_PIECES as f32;
        let t = domain[0] + (domain[1] - domain[0]) * offset;
        function.eval(&[t], &mut values)?;
        let (color, ink) = resolve(&s.shading.color_space, &values, s.opacity, icc);
        stops.push(GradientStop {
            offset,
            color,
            ink: ink.filter(|_| inks),
        });
    }
    // Beyond an end that is not extended the shading paints its background,
    // or nothing: a stop just inside the end stands for the edge.
    let outside = s
        .shading
        .background
        .as_ref()
        .map(|b| resolve(&s.shading.color_space, b, s.opacity, icc));
    let edge = |stop: GradientStop, offset: f32| {
        let (color, ink) = outside.unwrap_or((
            Color {
                a: 0.0,
                ..stop.color
            },
            stop.ink,
        ));
        GradientStop {
            offset,
            color,
            ink: ink.filter(|_| inks),
        }
    };
    const EDGE: f32 = 1e-3;
    if !extend[0] {
        let first = stops[0];
        stops[0].offset = EDGE;
        stops.insert(0, edge(first, 0.0));
    }
    if !extend[1] {
        let last = stops[stops.len() - 1];
        if let Some(s) = stops.last_mut() {
            s.offset = 1.0 - EDGE;
        }
        stops.push(edge(last, 1.0));
    }
    let [x0, y0, a, b, c, d] = *coords;
    if *axial {
        return Some(Paint::LinearGradient(list.push_linear_gradient(
            LinearGradient {
                start: at(x0, y0),
                end: at(a, b),
                stops,
            },
        )));
    }
    let (r0, x1, y1, r1) = (a, b, c, d);
    let outer = r0.max(r1);
    if outer <= 0.0 || (x1 - x0).hypot(y1 - y0) > outer * 1e-3 {
        return None;
    }
    // The ramp runs from the centre out: a shading that starts at a circle
    // starts there, and one that runs inwards is turned around.
    for s in &mut stops {
        s.offset = (r0 + (r1 - r0) * s.offset) / outer;
    }
    if r1 < r0 {
        stops.reverse();
    }
    let scale = to_path.determinant().abs().sqrt() as f32;
    Some(Paint::RadialGradient(list.push_radial_gradient(
        RadialGradient {
            center: at(x0, y0),
            radius: outer * scale,
            stops,
        },
    )))
}
