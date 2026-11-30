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

//! The tintbox backend (pure Rust, every target): a reimplementation of
//! Little CMS 2.19 that is byte-identical to it. Each leg is built the way
//! [`super::lcms`] builds its own (the same built-in profiles, formats,
//! intents and BPC flag) with lcms2's default optimizer chain
//! (`OptimizationStrategy::Lcms2Compat`), so the two backends agree to the
//! byte where the C library is the reference. The crate is the fork in
//! `vendor/tintbox` (engine ADR 003); `tests/tintbox_parity.rs` holds it to
//! lcms2.

use tintbox::color::CIExyY;
use tintbox::curve::build_gamma;
use tintbox::format::decode::{
    TYPE_CMYK_8, TYPE_CMYK_FLT, TYPE_GRAY_8, TYPE_GRAY_FLT, TYPE_RGB_8, TYPE_RGB_FLT, TYPE_XYZ_FLT,
};
use tintbox::opt::OptimizationStrategy;
use tintbox::profile::header::RenderingIntent;
use tintbox::profile::serialize::WritableProfile;
use tintbox::profile::virtuals::{build_gray_profile, build_srgb_profile, build_xyz_profile};
use tintbox::profile::Profile;
use tintbox::transform::{Flags, Transform};

use super::{CmsError, End, Intent, Leg, ProfileRef, Space};

fn intent(i: Intent) -> RenderingIntent {
    match i {
        Intent::Perceptual => RenderingIntent::Perceptual,
        Intent::RelativeColorimetric => RenderingIntent::RelativeColorimetric,
        Intent::Saturation => RenderingIntent::Saturation,
        Intent::AbsoluteColorimetric => RenderingIntent::AbsoluteColorimetric,
    }
}

/// A profile: the caller's bytes, or a built-in one held in memory the way
/// lcms2 holds its `cmsCreate*Profile` results (a serialized copy would be
/// rounded to the ICC encodings, and convert differently in the last bit).
fn profile(p: ProfileRef<'_>) -> Result<Profile<'_>, CmsError> {
    let built = |w: WritableProfile| {
        Profile::from_writable(&w)
            .map_err(|e| CmsError::BadProfile(format!("tintbox built-in profile: {e}")))
    };
    match p {
        ProfileRef::Icc(bytes) => Profile::open(bytes)
            .map_err(|e| CmsError::BadProfile(format!("tintbox rejected the profile: {e}"))),
        ProfileRef::Srgb => built(build_srgb_profile()),
        ProfileRef::Gray(gamma) => built(build_gray_profile(
            CIExyY {
                x: 0.3457,
                y: 0.3585,
                yy: 1.0,
            },
            &build_gamma(f64::from(gamma)),
        )),
        ProfileRef::Lab => Err(CmsError::Unsupported(
            "a Lab end is converted to XYZ before the backend".into(),
        )),
    }
}

/// lcms2's built-in XYZ profile at version 2.1, as [`super::lcms`] uses it:
/// lcms2 forces BPC into a v4 profile under the perceptual and saturation
/// intents, and the PCS end must not compensate (the caller decides).
fn xyz_v2() -> Result<Profile<'static>, CmsError> {
    let mut w = build_xyz_profile();
    w.header.version = 0x0210_0000;
    Profile::from_writable(&w)
        .map_err(|e| CmsError::BadProfile(format!("tintbox XYZ profile: {e}")))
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

struct TintLeg {
    u8: Option<Transform>,
    f32: Transform,
    src: Space,
    dst: Space,
}

impl Leg for TintLeg {
    fn run_u8(&self, src: &[u8], dst: &mut [u8]) -> bool {
        match &self.u8 {
            Some(t) => {
                let n = src.len() / self.src.channels();
                t.do_transform(src, dst, n);
                true
            }
            None => false,
        }
    }

    // Float pixels go through the packed float formats, as lcms2's do:
    // the formatter applies the ink scale and the XYZ encoding, which the
    // raw-pipeline `do_transform_float` would skip.
    fn run_f32(&self, src: &[f32], dst: &mut [f32]) {
        let (ss, ds) = (cmyk_scale(self.src), cmyk_scale(self.dst));
        let input: Vec<u8> = src.iter().flat_map(|v| (v * ss).to_ne_bytes()).collect();
        let mut output = vec![0u8; dst.len() * 4];
        let n = src.len() / self.src.channels();
        self.f32.do_transform(&input, &mut output, n);
        for (d, b) in dst.iter_mut().zip(output.as_chunks::<4>().0) {
            *d = f32::from_ne_bytes(*b) / ds;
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

pub(super) fn leg(
    src: End<'_>,
    dst: End<'_>,
    i: Intent,
    native_bpc: bool,
) -> Result<Box<dyn Leg>, CmsError> {
    let (sp, ss, s_dev) = side(src)?;
    let (dp, ds, d_dev) = side(dst)?;
    let flags = if native_bpc {
        Flags::BLACKPOINTCOMPENSATION
    } else {
        Flags::empty()
    };
    let build = |float: bool| {
        Transform::new_with_formats_strategy(
            &[&sp, &dp],
            &[intent(i), intent(i)],
            &[native_bpc, native_bpc],
            &[1.0, 1.0],
            flags,
            format(ss, float),
            format(ds, float),
            OptimizationStrategy::Lcms2Compat,
        )
        .map_err(|e| CmsError::Unsupported(format!("tintbox could not build the transform: {e}")))
    };
    let u8 = if s_dev && d_dev {
        Some(build(false)?)
    } else {
        None
    };
    Ok(Box::new(TintLeg {
        u8,
        f32: build(true)?,
        src: ss,
        dst: ds,
    }))
}
