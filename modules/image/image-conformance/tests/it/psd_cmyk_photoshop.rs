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

//! PHOTOSHOP-WRITTEN CMYK PSDs, replayed in CI. `cmyk-stacks.jsx` had
//! Photoshop build small CMYK documents in Coated FOGRA39 (the CMYK
//! working space of "Europe General Purpose 3"; the profile is EMBEDDED
//! in every PSD), save them with real merged data, and convert each
//! document — layers merged first, dither off — to sRGB three ways:
//! relative colorimetric + black-point compensation (the Color Settings'
//! default, read from the app and recorded in the fixture's `findings`),
//! relative colorimetric without BPC, and perceptual.
//!
//! Three questions, three kinds of test:
//!
//! 1. INK STORAGE — `patches` fills known ink percentages; the decode must
//!    read them back (the file stores ink INVERTED: 255 = no ink).
//! 2. WHICH CONVERSION — our ink transform (`image_engine::cmyk::InkTransform`,
//!    relative colorimetric + BPC through the embedded profile) applied to the
//!    merged CMYK numbers, against Photoshop's own conversion of the same
//!    numbers. [`CONVERSION`] holds the distances.
//! 3. COMPOSITING SPACE — our layered import converts each plate and
//!    blends in RGB; Photoshop blends in CMYK and converts the result.
//!    Measured against OUR transform of Photoshop's merged CMYK composite
//!    (so the CMM difference of 2. is not charged to the blend) and,
//!    end to end, against Photoshop's sRGB conversion. [`STACKS`] and
//!    [`TILES`] hold the distances; [`TILES`] is why a CMYK document
//!    folds in its inks (section 4, image ADRs 481 and 484), not in RGB.

use std::path::PathBuf;

use image_conformance::abr_corpus::json::Json;
use image_conformance::psd_corpus::{compare_rgba8, merged_data, MergedData, Reference};
use image_engine::cmyk::InkTransform;
use image_engine::layers::{
    cmyk_flatten_agreement, cmyk_flatten_agrees, CmykFlattenAgreement, LayerStack,
};
use image_psd::PsdFile;
use zune_core::bytestream::ZCursor;
use zune_core::result::DecodingResult;
use zune_png::PngDecoder;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/photoshop/cmyk-stacks")
}

fn psd(id: &str) -> PsdFile {
    let bytes = std::fs::read(dir().join(format!("{id}.psd"))).expect("read fixture PSD");
    PsdFile::parse(&bytes).expect("parse")
}

fn fixture_json() -> Json {
    let p = dir().with_file_name("cmyk-stacks.photoshop.json");
    Json::parse(&std::fs::read_to_string(p).expect("fixture json")).expect("json")
}

/// One of Photoshop's sRGB conversions, as straight RGBA8 (16-bit PNGs
/// are rounded to 8 bits).
fn view(id: &str, view: &str) -> Vec<u8> {
    let bytes = std::fs::read(dir().join(format!("{id}.{view}.png"))).expect("read PNG");
    let mut dec = PngDecoder::new(ZCursor::new(&bytes));
    let px = dec.decode().expect("decode PNG");
    let ch = dec.colorspace().expect("colorspace").num_components();
    let v: Vec<u8> = match px {
        DecodingResult::U8(v) => v,
        DecodingResult::U16(v) => v
            .iter()
            .map(|&s| ((u32::from(s) * 255 + 32767) / 65535) as u8)
            .collect(),
        _ => panic!("unexpected PNG sample type"),
    };
    match ch {
        4 => v,
        3 => v
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        n => panic!("{n}-channel PNG"),
    }
}

/// OUR conversion of Photoshop's merged CMYK composite: the file's
/// embedded profile through the shipping ink transform, alpha re-attached.
fn ours_converted_merged(file: &PsdFile) -> Vec<u8> {
    let c = file.composite_cmyk8().expect("CMYK composite decodes");
    let ink = image_engine::ingest::psd_ink_transform(file);
    assert!(
        ink.is_managed(),
        "the embedded FOGRA39 profile must compile"
    );
    let mut rgba = ink.to_rgba8(&c.cmyk);
    if let Some(a) = &c.alpha {
        for (p, &al) in rgba.as_chunks_mut::<4>().0.iter_mut().zip(a) {
            p[3] = al;
        }
    }
    rgba
}

/// Our layered import, flattened in RGB, through the shipping gate:
/// `None` without a GPU; `Err(category)` when the import or the
/// agreement check declines; else the flatten and its agreement with our
/// conversion of Photoshop's merged composite. `measuring` lifts the
/// static `cmyk-blend` blocker AND skips the gate, so the disagreement
/// they rest on stays measured.
#[allow(clippy::type_complexity)]
fn ours_layered(
    file: &PsdFile,
    measuring: bool,
) -> Option<Result<(Vec<u8>, CmykFlattenAgreement), String>> {
    let ctx = image_conformance::device::test_device()?;
    let ink = image_engine::ingest::psd_ink_transform(file);
    let convert = |cmyk: &[u8]| ink.to_rgba8(cmyk);
    let import = if measuring {
        file.layer_plates_rgba8_via_measuring_cmyk_blends(&convert)
    } else {
        file.layer_plates_rgba8_via(&convert)
    };
    let import = match import {
        Ok(i) => i,
        Err(e) => {
            let first = file
                .layer_import_blockers()
                .first()
                .map_or("other", |b| b.category);
            return Some(Err(format!("{first}: {e}")));
        }
    };
    assert!(
        import.converted_from_cmyk,
        "the import reports the conversion"
    );
    let stack = LayerStack::from_psd_plates(&import).expect("stack");
    let ours = pollster::block_on(stack.composite(Some(ctx), None))
        .expect("composite")
        .to_vec();
    let theirs = ours_converted_merged(file);
    let agreement = if measuring {
        cmyk_flatten_agreement(&ours, &theirs)
    } else {
        match cmyk_flatten_agrees(&ours, &theirs) {
            Ok(a) => a,
            Err(e) => return Some(Err(format!("cmyk-composite: {e}"))),
        }
    };
    Some(Ok((ours, agreement)))
}

