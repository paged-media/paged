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

//! Color management.
//!
//! One CMM on every target: tintbox, a pure-Rust reimplementation of
//! Little CMS 2.19 that converts to the same bytes as the C library
//! (engine ADR 003, amendment of 2026-11-30), so the browser converts
//! exactly as a native build does. All document paints are resolved to a
//! linear RGB working space before being shipped to the GPU; the final
//! sRGB (or proof-profile) conversion happens in a fragment shader so
//! blending remains physically meaningful.
//!
//! - [`IccTransform`] / [`IccCmm`]: the renderer's paint path, CMYK through
//!   the document's working profile (relative colorimetric with BPC by
//!   default), with output matching what `pdftoppm` produces on the same
//!   PDF (poppler uses Little CMS too). Without a CMYK profile the naive
//!   CMYK conversion is the fallback.
//! - [`cms`]: conversions between any two profiles with an explicit intent
//!   and black-point compensation, soft proofing and the gamut check.

pub mod ase;
pub mod cmm;
/// Conversions between ICC profiles: explicit intents, black-point
/// compensation, soft proof and gamut check.
pub mod cms;
pub mod harmony;
pub mod lab;
pub mod math;
/// Shared CMYK-profile discovery for TESTS across the workspace. Lives in
/// the library (not a dev-dependency) so `paged-canvas`'s tests can use
/// the same resolver `paged-color`'s do — three divergent copies is how
/// ~8 colour tests ended up silently skipping (see the module docs).
/// One CMYK-profile precedence for every caller — the production half
/// of what [`test_profiles`] does for tests.
mod profile_info;
pub mod profiles;
pub mod test_profiles;

pub use cmm::{Cmm, DisplaySetup, ExportPolicy, GamutStatus, IccCmm, Intent, WorkingColor};
pub use profile_info::profile_description;

#[derive(Debug, thiserror::Error)]
pub enum IccError {
    #[error("ICC profile bytes invalid")]
    Invalid,
    #[error("ICC transform: {0}")]
    Transform(String),
}

/// CMYK percentage values (each 0.0..=100.0). InDesign's native shape.
#[derive(Debug, Clone, Copy)]
pub struct Cmyk {
    pub c: f32,
    pub m: f32,
    pub y: f32,
    pub k: f32,
}

/// Linear RGB (0.0..=1.0) — the working space the GPU renderer
/// expects. sRGB gamma encoding is applied at the rasterizer's
/// boundary, not here.
#[derive(Debug, Clone, Copy)]
pub struct LinearRgb(pub [f32; 3]);

/// Wraps a CMYK → linear-RGB ICC transform. Build once per render and
/// reuse — transforms are expensive to create.
pub struct IccTransform {
    // Boxed: the transform carries its device link and formatters inline
    // (several hundred bytes), and callers hold the handle in enums.
    transform: Box<tintbox::transform::Transform>,
}

impl IccTransform {
    /// Build a CMYK → linear-sRGB transform, relative colorimetric with
    /// black-point compensation (idea.md §9.2 default) — today's
    /// hardcoded behaviour, preserved verbatim so an unconfigured
    /// pipeline renders bit-identically. New callers use
    /// [`Self::cmyk_to_linear_rgb_with`].
    ///
    /// `cmyk_profile` is the source CMYK ICC profile (e.g. Coated FOGRA39
    /// v2 — bring your own).
    pub fn cmyk_to_linear_rgb(cmyk_profile: &[u8]) -> Result<Self, IccError> {
        Self::cmyk_to_linear_rgb_with(cmyk_profile, cmm::Intent::RelativeColorimetric, true)
    }

