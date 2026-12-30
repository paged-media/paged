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

//! The lighting publication fixture (`modules/data/conformance/publication/
//! lighting`, its README), held headless: its template is authored by its
//! own `author.js` and filled by `paged data apply` from `rows-v1.csv` and
//! `rows-v2.csv`.
//!
//! These tests CHARACTERISE today's behaviour: they pass on today's code.
//! Where today's behaviour is the defect the programme removes, the correct
//! behaviour is an ignored test naming the phase that fixes it, beside the
//! test that pins what happens now.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::Value;

fn paged(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(args)
        .output()
        .unwrap()
}

fn ok(out: Output) -> String {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

fn s(p: &Path) -> &str {
    p.to_str().unwrap()
}

/// The fixture's folder.
fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/publication/lighting")
}

/// One of the fixture's files.
fn file(name: &str) -> PathBuf {
    let p = fixture().join(name);
    assert!(p.is_file(), "the fixture has no {}", p.display());
    p
}

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("paged-publication-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// The fixture's template, authored as its README says.
fn template(dir: &Path) -> PathBuf {
    let blank = dir.join("blank.paged");
    ok(paged(&["new", "--size", "a5", "--out", s(&blank)]));
    let doc = dir.join("template.paged");
    ok(paged(&[
        "script",
        s(&blank),
        s(&file("author.js")),
        "-o",
        s(&doc),
    ]));
    doc
}

/// `paged data apply DOC --source products=CSV [--record N] -o OUT --json`:
/// the run and its report. `csv` is one of the fixture's files.
fn apply(doc: &Path, csv: &str, record: Option<usize>, out: &Path) -> (Output, Value) {
    let n = record.map(|r| r.to_string());
    let mut extra = Vec::new();
    if let Some(n) = &n {
        extra.extend(["--record", n.as_str()]);
    }
    apply_source(doc, &file(csv), &extra, out)
}

/// `paged data apply DOC --source products=SOURCE EXTRA… -o OUT --json`: the
/// run and its report (printed whether or not the run succeeds).
fn apply_source(doc: &Path, source: &Path, extra: &[&str], out: &Path) -> (Output, Value) {
    let source = format!("products={}", s(source));
    let mut args = vec!["data", "apply", s(doc), "--source", source.as_str()];
    args.extend(extra);
    args.extend(["-o", s(out), "--json"]);
    let run = paged(&args);
    let report = serde_json::from_slice(&run.stdout).unwrap_or_else(|e| {
        panic!(
            "no JSON report ({e}): {}",
            String::from_utf8_lossy(&run.stderr)
        )
    });
    (run, report)
}

/// The report's row for one binding.
fn row<'a>(report: &'a Value, binding: &str) -> &'a Value {
    report["applied"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["binding"] == binding)
        .unwrap_or_else(|| panic!("no row for {binding}: {report:#}"))
}

/// `paged data bindings DOC --json`'s row for one binding.
fn bound(doc: &Path, binding: &str) -> Value {
    let report: Value =
        serde_json::from_str(&ok(paged(&["data", "bindings", s(doc), "--json"]))).unwrap();
    report["bindings"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["id"] == binding)
        .cloned()
        .unwrap_or_else(|| panic!("no binding {binding}: {report:#}"))
}

/// The fixture's template with its query declaring `key: ["sku"]`.
fn template_with_key(dir: &Path) -> PathBuf {
    let author = std::fs::read_to_string(file("author.js")).unwrap();
    let shape = "shape: { shape: \"recordStream\" },";
    assert_eq!(author.matches(shape).count(), 1, "author.js's query moved");
    let keyed = dir.join("author-keyed.js");
    std::fs::write(
        &keyed,
        author.replace(shape, &format!("{shape}\n    key: [\"sku\"],")),
    )
    .unwrap();
    let blank = dir.join("blank.paged");
    ok(paged(&["new", "--size", "a5", "--out", s(&blank)]));
    let doc = dir.join("template-keyed.paged");
    ok(paged(&["script", s(&blank), s(&keyed), "-o", s(&doc)]));
    doc
}

/// The v1 rows with `edit` applied to their lines, as a file in `dir`.
fn v1_edited(dir: &Path, name: &str, edit: impl Fn(Vec<String>) -> Vec<String>) -> PathBuf {
    let lines = std::fs::read_to_string(file("rows-v1.csv"))
        .unwrap()
        .lines()
        .map(str::to_string)
        .collect();
    let path = dir.join(name);
    std::fs::write(&path, edit(lines).join("\n") + "\n").unwrap();
    path
}

/// What one binding of an apply wrote: its outcome and its value.
fn written<'a>(report: &'a Value, binding: &str) -> (&'a str, &'a str) {
    let row = report["applied"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["binding"] == binding)
        .unwrap_or_else(|| panic!("no row for {binding}: {report:#}"));
    (
        row["outcome"].as_str().unwrap_or_default(),
        row["value"].as_str().unwrap_or_default(),
    )
}

/// The card's two slots as the apply wrote them, each `written`.
fn slots(report: &Value) -> (String, String) {
    let (title_outcome, title) = written(report, "title");
    let (price_outcome, price) = written(report, "price");
    assert_eq!(title_outcome, "written", "{report:#}");
    assert_eq!(price_outcome, "written", "{report:#}");
    (title.to_string(), price.to_string())
}

/// A card's expected `(title, price)`.
fn pair(title: &str, price: &str) -> (String, String) {
    (title.to_string(), price.to_string())
}

