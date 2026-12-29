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

//! PM-0023 D9 — one rule writer (`paged_merge::rule`): a formatting rule a
//! plug-in's data engine evaluated (`doc.dataApply({ lowered: { kind: "rule"
//! } })`, the editor's) is written as `paged data apply` writes it, always a
//! document style: a cell style on the fired rows' cells (created in the same
//! batch), a paragraph or character style over a story range or each fired
//! record's paragraph, one undo step.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, CanvasOptions, PageId};
use paged_script::execute_script;
use serde_json::Value;

const SETUP: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const fired = (fires, apply, total = 3) => ({ scope: "q", fires, total, apply });
const rule = (result, target) =>
  parse(paged.dataApply({ lowered: { kind: "rule", binding: "sale", result, target } }));
const tried = (lowered) => {
  try { paged.dataApply({ lowered }); return "written"; }
  catch (e) { return String(e.message || e); }
};
const table = (rows) => ({
  region: "prices",
  columns: [
    { index: 0, header: "name", xPt: 0, widthPt: 80 },
    { index: 1, header: "price", xPt: 80, widthPt: 40 },
  ],
  rows: [["name", "price"], ...rows].map((cells, i) => ({
    cells, yPt: 14 * i, heightPt: 14, header: i === 0,
  })),
  rules: [],
  text: "",
  bounds: { widthPt: 120, heightPt: 14 * (rows.length + 1) },
});
"#;

