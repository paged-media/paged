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

//! `paged_color::cms` against lcms2, the oracle: every intent with and
//! without black-point compensation, gray and Lab ends, soft proofing and
//! the gamut check. (`tests/tintbox_parity.rs` holds every conversion to
//! the C library sample by sample; these hold what the API composes.)
//!
//! The profiles are synthesised with lcms2 so the suite is hermetic:
//! sRGB, an RGB and a gray profile whose black is LIFTED (their TRC never
//! reaches zero, so BPC has something to do), and a narrow-gamut RGB
//! "press" for the proof and gamut tests. A real CMYK LUT profile joins
//! when one is available (`PAGED_CMYK_PROFILE`, `corpus/profiles/`, an
//! installed Coated FOGRA39); without one those cases report
//! `unavailable` rather than pass.

#![cfg(not(target_arch = "wasm32"))]
// Test names carry the cockpit feature tag (`__feat__<id>`).
#![allow(non_snake_case)]

use lcms2::{
    CIExyY, CIExyYTRIPLE, Flags, Intent as LIntent, PixelFormat, Profile, ToneCurve, Transform,
};
use paged_color::cms::{
    delta_e76, BpcApplied, GamutCheck, Intent, Layout, ProfileRef, ProofOptions, Rendering,
    SoftProof,
};
use paged_test_resources::{skip, Resource};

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

const D50_XYY: CIExyY = CIExyY {
    x: 0.3457,
    y: 0.3585,
    Y: 1.0,
};

/// `Y = (1 − e)·X^2.2 + e`: the black sits at `e`, never at zero.
fn lifted_curve(e: f64) -> ToneCurve {
    let g = 2.2;
    // Type 5: Y = (aX + b)^g + e for X ≥ d, Y = cX + f below (d = 0).
    ToneCurve::new_parametric(5, &[g, (1.0 - e).powf(1.0 / g), 0.0, 0.0, 0.0, e, 0.0])
        .expect("parametric curve")
}

fn rgb_profile(primaries: CIExyYTRIPLE, curve: &ToneCurve) -> Vec<u8> {
    let d65 = CIExyY {
        x: 0.3127,
        y: 0.3290,
        Y: 1.0,
    };
    Profile::new_rgb(&d65, &primaries, &[curve, curve, curve])
        .expect("rgb profile")
        .icc()
        .expect("encode")
}

fn srgb_primaries() -> CIExyYTRIPLE {
    let p = |x, y| CIExyY { x, y, Y: 1.0 };
    CIExyYTRIPLE {
        Red: p(0.64, 0.33),
        Green: p(0.30, 0.60),
        Blue: p(0.15, 0.06),
    }
}

/// An sRGB-primaried display whose black is lifted to Y = 0.04 (L* ≈ 24).
fn lifted_rgb() -> Vec<u8> {
    rgb_profile(srgb_primaries(), &lifted_curve(0.04))
}

fn lifted_gray() -> Vec<u8> {
    Profile::new_gray(&D50_XYY, &lifted_curve(0.03))
        .expect("gray")
        .icc()
        .expect("encode")
}

/// A narrow-gamut "press": sRGB's primaries pulled halfway to the white
/// point, with a lifted black.
fn narrow_rgb() -> Vec<u8> {
    let (wx, wy) = (0.3127, 0.3290);
    let p = |x: f64, y: f64| CIExyY {
        x: (x + wx) / 2.0,
        y: (y + wy) / 2.0,
        Y: 1.0,
    };
    rgb_profile(
        CIExyYTRIPLE {
            Red: p(0.64, 0.33),
            Green: p(0.30, 0.60),
            Blue: p(0.15, 0.06),
        },
        &lifted_curve(0.02),
    )
}

fn cmyk_profile() -> Option<Vec<u8>> {
    paged_color::test_profiles::read_cmyk_profile(env!("CARGO_MANIFEST_DIR"))
}

fn lcms_profile(bytes: &[u8]) -> Profile {
    Profile::new_icc(bytes).expect("lcms2 opens it")
}

