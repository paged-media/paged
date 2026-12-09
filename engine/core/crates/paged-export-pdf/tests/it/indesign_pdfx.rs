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

//! Engine ADR 1336 — paged's PDF/X-1a against InDesign's own: the
//! paged-gen fixtures exported through InDesign's `[PDF/X-1a:2001]` preset
//! (`tooling/oracle/indesign/pdfx/run-pdfx.sh`) and through paged's
//! `print-x1a` settings, both drawn by poppler, compared page by page as
//! the fidelity gate compares.
//!
//! InDesign's PDFs embed Adobe's output-intent profile and are not
//! committed: the lane (`PAGED_INDESIGN_PDFX_DIR`, with the CMYK profile
//! they name) measures, and `PAGED_INDESIGN_PDFX_WRITE=1` records the
//! measurements and the digests in `tests/fixtures/pdfx-oracle/`. CI
//! replays the recording: the fixtures must still be the ones InDesign
//! exported, and every recorded page must meet the bar.

use std::collections::BTreeMap;

use paged_export_pdf::{
    export_pdf, ExportInkSettings, ExportInput, ExportOptions, ExportProfiles, FlattenText,
    FlattenerKind, FlattenerPreset, FlattenerSettings, PdfStandard,
};
use paged_test_resources::{unavailable, Resource};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::pdfx::{build_with, Built};
use super::pdfx_check::{check, Level};

/// The fixtures the comparison runs (run-pdfx.sh emits the same list).
const FIXTURES: &[&str] = &[
    "text",
    "strokes-fills",
    "gradients",
    "images",
    "placed-pdf",
    "swatches",
    "tints",
    "transparency",
    "effects",
    "transparency-targets",
    "feather-strokes",
    "rect-shadows",
    "line-shadows",
];

/// The resolution both PDFs are drawn at, as the fidelity gate draws them.
const DPI: u32 = 72;

fn recording_path() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/pdfx-oracle/indesign-x1a.json")
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The IDML paged-gen writes for `name`: what InDesign was given.
fn idml(name: &str) -> Vec<u8> {
    paged_gen::write_idml(&paged_gen::samples::build(name).expect("sample")).expect("emit")
}

/// The digests of the pictures paged-gen draws for `name` (engine ADR
/// 1375): InDesign placed them too.
fn link_digests(name: &str) -> Value {
    paged_gen::links::linked_files(name)
        .into_iter()
        .map(|(file, bytes)| (file.to_string(), Value::String(sha256(&bytes))))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// paged's export of `built` to `standard`: for PDF/X-1a the `print-x1a`
/// profile's flattener, the output intent InDesign's preset names.
fn export(built: &Built, profile: &[u8], standard: PdfStandard) -> Vec<u8> {
    let mut cmm = paged_color::IccCmm::new(Some(profile), paged_color::DisplaySetup::default());
    cmm.configure_export(Some(profile), paged_color::ExportPolicy::PreserveNumbers);
    export_pdf(ExportInput {
        doc: &built.doc,
        palette: &built.palette,
        fonts: Some(&built.fonts),
        cmm: &cmm,
        profiles: ExportProfiles {
            cmyk_working: Some(profile),
            output_intent: Some(profile),
            srgb: None,
        },
        inks: ExportInkSettings::default(),
        options: ExportOptions {
            standard,
            output_condition: Some("Coated FOGRA39".into()),
            flattener: Some(FlattenerSettings {
                kind: FlattenerKind::Vector,
                preset: FlattenerPreset::High,
                text: FlattenText::Live,
            }),
            ..Default::default()
        },
        doc_bleed: [0.0; 4],
        doc_slug: [0.0; 4],
    })
    .expect("export")
    .bytes
}

/// Every page of `pdf` drawn by poppler, its CMYK through `profile`.
fn pages(pdf: &[u8], profile: &std::path::Path, tag: &str) -> Vec<image::RgbImage> {
    let dir = std::env::temp_dir().join(format!("paged-pdfx-oracle-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    std::fs::write(dir.join("doc.pdf"), pdf).expect("write");
    let status = std::process::Command::new("pdftoppm")
        .args(["-r", &DPI.to_string(), "-png", "-defaultcmykprofile"])
        .arg(profile)
        .arg(dir.join("doc.pdf"))
        .arg(dir.join("p"))
        .stderr(std::process::Stdio::null())
        .status()
        .expect("pdftoppm");
    assert!(status.success());
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "png"))
        .collect();
    names.sort();
    let out = names
        .iter()
        .map(|p| image::open(p).expect("png").to_rgb8())
        .collect();
    let _ = std::fs::remove_dir_all(&dir);
    out
}

/// How far a PDF/X-1a page may read beyond paged's live page against
/// InDesign's live export and still count as no worse than it: about the
/// spread of two exports of one page through two PDF writers.
const AS_LIVE_MEAN_DE: f64 = 0.35;
const AS_LIVE_P99_DE: f64 = 3.0;
const AS_LIVE_SSIM: f64 = 0.01;

/// How many recorded pages are below both bars. A ratchet: it only
/// falls (engine ADRs 1336 and 1379 name them and why).
const BELOW: usize = 3;

/// A page's standing against InDesign: `meets` paged-fidelity's §13.2
/// criteria; `as-live`, it does not, but reads no worse than paged's live
/// PDF 1.7 of the page against InDesign's own live export (the difference
/// is paged's, not its PDF/X-1a's); `below` otherwise; `unreferenced`, it
/// does not meet §13.2 and the live reference has no such page.
fn standing(
    x1a: &paged_fidelity::FidelityReport,
    live: &paged_fidelity::FidelityReport,
) -> &'static str {
    if x1a.passes() {
        "meets"
    } else if x1a.mean_delta_e <= live.mean_delta_e + AS_LIVE_MEAN_DE
        && x1a.p99_delta_e <= live.p99_delta_e + AS_LIVE_P99_DE
        && x1a.ssim >= live.ssim - AS_LIVE_SSIM
    {
        "as-live"
    } else {
        "below"
    }
}

