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

//! ExtendScript's `XML` and `XMLList` (engine ADR 1371): the natives
//! `xml.js` builds them on. The text is read by the engine's XML reader and
//! queried by its XPath subset (`paged_host_api::{xml_read, xpath}`, the
//! ones XML import and `evaluateXPathExpression` use); the objects are the
//! script's.

use boa_engine::object::ObjectInitializer;
use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue, NativeFunction, Source};
use paged_host_api::xml_read::{self, Element, Part};
use paged_host_api::xpath::{self, TreeHit};
use serde_json::{json, Value};

/// The tree `xml.js` keeps: `{n, a: [[k, v]], c: [tree | text]}`.
fn to_json(e: &Element) -> Value {
    let parts: Vec<Value> = e
        .parts
        .iter()
        .map(|p| match p {
            Part::Text(t) => Value::String(t.clone()),
            Part::Element(c) => to_json(c),
        })
        .collect();
    json!({"n": e.name, "a": e.attributes, "c": parts})
}

fn from_json(v: &Value) -> Element {
    let attributes = v["a"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|kv| {
                    let s = |i: usize| kv[i].as_str().unwrap_or_default().to_string();
                    (s(0), s(1))
                })
                .collect()
        })
        .unwrap_or_default();
    let parts = v["c"]
        .as_array()
        .map(|c| {
            c.iter()
                .map(|p| match p.as_str() {
                    Some(t) => Part::Text(t.to_string()),
                    None => Part::Element(from_json(p)),
                })
                .collect()
        })
        .unwrap_or_default();
    Element {
        name: v["n"].as_str().unwrap_or_default().to_string(),
        attributes,
        parts,
    }
}

fn arg_string(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<String> {
    Ok(args
        .get_or_undefined(i)
        .to_string(ctx)?
        .to_std_string_escaped())
}

/// `parse(text, ignoreWhitespace)`: the tree, or ExtendScript's
/// SyntaxError 62.
fn parse(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let text = arg_string(args, 0, ctx)?;
    let ignore = args.get_or_undefined(1).to_boolean();
    match xml_read::parse(&text, ignore) {
        Ok(root) => JsValue::from_json(&to_json(&root), ctx),
        Err(e) => Err(syntax(ctx, e)),
    }
}

fn syntax(ctx: &mut Context, detail: String) -> boa_engine::JsError {
    super::errors::make(ctx, "xmlSyntax", "SyntaxError", detail, None)
}

/// `syntaxError(detail)`: the same error for what the reader takes but an
/// XML object does not (more than one root).
fn syntax_error(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let detail = arg_string(args, 0, ctx)?;
    Err(syntax(ctx, detail))
}

/// `xpath(tree, expression, path)`: `[kind, path, index]` per node
/// selected, in document order; an expression outside the subset is
/// refused, counted, naming what.
fn evaluate(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let tree = args
        .get_or_undefined(0)
        .to_json(ctx)?
        .unwrap_or(Value::Null);
    let expression = arg_string(args, 1, ctx)?;
    let path: Vec<usize> = args
        .get_or_undefined(2)
        .to_json(ctx)?
        .and_then(|p| serde_json::from_value(p).ok())
        .unwrap_or_default();
    let hits = xpath::evaluate_tree(&from_json(&tree), &expression, &path)
        .map_err(|e| super::unsupported(ctx, "XML.xpath", &e))?;
    let rows: Vec<Value> = hits
        .into_iter()
        .map(|h| match h {
            TreeHit::Element(p) => json!(["element", p, 0]),
            TreeHit::Attribute(p, i) => json!(["attribute", p, i]),
            TreeHit::Text(p, i) => json!(["text", p, i]),
        })
        .collect();
    JsValue::from_json(&Value::Array(rows), ctx)
}

/// `unsupported(member, reason)`: the adapter's counted error.
fn unsupported(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let member = arg_string(args, 0, ctx)?;
    let reason = arg_string(args, 1, ctx)?;
    Err(super::unsupported(ctx, &member, &reason))
}

/// `XML`, `XMLList` and `QName` on the global object.
pub(crate) fn install(ctx: &mut Context) -> JsResult<()> {
    let fns: [(&str, boa_engine::native_function::NativeFunctionPointer); 4] = [
        ("parse", parse),
        ("syntaxError", syntax_error),
        ("xpath", evaluate),
        ("unsupported", unsupported),
    ];
    let mut init = ObjectInitializer::new(ctx);
    for (name, f) in fns {
        init.function(NativeFunction::from_fn_ptr(f), JsString::from(name), 0);
    }
    let natives = init.build();
    let classes = boa_engine::Script::parse(
        Source::from_bytes(include_str!("xml.js"))
            .with_path(std::path::Path::new("extendscript-xml.js")),
        None,
        ctx,
    )?
    .evaluate(ctx)?;
    let global = ctx.global_object();
    let f = classes.as_callable().ok_or_else(|| {
        boa_engine::JsNativeError::typ().with_message("the XML classes are a function")
    })?;
    f.call(&JsValue::undefined(), &[natives.into(), global.into()], ctx)?;
    Ok(())
}