/// A spread of RGB patches: the cube's corners and edges, grays and a
/// few mid-tones.
fn rgb_patches() -> Vec<u8> {
    let mut v = Vec::new();
    let steps = [0u8, 32, 64, 128, 192, 255];
    for &r in &steps {
        for &g in &steps {
            for &b in &steps {
                v.extend_from_slice(&[r, g, b]);
            }
        }
    }
    v
}

fn cmyk_patches() -> Vec<u8> {
    let mut v = Vec::new();
    let steps = [0u8, 64, 128, 191, 255];
    for &c in &steps {
        for &m in &steps {
            for &y in &steps {
                for &k in &[0u8, 128, 255] {
                    v.extend_from_slice(&[c, m, y, k]);
                }
            }
        }
    }
    v
}

/// The lcms2 oracle: an 8-bit transform with lcms2's own BPC.
fn oracle(
    src: &[u8],
    sf: PixelFormat,
    dst: &[u8],
    df: PixelFormat,
    intent: Intent,
    bpc: bool,
    input: &[u8],
    out_channels: usize,
) -> Vec<u8> {
    let flags = if bpc {
        Flags::BLACKPOINT_COMPENSATION
    } else {
        Flags::default()
    };
    let t: Transform<u8, u8> = Transform::new_flags(
        &lcms_profile(src),
        sf,
        &lcms_profile(dst),
        df,
        l_intent(intent),
        flags,
    )
    .expect("oracle transform");
    let n = input.len() / sf.bytes_per_pixel();
    let mut out = vec![0u8; n * out_channels];
    t.transform_pixels(input, &mut out);
    out
}

fn ours(
    src: &[u8],
    sl: Layout,
    dst: &[u8],
    dl: Layout,
    intent: Intent,
    bpc: bool,
    input: &[u8],
) -> (Vec<u8>, BpcApplied) {
    let t = paged_color::cms::Transform::new(
        ProfileRef::Icc(src),
        sl,
        ProfileRef::Icc(dst),
        dl,
        Rendering::new(intent, bpc),
    )
    .unwrap_or_else(|e| panic!("{intent:?} bpc={bpc}: {e}"));
    let n = input.len() / sl.channels();
    let mut out = vec![0u8; n * dl.channels()];
    t.apply_u8(input, &mut out);
    (out, t.bpc())
}

fn max_diff(a: &[u8], b: &[u8]) -> u8 {
    a.iter()
        .zip(b)
        .map(|(x, y)| x.abs_diff(*y))
        .max()
        .unwrap_or(0)
}

/// RGB bytes of a profile to Lab, through lcms2 (for ΔE comparisons).
fn to_lab(profile: &[u8], format: PixelFormat, px: &[u8]) -> Vec<[f32; 3]> {
    let lab = Profile::new_lab4_context(lcms2::GlobalContext::new(), &D50_XYY).expect("lab");
    let t: Transform<u8, [f64; 3]> = Transform::new(
        &lcms_profile(profile),
        format,
        &lab,
        PixelFormat::Lab_DBL,
        LIntent::RelativeColorimetric,
    )
    .expect("to lab");
    let n = px.len() / format.bytes_per_pixel();
    let mut out = vec![[0f64; 3]; n];
    t.transform_pixels(px, &mut out);
    out.iter()
        .map(|l| [l[0] as f32, l[1] as f32, l[2] as f32])
        .collect()
}

fn max_delta_e(a: &[[f32; 3]], b: &[[f32; 3]]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(x, y)| delta_e76(*x, *y))
        .fold(0.0, f32::max)
}

// ───────────────────────── intent × BPC vs lcms2 ──────────────────────

/// BPC does what it is for: the lifted black of the source lands on
/// sRGB's black instead of staying gray.
#[test]
fn bpc_maps_a_lifted_black_to_the_destination_black__feat__color_swatches_cms_unified() {
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let lifted = lifted_rgb();
    let black = [0u8, 0, 0];
    let run = |bpc| {
        ours(
            &lifted,
            Layout::RGB,
            &srgb,
            Layout::RGB,
            Intent::RelativeColorimetric,
            bpc,
            &black,
        )
    };
    let (off, _) = run(false);
    let (on, applied) = run(true);
    assert!(off.iter().all(|&v| v > 40), "without BPC: {off:?}");
    assert!(on.iter().all(|&v| v <= 1), "with BPC: {on:?} ({applied:?})");
    assert_eq!(applied, BpcApplied::Applied);
}