/// Every string under the key `key`, anywhere in `v`.
fn strings_at(v: &Value, key: &str, out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                match x {
                    Value::String(t) if k == key => out.push(t.clone()),
                    _ => strings_at(x, key, out),
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|x| strings_at(x, key, out)),
        _ => {}
    }
}

/// The text of the frame whose label carries `oid`, as the document holds
/// it (the story's runs, the text variable instance's included).
fn frame_text(doc: &Path, oid: &str) -> String {
    let selector = format!(r#"textFrame[label.x-paged:media.paged.data*="{oid}"]"#);
    let frames = ok(paged(&["query", s(doc), selector.as_str()]));
    let frame = frames.lines().next().unwrap_or_else(|| {
        panic!("no frame carries {oid} in {}", doc.display());
    });
    let geometry: Value =
        serde_json::from_str(&ok(paged(&["read", "element-geometry", s(doc), frame]))).unwrap();
    let mut stories = Vec::new();
    strings_at(&geometry, "storyId", &mut stories);
    let story = stories
        .first()
        .unwrap_or_else(|| panic!("{frame} has no story: {geometry:#}"));
    let content: Value = serde_json::from_str(&ok(paged(&[
        "read",
        "story-content",
        s(doc),
        story.as_str(),
    ])))
    .unwrap();
    let mut runs = Vec::new();
    strings_at(&content, "text", &mut runs);
    runs.concat()
}

/// The title frame's and the price frame's oids (`author.js`).
const TITLE: &str = "pd-0000a101";
const PRICE: &str = "pd-0000a102";

/// The `text.overset` findings `paged preflight` reports.
fn oversets(doc: &Path) -> usize {
    let out = paged(&["preflight", s(doc), "--json"]);
    let report: Value = serde_json::from_slice(&out.stdout).unwrap_or_else(|e| {
        panic!(
            "no preflight report ({e}): {}",
            String::from_utf8_lossy(&out.stderr)
        )
    });
    report["findings"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|f| f["rule"] == "text.overset")
        .count()
}

#[test]
fn the_template_binds_title_and_price_over_the_lighting_query__feat__data_bind_labels_native() {
    let d = dir("bindings");
    let doc = template(&d);
    let out: Value =
        serde_json::from_str(&ok(paged(&["data", "bindings", s(&doc), "--json"]))).unwrap();
    let mut ids: Vec<&str> = out["bindings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["id"].as_str().unwrap())
        .collect();
    ids.sort_unstable();
    assert_eq!(ids, ["price", "title"], "{out:#}");
    for b in out["bindings"].as_array().unwrap() {
        assert_eq!(b["kind"], "variable", "{out:#}");
        assert_eq!(b["query"], "lighting", "{out:#}");
    }
    assert_eq!(out["sources"][0]["id"], "products", "{out:#}");
    assert_eq!(out["sources"][0]["file"], "products.csv", "{out:#}");
    let sql = out["queries"][0]["sql"].as_str().unwrap();
    assert_eq!(
        sql,
        "SELECT sku, name, category, price FROM products WHERE category = 'Lighting' ORDER BY sku"
    );
    // Before any apply the frames show the variables' placeholders.
    assert_eq!(frame_text(&doc, TITLE), "<title>");
    assert_eq!(frame_text(&doc, PRICE), "<price>");
}

#[test]
fn v1_records_0_and_1_write_p100_and_p101__feat__data_bind_labels_native() {
    let d = dir("v1");
    let doc = template(&d);
    for (record, title, price) in [(0, "Desk lamp", "€39.90"), (1, "Floor lamp", "€89.00")] {
        let out = d.join(format!("card-{record}.paged"));
        let (run, report) = apply(&doc, "rows-v1.csv", Some(record), &out);
        assert!(run.status.success(), "{report:#}");
        assert_eq!(report["record"], record, "{report:#}");
        assert_eq!(slots(&report), pair(title, price));
        // The frames show them, read back from the saved document.
        assert_eq!(frame_text(&out, TITLE), title);
        assert_eq!(frame_text(&out, PRICE), price);
        // "Floor lamp" fits the one-line title frame.
        assert_eq!(oversets(&out), 0, "record {record}");
    }
}

/// Without a key a record number is a position: after the supplier's update
/// `--record 1`, which was P-101, writes the row inserted above it, and a
/// card applied as record 1 re-applied without `--record` writes record 0.
/// The fixture's query declares no key; the tests below give it one.
#[test]
fn after_the_update_record_1_writes_the_inserted_row__feat__data_bind_labels_native() {
    let d = dir("v2-positional");
    let doc = template(&d);
    let card = d.join("card-p101.paged");
    let (run, report) = apply(&doc, "rows-v1.csv", Some(1), &card);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(slots(&report).0, "Floor lamp");

    // The same instruction over v2: the inserted P-100A, not P-101.
    let again = d.join("card-again.paged");
    let (run, report) = apply(&card, "rows-v2.csv", Some(1), &again);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(slots(&report), pair("Clip-on reading lamp", "€59.00"));
    assert_eq!(frame_text(&again, TITLE), "Clip-on reading lamp");

    // Without --record the card applied at P-101 takes record 0, P-100.
    let bare = d.join("card-bare.paged");
    let (run, report) = apply(&card, "rows-v2.csv", None, &bare);
    assert!(run.status.success(), "{report:#}");
    assert!(report["record"].is_null(), "{report:#}");
    assert_eq!(row(&report, "title")["record"], 0, "{report:#}");
    assert_eq!(slots(&report), pair("Desk lamp", "€44.90"));

    // P-101 is record 2 in v2. Its long name is written whole and oversets
    // the one-line title frame (no override reaches the headless lane).
    let p101 = d.join("card-p101-v2.paged");
    let (run, report) = apply(&card, "rows-v2.csv", Some(2), &p101);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(
        slots(&report),
        pair("Brass floor lamp with pleated linen shade", "€89.00")
    );
    assert_eq!(oversets(&p101), 1, "the long name oversets the title frame");
}

/// A02 (PM-0023; expect.json `v2.placed[1]`): a card applied at P-101 by
/// its key keeps the key in its labels and, re-applied to the update with
/// no record named, still shows P-101, now record 2.
#[test]
fn a_card_applied_by_its_key_follows_it_through_the_update__feat__data_bind_labels_native() {
    let d = dir("v2-keyed");
    let doc = template(&d);
    let card = d.join("card-p101.paged");
    let (run, report) = apply_source(&doc, &file("rows-v1.csv"), &["--key", "sku=P-101"], &card);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(slots(&report), pair("Floor lamp", "€89.00"));
    assert_eq!(row(&report, "title")["record"], 1, "{report:#}");
    assert_eq!(row(&report, "title")["key"], "sku=P-101", "{report:#}");
    for binding in ["title", "price"] {
        assert_eq!(bound(&card, binding)["record"], "sku=P-101");
    }

    let again = d.join("card-again.paged");
    let (run, report) = apply(&card, "rows-v2.csv", None, &again);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(
        slots(&report),
        pair("Brass floor lamp with pleated linen shade", "€89.00")
    );
    assert_eq!(row(&report, "price")["record"], 2, "{report:#}");
    assert_eq!(frame_text(&again, PRICE), "€89.00");
    assert_eq!(bound(&again, "title")["record"], "sku=P-101");

    // A record named by number wins, and over a query that declares no key
    // the binding keeps none: the next apply is positional again.
    let moved = d.join("card-moved.paged");
    let (run, report) = apply(&again, "rows-v2.csv", Some(0), &moved);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(slots(&report), pair("Desk lamp", "€44.90"));
    assert!(bound(&moved, "title").get("record").is_none());
}

/// A query that declares its key makes a record number a placement too:
/// `--record 1` keeps P-101's key, and the update finds it again.
#[test]
fn a_record_of_a_query_that_declares_its_key_is_kept_by_the_key__feat__data_bind_labels_native() {
    let d = dir("declared-key");
    let doc = template_with_key(&d);
    let card = d.join("card-p101.paged");
    let (run, report) = apply(&doc, "rows-v1.csv", Some(1), &card);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(row(&report, "title")["key"], "sku=P-101", "{report:#}");

    let again = d.join("card-again.paged");
    let (run, report) = apply(&card, "rows-v2.csv", None, &again);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(
        slots(&report),
        pair("Brass floor lamp with pleated linen shade", "€89.00")
    );
}

/// A02: a kept key that is gone from the data, or names two records, fails
/// its binding and leaves the card as it was: no neighbour stands in.
#[test]
fn a_kept_key_that_is_gone_or_not_unique_fails_and_nothing_stands_in__feat__data_bind_labels_native(
) {
    let d = dir("key-gone");
    let doc = template(&d);
    let card = d.join("card-p101.paged");
    let (run, report) = apply_source(&doc, &file("rows-v1.csv"), &["--key", "sku=P-101"], &card);
    assert!(run.status.success(), "{report:#}");

    let gone = v1_edited(&d, "gone.csv", |lines| {
        lines
            .into_iter()
            .filter(|l| !l.starts_with("P-101,"))
            .collect()
    });
    let out = d.join("gone.paged");
    let (run, report) = apply_source(&card, &gone, &[], &out);
    assert!(!run.status.success(), "{report:#}");
    for binding in ["title", "price"] {
        let r = row(&report, binding);
        assert_eq!(r["outcome"], "failed", "{report:#}");
        assert_eq!(
            r["message"], "no record of lighting has sku=P-101",
            "{report:#}"
        );
    }
    assert_eq!(frame_text(&out, TITLE), "Floor lamp");
    assert_eq!(bound(&out, "title")["record"], "sku=P-101");

    let twice = v1_edited(&d, "twice.csv", |mut lines| {
        lines.push("P-101,Floor lamp (old),Lighting,79.00".to_string());
        lines
    });
    let out = d.join("twice.paged");
    let (run, report) = apply_source(&card, &twice, &[], &out);
    assert!(!run.status.success(), "{report:#}");
    assert_eq!(
        row(&report, "title")["message"],
        "2 records of lighting have sku=P-101: the key does not name one record",
        "{report:#}"
    );
    assert_eq!(frame_text(&out, TITLE), "Floor lamp");
}

/// A key whose fields no query the bindings read has is refused before
/// anything is written.
#[test]
fn a_key_no_query_has_is_refused__feat__data_bind_labels_native() {
    let d = dir("key-unknown");
    let doc = template(&d);
    let out = d.join("out.paged");
    let source = format!("products={}", s(&file("rows-v1.csv")));
    let run = paged(&[
        "data",
        "apply",
        s(&doc),
        "--source",
        source.as_str(),
        "--key",
        "colour=red",
        "-o",
        s(&out),
    ]);
    assert!(!run.status.success());
    let stderr = String::from_utf8_lossy(&run.stderr);
    assert!(
        stderr.contains("no query the bindings read has the key's field(s) colour"),
        "{stderr}"
    );
    assert!(!out.exists());
}

/// A Data Merge template over the same rows: one text frame holding
/// `<<sku>> <<name>>`.
const MERGE_AUTHOR: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const pid = parse(paged.pages())[0].selfId;
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
paged.insertTextFrame(pid, [72, 72, 120, 340]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "<<sku>> <<name>>");
"#;

/// Every file of an IDML package whose name starts with `prefix`, joined.
fn idml_parts(idml: &Path, prefix: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(idml).unwrap()).unwrap();
    let mut out = String::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        if f.name().unwrap().starts_with(prefix) {
            std::io::Read::read_to_string(&mut f, &mut out).unwrap();
        }
    }
    out
}

