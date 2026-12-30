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

//! The lowering kit against the corpus the plug-in SDK's TypeScript kit
//! keeps (`platform/extensions/packages/plugin-sdk/test/lowering-corpus.json`):
//! the same looks, swatches, gradients and cells give the same operations.

#![cfg(feature = "ops")]

use std::collections::HashSet;

use dml_native::native::{NativeFx, NativeGradient};
use dml_native::ops::{self, FxOptions, Mutation, TableRef};
use paged_mutate::operation::SwatchSpec;
use serde::Deserialize;
use serde_json::Value;

fn corpus() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../extensions/packages/plugin-sdk/test/lowering-corpus.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// The operations as the wire reads and writes them: a field left out and
/// one at its default are the same.
fn wire(ops: &Value) -> Value {
    let ops: Vec<Mutation> = Deserialize::deserialize(ops).unwrap();
    serde_json::to_value(ops).unwrap()
}

fn same(ours: Vec<Mutation>, theirs: &Value, what: &str) {
    assert_eq!(serde_json::to_value(ours).unwrap(), wire(theirs), "{what}");
}

fn color(hex: &str) -> String {
    format!("Color/t{}", ops::hex_body(hex).unwrap())
}

fn known(v: &Value) -> Option<HashSet<String>> {
    Deserialize::deserialize(v).unwrap()
}

#[test]
fn looks() {
    for case in corpus()["looks"].as_array().unwrap() {
        let fx: NativeFx = Deserialize::deserialize(&case["fx"]).unwrap();
        let gradient = |g: &NativeGradient| ops::gradient_id("Gradient/t", g);
        let ours = ops::fx_ops(
            &fx,
            &FxOptions {
                target: Deserialize::deserialize(&case["target"]).unwrap(),
                color: &color,
                gradient: case["gradient"]
                    .as_bool()
                    .unwrap()
                    .then_some(&gradient as &dyn Fn(&NativeGradient) -> String),
                origin: Deserialize::deserialize(&case["origin"]).unwrap(),
                filled: case["filled"].as_bool().unwrap(),
            },
        );
        same(ours, &case["ops"], case["name"].as_str().unwrap());
    }
}

#[test]
fn hex_colours() {
    for case in corpus()["hex"].as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        assert_eq!(
            ops::hex_body(text).as_deref(),
            case["body"].as_str(),
            "{text:?}"
        );
    }
    assert_eq!(ops::hex_rgb("FF8000"), [255, 128, 0]);
}

#[test]
fn mints() {
    let c = corpus();
    let gradients: Vec<NativeGradient> =
        Deserialize::deserialize(&c["gradients"]["specs"]).unwrap();
    for case in c["gradients"]["mints"].as_array().unwrap() {
        let ours = ops::gradient_mint_ops(
            &gradients,
            "Gradient/t",
            &color,
            &|n| format!("ramp {n}"),
            known(&case["known"]).as_ref(),
        );
        same(ours, &case["ops"], "gradients");
    }
    let swatches: Vec<SwatchSpec> = Deserialize::deserialize(&c["swatches"]["specs"]).unwrap();
    for case in c["swatches"]["mints"].as_array().unwrap() {
        let ours = ops::swatch_mint_ops(swatches.clone(), known(&case["known"]).as_ref());
        same(ours, &case["ops"], "swatches");
    }
}

#[test]
fn table_cells() {
    let t = TableRef::new("$h:f", "$h:t");
    let ours = vec![
        t.insert_text(2, 1, "Größe"),
        t.set(
            0,
            3,
            ops::PropertyPath::CellFillColor,
            ops::color_ref("Color/a"),
        ),
        t.span(1, 0, 2, 3),
        t.row_height(4, Some(12.5), false),
        t.row_height(4, None, true),
    ];
    same(ours, &corpus()["table"]["ops"], "table");
    // Below a band of the host's own rows.
    let below = TableRef { first_row: 2, ..t };
    assert!(matches!(
        below.span(1, 0, 2, 3),
        Mutation::SetCellSpan { row: 3, col: 0, .. }
    ));
}
