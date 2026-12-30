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

//! The RGB DISPLAY transform at ingest — CMS rung 1.
//!
//! Until now `decode_rgba8` handed RGB pixels through verbatim. The CMS
//! lanes were built and conformance-gated, but nothing called them on the
//! RGB path, so an image tagged AdobeRGB or ProPhoto decoded to its raw
//! encoded numbers and every kernel downstream — whose math is specified
//! over the post-CMS working space — operated on values that were not in
//! that space. The result looked plausible and was wrong, which is the
//! worst kind of wrong: nothing reports it.
//!
//! This module is the missing step, and it is deliberately the SAME shape
//! as [`crate::cmyk`]: transform at decode, keep every kernel untouched.
//!
//! Two honest states, and the caller surfaces which one happened:
//!
//! * **Managed** — the source carried an embedded ICC profile, and it
//!   compiled. Pixels are transformed into the working sRGB space.
//! * **sRGB assumed** — no embedded profile (the overwhelmingly common
//!   case for web PNG/JPEG), or a profile that failed to compile. The
//!   pixels pass through unchanged, which is the correct treatment for
//!   untagged sRGB and the only defensible guess otherwise.
//!
//! "sRGB assumed" is a state to REPORT, not to hide. A broken profile
//! falls back rather than failing the decode, for the same reason the
//! CMYK lane does: an image with a bad profile is still a valid image.
//!
//! Runs on the CPU, like the rest of ingest — CMS compilation and codec
//! decode are inherently-CPU work (spec §6), not GPU kernels.

use image_cms::tintbox_engine::TintboxEngine;
use image_cms::{working_srgb_profile, CmsEngine, Intent, Profile};
use image_core::{ContentHash, IccHash};

/// What the display transform did, so the panel can say it rather than
/// leave the user guessing which numbers they are looking at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayTreatment {
    /// An embedded profile compiled and the pixels were transformed.
    Managed,
    /// No embedded profile — the bytes are taken to be sRGB already.
    AssumedSrgb,
    /// A profile was present but did not compile; treated as sRGB.
    ProfileRejected,
    /// The source was CMYK and was CONVERTED to sRGB through its embedded
    /// profile at ingest. A lossy step in its own right — the session's
    /// working space is RGB from here on, and saving writes RGB — so it is
    /// stated the way a depth reduction is.
    CmykConverted,
    /// CMYK converted WITHOUT a usable profile: the multiplicative device
    /// formula, not colour management.
    CmykUncalibrated,
    /// Scene-linear floating-point light (Radiance HDR, OpenEXR, a float
    /// TIFF) CLIPPED to 0..1 and sRGB-encoded at ingest: no tone mapping,
    /// so highlights above diffuse white are lost. Stated like a CMYK
    /// conversion: the working pixels are a lossy reading of the file.
    HdrClipped,
    /// A float source (OpenEXR, Radiance HDR, a 32-bit PSD) held as 32-bit
    /// float, linear light (image ADR 484): nothing is lost; the frame
    /// shows it at exposure 0, values above white clipped.
    Float32,
    /// An RGB PSD whose own space is not sRGB: its numbers are kept, shown
    /// as if they were sRGB, and every file written from them carries its
    /// profile (image ADR 492).
    ProfileKept,
}

impl DisplayTreatment {
    /// The name the bundle, the actions and the object model call it by.
    pub fn name(self) -> &'static str {
        match self {
            Self::Managed => "managed",
            Self::AssumedSrgb => "assumed-srgb",
            Self::ProfileRejected => "profile-rejected",
            Self::CmykConverted => "cmyk-converted",
            Self::CmykUncalibrated => "cmyk-uncalibrated",
            Self::HdrClipped => "hdr-clipped",
            Self::Float32 => "float-32",
            Self::ProfileKept => "profile-kept",
        }
    }

    /// A short phrase for the panel's colour row.
    pub fn label(self) -> &'static str {
        match self {
            Self::Managed => "ICC managed",
            Self::AssumedSrgb => "sRGB assumed",
            Self::ProfileRejected => "sRGB assumed (embedded profile rejected)",
            Self::CmykConverted => "CMYK converted to sRGB (embedded profile)",
            Self::CmykUncalibrated => "CMYK converted to sRGB (no usable profile — device formula)",
            Self::HdrClipped => "HDR clipped to sRGB (no tone mapping)",
            Self::Float32 => "32-bit float, linear light (shown at exposure 0)",
            Self::ProfileKept => "own RGB profile kept (shown as sRGB)",
        }
    }

    /// Whether real colour management happened. `false` is not an error —
    /// it is the honest majority case.
    pub fn is_managed(self) -> bool {
        matches!(self, Self::Managed | Self::CmykConverted)
    }

    /// The source was CMYK and the pixels are a conversion of its ink.
    pub fn is_cmyk_conversion(self) -> bool {
        matches!(self, Self::CmykConverted | Self::CmykUncalibrated)
    }
}

