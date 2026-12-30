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

//! The kernels a layer stack dispatches one at a time, by their scalar
//! twins: the direct adjustments (Gradient Map, Selective Color, Color
//! Lookup) and a fill layer's generators. With them the CPU fold (image ADR
//! 480) composes every stack but one that develops or dissolves, so a
//! document written without a device is whole.
//!
//! The twins are the ones the engine already evaluates its image filters and
//! layer styles with (`paged_kernels::cpu`, `families::gen::reference`), held
//! to each kernel by the conformance tests. The BROWSER build does not take
//! them (image ADR 497): it has a device, or says that it needs one.

use image_kernels::KernelDef;

use crate::ingest::IngestError;

/// Whether `def` runs here without a device.
pub(super) fn runs(def: &KernelDef) -> bool {
    cfg!(not(target_arch = "wasm32")) && NAMES.contains(&def.id)
}

/// Whether a fill layer renders here without a device.
pub(super) const FILLS: bool = cfg!(not(target_arch = "wasm32"));

const NAMES: [&str; 3] = [
    "adjust.gradient_map",
    "adjust.selective_color",
    "adjust.lut3d",
];

/// `def` over `inputs` (rgba16float texels, `w × h`), as one dispatch of it.
#[cfg(target_arch = "wasm32")]
pub(super) fn run(
    def: &KernelDef,
    _: &[&[u8]],
    _: &[u8],
    _: u32,
    _: u32,
) -> Result<Vec<u8>, IngestError> {
    Err(IngestError::Unsupported(format!(
        "{} is GPU-only here — call init_gpu first",
        def.id
    )))
}

