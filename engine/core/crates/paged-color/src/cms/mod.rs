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

//! Colour management: conversions between ICC profiles with an explicit
//! [`Intent`] and black-point compensation, soft proofing and the gamut
//! check, through the engine's one CMM on every target.
//!
//! The CMM is tintbox, a pure-Rust reimplementation of Little CMS 2.19
//! that converts to the same bytes (engine ADR 003, amendment of
//! 2026-11-30; the fork in `vendor/tintbox`). Native and wasm32 therefore
//! convert alike, and alike to the C library: `tests/tintbox_parity.rs`
//! holds every 8-bit sample to it.
//!
//! [`Transform`] converts pixels between two profiles: Gray, RGB, CMYK or
//! Lab, 8-bit or float. Lab endpoints are CIELAB under the ICC's D50 white,
//! converted here to and from the XYZ PCS, so the CMM only ever sees device
//! profiles and XYZ.
//!
//! **Black-point compensation** is Little CMS's: Adobe's published
//! algorithm ("Adobe Systems' Implementation of Black Point Compensation",
//! 2006). It applies between two device profiles under the perceptual,
//! relative-colorimetric and saturation intents; absolute colorimetric never
//! compensates (it reproduces the source's black as measured), and a Lab
//! endpoint has the PCS black, which needs none. Under the perceptual and
//! saturation intents a v4 destination compensates whether or not BPC was
//! asked for: ICC v4's perceptual tables share one reference medium black.
//!
//! [`SoftProof`] simulates an output device on a display, and
//! [`GamutCheck`] flags the pixels an output profile cannot reproduce
//! within a ΔE threshold.

mod embedded;
mod icc;
mod pcs;
mod proof;
pub(crate) mod tint;

pub use crate::cmm::Intent;
pub use pcs::{delta_e76, lab_to_xyz, xyz_to_lab, D50};
pub use proof::{GamutCheck, GamutMask, ProofOptions, SoftProof};

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum CmsError {
    #[error("profile rejected: {0}")]
    BadProfile(String),
    #[error("the profile's color space is {profile:?}, the layout's is {layout:?}")]
    SpaceMismatch { profile: Space, layout: Space },
    #[error("unsupported: {0}")]
    Unsupported(String),
}

/// A colour space as pixels carry it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Space {
    Gray,
    Rgb,
    Cmyk,
    /// CIELAB, D50 white (the ICC PCS).
    Lab,
}

impl Space {
    pub fn channels(self) -> usize {
        match self {
            Space::Gray => 1,
            Space::Rgb | Space::Lab => 3,
            Space::Cmyk => 4,
        }
    }
}

/// Interleaved pixel layout: the colour channels, then alpha when
/// `alpha` is set.
///
/// Sample conventions. 8-bit: device channels 0..=255 (CMYK: 255 is full
/// ink); Lab in the ICC 8-bit encoding (L* × 255/100, a* + 128, b* + 128).
/// Float: device channels 0..=1 (CMYK: 1 is full ink); Lab as real values
/// (L* 0..=100, a* and b* about −128..=127); alpha 0..=1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Layout {
    pub space: Space,
    pub alpha: bool,
}

impl Layout {
    pub const GRAY: Layout = Layout::new(Space::Gray, false);
    pub const RGB: Layout = Layout::new(Space::Rgb, false);
    pub const RGBA: Layout = Layout::new(Space::Rgb, true);
    pub const CMYK: Layout = Layout::new(Space::Cmyk, false);
    pub const LAB: Layout = Layout::new(Space::Lab, false);

    pub const fn new(space: Space, alpha: bool) -> Layout {
        Layout { space, alpha }
    }

    /// Samples per pixel.
    pub fn channels(self) -> usize {
        self.space.channels() + usize::from(self.alpha)
    }
}

/// A profile to build a transform from.
#[derive(Debug, Clone, Copy)]
pub enum ProfileRef<'a> {
    /// ICC profile bytes.
    Icc(&'a [u8]),
    /// The built-in sRGB (IEC 61966-2-1), Little CMS's `cmsCreate_sRGBProfile`.
    Srgb,
    /// CIELAB under D50: the PCS itself, for [`Space::Lab`] endpoints.
    Lab,
    /// A gray profile with a pure gamma TRC and the D50 white.
    Gray(f32),
}