/// Build an [`image_cms::Profile`] from raw ICC bytes. Mirrors
/// `cmyk::profile_from_bytes` — the ingest path holds one transient
/// profile, not a document-wide interner.
fn profile_from_bytes(bytes: Vec<u8>) -> Profile {
    let bytes: std::sync::Arc<[u8]> = bytes.into();
    Profile {
        hash: IccHash(ContentHash::of(&bytes).0),
        bytes,
    }
}

/// Transform a straight RGBA8 buffer from its embedded profile into the
/// working sRGB space, in place. Returns which treatment was applied.
///
/// `icc` is the profile the codec read (EXIF/ICC parsing already happens
/// at probe time); `None` means the file carried none.
pub fn to_working_srgb(rgba: &mut [u8], icc: Option<&[u8]>) -> DisplayTreatment {
    debug_assert_eq!(rgba.len() % 4, 0, "RGBA input must be 4 bytes per pixel");
    let Some(icc_bytes) = icc else {
        return DisplayTreatment::AssumedSrgb;
    };
    let src = profile_from_bytes(icc_bytes.to_vec());
    let Ok(dst) = working_srgb_profile() else {
        // The destination profile is ours and should always build; if it
        // does not, transforming would be worse than not transforming.
        return DisplayTreatment::ProfileRejected;
    };
    // Perceptual, no black-point compensation requested — the display
    // lane's documented default (the `image.cms.display` registry note).
    // The working sRGB is a v4 profile, whose perceptual rendering
    // compensates all the same, as Little CMS does.
    match TintboxEngine.compile(&src, &dst, Intent::Perceptual, false) {
        Ok(t) => {
            t.apply_rgba8(rgba);
            DisplayTreatment::Managed
        }
        Err(_) => DisplayTreatment::ProfileRejected,
    }
}

/// Whether `icc` is an RGB space whose colours are not sRGB's: a grid of
/// colours put through it moves by more than rounding does. An sRGB
/// profile of any make, and one that does not compile, answer no.
pub fn is_another_rgb(icc: &[u8]) -> bool {
    if icc.get(16..20) != Some(b"RGB ") {
        return false;
    }
    let grid: Vec<u8> = (0..125u32)
        .flat_map(|i| [i % 5, i / 5 % 5, i / 25].map(|v| (v * 255 / 4) as u8))
        .collect::<Vec<u8>>()
        .as_chunks::<3>()
        .0
        .iter()
        .flat_map(|c| [c[0], c[1], c[2], 255])
        .collect();
    let mut out = grid.clone();
    to_working_srgb(&mut out, Some(icc)) == DisplayTreatment::Managed
        && grid.iter().zip(&out).any(|(a, b)| a.abs_diff(*b) > 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// No profile is the common case and must be a pass-through, not a
    /// guess dressed up as management.
    #[test]
    fn untagged_pixels_pass_through_as_assumed_srgb() {
        let mut rgba = vec![10, 20, 30, 255, 200, 100, 50, 255];
        let before = rgba.clone();
        let treatment = to_working_srgb(&mut rgba, None);
        assert_eq!(treatment, DisplayTreatment::AssumedSrgb);
        assert!(!treatment.is_managed());
        assert_eq!(rgba, before, "untagged pixels must not be altered");
    }

    /// A malformed profile must not fail the decode — an image with a
    /// broken profile is still a valid image. Same rule as the CMYK lane.
    #[test]
    fn a_broken_profile_falls_back_rather_than_failing() {
        let mut rgba = vec![10, 20, 30, 255];
        let before = rgba.clone();
        let treatment = to_working_srgb(&mut rgba, Some(b"not an icc profile at all"));
        assert_eq!(treatment, DisplayTreatment::ProfileRejected);
        assert_eq!(rgba, before, "a rejected profile leaves pixels untouched");
        // And it says so — the label must not read like a success.
        assert!(treatment.label().contains("rejected"));
    }

    /// The labels are user-facing; pin that the unmanaged ones say so.
    #[test]
    fn labels_report_the_unmanaged_states_honestly() {
        assert_eq!(DisplayTreatment::AssumedSrgb.label(), "sRGB assumed");
        assert!(DisplayTreatment::Managed.is_managed());
        assert!(!DisplayTreatment::ProfileRejected.is_managed());
    }
}