fn script(model: &mut CanvasModel, body: &str) -> Value {
    let r = execute_script(model, &format!("{SETUP}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// A blank document with a paragraph style `Sale` and a text frame whose
/// story holds the paragraphs "A", "B" and "C": the story's id.
fn three_paragraphs() -> (CanvasModel, String) {
    let mut model = CanvasModel::new_blank("rule", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let page = model.scene().spreads[0].spread.pages[0]
        .self_id
        .clone()
        .unwrap();
    let out = model
        .apply_mutation(&Mutation::Batch {
            ops: vec![
                Mutation::CreateParagraphStyle {
                    self_id: Some("ParagraphStyle/Sale".into()),
                    name: Some("Sale".into()),
                    based_on: None,
                },
                Mutation::InsertTextFrame {
                    page_id: PageId(page),
                    bounds: (36.0, 36.0, 200.0, 300.0),
                },
                Mutation::BindCreated { handle: "f".into() },
                Mutation::InsertText {
                    story_id: "$h:f".into(),
                    offset: 0,
                    text: "A\nB\nC".into(),
                    cell: None,
                },
            ],
            label: None,
        })
        .expect("a story");
    let story = out.minted[0].story_id.clone().unwrap();
    (model, story)
}

fn styles(model: &CanvasModel, story: &str) -> Vec<Option<String>> {
    model
        .story_content(story)
        .unwrap()
        .paragraphs
        .iter()
        .map(|p| p.paragraph_style.clone())
        .collect()
}

#[test]
fn a_per_paragraph_rule_styles_each_fired_records_paragraph_in_one_undo_step__feat__data_rule_authoring(
) {
    let (mut model, story) = three_paragraphs();
    let before = styles(&model, &story);
    let r = script(
        &mut model,
        &format!(
            r#"
        const apply = {{ action: "paragraphStyle", name: "ParagraphStyle/Sale" }};
        console.log(JSON.stringify(rule(fired([0, 2, 7], apply),
          {{ kind: "storyParagraphs", storyId: "{story}", firstParagraph: 0 }})));
        "#
        ),
    );
    assert_eq!(r["outcome"], "written", "{r:#}");
    // Record 7 has no paragraph: it is skipped.
    assert_eq!(r["applied"], 2, "{r:#}");
    assert_eq!(r["fired"], 3, "{r:#}");
    let after = styles(&model, &story);
    assert_eq!(
        after[0].as_deref(),
        Some("ParagraphStyle/Sale"),
        "{after:?}"
    );
    assert_eq!(after[1], before[1], "{after:?}");
    assert_eq!(
        after[2].as_deref(),
        Some("ParagraphStyle/Sale"),
        "{after:?}"
    );
    // The paragraph ranges count no break: "B" is [1, 2), "C" [2, 3).
    assert_eq!(
        r["targets"],
        serde_json::json!([
            format!("storyRange:{story}@0..1"),
            format!("storyRange:{story}@2..3")
        ]),
        "{r:#}"
    );
    script(&mut model, "paged.undo(); console.log('{}');");
    assert_eq!(styles(&model, &story), before);
}

#[test]
fn a_story_range_rule_styles_the_range_only_when_a_record_fired__feat__data_rule_authoring() {
    let (mut model, story) = three_paragraphs();
    let r = script(
        &mut model,
        &format!(
            r#"
        const apply = {{ action: "paragraphStyle", name: "ParagraphStyle/Sale" }};
        const target = {{ kind: "storyRange", storyId: "{story}", start: 0, end: 3 }};
        const none = rule(fired([], apply), target);
        const some = rule(fired([1], apply), target);
        const mismatch = rule(fired([1], {{ action: "tableStyle", name: "Hot" }}), target);
        console.log(JSON.stringify({{ none, some, mismatch }}));
        "#
        ),
    );
    assert_eq!(r["none"]["outcome"], "kept", "{r:#}");
    assert_eq!(
        r["none"]["reason"], "the rule fired on nothing its target holds",
        "{r:#}"
    );
    assert_eq!(r["some"]["outcome"], "written", "{r:#}");
    assert_eq!(r["some"]["applied"], 1, "{r:#}");
    assert_eq!(r["mismatch"]["outcome"], "kept", "{r:#}");
    assert_eq!(
        r["mismatch"]["reason"], "a cell style does not apply to a storyRange target",
        "{r:#}"
    );
    assert!(styles(&model, &story)
        .iter()
        .all(|s| s.as_deref() == Some("ParagraphStyle/Sale")));
}

#[test]
fn a_table_rule_creates_its_cell_style_in_the_batch_that_styles_the_fired_rows__feat__data_rule_authoring(
) {
    let mut model = CanvasModel::new_blank("rule", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    let r = script(
        &mut model,
        r#"
        const placed = parse(paged.dataApply({ lowered: { kind: "table", binding: "prices",
          table: table([["Lamp", "39.90"], ["Chair", "89.00"], ["Desk", "120.00"]]), page: pid } }));
        const cell = (row, col) => parse(paged.get(`cell:${placed.tableId}/${row},${col}`, "appliedCellStyle"));
        const before = { one: cell(1, 1), two: cell(2, 1), three: cell(3, 1) };
        const report = rule(fired([0, 2], { action: "tableStyle", name: "Hot" }),
          { kind: "tableColumn", storyId: placed.story, tableId: placed.tableId, col: 1, headerRows: 1 });
        const after = { one: cell(1, 1), two: cell(2, 1), three: cell(3, 1) };
        paged.undo();
        const undone = { one: cell(1, 1), three: cell(3, 1) };
        console.log(JSON.stringify({ report, before, after, undone, tableId: placed.tableId }));
        "#,
    );
    let report = &r["report"];
    assert_eq!(report["outcome"], "written", "{r:#}");
    assert_eq!(report["style"], "CellStyle/Hot", "{r:#}");
    assert_eq!(report["applied"], 2, "{r:#}");
    let table = r["tableId"].as_str().unwrap();
    // Record i is row headerRows + i.
    assert_eq!(
        report["targets"],
        serde_json::json!([format!("cell:{table}/1,1"), format!("cell:{table}/3,1")]),
        "{r:#}"
    );
    assert!(r["after"]["one"].to_string().contains("Hot"), "{r:#}");
    assert_eq!(r["after"]["two"], r["before"]["two"], "{r:#}");
    assert!(r["after"]["three"].to_string().contains("Hot"), "{r:#}");
    // One undo takes the style and its cells back.
    assert_eq!(r["undone"]["one"], r["before"]["one"], "{r:#}");
    assert_eq!(r["undone"]["three"], r["before"]["three"], "{r:#}");
    assert!(
        !model
            .cell_styles()
            .iter()
            .any(|s| s.self_id == "CellStyle/Hot"),
        "the undo takes the minted style back too"
    );
}

#[test]
fn a_rule_handover_names_its_target__feat__data_rule_authoring() {
    let (mut model, story) = three_paragraphs();
    let r = script(
        &mut model,
        &format!(
            r#"
        const result = fired([0], {{ action: "paragraphStyle", name: "ParagraphStyle/Sale" }});
        console.log(JSON.stringify({{
          noTarget: tried({{ kind: "rule", result, target: {{ kind: "page", storyId: "{story}" }} }}),
          noStory: tried({{ kind: "rule", result, target: {{ kind: "storyRange", start: 0, end: 1 }} }}),
          openRange: tried({{ kind: "rule", result, target: {{ kind: "storyRange", storyId: "{story}", start: 0 }} }}),
          noTable: tried({{ kind: "rule", result: fired([0], {{ action: "tableStyle", name: "Hot" }}),
            target: {{ kind: "tableColumn", storyId: "{story}", col: 0 }} }}),
          staleTable: tried({{ kind: "rule", result: fired([0], {{ action: "tableStyle", name: "Hot" }}),
            target: {{ kind: "tableColumn", storyId: "{story}", tableId: "Tgone", col: 0 }} }}),
          noResult: tried({{ kind: "rule", target: {{ kind: "storyRange", storyId: "{story}", start: 0, end: 1 }} }}),
        }}));
        "#
        ),
    );
    let says = |k: &str, what: &str| {
        assert!(r[k].as_str().unwrap().contains(what), "{k}: {r:#}");
    };
    says("noTarget", "name the rule's target");
    says("noStory", "name the rule's story");
    says("openRange", "the rule's story range is incomplete");
    says("noTable", "has no table 0");
    says("staleTable", "has no table Tgone");
    says("noResult", "the evaluated rule (result)");
}
