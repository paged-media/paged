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

//! PM-0023 D9 — one variable writer (`paged_merge::variable`): the variables
//! a plug-in's data engine lowered (`doc.dataApply({ lowered: { kind:
//! "variable" } })`, the editor's) are the custom text variables `paged data
//! apply` sets, defined once and placed as instances where the caller says,
//! all in one undo step.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_script::execute_script;
use serde_json::Value;

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const v = (text) => ({ target: "x", text, hidden: false });
const lower = (o) => parse(paged.dataApply({ lowered: { kind: "variable", ...o } }));
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

fn blank() -> CanvasModel {
    CanvasModel::new_blank("variable", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document")
}

/// A text frame holding `text`: its `Self` and its story.
fn frame_with(model: &mut CanvasModel, text: &str) -> (String, String) {
    let page = model.scene().spreads[0].spread.pages[0]
        .self_id
        .clone()
        .unwrap();
    let out = model
        .apply_mutation(&Mutation::Batch {
            ops: vec![
                Mutation::InsertTextFrame {
                    page_id: PageId(page),
                    bounds: (200.0, 36.0, 260.0, 300.0),
                },
                Mutation::BindCreated { handle: "f".into() },
                Mutation::InsertText {
                    story_id: "$h:f".into(),
                    offset: 0,
                    text: text.into(),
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
    (id, m.story_id.clone().unwrap())
}

/// A story's runs: the variable each run is an instance of, and its text.
fn runs(model: &CanvasModel, story: &str) -> Vec<(Option<String>, String)> {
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
                .filter(|r| !r.text.is_empty())
                .map(|r| (r.text_variable.clone(), r.text.clone()))
                .collect()
        })
        .unwrap_or_default()
}

fn variables(model: &CanvasModel) -> usize {
    model
        .query("textVariable[name^=\"paged:\"]")
        .map(|v| v.len())
        .unwrap_or(0)
}

const PRICE: &str = "dTextVariablenpaged:price";

#[test]
fn a_lowered_variable_is_defined_and_placed_in_a_fresh_frame__feat__data_bind_text_variables() {
    let mut model = blank();
    let r = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ binding: "price", variable: v("39.90"), page: pid })));"#,
    );
    let placed = &r["placed"][0];
    assert_eq!(r["at"], "page", "{r:#}");
    assert_eq!(placed["created"], true, "{r:#}");
    assert_eq!(placed["variable"], PRICE, "{r:#}");
    assert!(
        placed["frame"]
            .as_str()
            .is_some_and(|f| f.starts_with("textFrame:")),
        "{r:#}"
    );
    let story = placed["story"].as_str().unwrap().to_string();
    assert_eq!(
        runs(&model, &story),
        [(Some(PRICE.to_string()), "39.90".to_string())]
    );
    assert_eq!(variables(&model), 1);

    // One undo step takes the frame, the instance and the definition.
    model.undo();
    assert_eq!(variables(&model), 0);
    assert!(runs(&model, &story).is_empty());
}

#[test]
fn several_variables_go_in_one_batch_and_a_second_instance_shares_the_definition__feat__data_bind_text_variables(
) {
    let mut model = blank();
    let (frame, story) = frame_with(&mut model, "Total");
    let r = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ variables: [
          { binding: "price", variable: v("39.90") },
          { binding: "sku-1", key: "sku", variable: { target: "x", text: "P-100", hidden: true } },
        ], page: pid })));"#,
    );
    let placed = r["placed"].as_array().unwrap();
    assert_eq!(placed.len(), 2, "{r:#}");
    assert_ne!(placed[0]["frame"], placed[1]["frame"], "a frame each");
    // A hidden value shows the key's token.
    let sku_story = placed[1]["story"].as_str().unwrap();
    assert_eq!(
        runs(&model, sku_story),
        [(
            Some("dTextVariablenpaged:sku".to_string()),
            "<sku>".to_string()
        )]
    );
    assert_eq!(variables(&model), 2);

    // The price again, into the frame the user selected: the definition is
    // set, not made twice, and both instances show the new value.
    let again = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ binding: "price", variable: v("44.90"), frame: "{frame}" }})));"#
        ),
    );
    assert_eq!(again["at"], "frame", "{again:#}");
    assert_eq!(again["placed"][0]["created"], false, "{again:#}");
    assert_eq!(again["placed"][0]["story"], story.as_str(), "{again:#}");
    assert_eq!(variables(&model), 2);
    assert_eq!(
        runs(&model, &story),
        [
            (Some(PRICE.to_string()), "44.90".to_string()),
            (None, "Total".to_string())
        ]
    );
    let first = placed[0]["story"].as_str().unwrap();
    assert_eq!(runs(&model, first)[0].1, "44.90");

    // One undo step: the old value back, the second instance gone.
    model.undo();
    assert_eq!(runs(&model, &story), [(None, "Total".to_string())]);
    assert_eq!(runs(&model, first)[0].1, "39.90");
}

