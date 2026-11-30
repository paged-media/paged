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

//! Concept 2 — the colour-management engine behind a narrow trait.
//!
//! [`Cmm`] is the ONLY surface panels / the renderer / (later) the
//! PDF exporter see; the CMM behind it (tintbox, Little CMS 2.19 in
//! Rust, on every target) stays inside this crate. The trait operates
//! on [`WorkingColor`] — a thin adapter
//! over the resolved channels of `idml_import::ColorEntry` (the
//! IDML-faithful model stays canonical; this is NOT a new colour
//! type system).
//!
//! Intent + black-point compensation are CONSTRUCTOR state, not
//! per-call parameters: an ICC transform bakes its intent at build
//! time, and the document model is per-document settings (InDesign's
//! Color Settings) — per-object intent overrides can layer on later
//! by holding more than one `IccCmm`.

use crate::cms::{tint, ProfileRef};
use crate::{Cmyk, IccTransform, LinearRgb};

/// A resolved colour value entering the CMM. Built by the caller
/// from `ColorEntry` (after `effective_cmyk()` folds spot
/// alternates + swatch tints) — see `paged-renderer`'s
/// `color_paint.rs` chokepoint.
#[derive(Debug, Clone, Copy)]
pub enum WorkingColor {
    /// CMYK percentages, 0..=100 per channel (IDML's native shape).
    Cmyk(Cmyk),
    /// CIELAB, D50 white point (IDML `Space="LAB"`).
    Lab { l: f32, a: f32, b: f32 },
    /// sRGB-encoded components 0..=1 (IDML stores 0..=255; divide
    /// before constructing).
    Rgb([f32; 3]),
    /// Gray ink percentage 0..=100 (0 = paper, 100 = solid).
    Gray(f32),
}

/// Rendering intent: the ICC's four, as Little CMS renders them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Intent {
    Perceptual,
    RelativeColorimetric,
    Saturation,
    AbsoluteColorimetric,
}

impl Intent {
    /// Parse the IDML / wire spelling ("Perceptual",
    /// "RelativeColorimetric", …). Unknown ⇒ None.
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "Perceptual" | "perceptual" => Some(Self::Perceptual),
            "RelativeColorimetric" | "relativeColorimetric" => Some(Self::RelativeColorimetric),
            "Saturation" | "saturation" => Some(Self::Saturation),
            "AbsoluteColorimetric" | "absoluteColorimetric" => Some(Self::AbsoluteColorimetric),
            _ => None,
        }
    }

    pub fn name(&self) -> &'static str {
        match self {
            Self::Perceptual => "Perceptual",
            Self::RelativeColorimetric => "RelativeColorimetric",
            Self::Saturation => "Saturation",
            Self::AbsoluteColorimetric => "AbsoluteColorimetric",
        }
    }
}

/// Per-document display-resolution settings. `Default` reproduces
/// the values that were hardcoded before this module existed
/// (Relative Colorimetric + BPC) so an unconfigured pipeline renders
/// bit-identically.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DisplaySetup {
    pub intent: Intent,
    pub bpc: bool,
}

impl Default for DisplaySetup {
    fn default() -> Self {
        Self {
            intent: Intent::RelativeColorimetric,
            bpc: true,
        }
    }
}

/// Concept-3 export colour policy (InDesign's Output → Color
/// Conversion, reduced to the two modes that matter for X-4):
///
/// - `PreserveNumbers` — "No Color Conversion": every space encodes
///   natively in the PDF (CMYK numbers byte-equal, RGB stays RGB
///   ICCBased, Lab stays Lab). The prepress-safe default.
/// - `ConvertToDestination` — RGB/Lab content converts to the
///   destination CMYK profile; native CMYK *numbers are still
///   preserved* (re-separating CMYK→CMYK through the PCS would
///   shift pure 100-K text onto four plates — InDesign's "Convert
///   to Destination (Preserve Numbers)" semantics, the only
///   variant a layout exporter can responsibly default to).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ExportPolicy {
    #[default]
    PreserveNumbers,
    ConvertToDestination,
}

/// Out-of-gamut verdict for the mixer's warning triangle. A derived
/// read, never a binding kind (concept §5).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GamutStatus {
    InGamut,
    OutOfGamut {
        /// Round-trip ΔE*ab against the destination space.
        delta_e: f32,
    },
}

