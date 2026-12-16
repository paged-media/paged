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

//! Repeat with data (engine ADR 1385), held headless on the lighting
//! publication fixture: `author-cards.js` makes a product card of Data
//! Merge placeholders whose title grows to its text, and `paged data
//! compose` repeats it once per record.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};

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

fn file(name: &str) -> PathBuf {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/publication/lighting")
        .join(name);
    assert!(p.is_file(), "the fixture has no {}", p.display());
    p
}

/// A folder of its own for each call: `cargo test` runs the tests of a binary
/// in one process, so the process id alone does not tell two apart.
fn dir(name: &str) -> PathBuf {
    static CALLS: AtomicUsize = AtomicUsize::new(0);
    let call = CALLS.fetch_add(1, Ordering::Relaxed);
    let d = std::env::temp_dir().join(format!("paged-repeat-{name}-{}-{call}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// The card document on a blank page made with `new` (its flags), and the
/// card's group id as the script prints it (`group:u4` → `u4`).
fn cards(d: &Path, new: &[&str]) -> (PathBuf, String) {
    let blank = d.join("blank.paged");
    let mut args = vec!["new", "--out", s(&blank)];
    args.extend_from_slice(new);
    ok(paged(&args));
    let doc = d.join("cards.paged");
    let printed = ok(paged(&[
        "script",
        s(&blank),
        s(&file("author-cards.js")),
        "-o",
        s(&doc),
    ]));
    let group = printed
        .lines()
        .find_map(|l| l.split("group:").nth(1))
        .unwrap_or_else(|| panic!("the script printed no group: {printed}"))
        .trim()
        .to_string();
    (doc, group)
}

fn compose(doc: &Path, group: &str, query: &str, csv: &str, extra: &[&str], out: &Path) -> Output {
    let source = format!("products={}", s(&file(csv)));
    let mut args = vec![
        "data",
        "compose",
        s(doc),
        "--group",
        group,
        "--query",
        query,
        "--source",
        source.as_str(),
        "-o",
        s(out),
        "--json",
    ];
    args.extend_from_slice(extra);
    paged(&args)
}

/// The texts of the copy of `sku`'s card, frame by frame.
fn copy_texts(doc: &Path, sku: &str) -> Vec<String> {
    let selector = format!(r#"textFrame[label.x-paged:media.paged.data*="{sku}\""]"#);
    let frames = ok(paged(&["query", s(doc), selector.as_str()]));
    frames
        .lines()
        .map(|frame| {
            let geometry: Value =
                serde_json::from_str(&ok(paged(&["read", "element-geometry", s(doc), frame])))
                    .unwrap();
            let mut stories = Vec::new();
            strings_at(&geometry, "storyId", &mut stories);
            let story = stories
                .first()
                .unwrap_or_else(|| panic!("{frame} has no story: {geometry:#}"))
                .clone();
            let content = ok(paged(&["read", "story-content", s(doc), story.as_str()]));
            let content: Value = serde_json::from_str(&content).unwrap();
            let mut runs = Vec::new();
            strings_at(&content, "text", &mut runs);
            runs.concat()
        })
        .collect()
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

fn page_count(doc: &Path) -> usize {
    ok(paged(&["query", s(doc), "page"])).lines().count()
}

/// The supplier's update over the Lighting query, two cards to a row: one
/// copy per record in key order, each filled from its record; the long
/// title of P-101 grows its card, which is set in the next row.
#[test]
fn a_card_repeats_once_per_record_and_a_long_title_grows_its_copy__feat__data_compose_repeat_group()
{
    let d = dir("lighting");
    let (doc, group) = cards(&d, &["--size", "a5"]);
    let out = d.join("out.paged");
    let run = compose(
        &doc,
        &group,
        "lighting",
        "rows-v2.csv",
        &["--columns", "2", "--column-gap", "12", "--row-gap", "12"],
        &out,
    );
    let report: Value = serde_json::from_str(&ok(run)).unwrap();
    assert_eq!(report["copies"], 3, "{report:#}");
    assert_eq!(report["pages"].as_array().map(Vec::len), Some(1));
    let skus: Vec<&str> = report["placements"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["key"]["sku"].as_str().unwrap())
        .collect();
    assert_eq!(skus, ["P-100", "P-100A", "P-101"]);
    let height = |i: usize| report["placements"][i]["height"].as_f64().unwrap();
    assert!((height(0) - 60.0).abs() < 0.5, "{report:#}");
    assert!(
        height(2) > height(0) + 5.0,
        "the long title grows its card: {report:#}"
    );
    assert_eq!(
        copy_texts(&out, "P-101"),
        ["Brass floor lamp with pleated linen shade", "89 EUR"]
    );
    assert_eq!(copy_texts(&out, "P-100"), ["Desk lamp", "44.9 EUR"]);
}

/// Every product, one card to a row: the copies continue on a page added
/// after the template's; a second run over the first delivery replaces the
/// copies and the page, leaving no duplicate.
#[test]
fn copies_continue_on_added_pages_and_a_second_run_replaces_them__feat__data_compose_repeat_group()
{
    let d = dir("catalogue");
    let (doc, group) = cards(&d, &["--size", "a5"]);
    let first = d.join("first.paged");
    let report: Value = serde_json::from_str(&ok(compose(
        &doc,
        &group,
        "catalogue",
        "rows-v2.csv",
        &["--row-gap", "12"],
        &first,
    )))
    .unwrap();
    assert_eq!(report["copies"], 9, "{report:#}");
    assert_eq!(report["pages"].as_array().map(Vec::len), Some(2));
    assert_eq!(page_count(&first), 2);
    let again = d.join("again.paged");
    let report: Value = serde_json::from_str(&ok(compose(
        &first,
        &group,
        "catalogue",
        "rows-v1.csv",
        &["--row-gap", "12"],
        &again,
    )))
    .unwrap();
    assert_eq!(report["copies"], 8, "{report:#}");
    assert_eq!(report["removed"]["copies"], 9);
    assert_eq!(report["removed"]["pages"], 1);
    assert_eq!(
        page_count(&again),
        2,
        "the added page was replaced, not kept"
    );
    assert!(
        copy_texts(&again, "P-100A").is_empty(),
        "no copy of a row v1 lacks"
    );
}

/// A page with room for less than a card: the composition is refused by
/// name and nothing is written.
#[test]
fn a_copy_taller_than_a_page_is_refused_and_nothing_is_written__feat__data_compose_repeat_group() {
    let d = dir("tall");
    let (doc, group) = cards(&d, &["--size", "420x200", "--margins", "72,36,90,36"]);
    let out = d.join("out.paged");
    let run = compose(&doc, &group, "lighting", "rows-v1.csv", &[], &out);
    assert!(!run.status.success());
    let err = String::from_utf8_lossy(&run.stderr);
    assert!(
        err.contains("copy 1 is 60.0 pt tall; a page holds 38.0 pt"),
        "{err}"
    );
    assert!(!out.exists(), "nothing written");
}

/// The layout is kept in the recipe: an apply over the supplier's update
/// composes it again without being told, and so does a compose that names
/// no group; a compose that names the group alone takes the rest from it.
#[test]
fn a_kept_layout_is_composed_again_by_apply_and_by_compose__feat__data_compose_repeat_group() {
    let d = dir("kept");
    let (doc, group) = cards(&d, &["--size", "a5"]);
    let first = d.join("first.paged");
    let report: Value = serde_json::from_str(&ok(compose(
        &doc,
        &group,
        "lighting",
        "rows-v1.csv",
        &["--columns", "2", "--column-gap", "12"],
        &first,
    )))
    .unwrap();
    assert_eq!(report["copies"], 2, "{report:#}");

    let v2 = format!("products={}", s(&file("rows-v2.csv")));
    // A preview of the update: measured, nothing written, the layout kept as it was.
    let preview: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&first),
        "--group",
        group.as_str(),
        "--query",
        "catalogue",
        "--source",
        v2.as_str(),
        "--preview",
        "--json",
    ])))
    .unwrap();
    assert_eq!(preview["preview"], true, "{preview:#}");
    assert_eq!(preview["copies"], 9, "{preview:#}");
    assert_eq!(preview["placements"][8]["pageIndex"], 1, "{preview:#}");

    let applied = d.join("applied.paged");
    let report: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "apply",
        s(&first),
        "--source",
        v2.as_str(),
        "-o",
        s(&applied),
        "--json",
    ])))
    .unwrap();
    assert_eq!(report["layouts"][0]["layout"], group.as_str(), "{report:#}");
    assert_eq!(report["layouts"][0]["copies"], 3, "{report:#}");
    assert_eq!(report["layouts"][0]["removed"]["copies"], 2);
    assert_eq!(
        copy_texts(&applied, "P-101"),
        ["Brass floor lamp with pleated linen shade", "89 EUR"]
    );

    // No group: every kept layout, here back on the first delivery.
    let v1 = format!("products={}", s(&file("rows-v1.csv")));
    let again = d.join("again.paged");
    let report: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&applied),
        "--source",
        v1.as_str(),
        "-o",
        s(&again),
        "--json",
    ])))
    .unwrap();
    assert_eq!(report["layouts"][0]["copies"], 2, "{report:#}");
    assert!(copy_texts(&again, "P-100A").is_empty());

    // The group alone: its kept query and columns; two copies in one row.
    let alone = d.join("alone.paged");
    let report: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&again),
        "--group",
        group.as_str(),
        "--source",
        v1.as_str(),
        "-o",
        s(&alone),
        "--json",
    ])))
    .unwrap();
    assert_eq!(report["query"], "lighting", "{report:#}");
    let pages: Vec<&Value> = report["placements"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["page"])
        .collect();
    assert_eq!(pages.len(), 2);
    assert_eq!(pages[0], pages[1], "two to a row: {report:#}");

    // A document that keeps no layout is told what to name.
    let none = paged(&[
        "data",
        "compose",
        s(&doc),
        "--source",
        v1.as_str(),
        "-o",
        s(&d.join("none.paged")),
    ]);
    assert!(!none.status.success());
    assert!(String::from_utf8_lossy(&none.stderr).contains("keeps no repeat layout"));
}

