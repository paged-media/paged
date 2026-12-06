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

//! Engine ADR 1326 — the InDesign Server scripting conformance harness.
//!
//! Every case of `engine/core/corpus/ids-scripts` (a `case.toml`, its
//! script, its files, `recorded/indesign.json`) runs through a runner
//! ([`runner::Runner`]: here the adapter on the test host) and is compared
//! with InDesign's recording, dimension by dimension ([`compare`]); the
//! verdicts are held to `docs/reference/ids-conformance.json`
//! ([`ratchet`]). Recording needs InDesign
//! (`tooling/oracle/indesign/scripting/run-conformance.sh`); this replays
//! the committed recordings and needs none.
//!
//! ```sh
//! cargo nextest run -p paged-compat-ids-dom --test conformance
//! PAGED_IDS_CONFORMANCE_WRITE=1 cargo nextest run -p paged-compat-ids-dom --test conformance
//! ```
//!
//! The private lane runs the cases under `$PAGED_CORPUS_DIR/ids-scripts`
//! the same way, against the ratchet that folder holds:
//!
//! ```sh
//! PAGED_CORPUS_DIR=<corpus root> PAGED_REQUIRE_CORPUS=1 \
//!   cargo nextest run --profile corpus --run-ignored only -p paged-compat-ids-dom --test conformance
//! ```

mod case;
mod compare;
mod pdf;
mod ratchet;
mod runner;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use case::Case;
use compare::Verdict;
use paged_test_resources::Resource;
use ratchet::Verdicts;
use runner::{AdapterRunner, Runner};

/// `engine/core`.
fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn public_cases() -> PathBuf {
    engine().join("corpus/ids-scripts")
}

fn dump_state() -> PathBuf {
    public_cases().join("lib/dump-state.jsx")
}

/// `pdftoppm` on `PATH`, looked up without reporting (only a case that
/// needs it reports its absence).
fn pdftoppm() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|d| d.join("pdftoppm"))
        .find(|p| p.is_file())
}

/// Replay `cases`: the recording problems (missing or stale recordings)
/// and the verdicts.
fn replay(cases: &[Case], runner: &mut dyn Runner) -> (Vec<String>, Verdicts) {
    let tool = pdftoppm();
    let dump = dump_state();
    let mut problems = Vec::new();
    let mut verdicts = Verdicts::new();
    for case in cases {
        let rec = match case.recording() {
            Ok(r) => r,
            Err(e) => {
                problems.push(format!("{}: {e}", case.name));
                continue;
            }
        };
        if rec.schema != "paged.ids-conformance-recording/1" || rec.case != case.name {
            problems.push(format!(
                "{}: the recording is {} of case {}",
                case.name, rec.schema, rec.case
            ));
        }
        match case.inputs_hash(&dump) {
            Ok(h) if h == rec.inputs => {}
            Ok(_) => problems.push(format!(
                "{}: the case changed since it was recorded; re-record it \
                 (bash tooling/oracle/indesign/scripting/run-conformance.sh {})",
                case.name, case.name
            )),
            Err(e) => problems.push(format!("{}: {e}", case.name)),
        }
        let dims = match runner.run(case, &dump) {
            Ok(obs) => compare::compare(case, &rec, &obs, tool.as_deref()),
            Err(e) => compare::DIMENSIONS
                .iter()
                .map(|d| (*d, Verdict::Fail(format!("the runner failed: {e}"))))
                .collect::<BTreeMap<_, _>>(),
        };
        for (d, v) in &dims {
            if let Verdict::Unavailable(why) = v {
                paged_test_resources::unavailable(
                    Resource::Tools,
                    format_args!("{} / {d}: {why}", case.name),
                );
            }
        }
        verdicts.insert(case.name.clone(), (case.config.covers.clone(), dims));
    }
    (problems, verdicts)
}

/// Replay the cases under `root` and hold them to the ratchet at `path`.
fn hold(root: &Path, ratchet_path: &Path) {
    let cases = case::load_cases(root).expect("the cases load");
    assert!(!cases.is_empty(), "no case under {}", root.display());
    let mut runner = AdapterRunner {
        fonts: engine().join("corpus/fonts"),
    };
    let (problems, verdicts) = replay(&cases, &mut runner);
    println!("{}", ratchet::table(&verdicts));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
    if std::env::var("PAGED_IDS_CONFORMANCE_WRITE").as_deref() == Ok("1") {
        let unavailable: Vec<&String> = verdicts
            .iter()
            .filter(|(_, (_, d))| d.values().any(|v| matches!(v, Verdict::Unavailable(_))))
            .map(|(n, _)| n)
            .collect();
        assert!(
            unavailable.is_empty(),
            "the ratchet is written from a complete run; unavailable here: {unavailable:?}"
        );
        let json = ratchet::to_json(runner.name(), &verdicts);
        let text = serde_json::to_string_pretty(&json).expect("JSON") + "\n";
        std::fs::write(ratchet_path, text).expect("write the ratchet");
        println!("wrote {}", ratchet_path.display());
        return;
    }
    let problems = ratchet::check(ratchet_path, &verdicts);
    assert!(
        problems.is_empty(),
        "the conformance ratchet ({}):\n{}\n\nA rise is recorded with PAGED_IDS_CONFORMANCE_WRITE=1.",
        ratchet_path.display(),
        problems.join("\n")
    );
}