/// The intent and black-point compensation of one conversion: the
/// rendering half of a document's (or a frame's) colour settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Rendering {
    pub intent: Intent,
    pub bpc: bool,
}

impl Rendering {
    pub const fn new(intent: Intent, bpc: bool) -> Rendering {
        Rendering { intent, bpc }
    }
}

impl Default for Rendering {
    /// Relative colorimetric with BPC: InDesign's and Photoshop's Color
    /// Settings default, and the engine's since it first converted CMYK.
    fn default() -> Self {
        Rendering::new(Intent::RelativeColorimetric, true)
    }
}

/// What a transform does about black-point compensation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BpcApplied {
    /// Not requested, and not implied by the destination.
    Off,
    /// Requested, and nothing to compensate: absolute colorimetric, or a
    /// Lab endpoint.
    NotNeeded,
    /// Compensated: requested, or implied by a v4 destination under the
    /// perceptual and saturation intents.
    Applied,
}

/// Pixels per 8-bit batch: bounds the scratch buffers.
const CHUNK: usize = 4096;
/// Pixels per float batch, larger: a float conversion's per-call setup is.
const FLOAT_CHUNK: usize = 65536;

/// One end of a CMM conversion: a device profile, or the XYZ PCS.
#[derive(Debug, Clone, Copy)]
pub(crate) enum End<'a> {
    Device(ProfileRef<'a>, Space),
    Xyz,
}

/// The profile's own colour space, read from its header (built-ins know
/// theirs).
pub fn profile_space(profile: ProfileRef<'_>) -> Result<Space, CmsError> {
    icc::Facts::of(profile).map(|f| f.space)
}

/// Resolve a (profile, layout) pair to a CMM end, refusing a layout that
/// is not the profile's space.
fn end_for<'a>(profile: ProfileRef<'a>, space: Space) -> Result<Option<End<'a>>, CmsError> {
    let own = profile_space(profile)?;
    if own != space {
        return Err(CmsError::SpaceMismatch {
            profile: own,
            layout: space,
        });
    }
    Ok(match profile {
        ProfileRef::Lab => None,
        p => Some(End::Device(p, space)),
    })
}

enum Pipeline {
    /// Lab to Lab.
    Identity,
    /// One CMM conversion. `src_lab` / `dst_lab`: the user end is Lab and
    /// the conversion's end is XYZ.
    Direct {
        leg: Box<tint::Leg>,
        src_lab: bool,
        dst_lab: bool,
    },
}

/// A compiled conversion between two profiles. Build once, apply many.
pub struct Transform {
    src: Layout,
    dst: Layout,
    rendering: Rendering,
    bpc: BpcApplied,
    pipeline: Pipeline,
}

impl std::fmt::Debug for Transform {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Transform")
            .field("src", &self.src)
            .field("dst", &self.dst)
            .field("rendering", &self.rendering)
            .field("bpc", &self.bpc)
            .finish_non_exhaustive()
    }
}

impl Transform {
    /// Compile `src` (pixels in `src_layout`) to `dst` (pixels in
    /// `dst_layout`) with `rendering`'s intent and BPC. 8-bit pixels go
    /// through the device link Little CMS precalculates by default (a
    /// CLUT of the conversion, or its matrix-shaper), as every lcms2 build
    /// converts them.
    pub fn new(
        src: ProfileRef<'_>,
        src_layout: Layout,
        dst: ProfileRef<'_>,
        dst_layout: Layout,
        rendering: Rendering,
    ) -> Result<Transform, CmsError> {
        Self::build(
            src,
            src_layout,
            dst,
            dst_layout,
            rendering,
            tint::Eval::Optimized,
        )
    }

