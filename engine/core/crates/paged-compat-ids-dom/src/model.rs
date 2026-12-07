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

//! paged's object model in a run (engine ADR 1327): paged-script installs
//! `paged.*` and the object model into the run's context
//! ([`paged_script::embed_on_host`]) without a global, and `model.js`
//! wraps it in the functions the mapping calls with plain values. Every
//! document member the adapter binds is a call of one of them.

use boa_engine::{
    js_string, Context, JsError, JsNativeError, JsObject, JsResult, JsString, JsValue, Source,
};
use serde_json::Value;

use crate::with_state;

/// Install the door in `ctx` over `paged` (the object paged-script
/// installed), and keep it in the run's state.
pub(crate) fn install(ctx: &mut Context, paged: JsObject) -> JsResult<()> {
    let factory = ctx.eval(Source::from_bytes(include_str!("model.js").as_bytes()))?;
    let f = factory
        .as_callable()
        .ok_or_else(|| JsNativeError::typ().with_message("model.js answers a function"))?;
    let door = f.call(&JsValue::undefined(), &[paged.into()], ctx)?;
    let door = door
        .as_object()
        .ok_or_else(|| JsNativeError::typ().with_message("model.js answers an object"))?;
    with_state(ctx, |s| s.model = Some(door));
    Ok(())
}

/// A value for the door.
pub(crate) fn json(ctx: &mut Context, v: &Value) -> JsValue {
    JsValue::from_json(v, ctx).unwrap_or_default()
}

/// Call the door's function `name`.
pub(crate) fn call(ctx: &mut Context, name: &str, args: &[JsValue]) -> JsResult<JsValue> {
    let door = with_state(ctx, |s| s.model.clone()).ok_or_else(|| {
        JsError::from(JsNativeError::error().with_message("paged's object model is not installed"))
    })?;
    let f = door.get(JsString::from(name), ctx)?;
    let f = f
        .as_callable()
        .ok_or_else(|| JsNativeError::typ().with_message(format!("the door has no {name}")))?;
    f.call(&door.clone().into(), args, ctx)
}

/// [`call`], answering plain JSON (`null` for `undefined`).
pub(crate) fn call_json(ctx: &mut Context, name: &str, args: &[JsValue]) -> JsResult<Value> {
    let v = call(ctx, name, args)?;
    if v.is_undefined() {
        return Ok(Value::Null);
    }
    v.to_json(ctx).map(|j| j.unwrap_or(Value::Null))
}

pub(crate) fn text(s: &str) -> JsValue {
    JsString::from(s).into()
}

/// What a document object is now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum State {
    /// Its document is closed.
    Closed,
    /// Its document is open, its address answers nothing (it was removed).
    Gone,
    Valid,
}

pub(crate) fn state(ctx: &mut Context, doc: u32, address: &str) -> JsResult<State> {
    let n = call(ctx, "state", &[JsValue::from(doc), text(address)])?;
    Ok(match n.as_number().unwrap_or(0.0) as u32 {
        0 => State::Closed,
        1 => State::Gone,
        _ => State::Valid,
    })
}

/// The open documents' handles, in the order they were opened.
pub(crate) fn documents(ctx: &mut Context) -> JsResult<Vec<u32>> {
    let v = call_json(ctx, "documents", &[])?;
    Ok(v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|h| h.as_u64())
                .map(|h| h as u32)
                .collect()
        })
        .unwrap_or_default())
}

/// What the host knows about document `doc`: `name`, `path`, `modified`,
/// `pages`.
pub(crate) fn info(ctx: &mut Context, doc: u32) -> JsResult<Value> {
    call_json(ctx, "info", &[JsValue::from(doc)])
}

/// The row `path` of the object at `address`, in paged's unit `unit` when
/// it is a length.
pub(crate) fn get(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    path: &str,
    unit: Option<&str>,
) -> JsResult<Value> {
    let unit = unit.map_or(JsValue::undefined(), text);
    call_json(
        ctx,
        "get",
        &[JsValue::from(doc), text(address), text(path), unit],
    )
}

pub(crate) fn set(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    path: &str,
    value: &Value,
    unit: Option<&str>,
) -> JsResult<()> {
    let value = json(ctx, value);
    let unit = unit.map_or(JsValue::undefined(), text);
    call(
        ctx,
        "set",
        &[JsValue::from(doc), text(address), text(path), value, unit],
    )
    .map(|_| ())
}

/// A new item of the object model's collection `name` of the object at
/// `address`, made with `properties` (paged's row names, lengths in
/// `unit`): its address (engine ADR 1340).
pub(crate) fn add(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    name: &str,
    properties: &Value,
    unit: Option<&str>,
) -> JsResult<String> {
    let props = json(ctx, properties);
    let unit = unit.map_or(JsValue::undefined(), text);
    let v = call_json(
        ctx,
        "add",
        &[JsValue::from(doc), text(address), text(name), props, unit],
    )?;
    Ok(v.as_str().unwrap_or_default().to_string())
}

/// A method `name` of paged's object model on the object at `address`,
/// with `args` (lengths in `unit`): its answer as plain data.
pub(crate) fn invoke(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    name: &str,
    args: &[Value],
    unit: Option<&str>,
) -> JsResult<Value> {
    let args = json(ctx, &Value::Array(args.to_vec()));
    let unit = unit.map_or(JsValue::undefined(), text);
    call_json(
        ctx,
        "invoke",
        &[JsValue::from(doc), text(address), text(name), args, unit],
    )
}

/// The addresses of the object model's collection `name` of the object at
/// `address`.
pub(crate) fn items(
    ctx: &mut Context,
    doc: u32,
    address: &str,
    name: &str,
) -> JsResult<Vec<String>> {
    let v = call_json(
        ctx,
        "items",
        &[JsValue::from(doc), text(address), text(name)],
    )?;
    Ok(strings(&v))
}

/// The addresses `selector` matches in document `doc`, in document order.
pub(crate) fn query(ctx: &mut Context, doc: u32, selector: &str) -> JsResult<Vec<String>> {
    let v = call_json(ctx, "query", &[JsValue::from(doc), text(selector)])?;
    Ok(strings(&v))
}

/// The strings of a JSON list, or of a list of `{address}` objects.
pub(crate) fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| {
                    x.as_str()
                        .or_else(|| x.get("address").and_then(Value::as_str))
                        .map(str::to_string)
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The address an object value of the model names (`{address}`).
pub(crate) fn address_of(v: &Value) -> Option<String> {
    v.get("address").and_then(Value::as_str).map(str::to_string)
}

/// The message of an error the door threw.
pub(crate) fn message(e: &JsError, ctx: &mut Context) -> String {
    match e.clone().into_opaque(ctx) {
        Ok(v) => match v.as_object() {
            Some(o) => o
                .get(js_string!("message"), ctx)
                .ok()
                .and_then(|m| m.as_string().map(|s| s.to_std_string_escaped()))
                .unwrap_or_else(|| e.to_string()),
            None => v
                .to_string(ctx)
                .map(|s| s.to_std_string_escaped())
                .unwrap_or_default(),
        },
        Err(_) => e.to_string(),
    }
}

/// The collection `name` of paged's object model on the objects of schema
/// `schema` (`doc.pages`, `story.paragraphs`: `object_model::KINDS`).
pub fn model_collection(
    schema: &str,
    name: &str,
) -> Option<paged_script::object_model::Collection> {
    paged_script::object_model::KINDS
        .iter()
        .filter(|k| k.schema == schema)
        .flat_map(|k| k.collections.iter())
        .find(|c| c.name == name)
        .copied()
}
