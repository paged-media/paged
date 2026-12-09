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

//! Engine ADR 1359 — paged's export through each of InDesign's six
//! built-in PDF presets against InDesign's own: one script
//! (`tooling/oracle/indesign/pdfx/export-presets.jsx`) exports three
//! documents through every preset in InDesign (`run-presets.sh`) and in
//! the adapter; both PDFs are drawn by poppler and compared page by page as
//! the fidelity gate compares, and their metadata (version, PDF/X key,
//! output condition, tagging, the trim box, the pictures' filters) side by
//! side.
//!
//! The PDF/X exports embed Adobe's output-intent profile and are not
//! committed: the lane (`PAGED_INDESIGN_PRESETS_DIR`) measures and
//! `PAGED_INDESIGN_PRESETS_WRITE=1` records the measurements, the metadata
//! and the digests in `tests/fixtures/presets-oracle.json`. CI replays the
//! recording: every metadata field the presets set agrees, and no more
//! pages than [`BELOW`] miss the bar.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

use paged_compat_ids_dom::{run, Origin};
use paged_host_api::VPath;
use paged_test_resources::{unavailable, Resource};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::harness::case::Kind;
use crate::harness::engine;
use crate::harness::runner::request;

/// The presets, by key and by the names the recording host's (German)
/// InDesign gives them; run-presets.sh names the same.
const PRESETS: &[(&str, &str)] = &[
    ("hqp", "[Qualitativ hochwertiger Druck]"),
    ("press", "[Druckausgabequalität]"),
    ("small", "[Kleinste Dateigröße]"),
    ("x1a", "[PDF/X-1a:2001]"),
    ("x3", "[PDF/X-3:2002]"),
    ("x4", "[PDF/X-4:2008]"),
];

/// The documents (run-presets.sh puts the same into `idml/`).
pub(crate) const DOCUMENTS: &[&str] = &["basic", "transparency", "images"];

const DPI: u32 = 72;

/// How many recorded pages miss paged-fidelity's bar, of 168: none since
/// engine ADR 1377 (ADR 1359 named the ones that did). A ratchet at its
/// floor.
const BELOW: usize = 0;

/// The metadata fields a preset sets, which paged's PDF must share with
/// InDesign's.
const AGREE: &[&str] = &["pages", "pdfx", "output_condition", "trim_box", "tagged"];

fn recording_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/presets-oracle.json")
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn preset_arg() -> String {
    PRESETS
        .iter()
        .map(|(k, n)| format!("{k}={n}"))
        .collect::<Vec<_>>()
        .join("|")
}

/// The documents' bytes as the comparison gives them (the template and
/// paged-gen's fixtures), digested to tell a moved input.
pub(crate) fn inputs() -> Vec<(String, Vec<u8>)> {
    let mut out = vec![(
        "basic".to_string(),
        std::fs::read(engine().join("corpus/ids-scripts/templates/basic.idml")).expect("basic"),
    )];
    for name in &DOCUMENTS[1..] {
        let sample = paged_gen::samples::build(name).expect("sample");
        out.push((
            name.to_string(),
            paged_gen::write_idml(&sample).expect("emit"),
        ));
    }
    out
}

/// The inputs' digests: the documents, and the pictures paged-gen draws for
/// them as `<document>/<file>` (engine ADR 1375).
pub(crate) fn input_digests() -> BTreeMap<String, String> {
    let mut out: BTreeMap<String, String> =
        inputs().into_iter().map(|(n, b)| (n, sha256(&b))).collect();
    for name in &DOCUMENTS[1..] {
        for (file, bytes) in paged_gen::links::linked_files(name) {
            out.insert(format!("{name}/{file}"), sha256(&bytes));
        }
    }
    out
}