    /// [`Self::new`], with 8-bit pixels evaluated through the profiles'
    /// whole pipeline instead of a precalculated device link (Little CMS's
    /// `cmsFLAGS_NOOPTIMIZE`): closer to the profiles' own tables where a
    /// device link's grid is coarse (a CMYK source's 17⁴ CLUT), at a few
    /// times the cost per pixel. Float pixels convert the same either way.
    pub fn new_exact(
        src: ProfileRef<'_>,
        src_layout: Layout,
        dst: ProfileRef<'_>,
        dst_layout: Layout,
        rendering: Rendering,
    ) -> Result<Transform, CmsError> {
        Self::build(
            src,
            src_layout,
            dst,
            dst_layout,
            rendering,
            tint::Eval::Exact,
        )
    }

    fn build(
        src: ProfileRef<'_>,
        src_layout: Layout,
        dst: ProfileRef<'_>,
        dst_layout: Layout,
        rendering: Rendering,
        eval: tint::Eval,
    ) -> Result<Transform, CmsError> {
        let src_end = end_for(src, src_layout.space)?;
        let dst_end = end_for(dst, dst_layout.space)?;
        let intent = rendering.intent;
        let make = |pipeline, bpc| Transform {
            src: src_layout,
            dst: dst_layout,
            rendering,
            bpc,
            pipeline,
        };
        let requested = |applied| {
            if rendering.bpc {
                applied
            } else {
                BpcApplied::Off
            }
        };
        let (s, d) = match (src_end, dst_end) {
            (None, None) => return Ok(make(Pipeline::Identity, requested(BpcApplied::NotNeeded))),
            (Some(s), Some(d)) => (s, d),
            // A Lab end: the conversion runs to or from XYZ, without BPC
            // (the PCS black needs none).
            (s, d) => {
                let leg = tint::leg(
                    s.unwrap_or(End::Xyz),
                    d.unwrap_or(End::Xyz),
                    intent,
                    false,
                    eval,
                )?;
                return Ok(make(
                    Pipeline::Direct {
                        leg: Box::new(leg),
                        src_lab: s.is_none(),
                        dst_lab: d.is_none(),
                    },
                    requested(BpcApplied::NotNeeded),
                ));
            }
        };
        let direct = |bpc: bool, applied: BpcApplied| -> Result<Transform, CmsError> {
            Ok(make(
                Pipeline::Direct {
                    leg: Box::new(tint::leg(s, d, intent, bpc, eval)?),
                    src_lab: false,
                    dst_lab: false,
                },
                applied,
            ))
        };
        // ICC v4's perceptual and saturation tables share one reference
        // medium black, so a v4 destination under those intents compensates
        // whether or not BPC was asked for: Little CMS forces it.
        let implied = matches!(intent, Intent::Perceptual | Intent::Saturation)
            && match d {
                End::Device(p, _) => icc::Facts::of(p)?.is_v4(),
                End::Xyz => false,
            };
        if !rendering.bpc && !implied {
            return direct(false, BpcApplied::Off);
        }
        if intent == Intent::AbsoluteColorimetric {
            return direct(false, BpcApplied::NotNeeded);
        }
        direct(rendering.bpc, BpcApplied::Applied)
    }

    pub fn src_layout(&self) -> Layout {
        self.src
    }

    pub fn dst_layout(&self) -> Layout {
        self.dst
    }

    pub fn rendering(&self) -> Rendering {
        self.rendering
    }

    /// What the transform does about black-point compensation.
    pub fn bpc(&self) -> BpcApplied {
        self.bpc
    }

    fn pixels(&self, src_len: usize, dst_len: usize) -> usize {
        let (si, di) = (self.src.channels(), self.dst.channels());
        assert_eq!(src_len % si, 0, "source is not whole {si}-sample pixels");
        assert_eq!(
            dst_len % di,
            0,
            "destination is not whole {di}-sample pixels"
        );
        let n = src_len / si;
        assert_eq!(
            n,
            dst_len / di,
            "source and destination pixel counts differ"
        );
        n
    }