/// Matrix-shaper RGB, lifted blacks, a narrow gamut: the same bytes as
/// lcms2 under every intent, with and without BPC.
#[test]
fn rgb_transforms_match_lcms2_per_intent_with_and_without_bpc__feat__color_swatches_cms_unified() {
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let lifted = lifted_rgb();
    let narrow = narrow_rgb();
    let patches = rgb_patches();
    for (name, src, dst) in [
        ("lifted→sRGB", &lifted, &srgb),
        ("sRGB→lifted", &srgb, &lifted),
        ("sRGB→narrow", &srgb, &narrow),
    ] {
        for intent in INTENTS {
            for bpc in [false, true] {
                let want = oracle(
                    src,
                    PixelFormat::RGB_8,
                    dst,
                    PixelFormat::RGB_8,
                    intent,
                    bpc,
                    &patches,
                    3,
                );
                let (got, _) = ours(src, Layout::RGB, dst, Layout::RGB, intent, bpc, &patches);
                assert_eq!(want, got, "{name} {intent:?} bpc={bpc}");
            }
        }
    }
}

#[test]
fn gray_and_lab_transforms_match_lcms2__feat__color_swatches_cms_unified() {
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let gray = lifted_gray();
    let ramp: Vec<u8> = (0..=255).collect();
    for bpc in [false, true] {
        let want = oracle(
            &gray,
            PixelFormat::GRAY_8,
            &srgb,
            PixelFormat::RGB_8,
            Intent::RelativeColorimetric,
            bpc,
            &ramp,
            3,
        );
        let (got, _) = ours(
            &gray,
            Layout::GRAY,
            &srgb,
            Layout::RGB,
            Intent::RelativeColorimetric,
            bpc,
            &ramp,
        );
        assert_eq!(want, got, "gray→sRGB bpc={bpc}");
    }
    // Lab ↔ sRGB: our Lab end against lcms2's Lab profile.
    let labs: Vec<f32> = [
        [50.0f32, 0.0, 0.0],
        [75.0, 20.0, -30.0],
        [35.0, 15.0, 25.0],
        [90.0, 5.0, 5.0],
    ]
    .concat();
    let lab_profile =
        Profile::new_lab4_context(lcms2::GlobalContext::new(), &D50_XYY).expect("lab");
    let t: Transform<[f64; 3], [u8; 3]> = Transform::new(
        &lab_profile,
        PixelFormat::Lab_DBL,
        &Profile::new_srgb(),
        PixelFormat::RGB_8,
        LIntent::RelativeColorimetric,
    )
    .expect("lab→srgb");
    let input: Vec<[f64; 3]> = labs
        .as_chunks::<3>()
        .0
        .iter()
        .map(|l| [f64::from(l[0]), f64::from(l[1]), f64::from(l[2])])
        .collect();
    let mut want = vec![[0u8; 3]; input.len()];
    t.transform_pixels(&input, &mut want);
    let want: Vec<u8> = want.concat();
    let ours = paged_color::cms::Transform::new(
        ProfileRef::Lab,
        Layout::LAB,
        ProfileRef::Srgb,
        Layout::RGB,
        Rendering::new(Intent::RelativeColorimetric, false),
    )
    .expect("lab→srgb");
    let mut out = vec![0f32; labs.len()];
    ours.apply_f32(&labs, &mut out);
    let got: Vec<u8> = out.iter().map(|v| (v * 255.0).round() as u8).collect();
    assert!(max_diff(&want, &got) <= 2, "Lab→sRGB: {got:?} vs {want:?}");
    // And back.
    let back = paged_color::cms::Transform::new(
        ProfileRef::Srgb,
        Layout::RGB,
        ProfileRef::Lab,
        Layout::LAB,
        Rendering::new(Intent::RelativeColorimetric, false),
    )
    .expect("srgb→lab");
    let mut lab_back = vec![0f32; out.len()];
    back.apply_f32(&out, &mut lab_back);
    for (a, b) in labs
        .as_chunks::<3>()
        .0
        .iter()
        .zip(lab_back.as_chunks::<3>().0)
    {
        let de = delta_e76([a[0], a[1], a[2]], [b[0], b[1], b[2]]);
        assert!(de < 1.0, "Lab round trip {a:?} → {b:?}");
    }
}

