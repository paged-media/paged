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

//! The engine's CMM (tintbox, the fork in `vendor/tintbox`) against Little
//! CMS 2.19, the C library it reimplements: every conversion `cms::Transform`
//! builds, under every intent, with and without black-point compensation,
//! optimised (lcms2's default) and exact (`cmsFLAGS_NOOPTIMIZE`), and the
//! renderer's own transforms (`IccTransform`, the export
//! destination, the gamut probe). 8-bit results must be the same bytes;
//! float results may differ by at most [`FLOAT_BOUND`].
//!
//! The 8-bit input is a dense grid with every third pixel repeated (so the
//! one-pixel cache of both CMMs answers part of each run) and pseudo-random
//! pixels (which land where no grid does); the float input is the grid's
//! samples and pseudo-random floats in 0..=1.
//!
//! Profiles: the built-in sRGB and gray and the two profiles the engine
//! embeds (always), the corpus CMYK profile
//! (`scripts/fetch-profiles.sh`; reported unavailable without it), and any
//! ICC files listed in `PAGED_TINTBOX_PROFILES` (separated by the platform's
//! path separator). These tests are what hold the fork's changes to lcms2.

#![cfg(not(target_arch = "wasm32"))]

use std::path::PathBuf;

use lcms2::{CIExyY, Flags, Intent as LIntent, PixelFormat, Profile, ToneCurve};
use paged_color::cms::{xyz_to_lab, Intent, Layout, ProfileRef, Rendering, Space, Transform};
use paged_color::{Cmm, Cmyk, DisplaySetup, ExportPolicy, IccCmm, IccTransform, WorkingColor};
use paged_test_resources::{unavailable, Resource};

/// The largest float difference allowed, in the samples' own units (0..=1
/// device values, XYZ with white at Y = 1). Measured 2026-11-30: 5.8e-11, on
/// RGB matrix-shaper conversions near black.
const FLOAT_BOUND: f32 = 1e-9;

const INTENTS: [Intent; 4] = [
    Intent::Perceptual,
    Intent::RelativeColorimetric,
    Intent::Saturation,
    Intent::AbsoluteColorimetric,
];

fn l_intent(i: Intent) -> LIntent {
    match i {
        Intent::Perceptual => LIntent::Perceptual,
        Intent::RelativeColorimetric => LIntent::RelativeColorimetric,
        Intent::Saturation => LIntent::Saturation,
        Intent::AbsoluteColorimetric => LIntent::AbsoluteColorimetric,
    }
}

const D50: CIExyY = CIExyY {
    x: 0.3457,
    y: 0.3585,
    Y: 1.0,
};

/// The colour space an ICC profile's header names (bytes 16..20).
fn space_of(bytes: &[u8]) -> Option<Space> {
    match bytes.get(16..20)? {
        b"RGB " => Some(Space::Rgb),
        b"CMYK" => Some(Space::Cmyk),
        b"GRAY" => Some(Space::Gray),
        _ => None,
    }
}

/// xorshift64: the same pseudo-random samples on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn byte(&mut self) -> u8 {
        (self.next() >> 24) as u8
    }

    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }
}

fn grid(space: Space) -> Vec<u8> {
    let mut v = Vec::new();
    match space {
        Space::Gray => v.extend(0..=255u8),
        Space::Rgb => {
            for r in (0..=255u16).step_by(5) {
                for g in (0..=255u16).step_by(5) {
                    for b in (0..=255u16).step_by(5) {
                        v.extend([r as u8, g as u8, b as u8]);
                    }
                }
            }
        }
        Space::Cmyk => {
            for c in (0..=255u16).step_by(17) {
                for m in (0..=255u16).step_by(17) {
                    for y in (0..=255u16).step_by(17) {
                        for k in (0..=255u16).step_by(17) {
                            v.extend([c as u8, m as u8, y as u8, k as u8]);
                        }
                    }
                }
            }
        }
        Space::Lab => unreachable!("no Lab source grid"),
    }
    v
}

