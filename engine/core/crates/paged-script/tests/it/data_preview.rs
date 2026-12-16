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

//! Engine ADR 1382 — what a write of lowered content would leave
//! (`doc.dataApply({ lowered, preview })`): the writers of `lowered` run on a
//! copy, and the stories it leaves overset, the copy's pages and a page of it
//! drawn are the answer. The document is untouched.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const lower = (lowered, preview) => parse(paged.dataApply({ lowered, ...(preview ? { preview } : {}) }));
const name = (text) => ({ kind: "variable", binding: "name", page: pid, variable: { target: "x", text, hidden: false } });
const refused = (f) => { try { f(); return ""; } catch (e) { return String(e.message ?? e); } };
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// A blank page with a face to set its text in: without one nothing is
/// measured, so nothing is overset.
fn blank() -> CanvasModel {
    let inter = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
    let options = CanvasOptions {
        fonts: vec![std::fs::read(inter).expect("Inter")],
        ..Default::default()
    };
    CanvasModel::new_blank("preview", 420.0, 595.0, options).expect("a blank document")
}

#[test]
fn a_preview_of_lowered_content_writes_a_copy__feat__data_bind_preview_step() {
    let mut model = blank();
    let before = (model.last_applied_seq(), model.document_revision());
    let seen = script(
        &mut model,
        r#"console.log(JSON.stringify(lower(name("Desk lamp"), { page: pid, widthPx: 200 })));"#,
    );
    assert_eq!(seen["preview"], true);
    assert_eq!(seen["pages"], 1);
    assert_eq!(seen["overset"], serde_json::json!([]));
    assert!(seen["report"].is_object(), "{seen}");
    let drawn = &seen["snapshot"];
    assert_eq!(drawn["widthPx"], 200);
    // A PNG's signature, in base64.
    assert!(
        drawn["png"].as_str().unwrap().starts_with("iVBORw0KGgo"),
        "{drawn}"
    );
    assert_eq!(
        before,
        (model.last_applied_seq(), model.document_revision()),
        "the document is untouched"
    );
    assert!(model.undo().is_none());
    // No page asked for: none is drawn.
    let seen = script(
        &mut model,
        r#"console.log(JSON.stringify(lower(name("Desk lamp"), {})));"#,
    );
    assert!(seen.get("snapshot").is_none(), "{seen}");
}

#[test]
fn a_preview_names_the_stories_a_value_would_leave_overset__feat__data_bind_preview_step() {
    let mut model = blank();
    script(&mut model, r#"lower(name("Lamp")); console.log("{}");"#);
    let long = "pleated linen ".repeat(400);
    let seen = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "several", parts: [name("{long}")] }}, {{}})));"#
        ),
    );
    assert_eq!(seen["oversetBefore"], serde_json::json!([]));
    assert!(
        !seen["overset"].as_array().unwrap().is_empty(),
        "{}",
        seen["overset"]
    );
    assert!(model.scene().stories.iter().all(|s| !s
        .story
        .paragraphs
        .iter()
        .any(|p| p.runs.iter().any(|r| r.text.contains("pleated")))));
}

#[test]
fn several_contents_are_one_undo_step_and_all_or_none__feat__data_lower_content() {
    let mut model = blank();
    let seen = script(
        &mut model,
        r#"
        const other = { ...name("39.90"), binding: "price" };
        const why = refused(() => lower({ kind: "several", parts: [name("Lamp"), { kind: "image", binding: "photo" }] }));
        const stories = parse(paged.stories()).length;
        const r = lower({ kind: "several", parts: [name("Lamp"), other] });
        console.log(JSON.stringify({ why, stories, parts: r.parts.length, after: parse(paged.stories()).length }));
        "#,
    );
    assert!(
        seen["why"]
            .as_str()
            .unwrap()
            .contains("name the graphic frame"),
        "{seen}"
    );
    assert_eq!(seen["stories"], 0, "a refused part leaves nothing written");
    assert_eq!(seen["parts"], 2);
    assert_eq!(seen["after"], 2);
    model.undo().expect("one step takes both back");
    assert!(model.undo().is_none());
}

#[test]
fn a_preview_goes_with_lowered_content__feat__data_bind_preview_step() {
    let mut model = blank();
    let seen = script(
        &mut model,
        r#"console.log(JSON.stringify(refused(() => paged.dataApply({ preview: {} }))));"#,
    );
    assert!(seen.as_str().unwrap().contains("dataCandidate"), "{seen}");
}
