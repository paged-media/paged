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

//! Engine ADR 1385 — Repeat with data without a host: `doc.dataCompose({
//! records })` composes the records a plug-in queried on the document's
//! model, as the editor's Repeat with data does. The command line's form
//! (records of the document's own query) is held in paged-cli's
//! `repeat_group` tests; both run `paged_merge::compose`.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::path::PathBuf;

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

/// A blank page with Inter, the hosts' fallback face, so text measures the
/// same everywhere.
fn blank() -> CanvasModel {
    let inter = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let fonts = vec![std::fs::read(inter).expect("Inter")];
    CanvasModel::new_blank(
        "compose",
        420.0,
        595.0,
        CanvasOptions {
            fonts,
            ..CanvasOptions::default()
        },
    )
    .unwrap()
}

/// A card of placeholders, grouped: a frame, a title that grows to its text
/// and a price below it. Defines `group` (its id) for what follows.
const CARD: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
function textFrame(bounds, text) {
  const before = new Set(parse(paged.stories()).map((s) => s.selfId));
  const frame = paged.insertTextFrame(pid, bounds);
  const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
  paged.insertText(story, 0, text);
  return frame;
}
const card = paged.insertFrame(pid, [72, 72, 132, 212]);
const title = textFrame([78, 78, 92, 206], "<<name>>");
paged.set(String(title), "textFrameAutoSizing", "HeightOnly");
const price = textFrame([98, 78, 112, 206], "<<price>> EUR");
paged.createGroup([String(card), String(title), String(price)]);
const group = parse(paged.query("group"))[0].split(":")[1];
"#;

fn run(model: &mut CanvasModel, body: &str) -> Vec<String> {
    let r = execute_script(model, &format!("{CARD}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    r.output
}

fn report(output: &[String]) -> Value {
    let line = output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// Records given whole, two to a row: one copy per record in their order,
/// each stamped with its key and filled from its record; the long name
/// grows its card. A second run replaces the copies.
#[test]
fn records_a_plug_in_queried_are_composed_on_the_document__feat__data_compose_repeat_group() {
    let mut model = blank();
    let out = run(
        &mut model,
        r#"
        const records = { fields: ["sku", "name", "price"], rows: [
          ["P-100", "Desk lamp", "44.9"],
          ["P-101", "Brass floor lamp with pleated linen shade", "89"],
          ["P-102", "Clip-on reading lamp", "59"],
        ] };
        const options = { records, key: ["sku"], group, query: "lighting",
          columns: 2, columnGapPt: 12, rowGapPt: 12 };
        paged.dataCompose(options);
        console.log(JSON.stringify(paged.dataCompose(options)));
        "#,
    );
    let r = report(&out);
    assert_eq!(r["copies"], 3, "{r:#}");
    assert_eq!(
        r["removed"]["copies"], 3,
        "a second run replaces the first: {r:#}"
    );
    let keys: Vec<&str> = r["placements"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["key"]["sku"].as_str().unwrap())
        .collect();
    assert_eq!(keys, ["P-100", "P-101", "P-102"]);
    let height = |i: usize| r["placements"][i]["height"].as_f64().unwrap();
    assert!((height(0) - 60.0).abs() < 0.5, "{r:#}");
    assert!(
        height(1) > height(0) + 5.0,
        "the long name grows its card: {r:#}"
    );
    let ids: Vec<String> = model
        .scene()
        .stories
        .iter()
        .map(|s| s.self_id.clone())
        .collect();
    let texts: Vec<String> = ids
        .iter()
        .map(|id| paged_merge::template::story_text(&model, id))
        .collect();
    assert!(
        texts.iter().any(|t| t.starts_with("Brass floor lamp")),
        "{texts:?}"
    );
    assert!(texts.iter().any(|t| t == "44.9 EUR"), "{texts:?}");
}

/// A row of no copies, a gap below zero and records that are no records
/// are refused before anything is written.
#[test]
fn bad_compose_options_are_refused__feat__data_compose_repeat_group() {
    let mut model = blank();
    let out = run(
        &mut model,
        r#"
        const records = { fields: ["name"], rows: [["A"]] };
        for (const o of [
          { records, group, query: "q", columns: 0 },
          { records, group, query: "q", rowGapPt: -1 },
          { records: 7, group, query: "q" },
          { records, group: "nope", query: "q" },
        ]) {
          try { paged.dataCompose(o); console.log("composed"); }
          catch (e) { console.log(e.name + ": " + e.message); }
        }
        "#,
    );
    assert_eq!(out.len(), 4, "{out:?}");
    assert!(out[0].contains("a row holds one copy or more"), "{out:?}");
    assert!(
        out[1].contains("the row gap must be zero or more points"),
        "{out:?}"
    );
    assert!(!out[2].contains("composed"), "{out:?}");
    assert!(out[3].contains("no group nope"), "{out:?}");
}

/// A preview measures every copy in a copy of the document and answers the
/// report: the document is as it was, and its undo has nothing new.
#[test]
fn a_preview_measures_the_copies_and_writes_nothing__feat__data_compose_repeat_group() {
    let mut model = blank();
    let out = run(
        &mut model,
        r#"
        const before = paged.query("textFrame").length;
        const records = { fields: ["sku", "name"], rows: [
          ["P-100", "Desk lamp"],
          ["P-101", "Brass floor lamp with pleated linen shade"],
        ] };
        const r = paged.dataCompose({ records, key: ["sku"], group, query: "lighting",
          preview: true });
        console.log(paged.query("textFrame").length === before ? "unchanged" : "changed");
        console.log(JSON.stringify(r));
        "#,
    );
    assert_eq!(out[out.len() - 2].trim_start_matches("[log] "), "unchanged");
    let r = report(&out);
    assert_eq!(r["preview"], true, "{r:#}");
    assert_eq!(r["copies"], 2);
    assert_eq!(r["placements"][1]["pageIndex"], 0);
    assert!(
        r["placements"][1]["height"].as_f64() > r["placements"][0]["height"].as_f64(),
        "{r:#}"
    );
}

/// A frame of the card named a picture placeholder: each copy's is linked
/// to its record's reference against the base given; an empty one leaves
/// the frame as designed.
#[test]
fn a_copys_picture_placeholder_is_linked_to_its_records_picture__feat__data_compose_repeat_group() {
    let mut model = blank();
    let out = run(
        &mut model,
        r#"
        const records = { fields: ["sku", "name", "photo"], rows: [
          ["P-100", "Desk lamp", "p100.png"],
          ["P-101", "Floor lamp", ""],
          ["P-102", "Clip-on lamp", "https://example.com/p102.png"],
        ] };
        const imageFields = {};
        imageFields[String(card).split(":")[1]] = "photo";
        console.log(JSON.stringify(paged.dataCompose({ records, key: ["sku"], group,
          query: "lighting", imageFields, imageBase: "/data", fit: "FillProportionally" })));
        "#,
    );
    let r = report(&out);
    assert_eq!(r["copies"], 3, "{r:#}");
    assert_eq!(
        r["placements"][0]["images"],
        serde_json::json!(["/data/p100.png"])
    );
    assert!(r["placements"][1].get("images").is_none(), "{r:#}");
    assert_eq!(
        r["placements"][2]["images"],
        serde_json::json!(["https://example.com/p102.png"]),
        "a URI passes through"
    );
    let uris: Vec<String> = model.links().into_iter().map(|l| l.uri).collect();
    assert!(uris.iter().any(|u| u == "/data/p100.png"), "{uris:?}");
}
