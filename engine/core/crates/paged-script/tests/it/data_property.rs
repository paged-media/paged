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

//! PM-0023 D9 — one property writer (`paged_merge::property`): the property
//! and visibility bindings a plug-in's data engine resolved (`doc.dataApply({
//! lowered: { kind: "properties" } })`, the editor's) are written as `paged
//! data apply` writes them, every selector resolved once, a literal colour's
//! swatch minted once, in one batch, one undo step.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_script::execute_script;
use serde_json::Value;

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const write = (value, color) => ({ outcome: "write", value, ...(color ? { color } : {}) });
const apply = (binding, target, path, outcome) =>
  ({ binding, property: { target, path, outcome } });
const lower = (applies, hosts) =>
  parse(paged.dataApply({ lowered: { kind: "properties", applies, ...(hosts ? { hosts } : {}) } }));
const get = (address, path) => parse(paged.get(address, path));
const red = { name: "R=255 G=0 B=0", spec: { space: "RGB", value: [255, 0, 0] } };
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// A blank document with two text frames: their addresses.
fn two_frames() -> (CanvasModel, String, String) {
    let mut model = CanvasModel::new_blank("property", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let page = model.scene().spreads[0].spread.pages[0]
        .self_id
        .clone()
        .unwrap();
    let mut frame = |top: f32| {
        let out = model
            .apply_mutation(&Mutation::Batch {
                ops: vec![
                    Mutation::InsertTextFrame {
                        page_id: PageId(page.clone()),
                        bounds: (top, 36.0, top + 60.0, 300.0),
                    },
                    Mutation::BindCreated { handle: "f".into() },
                ],
                label: None,
            })
            .expect("a text frame");
        match &out.minted[0].element {
            paged_canvas::element_selection::ElementId::TextFrame(id) => {
                format!("textFrame:{id}")
            }
            other => panic!("{other:?}"),
        }
    };
    let (a, b) = (frame(36.0), frame(200.0));
    (model, a, b)
}

#[test]
fn properties_and_visibility_go_in_one_batch_one_undo_step__feat__data_bind_property() {
    let (mut model, a, b) = two_frames();
    let r = script(
        &mut model,
        &format!(
            r#"
        const before = get("{b}", "frameStrokeWeight");
        const report = lower([
          apply("shown", {{ selector: "{a}" }}, "elementVisible", write(false)),
          apply("weight", {{ selector: "{b}" }}, "frameStrokeWeight", write(3)),
          apply("fill", {{ selector: "{b}" }}, "frameFillColor", write("red", red)),
        ]);
        const after = {{
          visible: get("{a}", "elementVisible"),
          weight: get("{b}", "frameStrokeWeight"),
          fill: get("{b}", "frameFillColor"),
        }};
        paged.undo();
        console.log(JSON.stringify({{
          report, after, before,
          undone: {{
            visible: get("{a}", "elementVisible"),
            weight: get("{b}", "frameStrokeWeight"),
          }},
        }}));
        "#
        ),
    );
    let report = &r["report"];
    assert_eq!(report["applied"], 3, "{r:#}");
    assert_eq!(report["undoSteps"], 1, "{r:#}");
    assert_eq!(
        report["written"],
        serde_json::json!({ "shown": 1, "weight": 1, "fill": 1 }),
        "{r:#}"
    );
    assert_eq!(report["skipped"], serde_json::json!({}), "{r:#}");
    assert_eq!(r["after"]["visible"]["value"], false, "{r:#}");
    assert_eq!(r["after"]["weight"]["value"], 3.0, "{r:#}");
    // The literal colour is the swatch minted for it, in the same batch.
    assert!(
        r["after"]["fill"].to_string().contains("R=255 G=0 B=0"),
        "{r:#}"
    );
    // One undo takes the three writes back.
    assert_eq!(r["undone"]["visible"]["value"], true, "{r:#}");
    assert_eq!(r["undone"]["weight"], r["before"], "{r:#}");
}

#[test]
fn a_refused_write_is_reported_and_the_rest_written__feat__data_bind_property() {
    let (mut model, a, b) = two_frames();
    let r = script(
        &mut model,
        &format!(
            r#"
        const report = lower([
          apply("kept", {{ selector: "{a}" }}, "frameStrokeWeight",
            {{ outcome: "keep", reason: "the source has no value" }}),
          apply("failed", {{ selector: "{a}" }}, "frameStrokeWeight",
            {{ outcome: "fail", message: "not a number" }}),
          apply("nowhere", {{ selector: "textFrame[name=nope]" }}, "elementVisible", write(false)),
          apply("badValue", {{ selector: "{a}" }}, "frameStrokeWeight", write("thick")),
          apply("noSwatch", {{ selector: "{a}" }}, "frameFillColor",
            write("Brand", {{ name: "Brand" }})),
          apply("host", "host", "elementVisible", write(false)),
          apply("weight", {{ selector: "{b}" }}, "frameStrokeWeight", write(2)),
        ]);
        console.log(JSON.stringify({{ report, weight: get("{b}", "frameStrokeWeight") }}));
        "#
        ),
    );
    let report = &r["report"];
    assert_eq!(report["applied"], 1, "{r:#}");
    assert_eq!(
        report["written"],
        serde_json::json!({ "weight": 1 }),
        "{r:#}"
    );
    let skipped = &report["skipped"];
    assert_eq!(skipped["kept"], "the source has no value", "{r:#}");
    assert_eq!(skipped["failed"], "not a number", "{r:#}");
    assert!(
        skipped["nowhere"]
            .as_str()
            .unwrap()
            .contains("names nothing"),
        "{r:#}"
    );
    assert!(
        skipped["badValue"]
            .as_str()
            .unwrap()
            .starts_with(&format!("{a}: ")),
        "{r:#}"
    );
    assert_eq!(
        skipped["noSwatch"], "no swatch named \"Brand\" in this document",
        "{r:#}"
    );
    assert_eq!(skipped["host"], "a host target outside a label", "{r:#}");
    let rows = report["rows"].as_array().unwrap();
    let kept = rows.iter().find(|r| r["binding"] == "kept").unwrap();
    assert_eq!(kept["outcome"], "kept", "{r:#}");
    assert_eq!(r["weight"]["value"], 2.0, "{r:#}");
}

#[test]
fn a_host_target_is_the_selector_the_caller_names_and_a_swatch_is_minted_once__feat__data_variable_visibility(
) {
    let (mut model, a, b) = two_frames();
    let r = script(
        &mut model,
        &format!(
            r#"
        const first = lower(
          [
            apply("badge", "host", "elementVisible", write(false)),
            apply("fillA", {{ selector: "{a}" }}, "frameFillColor", write("red", red)),
            apply("fillB", {{ selector: "{b}" }}, "frameFillColor", write("red", red)),
          ],
          {{ badge: "{a}" }},
        );
        const swatches = parse(paged.swatches()).length;
        const again = lower([
          apply("fillB", {{ selector: "{b}" }}, "frameFillColor", write("red", red)),
        ]);
        console.log(JSON.stringify({{
          first, again, swatches,
          swatchesAfter: parse(paged.swatches()).length,
          visible: get("{a}", "elementVisible"),
          fillA: get("{a}", "frameFillColor"),
          fillB: get("{b}", "frameFillColor"),
        }}));
        "#
        ),
    );
    assert_eq!(r["first"]["applied"], 3, "{r:#}");
    assert_eq!(r["visible"]["value"], false, "{r:#}");
    assert_eq!(r["fillA"], r["fillB"], "{r:#}");
    // A second apply finds the swatch the first minted.
    assert_eq!(r["again"]["applied"], 1, "{r:#}");
    assert_eq!(r["swatches"], r["swatchesAfter"], "{r:#}");
}

#[test]
fn a_properties_handover_names_its_writes__feat__data_bind_property() {
    let (mut model, _, _) = two_frames();
    let r = script(
        &mut model,
        r#"
        const tried = (lowered) => {
          try { paged.dataApply({ lowered }); return "written"; }
          catch (e) { return String(e.message || e); }
        };
        console.log(JSON.stringify({
          none: tried({ kind: "properties", applies: [] }),
          shapeless: tried({ kind: "properties", applies: [{ binding: "x" }] }),
        }));
        "#,
    );
    assert!(
        r["none"].as_str().unwrap().contains("no property to write"),
        "{r:#}"
    );
    assert!(
        r["shapeless"]
            .as_str()
            .unwrap()
            .contains("the lowered properties (applies)"),
        "{r:#}"
    );
}
