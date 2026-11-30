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

//! The engine's CMM: tintbox, a reimplementation of Little CMS 2.19 that
//! converts to the same bytes, on every target. Each conversion is built
//! the way Little CMS builds it: the built-in profiles held in memory as
//! `cmsCreate*Profile` holds them, the packed formats, the intent and the
//! BPC flag, and lcms2's default optimizer chain for 8-bit pixels
//! (`OptimizationStrategy::Lcms2Compat`, the precalculated device link).
//! Float pixels run lcms2's unoptimised float pipeline, through tintbox's
//! batched evaluator (`OptimizationStrategy::AccurateFast`), which computes
//! the same values. The crate is the fork in `vendor/tintbox` (engine ADR
//! 003); `tests/tintbox_parity.rs` holds it to the C library.

use tintbox::color::CIExyY;
use tintbox::curve::build_gamma;
use tintbox::format::decode::{
    TYPE_CMYK_8, TYPE_CMYK_FLT, TYPE_GRAY_8, TYPE_GRAY_FLT, TYPE_LAB_FLT, TYPE_RGB_8, TYPE_RGB_FLT,
    TYPE_XYZ_FLT,
};
use tintbox::opt::OptimizationStrategy;
use tintbox::profile::header::RenderingIntent;
use tintbox::profile::serialize::{SlotContent, WritableProfile};
use tintbox::profile::tag::Tag;
use tintbox::profile::virtuals::{
    build_gray_profile, build_lab4_profile, build_srgb_profile, build_xyz_profile,
};
use tintbox::profile::Profile;
use tintbox::sig::Signature;
use tintbox::transform::{Flags, Transform};

use super::{CmsError, End, Intent, ProfileRef, Space};

pub(crate) fn intent(i: Intent) -> RenderingIntent {
    match i {
        Intent::Perceptual => RenderingIntent::Perceptual,
        Intent::RelativeColorimetric => RenderingIntent::RelativeColorimetric,
        Intent::Saturation => RenderingIntent::Saturation,
        Intent::AbsoluteColorimetric => RenderingIntent::AbsoluteColorimetric,
    }
}

/// The D50 white of the built-in gray and Lab profiles, as xyY.
const D50_XYY: CIExyY = CIExyY {
    x: 0.3457,
    y: 0.3585,
    yy: 1.0,
};

/// A profile: the caller's bytes, or a built-in one held in memory the way
/// lcms2 holds its `cmsCreate*Profile` results (a serialized copy would be
/// rounded to the ICC encodings, and convert differently in the last bit).
pub(crate) fn profile(p: ProfileRef<'_>) -> Result<Profile<'_>, CmsError> {
    match p {
        ProfileRef::Icc(bytes) => Profile::open(bytes)
            .map_err(|e| CmsError::BadProfile(format!("the profile was rejected: {e}"))),
        ProfileRef::Srgb => built(&build_srgb_profile()),
        ProfileRef::Gray(gamma) => built(&gray(gamma)),
        ProfileRef::Lab => Err(CmsError::Unsupported(
            "a Lab end is converted to XYZ before the CMM".into(),
        )),
    }
}

fn built(w: &WritableProfile) -> Result<Profile<'static>, CmsError> {
    Profile::from_writable(w).map_err(|e| CmsError::BadProfile(format!("built-in profile: {e}")))
}

fn gray(gamma: f32) -> WritableProfile {
    build_gray_profile(D50_XYY, &build_gamma(f64::from(gamma)))
}

/// lcms2's built-in Lab profile (v4) as `cmsCreateLab4ProfileTHR` builds it
/// for the white [`D50_XYY`], the Lab end of the renderer's export and gamut
/// conversions: the identity profile, with that white (the xyY D50, a hair
/// from the PCS's XYZ D50) as its media white, which absolute colorimetric
/// reads.
pub(crate) fn lab4() -> Result<Profile<'static>, CmsError> {
    let mut w = build_lab4_profile();
    let wtpt = Signature::from_bytes(*b"wtpt");
    let white = tintbox::pcs::xyy_to_xyz(D50_XYY);
    for slot in w.tags.iter_mut().filter(|s| s.sig == wtpt) {
        slot.content = SlotContent::Body(Tag::Xyz(white));
    }
    built(&w)
}

/// lcms2's built-in XYZ profile at version 2.1: lcms2 forces BPC into a v4
/// profile under the perceptual and saturation intents, and the PCS end
/// must not compensate (the caller decides).
fn xyz_v2() -> Result<Profile<'static>, CmsError> {
    let mut w = build_xyz_profile();
    w.header.version = 0x0210_0000;
    built(&w)
}

fn format(space: Space, float: bool) -> u32 {
    match (space, float) {
        (Space::Gray, false) => TYPE_GRAY_8,
        (Space::Rgb, false) => TYPE_RGB_8,
        (Space::Cmyk, false) => TYPE_CMYK_8,
        (Space::Gray, true) => TYPE_GRAY_FLT,
        (Space::Rgb, true) => TYPE_RGB_FLT,
        (Space::Cmyk, true) => TYPE_CMYK_FLT,
        (Space::Lab, _) => TYPE_XYZ_FLT,
    }
}