/// (max over R/G/B, mean over R/G/B) in 8-bit levels, RGB over white.
fn dist(a: &[u8], b: &[u8]) -> (u8, f64) {
    let d = compare_rgba8(a, b, Reference::Straight);
    (
        d.channels[..3].iter().map(|c| c.max).max().unwrap_or(0),
        d.channels[..3].iter().map(|c| c.mean).sum::<f64>() / 3.0,
    )
}

const IDS: &[&str] = &[
    "patches",
    "transparent-soft",
    "normal-stack",
    "normal-stack-16",
    "opaque-stack",
    "blend-modes",
];

// ───────────────────────────── 1. ink storage ─────────────────────────

/// The decode reads back the ink Photoshop was told to fill, and reads
/// it the right way round: paper white is NO ink, 100 % cyan is 255 in
/// the cyan slot. Within one level of the percentage (Photoshop rounds
/// 50 % to 127).
#[test]
#[allow(non_snake_case)]
fn cmyk_composite_reads_the_ink_photoshop_filled__feat__image_psd_rendered() {
    let file = psd("patches");
    let c = file.composite_cmyk8().expect("decode");
    assert!(
        c.alpha.is_none(),
        "a saved alpha channel is NOT transparency"
    );
    assert_eq!(file.header.channels, 5, "4 inks + the saved alpha channel");
    let json = fixture_json();
    let case = json
        .get("cases")
        .and_then(Json::as_array)
        .and_then(|a| {
            a.iter()
                .find(|c| c.get("id").and_then(Json::as_str) == Some("patches"))
        })
        .expect("patches case");
    let inks = case
        .get("params")
        .and_then(|p| p.get("inks"))
        .and_then(Json::as_array)
        .expect("recorded inks");
    assert_eq!(inks.len(), 64);
    for (i, ink) in inks.iter().enumerate() {
        let want: Vec<f64> = ink
            .as_array()
            .expect("ink row")
            .iter()
            .map(|v| v.as_f64().expect("percent"))
            .collect();
        let (x, y) = ((i % 8) * 8 + 4, (i / 8) * 8 + 4);
        let o = (y * 64 + x) * 4;
        for (ch, (&pct, &stored)) in want.iter().zip(&c.cmyk[o..o + 4]).enumerate() {
            let expect = pct * 255.0 / 100.0;
            let got = f64::from(stored);
            assert!(
                (got - expect).abs() <= 1.0,
                "patch {i} channel {ch}: {got} for {pct}% ink"
            );
        }
    }
}

/// The LAYER channels store ink the same way (ids 0–3 = C, M, Y, K,
/// inverted), and `layer_plates_rgba8_via` hands the transform true ink:
/// read back through two probing "transforms" that expose the ink
/// itself, the interior of each `opaque-stack` layer is the ink Photoshop
/// filled it with.
#[test]
#[allow(non_snake_case)]
fn cmyk_layer_channels_decode_to_the_filled_ink__feat__image_psd_layer_import() {
    let file = psd("opaque-stack");
    let cmy = |ink: &[u8]| -> Vec<u8> {
        ink.as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect()
    };
    let k = |ink: &[u8]| -> Vec<u8> {
        ink.as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[3], p[3], p[3], 255])
            .collect()
    };
    let a = file.layer_plates_rgba8_via(&cmy).expect("imports");
    let b = file.layer_plates_rgba8_via(&k).expect("imports");
    let pct = |v: f64| (v * 255.0 / 100.0).round() as i32;
    // (layer index bottom-first, interior point, ink percent)
    let cases: &[(usize, (usize, usize), [f64; 4])] = &[
        (0, (8, 8), [70.0, 15.0, 0.0, 0.0]),
        (1, (60, 60), [0.0, 30.0, 95.0, 0.0]),
        (2, (200, 200), [60.0, 50.0, 40.0, 80.0]),
        (3, (76, 180), [75.0, 0.0, 90.0, 10.0]),
    ];
    for &(li, (x, y), ink) in cases {
        let o = (y * 256 + x) * 4;
        // Plates are bounded (ADR 464); read them on the canvas.
        let (ca, cb) = (
            a.layers[li].canvas_rgba8(a.width, a.height),
            b.layers[li].canvas_rgba8(b.width, b.height),
        );
        let got = [ca[o], ca[o + 1], ca[o + 2], cb[o]];
        for c in 0..4 {
            assert!(
                (i32::from(got[c]) - pct(ink[c])).abs() <= 1,
                "layer {li} at ({x},{y}): ink {got:?}, filled {ink:?} %"
            );
        }
        assert_eq!(ca[o + 3], 255, "opaque interior");
    }
}