/// A09's baseline: the merge counts records from 1 in the file's order,
/// apply from 0 in the query's. Over this fixture they name the same
/// product (the Lighting rows lead both files, in sku order), before and
/// after the update.
#[test]
fn merge_record_2_and_apply_record_1_name_the_same_product__feat__data_bind_labels_native() {
    let d = dir("merge");
    let doc = template(&d);
    let blank = d.join("blank.paged");
    let script = d.join("merge-author.js");
    std::fs::write(&script, MERGE_AUTHOR).unwrap();
    let merge_template = d.join("merge-template.paged");
    ok(paged(&[
        "script",
        s(&blank),
        s(&script),
        "-o",
        s(&merge_template),
    ]));
    for (csv, sku, name) in [
        ("rows-v1.csv", "P-101", "Floor lamp"),
        ("rows-v2.csv", "P-100A", "Clip-on reading lamp"),
    ] {
        let merged = d.join(format!("merged-{csv}.idml"));
        let report: Value = serde_json::from_str(&ok(paged(&[
            "data",
            "merge",
            s(&merge_template),
            "--source",
            s(&file(csv)),
            "--records",
            "2",
            "-o",
            s(&merged),
            "--json",
        ])))
        .unwrap();
        assert_eq!(report["records"].as_array().unwrap().len(), 1, "{report:#}");
        assert_eq!(report["records"][0]["number"], 2, "{report:#}");
        let stories = idml_parts(&merged, "Stories/");
        assert!(
            stories.contains(&format!("{sku} {name}")),
            "merge record 2 of {csv} is not {sku}: {stories}"
        );

        let card = d.join(format!("card-{csv}.paged"));
        let (run, report) = apply(&doc, csv, Some(1), &card);
        assert!(run.status.success(), "{report:#}");
        assert_eq!(slots(&report).0, name, "apply --record 1 of {csv}");
    }
}