/// Float CMYK is 0..=100 (ink percent), as in lcms2; every other float
/// space already matches the module's convention.
fn cmyk_scale(space: Space) -> f32 {
    if space == Space::Cmyk {
        100.0
    } else {
        1.0
    }
}

/// How a transform evaluates integer pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Eval {
    /// lcms2's default: the optimizer chain precalculates a device link (a
    /// CLUT, a matrix-shaper, joined curves) the pixels interpolate.
    Optimized,
    /// The profiles' whole pipeline for every pixel: lcms2 with
    /// `cmsFLAGS_NOOPTIMIZE`.
    Exact,
}

/// A two-profile transform with packed formats, as `cmsCreateTransform`
/// builds it with `flags`: for integer formats lcms2's optimizer chain, or
/// with [`Eval::Exact`] the unoptimised pipeline; for float formats the
/// unoptimised pipeline (lcms2 optimizes no float transform). The
/// unoptimised pipeline runs through tintbox's batched evaluator
/// (`OptimizationStrategy::AccurateFast`), which computes the same values.
pub(crate) fn transform(
    src: &Profile<'_>,
    src_format: u32,
    dst: &Profile<'_>,
    dst_format: u32,
    i: Intent,
    bpc: bool,
    eval: Eval,
) -> Result<Transform, CmsError> {
    let float = [src_format, dst_format].iter().any(|f| f & (1 << 22) != 0);
    let strategy = if float || eval == Eval::Exact {
        OptimizationStrategy::AccurateFast
    } else {
        OptimizationStrategy::Lcms2Compat
    };
    let flags = if bpc {
        Flags::BLACKPOINTCOMPENSATION
    } else {
        Flags::empty()
    };
    Transform::new_with_formats_strategy(
        &[src, dst],
        &[intent(i), intent(i)],
        &[bpc, bpc],
        &[1.0, 1.0],
        flags,
        src_format,
        dst_format,
        strategy,
    )
    .map_err(|e| CmsError::Unsupported(format!("could not build the transform: {e}")))
}

/// One conversion between two [`End`]s over packed colour channels (no
/// alpha). Float samples follow the [`super::Layout`] conventions, with XYZ
/// as real values (Y = 1 is white).
pub(crate) struct Leg {
    u8: Option<Transform>,
    f32: Transform,
    src: Space,
    dst: Space,
}

impl Leg {
    /// 8-bit samples; `false` when the leg has no 8-bit form (an XYZ end),
    /// and the caller takes the float path.
    pub(crate) fn run_u8(&self, src: &[u8], dst: &mut [u8]) -> bool {
        match &self.u8 {
            Some(t) => {
                let n = src.len() / self.src.channels();
                t.do_transform(src, dst, n);
                true
            }
            None => false,
        }
    }

    // Float pixels go through the packed float formats, as lcms2's do: the
    // formatter applies the ink scale and the XYZ encoding.
    pub(crate) fn run_f32(&self, src: &[f32], dst: &mut [f32]) {
        let (ss, ds) = (cmyk_scale(self.src), cmyk_scale(self.dst));
        let mut input = vec![[0u8; 4]; src.len()];
        for (b, v) in input.iter_mut().zip(src) {
            *b = (v * ss).to_le_bytes();
        }
        let mut output = vec![[0u8; 4]; dst.len()];
        let n = src.len() / self.src.channels();
        self.f32
            .do_transform(input.as_flattened(), output.as_flattened_mut(), n);
        for (d, b) in dst.iter_mut().zip(&output) {
            *d = f32::from_le_bytes(*b) / ds;
        }
    }
}

/// A leg's end: its profile, the space its pixels carry, and whether it
/// is a device end (an XYZ end has no 8-bit path).
fn side(e: End<'_>) -> Result<(Profile<'_>, Space, bool), CmsError> {
    match e {
        End::Device(p, space) => Ok((profile(p)?, space, true)),
        End::Xyz => Ok((xyz_v2()?, Space::Lab, false)),
    }
}

pub(crate) fn leg(
    src: End<'_>,
    dst: End<'_>,
    i: Intent,
    bpc: bool,
    eval: Eval,
) -> Result<Leg, CmsError> {
    let (sp, ss, s_dev) = side(src)?;
    let (dp, ds, d_dev) = side(dst)?;
    let build =
        |float: bool| transform(&sp, format(ss, float), &dp, format(ds, float), i, bpc, eval);
    let u8 = if s_dev && d_dev {
        Some(build(false)?)
    } else {
        None
    };
    Ok(Leg {
        u8,
        f32: build(true)?,
        src: ss,
        dst: ds,
    })
}

/// The Lab float format of the renderer's Lab conversions (`TYPE_Lab_FLT`).
pub(crate) const LAB_FLT: u32 = TYPE_LAB_FLT;
