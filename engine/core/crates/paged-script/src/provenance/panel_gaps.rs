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

//! The last Direct Layout panels' edits (engine ADR 1398), as `paged.*`
//! functions: the same wire mutations the editor's panels send, each one
//! undo step.

use boa_engine::{Context, JsArgs, JsResult, JsValue};
use paged_canvas::channel::Mutation;

use super::Native;

fn string_arg(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<String> {
    Ok(args
        .get_or_undefined(i)
        .to_string(ctx)?
        .to_std_string_escaped())
}

/// `paged.setTargetEffect(itemId, target, path, value)` → `true` when the
/// effect field `path` (an object path, `frameDropShadowSize`) of the item's
/// `target` (`fill`, `stroke` or `content`) now holds `value`: the drop
/// shadow on the text or the stroke alone (engine ADR 1398).
/// `paged.set(itemId, "frameContentDropShadowSize", value)` is the same
/// write by the twin's name.
pub(crate) fn set_target_effect(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let item = string_arg(args, 0, ctx)?;
    let target = string_arg(args, 1, ctx)?;
    let path = string_arg(args, 2, ctx)?;
    let Some(element_id) = crate::parse_element_id(&item) else {
        return Ok(JsValue::from(false));
    };
    let Ok(target) = serde_json::from_value(serde_json::Value::String(target)) else {
        return Ok(JsValue::from(false));
    };
    let Some(path) = crate::parse_property_path(&path) else {
        return Ok(JsValue::from(false));
    };
    let value = crate::js_set_value(args.get_or_undefined(3), ctx);
    let Ok(value) = crate::plan::value_to_wire(value, path) else {
        return Ok(JsValue::from(false));
    };
    Ok(crate::apply_bool(&Mutation::SetTargetEffectProperty {
        element_id,
        target,
        path,
        value,
    }))
}

/// `paged.setGuideLocked(guideId, locked)` → `true` when ruler guide
/// `guideId` (`Guide/<spread>/<n>`) is now locked (or unlocked); a locked
/// guide refuses `paged.moveGuide` (engine ADR 1398).
pub(crate) fn set_guide_locked(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let guide_id = string_arg(args, 0, ctx)?;
    let locked = args.get_or_undefined(1).to_boolean();
    Ok(crate::apply_bool(&Mutation::SetGuideLocked {
        guide_id,
        locked,
    }))
}

/// `paged.moveFrameToPage(frameId, pageId, [a,b,c,d,tx,ty])` → `true` when
/// the page item now sits on page `pageId` (on any spread) with that
/// transform in the page's space (engine ADR 1398).
pub(crate) fn move_frame_to_page(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let frame_id = crate::bare_id(&string_arg(args, 0, ctx)?);
    let page_id = paged_canvas::PageId(string_arg(args, 1, ctx)?);
    let Some(transform) = crate::read_floats::<6>(args.get_or_undefined(2), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(crate::apply_bool(&Mutation::MoveFrameToPage {
        frame_id,
        page_id,
        transform,
    }))
}

/// The table, defined by [`super::install`].
pub(super) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> Vec<(&'static str, boa_engine::NativeFunction, usize)> {
    vec![
        ("setTargetEffect", on_document(set_target_effect), 4),
        ("setGuideLocked", on_document(set_guide_locked), 2),
        ("moveFrameToPage", on_document(move_frame_to_page), 3),
    ]
}
