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

//! Engine ADR 1533 — the document's design constraints measured, and
//! repaired: what `lookup` answers and what `repairConstraint` moves.

use super::item_sets::idml_of;
use paged_canvas::channel::Mutation;
use paged_canvas::constraints::{ConstraintResult, ConstraintStatus, UnmeasuredReason, LABEL};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::{CanvasModel, CanvasOptions, ElementId};
use serde_json::{json, Value};

/// A left and a right page, 600 pt square, margins 36, 50 and 40, 30 pt.
/// `h` holds four lines, `n` one of them it has no room for.
const SPREAD: &str = r#"<Spread Self="s" PageCount="2" BindingLocation="1">
    <Page Self="p1" GeometricBounds="0 0 600 600" ItemTransform="1 0 0 1 -600 0">
      <MarginPreference Top="36" Bottom="30" Left="50" Right="40" ColumnCount="1" ColumnGutter="12"/>
    </Page>
    <Page Self="p2" GeometricBounds="0 0 600 600">
      <MarginPreference Top="36" Bottom="30" Left="50" Right="40" ColumnCount="1" ColumnGutter="12"/>
    </Page>
    <Rectangle Self="a" GeometricBounds="0 0 50 100" ItemTransform="1 0 0 1 72 100"/>
    <Rectangle Self="b" GeometricBounds="0 0 50 100" ItemTransform="1 0 0 1 182 104.5"/>
    <Rectangle Self="c" GeometricBounds="0 0 50 100" ItemTransform="1 0 0 1 312 100"/>
    <Rectangle Self="q" GeometricBounds="0 0 10 20" ItemTransform="0 1 -1 0 100 300"/>
    <Rectangle Self="l" GeometricBounds="0 0 30 100" ItemTransform="1 0 0 1 -590 36"/>
    <Rectangle Self="off" GeometricBounds="0 0 30 100" ItemTransform="1 0 0 1 3000 3000"/>
    <TextFrame Self="h" ParentStory="st" GeometricBounds="0 0 200 200" ItemTransform="1 0 0 1 50 350"/>
    <TextFrame Self="t" ParentStory="su" GeometricBounds="0 0 200 200" ItemTransform="1 0 0 1 300 353"/>
    <TextFrame Self="n" ParentStory="sv" GeometricBounds="0 0 20 200" ItemTransform="1 0 0 1 50 200"/>
  </Spread>"#;