#[test]
fn the_public_cases_hold_their_ratchet() {
    hold(
        &public_cases(),
        &engine().join("docs/reference/ids-conformance.json"),
    );
}

#[test]
#[ignore = "corpus: ids-scripts"]
fn the_private_cases_hold_their_ratchet() {
    let Some(dir) = paged_test_resources::corpus("ids-scripts", &[]) else {
        return;
    };
    let cases = case::load_cases(&dir).expect("the private cases load");
    if cases.is_empty() {
        paged_test_resources::unavailable(
            Resource::Corpus,
            format_args!("{} holds no conformance case", dir.display()),
        );
        return;
    }
    hold(&dir, &dir.join("ids-conformance.json"));
}

#[test]
fn every_case_is_well_formed() {
    let cases = case::load_cases(&public_cases()).expect("the cases load");
    assert_eq!(cases.len(), 15, "the Phase 1 slice has 15 cases");
    for c in &cases {
        assert!(
            c.dir.join(&c.config.script).is_file(),
            "{}: no script",
            c.name
        );
        assert!(
            !c.config.description.is_empty(),
            "{}: no description",
            c.name
        );
        let names: Vec<_> = c
            .config
            .export
            .iter()
            .filter_map(|e| Path::new(&e.path).file_name())
            .collect();
        let mut unique = names.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(
            names.len(),
            unique.len(),
            "{}: exports share a file name",
            c.name
        );
        for m in &c.config.mount {
            assert!(
                c.dir.join(&m.from).exists(),
                "{}: no mount {}",
                c.name,
                m.from
            );
        }
    }
}

/// The PDF dimension: InDesign's reference against itself passes; paged's
/// own export of the template (the engine's PDF, not yet reachable from a
/// script) is measured against it, and its extra page fails the page
/// count. Needs `pdftoppm`: unavailable without it, never a pass.
#[test]
fn the_pdf_dimension_measures_pages() {
    use paged_host_api::{DocumentHost, ExportRequest, OpenOptions, PageRange, PdfSettings, VPath};
    let Some(tool) = paged_test_resources::tool("pdftoppm") else {
        return;
    };
    let cases = case::load_cases(&public_cases()).expect("the cases load");
    let export = cases
        .iter()
        .find(|c| c.name == "export-pdf")
        .expect("the export-pdf case");
    let reference = export.dir.join("recorded/page2.pdf");
    let policy = &export.config.pdf;
    let bytes = std::fs::read(&reference).expect("the reference PDF");
    assert_eq!(pdf::compare(&tool, &reference, &bytes, policy), Ok(None));

    let root = tempfile::tempdir().expect("a sandbox");
    export.layout(root.path()).expect("the job's folder");
    let paths = vec![engine().join("corpus/fonts/OpenSans.ttf")];
    let options = paged_canvas::CanvasOptions {
        font_registry: paged_canvas::font_registry_from_paths(&paths),
        ..Default::default()
    };
    let mut host = paged_host_api::TestHost::with_options(root.path(), options);
    let p = |s: &str| VPath::parse(s).expect("a sandbox path");
    let doc = host
        .open(&p("/input/basic.idml"), &OpenOptions::default())
        .expect("the template opens");
    let mut written = |pages, to: &str| {
        let request = ExportRequest::Pdf {
            settings: PdfSettings::Profile("standard".into()),
            pages,
            to: p(to),
        };
        host.export(doc, &request).expect("the engine exports");
        std::fs::read(root.path().join(to.trim_start_matches('/'))).expect("the PDF")
    };
    let page2 = written(PageRange::Span { first: 1, last: 1 }, "/page2.pdf");
    match pdf::compare(&tool, &reference, &page2, policy) {
        Ok(None) => println!("paged's page 2 is within the export-pdf thresholds"),
        Ok(Some(why)) => println!("paged's page 2: {why}"),
        Err(e) => panic!("{e}"),
    }
    let both = written(PageRange::All, "/both.pdf");
    let why = pdf::compare(&tool, &reference, &both, policy).expect("measured");
    assert_eq!(why.as_deref(), Some("2 page(s), InDesign 1"));
}