/// The 8-bit input: `grid` with every third pixel twice in a row, then
/// pseudo-random pixels.
fn input_u8(space: Space) -> Vec<u8> {
    let channels = space.channels();
    let grid = grid(space);
    let mut v = Vec::with_capacity(grid.len() * 2);
    for (i, px) in grid.chunks_exact(channels).enumerate() {
        v.extend_from_slice(px);
        if i % 3 == 0 {
            v.extend_from_slice(px);
        }
    }
    let mut random = Random(0x9E37_79B9_7F4A_7C15 ^ channels as u64);
    v.extend((0..40_000 * channels).map(|_| random.byte()));
    v
}

/// The float input: the grid's samples as 8-bit values widen, then
/// pseudo-random floats in 0..=1.
fn input_f32(space: Space) -> Vec<f32> {
    let channels = space.channels();
    let mut v: Vec<f32> = grid(space).iter().map(|&b| f32::from(b) / 255.0).collect();
    let mut random = Random(0x2545_F491_4F6C_DD1D ^ channels as u64);
    v.extend((0..20_000 * channels).map(|_| random.unit()));
    v
}

struct Named {
    name: String,
    bytes: Option<Vec<u8>>,
    space: Space,
}

impl Named {
    fn profile(&self) -> ProfileRef<'_> {
        match &self.bytes {
            Some(b) => ProfileRef::Icc(b),
            None if self.space == Space::Gray => ProfileRef::Gray(2.2),
            None => ProfileRef::Srgb,
        }
    }

    /// The same profile as lcms2 opens or builds it.
    fn lcms(&self) -> Profile {
        match &self.bytes {
            Some(b) => Profile::new_icc(b).expect("lcms2 opens the profile"),
            None if self.space == Space::Gray => {
                Profile::new_gray(&D50, &ToneCurve::new(f64::from(2.2f32))).expect("gray")
            }
            None => Profile::new_srgb(),
        }
    }
}

fn built_ins() -> Vec<Named> {
    vec![
        Named {
            name: "built-in sRGB".into(),
            bytes: None,
            space: Space::Rgb,
        },
        Named {
            name: "built-in gray 2.2".into(),
            bytes: None,
            space: Space::Gray,
        },
    ]
}

/// The profiles the engine embeds, which the image module also converts
/// through (its working sRGB).
fn embedded() -> Vec<Named> {
    vec![
        Named {
            name: "embedded sRGB".into(),
            bytes: Some(paged_color::cms::srgb_icc()),
            space: Space::Rgb,
        },
        Named {
            name: "embedded gray 2.2".into(),
            bytes: Some(paged_color::cms::gray_gamma_2_2_icc()),
            space: Space::Gray,
        },
    ]
}

/// The ICC files: the embedded profiles, the corpus CMYK profile (or its
/// report as unavailable) and `PAGED_TINTBOX_PROFILES`.
fn files() -> Vec<Named> {
    let mut paths: Vec<PathBuf> = Vec::new();
    match paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR")) {
        Some(found) => paths.push(found.path().to_path_buf()),
        None => unavailable(Resource::Icc, paged_color::test_profiles::NO_PROFILE_HINT),
    }
    if let Some(list) = std::env::var_os("PAGED_TINTBOX_PROFILES") {
        paths.extend(std::env::split_paths(&list));
    }
    let mut out = embedded();
    for path in paths {
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let space = space_of(&bytes)
            .unwrap_or_else(|| panic!("{}: not a gray, RGB or CMYK profile", path.display()));
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        out.push(Named {
            name,
            bytes: Some(bytes),
            space,
        });
    }
    out
}

fn format(space: Space, float: bool) -> PixelFormat {
    match (space, float) {
        (Space::Gray, false) => PixelFormat::GRAY_8,
        (Space::Rgb, false) => PixelFormat::RGB_8,
        (Space::Cmyk, false) => PixelFormat::CMYK_8,
        (Space::Gray, true) => PixelFormat::GRAY_FLT,
        (Space::Rgb, true) => PixelFormat::RGB_FLT,
        (Space::Cmyk, true) => PixelFormat::CMYK_FLT,
        (Space::Lab, _) => PixelFormat::XYZ_FLT,
    }
}