#[test]
fn cmyk_transforms_match_lcms2_per_intent_and_bpc__feat__color_swatches_cms_unified() {
    let Some(cmyk) = cmyk_profile() else {
        skip!(
            Resource::Icc,
            "{}",
            paged_color::test_profiles::NO_PROFILE_HINT
        );
    };
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let inks = cmyk_patches();
    let rgbs = rgb_patches();
    for intent in INTENTS {
        for bpc in [false, true] {
            let want = oracle(
                &cmyk,
                PixelFormat::CMYK_8,
                &srgb,
                PixelFormat::RGB_8,
                intent,
                bpc,
                &inks,
                3,
            );
            let (got, _) = ours(&cmyk, Layout::CMYK, &srgb, Layout::RGB, intent, bpc, &inks);
            assert_eq!(want, got, "CMYK→sRGB {intent:?} bpc={bpc}: bit-identical");
            let want = oracle(
                &srgb,
                PixelFormat::RGB_8,
                &cmyk,
                PixelFormat::CMYK_8,
                intent,
                bpc,
                &rgbs,
                4,
            );
            let (got, _) = ours(&srgb, Layout::RGB, &cmyk, Layout::CMYK, intent, bpc, &rgbs);
            assert_eq!(want, got, "sRGB→CMYK {intent:?} bpc={bpc}: bit-identical");
        }
    }
}

/// The default CMYK transform is the one `IccTransform` builds for the
/// renderer: bit-identical.
#[test]
fn the_default_cmyk_transform_is_the_renderers__feat__color_swatches_cms_unified() {
    let Some(cmyk) = cmyk_profile() else {
        skip!(
            Resource::Icc,
            "{}",
            paged_color::test_profiles::NO_PROFILE_HINT
        );
    };
    let legacy = paged_color::IccTransform::cmyk_to_linear_rgb(&cmyk).expect("legacy");
    let inks = cmyk_patches();
    let px: Vec<[u8; 4]> = inks
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| [c[0], c[1], c[2], c[3]])
        .collect();
    let mut want = vec![[0u8; 3]; px.len()];
    legacy.cmyk_bytes_to_rgb_bytes(&px, &mut want);
    let t = paged_color::cms::Transform::new(
        ProfileRef::Icc(&cmyk),
        Layout::CMYK,
        ProfileRef::Srgb,
        Layout::RGB,
        Rendering::default(),
    )
    .expect("transform");
    assert_eq!(t.bpc(), BpcApplied::Applied);
    let mut got = vec![0u8; px.len() * 3];
    t.apply_u8(&inks, &mut got);
    assert_eq!(want.concat(), got);
}

// ─────────────────────────── soft proof, gamut ────────────────────────