/// The colour-management engine. One narrow trait; the
/// implementation never leaks past it.
pub trait Cmm {
    /// Any [`WorkingColor`] → the linear-RGB working space the GPU
    /// expects. CMYK goes through the ICC transform when a working
    /// profile is configured (naive fallback otherwise — the
    /// pre-existing `to_linear_rgb` math, kept bit-identical); Lab
    /// resolves analytically (D50→D65 Bradford → linear sRGB);
    /// RGB/Gray decode analytically.
    fn resolve_display(&self, c: WorkingColor) -> LinearRgb;

    /// Out-of-gamut flag against the configured CMYK working space.
    fn check_gamut(&self, c: WorkingColor) -> GamutStatus;

    /// Concept-3 seam — export conversion preserving native spaces
    /// per policy. Identity until the PDF exporter lands; kept on
    /// the trait so the exporter compiles against the final shape.
    fn convert_for_export(&self, c: WorkingColor) -> WorkingColor;
}

/// The shipping `Cmm`: ICC for CMYK, analytic Lab/RGB/Gray. Build
/// once per document settings change and reuse — transforms are
/// expensive to create.
pub struct IccCmm {
    cmyk: Option<IccTransform>,
    setup: DisplaySetup,
    /// M4 — round-trip transforms for `check_gamut` (built lazily
    /// from the same profile). None until a profile is configured.
    gamut: Option<GamutProbe>,
    /// Concept-3 export state. Policy defaults to PreserveNumbers
    /// (identity); the destination transforms only exist after
    /// [`Self::configure_export`] with a profile.
    export_policy: ExportPolicy,
    export_dest: Option<ExportDestination>,
}

impl IccCmm {
    /// `cmyk_profile`: the document's CMYK working-space profile
    /// bytes (e.g. Coated FOGRA39). `None` ⇒ the naive fallback
    /// path — exactly today's unconfigured behaviour.
    pub fn new(cmyk_profile: Option<&[u8]>, setup: DisplaySetup) -> Self {
        let cmyk = cmyk_profile.and_then(|bytes| {
            match IccTransform::cmyk_to_linear_rgb_with(bytes, setup.intent, setup.bpc) {
                Ok(t) => Some(t),
                Err(e) => {
                    tracing::warn!(error = %e, "CMYK working-space profile rejected; falling back to naive conversion");
                    None
                }
            }
        });
        let gamut = cmyk_profile.and_then(GamutProbe::new);
        Self {
            cmyk,
            setup,
            gamut,
            export_policy: ExportPolicy::default(),
            export_dest: None,
        }
    }

    /// Configure the Concept-3 export seam: the destination CMYK
    /// profile (normally the OutputIntent profile) plus the policy.
    /// Without a profile, `ConvertToDestination` degrades to
    /// identity with a warning — the PDF exporter enforces "X-4
    /// needs an output intent" before it gets here, so this is a
    /// programmer-error guard, not a user path.
    pub fn configure_export(&mut self, destination_profile: Option<&[u8]>, policy: ExportPolicy) {
        self.export_policy = policy;
        self.export_dest = destination_profile.and_then(|bytes| {
            match ExportDestination::new(bytes, self.setup) {
                Some(d) => Some(d),
                None => {
                    tracing::warn!(
                        "export destination profile rejected; ConvertToDestination degrades to PreserveNumbers"
                    );
                    None
                }
            }
        });
    }

    /// Convert sRGB bytes to destination CMYK bytes (0 = no ink) through
    /// the export destination configured by [`Self::configure_export`],
    /// in bulk: a raster export (a CMYK TIFF) converts every pixel through
    /// one transform. `false`, with `out` untouched, when no destination
    /// is configured. Panics when the slices differ in length.
    pub fn export_rgb8_to_cmyk8(&self, rgb: &[[u8; 3]], out: &mut [[u8; 4]]) -> bool {
        assert_eq!(rgb.len(), out.len(), "one CMYK pixel per RGB pixel");
        match &self.export_dest {
            Some(d) => {
                d.rgb8_to_cmyk8(rgb, out);
                true
            }
            None => false,
        }
    }

    pub fn export_policy(&self) -> ExportPolicy {
        self.export_policy
    }

    pub fn setup(&self) -> DisplaySetup {
        self.setup
    }

    pub fn has_cmyk_profile(&self) -> bool {
        self.cmyk.is_some()
    }

    /// Borrow the underlying CMYK transform (the renderer's
    /// gradient tessellation batches conversions through it).
    pub fn cmyk_transform(&self) -> Option<&IccTransform> {
        self.cmyk.as_ref()
    }

