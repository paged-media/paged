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

//! UXP scripts (`.idjs`; engine ADR 1329): the entry points only.
//!
//! - `require("indesign")` answers the same object model the ExtendScript
//!   layer's globals are (`app` and the enumerations; no second model);
//! - `require("uxp").script` ([`script`]): `args`, the script arguments as
//!   `name=value` strings, and `setResult(v)`, the run's result (what
//!   `RunScript` answers; the completion value is not);
//! - `console`.
//!
//! A UXP script is chosen by `scriptLanguage` (`uxpscript`) or a script
//! file's `.idjs` extension (`paged-compat-ids-soap`'s `script::plan`).
//! Promise jobs are not run yet: a script's synchronous part is the run.
//! The rest of UXP's `require` surface is Phase 4 (PM-0022): any other
//! module is refused (`unsupported`, counted).

mod script;

use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsValue, NativeFunction};
use paged_host_api::ConsoleChannel;

use crate::error::throw;
use crate::generated::ENUMS;
use crate::with_state;

fn require(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    match name.as_str() {
        "indesign" => {
            let app = crate::dom::app(ctx)?;
            let enums: Vec<_> = (0..ENUMS.len())
                .map(|e| (ENUMS[e].name, crate::dom::enumeration(ctx, e)))
                .collect();
            let mut module = ObjectInitializer::new(ctx);
            module.property(js_string!("app"), app, Attribute::ENUMERABLE);
            for (name, obj) in enums {
                module.property(js_string!(name), obj, Attribute::ENUMERABLE);
            }
            Ok(module.build().into())
        }
        "uxp" => {
            let script = script::object(ctx)?;
            let module = ObjectInitializer::new(ctx)
                .property(js_string!("script"), script, Attribute::ENUMERABLE)
                .build();
            Ok(module.into())
        }
        other => Err(throw(
            ctx,
            "unsupported",
            "require",
            other,
            "no such module in paged",
        )),
    }
}

fn print(channel: ConsoleChannel, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let mut parts = Vec::with_capacity(args.len());
    for arg in args {
        parts.push(arg.to_string(ctx)?.to_std_string_escaped());
    }
    let line = parts.join(" ");
    with_state(ctx, |s| s.line(channel, line));
    Ok(JsValue::undefined())
}

fn log(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    print(ConsoleChannel::Log, args, ctx)
}
fn info(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    print(ConsoleChannel::Info, args, ctx)
}
fn warn(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    print(ConsoleChannel::Warn, args, ctx)
}
fn error(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    print(ConsoleChannel::Error, args, ctx)
}

/// `require` and `console`.
pub(crate) fn install(ctx: &mut Context) -> JsResult<()> {
    let console = ObjectInitializer::new(ctx)
        .function(NativeFunction::from_fn_ptr(log), js_string!("log"), 0)
        .function(NativeFunction::from_fn_ptr(info), js_string!("info"), 0)
        .function(NativeFunction::from_fn_ptr(warn), js_string!("warn"), 0)
        .function(NativeFunction::from_fn_ptr(error), js_string!("error"), 0)
        .build();
    ctx.register_global_property(js_string!("console"), console, Attribute::empty())?;
    let require = boa_engine::object::FunctionObjectBuilder::new(
        ctx.realm(),
        NativeFunction::from_fn_ptr(require),
    )
    .name(js_string!("require"))
    .length(1)
    .build();
    ctx.register_global_property(js_string!("require"), require, Attribute::empty())?;
    Ok(())
}
