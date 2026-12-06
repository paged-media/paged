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

//! Errors shaped as InDesign shapes them: a number, a message, the line and
//! the file, and paged's code (`pagedCode`) beside them. The numbers and
//! message templates are described in `dom/errors.toml`.

use boa_engine::{js_string, Context, JsError, JsNativeError, JsValue};
use serde::{Deserialize, Serialize};

use crate::description::ErrorDef;
use crate::generated::ERRORS;

/// The codes the runtime throws; each is described in `dom/errors.toml`
/// (the generator's check fails otherwise).
pub const CODES: &[&str] = &[
    "error",
    "reference",
    "undefinedObject",
    "notAFunction",
    "syntax",
    "internal",
    "unknownMember",
    "notYetBound",
    "unsupported",
    "readOnly",
    "invalidValue",
    "invalidParameter",
    "include",
    "overBudget",
    "overTime",
];

/// An error a run ended in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdsError {
    pub number: i32,
    pub message: String,
    /// 1-based, when the engine knows it.
    pub line: Option<u32>,
    pub file: Option<String>,
    /// paged's code: one of [`CODES`].
    pub paged_code: String,
}

/// The description of `code`.
pub fn def(code: &str) -> &'static ErrorDef {
    ERRORS
        .iter()
        .find(|e| e.code == code)
        .or_else(|| ERRORS.iter().find(|e| e.code == "internal"))
        .expect("the internal error is described")
}

fn message(code: &str, class: &str, member: &str, detail: &str) -> String {
    def(code)
        .message
        .replace("{member}", member)
        .replace("{class}", class)
        .replace("{detail}", detail)
}

impl IdsError {
    /// The error `code` describes, its template filled.
    pub fn of(code: &str, class: &str, member: &str, detail: &str, file: Option<String>) -> Self {
        IdsError {
            number: def(code).number,
            message: message(code, class, member, detail),
            line: None,
            file,
            paged_code: code.to_string(),
        }
    }
}

/// A JavaScript error object for `code`, carrying `number` and
/// `pagedCode`, to throw from a native function.
pub(crate) fn throw(
    ctx: &mut Context,
    code: &str,
    class: &str,
    member: &str,
    detail: &str,
) -> JsError {
    let def = def(code);
    let obj = JsNativeError::error()
        .with_message(message(code, class, member, detail))
        .into_opaque(ctx);
    let _ = obj.set(js_string!("number"), def.number, false, ctx);
    let _ = obj.set(js_string!("pagedCode"), js_string!(code), false, ctx);
    JsError::from_opaque(obj.into())
}

/// The code of an engine error by its constructor's name and message.
fn classify(name: &str, message: &str) -> &'static str {
    match name {
        "SyntaxError" => "syntax",
        "ReferenceError" => "reference",
        "TypeError"
            if message.contains("not a function")
                || message.contains("callable")
                || message.contains("not a constructor") =>
        {
            "notAFunction"
        }
        "TypeError" if message.contains("undefined") || message.contains("null") => {
            "undefinedObject"
        }
        _ => "error",
    }
}