#[test]
fn a_variable_lands_at_the_caret_point_of_a_story__feat__data_lower_content() {
    let mut model = blank();
    let (_, story) = frame_with(&mut model, "Price: now");
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ binding: "price", variable: v("39.90"), story: "{story}", caret: 7 }})));"#
        ),
    );
    assert_eq!(r["at"], "story", "{r:#}");
    let text: String = runs(&model, &story).into_iter().map(|(_, t)| t).collect();
    assert_eq!(text, "Price: 39.90now");
}

#[test]
fn a_variable_is_refused_where_no_story_frame_or_page_is__feat__data_lower_content() {
    let mut model = blank();
    let r = script(
        &mut model,
        r#"
        const rect = String(paged.insertFrame(pid, [100, 100, 200, 200]));
        const tries = [
          { binding: "price", variable: v("1") },
          { binding: "price", variable: v("1"), frame: rect },
          { binding: "price", variable: v("1"), frame: "nothing" },
          { binding: "price", variable: v("1"), page: "nothing" },
          { binding: "price", page: pid },
          { variables: [], page: pid },
        ].map((o) => {
          try { lower(o); return "written"; }
          catch (e) { return String(e.message || e); }
        });
        console.log(JSON.stringify({ tries }));
        "#,
    );
    let tries: Vec<&str> = r["tries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        tries[0].contains("name a story, a text frame or a page"),
        "{tries:?}"
    );
    assert!(tries[1].contains("not a text frame"), "{tries:?}");
    assert!(tries[2].contains("no text frame nothing"), "{tries:?}");
    assert!(tries[3].contains("refused"), "{tries:?}");
    assert!(tries[4].contains("is missing"), "{tries:?}");
    assert!(tries[5].contains("no variable to place"), "{tries:?}");
    assert_eq!(variables(&model), 0, "nothing written");
}

/// Two placeholder fields in a story, `x` at 0 and at 4: `x` + "A-B" + `x`.
fn two_fields(model: &mut CanvasModel) -> String {
    let (_, story) = frame_with(model, "A-B");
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
    story
}

fn text(model: &CanvasModel, story: &str) -> String {
    runs(model, story).into_iter().map(|(_, t)| t).collect()
}

#[test]
fn a_refresh_writes_its_values_back_to_front_in_one_undo_step__feat__data_bind_text_variables() {
    let mut model = blank();
    let story = two_fields(&mut model);
    assert_eq!(text(&model, &story), "xA-Bx");
    // Handed over front to back: written back to front, the first value's
    // growth moves no offset the second uses.
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "fieldValues", writes: [
              {{ key: "k0", value: "long", story: "{story}", offset: 0 }},
              {{ key: "k1", value: "yy", story: "{story}", offset: 4 }},
            ] }})));"#
        ),
    );
    assert_eq!(r["written"], 2, "{r:#}");
    assert_eq!(text(&model, &story), "longA-Byy");
    model.undo();
    assert_eq!(text(&model, &story), "xA-Bx");
}

#[test]
fn a_value_write_the_engine_refuses_is_skipped_and_the_rest_written__feat__data_bind_text_variables(
) {
    let mut model = blank();
    let story = two_fields(&mut model);
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "fieldValues", writes: [
              {{ key: "k0", value: "a", story: "{story}", offset: 0 }},
              {{ key: "k9", value: "b", story: "{story}", offset: 2 }},
              {{ key: "k1", value: "c", story: "{story}", offset: 4 }},
            ] }})));"#
        ),
    );
    assert_eq!(r["written"], 2, "{r:#}");
    assert_eq!(r["skipped"][0]["key"], "k9", "{r:#}");
    assert_eq!(text(&model, &story), "aA-Bc");
}

#[test]
fn the_document_label_rides_the_engine_s_write_in_its_undo_step__feat__data_plugin_persistence() {
    const KEY: &str = "x-paged:media.paged.data";
    let label = |m: &CanvasModel| {
        m.scene()
            .designmap
            .labels
            .iter()
            .find(|(k, _)| k == KEY)
            .map(|(_, v)| v.clone())
    };
    let mut model = blank();
    let r = script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ binding: "price", variable: v("39.90"), page: pid,
          docLabel: { key: "x-paged:media.paged.data", value: JSON.stringify({ v: 1, data: { session: "0123456789abcdef" } }) } })));"#,
    );
    assert_eq!(r["label"], "written", "{r:#}");
    assert!(label(&model).is_some_and(|v| v.contains("0123456789abcdef")));
    // One undo step takes the variable and the label back.
    model.undo();
    assert_eq!(variables(&model), 0);
    assert_eq!(label(&model), None);

    // A write that changes nothing carries no label.
    let story = two_fields(&mut model);
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "fieldValues", writes: [
              {{ key: "k9", value: "b", story: "{story}", offset: 2 }},
            ], docLabel: {{ key: "x-paged:media.paged.data", value: "{{}}" }} }})));"#
        ),
    );
    assert_eq!(r["written"], 0, "{r:#}");
    assert!(r.get("label").is_none(), "{r:#}");
    assert_eq!(label(&model), None);
}