    /// Convert 8-bit pixels. Panics when the slices are not the same
    /// number of whole pixels of the two layouts.
    pub fn apply_u8(&self, src: &[u8], dst: &mut [u8]) {
        let n = self.pixels(src.len(), dst.len());
        let (si, di) = (self.src.channels(), self.dst.channels());
        let (sc, dc) = (self.src.space.channels(), self.dst.space.channels());
        if !self.src.alpha && !self.dst.alpha {
            // Packed colour channels on both sides: no copies.
            let (mut fs, mut fd) = (Vec::new(), Vec::new());
            for start in (0..n).step_by(CHUNK) {
                let len = CHUNK.min(n - start);
                let s = &src[start * sc..(start + len) * sc];
                let d = &mut dst[start * dc..(start + len) * dc];
                self.run_u8_or_float(s, d, &mut fs, &mut fd);
            }
            return;
        }
        let mut cs = vec![0u8; CHUNK.min(n) * sc];
        let mut cd = vec![0u8; CHUNK.min(n) * dc];
        let (mut fs, mut fd) = (Vec::new(), Vec::new());
        for start in (0..n).step_by(CHUNK) {
            let len = CHUNK.min(n - start);
            let s = &src[start * si..(start + len) * si];
            for (px, out) in s.chunks_exact(si).zip(cs.chunks_exact_mut(sc)) {
                out.copy_from_slice(&px[..sc]);
            }
            let (cs, cd) = (&cs[..len * sc], &mut cd[..len * dc]);
            self.run_u8_or_float(cs, cd, &mut fs, &mut fd);
            let d = &mut dst[start * di..(start + len) * di];
            for ((px, colour), sp) in d
                .chunks_exact_mut(di)
                .zip(cd.chunks_exact(dc))
                .zip(s.chunks_exact(si))
            {
                px[..dc].copy_from_slice(colour);
                if self.dst.alpha {
                    px[dc] = if self.src.alpha { sp[sc] } else { 255 };
                }
            }
        }
    }

    /// Packed 8-bit colour channels, through the float path when the
    /// pipeline has no 8-bit route (a Lab end).
    fn run_u8_or_float(&self, s: &[u8], d: &mut [u8], fs: &mut Vec<f32>, fd: &mut Vec<f32>) {
        if !self.run_u8(s, d) {
            fs.resize(s.len(), 0.0);
            fd.resize(d.len(), 0.0);
            decode_u8(self.src.space, s, fs);
            self.run_f32(fs, fd);
            encode_u8(self.dst.space, fd, d);
        }
    }

    /// Convert float pixels (see [`Layout`] for the sample conventions).
    pub fn apply_f32(&self, src: &[f32], dst: &mut [f32]) {
        let n = self.pixels(src.len(), dst.len());
        let (si, di) = (self.src.channels(), self.dst.channels());
        let (sc, dc) = (self.src.space.channels(), self.dst.space.channels());
        let mut cs = vec![0f32; FLOAT_CHUNK.min(n) * sc];
        let mut cd = vec![0f32; FLOAT_CHUNK.min(n) * dc];
        for start in (0..n).step_by(FLOAT_CHUNK) {
            let len = FLOAT_CHUNK.min(n - start);
            let s = &src[start * si..(start + len) * si];
            if self.src.alpha {
                for (px, out) in s.chunks_exact(si).zip(cs.chunks_exact_mut(sc)) {
                    out.copy_from_slice(&px[..sc]);
                }
            } else {
                cs[..len * sc].copy_from_slice(s);
            }
            self.run_f32(&mut cs[..len * sc], &mut cd[..len * dc]);
            if self.dst.space != Space::Lab {
                // A device takes 0..=1; the float pipeline extrapolates past
                // it for colours outside its gamut.
                for v in &mut cd[..len * dc] {
                    *v = v.clamp(0.0, 1.0);
                }
            }
            let d = &mut dst[start * di..(start + len) * di];
            if !self.dst.alpha {
                d.copy_from_slice(&cd[..len * dc]);
                continue;
            }
            for ((px, colour), sp) in d
                .chunks_exact_mut(di)
                .zip(cd.chunks_exact(dc))
                .zip(s.chunks_exact(si))
            {
                px[..dc].copy_from_slice(colour);
                px[dc] = if self.src.alpha { sp[sc] } else { 1.0 };
            }
        }
    }

    /// Packed colour channels, 8-bit, when the pipeline has an 8-bit
    /// route; `false` sends the caller to the float path.
    fn run_u8(&self, src: &[u8], dst: &mut [u8]) -> bool {
        match &self.pipeline {
            Pipeline::Direct {
                leg,
                src_lab: false,
                dst_lab: false,
            } => leg.run_u8(src, dst),
            Pipeline::Identity => {
                dst.copy_from_slice(src);
                true
            }
            _ => false,
        }
    }