    /// The naive CMYK→linear-RGB fallback — byte-for-byte the math
    /// `idml_import::graphic::to_linear_rgb` has always used, so an
    /// unconfigured pipeline stays bit-identical.
    fn naive_cmyk(c: Cmyk) -> LinearRgb {
        let [r, g, b] =
            crate::math::naive_cmyk_to_srgb(c.c / 100.0, c.m / 100.0, c.y / 100.0, c.k / 100.0);
        LinearRgb([srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)])
    }
}

impl Cmm for IccCmm {
    fn resolve_display(&self, c: WorkingColor) -> LinearRgb {
        match c {
            WorkingColor::Cmyk(cmyk) => match &self.cmyk {
                Some(t) => t.cmyk_percent_to_linear_rgb(cmyk),
                None => Self::naive_cmyk(cmyk),
            },
            WorkingColor::Lab { l, a, b } => crate::lab::lab_d50_to_linear_srgb(l, a, b),
            WorkingColor::Rgb([r, g, b]) => {
                LinearRgb([srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)])
            }
            WorkingColor::Gray(pct) => {
                let g = srgb_to_linear(1.0 - pct / 100.0);
                LinearRgb([g, g, g])
            }
        }
    }

    fn check_gamut(&self, c: WorkingColor) -> GamutStatus {
        match &self.gamut {
            Some(probe) => probe.check(c),
            // No CMYK working space configured — nothing to be out
            // of gamut AGAINST; the mixer shows no warning.
            None => GamutStatus::InGamut,
        }
    }

    fn convert_for_export(&self, c: WorkingColor) -> WorkingColor {
        match self.export_policy {
            // Native spaces encode as-is in the PDF.
            ExportPolicy::PreserveNumbers => c,
            ExportPolicy::ConvertToDestination => match c {
                // CMYK numbers are preserved under BOTH policies —
                // see the ExportPolicy doc (re-separation through
                // the PCS would break pure-K).
                WorkingColor::Cmyk(_) => c,
                // Gray IS single-ink black; routing it through the
                // profile would contaminate C/M/Y. K-only CMYK is
                // the conversion every prepress workflow expects.
                WorkingColor::Gray(pct) => WorkingColor::Cmyk(crate::Cmyk {
                    c: 0.0,
                    m: 0.0,
                    y: 0.0,
                    k: pct,
                }),
                WorkingColor::Rgb(rgb) => match &self.export_dest {
                    Some(d) => WorkingColor::Cmyk(d.rgb_to_cmyk(rgb)),
                    None => c,
                },
                WorkingColor::Lab { l, a, b } => match &self.export_dest {
                    Some(d) => WorkingColor::Cmyk(d.lab_to_cmyk(l, a, b)),
                    None => c,
                },
            },
        }
    }
}

/// Destination-profile transforms for `ConvertToDestination`: sRGB→CMYK
/// (8-bit, the display path's quantisation) and Lab→CMYK (float).
struct ExportDestination {
    rgb: tintbox::transform::Transform,
    lab: tintbox::transform::Transform,
}

impl ExportDestination {
    fn new(profile_bytes: &[u8], setup: DisplaySetup) -> Option<Self> {
        use tintbox::format::decode::{TYPE_CMYK_8, TYPE_CMYK_FLT, TYPE_RGB_8};
        let dst = tint::profile(ProfileRef::Icc(profile_bytes)).ok()?;
        let srgb = tint::profile(ProfileRef::Srgb).ok()?;
        // 8-bit RGB endpoint for parity with the display path's
        // quantisation (poppler-style 8-bit colour throughout).
        let rgb = tint::transform(
            &srgb,
            TYPE_RGB_8,
            &dst,
            TYPE_CMYK_8,
            setup.intent,
            setup.bpc,
            tint::Eval::Optimized,
        )
        .ok()?;
        let lab = tint::transform(
            &tint::lab4().ok()?,
            tint::LAB_FLT,
            &dst,
            TYPE_CMYK_FLT,
            setup.intent,
            setup.bpc,
            tint::Eval::Optimized,
        )
        .ok()?;
        Some(Self { rgb, lab })
    }

    /// sRGB-encoded 0..=1 → destination CMYK percentages.
    fn rgb_to_cmyk(&self, rgb: [f32; 3]) -> crate::Cmyk {
        let to_byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        let mut out = [0u8; 4];
        self.rgb.do_transform(&rgb.map(to_byte), &mut out, 1);
        let pct = |b: u8| b as f32 / 255.0 * 100.0;
        crate::Cmyk {
            c: pct(out[0]),
            m: pct(out[1]),
            y: pct(out[2]),
            k: pct(out[3]),
        }
    }