/// lcms2's built-in XYZ profile at version 2.1, the PCS end `cms` uses for
/// a Lab layout (v2: lcms2 forces BPC into a v4 profile under the
/// perceptual and saturation intents, and the PCS end must not compensate).
fn xyz_v2() -> Profile {
    let mut xyz = Profile::new_xyz();
    xyz.set_version(2.1);
    xyz
}

fn lcms_transform(
    sp: &Profile,
    sf: PixelFormat,
    dp: &Profile,
    df: PixelFormat,
    intent: Intent,
    bpc: bool,
) -> lcms2::Transform<u8, u8> {
    let flags = if bpc {
        Flags::BLACKPOINT_COMPENSATION
    } else {
        Flags::default()
    };
    lcms2::Transform::new_flags(sp, sf, dp, df, l_intent(intent), flags).expect("lcms2 transform")
}

/// Float samples through an lcms2 float transform, with the module's
/// conventions (CMYK 0..=1 here, 0..=100 for lcms2).
fn lcms_f32(t: &lcms2::Transform<u8, u8>, src: Space, dst: Space, input: &[f32]) -> Vec<f32> {
    let scale = |s: Space| if s == Space::Cmyk { 100.0f32 } else { 1.0 };
    let bytes: Vec<u8> = input
        .iter()
        .flat_map(|v| (v * scale(src)).to_ne_bytes())
        .collect();
    let n = input.len() / src.channels();
    let mut out = vec![0u8; n * dst.channels() * 4];
    t.transform_pixels(&bytes, &mut out);
    out.as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_ne_bytes(*b) / scale(dst))
        .collect()
}

/// What a set of conversions compared, and where tintbox and lcms2 parted.
#[derive(Default)]
struct Tally {
    conversions: usize,
    samples: usize,
    float_samples: usize,
    max_float: f32,
    failures: Vec<String>,
}

impl Tally {
    fn bytes(&mut self, what: &str, lcms: &[u8], ours: &[u8]) {
        let differing = lcms.iter().zip(ours).filter(|(a, b)| a != b).count();
        let max = lcms
            .iter()
            .zip(ours)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        self.samples += lcms.len();
        if differing != 0 {
            self.failures.push(format!(
                "{what}: {differing} 8-bit samples differ, max {max}"
            ));
        }
    }

    fn floats(&mut self, what: &str, lcms: &[f32], ours: &[f32]) -> f32 {
        let max = lcms
            .iter()
            .zip(ours)
            .map(|(a, b)| (a - b).abs())
            .fold(0f32, f32::max);
        self.float_samples += lcms.len();
        self.max_float = self.max_float.max(max);
        if max > FLOAT_BOUND {
            self.failures
                .push(format!("{what}: float samples {max:.2e} apart"));
        }
        max
    }

