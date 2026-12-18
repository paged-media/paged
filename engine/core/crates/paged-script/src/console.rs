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

//! `console.*`: each call becomes one line of the run's output, its level
//! first (`[log] …`).

use boa_engine::{Context, JsResult, JsValue};

use crate::outcome::format_value;
use crate::push_output;

pub(crate) fn console_log(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    emit_console("log", args, ctx);
    Ok(JsValue::undefined())
}
pub(crate) fn console_warn(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    emit_console("warn", args, ctx);
    Ok(JsValue::undefined())
}
pub(crate) fn console_error(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    emit_console("error", args, ctx);
    Ok(JsValue::undefined())
}
pub(crate) fn console_info(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    emit_console("info", args, ctx);
    Ok(JsValue::undefined())
}

fn emit_console(level: &str, args: &[JsValue], ctx: &mut Context) {
    let parts: Vec<String> = args.iter().map(|v| format_value(v, ctx)).collect();
    push_output(format!("[{level}] {}", parts.join(" ")));
}
