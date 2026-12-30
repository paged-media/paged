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

//! What the page tests share: small contents, and operations as their JSON.

use paged_wire::Mutation;
use serde_json::{json, Value};
use sheet_file::page::content::PageContent;

/// A content from its JSON, the fields a test leaves out at their defaults.
pub fn content(mut v: Value) -> PageContent {
    let o = v.as_object_mut().unwrap();
    o.entry("rules").or_insert(json!({"h": [], "v": []}));
    o.entry("merges").or_insert(json!([]));
    let styles = o.entry("styles").or_insert(json!([{"key": 0}]));
    for s in styles.as_array_mut().unwrap() {
        let s = s.as_object_mut().unwrap();
        for flag in [
            "bold",
            "italic",
            "borderTop",
            "borderRight",
            "borderBottom",
            "borderLeft",
        ] {
            s.entry(flag).or_insert(json!(false));
        }
    }
    serde_json::from_value(v).unwrap()
}

/// A table of plain texts, 50 pt columns and 18 pt rows.
pub fn table(texts: &[&[&str]]) -> PageContent {
    let cols = texts.first().map_or(0, |r| r.len());
    let cell =
        |(c, text): (usize, &&str)| json!({"col": c, "text": text, "align": "left", "styleKey": 0});
    content(json!({
        "cols": (0..cols).map(|i| json!({"index": i, "widthPt": 50})).collect::<Vec<_>>(),
        "rows": texts.iter().enumerate().map(|(r, row)| json!({
            "index": r, "heightPt": 18,
            "cells": row.iter().enumerate().map(cell).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    }))
}

pub fn json_of(ops: &[Mutation]) -> Vec<Value> {
    ops.iter()
        .map(|o| serde_json::to_value(o).unwrap())
        .collect()
}

/// The arguments of every `op`.
pub fn args<'a>(ops: &'a [Value], op: &str) -> Vec<&'a Value> {
    ops.iter()
        .filter(|o| o["op"] == op)
        .map(|o| &o["args"])
        .collect()
}

/// `(path, value)` of every property written.
pub fn props(ops: &[Value]) -> Vec<(&str, &Value)> {
    args(ops, "setElementProperty")
        .into_iter()
        .map(|a| (a["path"].as_str().unwrap(), &a["value"]["value"]))
        .collect()
}