/// A failed binding fails the run, and `-o` is written all the same, with
/// the content the apply could not replace (kept by the owner's decision;
/// a later `--strict` withholds the file).
#[test]
fn a_failed_apply_exits_non_zero_and_still_writes_its_output__feat__data_bind_labels_native() {
    let d = dir("failed");
    let doc = template(&d);
    let out = d.join("card.paged");
    let run = paged(&["data", "apply", s(&doc), "-o", s(&out), "--json"]);
    assert!(!run.status.success(), "an apply with no source must fail");
    let stderr = String::from_utf8_lossy(&run.stderr);
    assert!(stderr.contains("2 binding(s) failed"), "{stderr}");
    let report: Value = serde_json::from_slice(&run.stdout).unwrap();
    assert_eq!(report["missingSources"][0], "products", "{report:#}");
    assert_eq!(report["saved"], s(&out), "{report:#}");
    assert!(out.is_file(), "-o was not written");
    // The written document is whole, and shows what it showed before.
    assert_eq!(frame_text(&out, TITLE), "<title>");
    assert_eq!(frame_text(&out, PRICE), "<price>");
}

/// Engine ADR 1383: `--strict` withholds the output for anything the report
/// lists as gone wrong, and says why; a released output is written whole
/// (no temporary file stays beside it).
#[test]
fn a_strict_run_withholds_its_output_and_says_why__feat__data_bind_labels_native() {
    let d = dir("strict");
    let doc = template(&d);
    let out = d.join("card.paged");
    let run = paged(&[
        "data",
        "apply",
        s(&doc),
        "-o",
        s(&out),
        "--strict",
        "--json",
    ]);
    assert!(
        !run.status.success(),
        "a strict run with problems must fail"
    );
    let report: Value = serde_json::from_slice(&run.stdout).unwrap();
    assert_eq!(report["disposition"], "withheld", "{report:#}");
    assert_eq!(report["saved"], Value::Null, "{report:#}");
    let problems: Vec<&str> = report["problems"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        problems.contains(&"source products was not given"),
        "{problems:?}"
    );
    assert!(
        problems
            .iter()
            .any(|p| p.starts_with("binding ") && p.contains(" failed")),
        "{problems:?}"
    );
    assert!(!out.exists(), "a withheld output was written");
    let stderr = String::from_utf8_lossy(&run.stderr);
    assert!(stderr.contains("withheld"), "{stderr}");

    // With its source, the same strict run is released, written whole.
    let (run, report) = apply_source(&doc, &file("rows-v1.csv"), &["--strict"], &out);
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    assert_eq!(report["disposition"], "released", "{report:#}");
    assert_eq!(report["problems"], serde_json::json!([]), "{report:#}");
    assert!(out.is_file());
    let left: Vec<String> = std::fs::read_dir(&d)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".partial"))
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

