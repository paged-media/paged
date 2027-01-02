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

//! A native look (`dml_native::native`) as the paint of a view scene.
//!
//! Shadows, glows, soft edges and reflections are not drawn on a worksheet's
//! surface: each would cost the presenter a layer in every frame.

use dml_geom::place::{apply, Affine};
use dml_native::native::{NativeFeather, NativeFx, NativeGradient};
use paged_preset_geom::model::ContourFill;
use paged_view_scene::{
    Gradient, GradientShape, LineCap, PathSeg, Rgba, ShapeFill, StrokeStyle, ViewItem, ViewRect,
    ViewScene,
};

/// The finest line, in points.
const HAIRLINE: f32 = 0.25;

/// `#RRGGBB` at an opacity (0 to 1).
pub(super) fn rgba(hex: &str, opacity: f32) -> Rgba {
    let digits = hex.strip_prefix('#').unwrap_or(hex);
    let rgb = u32::from_str_radix(digits, 16).unwrap_or(0);
    Rgba::rgb(rgb).with_alpha((opacity.clamp(0.0, 1.0) * 255.0).round() as u8)
}

/// A point of a drawing's own box in the scene.
pub(super) fn on(map: &Affine, x: f64, y: f64) -> (f32, f32) {
    let (x, y) = apply(map, (x, y));
    (x as f32, y as f32)
}

fn shaded(c: Rgba, shade: ContourFill) -> Rgba {
    let [r, g, b, a] = c.0;
    let one = |v: u8| (shade.shade_srgb(f32::from(v) / 255.0) * 255.0).round() as u8;
    Rgba([one(r), one(g), one(b), a])
}

/// The fill of an area: its gradient, or its colour `solid`. `map` takes the
/// box the gradient is stated in to the scene.
pub(super) fn fill(
    solid: Option<&str>,
    fx: Option<&NativeFx>,
    map: &Affine,
    shade: ContourFill,
) -> Option<ShapeFill> {
    let opacity = fx.and_then(|f| f.opacity).map_or(1.0, |o| o / 100.0);
    let gradient = fx.and_then(|f| {
        let mut g = gradient(f.gradient.as_ref()?, f.gradient_feather.as_ref(), map)?;
        for (_, c) in &mut g.stops {
            let a = f32::from(c.0[3]) * opacity;
            *c = shaded(*c, shade).with_alpha(a.round() as u8);
        }
        Some(ShapeFill::Gradient(g))
    });
    gradient.or_else(|| Some(ShapeFill::Solid(shaded(rgba(solid?, opacity), shade))))
}

fn gradient(g: &NativeGradient, fade: Option<&NativeFeather>, map: &Affine) -> Option<Gradient> {
    let ((x, y), length) = (g.start?, f64::from(g.length?));
    let shape = match g.kind.as_str() {
        "radial" => GradientShape::Radial {
            center: on(map, x, y),
            radius: length as f32,
        },
        _ => {
            // The angle is counter-clockwise, y goes down.
            let (sin, cos) = f64::from(g.angle.unwrap_or(0.0)).to_radians().sin_cos();
            GradientShape::Linear {
                from: on(map, x, y),
                to: on(map, x + length * cos, y - length * sin),
            }
        }
    };
    let stops = stops(&g.stops, fade.map_or(&[], |f| &f.stops));
    (stops.len() >= 2).then_some(Gradient { shape, stops })
}

/// The colours and how far they fade as one row of stops.
fn stops(colors: &[(f32, String)], fades: &[(f32, f32)]) -> Vec<(f32, Rgba)> {
    let solid: Vec<(f32, Rgba)> = colors
        .iter()
        .map(|(at, hex)| (*at, rgba(hex, 1.0)))
        .collect();
    let mut places: Vec<f32> = solid.iter().map(|s| s.0).collect();
    places.extend(fades.iter().map(|f| f.0));
    places.sort_by(f32::total_cmp);
    places.dedup();
    let between = |from: f32, to: f32, t: f32| from + (to - from) * t;
    places
        .into_iter()
        .filter_map(|at| {
            let (a, b, t) = around(&solid, at)?;
            let mix = |i: usize| between(f32::from(a.0[i]), f32::from(b.0[i]), t).round() as u8;
            let opacity = around(fades, at).map_or(100.0, |(a, b, t)| between(a, b, t));
            let alpha = (opacity * 2.55).round() as u8;
            Some((at / 100.0, Rgba([mix(0), mix(1), mix(2), alpha])))
        })
        .collect()
}