/// A one-pixel PNG.
const PNG: [u8; 70] = [
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
    0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 218, 99, 252, 207, 192, 240, 31, 0,
    5, 5, 2, 0, 95, 200, 241, 210, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

/// The card's background as a picture placeholder (`--image-field`): each
/// copy's is linked to its record's photo, read beside the source file, and
/// the link resolves; a record with no photo leaves its frame as designed.
/// The picture field is kept with the layout, so an apply places them too.
#[test]
fn each_copys_picture_is_linked_from_its_record__feat__data_compose_repeat_group() {
    let d = dir("pictures");
    // The fixture's card, its catalogue query reading every column.
    let script = std::fs::read_to_string(file("author-cards.js"))
        .unwrap()
        .replace(
            "SELECT sku, name, category, price FROM products ORDER BY sku",
            "SELECT * FROM products ORDER BY sku",
        );
    let script_file = d.join("cards.js");
    std::fs::write(&script_file, script).unwrap();
    let blank = d.join("blank.paged");
    ok(paged(&["new", "--out", s(&blank), "--size", "a5"]));
    let doc = d.join("cards.paged");
    let printed = ok(paged(&[
        "script",
        s(&blank),
        s(&script_file),
        "-o",
        s(&doc),
    ]));
    let group = printed
        .lines()
        .find_map(|l| l.split("group:").nth(1))
        .unwrap()
        .trim()
        .to_string();
    let background = ok(paged(&["query", s(&doc), "rectangle"]))
        .lines()
        .next()
        .and_then(|l| l.split(':').nth(1))
        .unwrap()
        .trim()
        .to_string();
    std::fs::write(d.join("p100.png"), PNG).unwrap();
    let csv = d.join("products.csv");
    std::fs::write(
        &csv,
        "sku,name,category,price,photo\nP-100,Desk lamp,Lighting,39.90,p100.png\n\
         P-101,Floor lamp,Lighting,89.00,\n",
    )
    .unwrap();
    let source = format!("products={}", s(&csv));
    let field = format!("{background}=photo");
    let out = d.join("out.paged");
    let report: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&doc),
        "--group",
        group.as_str(),
        "--query",
        "catalogue",
        "--image-field",
        field.as_str(),
        "--source",
        source.as_str(),
        "-o",
        s(&out),
        "--json",
    ])))
    .unwrap();
    let linked = d.join("p100.png");
    assert_eq!(
        report["placements"][0]["images"],
        serde_json::json!([s(&linked)]),
        "{report:#}"
    );
    assert!(
        report["placements"][1].get("images").is_none(),
        "{report:#}"
    );
    let links: Value =
        serde_json::from_str(&ok(paged(&["links", "list", s(&out), "--json"]))).unwrap();
    let text = links.to_string();
    assert!(text.contains("p100.png"), "{links:#}");
    assert!(
        !text.contains("\"missing\""),
        "the link resolves: {links:#}"
    );

    // Kept with the layout: an apply places the pictures again.
    let applied = d.join("applied.paged");
    let report: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "apply",
        s(&out),
        "--source",
        source.as_str(),
        "-o",
        s(&applied),
        "--json",
    ])))
    .unwrap();
    assert_eq!(
        report["layouts"][0]["placements"][0]["images"],
        serde_json::json!([s(&linked)]),
        "{report:#}"
    );
}