/// Engine ADR 1382: a candidate is the apply on a copy. P-101's long name
/// after the update overflows the one-line title frame: the candidate says so
/// (overset, preflight), renders its page, and writes nothing to the template.
#[test]
fn a_candidate_shows_the_overflowing_title_and_writes_nothing__feat__data_bind_labels_native() {
    let d = dir("candidate");
    let doc = template(&d);
    let before = std::fs::read(&doc).unwrap();
    let png = d.join("pages");
    let source = format!("products={}", s(&file("rows-v2.csv")));
    let candidate = |extra: &[&str]| -> Value {
        let mut args = vec!["data", "candidate", s(&doc), "--source", source.as_str()];
        args.extend(extra);
        args.push("--json");
        serde_json::from_str(&ok(paged(&args))).unwrap()
    };
    let long = candidate(&["--key", "sku=P-101", "--png", s(&png)]);
    assert_eq!(
        written(&long["apply"], "title").1,
        "Brass floor lamp with pleated linen shade"
    );
    assert_eq!(
        long["overset"].as_array().map(Vec::len),
        Some(1),
        "{long:#}"
    );
    assert!(
        long["preflight"]["findings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["rule"] == "text.overset"),
        "{long:#}"
    );
    assert!(png.join("page-001.png").is_file(), "--png wrote no page");
    // Engine ADR 1384: the overset finding names the record the copy is of.
    let overset = long["preflight"]["findings"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["rule"] == "text.overset")
        .unwrap();
    assert_eq!(overset["context"]["key"], "sku=P-101", "{overset:#}");
    // P-100's short name fits: nothing overset, another digest.
    let short = candidate(&["--key", "sku=P-100"]);
    assert_eq!(short["overset"], serde_json::json!([]), "{short:#}");
    assert_ne!(short["digest"]["combined"], long["digest"]["combined"]);
    assert_eq!(
        std::fs::read(&doc).unwrap(),
        before,
        "a candidate changed the template"
    );
}

/// Engine ADR 1384: the full check is a candidate of every record. After the
/// update the Lighting query has three records; only P-101's long title
/// overflows, and the finding names that record.
#[test]
fn every_record_checked_names_the_one_that_overflows__feat__data_bind_labels_native() {
    let d = dir("check");
    let doc = template(&d);
    let before = std::fs::read(&doc).unwrap();
    let source = format!("products={}", s(&file("rows-v2.csv")));
    let check = |records: &str| {
        paged(&[
            "data",
            "candidate",
            s(&doc),
            "--source",
            source.as_str(),
            "--records",
            records,
            "--json",
        ])
    };
    let all: Value = serde_json::from_str(&ok(check("all"))).unwrap();
    assert_eq!(
        all["coverage"],
        serde_json::json!({ "checked": 3, "of": 3 }),
        "{all:#}"
    );
    let overset: Vec<usize> = all["records"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["overset"].as_array().map_or(0, Vec::len))
        .collect();
    assert_eq!(overset, [0, 0, 1], "{all:#}");
    let records: Vec<&Value> = all["findings"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|f| f["rule"] == "text.overset")
        .map(|f| &f["context"]["record"])
        .collect();
    assert_eq!(records, [&serde_json::json!(2)], "{all:#}");
    assert_eq!(all["ok"], false);
    // A range as Data Merge writes it; one past the last is refused.
    let two: Value = serde_json::from_str(&ok(check("1-2"))).unwrap();
    assert_eq!(
        two["coverage"],
        serde_json::json!({ "checked": 2, "of": 3 })
    );
    assert_eq!(two["ok"], true, "{two:#}");
    let past = check("4");
    assert!(!past.status.success());
    assert!(String::from_utf8_lossy(&past.stderr).contains("record 4 is not one of the 3 records"));
    assert_eq!(
        std::fs::read(&doc).unwrap(),
        before,
        "a check changed the template"
    );
}

/// Engine ADR 1386: the production run. A card for P-100 is proofed and
/// published as its proof drew it, with a manifest after the output. When
/// the supplier's update changes P-100's price, the approved run is stale
/// and withheld; a recurring run of P-101 is withheld for its overflowing
/// title. A withheld run writes nothing.
#[test]
fn a_publication_is_released_as_its_proof_and_withheld_when_it_is_not__feat__data_bind_labels_native(
) {
    let d = dir("publish");
    let doc = template(&d);
    let v1 = format!("products={}", s(&file("rows-v1.csv")));
    let v2 = format!("products={}", s(&file("rows-v2.csv")));
    let proof = d.join("proof.json");
    let date = ["--date", "2026-12-12"];
    let mut args = vec![
        "data",
        "candidate",
        s(&doc),
        "--source",
        v1.as_str(),
        "--key",
        "sku=P-100",
        "--json",
    ];
    args.extend(date);
    std::fs::write(&proof, ok(paged(&args))).unwrap();
    let publish = |source: &str, key: &str, proof: Option<&Path>, out: &Path| {
        let mut args = vec![
            "data",
            "publish",
            s(&doc),
            "--source",
            source,
            "--key",
            key,
            "-o",
            s(out),
            "--json",
        ];
        args.extend(date);
        if let Some(p) = proof {
            args.extend(["--proof", s(p)]);
        }
        let run = paged(&args);
        let report: Value = serde_json::from_slice(&run.stdout)
            .unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&run.stderr)));
        (run, report)
    };

    // Approved, and as its proof drew it: released, the manifest last.
    let out = d.join("card.paged");
    let (run, report) = publish(&v1, "sku=P-100", Some(&proof), &out);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(report["disposition"], "released", "{report:#}");
    assert_eq!(report["mode"], "approved");
    assert_eq!(report["reproduced"], true, "{report:#}");
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(d.join("card.paged.manifest.json")).unwrap())
            .unwrap();
    let written = std::fs::read(&out).unwrap();
    use sha2::Digest as _;
    let sha: String = sha2::Sha256::digest(&written)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(manifest["output"]["sha256"], sha);
    assert_eq!(manifest["output"]["bytes"], written.len());
    assert_eq!(manifest["evaluationDate"], "2026-12-12");
    assert_eq!(manifest["sources"][0]["id"], "products");
    assert_eq!(frame_text(&out, PRICE), "€39.90");

    // The update changed P-100's price: the approved run is stale.
    let stale = d.join("stale.paged");
    let (run, report) = publish(&v2, "sku=P-100", Some(&proof), &stale);
    assert!(!run.status.success());
    assert_eq!(report["disposition"], "withheld");
    assert!(
        report["reasons"][0]
            .as_str()
            .unwrap()
            .contains("differs from its approved proof"),
        "{report:#}"
    );
    assert!(!stale.exists() && !d.join("stale.paged.manifest.json").exists());

    // Recurring: the checks alone decide. P-101's long title is overset.
    let (run, report) = publish(&v2, "sku=P-101", None, &stale);
    assert!(!run.status.success());
    assert_eq!(report["mode"], "recurring");
    assert!(
        report["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r.as_str().unwrap().starts_with("text.overset")),
        "{report:#}"
    );
    assert!(!stale.exists());
    let (run, report) = publish(&v2, "sku=P-100", None, &stale);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(frame_text(&stale, PRICE), "€44.90");
}

