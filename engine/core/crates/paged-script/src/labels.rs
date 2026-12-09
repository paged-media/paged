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

use boa_engine::{Context, JsArgs, JsNativeError, JsResult, JsValue};
use paged_canvas::channel::Mutation;
use paged_canvas::{CanvasModel, PageId};

use crate::segment;
use crate::{apply_bool, opt_string, parse_element_id};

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

/// `paged.setPageMetadata(pageId, key, value?)` — set (or, with
/// `value` omitted/null, delete) one plugin-metadata entry on a page
/// (`Mutation::SetPageMetadata`; the value is the JSON envelope string).
pub(super) fn paged_set_page_metadata(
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
pub(super) fn paged_set_plugin_metadata(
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
pub(super) fn paged_set_document_metadata(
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
/// whatever a call names as its caller (a plain label is the document's).
/// A plug-in's host runs its model calls so. Once a run: acting for another
/// plug-in later throws; nothing undoes it but the run's end.
pub(super) fn paged_run_as(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let plugin = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    if plugin.is_empty() || plugin.contains(char::is_whitespace) {
        return Err(JsNativeError::typ()
            .with_message(format!("paged.runAs: {plugin:?} is not a plug-in id"))
            .into());
    }
    match segment::run_caller() {
        Some(already) if already != plugin => Err(JsNativeError::typ()
            .with_message(format!(
                "paged.runAs: this run acts for {already:?}; it cannot act for {plugin:?}"
            ))
            .into()),
        _ => {
            segment::set_run_caller(Some(plugin));
            Ok(JsValue::undefined())
        }
    }
}