    fn rgb8_to_cmyk8(&self, rgb: &[[u8; 3]], out: &mut [[u8; 4]]) {
        self.rgb
            .do_transform(rgb.as_flattened(), out.as_flattened_mut(), rgb.len());
    }

    /// Lab(D50) → destination CMYK percentages (float CMYK is 0..=100).
    fn lab_to_cmyk(&self, l: f32, a: f32, b: f32) -> crate::Cmyk {
        let [c, m, y, k] = float_transform::<3, 4>(&self.lab, [l, a, b]);
        crate::Cmyk { c, m, y, k }
    }
}

/// One float pixel through a packed-float transform.
fn float_transform<const I: usize, const O: usize>(
    t: &tintbox::transform::Transform,
    input: [f32; I],
) -> [f32; O] {
    let bytes: [[u8; 4]; I] = input.map(f32::to_le_bytes);
    let mut out = [[0u8; 4]; O];
    t.do_transform(bytes.as_flattened(), out.as_flattened_mut(), 1);
    out.map(f32::from_le_bytes)
}

/// sRGB EOTF decode — identical constants to
/// `idml_import::graphic::srgb_to_linear` (duplicated by design:
/// parse must not depend on this crate, and the renderer needs the
/// same curve from both). The one in this crate is [`crate::math`]'s.
pub(crate) use crate::math::srgb_to_linear;

/// Round-trip gamut probe against the CMYK working space (M4):
/// Lab(D50) → CMYK(working space) → Lab(D50); the ΔE between input
/// and round-tripped Lab is the out-of-gamut measure. Built from the
/// same profile bytes as the display transform.
pub struct GamutProbe {
    to_cmyk: tintbox::transform::Transform,
    to_lab: tintbox::transform::Transform,
}

impl GamutProbe {
    pub fn new(profile_bytes: &[u8]) -> Option<Self> {
        use tintbox::format::decode::TYPE_CMYK_FLT;
        let cmyk = tint::profile(ProfileRef::Icc(profile_bytes)).ok()?;
        let lab = tint::lab4().ok()?;
        // Relative colorimetric both ways — the round trip measures
        // gamut clipping, not intent rendering.
        let rel = Intent::RelativeColorimetric;
        let opt = tint::Eval::Optimized;
        let to_cmyk =
            tint::transform(&lab, tint::LAB_FLT, &cmyk, TYPE_CMYK_FLT, rel, false, opt).ok()?;
        let to_lab =
            tint::transform(&cmyk, TYPE_CMYK_FLT, &lab, tint::LAB_FLT, rel, false, opt).ok()?;
        Some(Self { to_cmyk, to_lab })
    }

    fn check(&self, c: WorkingColor) -> GamutStatus {
        let lab_in = match working_to_lab(c) {
            Some(lab) => lab,
            // CMYK input is in its own gamut by definition.
            None => return GamutStatus::InGamut,
        };
        // Float CMYK is 0..100 per channel; float Lab is real Lab.
        let cmyk = float_transform::<3, 4>(&self.to_cmyk, lab_in);
        let lab_out = float_transform::<4, 3>(&self.to_lab, cmyk);
        let de = delta_e_76(lab_in, lab_out);
        if de > GAMUT_DELTA_E_THRESHOLD {
            GamutStatus::OutOfGamut { delta_e: de }
        } else {
            GamutStatus::InGamut
        }
    }
}

/// Resolve a WorkingColor to Lab(D50) for the round trip. CMYK
/// returns None (already in the destination space).
fn working_to_lab(c: WorkingColor) -> Option<[f32; 3]> {
    match c {
        WorkingColor::Cmyk(_) => None,
        WorkingColor::Lab { l, a, b } => Some([l, a, b]),
        WorkingColor::Rgb(rgb) => Some(crate::lab::srgb_to_lab_d50(rgb)),
        WorkingColor::Gray(pct) => Some(crate::lab::srgb_to_lab_d50([1.0 - pct / 100.0; 3])),
    }
}

/// Threshold above which a round-trip ΔE*ab counts as out of gamut.
/// 2.3 is the classic just-noticeable difference; we use 3.0 to
/// avoid flagging quantisation noise on 8-bit transform paths.
const GAMUT_DELTA_E_THRESHOLD: f32 = 3.0;