/// Engine ADRs 1386 and 1388: a card signed off is its own proof. The run
/// that draws it again is released and the manifest names who signed; a
/// changed price, or a document no one signed, is withheld.
#[test]
fn a_signed_publication_is_its_own_proof__feat__data_sign_off() {
    let d = dir("signed");
    let doc = template(&d);
    let v1 = format!("products={}", s(&file("rows-v1.csv")));
    let v2 = format!("products={}", s(&file("rows-v2.csv")));
    let run_of = |source: &str| {
        [
            "--source",
            source,
            "--key",
            "sku=P-100",
            "--date",
            "2026-12-12",
        ]
        .map(str::to_string)
    };
    let card = d.join("card.paged");
    let mut args = vec!["data", "apply", s(&doc), "-o", s(&card)];
    let first = run_of(&v1);
    args.extend(first.iter().map(String::as_str));
    ok(paged(&args));
    // The contract, as the editor writes it.
    let js = d.join("contract.js");
    std::fs::write(
        &js,
        r#"paged.setDocumentMetadata("x-paged:contract", JSON.stringify({ v: 1, data: {
             standard: "pdf17", approval: { status: "in-review", reviewers: [] } } }));"#,
    )
    .unwrap();
    let draft = d.join("draft.paged");
    ok(paged(&["script", s(&card), s(&js), "-o", s(&draft)]));
    let publish = |doc: &Path, source: &str, out: &Path| {
        let mut args = vec![
            "data",
            "publish",
            s(doc),
            "--approved",
            "-o",
            s(out),
            "--json",
        ];
        let run = run_of(source);
        args.extend(run.iter().map(String::as_str));
        let run = paged(&args);
        let report: Value = serde_json::from_slice(&run.stdout)
            .unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&run.stderr)));
        (run.status.success(), report)
    };
    let withheld = |report: &Value, why: &str| {
        assert_eq!(report["disposition"], "withheld", "{report:#}");
        assert!(
            report["reasons"]
                .as_array()
                .unwrap()
                .iter()
                .any(|r| r.as_str().unwrap().contains(why)),
            "{report:#}"
        );
    };

    let out = d.join("out.paged");
    let (released, report) = publish(&draft, &v1, &out);
    assert!(!released && !out.exists());
    withheld(&report, "not approved");

    let signed = d.join("signed.paged");
    ok(paged(&[
        "sign-off",
        s(&draft),
        "--by",
        "Ada Reader",
        "-o",
        s(&signed),
    ]));
    let (released, report) = publish(&signed, &v1, &out);
    assert!(released, "{report:#}");
    assert_eq!(report["mode"], "approved");
    assert_eq!(report["signed"]["by"][0], "Ada Reader");
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(d.join("out.paged.manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["signed"], report["signed"]);

    let stale = d.join("stale.paged");
    let (released, report) = publish(&signed, &v2, &stale);
    assert!(!released && !stale.exists());
    withheld(&report, "does not draw as the pages Ada Reader signed");
}

/// Engine ADR 1386, amendment: the run of a signed document takes what its
/// caller does not name from the document: the data the editor kept in it,
/// the locale and the day it was signed. A document that carries no data is
/// withheld, and one whose data part is not what its name says is refused.
#[test]
fn a_signed_document_brings_its_own_data__feat__data_sign_off() {
    let d = dir("carried");
    let doc = template(&d);
    let csv = std::fs::read_to_string(file("rows-v1.csv")).unwrap();
    let v1 = format!("products={}", s(&file("rows-v1.csv")));
    let card = d.join("card.paged");
    ok(paged(&[
        "data",
        "apply",
        s(&doc),
        "--source",
        &v1,
        "--key",
        "sku=P-101",
        "--locale",
        "de-AT",
        "-o",
        s(&card),
    ]));
    let js = d.join("contract.js");
    std::fs::write(
        &js,
        r#"paged.setDocumentMetadata("x-paged:contract", JSON.stringify({ v: 1, data: {
             standard: "pdf17", approval: { status: "in-review", reviewers: [] } } }));"#,
    )
    .unwrap();
    let draft = d.join("draft.paged");
    ok(paged(&["script", s(&card), s(&js), "-o", s(&draft)]));
    let part = |doc: &Path, at: &str, bytes: &[u8], out: &Path| {
        let from = d.join("part");
        std::fs::write(&from, bytes).unwrap();
        let at = format!("paged/media.paged.data/{at}");
        ok(paged(&[
            "parts",
            "write",
            s(doc),
            &at,
            s(&from),
            "--save",
            s(out),
        ]));
    };
    // What the editor's data session keeps: the file inline, or by its hash.
    let session = |data: Value| {
        let mut entry = serde_json::json!({
            "source": "products", "format": "csv", "fileName": "products.csv"
        });
        entry
            .as_object_mut()
            .unwrap()
            .extend(data.as_object().unwrap().clone());
        serde_json::to_vec(&serde_json::json!({ "v": 1, "locale": "de-AT", "data": [entry] }))
            .unwrap()
    };
    let hash = &paged_host::data::sha256_hex(csv.as_bytes())[..32];
    let inline = d.join("inline.paged");
    part(
        &draft,
        "session.json",
        &session(serde_json::json!({ "text": csv })),
        &inline,
    );
    let by_hash = session(serde_json::json!({ "ref": { "hash": hash, "bytes": csv.len() } }));
    let named = d.join("named.paged");
    part(&draft, "session.json", &by_hash, &named);
    let at = format!("data/{hash}.csv");
    let parted = d.join("parted.paged");
    part(&named, &at, csv.as_bytes(), &parted);
    let wrong = d.join("wrong.paged");
    part(&named, &at, b"sku,name\n", &wrong);

    let run = |doc: &Path| {
        let signed = d.join("signed.paged");
        ok(paged(&[
            "sign-off",
            s(doc),
            "--by",
            "Ada Reader",
            "-o",
            s(&signed),
        ]));
        let out = d.join("out.paged");
        let _ = std::fs::remove_file(&out);
        let run = paged(&[
            "data",
            "publish",
            s(&signed),
            "--approved",
            "-o",
            s(&out),
            "--json",
        ]);
        assert_eq!(run.status.success(), out.exists());
        run
    };
    for doc in [&inline, &parted] {
        let report: Value = serde_json::from_str(&ok(run(doc))).unwrap();
        assert_eq!(report["disposition"], "released", "{report:#}");
        assert_eq!(report["apply"]["locale"], "de-AT");
        let source = &report["sources"][0];
        assert_eq!(source["file"], "products.csv");
        assert_eq!(source["carried"], true);
        assert_eq!(
            source["sha256"],
            paged_host::data::sha256_hex(csv.as_bytes())
        );
    }
    // Nothing carried: the source the run was not given withholds it.
    let none = run(&draft);
    let report: Value = serde_json::from_slice(&none.stdout).unwrap();
    assert_eq!(report["disposition"], "withheld", "{report:#}");
    assert!(report["reasons"].to_string().contains("products"));
    let refused = run(&wrong);
    assert!(
        String::from_utf8_lossy(&refused.stderr).contains("with the bytes its name says"),
        "{refused:?}"
    );
}

