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

//! Photoshop's 8-bit tables (engine ADR 1037, amendment 2026-11-11): the
//! Levels, Exposure (with offset and gamma) and Curves of an adjustment are
//! evaluated as 256-entry tables, measured against Photoshop-written layers
//! by paged.image (Levels within 2 levels, channel then composite;
//! Exposure within 1 level). They moved here from paged.image's typed
//! adjustment model so that the engine's filter stack and the image
//! module's GPU chain read one table: they are the reference both are held
//! to.

use paged_model::{GradientMapStop, LevelsRecord};

/// A level given as a fraction, in Photoshop's 0..=255: a value within a
/// thousandth of a level of an integer is that integer, so a level that
/// came from a file's integer (or the panel's) is evaluated exactly as it.
fn level(v: f32) -> f64 {
    let x = f64::from(v) * 255.0;
    if (x - x.round()).abs() < 1e-3 {
        x.round()
    } else {
        x
    }
}

/// One Levels record as a 256-entry table: the input range normalised,
/// raised to 1/gamma, mapped onto the output range (Photoshop's order). The
/// gamma is taken at Photoshop's two decimals, so a value that came from a
/// file's ×100 integer is evaluated exactly as that integer.
pub fn levels_table(r: &LevelsRecord) -> [u8; 256] {
    let (ib, iw) = (level(r.in_black), level(r.in_white));
    let (ob, ow) = (level(r.out_black), level(r.out_white));
    let g = ((f64::from(r.gamma) * 100.0).round() / 100.0).max(0.01);
    let mut lut = [0u8; 256];
    for (x, slot) in lut.iter_mut().enumerate() {
        let t = ((x as f64 - ib) / (iw - ib).max(1.0)).clamp(0.0, 1.0);
        *slot = (ob + t.powf(1.0 / g) * (ow - ob)).round().clamp(0.0, 255.0) as u8;
    }
    lut
}