/// The long title of one product shortened by hand in its copy (engine ADR
/// 1387): kept for that record by every later run, whichever row it is in,
/// and reported for review once the supplier changes the title again.
#[test]
fn a_copys_text_is_kept_for_its_record__feat__data_bind_sync_review() {
    let d = dir("kept");
    let (doc, group) = cards(&d, &["--size", "a5"]);
    let made = d.join("made.paged");
    ok(compose(&doc, &group, "lighting", "rows-v2.csv", &[], &made));
    let kept = d.join("kept.paged");
    let v2 = format!("products={}", s(&file("rows-v2.csv")));
    let keep = |key: &str, field: &str| {
        paged(&[
            "data",
            "override",
            s(&made),
            "--binding",
            &group,
            "--field",
            field,
            "--key",
            key,
            "--value",
            "Brass floor lamp",
            "--source",
            &v2,
            "-o",
            s(&kept),
            "--json",
        ])
    };
    for (key, field, why) in [
        ("sku=P-999", "name", "P-999"),
        ("sku=P-101", "colour", "shows no field"),
    ] {
        let refused = keep(key, field);
        assert!(!refused.status.success());
        let said = String::from_utf8_lossy(&refused.stderr).into_owned();
        assert!(said.contains(why), "{said}");
    }
    let report: Value = serde_json::from_str(&ok(keep("sku=P-101", "name"))).unwrap();
    assert_eq!(
        report["override"]["source"], "Brass floor lamp with pleated linen shade",
        "{report:#}"
    );

    // The next apply makes the layout again: P-101's copy keeps the text.
    let apply = |from: &Path, csv: &str, out: &Path| {
        let source = format!("products={}", s(&file(csv)));
        paged(&[
            "data",
            "apply",
            s(from),
            "--source",
            &source,
            "-o",
            s(out),
            "--strict",
            "--json",
        ])
    };
    let out = d.join("out.paged");
    ok(apply(&kept, "rows-v2.csv", &out));
    assert_eq!(copy_texts(&out, "P-101")[0], "Brass floor lamp");
    assert_eq!(copy_texts(&out, "P-100")[0], "Desk lamp");

    // Over the earlier delivery the title reads otherwise: a strict run is
    // withheld and names the record.
    let withheld = d.join("withheld.paged");
    let run = apply(&kept, "rows-v1.csv", &withheld);
    assert!(!run.status.success());
    assert!(!withheld.exists());
    let report: Value = serde_json::from_slice(&run.stdout).unwrap();
    let row = report["applied"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["code"] == "overrideConflict")
        .unwrap_or_else(|| panic!("no conflict: {report:#}"));
    assert_eq!(row["binding"], group.as_str());
    assert_eq!(row["key"], "sku=P-101");
}