/// Engine ADR 1387, the briefing's milestone: P-101's long title overflows
/// its card; a shorter text kept for P-101 (by its key) fixes it, and the
/// production run publishes the card with it. When the supplier changes the
/// title again, the kept text is reviewed: the run is withheld and says why.
#[test]
fn a_kept_title_publishes_and_is_reviewed_when_the_data_changes__feat__data_bind_labels_native() {
    let d = dir("override");
    let doc = template(&d);
    let v2 = format!("products={}", s(&file("rows-v2.csv")));
    let kept = d.join("kept.paged");
    let run = paged(&[
        "data",
        "override",
        s(&doc),
        "--binding",
        "title",
        "--value",
        "Brass floor lamp",
        "--source",
        v2.as_str(),
        "--key",
        "sku=P-101",
        "-o",
        s(&kept),
        "--json",
    ]);
    let report: Value = serde_json::from_str(&ok(run)).unwrap();
    assert_eq!(
        report["override"]["value"], "Brass floor lamp",
        "{report:#}"
    );
    assert_eq!(
        report["override"]["source"],
        "Brass floor lamp with pleated linen shade"
    );
    let publish = |doc: &Path, source: &str, out: &Path| {
        let run = paged(&[
            "data",
            "publish",
            s(doc),
            "--source",
            source,
            "--key",
            "sku=P-101",
            "-o",
            s(out),
            "--json",
        ]);
        let report: Value = serde_json::from_slice(&run.stdout)
            .unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&run.stderr)));
        (run, report)
    };
    // Without the kept text the title is overset; with it, released.
    let (run, _) = publish(&doc, &v2, &d.join("long.paged"));
    assert!(!run.status.success());
    let out = d.join("card.paged");
    let (run, report) = publish(&kept, &v2, &out);
    assert!(run.status.success(), "{report:#}");
    assert_eq!(frame_text(&out, TITLE), "Brass floor lamp");
    // The supplier renames P-101 again: the kept text is to be reviewed.
    let v3 = v1_edited(&d, "rows-v3.csv", |rows| {
        rows.into_iter()
            .map(|r| r.replace("Floor lamp", "Arc floor lamp"))
            .collect()
    });
    let v3 = format!("products={}", s(&v3));
    let (run, report) = publish(&kept, &v3, &d.join("stale.paged"));
    assert!(!run.status.success());
    assert!(
        report["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r.as_str().unwrap().starts_with("data.override.conflict")),
        "{report:#}"
    );
}

