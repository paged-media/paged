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

//! Actions (core ADR 1015): the cache key the SDK computes, the registry's
//! chains and cache, and JavaScript actions in their sandbox.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::sync::Arc;

use paged_action::js::{call, JsAction, JsBudget};
use paged_action::{key, Action, ActionError, ActionKind, ActionValue, Registry, Step};
use serde::Deserialize;
use serde_json::{json, Map, Value};

#[derive(Deserialize)]
struct Input {
    kind: String,
    value: Option<Value>,
    bytes: Option<Vec<u8>>,
    #[serde(rename = "mediaType")]
    media_type: Option<String>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    input: Input,
    steps: Vec<Step>,
    key: String,
}

#[test]
fn the_key_is_the_sdks__feat__plugin_platform_actions_door() {
    let text = include_str!("keys.json");
    let cases: Vec<Case> =
        serde_json::from_value(serde_json::from_str::<Value>(text).unwrap()["cases"].clone())
            .unwrap();
    assert_eq!(cases.len(), 4);
    for c in cases {
        let input = match c.input.kind.as_str() {
            "asset" => ActionValue::Asset {
                bytes: c.input.bytes.unwrap(),
                media_type: c.input.media_type.unwrap(),
            },
            "table" => ActionValue::Table(c.input.value.unwrap()),
            "selection" => {
                ActionValue::Selection(serde_json::from_value(c.input.value.unwrap()).unwrap())
            }
            _ => ActionValue::Value(c.input.value.unwrap()),
        };
        let steps: Vec<(String, Map<String, Value>)> =
            c.steps.into_iter().map(|s| (s.action, s.params)).collect();
        assert_eq!(key(&input, &steps), c.key, "{}", c.name);
    }
}

fn js(
    id: &str,
    input: ActionKind,
    output: ActionKind,
    params: Value,
    source: &str,
) -> Arc<dyn Action> {
    Arc::new(JsAction {
        id: id.into(),
        title: id.into(),
        input,
        output,
        params: params.as_object().cloned().unwrap_or_default(),
        source: source.into(),
        budget: JsBudget::default(),
    })
}

#[test]
fn a_chain_runs_once_and_answers_from_the_cache__feat__plugin_platform_actions_door() {
    let mut r = Registry::new();
    r.register(js(
        "t/scale",
        ActionKind::Value,
        ActionKind::Value,
        json!({ "by": 2 }),
        "(v, p) => v.map((x) => x * p.by)",
    ))
    .unwrap();
    r.register(js(
        "t/sum",
        ActionKind::Value,
        ActionKind::Value,
        json!({}),
        "(v) => v.reduce((a, b) => a + b, 0)",
    ))
    .unwrap();
    assert_eq!(
        r.register(js(
            "t/sum",
            ActionKind::Value,
            ActionKind::Value,
            json!({}),
            "(v) => v"
        )),
        Err(ActionError::Taken("t/sum".into()))
    );
    let steps = [
        Step {
            action: "t/scale".into(),
            params: Map::new(),
        },
        Step {
            action: "t/sum".into(),
            params: Map::new(),
        },
    ];
    let first = r
        .run_chain(&steps, ActionValue::Value(json!([1, 2, 3])))
        .unwrap();
    assert_eq!(first.output, ActionValue::Value(json!(12)));
    assert!(!first.cached);
    let again = r
        .run_chain(&steps, ActionValue::Value(json!([1, 2, 3])))
        .unwrap();
    assert!(again.cached);
    assert_eq!(again.key, first.key);
    let tripled = r
        .run(
            "t/scale",
            ActionValue::Value(json!([1])),
            json!({ "by": 3 }).as_object().unwrap().clone(),
        )
        .unwrap();
    assert_eq!(tripled.output, ActionValue::Value(json!([3])));
    assert_eq!(r.cached(), 2);
    assert_eq!(r.list(Some(ActionKind::Value)).len(), 2);
}