/// paged's application host over `root`, the documents and the pictures
/// they place at `/work/idml`.
pub(crate) fn host_with_inputs(root: &Path) -> paged_host::App {
    let idml = root.join("work/idml");
    std::fs::create_dir_all(&idml).unwrap();
    for (name, bytes) in inputs() {
        std::fs::write(idml.join(format!("{name}.idml")), bytes).unwrap();
    }
    std::fs::copy(
        engine().join("corpus/generated-fixtures/checker-128.png"),
        idml.join("checker-128.png"),
    )
    .unwrap();
    // The pictures paged-gen draws for its documents (engine ADR 1375).
    for name in &DOCUMENTS[1..] {
        for (file, bytes) in paged_gen::links::linked_files(name) {
            std::fs::write(idml.join(file), bytes).unwrap();
        }
    }
    let fonts = engine().join("corpus/fonts");
    paged_host::App::new(paged_host::AppOptions {
        mounts: vec![paged_host::Mount {
            at: VPath::root(),
            dir: root.to_path_buf(),
            writable: true,
        }],
        assets: paged_host::OpenOptions {
            fonts: vec![fonts.join("OpenSans.ttf"), fonts.join("Inter.ttf")],
            ..paged_host::OpenOptions::default()
        },
        notices: paged_host::NoticeSink::Keep,
        console: paged_host::ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

/// paged's exports: the oracle's script on paged's application host.
fn export_in_paged(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut host = host_with_inputs(root);
    let script = engine().join("../../tooling/oracle/indesign/pdfx/export-presets.jsx");
    let mut req = request(
        std::fs::read_to_string(script).expect("export-presets.jsx"),
        Origin::Text,
        vec![
            ("dir".into(), "/work/idml".into()),
            ("out".into(), "/work/paged".into()),
            ("docs".into(), DOCUMENTS.join("|")),
            ("presets".into(), preset_arg()),
        ],
        Kind::Extendscript,
    );
    // Eighteen exports outlast a server job's minute.
    req.budget.wall_clock_ms = None;
    let out = run(&mut host, req);
    assert!(out.error.is_none(), "the script failed: {:?}", out.error);
    println!("paged: {:?}", out.result);
    let mut pdfs = BTreeMap::new();
    for doc in DOCUMENTS {
        for (key, _) in PRESETS {
            let stem = format!("{doc}-{key}");
            if let Ok(bytes) = std::fs::read(root.join(format!("work/paged/{stem}.pdf"))) {
                pdfs.insert(stem, bytes);
            }
        }
    }
    pdfs
}

/// Every page of `pdf` drawn by poppler, CMYK through `profile`.
fn pages(pdf: &[u8], profile: &Path, dir: &Path, tag: &str) -> Vec<PathBuf> {
    let file = dir.join(format!("{tag}.pdf"));
    std::fs::write(&file, pdf).unwrap();
    let status = Command::new("pdftoppm")
        .args(["-r", &DPI.to_string(), "-png", "-defaultcmykprofile"])
        .arg(profile)
        .arg(&file)
        .arg(dir.join(tag))
        .stderr(std::process::Stdio::null())
        .status()
        .expect("pdftoppm");
    assert!(status.success(), "pdftoppm: {tag}");
    let mut names: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(&format!("{tag}-")) && n.ends_with(".png"))
        })
        .collect();
    names.sort();
    names
}

fn name_of(o: &lopdf::Object) -> Option<String> {
    o.as_name()
        .ok()
        .map(|n| String::from_utf8_lossy(n).into_owned())
}

fn text_of(o: &lopdf::Object) -> Option<String> {
    match o {
        lopdf::Object::String(s, _) => Some(String::from_utf8_lossy(s).into_owned()),
        _ => None,
    }
}

