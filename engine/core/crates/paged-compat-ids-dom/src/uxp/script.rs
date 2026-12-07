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

//! `require("uxp").script`: what a UXP script for InDesign Server has of
//! its run. `args` is the script arguments, each `name=value`, in the order
//! the client sent them (Adobe's UXP documentation: "an array of strings
//! where the elements are the key/value pairs of arguments"); `setResult`
//! sets the value `RunScript` answers.

use boa_engine::object::builtins::JsArray;
use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{
    js_string, Context, JsArgs, JsObject, JsResult, JsString, JsValue, NativeFunction,
};

use crate::with_state;

fn set_result(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let value = args.get_or_undefined(0).clone();
    with_state(ctx, |s| s.uxp_result = Some(value));
    Ok(JsValue::undefined())
}

/// The `script` object: `args` read when it is made (the run's arguments),
/// `setResult`.
pub(super) fn object(ctx: &mut Context) -> JsResult<JsObject> {
    let pairs: Vec<JsValue> = with_state(ctx, |s| {
        s.args
            .iter()
            .map(|(n, v)| JsValue::from(JsString::from(format!("{n}={v}"))))
            .collect()
    });
    let args = JsArray::from_iter(pairs, ctx);
    Ok(ObjectInitializer::new(ctx)
        .property(js_string!("args"), args, Attribute::ENUMERABLE)
        .function(
            NativeFunction::from_fn_ptr(set_result),
            js_string!("setResult"),
            1,
        )
        .build())
}