#[test]
fn kinds_that_do_not_meet_are_refused_before_anything_runs__feat__plugin_platform_actions_door() {
    let mut r = Registry::new();
    r.register(js(
        "t/len",
        ActionKind::Asset,
        ActionKind::Value,
        json!({}),
        "(a) => a.bytes.length",
    ))
    .unwrap();
    r.register(js(
        "t/invert",
        ActionKind::Asset,
        ActionKind::Asset,
        json!({}),
        "(a) => ({ bytes: a.bytes.map((b) => 255 - b), mediaType: a.mediaType })",
    ))
    .unwrap();
    let asset = ActionValue::Asset {
        bytes: vec![0, 10, 255],
        media_type: "image/x-gray".into(),
    };
    let inverted = r.run("t/invert", asset.clone(), Map::new()).unwrap().output;
    assert_eq!(
        inverted,
        ActionValue::Asset {
            bytes: vec![255, 245, 0],
            media_type: "image/x-gray".into()
        }
    );
    let bad = [
        Step {
            action: "t/len".into(),
            params: Map::new(),
        },
        Step {
            action: "t/invert".into(),
            params: Map::new(),
        },
    ];
    assert_eq!(
        r.run_chain(&bad, asset).unwrap_err().to_string(),
        "t/len gives value, t/invert takes asset"
    );
    assert!(matches!(
        r.run("t/len", ActionValue::Value(json!(1)), Map::new()),
        Err(ActionError::Input { .. })
    ));
    assert!(matches!(
        r.run("nope", ActionValue::Value(json!(1)), Map::new()),
        Err(ActionError::Unknown(_))
    ));
}

#[test]
fn a_js_action_reaches_nothing_and_runs_within_its_budget__feat__plugin_platform_actions_door() {
    for host in [
        "fetch('x')",
        "require('fs')",
        "paged.pages()",
        "process.exit(1)",
    ] {
        let e = call(&format!("() => {host}"), &[], JsBudget::default()).unwrap_err();
        assert!(
            e.contains("ReferenceError") || e.contains("not defined"),
            "{host}: {e}"
        );
    }
    let e = call(
        "() => { for (;;) {} }",
        &[],
        JsBudget {
            loop_iterations: 1000,
            recursion_depth: 64,
        },
    )
    .unwrap_err();
    assert!(e.to_lowercase().contains("loop"), "{e}");
    let e = call(
        "function f() { return f(); }",
        &[],
        JsBudget {
            loop_iterations: 1000,
            recursion_depth: 64,
        },
    )
    .unwrap_err();
    assert!(e.contains("recursive calls"), "{e}");
    assert!(!e.contains('\n'), "one line: {e}");
    assert_eq!(
        call(
            "(a, b) => a + b",
            &[json!(2), json!(3)],
            JsBudget::default()
        )
        .unwrap(),
        json!(5)
    );
    // Pure: the time does not reach a result.
    assert_eq!(
        call("() => Date.now()", &[], JsBudget::default()).unwrap(),
        json!(0)
    );
    assert!(call("42", &[], JsBudget::default())
        .unwrap_err()
        .contains("not a function"));
}

/// Boa counts loop iterations per call frame, so loops nested across
/// functions and tree recursion stayed under it forever. The budget is
/// the whole run's.
#[test]
fn the_loop_budget_is_the_whole_runs_not_one_frames() {
    use paged_action::js::{eval, OVER_BUDGET};
    let budget = JsBudget {
        loop_iterations: 1000,
        recursion_depth: 64,
    };
    // 900 iterations per frame, 900 frames: no frame reaches 1000.
    let nested = "() => { const inner = () => { for (let i = 0; i < 900; i++) {} };
        for (let i = 0; i < 900; i++) inner(); return 1; }";
    assert_eq!(call(nested, &[], budget).unwrap_err(), OVER_BUDGET);
    // 2^40 calls, 40 deep: under the recursion limit, and no loop at all.
    let tree = "function f(n) { return n === 0 ? 0 : f(n - 1) + f(n - 1); }";
    assert_eq!(call(tree, &[json!(40)], budget).unwrap_err(), OVER_BUDGET);
    // A build script is held to it too.
    let script = "function f(n) { return n === 0 ? 0 : f(n - 1) + f(n - 1); } f(40)";
    assert_eq!(eval(script, budget).unwrap_err(), OVER_BUDGET);
    // Work inside the budget runs to its end, arguments and all.
    assert_eq!(
        call(
            "(n) => { let s = 0; for (let i = 0; i < n; i++) s += i; return s; }",
            &[json!(100)],
            budget
        )
        .unwrap(),
        json!(4950)
    );
    assert_eq!(
        eval("[1, 2].map((x) => x * 2)", budget).unwrap(),
        Some(json!([2, 4]))
    );
}