    pub fn cmyk_to_linear_rgb_with(
        cmyk_profile: &[u8],
        intent: cmm::Intent,
        bpc: bool,
    ) -> Result<Self, IccError> {
        use tintbox::format::decode::{TYPE_CMYK_8, TYPE_RGB_8};
        let src = cms::tint::profile(cms::ProfileRef::Icc(cmyk_profile))
            .map_err(|_| IccError::Invalid)?;
        // Mimic poppler's GfxICCBasedColorSpace transform setup so our
        // CMYK→sRGB matches what `pdftoppm` produces from an InDesign-
        // exported PDF (the corpus reference path). Poppler uses:
        //   - 8-bit CMYK source (BYTES_SH(1))
        //   - 8-bit RGB destination (TYPE_RGB_8) into a real sRGB
        //     profile (with the actual sRGB TRC, not gamma=1.0)
        //   - Relative Colorimetric, no flags (no BPC)
        // We diverge in two places by necessity: our destination
        // profile is Little CMS's built-in sRGB rather than the system
        // display profile, and we then un-gamma the output back to
        // linear for the renderer's linear-RGB compositing. The un-gamma
        // step is the inverse of the gamma the destination applied, so
        // this is mathematically a no-op trip — but the transform
        // *internally* runs through the destination's TRC, which changes
        // the precision/quantisation of the output relative to a
        // flat-linear destination. Empirically this closes the ~3-4 ΔE
        // residual on geometry.idml's K=100 black squares (flat-linear →
        // sRGB ≈(29,29,27); poppler-style → ≈(35,31,32) matching
        // pdftoppm's reference rasterisation).
        let dst = cms::tint::profile(cms::ProfileRef::Srgb)
            .map_err(|e| IccError::Transform(e.to_string()))?;
        // Concept 2 — intent + BPC are per-document settings; the
        // defaults reproduce the previously hardcoded
        // RelativeColorimetric + BPC exactly.
        let optimized = cms::tint::Eval::Optimized;
        let transform =
            cms::tint::transform(&src, TYPE_CMYK_8, &dst, TYPE_RGB_8, intent, bpc, optimized)
                .map_err(|e| IccError::Transform(e.to_string()))?;
        Ok(IccTransform {
            transform: Box::new(transform),
        })
    }

    /// Convert a single CMYK percentage triple to linear RGB.
    pub fn cmyk_percent_to_linear_rgb(&self, cmyk: Cmyk) -> LinearRgb {
        // The transform takes 8-bit CMYK (0..255 per channel). Quantise
        // the IDML's 0..100 percentages by mapping `pct/100 * 255` and
        // rounding — same precision poppler uses (8-bit CMYK throughout
        // its color path).
        let to_byte = |pct: f32| (pct * 2.55).round().clamp(0.0, 255.0) as u8;
        let input = [
            to_byte(cmyk.c),
            to_byte(cmyk.m),
            to_byte(cmyk.y),
            to_byte(cmyk.k),
        ];
        // Destination is real-sRGB (with sRGB TRC); output is
        // gamma-encoded sRGB bytes. Decode back to linear so the
        // renderer's downstream compositing stays in linear-light
        // space. The encode/decode trip is mathematically a no-op but
        // the transform's internal precision is what matches poppler's
        // pdftoppm-equivalent output values.
        let mut output = [0u8; 3];
        self.transform.do_transform(&input, &mut output, 1);
        let to_linear = |b: u8| -> f32 { crate::math::srgb_to_linear(b as f32 / 255.0) };
        LinearRgb(output.map(to_linear))
    }

    /// Track 1b: batch CMYK-8 → sRGB-8 byte transform. Used by the
    /// streaming JPEG decoder when a CMYK JPEG carries its own
    /// embedded ICC profile (annual-report-template / Q-03 newspaper
    /// packs) — we build a one-shot `IccTransform` from those bytes
    /// rather than the document-default CMYK profile. The output is
    /// sRGB-encoded bytes (the transform's destination has a real sRGB
    /// TRC, matching `cmyk_percent_to_linear_rgb`'s internal trip),
    /// suitable for direct copy into an RGBA8 buffer without an extra
    /// encode pass.
    pub fn cmyk_bytes_to_rgb_bytes(&self, cmyk: &[[u8; 4]], rgb: &mut [[u8; 3]]) {
        let n = cmyk.len().min(rgb.len());
        self.transform
            .do_transform(cmyk[..n].as_flattened(), rgb[..n].as_flattened_mut(), n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmyk_struct_holds_percentage_values() {
        let c = Cmyk {
            c: 0.0,
            m: 100.0,
            y: 100.0,
            k: 0.0,
        };
        assert_eq!(c.c, 0.0);
        assert_eq!(c.m, 100.0);
    }

    #[test]
    fn junk_profile_bytes_are_refused() {
        let result = IccTransform::cmyk_to_linear_rgb(&[]);
        assert!(matches!(result, Err(IccError::Invalid)));
    }
}