/// Our soft proof against lcms2's proofing transform (`SOFT_PROOFING`):
/// source → press under the proof intent, press → display relative
/// colorimetric (simulate black ink) or absolute (simulate paper).
///
/// lcms2 joins the two conversions into one float pipeline, so on a
/// matrix-shaper press a colour outside the press's gamut is carried
/// through unclipped; a press cannot print it, and ours clips the press
/// values. The comparison therefore covers the colours the press can
/// print (by the gamut check), and the rest must come out clipped.
#[test]
fn soft_proof_matches_lcms2s_proofing_transform__feat__color_swatches_cms_unified() {
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let press = narrow_rgb();
    // The cube plus a dense set of the muted mid-tones a narrow press can
    // print.
    let mut patches = rgb_patches();
    for r in (88..=232).step_by(24) {
        for g in (88..=232).step_by(24) {
            for b in (88..=232).step_by(24) {
                patches.extend_from_slice(&[r as u8, g as u8, b as u8]);
            }
        }
    }
    let inside: Vec<bool> = GamutCheck::new(
        ProfileRef::Icc(&srgb),
        Layout::RGB,
        ProfileRef::Icc(&press),
        GamutCheck::DEFAULT_THRESHOLD,
    )
    .expect("gamut")
    .check_u8(&patches)
    .delta_e
    .iter()
    .map(|&d| d < 0.5)
    .collect();
    let printable = inside.iter().filter(|&&i| i).count();
    assert!(printable > 50, "enough printable patches: {printable}");
    for (simulate_paper, proof_intent) in [
        (false, LIntent::RelativeColorimetric),
        (true, LIntent::AbsoluteColorimetric),
    ] {
        for intent in [Intent::Perceptual, Intent::RelativeColorimetric] {
            let t: Transform<u8, u8> = Transform::new_proofing(
                &lcms_profile(&srgb),
                PixelFormat::RGB_8,
                &lcms_profile(&srgb),
                PixelFormat::RGB_8,
                &lcms_profile(&press),
                l_intent(intent),
                proof_intent,
                Flags::SOFT_PROOFING,
            )
            .expect("lcms2 proofing");
            let mut want = vec![0u8; patches.len()];
            t.transform_pixels(&patches, &mut want);
            let options = ProofOptions {
                rendering: Rendering::new(intent, false),
                simulate_paper,
                simulate_black_ink: true,
            };
            let proof = SoftProof::new(
                ProfileRef::Icc(&srgb),
                Layout::RGB,
                ProfileRef::Icc(&press),
                ProfileRef::Icc(&srgb),
                Layout::RGB,
                options,
            )
            .expect("soft proof");
            let mut got = vec![0u8; patches.len()];
            proof.apply_u8(&patches, &mut got);
            let mut d = 0u8;
            for (i, &ok) in inside.iter().enumerate() {
                if ok {
                    d = d.max(max_diff(&want[i * 3..i * 3 + 3], &got[i * 3..i * 3 + 3]));
                }
            }
            assert!(
                d <= 2,
                "proof {intent:?} paper={simulate_paper}: {d} levels from lcms2"
            );
            // Every patch is what the press values, clipped, look like.
            let to_press = paged_color::cms::Transform::new(
                ProfileRef::Icc(&srgb),
                Layout::RGB,
                ProfileRef::Icc(&press),
                Layout::RGB,
                options.rendering,
            )
            .expect("to press");
            let to_display = paged_color::cms::Transform::new(
                ProfileRef::Icc(&press),
                Layout::RGB,
                ProfileRef::Icc(&srgb),
                Layout::RGB,
                options.display_rendering(),
            )
            .expect("to display");
            let f: Vec<f32> = patches.iter().map(|&v| f32::from(v) / 255.0).collect();
            let mut dev = vec![0f32; f.len()];
            to_press.apply_f32(&f, &mut dev);
            assert!(
                dev.iter().all(|v| (0.0..=1.0).contains(v)),
                "press values clip"
            );
            let mut shown = vec![0f32; f.len()];
            to_display.apply_f32(&dev, &mut shown);
            let shown: Vec<u8> = shown.iter().map(|v| (v * 255.0).round() as u8).collect();
            assert!(max_diff(&shown, &got) <= 1, "the proof is the two legs");
        }
    }
}

/// On a CMYK press (a LUT profile clips by construction) the whole patch
/// set agrees with lcms2's proofing transform, in ΔE on the display.
#[test]
fn soft_proof_on_a_cmyk_press_matches_lcms2__feat__color_swatches_cms_unified() {
    let Some(cmyk) = cmyk_profile() else {
        skip!(
            Resource::Icc,
            "{}",
            paged_color::test_profiles::NO_PROFILE_HINT
        );
    };
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let patches = rgb_patches();
    // ΔE*ab on the display. Measured on Coated FOGRA39: 1.5 (two legs vs
    // lcms2's one joined pipeline).
    for intent in [Intent::Perceptual, Intent::RelativeColorimetric] {
        let t: Transform<u8, u8> = Transform::new_proofing(
            &lcms_profile(&srgb),
            PixelFormat::RGB_8,
            &lcms_profile(&srgb),
            PixelFormat::RGB_8,
            &lcms_profile(&cmyk),
            l_intent(intent),
            LIntent::RelativeColorimetric,
            Flags::SOFT_PROOFING,
        )
        .expect("lcms2 proofing");
        let mut want = vec![0u8; patches.len()];
        t.transform_pixels(&patches, &mut want);
        let proof = SoftProof::new(
            ProfileRef::Icc(&srgb),
            Layout::RGB,
            ProfileRef::Icc(&cmyk),
            ProfileRef::Icc(&srgb),
            Layout::RGB,
            ProofOptions {
                rendering: Rendering::new(intent, false),
                simulate_paper: false,
                simulate_black_ink: true,
            },
        )
        .expect("soft proof");
        let mut got = vec![0u8; patches.len()];
        proof.apply_u8(&patches, &mut got);
        let de = max_delta_e(
            &to_lab(&srgb, PixelFormat::RGB_8, &want),
            &to_lab(&srgb, PixelFormat::RGB_8, &got),
        );
        assert!(de <= 2.0, "CMYK proof {intent:?}: ΔE {de:.2} from lcms2");
    }
}