    /// `s` to `d` through both CMMs under every intent, BPC off and on.
    fn compare(&mut self, s: &Named, d: &Named) {
        let input = input_u8(s.space);
        let input_f = input_f32(s.space);
        let n = input.len() / s.space.channels();
        let (sp, dp) = (s.lcms(), d.lcms());
        for intent in INTENTS {
            for bpc in [false, true] {
                let what = format!("{} -> {} {intent:?} bpc={bpc}", s.name, d.name);
                let ours = match Transform::new(
                    s.profile(),
                    Layout::new(s.space, false),
                    d.profile(),
                    Layout::new(d.space, false),
                    Rendering::new(intent, bpc),
                ) {
                    Ok(t) => t,
                    Err(e) => {
                        self.failures.push(format!("{what}: not built: {e}"));
                        continue;
                    }
                };
                // `cms` hands BPC to the CMM except under absolute
                // colorimetric, which never compensates.
                let flag = bpc && intent != Intent::AbsoluteColorimetric;
                let l8 = lcms_transform(
                    &sp,
                    format(s.space, false),
                    &dp,
                    format(d.space, false),
                    intent,
                    flag,
                );
                let mut a = vec![0u8; n * d.space.channels()];
                l8.transform_pixels(&input, &mut a);
                let mut b = vec![0u8; a.len()];
                ours.apply_u8(&input, &mut b);
                self.bytes(&what, &a, &b);

                // The exact evaluation against lcms2 with NOOPTIMIZE.
                let exact = Transform::new_exact(
                    s.profile(),
                    Layout::new(s.space, false),
                    d.profile(),
                    Layout::new(d.space, false),
                    Rendering::new(intent, bpc),
                )
                .expect("the exact transform builds as the default one does");
                let flags = if flag {
                    Flags::BLACKPOINT_COMPENSATION | Flags::NO_OPTIMIZE
                } else {
                    Flags::NO_OPTIMIZE
                };
                let le: lcms2::Transform<u8, u8> = lcms2::Transform::new_flags(
                    &sp,
                    format(s.space, false),
                    &dp,
                    format(d.space, false),
                    l_intent(intent),
                    flags,
                )
                .expect("lcms2 transform");
                le.transform_pixels(&input, &mut a);
                exact.apply_u8(&input, &mut b);
                self.bytes(&format!("{what} exact"), &a, &b);

                let lf = lcms_transform(
                    &sp,
                    format(s.space, true),
                    &dp,
                    format(d.space, true),
                    intent,
                    flag,
                );
                let mut af = lcms_f32(&lf, s.space, d.space, &input_f);
                // `cms` clamps a device result to 0..=1.
                for v in &mut af {
                    *v = v.clamp(0.0, 1.0);
                }
                let mut bf = vec![0f32; af.len()];
                ours.apply_f32(&input_f, &mut bf);
                let max_f = self.floats(&what, &af, &bf);
                self.conversions += 1;
                eprintln!(
                    "{what}: {} 8-bit and {} float samples, float max {max_f:.2e}",
                    a.len(),
                    af.len()
                );
            }
        }
    }

    /// Lab to `d` and back, through the XYZ PCS end both build.
    fn compare_lab(&mut self, d: &Named) {
        let mut random = Random(0x5DEE_CE66_D1CE_4E5B);
        let lab: Vec<f32> = (0..20_000)
            .flat_map(|_| {
                [
                    random.unit() * 100.0,
                    random.unit() * 200.0 - 100.0,
                    random.unit() * 200.0 - 100.0,
                ]
            })
            .collect();
        let xyz: Vec<f32> = lab
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|l| paged_color::cms::lab_to_xyz(*l))
            .collect();
        let dp = d.lcms();
        let rel = Rendering::new(Intent::RelativeColorimetric, false);
        let what = format!("Lab <-> {}", d.name);
        let to = Transform::new(
            ProfileRef::Lab,
            Layout::LAB,
            d.profile(),
            Layout::new(d.space, false),
            rel,
        )
        .expect("Lab to device");
        let mut ours = vec![0f32; lab.len() / 3 * d.space.channels()];
        to.apply_f32(&lab, &mut ours);
        let t = lcms_transform(
            &xyz_v2(),
            format(Space::Lab, true),
            &dp,
            format(d.space, true),
            Intent::RelativeColorimetric,
            false,
        );
        let mut want = lcms_f32(&t, Space::Lab, d.space, &xyz);
        for v in &mut want {
            *v = v.clamp(0.0, 1.0);
        }
        self.floats(&format!("{what} (to)"), &want, &ours);