// ─────────────────────────── 2. which conversion ──────────────────────

/// Our transform of Photoshop's merged CMYK numbers vs Photoshop's own
/// conversion of them, per view: (max, mean) levels over R/G/B.
///
/// Recorded against Photoshop 27.10 (Adobe ACE):
/// * Photoshop's DEFAULT view (relcol + BPC) is what we match, by doing
///   what it does: relative colorimetric with black-point compensation.
///   Since 2026-11-30 through the engine's one CMM, Little CMS 2.19
///   (tintbox) evaluating the profile's tables for every pixel
///   (`NOOPTIMIZE`; its default 17⁴ device link puts `blend-modes`' cyan-green
///   23 levels off and the patches 4): max 1, mean 0.09 on the ink patches,
///   that cyan-green 2 (the moxcms lane before it: max 1 / mean 0.06, and
///   4). Two documents' means moved a hair past the bounds recorded for
///   moxcms (normal-stack-16 0.318 against 0.3, opaque-stack 0.231 against
///   0.2), and the bounds with them: the values are Little CMS's
///   (`image-cms`'s CMYK-lane oracle holds the lane to lcms2's `NOOPTIMIZE`
///   bytes, paged-color's `tintbox_parity` the CMM, with this sRGB). With
///   the perceptual table (before 2026-10-24) the patches were max 4 / mean
///   0.44 and that outlier 23.
/// * against relcol WITHOUT BPC we are 28 levels off on the patches —
///   the evidence that Photoshop's view compensates the black point.
// Means carry a small margin: the CMS rounds differently on x86 Linux than on
// Apple silicon.
const CONVERSION: &[(&str, &str, u8, f64)] = &[
    ("patches", "relcol-bpc", 2, 0.1),
    ("patches", "relcol", 28, 5.35),
    ("transparent-soft", "relcol-bpc", 2, 0.2),
    ("normal-stack", "relcol-bpc", 2, 0.15),
    ("normal-stack-16", "relcol-bpc", 3, 0.35),
    ("opaque-stack", "relcol-bpc", 2, 0.26),
    ("blend-modes", "relcol-bpc", 3, 0.12),
];