/// A third slot on the template: `stamp`, `DATEFMT(TODAY())`.
const STAMP_AUTHOR: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const pid = parse(paged.pages())[0].selfId;
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const frame = paged.insertTextFrame(pid, [260, 72, 280, 212]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.createTextVariable("paged:stamp", "<stamp>");
paged.insertField(story, 0, { textVariable: { variableId: "dTextVariablenpaged:stamp" } });
paged.setPluginMetadata(String(frame), "x-paged:media.paged.data", JSON.stringify({ v: 1, data: {
  oid: "pd-0000a103",
  bind: [{ id: "stamp", kind: "variable", target: "stamp", query: "lighting", expr: "DATEFMT(TODAY())" }],
  queries: [{ id: "lighting", sql: "SELECT sku, name, category, price FROM products WHERE category = 'Lighting' ORDER BY sku", params: [], shape: { shape: "recordStream" } }],
  sources: [{ id: "products", kind: { kind: "file", format: "csv", name: "products.csv" }, capability: "fs.read" }],
  extra: { stamp: { variable: "stamp" } },
} }));
"#;

/// `TODAY()` is an input of every lane (PM-0023; expect.json
/// `evaluationDate`): `paged data apply --date` names it, and without it the
/// day the command runs, which the report names; a batch job without
/// `today` takes the day it runs, not 0 (1970-01-01). `--locale` formats.
#[test]
fn today_and_the_locale_are_inputs_of_every_lane__feat__data_bind_labels_native() {
    let d = dir("today");
    let mut job = serde_json::json!({
        "payload": {
            "queries": [{ "id": "q", "sql": "", "params": [], "shape": { "shape": "recordStream" } }],
            "templates": [{
                "id": "t",
                "fields": [{ "label": "", "expr": "DATEFMT(TODAY())" }],
                "lineHeightPt": 10.0
            }],
            "bindings": [{ "id": "rf", "kind": "recordFlow", "chain": "chain", "query": "q", "template": "t" }]
        },
        "results": { "q": {
            "schema": { "fields": [{ "name": "sku", "ty": "text", "nullable": true }] },
            "columns": [[{ "t": "text", "v": "P-100" }]],
            "row_count": 1
        } },
        "binding": "rf",
        "mode": { "mode": "oneCatalog" },
        "chain": [{ "frame": "f0", "page": "p0", "heightPt": 200.0 }]
    });
    let job_file = d.join("job.json");
    std::fs::write(&job_file, job.to_string()).unwrap();
    let out = ok(paged(&["data", "batch", s(&job_file)]));
    assert!(!out.contains("1970-01-01"), "{out}");
    // 2026-12-12 is day 20799.
    job["today"] = serde_json::json!(20_799);
    std::fs::write(&job_file, job.to_string()).unwrap();
    let out = ok(paged(&["data", "batch", s(&job_file)]));
    assert!(out.contains("2026-12-12"), "{out}");

    let doc = template(&d);
    let script = d.join("stamp.js");
    std::fs::write(&script, STAMP_AUTHOR).unwrap();
    let stamped = d.join("stamped.paged");
    ok(paged(&["script", s(&doc), s(&script), "-o", s(&stamped)]));

    let card = d.join("card.paged");
    let (run, report) = apply(&stamped, "rows-v1.csv", Some(0), &card);
    assert!(run.status.success(), "{report:#}");
    let (outcome, stamp) = written(&report, "stamp");
    assert_eq!(outcome, "written", "{report:#}");
    assert_ne!(stamp, "1970-01-01");
    assert_eq!(report["evaluationDate"], stamp, "{report:#}");
    assert!(report["locale"].is_null(), "{report:#}");

    let source = file("rows-v1.csv");
    let dated = d.join("dated.paged");
    let (run, report) = apply_source(
        &stamped,
        &source,
        &["--record", "1", "--date", "2026-12-12", "--locale", "de"],
        &dated,
    );
    assert!(run.status.success(), "{report:#}");
    assert_eq!(report["evaluationDate"], "2026-12-12", "{report:#}");
    assert_eq!(report["locale"], "de", "{report:#}");
    assert_eq!(written(&report, "stamp").1, "12.12.2026", "{report:#}");
    assert_eq!(written(&report, "price").1, "89,00 €", "{report:#}");

    // A date that is not one, and a locale the data language lacks (the
    // fixture's en-IE among them), are refused before anything is written.
    for (flag, value, says) in [
        (
            "--date",
            "12/12/2026",
            "\"12/12/2026\" is not a date: give YYYY-MM-DD",
        ),
        (
            "--locale",
            "en-IE",
            "the data language has no locale \"en-IE\"",
        ),
    ] {
        let out = d.join("refused.paged");
        let src = format!("products={}", s(&source));
        let run = paged(&[
            "data",
            "apply",
            s(&stamped),
            "--source",
            src.as_str(),
            flag,
            value,
            "-o",
            s(&out),
        ]);
        assert!(!run.status.success(), "{flag} {value}");
        let stderr = String::from_utf8_lossy(&run.stderr);
        assert!(stderr.contains(says), "{stderr}");
        assert!(!out.exists(), "{flag} {value}");
    }
}