/// The proof shows the press's limits: its lifted black and its duller
/// red, and without "simulate black ink" the black is compensated back.
#[test]
fn soft_proof_shows_the_press__feat__color_swatches_cms_unified() {
    let srgb = Profile::new_srgb().icc().expect("srgb");
    let press = narrow_rgb();
    let proof = |simulate_black_ink| {
        SoftProof::new(
            ProfileRef::Srgb,
            Layout::RGBA,
            ProfileRef::Icc(&press),
            ProfileRef::Icc(&srgb),
            Layout::RGBA,
            ProofOptions {
                rendering: Rendering::new(Intent::RelativeColorimetric, false),
                simulate_paper: false,
                simulate_black_ink,
            },
        )
        .expect("proof")
    };
    let src = [0u8, 0, 0, 255, 255, 0, 0, 128];
    let mut out = [0u8; 8];
    proof(true).apply_u8(&src, &mut out);
    assert!(out[0] > 20, "the press's black shows: {out:?}");
    assert!(
        out[4] < 250 || out[5] > 20,
        "the press's red is duller: {out:?}"
    );
    assert_eq!(out[7], 128, "alpha carried");
    proof(false).apply_u8(&src, &mut out);
    assert!(out[0] <= 2, "BPC to the display restores black: {out:?}");
}

#[test]
fn gamut_check_flags_what_the_press_cannot_print__feat__color_swatches_cms_unified() {
    let press = narrow_rgb();
    // Saturated primaries are out of the narrow press; neutrals above its
    // black and a pale tint are in.
    let src = [
        255u8, 0, 0, // red
        0, 255, 0, // green
        0, 0, 255, // blue
        128, 128, 128, // mid gray
        230, 225, 220, // pale warm tint
        255, 255, 255, // white
    ];
    let want = [true, true, true, false, false, false];
    let check = GamutCheck::new(
        ProfileRef::Srgb,
        Layout::RGB,
        ProfileRef::Icc(&press),
        GamutCheck::DEFAULT_THRESHOLD,
    )
    .expect("gamut check");
    let mask = check.check_u8(&src);
    assert_eq!(mask.out_of_gamut, want, "ΔE {:?}", mask.delta_e);
    assert_eq!(mask.count(), 3);
    // The same source through the same profile is always in gamut.
    let same = GamutCheck::new(
        ProfileRef::Srgb,
        Layout::RGB,
        ProfileRef::Srgb,
        GamutCheck::DEFAULT_THRESHOLD,
    )
    .expect("identity check");
    assert_eq!(same.check_u8(&src).count(), 0);
}

#[test]
fn gamut_check_on_a_cmyk_press__feat__color_swatches_cms_unified() {
    let Some(cmyk) = cmyk_profile() else {
        skip!(
            Resource::Icc,
            "{}",
            paged_color::test_profiles::NO_PROFILE_HINT
        );
    };
    // sRGB's blue and green are outside every offset press; a mid gray
    // and a skin tone are inside.
    let src = [0u8, 0, 255, 0, 255, 0, 128, 128, 128, 224, 172, 140];
    let check = GamutCheck::new(
        ProfileRef::Srgb,
        Layout::RGB,
        ProfileRef::Icc(&cmyk),
        GamutCheck::DEFAULT_THRESHOLD,
    )
    .expect("check");
    let mask = check.check_u8(&src);
    assert_eq!(
        mask.out_of_gamut,
        [true, true, false, false],
        "ΔE {:?}",
        mask.delta_e
    );
}
