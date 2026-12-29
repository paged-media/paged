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

//! PM-0023 D9 — one data set writer (`paged_merge::data_set`): a data set's
//! rows as the data engine captured them (`doc.dataApply({ lowered: { kind:
//! "dataSet" } })`, the editor's) go in one batch, one undo step however many
//! variables it moves: text into its placeholder field or text variable, a
//! picture into its frame, a visibility, a property; a row with nowhere to
//! land, or that the document refuses, is reported with why.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_script::execute_script;
use serde_json::{json, Value};

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const text = (variable, text) => ({ variable, kind: "text", text, applicable: true });
const apply = (o) => parse(paged.dataApply({ lowered: { kind: "dataSet", ...o } }));
const tried = (lowered) => {
  try { paged.dataApply({ lowered }); return "written"; }
  catch (e) { return String(e.message || e); }
};
const get = (address, path) => parse(paged.get(address, path));
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// A blank document with a text frame reading `A-B` between two placeholder
/// fields (`k0` at 0, `k1` at 4): the frame's address and its story.
fn fixture() -> (CanvasModel, String, String) {
    let mut model = CanvasModel::new_blank("data-set", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let page = model.scene().spreads[0].spread.pages[0]
        .self_id
        .clone()
        .unwrap();
    let out = model
        .apply_mutation(&Mutation::Batch {
            ops: vec![
                Mutation::InsertTextFrame {
                    page_id: PageId(page),
                    bounds: (36.0, 36.0, 96.0, 300.0),
                },
                Mutation::BindCreated { handle: "f".into() },
                Mutation::InsertText {
                    story_id: "$h:f".into(),
                    offset: 0,
                    text: "A-B".into(),
                    cell: None,
                },
            ],
            label: None,
        })
        .expect("a text frame");
    let m = &out.minted[0];
    let id = match &m.element {
        paged_canvas::element_selection::ElementId::TextFrame(id) => id.clone(),
        other => panic!("{other:?}"),
    };
    let story = m.story_id.clone().unwrap();
    for (key, offset) in [("k0", 0), ("k1", 4)] {
        model
            .apply_mutation(&Mutation::InsertField {
                story_id: story.clone(),
                offset,
                field: paged_mutate::FieldKind::Placeholder {
                    plugin: "media.paged.data".into(),
                    key: key.into(),
                    value: Some("x".into()),
                },
                content_offset: None,
            })
            .expect("a placeholder field");
    }
    (model, format!("textFrame:{id}"), story)
}

fn story_text(model: &CanvasModel, story: &str) -> String {
    model
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == story)
        .map(|s| {
            s.story
                .paragraphs
                .iter()
                .flat_map(|p| &p.runs)
                .map(|r| r.text.as_str())
                .collect()
        })
        .unwrap_or_default()
}

fn link(model: &CanvasModel, raw: &str) -> Option<String> {
    model
        .scene()
        .spreads
        .iter()
        .flat_map(|p| &p.spread.rectangles)
        .find(|r| r.self_id.as_deref() == Some(raw))
        .and_then(|r| r.image_link.clone())
}

