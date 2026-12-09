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
        // A function runs as a script of no file (InDesign 20.0.1).
        crate::with_state(ctx, |s| s.es.do_scripts.push(None));
        let answer = f.call(&JsValue::undefined(), &given, ctx);
        crate::with_state(ctx, |s| s.es.do_scripts.pop());
        return answer;
    }
    let mut file = None;
    let source = if let Some(s) = script.as_string() {
        s.to_std_string_escaped()
    } else {
        let path = doc::path_or_error(ctx, class, member, &script)?;
        file = Some(path.clone());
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
    crate::with_state(ctx, |s| s.es.do_scripts.push(file));
    let answer = evaluate(ctx, &source, with);
    crate::with_state(ctx, |s| s.es.do_scripts.pop());
    answer
}

/// `app.activeScript` (engine ADR 1370): the file of the script running —
/// the innermost `doScript`'s, else the run's own — as a new `File`; script
/// text has none, and InDesign answers 30490.
pub(crate) fn active_script(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let path = crate::with_state(ctx, |s| match s.es.do_scripts.last() {
        Some(p) => p.clone(),
        None => {
            s.es.units
                .get(s.es.main)
                .and_then(|u| u.files.first())
                .and_then(|f| f.path.clone())
        }
    });
    match path {
        Some(p) => doc::file_object(ctx, &p),
        None => Err(throw(
            ctx,
            "noActiveScriptFile",
            class.name,
            member.name,
            "",
        )),
    }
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
