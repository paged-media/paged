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

//! Engine ADR 1378 — paged's JPEG export against InDesign's, pixel by
//! pixel: one script (`tooling/oracle/indesign/pdfx/export-jpeg.jsx`)
//! exports every page of the presets lane's documents at 72, 150 and
//! 300 ppi in InDesign (`run-jpeg.sh`) and in the adapter, and each pair of
//! images is compared as the fidelity gate compares (ΔE2000 and SSIM over
//! the decoded RGB).
//!
//! The images are not committed: the lane (`PAGED_INDESIGN_JPEG_DIR`)
//! measures and `PAGED_INDESIGN_JPEG_WRITE=1` records the measurements and
//! the digests in `tests/fixtures/jpeg-oracle.json`. CI replays the
//! recording: every image of every resolution is there, and no more than
//! [`BELOW`] miss the bar.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{run, Origin};
use paged_test_resources::Resource;
use serde_json::{json, Value};

use crate::harness::case::Kind;
use crate::harness::engine;
use crate::harness::runner::request;
use crate::presets::{host_with_inputs, input_digests, metrics, sha256, DOCUMENTS};

/// The resolutions, ppi (run-jpeg.sh names the same).
const PPIS: &[u32] = &[72, 150, 300];

/// How many recorded images miss paged-fidelity's bar, of 84: the first
/// recording's count. A ratchet: it only falls (engine ADR 1378 names them
/// and why).
const BELOW: usize = 30;

fn recording_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/jpeg-oracle.json")
}

fn ppi_arg() -> String {
    PPIS.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join("|")
}

/// `<doc>-<ppi>-<page>` of a file the script wrote.
fn parse_stem(name: &str) -> Option<(String, u32, u32)> {
    let stem = name.strip_suffix(".jpg")?;
    let mut parts = stem.rsplitn(3, '-');
    let page = parts.next()?.parse().ok()?;
    let ppi = parts.next()?.parse().ok()?;
    Some((parts.next()?.to_string(), ppi, page))
}