fn story(id: &str, lines: &[&str]) -> String {
    let paragraph = |t: &&str| {
        format!(
            r#"<ParagraphStyleRange><CharacterStyleRange PointSize="12"><Content>{t}</Content></CharacterStyleRange></ParagraphStyleRange>"#
        )
    };
    let body: String = lines.iter().map(paragraph).collect();
    format!(r#"<Story Self="{id}">{body}</Story>"#)
}

fn load(constraints: Value) -> CanvasModel {
    let four = story("st", &["One", "Two", "Three", "Four"]);
    let one = story("su", &["One"]);
    let over = story("sv", &["One", "Two", "Three"]);
    let idml = idml_of(&[
        ("Spread", "Spreads/s.xml", SPREAD),
        ("Story", "Stories/st.xml", &four),
        ("Story", "Stories/su.xml", &one),
        ("Story", "Stories/sv.xml", &over),
    ]);
    let inter = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
    let options = CanvasOptions {
        fonts: vec![std::fs::read(inter).expect("Inter")],
        ..CanvasOptions::default()
    };
    let mut m = CanvasModel::load("constraints", &idml, options).expect("load");
    let label = json!({ "v": 1, "data": { "constraints": constraints } });
    m.apply_mutation(&Mutation::SetDocumentMetadata {
        key: LABEL.into(),
        value: Some(label.to_string()),
        caller: None,
    })
    .expect("the label");
    m
}

fn rects(ids: &[&str]) -> Value {
    ids.iter()
        .map(|id| json!({ "kind": "rectangle", "id": id }))
        .collect()
}

fn text(ids: &[&str]) -> Value {
    ids.iter()
        .map(|id| json!({ "kind": "textFrame", "id": id }))
        .collect()
}

fn one(kind: &str, members: Value, params: Value) -> Value {
    json!([{ "id": "x", "kind": kind, "members": members, "params": params }])
}

fn all(m: &CanvasModel) -> Vec<ConstraintResult> {
    match m.lookup(&LookupQuery::Constraints { ids: None }) {
        LookupAnswer::Constraints(all) => all,
        other => panic!("{other:?}"),
    }
}

/// What one constraint measures, as the wire says it, and each move of its
/// fix as `[member, dx, dy]`.
fn measured(kind: &str, members: Value, params: Value) -> (Value, Value) {
    let m = load(one(kind, members, params));
    let found = serde_json::to_value(&all(&m)[0]).unwrap();
    let moves = found["fix"]["moves"].as_array().cloned();
    let moves = moves
        .unwrap_or_default()
        .iter()
        .map(|v| json!([v["member"]["id"], v["dx"], v["dy"]]))
        .collect();
    (found["measure"].clone(), moves)
}

#[test]
fn each_kind_says_how_far_it_is_off_and_what_would_mend_it() {
    let rows = [
        (
            measured("align", rects(&["a", "b", "c"]), json!({ "edge": "top" })),
            json!({ "kind": "align", "edge": "top", "at": 100.0, "offsets": [0.0, 4.5, 0.0], "worst": 4.5 }),
            json!([["b", 0.0, -4.5]]),
        ),
        // The even gap keeps the first and the last where they are, in
        // whatever order the record names them.
        (
            measured(
                "equal-spacing",
                rects(&["c", "a", "b"]),
                json!({ "axis": "horizontal" }),
            ),
            json!({ "kind": "equal-spacing", "gaps": [10.0, 30.0], "min": 10.0, "max": 30.0, "target": 20.0 }),
            json!([["b", 10.0, 0.0]]),
        ),
        (
            measured("min-gap", rects(&["b", "a"]), json!({ "gap": 14.5 })),
            json!({ "kind": "min-gap", "gap": 10.0, "required": 14.5, "axis": "horizontal" }),
            json!([["a", -4.5, 0.0]]),
        ),
        (
            measured("max-lines", text(&["h"]), json!({ "lines": 3 })),
            json!({ "kind": "max-lines", "lines": 4, "max": 3, "overset": false }),
            json!([]),
        ),
        (
            measured("fits", text(&["n"]), json!({})),
            json!({ "kind": "fits", "overset": true }),
            json!([]),
        ),
        // The outer margin is the right one of a right page, the left one
        // of a left page.
        (
            measured("margin", rects(&["c"]), json!({ "margin": "outer" })),
            json!({ "kind": "margin", "margin": "outer", "side": "right", "offsets": [-148.0], "worst": 148.0 }),
            json!([["c", 148.0, 0.0]]),
        ),
        // First baselines, one size of type three points lower.
        (
            measured("align", text(&["h", "t"]), json!({ "edge": "baseline" })),
            json!({ "kind": "align", "edge": "baseline", "at": 361.63_f32, "offsets": [0.0, 3.0], "worst": 3.0 }),
            json!([["t", 0.0, -3.0]]),
        ),
        (
            measured("fits", text(&["h"]), json!({})),
            json!({ "kind": "fits", "overset": false }),
            json!([]),
        ),
    ];
    for ((measure, moves), want, want_moves) in rows {
        assert_eq!(measure, want);
        assert_eq!(moves, want_moves, "{want}");
    }
}

#[test]
fn a_repair_is_one_step_and_what_it_cannot_do_it_refuses() {
    let mut m = load(json!([
        { "id": "row", "kind": "align", "members": rects(&["a", "b"]), "params": { "edge": "top" } },
        { "id": "gone", "kind": "align", "members": rects(&["a", "zz"]), "params": { "edge": "top" } },
        { "id": "short", "kind": "fits", "members": text(&["n"]) },
    ]));
    let before = m.current_state_hash();
    let repair = |m: &mut CanvasModel, id: &str| {
        let constraint_id = id.to_string();
        m.apply_mutation(&Mutation::RepairConstraint { constraint_id })
    };
    let done = repair(&mut m, "row").expect("repairs");
    let b = ElementId::Rectangle("b".into());
    assert_eq!(done.changed_ids, Some(vec![b]));
    assert_eq!(all(&m)[0].status, ConstraintStatus::Holds);
    let mended = m.current_state_hash();
    // It holds: nothing to do, and no step.
    repair(&mut m, "row").expect("nothing to do");
    assert_eq!(m.current_state_hash(), mended);
    m.undo().expect("undo");
    assert_eq!(m.current_state_hash(), before);
    for (id, why) in [
        ("gone", "cannot be measured"),
        ("short", "no move"),
        ("none", "no constraint"),
    ] {
        let refused = repair(&mut m, id).expect_err(id);
        assert!(format!("{refused:?}").contains(why), "{refused:?}");
    }
}

#[test]
fn what_cannot_be_measured_says_why() {
    use UnmeasuredReason::*;
    let edge = json!({ "edge": "top" });
    let rows = [
        ("align", rects(&["a", "zz"]), edge.clone(), MissingMember),
        ("align", rects(&["a", "off"]), edge.clone(), NoPage),
        (
            "min-gap",
            rects(&["a", "l"]),
            json!({ "gap": 1 }),
            DifferentPages,
        ),
        (
            "align",
            rects(&["a", "b"]),
            json!({ "edge": "baseline" }),
            NotText,
        ),
        ("fits", rects(&["a"]), json!({}), NotText),
    ];
    for (kind, members, params, why) in rows {
        let found = all(&load(one(kind, members, params))).remove(0);
        assert_eq!(found.status, ConstraintStatus::Unknown);
        assert_eq!(found.reason, Some(why));
        assert!(found.fix.is_none());
    }
}

#[test]
fn a_record_that_is_no_constraint_is_left_out() {
    let good = one("align", rects(&["a", "b"]), json!({ "edge": "left" }))[0].clone();
    let m = load(json!([
        good.clone(),
        good,
        { "id": "y", "kind": "align", "members": rects(&["a"]), "params": { "edge": "left" } },
        { "id": "y", "kind": "align", "members": rects(&["a", "b"]), "params": {} },
        { "id": "y", "kind": "solve", "members": [], "params": {} },
        { "id": "y", "kind": "min-gap", "members": rects(&["a", "b"]), "params": { "gap": -1 } },
        "no record",
    ]));
    let found = all(&m);
    assert_eq!(found.len(), 1);
    // A quarter turn: the box is what stands on the page.
    let turned = load(one("margin", rects(&["q"]), json!({ "margin": "left" })));
    let at = all(&turned).remove(0).boxes.remove(0).expect("a box");
    assert_eq!(
        (at.page_id.as_str(), at.rect),
        ("p2", [90.0, 300.0, 10.0, 20.0])
    );
}

#[test]
fn a_left_page_has_its_outer_margin_on_the_left() {
    let m = load(one("margin", rects(&["l"]), json!({ "margin": "outer" })));
    let found = serde_json::to_value(&all(&m)[0]).unwrap();
    assert_eq!(found["measure"]["side"], "left");
}
