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

//! The bake planner against its recorded cases: layers with the plan they
//! make (`fixtures/bake-plans.jsonl`) and placed plans with the batch they
//! make (`fixtures/bake-batches.jsonl`). They were recorded from the
//! TypeScript planner this one replaced, on that planner's own tests, so
//! the editor bakes what it baked before (web ADR 418). A picture stands in
//! an expected plan as its pixels, not as a PNG file.

use std::collections::HashSet;

use serde_json::Value;
use web_render::bake::{batch, plan, Placed};
use web_render::effects::LayerEffects;
use web_render::wire::SceneLayer;

/// Equal, numbers to a millionth.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (x.as_f64().unwrap_or(0.0), y.as_f64().unwrap_or(1.0));
            (x - y).abs() <= 1e-6 * x.abs().max(1.0)
        }
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(a, b)| same(a, b))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, a)| y.get(k).is_some_and(|b| same(a, b)))
        }
        _ => a == b,
    }
}

/// Replace every PNG file in a plan by its pixels.
fn with_pixels(v: &mut Value) {
    use base64::Engine as _;
    match v {
        Value::Object(m) => {
            if let Some(Value::String(text)) = m.get("png") {
                let file = base64::prelude::BASE64_STANDARD
                    .decode(text)
                    .expect("base64");
                let mut reader = png::Decoder::new(std::io::Cursor::new(file))
                    .read_info()
                    .expect("a PNG file");
                let mut pixels = vec![0; reader.output_buffer_size().expect("its size")];
                reader.next_frame(&mut pixels).expect("its pixels");
                m.insert("png".into(), pixels.into());
            }
            m.values_mut().for_each(with_pixels);
        }
        Value::Array(l) => l.iter_mut().for_each(with_pixels),
        _ => {}
    }
}

fn read<T: serde::de::DeserializeOwned + Default>(v: &Value) -> T {
    if v.is_null() {
        return T::default();
    }
    serde_json::from_value(v.clone()).expect("a recorded value")
}

fn cases(text: &str) -> impl Iterator<Item = Value> + '_ {
    text.lines()
        .map(|l| serde_json::from_str(l).expect("a recorded case"))
}

#[test]
fn a_layer_makes_the_recorded_plan() {
    for (i, case) in cases(include_str!("fixtures/bake-plans.jsonl")).enumerate() {
        let layer: SceneLayer = read(&case["layer"]);
        let advances: Vec<f32> = read(&case["advances"]);
        let effects: LayerEffects = read(&case["effects"]);
        let mut got = serde_json::to_value(plan(&layer, &advances, &effects)).expect("json");
        with_pixels(&mut got);
        assert!(
            same(&got, &case["plan"]),
            "case {}\n layer {}\n effects {}\n want {}\n got  {got}",
            i + 1,
            case["layer"],
            case["effects"],
            case["plan"]
        );
    }
}

#[test]
fn placed_plans_make_the_recorded_batch() {
    for (i, case) in cases(include_str!("fixtures/bake-batches.jsonl")).enumerate() {
        let placed: Vec<Placed> = read(&case["placed"]);
        let existing: HashSet<String> = read(&case["existing"]);
        let got = serde_json::to_value(batch(&placed, &existing)).expect("json");
        if same(&got, &case["batch"]) {
            continue;
        }
        let ops = |v: &Value| v["ops"].as_array().cloned().unwrap_or_default();
        for (want, got) in ops(&case["batch"]).iter().zip(&ops(&got)) {
            assert!(same(got, want), "case {}\n want {want}\n got  {got}", i + 1);
        }
        panic!("case {}\n want {}\n got  {got}", i + 1, case["batch"]);
    }
}