/// A script sets an array's length without filling it; the conversion to
/// JSON used to reserve that length. Too large, too deep and cyclic values
/// are refused with an error.
#[test]
fn a_value_too_large_for_json_is_refused_not_allocated() {
    use paged_action::js::eval;
    let budget = JsBudget::default();
    for source in [
        "() => { const a = []; a.length = 4294967295; return a; }",
        "() => { const a = []; a.length = 4294967295; return { nested: [a] }; }",
        // Every level holds the one below twice: 2^40 leaves.
        "() => { let a = [1]; for (let i = 0; i < 40; i++) a = [a, a]; return a; }",
        // 10 000 levels deep.
        "() => { let a = []; for (let i = 0; i < 10000; i++) a = [a]; return a; }",
        "() => { const a = []; a.push(a); return a; }",
    ] {
        let e = call(source, &[], budget).unwrap_err();
        assert!(
            e.contains("too large or too deeply nested"),
            "{source}: {e}"
        );
    }
    let e = eval("const a = []; a.length = 4294967295; a", budget).unwrap_err();
    assert!(e.contains("too large or too deeply nested"), "{e}");
    // Ordinary values cross as before, holes as null.
    assert_eq!(
        call(
            "() => ({ a: [1, , 3], b: { c: 'x' }, d: undefined })",
            &[],
            budget
        )
        .unwrap(),
        json!({ "a": [1, null, 3], "b": { "c": "x" } })
    );
}

/// A timestamp or a long key is an integer on this side too; what JavaScript
/// does not hold exactly, and a fraction, stay floats.
#[test]
fn a_whole_number_crosses_as_an_integer() {
    use paged_action::js::eval;
    let budget = JsBudget::default();
    let out = eval(
        "({ at: 1797410714241, list: [-5000000000, 0.5], big: 2 ** 60, half: 10 / 4 })",
        budget,
    )
    .unwrap()
    .unwrap();
    assert_eq!(
        out,
        json!({ "at": 1_797_410_714_241_i64, "list": [-5_000_000_000_i64, 0.5],
                "big": (1_u64 << 60) as f64, "half": 2.5 })
    );
    assert!(out["at"].is_i64() && out["list"][0].is_i64() && out["big"].is_f64());
}

/// Engine ADR 001 (amendment of 2026-12-06): the sandbox speaks Annex B, the
/// web-legacy syntax and built-ins ExtendScript relies on, in every context
/// (an action, a build script, the editor's scripts).
#[test]
fn the_sandbox_speaks_annex_b() {
    use paged_action::js::eval;
    let budget = JsBudget::default();
    let cases = [
        ("'abcdef'.substr(2, 3)", json!("cde")),
        ("'abcdef'.substr(-2)", json!("ef")),
        ("escape('a b&\u{fc}')", json!("a%20b%26%FC")),
        ("unescape('%u00FC%20x')", json!("\u{fc} x")),
        ("'  x '.trimLeft() + '|'", json!("x |")),
        // A function declared in a block is hoisted to the function's scope.
        (
            "(function () { { function f() { return 1; } } return f(); })()",
            json!(1),
        ),
        (
            "(function () { if (true) function g() { return 2; } return g(); })()",
            json!(2),
        ),
        // Before the block runs, the name is declared and undefined.
        (
            "(function () { var t = typeof h; { function h() {} } return t; })()",
            json!("undefined"),
        ),
        // At the top level of a script too.
        ("{ function top() { return 3; } } top()", json!(3)),
    ];
    for (source, want) in cases {
        assert_eq!(eval(source, budget), Ok(Some(want)), "{source}");
    }
}

/// A wall-clock deadline stops a busy loop that never calls the host, at the
/// next slice boundary; the clock is the host's.
#[test]
fn a_deadline_preempts_a_busy_loop() {
    use paged_action::js::{run_sliced, sandbox_context, Deadline, Sandbox, Stopped};
    use std::cell::Cell;
    let budget = JsBudget {
        loop_iterations: u64::MAX / 128,
        recursion_depth: 64,
    };
    let ticks = Cell::new(0.0f64);
    let clock = || {
        ticks.set(ticks.get() + 1.0);
        ticks.get()
    };
    let mut ctx = sandbox_context(Sandbox::pure(budget)).unwrap();
    let out = run_sliced(
        &mut ctx,
        "for (;;) {}",
        None,
        budget,
        Some(Deadline {
            clock: &clock,
            at_ms: 50.0,
        }),
    );
    assert!(matches!(out, Err(Stopped::OverTime)), "{out:?}");
    assert!(ticks.get() >= 50.0);
    // Work that ends first returns its value; the clock does not matter.
    let mut ctx = sandbox_context(Sandbox::pure(budget)).unwrap();
    let out = run_sliced(
        &mut ctx,
        "6 * 7",
        Some(std::path::Path::new("answer.jsx")),
        budget,
        Some(Deadline {
            clock: &|| 0.0,
            at_ms: 1.0,
        }),
    )
    .unwrap();
    assert_eq!(out.as_number(), Some(42.0));
}