/// What a PDF says of itself that a preset sets.
fn metadata(pdf: &[u8]) -> Value {
    let doc = lopdf::Document::load_mem(pdf).expect("a PDF");
    let deref = |o: &lopdf::Object| -> lopdf::Object {
        match o {
            lopdf::Object::Reference(id) => {
                doc.get_object(*id).cloned().unwrap_or(lopdf::Object::Null)
            }
            other => other.clone(),
        }
    };
    let catalog = doc.catalog().ok();
    let info = doc
        .trailer
        .get(b"Info")
        .ok()
        .map(deref)
        .and_then(|o| o.as_dict().ok().cloned());
    let pdfx = info
        .as_ref()
        .and_then(|i| i.get(b"GTS_PDFXVersion").ok())
        .and_then(text_of);
    let output_condition = catalog
        .and_then(|c| c.get(b"OutputIntents").ok())
        .map(deref)
        .and_then(|o| o.as_array().ok().cloned())
        .and_then(|a| a.first().map(deref))
        .and_then(|o| o.as_dict().ok().cloned())
        .and_then(|d| d.get(b"OutputConditionIdentifier").ok().and_then(text_of));
    let tagged = catalog
        .and_then(|c| c.get(b"MarkInfo").ok())
        .map(deref)
        .and_then(|o| o.as_dict().ok().cloned())
        .and_then(|d| d.get(b"Marked").ok().and_then(|m| m.as_bool().ok()))
        .unwrap_or(false);
    let first = doc.get_pages().into_values().next();
    let size = |key: &[u8]| -> Option<Value> {
        let page = doc.get_dictionary(first?).ok()?;
        let b = page.get(key).ok().map(deref)?;
        let n: Vec<f64> = b
            .as_array()
            .ok()?
            .iter()
            .filter_map(|v| {
                v.as_float()
                    .ok()
                    .map(f64::from)
                    .or(v.as_i64().ok().map(|i| i as f64))
            })
            .collect();
        let [x0, y0, x1, y1] = n[..] else { return None };
        Some(json!([
            ((x1 - x0) * 10.0).round() / 10.0,
            ((y1 - y0) * 10.0).round() / 10.0
        ]))
    };
    let mut filters = std::collections::BTreeSet::new();
    for o in doc.objects.values() {
        if let lopdf::Object::Stream(s) = o {
            if s.dict.get(b"Subtype").ok().and_then(name_of).as_deref() == Some("Image") {
                let f = match s.dict.get(b"Filter").ok().map(deref) {
                    Some(lopdf::Object::Array(a)) => {
                        a.iter().filter_map(name_of).collect::<Vec<_>>().join("+")
                    }
                    Some(o) => name_of(&o).unwrap_or_default(),
                    None => "none".into(),
                };
                filters.insert(f);
            }
        }
    }
    json!({
        "version": doc.version,
        "pages": doc.get_pages().len(),
        "pdfx": pdfx,
        "output_condition": output_condition,
        "tagged": tagged,
        "media_box": size(b"MediaBox"),
        "trim_box": size(b"TrimBox").or_else(|| size(b"MediaBox")),
        "image_filters": filters.into_iter().collect::<Vec<_>>(),
    })
}

pub(crate) fn metrics(r: &paged_fidelity::FidelityReport) -> Value {
    json!({
        "mean_de": (r.mean_delta_e * 1000.0).round() / 1000.0,
        "p99_de": (r.p99_delta_e * 1000.0).round() / 1000.0,
        "ssim": (r.ssim * 10000.0).round() / 10000.0,
    })
}