        let back = Transform::new(
            d.profile(),
            Layout::new(d.space, false),
            ProfileRef::Lab,
            Layout::LAB,
            rel,
        )
        .expect("device to Lab");
        let mut ours_lab = vec![0f32; lab.len()];
        back.apply_f32(&want, &mut ours_lab);
        let t = lcms_transform(
            &dp,
            format(d.space, true),
            &xyz_v2(),
            format(Space::Lab, true),
            Intent::RelativeColorimetric,
            false,
        );
        let want_lab: Vec<f32> = lcms_f32(&t, d.space, Space::Lab, &want)
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|x| xyz_to_lab(*x))
            .collect();
        // Lab is in its own units (L* 0..=100): compare relative to them.
        let scaled = |v: &[f32]| v.iter().map(|x| x / 100.0).collect::<Vec<_>>();
        self.floats(
            &format!("{what} (back)"),
            &scaled(&want_lab),
            &scaled(&ours_lab),
        );
        self.conversions += 2;
    }

    fn check(self, what: &str) {
        eprintln!(
            "{what}: {} conversions, {} 8-bit and {} float samples compared, {} differ; float max {:.2e}",
            self.conversions,
            self.samples,
            self.float_samples,
            self.failures.len(),
            self.max_float
        );
        assert!(self.conversions > 0, "{what}: nothing was compared");
        assert!(self.failures.is_empty(), "{}", self.failures.join("\n"));
    }
}

#[test]
fn the_built_in_profiles_convert_as_lcms2() {
    let all = built_ins();
    let mut tally = Tally::default();
    for s in &all {
        for d in &all {
            if !std::ptr::eq(s, d) {
                tally.compare(s, d);
            }
        }
        tally.compare_lab(s);
    }
    tally.check("built-in profiles");
}

#[test]
fn icc_profiles_convert_as_lcms2() {
    let all: Vec<Named> = built_ins().into_iter().chain(files()).collect();
    let mut tally = Tally::default();
    for s in &all {
        for d in &all {
            if !std::ptr::eq(s, d) && (s.bytes.is_some() || d.bytes.is_some()) {
                tally.compare(s, d);
            }
        }
        if s.bytes.is_some() {
            tally.compare_lab(s);
        }
    }
    tally.check("ICC profiles");
}

