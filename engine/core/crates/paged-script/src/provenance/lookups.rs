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

//! The direct editor's lookups (engine ADR 1390): `paged.lookup` and
//! `paged.pageDeleteConsequences` — the engine calls the editor's
//! `requestLookup` and `requestPageDeleteConsequences` make.

use boa_engine::{Context, JsArgs, JsResult, JsValue};
use paged_canvas::lookup::LookupQuery;
use serde_json::Value;

use super::{json_string, Native};

/// `paged.lookup(query)` → the answer (`{ kind, answer }`, JSON) to a
/// `LookupQuery` (`{ kind: "table", tableId }`, …); `null` for an argument
/// that is no query.
pub(crate) fn lookup(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(query) = crate::to_json_value(args.get_or_undefined(0), ctx)
        .and_then(|v| serde_json::from_value::<LookupQuery>(v).ok())
    else {
        return Ok(JsValue::null());
    };
    let answer = crate::with_model(|m| m.lookup(&query));
    Ok(json_string(&answer))
}

/// `paged.pageDeleteConsequences(pageIds)` → what deleting the pages
/// (an id or an array of ids) takes with it (`PageDeleteConsequences`,
/// JSON); `null` for an argument that names no page.
pub(crate) fn consequences(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let ids: Vec<String> = match crate::to_json_value(args.get_or_undefined(0), ctx) {
        Some(Value::String(id)) => vec![id],
        Some(Value::Array(items)) => items
            .into_iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    };
    if ids.is_empty() {
        return Ok(JsValue::null());
    }
    let report = crate::with_model(|m| m.page_delete_consequences(&ids));
    Ok(json_string(&report))
}

/// The lookups' table, defined by [`super::install`].
pub(super) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> [(&'static str, boa_engine::NativeFunction, usize); 2] {
    [
        ("lookup", on_document(lookup), 1),
        ("pageDeleteConsequences", on_document(consequences), 1),
    ]
}