/// The two stops a place is between, and how far it is from the first.
fn around<T: Copy>(stops: &[(f32, T)], at: f32) -> Option<(T, T, f32)> {
    let after = stops.partition_point(|s| s.0 <= at);
    let before = stops.get(after.saturating_sub(1))?;
    let next = stops.get(after).unwrap_or(before);
    let t = match next.0 > before.0 {
        true => ((at - before.0) / (next.0 - before.0)).clamp(0.0, 1.0),
        false => 0.0,
    };
    Some((before.1, next.1, t))
}

/// A line of a colour and weight.
pub(super) fn line(hex: &str, weight: f64) -> StrokeStyle {
    StrokeStyle::solid((weight as f32).max(HAIRLINE), rgba(hex, 1.0))
}

/// The outline a shape or a picture has.
pub(super) fn outline(fx: &NativeFx) -> Option<StrokeStyle> {
    let s = fx.stroke.as_ref()?;
    Some(StrokeStyle {
        dash: s.dash.clone(),
        cap: match s.cap.as_deref() {
            Some("RoundEndCap") => LineCap::Round,
            Some("ProjectingEndCap") => LineCap::Square,
            _ => LineCap::Butt,
        },
        ..line(&s.color, f64::from(s.weight))
    })
}

pub(super) fn push_fill(out: &mut ViewScene, path: Vec<PathSeg>, fill: ShapeFill) {
    out.items.push(match fill {
        ShapeFill::Solid(color) => ViewItem::FillPath(path, color),
        ShapeFill::Gradient(gradient) => ViewItem::FillGradient(path, gradient),
    });
}

/// The corners of a `w` by `h` box where `map` puts it.
pub(super) fn corners(map: &Affine, r: [f64; 4]) -> Vec<PathSeg> {
    let [x, y, w, h] = r;
    closed(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h)].map(|(x, y)| on(map, x, y)))
}

pub(super) fn closed(points: &[(f32, f32)]) -> Vec<PathSeg> {
    let mut path = open(points);
    path.push(PathSeg::Close);
    path
}

pub(super) fn open(points: &[(f32, f32)]) -> Vec<PathSeg> {
    let seg = |(i, &(x, y)): (usize, &(f32, f32))| match i {
        0 => PathSeg::Move(x, y),
        _ => PathSeg::Line(x, y),
    };
    points.iter().enumerate().map(seg).collect()
}

/// A box no text leaves.
pub(super) const EVERYWHERE: ViewRect = ViewRect::new(-1e5, -1e5, 2e5, 2e5);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_and_fades_make_one_row_of_stops() {
        let colors = [(0.0, "#000000".to_string()), (100.0, "#FFFFFF".to_string())];
        let fades = [(0.0, 100.0), (50.0, 0.0), (100.0, 100.0)];
        let all = stops(&colors, &fades);
        assert_eq!(
            all,
            vec![
                (0.0, Rgba([0, 0, 0, 255])),
                (0.5, Rgba([128, 128, 128, 0])),
                (1.0, Rgba([255, 255, 255, 255])),
            ]
        );
        assert_eq!(stops(&colors, &[]).len(), 2);
    }

    #[test]
    fn a_gradient_goes_up_the_page_at_90_degrees() {
        let g = NativeGradient {
            kind: "linear".into(),
            stops: vec![(0.0, "#FF0000".into()), (100.0, "#0000FF".into())],
            angle: Some(90.0),
            length: Some(40.0),
            start: Some((10.0, 40.0)),
        };
        let shape = gradient(&g, None, &dml_geom::place::IDENTITY)
            .unwrap()
            .shape;
        let GradientShape::Linear { from, to } = shape else {
            panic!("a linear one");
        };
        assert_eq!(from, (10.0, 40.0));
        assert!((to.0 - 10.0).abs() < 1e-4 && to.1.abs() < 1e-4);
    }
}