#[cfg(not(target_arch = "wasm32"))]
pub(super) use native::run;

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use half::f16;
    use image_kernels::cpu;
    use image_kernels::families::cast::{cast_unpremultiply, CastUnpremultiplyParams};
    use image_kernels::families::gen::reference as gen;
    use image_kernels::reference_prelude::Px;

    use super::{IngestError, KernelDef};
    use crate::region_filter::store_f16;

    fn texels(bytes: &[u8]) -> Vec<[f32; 4]> {
        let of = |t: &[u8; 8]| {
            std::array::from_fn(|c| f16::from_le_bytes([t[c * 2], t[c * 2 + 1]]).to_f32())
        };
        bytes.as_chunks::<8>().0.iter().map(of).collect()
    }

    fn params<P: bytemuck::AnyBitPattern>(def: &KernelDef, bytes: &[u8]) -> Result<P, IngestError> {
        bytemuck::try_pod_read_unaligned(bytes)
            .map_err(|e| IngestError::Pipeline(format!("{}: parameters: {e}", def.id)))
    }

    pub(in crate::layers) fn run(
        def: &KernelDef,
        inputs: &[&[u8]],
        block: &[u8],
        w: u32,
        h: u32,
    ) -> Result<Vec<u8>, IngestError> {
        let n = w as usize * h as usize;
        let first = inputs.first().map(|b| texels(b)).unwrap_or_default();
        if first.len() < n {
            return Err(IngestError::Pipeline(format!(
                "{}: {} texels for {w}×{h}",
                def.id,
                first.len()
            )));
        }
        let mut out = Vec::with_capacity(n * 8);
        let mut put = |p: [f32; 4]| {
            for v in p {
                out.extend_from_slice(&f16::from_f32(store_f16(v)).to_le_bytes());
            }
        };
        let points = |f: &dyn Fn(Px) -> Px, put: &mut dyn FnMut([f32; 4])| {
            for p in first.iter().take(n) {
                put(f(Px(*p)).0);
            }
        };
        let drawn = |f: &dyn Fn(u32, u32) -> [f32; 4], put: &mut dyn FnMut([f32; 4])| {
            for y in 0..h {
                for x in 0..w {
                    put(f(x, y));
                }
            }
        };
        match def.id {
            "adjust.gradient_map" => {
                let p = params(def, block)?;
                points(&|a| cpu::gradient_map(a, &p), &mut put);
            }
            "adjust.selective_color" => {
                let p = params(def, block)?;
                points(&|a| cpu::selective_color(a, &p), &mut put);
            }
            "adjust.lut3d" => {
                let p = params(def, block)?;
                points(&|a| cpu::lut3d(a, &p), &mut put);
            }
            "cast.unpremultiply" => {
                let p = CastUnpremultiplyParams::new();
                points(&|a| cast_unpremultiply(a, Px([0.0; 4]), &p), &mut put);
            }
            "gen.solid" => {
                let p = params(def, block)?;
                drawn(&|_, _| gen::solid(&p), &mut put);
            }
            "gen.linear_gradient" => {
                let p = params(def, block)?;
                drawn(&|x, y| gen::linear(x, y, &p), &mut put);
            }
            "gen.radial_gradient" => {
                let p = params(def, block)?;
                drawn(&|x, y| gen::radial(x, y, &p), &mut put);
            }
            "gen.angular_gradient" => {
                let p = params(def, block)?;
                drawn(&|x, y| gen::angular(x, y, &p), &mut put);
            }
            "gen.reflected_gradient" => {
                let p = params(def, block)?;
                drawn(&|x, y| gen::reflected(x, y, &p), &mut put);
            }
            "gen.diamond_gradient" => {
                let p = params(def, block)?;
                drawn(&|x, y| gen::diamond(x, y, &p), &mut put);
            }
            "gen.pattern" => {
                let p = params(def, block)?;
                let tile = inputs.get(1).map(|b| texels(b)).unwrap_or_default();
                let at = |x: u32, y: u32| {
                    let under = first[(y * w + x) as usize];
                    gen::pattern(x, y, under, &tile, w, h, &p)
                };
                drawn(&at, &mut put);
            }
            other => {
                return Err(IngestError::Unsupported(format!(
                    "{other} has no scalar twin here — call init_gpu first"
                )))
            }
        }
        Ok(out)
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[allow(non_snake_case)]
mod tests {
    use std::sync::Arc;

    use image_gpu::coverage::SelectionCoverage;
    use paged_model::{GradientMapStop, RasterOp};

    use crate::layers::{AdjustmentOps, LayerStack};
    use crate::region_filter::{with_f16_store, F16Store};

    const W: u32 = 40;
    const H: u32 = 24;

    /// Colours over an alpha ramp.
    fn ramp() -> Arc<[u8]> {
        let px = (0..W * H).flat_map(|i| {
            let (x, y) = (i % W, i / W);
            [x * 6, y * 10, 255 - x * 6, 255 - y * 5].map(|v| v as u8)
        });
        px.collect::<Vec<_>>().into()
    }

    fn direct() -> Vec<RasterOp> {
        let stop = |at, color| GradientMapStop { at, color };
        let mut ranges = [[0.0; 4]; 9];
        ranges[0] = [0.4, -0.3, 0.2, 0.1];
        ranges[4] = [-0.5, 0.2, 0.3, 0.0];
        ranges[7] = [0.1, 0.1, -0.2, 0.05];
        let edge = |i: usize| [0.1, 0.5, 0.8][i % 3];
        let cube = (0..27).flat_map(|i| [1.0 - edge(i), edge(i / 3), edge(i / 9)]);
        vec![
            RasterOp::GradientMap {
                stops: vec![
                    stop(0.0, [0.1, 0.0, 0.3]),
                    stop(0.4, [0.9, 0.2, 0.1]),
                    stop(1.0, [1.0, 0.95, 0.6]),
                ],
                reverse: false,
            },
            RasterOp::SelectiveColor {
                ranges,
                absolute: true,
            },
            RasterOp::ColorLookup {
                name: String::new(),
                size: 3,
                cube: cube.collect(),
            },
        ]
    }

    /// A direct adjustment at partial opacity under a mask composes the same
    /// without a device, to within a level.
    #[test]
    fn a_direct_adjustment_composes_the_same_without_a_device__feat__image_layers_photoshop_parity()
    {
        let ctx = image_gpu::test_support::device_or_skip("direct adjustments");
        for op in direct() {
            let mut s = LayerStack::from_image(W, H, ramp()).expect("stack");
            let i = s.add_adjustment_layer("", AdjustmentOps::one(op), None);
            s.set_opacity(i, 0.7).expect("opacity");
            let half = (0..W * H).map(|i| (i % W * 6) as u8).collect();
            let cov = SelectionCoverage::from_data(W, H, half).expect("coverage");
            s.set_mask(i, Arc::new(cov)).expect("mask");
            assert_eq!(s.needs_a_device(), None);
            let compose = || pollster::block_on(s.composite(None, None)).expect("twins");
            // The device stores toward zero; the comparison is of the sums.
            let ours = with_f16_store(F16Store::TowardZero, compose);
            assert_ne!(&ours[..], &ramp()[..]);
            let Some(ctx) = ctx else { continue };
            let theirs = pollster::block_on(s.composite(Some(ctx), None)).expect("device");
            let most = ours
                .iter()
                .zip(theirs.iter())
                .map(|(a, b)| a.abs_diff(*b))
                .max();
            assert!(most <= Some(1), "{:?}: {most:?}", s.layers()[i].name);
        }
    }

    /// What no twin runs is said by name.
    #[test]
    fn a_develop_layer_and_dissolve_need_a_device__feat__image_layers_photoshop_parity() {
        let mut s = LayerStack::from_image(W, H, ramp()).expect("stack");
        s.add("Paint");
        s.set_blend(1, "dissolve").expect("dissolve");
        s.edit_active(
            "Paint",
            image_core::Region::new(0, 0, W, H),
            crate::pixels::Pixels::from_rgba8(ramp()),
        )
        .expect("paint");
        assert_eq!(
            s.needs_a_device(),
            Some("a layer in the blend mode Dissolve")
        );
        s.remove(1).expect("remove");
        assert_eq!(s.needs_a_device(), None);
    }
}