/// The renderer's transforms, built as `cmm.rs` built them on lcms2: the
/// CMYK paint path (`IccTransform`), the export destination's sRGB and Lab
/// conversions and the gamut probe, on every CMYK profile there is.
#[test]
fn the_renderers_transforms_convert_as_lcms2() {
    let cmyks: Vec<Named> = files()
        .into_iter()
        .filter(|n| n.space == Space::Cmyk)
        .collect();
    if cmyks.is_empty() {
        return;
    }
    let srgb = Profile::new_srgb();
    let lab = Profile::new_lab4_context(lcms2::GlobalContext::new(), &D50).expect("lab");
    let mut tally = Tally::default();
    for cmyk in &cmyks {
        let bytes = cmyk.bytes.as_deref().expect("a file");
        let lp = cmyk.lcms();
        for intent in INTENTS {
            for bpc in [false, true] {
                let what = format!("{} {intent:?} bpc={bpc}", cmyk.name);
                // The paint path: CMYK_8 to the built-in sRGB's RGB_8.
                let inks = input_u8(Space::Cmyk);
                let t = lcms_transform(
                    &lp,
                    PixelFormat::CMYK_8,
                    &srgb,
                    PixelFormat::RGB_8,
                    intent,
                    bpc,
                );
                let mut want = vec![0u8; inks.len() / 4 * 3];
                t.transform_pixels(&inks, &mut want);
                let ours = IccTransform::cmyk_to_linear_rgb_with(bytes, intent, bpc)
                    .expect("paint transform");
                let px: Vec<[u8; 4]> = inks.as_chunks::<4>().0.to_vec();
                let mut got = vec![[0u8; 3]; px.len()];
                ours.cmyk_bytes_to_rgb_bytes(&px, &mut got);
                tally.bytes(&format!("{what} paint"), &want, got.as_flattened());

                // The export destination: sRGB 8-bit and Lab float to CMYK.
                let mut cmm = IccCmm::new(None, DisplaySetup { intent, bpc });
                cmm.configure_export(Some(bytes), ExportPolicy::ConvertToDestination);
                let rgbs = input_u8(Space::Rgb);
                let t = lcms_transform(
                    &srgb,
                    PixelFormat::RGB_8,
                    &lp,
                    PixelFormat::CMYK_8,
                    intent,
                    bpc,
                );
                let mut want = vec![0u8; rgbs.len() / 3 * 4];
                t.transform_pixels(&rgbs, &mut want);
                let px: Vec<[u8; 3]> = rgbs.as_chunks::<3>().0.to_vec();
                let mut got = vec![[0u8; 4]; px.len()];
                assert!(cmm.export_rgb8_to_cmyk8(&px, &mut got), "{what}: export");
                tally.bytes(&format!("{what} export sRGB"), &want, got.as_flattened());

                let t: lcms2::Transform<[f32; 3], [f32; 4]> = lcms2::Transform::new_flags(
                    &lab,
                    PixelFormat::Lab_FLT,
                    &lp,
                    PixelFormat::CMYK_FLT,
                    l_intent(intent),
                    if bpc {
                        Flags::BLACKPOINT_COMPENSATION
                    } else {
                        Flags::default()
                    },
                )
                .expect("Lab to CMYK");
                let mut random = Random(0xA076_1D64_78BD_642F);
                let labs: Vec<[f32; 3]> = (0..2_000)
                    .map(|_| {
                        [
                            random.unit() * 100.0,
                            random.unit() * 200.0 - 100.0,
                            random.unit() * 200.0 - 100.0,
                        ]
                    })
                    .collect();
                let mut want = vec![[0f32; 4]; labs.len()];
                t.transform_pixels(&labs, &mut want);
                let got: Vec<[f32; 4]> = labs
                    .iter()
                    .map(
                        |&[l, a, b]| match cmm.convert_for_export(WorkingColor::Lab { l, a, b }) {
                            WorkingColor::Cmyk(Cmyk { c, m, y, k }) => [c, m, y, k],
                            other => panic!("{what}: Lab exported as {other:?}"),
                        },
                    )
                    .collect();
                // Ink percentages: compare in 0..=1.
                let unit = |v: &[[f32; 4]]| {
                    v.as_flattened()
                        .iter()
                        .map(|x| x / 100.0)
                        .collect::<Vec<_>>()
                };
                tally.floats(&format!("{what} export Lab"), &unit(&want), &unit(&got));
                tally.conversions += 3;
            }
        }

        // The gamut probe: Lab to CMYK and back, relative colorimetric,
        // float. Its verdict carries the round trip's ΔE.
        let rel = LIntent::RelativeColorimetric;
        let to: lcms2::Transform<[f32; 3], [f32; 4]> =
            lcms2::Transform::new(&lab, PixelFormat::Lab_FLT, &lp, PixelFormat::CMYK_FLT, rel)
                .expect("to CMYK");
        let back: lcms2::Transform<[f32; 4], [f32; 3]> =
            lcms2::Transform::new(&lp, PixelFormat::CMYK_FLT, &lab, PixelFormat::Lab_FLT, rel)
                .expect("to Lab");
        let cmm = IccCmm::new(Some(bytes), DisplaySetup::default());
        let mut random = Random(0xE703_7ED1_A0B4_28DB);
        let mut worst = 0f32;
        for _ in 0..2_000 {
            let l = [
                random.unit() * 100.0,
                random.unit() * 200.0 - 100.0,
                random.unit() * 200.0 - 100.0,
            ];
            let mut c = [[0f32; 4]];
            to.transform_pixels(&[l], &mut c);
            let mut r = [[0f32; 3]];
            back.transform_pixels(&c, &mut r);
            let want = paged_color::cms::delta_e76(l, r[0]);
            let got = match cmm.check_gamut(WorkingColor::Lab {
                l: l[0],
                a: l[1],
                b: l[2],
            }) {
                paged_color::GamutStatus::OutOfGamut { delta_e } => delta_e,
                paged_color::GamutStatus::InGamut => {
                    assert!(want <= 3.0, "{}: in gamut at ΔE {want}", cmyk.name);
                    continue;
                }
            };
            worst = worst.max((want - got).abs());
        }
        tally.floats(
            &format!("{} gamut ΔE / 100", cmyk.name),
            &[0.0],
            &[worst / 100.0],
        );
        tally.conversions += 1;
    }
    tally.check("renderer transforms");
}