fn metrics(r: &paged_fidelity::FidelityReport) -> Value {
    json!({
        "mean_de": (r.mean_delta_e * 1000.0).round() / 1000.0,
        "p99_de": (r.p99_delta_e * 1000.0).round() / 1000.0,
        "ssim": (r.ssim * 10000.0).round() / 10000.0,
    })
}

/// The lane: measure paged's PDF/X-1a against InDesign's, beside paged's
/// live PDF 1.7 against InDesign's live export (the fidelity gate's
/// reference, `corpus/generated/<name>.pdf`), and record both.
#[test]
#[ignore = "lane: indesign-pdfx (PAGED_INDESIGN_PDFX_DIR)"]
fn indesign_pdfx_x1a_against_indesigns_own() {
    let Some(dir) = paged_test_resources::env_var(Resource::Corpus, "PAGED_INDESIGN_PDFX_DIR")
    else {
        return;
    };
    let Some(found) = paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR"))
    else {
        unavailable(Resource::Icc, "the CMYK profile InDesign's preset names");
        return;
    };
    if paged_test_resources::tool("pdftoppm").is_none() {
        return;
    }
    let profile_path = found.path().to_path_buf();
    let profile = std::fs::read(&profile_path).expect("profile");
    let generated = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/generated");
    let mut fixtures = Vec::new();
    let mut tally: BTreeMap<&str, usize> = BTreeMap::new();
    for name in FIXTURES {
        let theirs_bytes = std::fs::read(std::path::Path::new(&dir).join(format!("{name}.pdf")))
            .unwrap_or_else(|e| panic!("{name}.pdf in {dir}: {e}"));
        let reference = std::fs::read(generated.join(format!("{name}.pdf"))).expect("reference");
        let built = build_with(name, Some(&profile));
        let ours_bytes = export(&built, &profile, PdfStandard::PdfX1a);
        let live_bytes = export(&built, &profile, PdfStandard::Pdf17);
        let violations = check(&ours_bytes, Level::X1a2001);
        assert!(violations.is_empty(), "{name}: {violations:?}");
        // paged's PDFs beside InDesign's, to look at (never committed).
        let kept = std::path::Path::new(&dir).join("paged");
        std::fs::create_dir_all(&kept).expect("paged/");
        std::fs::write(kept.join(format!("{name}.pdf")), &ours_bytes).expect("keep");
        let theirs = pages(&theirs_bytes, &profile_path, &format!("{name}-id"));
        let ours = pages(&ours_bytes, &profile_path, &format!("{name}-paged"));
        let reference = pages(&reference, &profile_path, &format!("{name}-ref"));
        let live = pages(&live_bytes, &profile_path, &format!("{name}-live"));
        assert_eq!(theirs.len(), ours.len(), "{name}: page count");
        let mut rows = Vec::new();
        for (i, (t, o)) in theirs.iter().zip(&ours).enumerate() {
            let (x1a, _) = paged_fidelity::diff::compare_images(t, o).expect("same size");
            let base = match (reference.get(i), live.get(i)) {
                (Some(r), Some(l)) if r.dimensions() == l.dimensions() => {
                    paged_fidelity::diff::compare_images(r, l)
                        .ok()
                        .map(|(b, _)| b)
                }
                _ => None,
            };
            // A page the live reference does not cover (it predates the
            // fixture's later pages) has no baseline to stand against.
            let standing = match &base {
                Some(b) => standing(&x1a, b),
                None if x1a.passes() => "meets",
                None => "unreferenced",
            };
            *tally.entry(standing).or_default() += 1;
            let row = json!({
                "page": i + 1,
                "x1a": metrics(&x1a),
                "live": base.as_ref().map(metrics),
                "standing": standing,
            });
            println!("{name} page {}: {row}", i + 1);
            rows.push(row);
        }
        fixtures.push(json!({
            "name": name,
            "idml_sha256": sha256(&idml(name)),
            "links_sha256": link_digests(name),
            "indesign_pdf_sha256": sha256(&theirs_bytes),
            "paged_pdf_sha256": sha256(&ours_bytes),
            "pages": rows,
        }));
    }
    println!("standing: {tally:?}");
    if std::env::var("PAGED_INDESIGN_PDFX_WRITE").as_deref() == Ok("1") {
        let creator = String::from_utf8_lossy(
            &std::fs::read(std::path::Path::new(&dir).join("text.pdf")).unwrap_or_default(),
        )
        .split("/Creator(")
        .nth(1)
        .and_then(|s| s.split(')').next())
        .unwrap_or("Adobe InDesign")
        .to_string();
        let recording = json!({
            "produced_by": {
                "app": creator,
                "preset": "[PDF/X-1a:2001]",
                "runner": "tooling/oracle/indesign/pdfx/run-pdfx.sh",
                "compared_at_dpi": DPI,
                "output_intent_sha256": sha256(&profile),
            },
            "paged": {
                "standard": "pdfx1a",
                "flattener": "vector",
                "flattener_preset": "high",
            },
            "live_reference": "corpus/generated/<name>.pdf against paged's PDF 1.7",
            "fixtures": fixtures,
        });
        let path = recording_path();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            &path,
            serde_json::to_string_pretty(&recording).unwrap() + "\n",
        )
        .unwrap();
    }
}

