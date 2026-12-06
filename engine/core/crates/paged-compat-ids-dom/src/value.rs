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

//! A script's result as InDesign Server types it.

use boa_engine::{js_string, Context, JsValue};
use serde::{Deserialize, Serialize};

/// A value as a client receives it: a script's result, an argument.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum IdsValue {
    Undefined,
    Null,
    Bool(bool),
    /// A whole number (within ±2^53).
    Int(i64),
    Double(f64),
    String(String),
    List(Vec<IdsValue>),
    /// An object of the object model, by its specifier.
    Object {
        specifier: String,
        class: String,
    },
    /// An enumeration value: `SaveOptions.NO` and its number.
    Enum {
        name: String,
        value: i64,
    },
}

/// The deepest list a result may nest.
const MAX_DEPTH: usize = 32;
/// The most items a result's lists may hold together.
const MAX_ITEMS: usize = 1 << 20;

/// `value` as an [`IdsValue`]. Arrays become lists; an object of the
/// object model its specifier; an enumeration value its name and number;
/// any other object the text `String(value)` gives.
pub(crate) fn to_ids(value: &JsValue, ctx: &mut Context) -> IdsValue {
    let mut budget = MAX_ITEMS;
    convert(value, ctx, 0, &mut budget)
}

fn convert(value: &JsValue, ctx: &mut Context, depth: usize, budget: &mut usize) -> IdsValue {
    if value.is_undefined() {
        return IdsValue::Undefined;
    }
    if value.is_null() {
        return IdsValue::Null;
    }
    if let Some(b) = value.as_boolean() {
        return IdsValue::Bool(b);
    }
    if let Some(n) = value.as_number() {
        return if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_992.0 {
            IdsValue::Int(n as i64)
        } else {
            IdsValue::Double(n)
        };
    }
    if let Some(s) = value.as_string() {
        return IdsValue::String(s.to_std_string_escaped());
    }
    let Some(obj) = value.as_object() else {
        return IdsValue::String(text_of(value, ctx));
    };
    if let Some(e) = crate::dom::enum_of(&obj) {
        return IdsValue::Enum {
            name: format!("{}.{}", e.0, e.1),
            value: e.2,
        };
    }
    if let Some((class, specifier)) = crate::dom::object_of(&obj, ctx) {
        return IdsValue::Object { specifier, class };
    }
    if obj.is_array() && depth < MAX_DEPTH {
        let len = obj
            .get(js_string!("length"), ctx)
            .ok()
            .and_then(|l| l.as_number())
            .unwrap_or(0.0)
            .max(0.0) as usize;
        let take = len.min(*budget);
        *budget -= take;
        let mut items = Vec::with_capacity(take.min(1024));
        for i in 0..take {
            let item = obj.get(i as u32, ctx).unwrap_or_default();
            items.push(convert(&item, ctx, depth + 1, budget));
        }
        return IdsValue::List(items);
    }
    IdsValue::String(text_of(value, ctx))
}

fn text_of(value: &JsValue, ctx: &mut Context) -> String {
    value
        .to_string(ctx)
        .map(|s| s.to_std_string_escaped())
        .unwrap_or_else(|_| "[object]".to_string())
}