    /// Packed colour channels, float. `src` is scratch (a Lab source is
    /// converted to XYZ in place).
    fn run_f32(&self, src: &mut [f32], dst: &mut [f32]) {
        match &self.pipeline {
            Pipeline::Identity => dst.copy_from_slice(src),
            Pipeline::Direct {
                leg,
                src_lab,
                dst_lab,
            } => {
                if *src_lab {
                    for px in src.as_chunks_mut::<3>().0 {
                        let xyz = lab_to_xyz([px[0], px[1], px[2]]);
                        px.copy_from_slice(&xyz);
                    }
                }
                leg.run_f32(src, dst);
                if *dst_lab {
                    for px in dst.as_chunks_mut::<3>().0 {
                        let lab = xyz_to_lab([px[0], px[1], px[2]]);
                        px.copy_from_slice(&lab);
                    }
                }
            }
        }
    }
}

/// 8-bit samples to the float convention of `space`.
pub(crate) fn decode_u8(space: Space, src: &[u8], dst: &mut [f32]) {
    if space == Space::Lab {
        for (s, d) in src
            .as_chunks::<3>()
            .0
            .iter()
            .zip(dst.as_chunks_mut::<3>().0)
        {
            d[0] = f32::from(s[0]) * 100.0 / 255.0;
            d[1] = f32::from(s[1]) - 128.0;
            d[2] = f32::from(s[2]) - 128.0;
        }
    } else {
        for (s, d) in src.iter().zip(dst.iter_mut()) {
            *d = f32::from(*s) / 255.0;
        }
    }
}

/// Float samples of `space` to 8 bits, rounded and clamped.
pub(crate) fn encode_u8(space: Space, src: &[f32], dst: &mut [u8]) {
    let q = |v: f32| v.round().clamp(0.0, 255.0) as u8;
    if space == Space::Lab {
        for (s, d) in src
            .as_chunks::<3>()
            .0
            .iter()
            .zip(dst.as_chunks_mut::<3>().0)
        {
            d[0] = q(s[0] * 255.0 / 100.0);
            d[1] = q(s[1] + 128.0);
            d[2] = q(s[2] + 128.0);
        }
    } else {
        for (s, d) in src.iter().zip(dst.iter_mut()) {
            *d = q(*s * 255.0);
        }
    }
}

/// The ICC bytes of an sRGB profile: what an export or a saved document of
/// sRGB pixels embeds, and the working RGB space the image module converts
/// into when a document names none. The same bytes every time (see
/// `embedded.rs` for where they come from).
pub fn srgb_icc() -> Vec<u8> {
    embedded::SRGB.to_vec()
}