// CIE76 ΔE*ab — sufficient for a warning triangle (CIEDE2000 is
// overkill for a boolean gate): the crate's one definition.
use crate::cms::delta_e76 as delta_e_76;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn naive_cmyk_matches_parse_layer_math() {
        // (1-c)(1-k) per channel, sRGB-decoded — the exact
        // pre-existing fallback. K=100 black:
        let LinearRgb(black) = IccCmm::naive_cmyk(Cmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 100.0,
        });
        assert_eq!(black, [0.0, 0.0, 0.0]);
        // Paper white:
        let LinearRgb(white) = IccCmm::naive_cmyk(Cmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 0.0,
        });
        assert_eq!(white, [1.0, 1.0, 1.0]);
    }

    #[test]
    fn unconfigured_cmm_resolves_all_spaces() {
        let cmm = IccCmm::new(None, DisplaySetup::default());
        let LinearRgb(rgb) = cmm.resolve_display(WorkingColor::Rgb([1.0, 0.0, 0.0]));
        assert_eq!(rgb, [1.0, 0.0, 0.0]);
        let LinearRgb(gray) = cmm.resolve_display(WorkingColor::Gray(100.0));
        assert!(gray[0].abs() < 1e-6);
        let LinearRgb(lab_white) = cmm.resolve_display(WorkingColor::Lab {
            l: 100.0,
            a: 0.0,
            b: 0.0,
        });
        assert!(lab_white.iter().all(|v| (v - 1.0).abs() < 1e-3));
        // No working space configured ⇒ never out of gamut.
        assert_eq!(
            cmm.check_gamut(WorkingColor::Lab {
                l: 50.0,
                a: 120.0,
                b: -100.0
            }),
            GamutStatus::InGamut
        );
    }

    #[test]
    fn export_preserve_numbers_is_identity() {
        let cmm = IccCmm::new(None, DisplaySetup::default());
        // Default policy: every space passes through untouched.
        let cmyk = Cmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 100.0,
        };
        match cmm.convert_for_export(WorkingColor::Cmyk(cmyk)) {
            WorkingColor::Cmyk(out) => assert_eq!(out.k, 100.0),
            other => panic!("expected Cmyk, got {other:?}"),
        }
        match cmm.convert_for_export(WorkingColor::Rgb([1.0, 0.0, 0.0])) {
            WorkingColor::Rgb(rgb) => assert_eq!(rgb, [1.0, 0.0, 0.0]),
            other => panic!("expected Rgb, got {other:?}"),
        }
    }

    #[test]
    fn export_convert_to_destination_semantics() {
        let mut cmm = IccCmm::new(None, DisplaySetup::default());
        cmm.configure_export(None, ExportPolicy::ConvertToDestination);
        // CMYK numbers preserved even under Convert (no PCS
        // re-separation — pure K must stay pure K).
        let cmyk = Cmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 100.0,
        };
        match cmm.convert_for_export(WorkingColor::Cmyk(cmyk)) {
            WorkingColor::Cmyk(out) => {
                assert_eq!((out.c, out.m, out.y, out.k), (0.0, 0.0, 0.0, 100.0));
            }
            other => panic!("expected Cmyk, got {other:?}"),
        }
        // Gray → K-only CMYK, never contaminated through a profile.
        match cmm.convert_for_export(WorkingColor::Gray(40.0)) {
            WorkingColor::Cmyk(out) => {
                assert_eq!((out.c, out.m, out.y), (0.0, 0.0, 0.0));
                assert_eq!(out.k, 40.0);
            }
            other => panic!("expected Cmyk, got {other:?}"),
        }
        // No destination profile configured ⇒ RGB degrades to
        // identity (the exporter gates X-4 on an output intent
        // before this can matter).
        match cmm.convert_for_export(WorkingColor::Rgb([0.2, 0.4, 0.6])) {
            WorkingColor::Rgb(rgb) => assert_eq!(rgb, [0.2, 0.4, 0.6]),
            other => panic!("expected Rgb, got {other:?}"),
        }
    }

    #[test]
    fn intent_names_round_trip() {
        for i in [
            Intent::Perceptual,
            Intent::RelativeColorimetric,
            Intent::Saturation,
            Intent::AbsoluteColorimetric,
        ] {
            assert_eq!(Intent::from_name(i.name()), Some(i));
        }
        assert_eq!(Intent::from_name("UseColorSettings"), None);
    }
}