/// Photoshop's Exposure as a table: the code decoded to light with a 2.2
/// power, scaled by 2^exposure, offset, raised to 1/gamma, re-encoded.
/// Measured on a Photoshop-written layer (exposure 0.4, offset −0.03,
/// gamma 1.2): within 1 level.
pub fn exposure_table(exposure: f32, offset: f32, gamma: f32) -> [u8; 256] {
    let (e, o, g) = (
        f64::from(exposure),
        f64::from(offset),
        f64::from(gamma).max(0.01),
    );
    let mut lut = [0u8; 256];
    for (x, slot) in lut.iter_mut().enumerate() {
        let light = (x as f64 / 255.0).powf(2.2) * e.exp2() + o;
        let v = light.max(0.0).powf(1.0 / g).min(1.0).powf(1.0 / 2.2);
        *slot = (v * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    lut
}

/// Photoshop's Brightness/Contrast (the one that is not "legacy") as a
/// table: `brightness` −150..=150, then `contrast` −50..=100 (image ADR 495).
/// Black and white stay where they are.
pub fn brightness_contrast_table(brightness: f64, contrast: f64) -> [u8; 256] {
    std::array::from_fn(|i| {
        let v = contrast_curve(brightness_curve(i as f64 / 255.0, brightness), contrast);
        (v * 255.0).round().clamp(0.0, 255.0) as u8
    })
}

/// One brightness step of at most 100: a straight line of slope
/// `2^(b / 110)` up to the middle of the range, then a cubic to white that
/// arrives at slope `1 / (1 + 12 (slope − 1))`, no less than a tenth.
fn brighten_step(x: f64, b: f64) -> f64 {
    let slope = (b / 110.0).exp2();
    let knee = 0.5 / slope;
    if x <= knee {
        return slope * x;
    }
    let span = 1.0 - knee;
    let (start, end) = (
        slope * span,
        (1.0 / (1.0 + 12.0 * (slope - 1.0))).max(0.1) * span,
    );
    let u = ((x - knee) / span).min(1.0);
    let (u2, u3) = (u * u, u * u * u);
    0.5 + start * (u - 2.0 * u2 + u3) + end * (u3 - u2) + 0.5 * (3.0 * u2 - 2.0 * u3)
}

/// Brighter runs in steps of 100; darker is the inverse of brighter.
fn brightness_curve(x: f64, b: f64) -> f64 {
    let up = |x: f64, b: f64| {
        if b > 100.0 {
            brighten_step(brighten_step(x, 100.0), b - 100.0)
        } else {
            brighten_step(x, b)
        }
    };
    if b >= 0.0 {
        return up(x, b);
    }
    // Increasing on 0..=1, so bisection finds the one input.
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..48 {
        let mid = 0.5 * (lo + hi);
        if up(mid, -b) < x {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

/// Two parabolas that meet in the middle grey.
fn contrast_curve(x: f64, c: f64) -> f64 {
    let half = |t: f64| t - 0.0152 * c * t * (0.5 - t);
    if x <= 0.5 {
        half(x)
    } else {
        1.0 - half(1.0 - x)
    }
}

/// The table of a `keep_ends` Brightness/Contrast op, from its fractions.
pub fn keep_ends_table(brightness: f32, contrast: f32) -> [u8; 256] {
    let c = f64::from(contrast);
    brightness_contrast_table(
        level(brightness).clamp(-150.0, 150.0),
        (((c - 1.0) * 1e4).round() / 100.0).clamp(-50.0, 100.0),
    )
}

/// A curve as a table — Photoshop's natural cubic spline through `points`
/// (`[input, output]`, 0..=1).
pub fn curve_table(points: &[[f32; 2]]) -> [u8; 256] {
    let pts: Vec<(f32, f32)> = points.iter().map(|p| (p[0], p[1])).collect();
    paged_pixel::curve_lut_natural(&pts)
}

/// The identity table.
pub fn identity_table() -> [u8; 256] {
    std::array::from_fn(|i| i as u8)
}

/// The 256-entry RGB ramp of a gradient map's stops (sorted by position,
/// linear between them, flat beyond the ends), reversed when asked.
pub fn gradient_ramp(stops: &[GradientMapStop], reverse: bool) -> [[f32; 3]; 256] {
    let mut s: Vec<GradientMapStop> = stops.to_vec();
    s.sort_by(|a, b| a.at.total_cmp(&b.at));
    let mut out = [[0.0f32; 3]; 256];
    if s.is_empty() {
        for (i, e) in out.iter_mut().enumerate() {
            *e = [i as f32 / 255.0; 3];
        }
        return out;
    }
    for (i, e) in out.iter_mut().enumerate() {
        let t = i as f32 / 255.0;
        let t = if reverse { 1.0 - t } else { t };
        let first = s[0];
        let last = s[s.len() - 1];
        *e = if t <= first.at {
            first.color
        } else if t >= last.at {
            last.color
        } else {
            let k = s.windows(2).position(|w| t >= w[0].at && t <= w[1].at);
            match k {
                Some(k) => {
                    let (a, b) = (s[k], s[k + 1]);
                    let span = (b.at - a.at).max(f32::EPSILON);
                    let f = (t - a.at) / span;
                    [0, 1, 2].map(|c| a.color[c] + (b.color[c] - a.color[c]) * f)
                }
                None => last.color,
            }
        };
    }
    out
}

/// The 256-entry RGB ramp of a GRADIENT MAP's stops, as Photoshop draws a
/// gradient at its default smoothness (image ADR 495): a cubic through the
/// stops whose slope at a stop is that of the chord between its
/// neighbours (half its segment's at the ends), held inside each segment's
/// two colours. Two stops make half a straight line, half a smoothstep.
pub fn gradient_map_ramp(stops: &[GradientMapStop], reverse: bool) -> [[f32; 3]; 256] {
    let mut s: Vec<GradientMapStop> = stops.to_vec();
    s.sort_by(|a, b| a.at.total_cmp(&b.at));
    let n = s.len();
    if n < 2 {
        return gradient_ramp(stops, reverse);
    }
    let slope = |j: usize, c: usize| {
        let (a, b) = (s[j.saturating_sub(1)], s[(j + 1).min(n - 1)]);
        let half = if j == 0 || j == n - 1 { 0.5 } else { 1.0 };
        half * (b.color[c] - a.color[c]) / (b.at - a.at).max(f32::EPSILON)
    };
    let mut out = [[0.0f32; 3]; 256];
    for (i, e) in out.iter_mut().enumerate() {
        let t = i as f32 / 255.0;
        let t = if reverse { 1.0 - t } else { t };
        *e = if t <= s[0].at {
            s[0].color
        } else if t >= s[n - 1].at {
            s[n - 1].color
        } else {
            let k = (0..n - 2).find(|&k| t <= s[k + 1].at).unwrap_or(n - 2);
            let (a, b) = (s[k], s[k + 1]);
            let h = (b.at - a.at).max(f32::EPSILON);
            let u = (t - a.at) / h;
            let (u2, u3) = (u * u, u * u * u);
            [0, 1, 2].map(|c| {
                let (p, q) = (a.color[c], b.color[c]);
                let v = (2.0 * u3 - 3.0 * u2 + 1.0) * p
                    + (u3 - 2.0 * u2 + u) * h * slope(k, c)
                    + (3.0 * u2 - 2.0 * u3) * q
                    + (u3 - u2) * h * slope(k + 1, c);
                v.clamp(p.min(q), p.max(q))
            })
        };
    }
    out
}

/// The 256-entry ramp a TINTED Black & White maps its grey through
/// (Photoshop, image ADR 495): the tint moved to the grey's luminosity,
/// then pulled towards the grey until it fits, as the Color blend mode
/// does.
pub fn tint_ramp(tint: [f32; 3]) -> [[f32; 3]; 256] {
    let lum = |c: [f32; 3]| 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    let of_tint = lum(tint);
    std::array::from_fn(|i| {
        let grey = i as f32 / 255.0;
        let mut c = tint.map(|v| v + grey - of_tint);
        let min = c[0].min(c[1].min(c[2]));
        let max = c[0].max(c[1].max(c[2]));
        if min < 0.0 {
            c = c.map(|v| grey + (v - grey) * grey / (grey - min));
        }
        if max > 1.0 {
            c = c.map(|v| grey + (v - grey) * (1.0 - grey) / (max - grey));
        }
        c.map(|v| v.clamp(0.0, 1.0))
    })
}

/// The identity colour cube of edge `size` (red fastest).
pub fn identity_cube(size: usize) -> Vec<f32> {
    let n = (size.max(2) - 1) as f32;
    let mut v = Vec::with_capacity(size * size * size * 3);
    for b in 0..size {
        for g in 0..size {
            for r in 0..size {
                v.extend_from_slice(&[r as f32 / n, g as f32 / n, b as f32 / n]);
            }
        }
    }
    v
}

/// A colour cube resampled to edge `to` (trilinear), the cube a kernel of a
/// fixed edge evaluates a look of another size through.
pub fn resample_cube(cube: &[f32], size: usize, to: usize) -> Vec<f32> {
    if size == to {
        return cube.to_vec();
    }
    let id = identity_cube(to);
    id.as_chunks::<3>()
        .0
        .iter()
        .flat_map(|c| {
            let p = paged_kernels::cpu::lut3d_cube(
                paged_kernels::Px([c[0], c[1], c[2], 1.0]),
                cube,
                size,
            );
            [p.0[0], p.0[1], p.0[2]]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_level_given_as_a_fraction_is_its_integer() {
        for k in 0..=255u16 {
            assert_eq!(level(f32::from(k) / 255.0), f64::from(k), "{k}");
        }
    }

    #[test]
    fn the_identity_tables_are_the_identity() {
        assert_eq!(levels_table(&LevelsRecord::IDENTITY), identity_table());
        assert_eq!(exposure_table(0.0, 0.0, 1.0), identity_table());
        assert_eq!(curve_table(&[[0.0, 0.0], [1.0, 1.0]]), identity_table());
    }
}

#[cfg(test)]
mod brightness_contrast_tests {
    use super::*;

    /// Photoshop 27.10's answers at inputs 32, 96, 160 and 224, 16 bits
    /// rounded to a tenth of a level (image ADR 495).
    #[test]
    #[allow(non_snake_case)]
    fn brightness_contrast_is_photoshops__feat__images_graphics_image_filter_stack() {
        for (b, c, want) in [
            (150.0, 0.0, [82.0, 214.1, 248.8, 254.3]),
            (50.0, 0.0, [43.7, 131.0, 203.6, 245.7]),
            (-100.0, 0.0, [17.0, 50.9, 87.1, 146.8]),
            (0.0, 100.0, [13.7, 77.5, 178.6, 241.9]),
            (0.0, -50.0, [41.0, 104.7, 150.9, 215.1]),
            (100.0, 100.0, [35.7, 194.6, 246.4, 254.1]),
        ] {
            let t = brightness_contrast_table(b, c);
            for (x, w) in [32usize, 96, 160, 224].into_iter().zip(want) {
                assert!(
                    (f64::from(t[x]) - w).abs() <= 1.6,
                    "{b}/{c} at {x}: {} not {w}",
                    t[x]
                );
            }
        }
        assert_eq!(brightness_contrast_table(0.0, 0.0), identity_table());
        for (b, c) in [(150.0, 100.0), (-150.0, -50.0), (37.0, -12.0)] {
            let t = brightness_contrast_table(b, c);
            assert_eq!((t[0], t[255]), (0, 255));
            assert!(t.windows(2).all(|w| w[0] <= w[1]));
        }
    }
}