/// Two text frames, `<<name>> costs <<price>>` and `Total: <<price>>`: their
/// stories.
fn two_designs(model: &mut CanvasModel) -> (String, String) {
    let (_, card) = frame_with(model, "<<name>> costs <<price>>");
    let (_, total) = frame_with(model, "Total: <<price>>");
    (card, total)
}

#[test]
fn a_dropped_record_replaces_its_field_spans_with_variables_in_one_undo_step__feat__data_bind_text_variables(
) {
    let mut model = blank();
    let (card, total) = two_designs(&mut model);
    // Handed over front to back, a key in two stories: each span becomes an
    // instance, the variable defined once.
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "variableSpans", spans: [
              {{ binding: "r-name", key: "name", value: "Chair", story: "{card}", start: 0, end: 8 }},
              {{ binding: "r-price", key: "price", value: "12.00", story: "{card}", start: 15, end: 24 }},
              {{ binding: "r-price", key: "price", value: "12.00", story: "{total}", start: 7, end: 16 }},
            ] }})));"#
        ),
    );
    let placed = r["placed"].as_array().expect("placed");
    assert_eq!(placed.len(), 3, "{r:#}");
    assert_eq!(text(&model, &card), "Chair costs 12.00");
    assert_eq!(text(&model, &total), "Total: 12.00");
    assert_eq!(
        runs(&model, &card)
            .into_iter()
            .filter_map(|(v, t)| v.map(|v| (v, t)))
            .collect::<Vec<_>>(),
        vec![
            ("dTextVariablenpaged:name".to_string(), "Chair".to_string()),
            (PRICE.to_string(), "12.00".to_string()),
        ]
    );
    assert_eq!(variables(&model), 2);
    // Only the row that defined a variable says it created it.
    let created: Vec<_> = placed.iter().filter(|p| p["created"] == true).collect();
    assert_eq!(created.len(), 2, "{r:#}");
    model.undo();
    assert_eq!(text(&model, &card), "<<name>> costs <<price>>");
    assert_eq!(text(&model, &total), "Total: <<price>>");
    assert_eq!(variables(&model), 0);
}

#[test]
fn a_dropped_record_reuses_a_variable_the_document_defines__feat__data_bind_text_variables() {
    let mut model = blank();
    let (card, _) = two_designs(&mut model);
    script(
        &mut model,
        r#"console.log(JSON.stringify(lower({ binding: "price", variable: v("1.00"), page: pid })));"#,
    );
    assert_eq!(variables(&model), 1);
    let r = script(
        &mut model,
        &format!(
            r#"console.log(JSON.stringify(lower({{ kind: "variableSpans", spans: [
              {{ key: "price", value: "12.00", story: "{card}", start: 15, end: 24 }},
            ] }})));"#
        ),
    );
    assert_eq!(r["placed"][0]["created"], false, "{r:#}");
    assert_eq!(r["placed"][0]["variable"], PRICE, "{r:#}");
    assert_eq!(variables(&model), 1);
    // The definition's contents follow the record: every instance shows it.
    assert_eq!(text(&model, &card), "<<name>> costs 12.00");
}

#[test]
fn a_span_handover_names_what_it_lacks__feat__data_bind_text_variables() {
    let mut model = blank();
    let (card, _) = two_designs(&mut model);
    let r = script(
        &mut model,
        &format!(
            r#"const tried = (o) => {{ try {{ lower(o); return "written"; }} catch (e) {{ return String(e.message || e); }} }};
            console.log(JSON.stringify({{
              none: tried({{ kind: "variableSpans" }}),
              empty: tried({{ kind: "variableSpans", spans: [] }}),
              noRange: tried({{ kind: "variableSpans", spans: [{{ key: "k", story: "{card}" }}] }}),
              reversed: tried({{ kind: "variableSpans", spans: [{{ key: "k", story: "{card}", start: 8, end: 2 }}] }}),
            }}));"#
        ),
    );
    let says = |k: &str, what: &str| {
        assert!(r[k].as_str().unwrap().contains(what), "{k}: {r:#}");
    };
    says("none", "name the spans to replace");
    says("empty", "no span to replace");
    says("noRange", "names no range");
    says("reversed", "ends before it starts");
    assert_eq!(text(&model, &card), "<<name>> costs <<price>>");
}