/// The JPEGs in `dir`, by `(document, ppi, page)`.
fn jpegs(dir: &Path) -> BTreeMap<(String, u32, u32), PathBuf> {
    std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .filter_map(|e| {
                    let name = e.file_name().to_str()?.to_string();
                    Some((parse_stem(&name)?, e.path()))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// paged's images: the oracle's script on paged's application host.
fn export_in_paged(root: &Path) -> PathBuf {
    let mut host = host_with_inputs(root);
    let script = engine().join("../../tooling/oracle/indesign/pdfx/export-jpeg.jsx");
    let mut req = request(
        std::fs::read_to_string(script).expect("export-jpeg.jsx"),
        Origin::Text,
        vec![
            ("dir".into(), "/work/idml".into()),
            ("out".into(), "/work/paged".into()),
            ("docs".into(), DOCUMENTS.join("|")),
            ("ppis".into(), ppi_arg()),
        ],
        Kind::Extendscript,
    );
    req.budget.wall_clock_ms = None;
    let out = run(&mut host, req);
    assert!(out.error.is_none(), "the script failed: {:?}", out.error);
    root.join("work/paged")
}

/// The lane: run the oracle's script in paged, compare every image with
/// InDesign's, and record.
#[test]
#[ignore = "lane: indesign-jpeg (PAGED_INDESIGN_JPEG_DIR)"]
fn jpeg_against_indesigns_own() {
    let Some(dir) = paged_test_resources::env_var(Resource::Corpus, "PAGED_INDESIGN_JPEG_DIR")
    else {
        return;
    };
    let root = tempfile::tempdir().unwrap();
    let ours = jpegs(&export_in_paged(root.path()));
    let theirs = jpegs(&Path::new(&dir).join("indesign"));
    assert!(!theirs.is_empty(), "no InDesign JPEG under {dir}/indesign");
    // paged's images beside InDesign's, to look at (never committed either).
    let kept = Path::new(&dir).join("paged");
    std::fs::create_dir_all(&kept).unwrap();
    let mut rows = Vec::new();
    let mut tally: BTreeMap<&str, usize> = BTreeMap::new();
    for (key, t) in &theirs {
        let (doc, ppi, page) = key;
        let Some(o) = ours.get(key) else {
            panic!("paged wrote no {doc}-{ppi}-{page}.jpg");
        };
        std::fs::copy(o, kept.join(o.file_name().unwrap())).unwrap();
        let mut row = json!({
            "document": doc,
            "ppi": ppi,
            "page": page,
            "indesign_sha256": sha256(&std::fs::read(t).unwrap()),
            "paged_sha256": sha256(&std::fs::read(o).unwrap()),
        });
        match paged_fidelity::diff::compare_pngs(t, o) {
            Ok((r, _)) => {
                let standing = if r.passes() { "meets" } else { "below" };
                *tally.entry(standing).or_default() += 1;
                row["size"] = json!([r.width, r.height]);
                row["metrics"] = metrics(&r);
                row["standing"] = json!(standing);
            }
            Err(e) => {
                *tally.entry("size").or_default() += 1;
                row["standing"] = json!("size");
                row["why"] = json!(e.to_string());
            }
        }
        println!("{doc}-{ppi}-{page}: {row}");
        rows.push(row);
    }
    let extra: Vec<_> = ours.keys().filter(|k| !theirs.contains_key(*k)).collect();
    assert!(
        extra.is_empty(),
        "paged wrote images InDesign did not: {extra:?}"
    );
    println!("standing: {tally:?}");
    if std::env::var("PAGED_INDESIGN_JPEG_WRITE").as_deref() == Ok("1") {
        let recording = json!({
            "produced_by": {
                "runner": "tooling/oracle/indesign/pdfx/run-jpeg.sh",
                "script": "tooling/oracle/indesign/pdfx/export-jpeg.jsx",
                "ppis": PPIS,
            },
            "inputs": input_digests(),
            "summary": summary(&rows),
            "images": rows,
        });
        std::fs::write(
            recording_path(),
            serde_json::to_string_pretty(&recording).unwrap() + "\n",
        )
        .unwrap();
    }
}

/// Per resolution: the images, how many meet the bar, the mean of their
/// mean ΔE2000 and the largest p99.
fn summary(rows: &[Value]) -> Value {
    let mut out = serde_json::Map::new();
    for ppi in PPIS {
        let at: Vec<&Value> = rows.iter().filter(|r| r["ppi"] == json!(ppi)).collect();
        let means: Vec<f64> = at
            .iter()
            .filter_map(|r| r["metrics"]["mean_de"].as_f64())
            .collect();
        let p99 = at
            .iter()
            .filter_map(|r| r["metrics"]["p99_de"].as_f64())
            .fold(0.0_f64, f64::max);
        let mean = means.iter().sum::<f64>() / means.len().max(1) as f64;
        out.insert(
            ppi.to_string(),
            json!({
                "images": at.len(),
                "meets": at.iter().filter(|r| r["standing"] == "meets").count(),
                "mean_de": (mean * 1000.0).round() / 1000.0,
                "max_p99_de": (p99 * 1000.0).round() / 1000.0,
            }),
        );
    }
    Value::Object(out)
}

/// The recording, replayed: the inputs are still the ones InDesign
/// exported, every resolution has its images, and no more than [`BELOW`]
/// miss the bar.
#[test]
fn the_jpeg_recording_is_current() {
    let text = std::fs::read_to_string(recording_path()).expect("the recording is committed");
    let recording: Value = serde_json::from_str(&text).expect("json");
    let images = recording["images"].as_array().expect("images");
    let stale: Vec<String> = input_digests()
        .into_iter()
        .filter(|(n, d)| recording["inputs"][n].as_str() != Some(d.as_str()))
        .map(|(n, _)| n)
        .collect();
    if !stale.is_empty() {
        let message = format!(
            "the InDesign JPEG recording is STALE for {stale:?}: re-record with \
             tooling/oracle/indesign/pdfx/run-jpeg.sh"
        );
        assert!(
            std::env::var("PAGED_LANE_REQUIRE_FRESH").as_deref() != Ok("1"),
            "{message}"
        );
        println!("{message}");
    }
    for doc in DOCUMENTS {
        let counts: Vec<usize> = PPIS
            .iter()
            .map(|ppi| {
                images
                    .iter()
                    .filter(|r| r["document"] == *doc && r["ppi"] == json!(ppi))
                    .count()
            })
            .collect();
        assert!(
            counts[0] > 0 && counts.iter().all(|c| *c == counts[0]),
            "{doc}: every resolution has every page ({counts:?})"
        );
    }
    assert_eq!(
        recording["summary"],
        summary(images),
        "the summary is the images'"
    );
    let below = images.iter().filter(|r| r["standing"] != "meets").count();
    println!("JPEG images against InDesign's: {}", recording["summary"]);
    assert!(
        below <= BELOW,
        "{below} images miss the bar (the ratchet allows {BELOW})"
    );
}
