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

//! `app.doScript(script, language, withArguments, undoMode, undoName)`
//! (engine ADRs 1327 and 1359): a function or JavaScript source (text or a
//! file) run in this run's engine, as InDesign 20.0.1 runs them.
//!
//! - A function is called with `withArguments` as its one argument (the
//!   array itself, as InDesign passes it).
//! - Source runs with `arguments` holding `withArguments` as its one item
//!   (the array itself, as a function gets it), or none without one.
//! - Every undo mode is taken. The run is one undo step per document it
//!   writes, whatever the mode; paged's undo steps carry no name, so
//!   `undoName` names none.
//! - JavaScript runs; AppleScript, VBScript and UXP script are refused.

use boa_engine::object::builtins::JsArray;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsValue, Source};

use super::{doc, enum_arg, received, unsupported};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;

/// The error of an argument of the wrong kind: InDesign's 30477.
fn bad_argument(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    expected: &str,
    value: &JsValue,
) -> boa_engine::JsError {
    let received = match received(ctx, value) {
        Ok(r) => r,
        Err(e) => return e,
    };
    throw(
        ctx,
        "invalidParameter",
        class.name,
        member.name,
        &format!("{expected} enumerator, but received {received}."),
    )
}

pub(crate) fn do_script(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let language = args.get_or_undefined(1);
    if !language.is_undefined() {
        match enum_arg(language, "ScriptLanguage") {
            Some("JAVASCRIPT" | "UNKNOWN") => {}
            Some(other) => {
                return Err(unsupported(
                    ctx,
                    class.name,
                    member.name,
                    "script-language",
                    &format!(
                        "ScriptLanguage.{other}: paged runs JavaScript; AppleScript, VBScript \
                         and UXP script are refused"
                    ),
                ))
            }
            None => return Err(bad_argument(ctx, class, member, "ScriptLanguage", language)),
        }
    }
    let mode = args.get_or_undefined(3);
    if !mode.is_undefined() && enum_arg(mode, "UndoModes").is_none() {
        return Err(bad_argument(ctx, class, member, "UndoModes", mode));
    }
    let script = args.get_or_undefined(0).clone();
    let with = args.get_or_undefined(2);
    if let Some(f) = script.as_callable() {
        let given: Vec<JsValue> = if with.is_undefined() {
            Vec::new()
        } else {
            vec![with.clone()]
        };
        return f.call(&JsValue::undefined(), &given, ctx);
    }
    let source = if let Some(s) = script.as_string() {
        s.to_std_string_escaped()
    } else {
        let path = doc::path_or_error(ctx, class, member, &script)?;
        let bytes = crate::host::with_host(ctx, |h| h.fs().read(&path).ok());
        match bytes {
            Some(b) => String::from_utf8_lossy(&b).into_owned(),
            None => {
                return Err(throw(
                    ctx,
                    "io",
                    class.name,
                    member.name,
                    &format!("The file \"{path}\" could not be found."),
                ))
            }
        }
    };
    evaluate(ctx, &source, with)
}

/// Evaluate `source` with `arguments` holding `with` as its one item (none
/// when it is undefined), as InDesign gives a script's text; a global
/// `arguments` of the script's own stays.
fn evaluate(ctx: &mut Context, source: &str, with: &JsValue) -> JsResult<JsValue> {
    let global = ctx.global_object();
    let key = js_string!("arguments");
    let own = global.has_own_property(key.clone(), ctx)?;
    if !own {
        let given = if with.is_undefined() {
            JsArray::new(ctx)?
        } else {
            JsArray::from_iter([with.clone()], ctx)
        };
        global.define_property_or_throw(
            key.clone(),
            boa_engine::property::PropertyDescriptor::builder()
                .value(given)
                .writable(true)
                .enumerable(false)
                .configurable(true),
            ctx,
        )?;
    }
    let out = ctx.eval(Source::from_bytes(source.as_bytes()));
    if !own {
        global.delete_property_or_throw(key, ctx)?;
    }
    out
}
