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

//! Adjustment formulas against Photoshop on a full colour grid (image ADR
//! 495): `tooling/oracle/photoshop/probes/adjustment-grid.jsx` put one
//! adjustment layer over 16 hues by 32 values by 32 saturations. The colour
//! sweep of the other recordings has no muted mid-tone, so a formula fitted
//! to it alone can pass there and be wrong on a photograph.
//!
//! The PSD block's own mapping (`paged_psd_fx`) and the engine's evaluation
//! run, on the CPU; no adapter is needed.

use std::path::PathBuf;

use image_conformance::Px;
use image_psd::adjustment::{Adjustment, FilterColor};
use paged_model::{GradientMapStop, RasterOp};

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/photoshop")
}

fn read(path: PathBuf) -> Vec<[f32; 3]> {
    let img = crate::oracle_photoshop::read_png16(&path);
    img.px
        .iter()
        .map(|p| [p[0] as f32, p[1] as f32, p[2] as f32])
        .collect()
}

fn brightness(b: i32, c: i32) -> Adjustment {
    Adjustment::BrightnessContrast {
        brightness: b,
        contrast: c,
        mean: 127,
        lab: false,
        legacy: false,
        auto: false,
    }
}

fn filter(rgb: [u16; 3], density: u32, keep: bool) -> Adjustment {
    Adjustment::PhotoFilter {
        color: FilterColor::Rgb(rgb.map(|v| v * 257)),
        density: density as _,
        preserve_luminosity: keep,
    }
}

fn selective(absolute: bool) -> Adjustment {
    let mut ranges = [[0i16; 4]; 9];
    ranges[0] = [40, -30, 60, 0];
    ranges[1] = [-20, 0, 30, 0];
    ranges[6] = [10, 0, 0, 0];
    ranges[7] = [0, 20, -10, 10];
    ranges[8] = [0, 0, 0, 20];
    Adjustment::SelectiveColor { absolute, ranges }
}

/// The furthest any channel may be, in 8-bit levels.
#[test]
#[allow(non_snake_case)]
fn adjustments_hold_on_a_full_colour_grid__feat__image_psd_layer_import() {
    let grid = read(dir().join("stimuli/colour-grid.png"));
    let cases = [
        ("bc30_40", brightness(30, 40), 1.6),
        ("bc-60_-30", brightness(-60, -30), 1.6),
        ("pf_warm", filter([236, 138, 0], 25, true), 1.0),
        ("pf_blue", filter([0, 109, 255], 60, false), 1.0),
        (
            "cb",
            Adjustment::ColorBalance {
                shadows: [10, -20, 30],
                midtones: [-15, 25, 0],
                highlights: [5, 0, -40],
                preserve_luminosity: true,
            },
            1.0,
        ),
        (
            "bw_tint",
            Adjustment::BlackWhite {
                weights: [40, 60, 40, 60, 20, 80],
                tint: true,
                tint_rgb: [225.0, 211.0, 179.0],
            },
            1.0,
        ),
        ("sc_r", selective(false), 1.0),
        ("sc_a", selective(true), 1.0),
    ];
    let stop = |at: f32, rgb: [f32; 3]| GradientMapStop {
        at,
        color: rgb.map(|v| v / 255.0),
    };
    let map = RasterOp::GradientMap {
        stops: vec![
            stop(0.0, [20.0, 10.0, 80.0]),
            stop(0.5, [200.0, 60.0, 40.0]),
            stop(1.0, [250.0, 240.0, 200.0]),
        ],
        reverse: false,
    };
    let mut wrong = Vec::new();
    for (id, op, bar) in cases
        .iter()
        .map(|(id, a, bar)| (*id, paged_psd_fx::adjustment::raster_op(a), *bar))
        .chain([("gm", map, 1.0)])
    {
        let theirs = read(dir().join(format!("adjustment-grid/{id}.png")));
        let mut px: Vec<Px> = grid.iter().map(|c| Px([c[0], c[1], c[2], 1.0])).collect();
        paged_image_adjust::apply_px(&mut px, 128, 128, &[op], 1.0);
        let mut far: Vec<f32> = px
            .iter()
            .zip(&theirs)
            .map(|(a, b)| {
                (0..3)
                    .map(|i| (a.0[i].clamp(0.0, 1.0) - b[i]).abs())
                    .fold(0.0, f32::max)
                    * 255.0
            })
            .collect();
        far.sort_by(f32::total_cmp);
        let (p99, max) = (far[far.len() * 99 / 100], far[far.len() - 1]);
        println!("{id:<10} p99 {p99:.2} max {max:.2}");
        if max > bar {
            wrong.push(format!("{id}: {max:.2} levels, at most {bar}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