/// The recording, replayed: the fixtures are still the ones InDesign
/// exported (a moved fixture is reported stale, and fails under
/// `PAGED_LANE_REQUIRE_FRESH=1`), and no more pages than [`BELOW`] are
/// below both bars.
#[test]
fn the_indesign_pdfx_recording_is_current() {
    let text = std::fs::read_to_string(recording_path()).expect("the recording is committed");
    let recording: Value = serde_json::from_str(&text).expect("json");
    let fixtures = recording["fixtures"].as_array().expect("fixtures");
    let names: Vec<&str> = fixtures.iter().filter_map(|f| f["name"].as_str()).collect();
    assert_eq!(names, FIXTURES, "the recording covers the fixtures");
    let mut stale = Vec::new();
    let mut tally: BTreeMap<String, usize> = BTreeMap::new();
    for f in fixtures {
        let name = f["name"].as_str().unwrap();
        if f["idml_sha256"].as_str() != Some(sha256(&idml(name)).as_str())
            || f["links_sha256"] != link_digests(name)
        {
            stale.push(name);
        }
        let pages = f["pages"].as_array().expect("pages");
        assert!(!pages.is_empty(), "{name}: no pages");
        for p in pages {
            let standing = p["standing"].as_str().expect("standing").to_string();
            *tally.entry(standing).or_default() += 1;
        }
    }
    if !stale.is_empty() {
        let message = format!(
            "the InDesign PDF/X-1a recording is STALE for {stale:?}: re-record with \
             tooling/oracle/indesign/pdfx/run-pdfx.sh"
        );
        assert!(
            std::env::var("PAGED_LANE_REQUIRE_FRESH").as_deref() != Ok("1"),
            "{message}"
        );
        println!("{message}");
    }
    let below = tally.get("below").copied().unwrap_or(0);
    println!("pages against InDesign's PDF/X-1a: {tally:?}");
    assert!(
        below <= BELOW,
        "{below} pages are below both bars (the ratchet allows {BELOW}): {tally:?}"
    );
}
