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

//! Engine ADR 1319 — the set planner at the value level: a second runtime
//! hands it JSON and plans exactly the mutation `paged.set` plans; and the
//! editor's scripts speak Annex B (engine ADR 001, amendment of 2026-12-06).

use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use paged_script::plan::{self, SetRefusal, SetValue};
use paged_wire::Address;
use serde_json::json;

fn load() -> CanvasModel {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/generated/geometry-groups.idml");
    let bytes = std::fs::read(path).expect("read fixture");
    CanvasModel::load("doc-plan", &bytes, CanvasOptions::default()).expect("load + build")
}

fn address(s: &str) -> Address {
    Address::parse(s).expect("an address")
}

#[test]
fn an_element_path_plans_a_set_element_property() {
    let model = load();
    let planned = plan::set(
        &model,
        &address("textFrame:ua365e1"),
        "frameOpacity",
        json!(50),
    )
    .unwrap();
    let Mutation::SetElementProperty { path, value, .. } = &planned else {
        panic!("{planned:?}");
    };
    assert_eq!(*path, paged_mutate::PropertyPath::FrameOpacity);
    // Opacity's wire form is a length-shaped percent.
    assert_eq!(*value, paged_mutate::Value::Length(Some(50.0)));
    // A string with a unit on a length path, bounds in their natural form.
    let weight = plan::set(
        &model,
        &address("textFrame:ua365e1"),
        "frameStrokeWeight",
        json!("2mm"),
    )
    .unwrap();
    assert!(matches!(
        weight,
        Mutation::SetElementProperty {
            value: paged_mutate::Value::Length(Some(l)),
            ..
        } if (l - 5.669).abs() < 0.01
    ));
    let bounds = plan::set(
        &model,
        &address("textFrame:ua365e1"),
        "frameBounds",
        json!([10, 20, 110, 220]),
    )
    .unwrap();
    assert!(matches!(
        bounds,
        Mutation::SetElementProperty {
            value: paged_mutate::Value::Bounds([10.0, 20.0, 110.0, 220.0]),
            ..
        }
    ));
}

#[test]
fn a_virtual_path_plans_a_set() {
    let model = load();
    let planned = plan::set(&model, &address("doc"), "facingPages", json!(true)).unwrap();
    assert!(matches!(
        &planned,
        Mutation::Set { address: Address::Doc, path, .. } if path == "facingPages"
    ));
    // A path that is not an element property, on an element, is a virtual
    // path on it.
    let label = plan::set(
        &model,
        &address("textFrame:ua365e1"),
        "labels[x-paged:test]",
        json!(r#"{"v":1}"#),
    )
    .unwrap();
    assert!(matches!(&label, Mutation::Set { path, .. } if path == "labels[x-paged:test]"));
}

#[test]
fn a_refusal_says_why() {
    let model = load();
    let refused = plan::set(
        &model,
        &address("textFrame:ua365e1"),
        "frameStrokeEndCap",
        json!("NotACap"),
    )
    .unwrap_err();
    let SetRefusal::Value(reason) = refused else {
        panic!("{refused:?}");
    };
    assert!(reason.contains("ButtEndCap"), "{reason}");
    assert_eq!(
        plan::set(&model, &address("textFrame:nope"), "notAPath", json!(1)).unwrap_err(),
        SetRefusal::Unresolved
    );
    assert_eq!(
        plan::set_value(&model, &address("doc"), "facingPages", SetValue::Absent).unwrap_err(),
        SetRefusal::Value("expected Bool".to_string())
    );
}

/// What the planner plans is what `paged.set` applies: the same write made
/// both ways leaves the same document.
#[test]
fn the_planner_and_paged_set_agree() {
    let cases = [
        ("textFrame:ua365e1", "frameOpacity", json!(40)),
        ("textFrame:ua365e1", "frameFillColor", json!("Color/Black")),
        ("textFrame:ua365e1", "itemName", json!("headline")),
        ("doc", "documentBleedTop", json!("3mm")),
        ("doc", "facingPages", json!(true)),
    ];
    for (target, path, value) in cases {
        let mut by_plan = load();
        let mutation = plan::set(&by_plan, &address(target), path, value.clone()).unwrap();
        by_plan.apply_mutation(&mutation).unwrap();
        let mut by_script = load();
        let result = execute_script(
            &mut by_script,
            &format!("paged.set({target:?}, {path:?}, {value})"),
        );
        assert!(result.error.is_none(), "{:?}", result.error);
        assert_eq!(
            by_plan.current_state_hash(),
            by_script.current_state_hash(),
            "{target} {path}"
        );
    }
}

#[test]
fn scripts_speak_annex_b() {
    let mut model = load();
    let result = execute_script(
        &mut model,
        r#"
            if (true) function pick(s) { return s.substr(1, 2); }
            console.log(pick("abcd"), escape("a b"), unescape("%41"));
        "#,
    );
    assert!(result.error.is_none(), "{:?}", result.error);
    assert_eq!(result.output, vec!["[log] bc a%20b A".to_string()]);
}