#[test]
#[allow(non_snake_case)]
fn our_ink_transform_matches_photoshops_default_cmyk_view__feat__image_cms_print() {
    let json = fixture_json();
    let settings = json
        .get("findings")
        .and_then(|f| f.get("conversion_settings"))
        .expect("the probe recorded Photoshop's conversion settings");
    assert_eq!(
        settings.get("intent").and_then(Json::as_str),
        Some("colorimetric"),
        "Photoshop's default CMYK→RGB conversion is relative colorimetric"
    );
    assert_eq!(
        settings.get("mapBlack").and_then(Json::as_bool),
        Some(true),
        "… with black-point compensation"
    );
    let mut report = Vec::new();
    let mut problems = Vec::new();
    for &(id, v, max, mean) in CONVERSION {
        let file = psd(id);
        let ours = ours_converted_merged(&file);
        let theirs = view(id, v);
        let (m, me) = dist(&ours, &theirs);
        report.push(format!("{id:<18} vs {v:<11} max {m:>3} mean {me:.3}"));
        if m > max || me > mean {
            problems.push(format!(
                "{id} vs {v}: max {m} mean {me:.3}, recorded at most {max} / {mean}"
            ));
        }
    }
    // The ordering IS the finding: the default view is the near one.
    let patches = psd("patches");
    let ours = ours_converted_merged(&patches);
    let near = dist(&ours, &view("patches", "relcol-bpc")).1;
    let far = dist(&ours, &view("patches", "relcol")).1;
    assert!(
        near * 5.0 < far,
        "ours should sit on Photoshop's relcol+BPC view ({near:.2}), far from plain relcol ({far:.2})"
    );
    println!("{}", report.join("\n"));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// The ingest door: a CMYK PSD now OPENS, says it was converted through
/// its profile, and is the same pixels as the transform above.
#[test]
#[allow(non_snake_case)]
fn a_cmyk_psd_opens_converted_through_its_profile__feat__image_cms_print() {
    for id in IDS {
        let bytes = std::fs::read(dir().join(format!("{id}.psd"))).expect("read");
        let img = image_engine::ingest::decode_rgba8(&bytes).expect("a CMYK PSD decodes");
        assert_eq!(
            img.display,
            image_engine::display::DisplayTreatment::CmykConverted,
            "{id}: the treatment says it was converted through the profile"
        );
        assert_eq!(img.depth_reduced, *id == "normal-stack-16", "{id}: depth");
        let file = psd(id);
        assert_eq!(
            &img.rgba.to_rgba8()[..],
            &ours_converted_merged(&file)[..],
            "{id}: the door and the shipping transform are the same pixels"
        );
    }
}

/// Without a profile the device formula converts, and the treatment says
/// THAT instead of claiming colour management.
#[test]
#[allow(non_snake_case)]
fn a_cmyk_conversion_without_a_profile_says_so__feat__image_cms_print() {
    let ink = InkTransform::for_profile(None);
    assert!(!ink.is_managed());
    assert_eq!(
        ink.treatment(),
        image_engine::display::DisplayTreatment::CmykUncalibrated
    );
    assert!(ink.treatment().label().contains("no usable profile"));
    assert_eq!(&ink.to_rgba8(&[0, 0, 0, 0])[..], &[255, 255, 255, 255]);
}

/// A transparent CMYK document: alpha decodes exactly, and the ink is
/// un-matted (the merged image is matted against paper, i.e. no ink),
/// so it converts to Photoshop's straight sRGB colour.
#[test]
#[allow(non_snake_case)]
fn a_transparent_cmyk_composite_is_unmatted_against_paper__feat__image_psd_rendered() {
    let file = psd("transparent-soft");
    assert!(file.layer_mask.transparency_in_merged);
    let ours = ours_converted_merged(&file);
    let theirs = view("transparent-soft", "relcol-bpc");
    let mut worst = 0u8;
    for (a, b) in ours
        .as_chunks::<4>()
        .0
        .iter()
        .zip(theirs.as_chunks::<4>().0)
    {
        assert_eq!(a[3], b[3], "alpha decodes exactly");
        if b[3] >= 64 {
            worst = worst.max((0..3).map(|c| a[c].abs_diff(b[c])).max().unwrap_or(0));
        }
    }
    // Left matted, the soft edge drifts toward white by up to ~200 levels.
    assert!(
        worst <= 8,
        "{worst} levels from Photoshop's straight colour at α ≥ 64"
    );
}

// ───────────────────────── 3. compositing space ───────────────────────

/// `Ok((max vs our conversion of the merged CMYK, max vs Photoshop's
/// sRGB view))` or `Err(category)`.
type StackOutcome = Result<(u8, u8), &'static str>;

/// Each document's layered import through the shipping path (static
/// blockers, then the composite-agreement gate): `Ok((max vs our
/// conversion of Photoshop's merged CMYK, max vs Photoshop's own sRGB
/// view))`, or `Err(category)` when it declines.
///
/// Recorded 2026-10 against Photoshop 27.10:
/// * `opaque-stack` (hard-edged opaque rectangles + an anti-aliased disc,
///   256 px) IMPORTS: exact everywhere but the disc's rim, where RGB and
///   CMYK mixing differ by up to 25 levels on 0.44 % of the canvas (the
///   gate allows 1 %); 25 levels from Photoshop's own sRGB view at worst
///   (24 with the perceptual ink transform before 2026-10-24);
/// * `transparent-soft` (one feathered layer over transparency — nothing
///   to mix with) IMPORTS within 2 levels;
/// * `normal-stack` is DECLINED by the gate: its 60 % layer, 50 % group
///   and feathered edges mix colours, and RGB mixing of the converted
///   colours lands up to 61 levels from Photoshop's CMYK mixing;
/// * `blend-modes`: every one of its modes folds in inks since image
///   ADR 484, so nothing declines it before decoding; flattened in RGB
///   as measured here it is far off and DECLINED by the gate
///   (`cmyk-composite`);
/// * `normal-stack-16`: Photoshop writes a 16-bit document's layers into
///   the `Lr16` block, which the parse reads into the layer list since
///   image ADR 478; like `normal-stack` it is then DECLINED by the gate
///   (`cmyk-composite`).
const STACKS: &[(&str, StackOutcome)] = &[
    ("opaque-stack", Ok((25, 25))),
    ("transparent-soft", Ok((2, 1))),
    ("normal-stack", Err("cmyk-composite")),
    ("normal-stack-16", Err("cmyk-composite")),
    ("blend-modes", Err("cmyk-composite")),
];

#[test]
#[allow(non_snake_case)]
fn cmyk_layer_stacks_import_or_decline_as_recorded__feat__image_psd_layer_import() {
    let mut report = Vec::new();
    let mut problems = Vec::new();
    for &(id, want) in STACKS {
        let file = psd(id);
        assert_eq!(merged_data(&file), MergedData::Real, "{id}: 0x0421 vouches");
        let blockers: Vec<&str> = file
            .layer_import_blockers()
            .iter()
            .map(|b| b.category)
            .collect();
        assert!(
            !blockers.contains(&"colour-mode"),
            "{id}: CMYK is no longer a colour-mode blocker"
        );
        let Some(got) = ours_layered(&file, false) else {
            eprintln!("SKIP {id}: no GPU adapter");
            continue;
        };
        let got: Result<(u8, u8), String> = match got {
            Ok((ours, a)) => {
                report.push(format!(
                    "{id:<18} gate: {:.2}% off, mean {:.3}, max {}",
                    a.pct_off, a.mean, a.max
                ));
                Ok((
                    dist(&ours, &ours_converted_merged(&file)).0,
                    dist(&ours, &view(id, "relcol-bpc")).0,
                ))
            }
            Err(e) => {
                report.push(format!("{id:<18} {e}"));
                Err(e.split(':').next().unwrap_or("").to_string())
            }
        };
        report.push(format!("{id:<18} {got:?}"));
        match (want, &got) {
            (Ok((a, b)), Ok((x, y))) if *x <= a && *y <= b => {}
            (Err(w), Err(g)) if g == w => {}
            _ => problems.push(format!("{id}: expected {want:?}, got {got:?}")),
        }
    }
    println!("{}", report.join("\n"));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// The measurement under the gate's verdict on `normal-stack`: how far
/// RGB mixing of the converted colours lands from Photoshop's CMYK
/// mixing when layers are partly transparent — (pct of pixels more than
/// 8 levels off, max levels).
#[test]
#[allow(non_snake_case)]
fn normal_mixing_of_converted_cmyk_is_measured__feat__image_psd_layer_import() {
    let file = psd("normal-stack");
    let Some(got) = ours_layered(&file, true) else {
        eprintln!("SKIP normal-stack: no GPU adapter");
        return;
    };
    let (_, a) = got.expect("normal-stack has no static blocker");
    println!(
        "normal-stack: {:.2}% off, mean {:.3}, max {}",
        a.pct_off, a.mean, a.max
    );
    assert!(
        a.pct_off > image_engine::layers::CMYK_FLATTEN_MAX_PCT,
        "normal-stack now agrees ({:.2}% off) — the gate would import it; re-record STACKS",
        a.pct_off
    );
    assert!(a.max <= NORMAL_STACK_MAX, "worse than recorded: {}", a.max);
}

/// The recorded worst of `normal-stack` (levels): 61.1 % of its pixels
/// are more than 8 levels off, mean 19.9.
const NORMAL_STACK_MAX: u8 = 61;

/// Per blend-mode tile of `blend-modes`: our RGB blend of the converted
/// plates vs our transform of Photoshop's CMYK blend — (max levels, ΔE00
/// p95) — and whether the mode is Normal. The normal tiles are judged
/// per file by the gate; every other mode was measured far off across
/// its footprint, which is why a CMYK document folds them in its inks
/// (section 4): the separable ones since image ADR 481, Hue, Saturation,
/// Color and Luminosity since image ADR 484.
///
/// Re-recorded 2026-10-24 when the ink transform became relative
/// colorimetric with BPC (it was the perceptual table): the steeper
/// shadows of the compensated transform widen the RGB-vs-ink mixing gap
/// a little (normal-100 56 → 63 levels, p95 9.66 → 10.41). Re-recorded
/// 2026-11-30 when the transform became Little CMS (tintbox, see
/// [`CONVERSION`]): normal-100 63 → 64 levels, normal-50 55 → 56, overlay
/// 46 → 47, screen p95 14.25 → 14.51. The verdicts are unchanged.
const TILES: &[(&str, u8, f64, bool)] = &[
    ("normal-100", 64, 10.41, true),
    ("normal-50", 56, 15.56, true),
    ("multiply", 83, 21.25, false),
    ("screen", 103, 14.51, false),
    ("overlay", 47, 12.84, false),
    ("darken", 82, 23.98, false),
    ("lighten", 69, 26.77, false),
    ("color-burn", 225, 50.26, false),
    ("color-dodge", 153, 24.50, false),
    ("soft-light", 36, 10.55, false),
    ("hard-light", 122, 21.70, false),
    ("difference", 189, 44.55, false),
    ("exclusion", 189, 50.83, false),
    ("linear-burn", 85, 23.13, false),
    ("linear-dodge", 120, 19.50, false),
    ("hue", 64, 20.12, false),
    ("saturation", 103, 11.52, false),
    ("color", 68, 17.47, false),
    ("luminosity", 84, 19.82, false),
    ("multiply-50", 49, 14.16, false),
];

#[test]
#[allow(non_snake_case)]
fn blending_converted_cmyk_layers_in_rgb_is_measured_per_mode__feat__image_psd_layer_import() {
    let file = psd("blend-modes");
    let Some(got) = ours_layered(&file, true) else {
        eprintln!("SKIP blend-modes: no GPU adapter");
        return;
    };
    let (ours, _) = got.expect("the measuring import lifts only cmyk-blend");
    let theirs = ours_converted_merged(&file);
    let w = file.header.width as usize;
    let pick = |buf: &[u8], x0: usize, y0: usize| -> Vec<u8> {
        (y0..y0 + 32)
            .flat_map(|y| buf[(y * w + x0) * 4..(y * w + x0 + 32) * 4].to_vec())
            .collect()
    };
    let mut report = Vec::new();
    let mut problems = Vec::new();
    for (i, &(id, max, de_p95, normal)) in TILES.iter().enumerate() {
        let (x0, y0) = ((i % 5) * 32, (i / 5) * 32);
        let d = compare_rgba8(
            &pick(&ours, x0, y0),
            &pick(&theirs, x0, y0),
            Reference::Straight,
        );
        let m = d.channels[..3].iter().map(|c| c.max).max().unwrap_or(0);
        report.push(format!(
            "{id:<13} max {m:>3}  dE00 p95 {:>6.2}  {}",
            d.delta_e_p95,
            if normal {
                "-> the gate judges it"
            } else {
                "-> folds in inks"
            }
        ));
        if m > max || d.delta_e_p95 > de_p95 + 0.05 {
            problems.push(format!(
                "{id}: max {m} dE00 p95 {:.2}, recorded {max} / {de_p95}",
                d.delta_e_p95
            ));
        }
        if !normal && d.delta_e_p95 < 2.0 {
            problems.push(format!(
                "{id}: the RGB blend is now within dE00 p95 {:.2} — re-record it",
                d.delta_e_p95
            ));
        }
    }
    let blocked: Vec<&str> = file
        .layer_import_blockers()
        .iter()
        .map(|b| b.category)
        .collect();
    // Every mode of the tiles folds in inks (image ADR 484): no blocker.
    assert!(blocked.is_empty(), "{blocked:?}");
    println!("{}", report.join("\n"));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

// ─────────────────────────── 4. the ink fold ──────────────────────────

/// A CMYK document opened as the app opens it (image ADR 481): its mode
/// and profile adopted, every layer's own inks kept, so the composite
/// folds in inks. The import lifts the `cmyk-blend` blocker (Darker and
/// Lighter Color only since image ADR 484).
fn ink_stack(file: &PsdFile) -> LayerStack {
    let ink = image_engine::ingest::psd_ink_transform(file);
    let convert = |cmyk: &[u8]| ink.to_rgba8(cmyk);
    let import = file
        .layer_plates_rgba8_via_measuring_cmyk_blends(&convert)
        .expect("imports");
    let mut stack =
        LayerStack::from_psd_plates_with(&import, Some(&file.layer_mask.layers)).expect("stack");
    stack.adopt_mode(image_engine::color_mode::DocMode::of_psd(file).expect("a CMYK document"));
    let through = |f: fn(&[u8; 4]) -> [u8; 3]| {
        move |ink: &[u8]| -> Vec<u8> {
            ink.as_chunks::<4>()
                .0
                .iter()
                .flat_map(|p| {
                    let c = f(p);
                    [c[0], c[1], c[2], 255]
                })
                .collect()
        }
    };
    let cmy = file
        .layer_plates_rgba8_via_measuring_cmyk_blends(&through(|p| [p[0], p[1], p[2]]))
        .expect("cmy");
    let k = file
        .layer_plates_rgba8_via_measuring_cmyk_blends(&through(|p| [p[3]; 3]))
        .expect("k");
    let kept = stack.attach_inks(&cmy, &k);
    assert_eq!(kept, import.layers.len(), "every layer keeps its own inks");
    stack
}

/// The ink fold against Photoshop's own CMYK composite (through our
/// transform, so only the blend is judged), per `blend-modes` tile, for
/// every separable mode — the modes the RGB fold missed by 46 to 225
/// levels ([`TILES`]) — and on `normal-stack`, whose 60 % layer, 50 %
/// group and feathered edges the RGB fold missed by 61. Max levels and
/// ΔE00 p95 per tile, measured 2026-10-29 (Photoshop 27.10's recording):
/// the p95 is the two CMMs' own difference (0.6 everywhere, as the
/// merged composite's conversion is); the largest single texels sit on
/// Overlay's and Hard Light's 50 % switch. Color Dodge was 205 levels on
/// one texel class (227 on a paravirtual Metal GPU) until its singular
/// point became a range: a source a hair past full brightness after the
/// unpremultiply made `1 − Cs` negative; it is full brightness, as
/// Photoshop's (`s_color_dodge`, `compose_twin::b_color_dodge`).
const INK_TILES: &[(&str, u8, f64)] = &[
    ("normal-100", 3, 0.75),
    ("normal-50", 2, 0.75),
    ("multiply", 3, 0.8),
    ("screen", 2, 0.65),
    ("overlay", 7, 0.8),
    ("darken", 4, 0.8),
    ("lighten", 2, 0.7),
    ("color-burn", 3, 0.8),
    ("color-dodge", 3, 0.75),
    ("soft-light", 3, 0.75),
    ("hard-light", 6, 0.7),
    ("difference", 5, 1.2),
    ("exclusion", 2, 1.0),
    ("linear-burn", 4, 0.8),
    ("linear-dodge", 2, 0.75),
    // Hue, Saturation, Color and Luminosity on the ink planes (image ADR
    // 484; measured 2026-10-31: 3 / 0.68, 1 / 0.66, 3 / 0.68, 1 / 0.66).
    ("hue", 4, 0.8),
    ("saturation", 2, 0.8),
    ("color", 4, 0.8),
    ("luminosity", 2, 0.8),
    ("multiply-50", 2, 0.8),
];

#[test]
#[allow(non_snake_case)]
fn a_cmyk_document_composites_in_its_inks_as_photoshop_does__feat__image_io_depth_color_modes() {
    let file = psd("blend-modes");
    let stack = ink_stack(&file);
    assert_eq!(
        stack.ink_fold_declines(),
        None,
        "a separable plan folds in inks"
    );
    let ctx = image_conformance::device::test_device();
    let ours = pollster::block_on(stack.composite(ctx, None))
        .expect("the ink fold")
        .to_vec();
    let theirs = ours_converted_merged(&file);
    let w = file.header.width as usize;
    let pick = |buf: &[u8], x0: usize, y0: usize| -> Vec<u8> {
        (y0..y0 + 32)
            .flat_map(|y| buf[(y * w + x0) * 4..(y * w + x0 + 32) * 4].to_vec())
            .collect()
    };
    let mut report = Vec::new();
    let mut problems = Vec::new();
    for (i, &(id, _, _, _)) in TILES.iter().enumerate() {
        let Some(&(_, max, de)) = INK_TILES.iter().find(|t| t.0 == id) else {
            continue;
        };
        let (x0, y0) = ((i % 5) * 32, (i / 5) * 32);
        let d = compare_rgba8(
            &pick(&ours, x0, y0),
            &pick(&theirs, x0, y0),
            Reference::Straight,
        );
        let m = d.channels[..3].iter().map(|c| c.max).max().unwrap_or(0);
        report.push(format!(
            "{id:<13} max {m:>3}  dE00 p95 {:>5.2}",
            d.delta_e_p95
        ));
        if m > max || d.delta_e_p95 > de {
            problems.push(format!(
                "{id}: max {m} dE00 p95 {:.2}, stated {max} / {de}",
                d.delta_e_p95
            ));
        }
    }
    let file = psd("normal-stack");
    let stack = ink_stack(&file);
    let ours = pollster::block_on(stack.composite(ctx, None)).expect("the ink fold");
    let (m, mean) = dist(&ours, &ours_converted_merged(&file));
    report.push(format!("normal-stack  max {m:>3}  mean {mean:.3}"));
    if m > NORMAL_STACK_INK_MAX {
        problems.push(format!(
            "normal-stack: max {m}, stated {NORMAL_STACK_INK_MAX}"
        ));
    }
    println!("{}", report.join("\n"));
    assert!(
        problems.is_empty(),
        "{}\n{}",
        problems.join("\n"),
        report.join("\n")
    );
}

/// `normal-stack` folded in inks (measured 2; the RGB fold: 61 levels).
const NORMAL_STACK_INK_MAX: u8 = 3;

/// Every mode of `blend-modes` folds in inks; Darker and Lighter Color,
/// unmeasured in CMYK, fold in RGB and say so; an edit keeps the file's
/// inks outside its damage and takes the profile's inside it.
#[test]
#[allow(non_snake_case)]
fn the_ink_fold_names_what_it_declines_and_an_edit_keeps_the_inks__feat__image_io_depth_color_modes(
) {
    let mut all = ink_stack(&psd("blend-modes"));
    assert_eq!(all.ink_fold_declines(), None);
    for mode in ["darker_color", "lighter_color"] {
        let top = all.len() - 1;
        all.set_blend(top, mode).expect("a blend");
        assert_eq!(
            all.ink_fold_declines(),
            Some("a non-separable blend mode"),
            "{mode}"
        );
    }

    let mut s = ink_stack(&psd("normal-stack"));
    let i = 1;
    let before = s.layers()[i].ext.inks.0.clone().expect("the file's inks");
    let before_cmy = before.cmy.canvas().to_rgba8().into_owned();
    s.set_active(i).expect("active");
    let (w, h) = (s.width(), s.height());
    let mut px = s.layers()[i].rgba.canvas().to_rgba8().into_owned();
    let damage = image_core::Region::new(20, 12, 6, 5);
    for y in 12..17 {
        for x in 20..26 {
            let o = ((y * w + x) * 4) as usize;
            px[o..o + 4].copy_from_slice(&[10, 200, 30, 255]);
        }
    }
    s.edit_active(
        "paint",
        damage,
        image_engine::pixels::Pixels::from_rgba8(std::sync::Arc::from(px)),
    )
    .expect("edit");
    let after = s.layers()[i].ext.inks.0.clone().expect("inks carried");
    assert!(
        after.of(&s.layers()[i].rgba),
        "the inks are the new pixels'"
    );
    let after_cmy = after.cmy.canvas().to_rgba8().into_owned();
    let inside = |x: u32, y: u32| (20..26).contains(&x) && (12..17).contains(&y);
    let mut changed_inside = false;
    for y in 0..h {
        for x in 0..w {
            let o = ((y * w + x) * 4) as usize;
            if inside(x, y) {
                changed_inside |= after_cmy[o..o + 3] != before_cmy[o..o + 3];
            } else {
                assert_eq!(
                    after_cmy[o..o + 4],
                    before_cmy[o..o + 4],
                    "({x},{y}) outside the damage"
                );
            }
        }
    }
    assert!(changed_inside, "the damage takes the new pixels' inks");
}

/// The `cmyk-blend` gate after the ink fold (image ADR 484): it keeps
/// only Darker and Lighter Color, which the ink fold does not composite,
/// so nothing declines `blend-modes`; and the documents that mix —
/// `normal-stack` at 8 and 16 bits, declined by the RGB fold's
/// `cmyk-composite` check — pass that check once opened as the app opens
/// them (mode adopted, inks kept), so they open as layers.
#[test]
#[allow(non_snake_case)]
fn the_cmyk_gates_follow_the_ink_fold__feat__image_io_depth_color_modes() {
    let file = psd("blend-modes");
    assert!(
        file.layer_import_blockers().is_empty(),
        "every blend of blend-modes folds in inks: {:?}",
        file.layer_import_blockers()
    );
    let ctx = image_conformance::device::test_device();
    for id in ["normal-stack", "normal-stack-16", "opaque-stack"] {
        let file = psd(id);
        assert!(file.layer_import_blockers().is_empty(), "{id}");
        let stack = ink_stack(&file);
        let ours = pollster::block_on(stack.composite(ctx, None)).expect("the ink fold");
        let a = cmyk_flatten_agrees(&ours, &ours_converted_merged(&file))
            .unwrap_or_else(|e| panic!("{id}: {e}"));
        println!("{id}: {:.2}% off, max {}", a.pct_off, a.max);
    }
}

/// What a commit puts in the frame (image ADR 493): the folded inks are
/// Photoshop's own merged plates, the CMYK TIFF holds those numbers, its
/// alpha and the profile, and a session stored and read back folds to the
/// same ones.
#[test]
fn a_committed_cmyk_picture_holds_photoshops_inks() {
    for (id, stated) in [
        ("opaque-stack", 1u16),
        ("normal-stack", 1),
        ("transparent-soft", 1),
    ] {
        let file = psd(id);
        let stack = ink_stack(&file);
        let ctx = image_conformance::device::test_device();
        let inks = pollster::block_on(stack.composite_cmyk(ctx))
            .expect("folds")
            .expect("a CMYK document");
        let theirs = file.composite_cmyk8().expect("merged");
        let max = inks
            .as_chunks::<5>()
            .0
            .iter()
            .zip(theirs.cmyk.as_chunks::<4>().0)
            .enumerate()
            // What a transparent pixel's ink is, nobody sees.
            .filter(|(i, _)| theirs.alpha.as_ref().is_none_or(|a| a[*i] == 255))
            .flat_map(|(_, (a, b))| (0..4).map(|c| ((a[c] + 128) / 257).abs_diff(b[c].into())))
            .max()
            .unwrap_or(0);
        println!("{id}: at most {max} of 255 from Photoshop's plates");
        assert!(max <= stated, "{id}: {max}, stated {stated}");

        let size = (stack.width(), stack.height());
        let profile = stack.mode().profile.as_deref().expect("a profile");
        let tiff = image_engine::export::cmyk_tiff(&inks, size, false, Some(profile), Some(300.0))
            .expect("encodes");
        assert_eq!(
            paged_raster::extract_icc_any(&tiff).as_deref(),
            Some(profile)
        );
        let read = paged_raster::decode(&tiff, Default::default()).expect("decodes");
        assert_eq!(read.model, paged_raster::ColorModel::Cmyk);
        let paged_raster::Samples::U8(v) = &read.data else {
            panic!("8 bits")
        };
        let n = v.len() / (size.0 * size.1) as usize;
        for (a, b) in v.chunks(n).zip(inks.as_chunks::<5>().0) {
            for c in 0..n {
                assert_eq!(u16::from(a[c]), ((u32::from(b[c]) + 128) / 257) as u16);
            }
        }

        let (manifest, buffers) = stack.export();
        let back = LayerStack::import(&manifest, &buffers).expect("reopens");
        let again = pollster::block_on(back.composite_cmyk(ctx))
            .expect("folds")
            .expect("CMYK");
        assert!(
            again == inks,
            "{id}: the stored session folds to other inks"
        );
    }
}

/// A flat CMYK file, a PSD without layers or a TIFF, opens with its inks:
/// what a commit writes is the file's own numbers, not a round trip
/// through RGB (image ADR 493).
#[test]
fn a_flat_cmyk_picture_keeps_its_inks() {
    let psd_bytes = std::fs::read(dir().join("patches.psd")).expect("fixture");
    let file = psd("patches");
    let theirs = file.composite_cmyk8().expect("merged");
    let size = (theirs.width, theirs.height);
    let five: Vec<u16> = theirs
        .cmyk
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|p| p.map(|v| u16::from(v) * 257).into_iter().chain([u16::MAX]))
        .collect();
    let profile = file.resources.icc_profile().expect("a profile");
    let tiff = image_engine::export::cmyk_tiff(&five, size, false, Some(profile), Some(300.0))
        .expect("encodes");
    assert_eq!(image_engine::readouts::read_ppi(&tiff), Some(300.0));
    let ctx = image_conformance::device::test_device();
    for (what, bytes) in [("PSD", psd_bytes), ("TIFF", tiff)] {
        let img = image_engine::ingest::decode_rgba8(&bytes).expect("opens");
        let inks = image_engine::flat_inks::flat_inks(&bytes)
            .expect("reads")
            .expect("CMYK with a profile");
        let mut stack =
            LayerStack::from_image_px(img.width, img.height, img.rgba).expect("a stack");
        assert!(stack.adopt_flat_inks(&inks), "{what}");
        let ours = pollster::block_on(stack.composite_cmyk(ctx))
            .expect("folds")
            .expect("CMYK");
        // At the file's depth: the fold's half floats round below it.
        let at8 = |v: &u16| ((u32::from(*v) + 128) / 257) as u8;
        let off = ours
            .iter()
            .map(at8)
            .zip(five.iter().map(at8))
            .enumerate()
            .filter(|(_, (a, b))| a != b)
            .map(|(i, (a, b))| (i % 5, a, b))
            .collect::<Vec<_>>();
        assert!(
            off.is_empty(),
            "{what}: {} samples are not the file's, the first {:?}",
            off.len(),
            &off[..off.len().min(6)]
        );
    }
}