#[test]
fn a_data_set_is_written_in_one_batch_one_undo_step__feat__data_dataset_palette() {
    let (mut model, frame, story) = fixture();
    assert_eq!(story_text(&model, &story), "xA-Bx");
    let r = script(
        &mut model,
        &format!(
            r#"
        const rect = String(paged.insertFrame(pid, [120, 36, 220, 136]));
        const raw = rect.split(":")[1];
        const report = apply({{
          applies: [
            text("k0", "Desk lamp"),
            text("k1", "39.90"),
            {{ variable: "photo", kind: "image", href: "asset:p-100", applicable: true }},
            {{ variable: "shown", kind: "visibility", visible: false, applicable: true }},
            {{ variable: "weight", kind: "property", applicable: true,
               property: {{ target: {{ selector: rect }}, path: "frameStrokeWeight",
                            outcome: {{ outcome: "write", value: 3 }} }} }},
            {{ variable: "chart", kind: "graphData", applicable: false,
               note: "graph-data variables are kept in the library" }},
            text("gone", "never"),
          ],
          targets: {{
            fields: {{
              k0: {{ storyId: "{story}", offset: 0 }},
              k1: {{ storyId: "{story}", offset: 4 }},
            }},
            frames: {{ photo: raw }},
            elements: {{ shown: "{frame}" }},
          }},
        }});
        const after = {{
          visible: get("{frame}", "elementVisible"),
          weight: get(rect, "frameStrokeWeight"),
        }};
        console.log(JSON.stringify({{ report, after, raw, rect }}));
        "#
        ),
    );
    let report = &r["report"];
    assert_eq!(report["undoSteps"], 1, "{r:#}");
    assert_eq!(
        report["written"],
        json!({ "k0": 1, "k1": 1, "photo": 1, "shown": 1, "weight": 1 }),
        "{r:#}"
    );
    let skipped = report["skipped"].as_object().expect("skipped");
    assert_eq!(skipped.len(), 2, "{r:#}");
    assert!(
        skipped["chart"]
            .as_str()
            .unwrap()
            .contains("kept in the library"),
        "{r:#}"
    );
    assert!(
        skipped["gone"]
            .as_str()
            .unwrap()
            .contains("no placeholder field"),
        "{r:#}"
    );
    // Back to front: the first value's length moves no offset the second uses.
    assert_eq!(story_text(&model, &story), "Desk lampA-B39.90");
    let raw = r["raw"].as_str().unwrap();
    assert_eq!(link(&model, raw).as_deref(), Some("asset:p-100"));
    assert_eq!(r["after"]["visible"]["value"], false, "{r:#}");
    assert_eq!(r["after"]["weight"]["value"], 3.0, "{r:#}");
    // One undo takes the whole set back.
    model.undo();
    assert_eq!(story_text(&model, &story), "xA-Bx");
    assert_eq!(link(&model, raw), None);
    let undone = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify({{ visible: get("{frame}", "elementVisible") }}));"#
        ),
    );
    assert_eq!(undone["visible"]["value"], true, "{undone:#}");
}

#[test]
fn a_row_the_document_refuses_is_reported_and_the_rest_written__feat__data_dataset_palette() {
    let (mut model, _, story) = fixture();
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(apply({{
          applies: [
            text("k0", "a"),
            text("k9", "b"),
            text("k1", "c"),
            {{ variable: "shown", kind: "visibility", visible: false, applicable: true }},
            {{ variable: "photo", kind: "image", applicable: true }},
          ],
          targets: {{
            fields: {{
              k0: {{ storyId: "{story}", offset: 0 }},
              k9: {{ storyId: "{story}", offset: 2 }},
              k1: {{ storyId: "{story}", offset: 4 }},
            }},
            elements: {{ shown: "uGone" }},
            frames: {{ photo: "uAlsoGone" }},
          }},
        }})));"#
        ),
    );
    assert_eq!(r["written"], json!({ "k0": 1, "k1": 1 }), "{r:#}");
    let says = |k: &str, what: &str| {
        let why = r["skipped"][k].as_str().unwrap_or_default();
        assert!(why.contains(what), "{k}: {r:#}");
    };
    says("k9", "refused");
    says("shown", "no element uGone");
    says("photo", "not URI-addressable");
    assert_eq!(story_text(&model, &story), "aA-Bc");
}

#[test]
fn a_data_set_handover_names_what_it_lacks__feat__data_dataset_palette() {
    let (mut model, _, story) = fixture();
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify({{
          noRows: tried({{ kind: "dataSet", targets: {{}} }}),
          empty: tried({{ kind: "dataSet", applies: [], targets: {{}} }}),
          noStory: tried({{ kind: "dataSet", applies: [text("k0", "a")],
            targets: {{ fields: {{ k0: {{ offset: 0 }} }} }} }}),
          noOffset: tried({{ kind: "dataSet", applies: [text("k0", "a")],
            targets: {{ fields: {{ k0: {{ storyId: "{story}" }} }} }} }}),
        }}));"#
        ),
    );
    let says = |k: &str, what: &str| {
        assert!(r[k].as_str().unwrap().contains(what), "{k}: {r:#}");
    };
    says("noRows", "the data set's rows (applies)");
    says("empty", "no data set row to apply");
    says("noStory", "names no story");
    says("noOffset", "names no offset");
    assert_eq!(story_text(&model, &story), "xA-Bx");
}