/// The lane: run the oracle's script in paged, compare every export with
/// InDesign's, and record.
#[test]
#[ignore = "lane: indesign-presets (PAGED_INDESIGN_PRESETS_DIR)"]
fn presets_against_indesigns_own() {
    let Some(dir) = paged_test_resources::env_var(Resource::Corpus, "PAGED_INDESIGN_PRESETS_DIR")
    else {
        return;
    };
    let Some(found) = paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR"))
    else {
        unavailable(
            Resource::Icc,
            "the CMYK profile InDesign's PDF/X presets name",
        );
        return;
    };
    if paged_test_resources::tool("pdftoppm").is_none() {
        return;
    }
    let profile = found.path().to_path_buf();
    // paged's host takes the output intent the PDF/X presets need from here.
    std::env::set_var("PAGED_CMYK_PROFILE", &profile);
    let root = tempfile::tempdir().unwrap();
    let ours = export_in_paged(root.path());
    // paged's PDFs beside InDesign's, to look at (never committed either).
    let kept = Path::new(&dir).join("paged");
    std::fs::create_dir_all(&kept).unwrap();
    for (stem, bytes) in &ours {
        std::fs::write(kept.join(format!("{stem}.pdf")), bytes).unwrap();
    }
    let scratch = tempfile::tempdir().unwrap();
    let mut rows = Vec::new();
    let mut tally: BTreeMap<&str, usize> = BTreeMap::new();
    let inputs = input_digests();
    for doc in DOCUMENTS {
        for (key, name) in PRESETS {
            let stem = format!("{doc}-{key}");
            let theirs = std::fs::read(Path::new(&dir).join(format!("indesign/{stem}.pdf")))
                .unwrap_or_else(|e| panic!("{stem}.pdf: {e}"));
            let Some(mine) = ours.get(&stem) else {
                panic!("paged wrote no {stem}.pdf");
            };
            let a = pages(&theirs, &profile, scratch.path(), &format!("{stem}-id"));
            let b = pages(mine, &profile, scratch.path(), &format!("{stem}-paged"));
            let mut page_rows = Vec::new();
            for (i, (t, o)) in a.iter().zip(&b).enumerate() {
                let row = match paged_fidelity::diff::compare_pngs(t, o) {
                    Ok((r, _)) => {
                        let standing = if r.passes() { "meets" } else { "below" };
                        *tally.entry(standing).or_default() += 1;
                        json!({ "page": i + 1, "metrics": metrics(&r), "standing": standing })
                    }
                    Err(e) => {
                        *tally.entry("size").or_default() += 1;
                        json!({ "page": i + 1, "standing": "size", "why": e.to_string() })
                    }
                };
                println!("{stem} page {}: {row}", i + 1);
                page_rows.push(row);
            }
            rows.push(json!({
                "document": doc,
                "preset": key,
                "name": name,
                "indesign_pdf_sha256": sha256(&theirs),
                "paged_pdf_sha256": sha256(mine),
                "indesign": metadata(&theirs),
                "paged": metadata(mine),
                "pages": page_rows,
            }));
        }
    }
    println!("standing: {tally:?}");
    if std::env::var("PAGED_INDESIGN_PRESETS_WRITE").as_deref() == Ok("1") {
        let recording = json!({
            "produced_by": {
                "runner": "tooling/oracle/indesign/pdfx/run-presets.sh",
                "script": "tooling/oracle/indesign/pdfx/export-presets.jsx",
                "compared_at_dpi": DPI,
                "output_intent_sha256": sha256(&std::fs::read(&profile).unwrap()),
            },
            "inputs": inputs,
            "exports": rows,
        });
        std::fs::write(
            recording_path(),
            serde_json::to_string_pretty(&recording).unwrap() + "\n",
        )
        .unwrap();
    }
}

/// The recording, replayed: the inputs are still the ones InDesign
/// exported, every preset's metadata agrees with InDesign's, and no more
/// pages than [`BELOW`] miss the bar.
#[test]
fn the_presets_recording_is_current() {
    let text = std::fs::read_to_string(recording_path()).expect("the recording is committed");
    let recording: Value = serde_json::from_str(&text).expect("json");
    let exports = recording["exports"].as_array().expect("exports");
    assert_eq!(exports.len(), DOCUMENTS.len() * PRESETS.len());
    let stale: Vec<String> = input_digests()
        .into_iter()
        .filter(|(n, d)| recording["inputs"][n].as_str() != Some(d.as_str()))
        .map(|(n, _)| n)
        .collect();
    if !stale.is_empty() {
        let message = format!(
            "the InDesign presets recording is STALE for {stale:?}: re-record with \
             tooling/oracle/indesign/pdfx/run-presets.sh"
        );
        assert!(
            std::env::var("PAGED_LANE_REQUIRE_FRESH").as_deref() != Ok("1"),
            "{message}"
        );
        println!("{message}");
    }
    let mut tally: BTreeMap<String, usize> = BTreeMap::new();
    for e in exports {
        let what = format!("{}-{}", e["document"], e["preset"]);
        for field in AGREE {
            // Plain PDFs carry no output intent on either side (engine ADR 1377).
            assert_eq!(
                e["paged"][field], e["indesign"][field],
                "{what}: {field} differs from InDesign's"
            );
        }
        for p in e["pages"].as_array().expect("pages") {
            let standing = p["standing"].as_str().expect("standing").to_string();
            *tally.entry(standing).or_default() += 1;
        }
    }
    let below: usize = tally
        .iter()
        .filter(|(k, _)| k.as_str() != "meets")
        .map(|(_, n)| n)
        .sum();
    println!("pages against InDesign's presets: {tally:?}");
    assert_eq!(
        below, BELOW,
        "pages that miss the bar (the ratchet is at {BELOW}, where it stays): {tally:?}"
    );
}