/// The line of an error from its text: the innermost script frame of the
/// stack (`at f (file.jsx:3:7)`), or a parse error's `at line 3, col 7`.
pub(crate) fn line_of(text: &str) -> Option<u32> {
    for line in text.lines().skip(1) {
        let line = line.trim();
        if !line.starts_with("at ") || line.contains("(native") {
            continue;
        }
        let inner = line.rsplit_once('(')?.1.strip_suffix(')')?;
        let mut parts = inner.rsplitn(3, ':');
        let _column = parts.next()?;
        if let Some(n) = parts.next().and_then(|l| l.parse().ok()) {
            return Some(n);
        }
    }
    let at = text.find("at line ")? + "at line ".len();
    let digits: String = text[at..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

/// The line of an undefined name. Boa records positions only at some
/// instructions (calls, property reads), so a failed read of a global
/// binding reports the position before it, or none: the first line at or
/// after that one where the name occurs as a word is where it was read.
fn line_of_name(name: &str, from: Option<u32>, source: &str) -> Option<u32> {
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let from = from.unwrap_or(1).max(1) as usize;
    source
        .lines()
        .enumerate()
        .skip(from - 1)
        .find(|(_, line)| {
            line.match_indices(name).any(|(at, _)| {
                let before = line[..at].chars().next_back();
                let after = line[at + name.len()..].chars().next();
                !before.is_some_and(word) && !after.is_some_and(word)
            })
        })
        .map(|(i, _)| i as u32 + 1)
        .or((from > 1).then_some(from as u32))
}

fn string_prop(obj: &boa_engine::JsObject, key: &str, ctx: &mut Context) -> Option<String> {
    let v = obj.get(js_string!(key), ctx).ok()?;
    v.as_string().map(|s| s.to_std_string_escaped())
}

/// The [`IdsError`] of an error a script ended in; `source` is the script
/// as it ran.
pub(crate) fn from_js(
    e: &JsError,
    ctx: &mut Context,
    file: Option<String>,
    source: &str,
) -> IdsError {
    let text = e.to_string();
    let mut line = line_of(&text);
    if let Some(native) = e.as_native() {
        if let Some(name) = native.message().strip_suffix(" is not defined") {
            line = line_of_name(name, line, source);
        }
    }
    if e.as_engine().is_some() {
        let formatted = paged_script::format_error(e, ctx);
        let mut out = match paged_script::classify_budget_message(&formatted) {
            Some(kind) => IdsError::of("overBudget", "", "", kind.as_str(), file),
            None => IdsError::of("internal", "", "", &formatted, file),
        };
        out.line = line;
        return out;
    }
    let thrown: Option<JsValue> = e.clone().into_opaque(ctx).ok();
    if let Some(obj) = thrown.as_ref().and_then(JsValue::as_object) {
        // One of ours, or a script's own error that names its number.
        let code = string_prop(&obj, "pagedCode", ctx);
        let number = obj
            .get(js_string!("number"), ctx)
            .ok()
            .and_then(|v| v.as_number());
        if code.is_some() || number.is_some() {
            let message = string_prop(&obj, "message", ctx).unwrap_or_default();
            let code = code.unwrap_or_else(|| "error".to_string());
            return IdsError {
                number: number.map_or(def(&code).number, |n| n as i32),
                message,
                line,
                file,
                paged_code: code,
            };
        }
    }
    if let Ok(native) = e.try_native(ctx) {
        let name = native.kind().to_string();
        let message = native.message().to_string();
        let code = classify(&name, &message);
        let mut out = IdsError::of(code, "", "", &format!("{name}: {message}"), file);
        out.line = line;
        return out;
    }
    let mut out = IdsError::of("error", "", "", &paged_script::format_error(e, ctx), file);
    out.line = line;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_come_from_the_stack_or_the_parse_error() {
        assert_eq!(
            line_of("TypeError: x\n    at f (native)\n    at <main> (job.jsx:3:7)"),
            Some(3)
        );
        assert_eq!(
            line_of("SyntaxError: unexpected token at line 12, col 4"),
            Some(12)
        );
        assert_eq!(line_of("Error: no position"), None);
    }

    #[test]
    fn an_undefined_names_line_is_where_it_occurs() {
        let source = "var nopeX = 1;\n\nx(nope);\nnope();";
        assert_eq!(line_of_name("nope", None, source), Some(3));
        assert_eq!(line_of_name("nope", Some(4), source), Some(4));
        assert_eq!(line_of_name("absent", None, source), None);
        assert_eq!(line_of_name("absent", Some(2), source), Some(2));
    }

    #[test]
    fn engine_errors_take_extendscripts_codes() {
        assert_eq!(classify("ReferenceError", "x is not defined"), "reference");
        assert_eq!(
            classify("TypeError", "not a callable function"),
            "notAFunction"
        );
        assert_eq!(
            classify("TypeError", "cannot read property of undefined"),
            "undefinedObject"
        );
        assert_eq!(classify("SyntaxError", "x"), "syntax");
        assert_eq!(classify("RangeError", "x"), "error");
    }
}