/// The ICC bytes of "Gray Gamma 2.2", a grey with a pure 2.2 gamma and the
/// D50 white (the grey [`ProfileRef::Gray`] names at 2.2): what a Grayscale
/// document written by the image module embeds, so a reader takes its greys
/// as they were made. The same bytes every time.
pub fn gray_gamma_2_2_icc() -> Vec<u8> {
    embedded::GRAY_GAMMA_2_2.to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_embedded_profiles_are_the_built_ins() {
        let gray = gray_gamma_2_2_icc();
        assert_eq!(&gray[36..40], b"acsp", "an ICC profile");
        assert_eq!(&gray[16..20], b"GRAY", "a grey colour space");
        let tags = u32::from_be_bytes(gray[128..132].try_into().expect("count"));
        let has =
            |sig: &[u8; 4]| (0..tags as usize).any(|i| &gray[132 + 12 * i..136 + 12 * i] == sig);
        assert!(has(b"desc") && has(b"kTRC"), "a description and a grey TRC");
        let srgb = srgb_icc();
        assert_eq!(&srgb[16..20], b"RGB ");
        assert_eq!(&srgb[24..30], &[0x07, 0xd0, 0, 1, 0, 1], "2000-01-01");

        // Converting through an embedded profile is converting through the
        // built-in one, to the 8-bit level.
        let ramp: Vec<u8> = (0..=255).collect();
        let to_srgb = |profile: ProfileRef<'_>| {
            let t = Transform::new(
                profile,
                Layout::GRAY,
                ProfileRef::Srgb,
                Layout::RGB,
                Rendering::default(),
            )
            .expect("gray to sRGB");
            let mut out = vec![0u8; 256 * 3];
            t.apply_u8(&ramp, &mut out);
            out
        };
        let near = |a: &[u8], b: &[u8]| a.iter().zip(b).map(|(x, y)| x.abs_diff(*y)).max();
        let built_in = to_srgb(ProfileRef::Gray(2.2));
        assert!(near(&built_in, &to_srgb(ProfileRef::Icc(&gray))) <= Some(1));
        let cube: Vec<u8> = (0..=255u8)
            .step_by(15)
            .flat_map(|v| [v, 255 - v, v / 2])
            .collect();
        let from_srgb = |profile: ProfileRef<'_>| {
            let t = Transform::new(
                profile,
                Layout::RGB,
                ProfileRef::Srgb,
                Layout::RGB,
                Rendering::default(),
            )
            .expect("sRGB to sRGB");
            let mut out = vec![0u8; cube.len()];
            t.apply_u8(&cube, &mut out);
            out
        };
        assert!(near(&cube, &from_srgb(ProfileRef::Icc(&srgb))) <= Some(1));
    }

    #[test]
    fn layouts_count_their_samples() {
        assert_eq!(Layout::RGBA.channels(), 4);
        assert_eq!(Layout::new(Space::Cmyk, true).channels(), 5);
        assert_eq!(Layout::GRAY.channels(), 1);
    }

    #[test]
    fn lab_8bit_encoding_round_trips() {
        let lab = [100.0f32, 0.0, 0.0, 50.0, -20.0, 30.0];
        let mut b = [0u8; 6];
        encode_u8(Space::Lab, &lab, &mut b);
        assert_eq!(b, [255, 128, 128, 128, 108, 158]);
        let mut back = [0f32; 6];
        decode_u8(Space::Lab, &b, &mut back);
        assert!((back[3] - 50.2).abs() < 0.1);
        assert_eq!(back[4], -20.0);
    }

    #[test]
    fn a_layout_that_is_not_the_profiles_space_is_refused() {
        let err = Transform::new(
            ProfileRef::Srgb,
            Layout::CMYK,
            ProfileRef::Srgb,
            Layout::RGB,
            Rendering::new(Intent::Perceptual, false),
        )
        .unwrap_err();
        assert_eq!(
            err,
            CmsError::SpaceMismatch {
                profile: Space::Rgb,
                layout: Space::Cmyk
            }
        );
    }

    #[test]
    fn lab_to_lab_is_the_identity() {
        let t = Transform::new(
            ProfileRef::Lab,
            Layout::LAB,
            ProfileRef::Lab,
            Layout::LAB,
            Rendering::default(),
        )
        .expect("identity");
        let mut out = [0f32; 3];
        t.apply_f32(&[50.0, 10.0, -10.0], &mut out);
        assert_eq!(out, [50.0, 10.0, -10.0]);
        assert_eq!(t.bpc(), BpcApplied::NotNeeded);
    }

    #[test]
    fn alpha_is_carried_and_packed_pixels_convert_alike() {
        let t = |src, dst| {
            Transform::new(
                ProfileRef::Srgb,
                src,
                ProfileRef::Gray(2.2),
                dst,
                Rendering::default(),
            )
            .expect("sRGB to gray")
        };
        let rgb = [10u8, 200, 30, 250, 250, 250];
        let rgba = [10u8, 200, 30, 7, 250, 250, 250, 99];
        let mut packed = [0u8; 2];
        t(Layout::RGB, Layout::GRAY).apply_u8(&rgb, &mut packed);
        let mut with_alpha = [0u8; 4];
        t(Layout::RGBA, Layout::new(Space::Gray, true)).apply_u8(&rgba, &mut with_alpha);
        assert_eq!(with_alpha, [packed[0], 7, packed[1], 99]);
    }
}
