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

//! The label host functions: `paged.setPluginMetadata`,
//! `paged.setPageMetadata`, `paged.setDocumentMetadata` (engine ADR 1343)
//! and `paged.runAs`, which makes a run act for a plug-in (its amendment 1).

use boa_engine::object::builtins::JsUint8Array;
use boa_engine::{js_string, Context, JsArgs, JsNativeError, JsResult, JsValue};
use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, PageId, ScriptCaller};

use crate::documents::throw;
use crate::segment;
use crate::{apply_bool, opt_string, parse_element_id};

type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// The label functions on `paged`: the writes need a document, `runAs`
/// does not (a run names who it acts for before it opens one).
pub(super) fn install(paged: &boa_engine::JsObject, ctx: &mut Context) -> JsResult<()> {
    let functions: [(&str, Native, usize, bool); 4] = [
        ("setPageMetadata", paged_set_page_metadata, 3, true),
        ("setPluginMetadata", paged_set_plugin_metadata, 4, true),
        ("setDocumentMetadata", paged_set_document_metadata, 3, true),
        ("runAs", paged_run_as, 1, false),
    ];
    for (name, f, length, needs_document) in functions {
        let native = if needs_document {
            crate::host::guarded(f)
        } else {
            crate::budget::guarded(f)
        };
        let function = boa_engine::object::FunctionObjectBuilder::new(ctx.realm(), native)
            .name(js_string!(name))
            .length(length)
            .build();
        paged.set(js_string!(name), function, false, ctx)?;
    }
    Ok(())
}

/// `f` on the model with the plug-in the run acts for as the model's
/// caller, for this call only, never between a run's calls (engine ADR
/// 1343, amendment 1).
pub(super) fn acting<R>(m: &mut CanvasModel, f: impl FnOnce(&mut CanvasModel) -> R) -> R {
    match segment::run_caller() {
        None => f(m),
        Some(caller) => {
            let before = m.set_script_caller(Some(caller));
            let out = f(m);
            m.set_script_caller(before);
            out
        }
    }
}

/// `paged.writePart(path, content)` — write a part of the document's
/// `.paged` container, under `paged/`: `content` is its text, or its bytes
/// (a `Uint8Array`, or a `number[]` as `paged.read` answers them). No undo
/// step: parts are not of the undo history.
pub(super) fn write_part(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = args.get_or_undefined(0).to_string(ctx)?;
    let bytes = part_bytes(args.get_or_undefined(1), ctx)?;
    crate::with_model(|m| m.script_write_part(path.to_std_string_escaped(), bytes))
        .map(|()| JsValue::undefined())
        .map_err(|e| throw("refused", e, ctx))
}

/// `paged.deletePart(path)` — delete a part of the container: whether it was
/// there and is gone (a part an item of the document names stays).
pub(super) fn delete_part(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = args.get_or_undefined(0).to_string(ctx)?;
    let path = path.to_std_string_escaped();
    crate::with_model(|m| m.script_delete_part(&path))
        .map(JsValue::from)
        .map_err(|e| throw("refused", e, ctx))
}

fn part_bytes(content: &JsValue, ctx: &mut Context) -> JsResult<Vec<u8>> {
    if let Some(text) = content.as_string() {
        return Ok(text.to_std_string_escaped().into_bytes());
    }
    let object = content.as_object();
    if let Some(array) = object.and_then(|o| JsUint8Array::from_object(o.clone()).ok()) {
        return array.to_vec(ctx);
    }
    paged_action::js::value_to_json(content, ctx)?
        .and_then(|v| serde_json::from_value(v).ok())
        .ok_or_else(|| {
            JsNativeError::typ()
                .with_message("a part's content is its text or its bytes (Uint8Array, number[])")
                .into()
        })
}

/// `paged.setPageMetadata(pageId, key, value?)` — set (or, with
/// `value` omitted/null, delete) one plugin-metadata entry on a page
/// (`Mutation::SetPageMetadata`; the value is the JSON envelope string).
fn paged_set_page_metadata(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let page = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let key = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let value = opt_string(args.get_or_undefined(2), ctx);
    Ok(apply_bool(&Mutation::SetPageMetadata {
        page: PageId(page),
        key,
        value,
        caller: None,
    }))
}

/// `paged.setPluginMetadata(elemId, key, value?, caller?)` — write one
/// `Label` key/value pair on a leaf page item (`value` null deletes;
/// `Mutation::SetPluginMetadata`).
fn paged_set_plugin_metadata(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(element_id) = parse_element_id(&id) else {
        return Ok(JsValue::from(false));
    };
    let key = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let value = opt_string(args.get_or_undefined(2), ctx);
    let caller = opt_string(args.get_or_undefined(3), ctx);
    Ok(apply_bool(&Mutation::SetPluginMetadata {
        element_id,
        key,
        value,
        caller,
    }))
}

/// `paged.setDocumentMetadata(key, value?, caller?)` — write one
/// document-scoped `Label` key/value pair (`value` null deletes;
/// `Mutation::SetDocumentMetadata`, v69).
fn paged_set_document_metadata(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let key = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let value = opt_string(args.get_or_undefined(1), ctx);
    let caller = opt_string(args.get_or_undefined(2), ctx);
    Ok(apply_bool(&Mutation::SetDocumentMetadata {
        key,
        value,
        caller,
    }))
}

/// `paged.runAs(plugin)` — engine ADR 1343, amendment 1: from here to the
/// run's end the script acts for the plug-in `plugin`: a label it writes in
/// the plug-ins' namespace must be that plug-in's own (`x-paged:<plugin>`),
/// whatever a call names as its caller; plain labels it writes as any script
/// does. A plug-in's host runs its model calls so. Once a run: acting for
/// another later throws; nothing undoes it but the run's end.
fn paged_run_as(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let plugin = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    if plugin.is_empty() || plugin.contains(char::is_whitespace) {
        return Err(JsNativeError::typ()
            .with_message(format!("paged.runAs: {plugin:?} is not a plug-in id"))
            .into());
    }
    let caller = ScriptCaller { plugin };
    match segment::run_caller() {
        Some(already) if already != caller => Err(JsNativeError::typ()
            .with_message(format!(
                "paged.runAs: this run acts for {:?}; it cannot act for another",
                already.plugin
            ))
            .into()),
        _ => {
            segment::set_run_caller(Some(caller));
            Ok(JsValue::undefined())
        }
    }
}
