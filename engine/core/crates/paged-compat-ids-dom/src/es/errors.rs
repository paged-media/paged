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

//! The engine's errors as ExtendScript raises them: the number, the class
//! name and the message ExtendScript gives for the same mistake (recorded
//! by the desktop probe, `tooling/oracle/indesign/scripting/`), and the
//! fields ExtendScript adds to an error object: `number`, `line`,
//! `fileName`, `source`, `start`, `end`.
//!
//! A script sees them twice: in a `catch` block (the preprocessor makes
//! every `catch (e) {` call [`shape`] first, `super::dialect`), and in the
//! run's outcome when no block catches it ([`crate::error::from_js`] shapes
//! it the same way). Positions come from the error's stack and are mapped
//! through the unit's line map to the file and line the author wrote.

use boa_engine::object::JsObject;
use boa_engine::property::PropertyDescriptor;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsString, JsSymbol, JsValue};

use super::lex::{self, Kind};
use crate::error::def;
use crate::with_state;

/// How ExtendScript reports one error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Shape {
    /// paged's code (`dom/errors.toml`).
    pub code: &'static str,
    pub number: i32,
    /// The class name ExtendScript gives it.
    pub name: &'static str,
    pub message: String,
}

fn shape(code: &'static str, name: &'static str, message: String) -> Shape {
    Shape {
        code,
        number: def(code).number,
        name,
        message,
    }
}

/// The text of line `line` (1-based) of `src`.
fn line_text(src: &str, line: u32) -> &str {
    src.split('\n').nth(line.max(1) as usize - 1).unwrap_or("")
}

/// The byte offset of column `col` (1-based, in characters) of `text`.
fn column_offset(text: &str, col: u32) -> usize {
    text.char_indices()
        .nth(col.max(1) as usize - 1)
        .map_or(text.len(), |(i, _)| i)
}

/// The expression that ends right before byte `end` of `text`: a chain of
/// names, member accesses and bracketed parts (`doc.pages[0].f`).
fn expression_before(text: &str, end: usize) -> Option<String> {
    let toks = lex::significant(&text[..end]);
    let operand = |k: Kind| matches!(k, Kind::Ident | Kind::Number | Kind::Str);
    // The expression is `toks[i..]`.
    let mut i = toks.len();
    while i > 0 {
        let t = toks[i - 1];
        match t.text(text) {
            ")" | "]" if t.kind == Kind::Punct => {
                let mut depth = 0i32;
                loop {
                    i -= 1;
                    match toks[i].text(text) {
                        ")" | "]" => depth += 1,
                        "(" | "[" => depth -= 1,
                        _ => {}
                    }
                    if depth == 0 || i == 0 {
                        break;
                    }
                }
            }
            _ if operand(t.kind) => i -= 1,
            _ => break,
        }
        if i == 0 {
            break;
        }
        let before = toks[i - 1];
        if before.is(text, ".") {
            i -= 1;
        } else if !(toks[i].is(text, "[") || toks[i].is(text, "("))
            || !(operand(before.kind) || before.is(text, ")") || before.is(text, "]"))
        {
            break;
        }
    }
    let text = text[toks.get(i)?.start..end].trim();
    let text = text
        .strip_prefix('(')
        .and_then(|t| t.strip_suffix(')'))
        .unwrap_or(text);
    (!text.is_empty()).then(|| text.to_string())
}

/// The expression after `new` at byte `at` of `text`, up to its arguments.
fn constructed_at(text: &str, at: usize) -> Option<String> {
    let rest = text.get(at..)?.trim_start().strip_prefix("new")?;
    let end = rest.find('(').unwrap_or(rest.len());
    let name = rest[..end].trim();
    (!name.is_empty()).then(|| name.to_string())
}

/// A runtime error of the engine as ExtendScript raises it, given the
/// engine's class name and message and, when known, the source line and
/// column it was raised at.
pub(crate) fn runtime(class: &str, message: &str, src: Option<(&str, u32, u32)>) -> Shape {
    let at = src.map(|(s, line, col)| {
        let text = line_text(s, line);
        (text, column_offset(text, col))
    });
    match class {
        "ReferenceError" => match message.strip_suffix(" is not defined") {
            Some(name) => shape(
                "reference",
                "ReferenceError",
                format!("{name} is undefined"),
            ),
            None => shape("reference", "ReferenceError", message.to_string()),
        },
        "TypeError"
            if message.contains("not a callable function")
                || message.ends_with("is not a function") =>
        {
            let callee = at.and_then(|(text, off)| {
                let paren = text[off..].starts_with('(').then_some(off)?;
                expression_before(text, paren)
            });
            let callee = callee.unwrap_or_else(|| "value".to_string());
            shape(
                "notAFunction",
                "ReferenceError",
                format!("{callee} is not a function"),
            )
        }
        "TypeError" if message.contains("not a constructor") => {
            let callee = at.and_then(|(text, off)| constructed_at(text, off));
            let callee = callee.unwrap_or_else(|| "value".to_string());
            shape(
                "notAConstructor",
                "ReferenceError",
                format!("{callee} does not have a constructor"),
            )
        }
        "TypeError" if message.starts_with("cannot set non-writable property") => {
            let name = message.rsplit(": ").next().unwrap_or("property");
            shape(
                "readOnlyProperty",
                "ReferenceError",
                format!("{name} is read only"),
            )
        }
        "TypeError" if message.contains("undefined") || message.contains("null") => {
            // The engine does not say which: the receiver's text does when
            // it is the literal `null`.
            let null = at.is_some_and(|(text, off)| {
                text[..off]
                    .trim_end_matches('.')
                    .trim_end()
                    .ends_with("null")
            });
            let what = if null { "null" } else { "undefined" };
            shape(
                "undefinedObject",
                "TypeError",
                format!("{what} is not an object"),
            )
        }
        "RangeError" => shape("range", "RangeError", message.to_string()),
        "URIError" | "UriError" => shape("uri", "URIError", message.to_string()),
        "SyntaxError" => syntax(message, src.map_or("", |s| s.0)).0,
        _ => shape("error", "Error", message.to_string()),
    }
}

/// The position a parse error's message names (`at line 3, col 7`), and
/// the message without it.
fn parse_position(message: &str) -> (&str, Option<(u32, u32)>) {
    let Some(at) = message.rfind(" at line ") else {
        return (message, None);
    };
    let rest = &message[at + " at line ".len()..];
    let mut parts = rest.split(", col ");
    let line = parts.next().and_then(|l| l.trim().parse().ok());
    let col = parts.next().and_then(|c| {
        c.trim()
            .trim_end_matches(|ch: char| !ch.is_ascii_digit())
            .parse()
            .ok()
    });
    match (line, col) {
        (Some(l), c) => (&message[..at], Some((l, c.unwrap_or(1)))),
        _ => (message, None),
    }
}

/// A parse error as ExtendScript raises it, and its line and column in
/// `src` (the unit's source).
pub(crate) fn syntax(message: &str, src: &str) -> (Shape, Option<(u32, u32)>) {
    let (text, at) = parse_position(message);
    let quoted = |s: &str| -> Option<String> {
        let a = s.find('\'')? + 1;
        let b = a + s[a..].find('\'')?;
        Some(s[a..b].to_string())
    };
    if text.starts_with("expected token 'identifier'") {
        return (
            shape(
                "syntaxVariable",
                "TypeError",
                "Variable name expected".into(),
            ),
            at,
        );
    }
    if let Some(rest) = text.strip_prefix("unexpected token ") {
        if rest.contains("primary expression") {
            let token = quoted(rest).unwrap_or_else(|| rest.to_string());
            return (
                shape(
                    "syntaxNoValue",
                    "ReferenceError",
                    format!("{token} does not have a value"),
                ),
                at,
            );
        }
    }
    if let Some(rest) = text.strip_prefix("expected token ") {
        let token = quoted(rest).unwrap_or_else(|| rest.to_string());
        return (
            shape("syntax", "SyntaxError", format!("Expected: {token}")),
            at,
        );
    }
    if text.starts_with("unterminated string") {
        return (
            shape(
                "syntaxString",
                "SyntaxError",
                "Unterminated string constant".into(),
            ),
            at,
        );
    }
    if text.starts_with("abrupt end") {
        // What is still open says what is missing.
        let toks = lex::significant(src);
        let mut open: Vec<(&str, usize)> = Vec::new();
        for t in &toks {
            if t.kind != Kind::Punct {
                continue;
            }
            match t.text(src) {
                o @ ("{" | "(" | "[") => open.push((o, t.start)),
                "}" | ")" | "]" => {
                    open.pop();
                }
                _ => {}
            }
        }
        let line_at = |offset: usize| src[..offset].matches('\n').count() as u32 + 1;
        let last = toks.last().map_or(1, |t| line_at(t.start));
        return match open.last() {
            Some(&("{", start)) => (
                shape(
                    "syntaxBrace",
                    "SyntaxError",
                    "No matching closing brace found".into(),
                ),
                Some((line_at(start), 1)),
            ),
            Some(&(o, _)) => {
                let close = if o == "(" { ")" } else { "]" };
                (
                    shape("syntax", "SyntaxError", format!("Expected: {close}")),
                    Some((last, 1)),
                )
            }
            None => (
                shape("syntax", "SyntaxError", "Unexpected end of file".into()),
                Some((last, 1)),
            ),
        };
    }
    (shape("syntax", "SyntaxError", text.to_string()), at)
}

/// The frame a stack names first, as (unit, line, column); the adapter's
/// own code (the ExtendScript prelude) is skipped.
///
/// The column is kept only when that frame is where the error was raised:
/// an error raised in `eval`'s code names the line of the `eval` call, and
/// no expression of it.
pub(crate) fn frame_of(stack: &str) -> Option<(usize, u32, Option<u32>)> {
    let mut first = true;
    for line in stack.lines() {
        let line = line.trim();
        let Some(inner) = line
            .strip_prefix("at ")
            .and_then(|l| l.rsplit_once('('))
            .and_then(|(_, i)| i.strip_suffix(')'))
        else {
            continue;
        };
        if inner.starts_with("native") || inner.starts_with(super::PRELUDE_PATH) {
            continue;
        }
        let raised_here = std::mem::replace(&mut first, false);
        let mut parts = inner.rsplitn(3, ':');
        let (Some(col), Some(row), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let Some(unit) = super::unit_index(path) else {
            continue;
        };
        let col = col.parse().ok().filter(|_| raised_here);
        return Some((unit, row.parse().unwrap_or(0), col));
    }
    None
}

/// The private symbol that marks a shaped error.
fn marker(ctx: &mut Context) -> JsSymbol {
    with_state(ctx, |s| {
        s.es.shaped
            .get_or_insert_with(|| {
                JsSymbol::new(Some(js_string!("paged.es.shaped"))).expect("a symbol")
            })
            .clone()
    })
}

fn define(obj: &JsObject, key: &str, value: impl Into<JsValue>, ctx: &mut Context) {
    let _ = obj.define_property_or_throw(
        JsString::from(key),
        PropertyDescriptor::builder()
            .value(value)
            .writable(true)
            .enumerable(false)
            .configurable(true),
        ctx,
    );
}

fn own_string(obj: &JsObject, key: &str, ctx: &mut Context) -> Option<String> {
    let v = obj.get(JsString::from(key), ctx).ok()?;
    v.as_string().map(|s| s.to_std_string_escaped())
}

/// The class of a native error object, by its prototype.
fn class_of(obj: &JsObject, ctx: &mut Context) -> &'static str {
    let proto = obj.prototype();
    let c = ctx.intrinsics().constructors();
    let classes = [
        (c.type_error().prototype(), "TypeError"),
        (c.reference_error().prototype(), "ReferenceError"),
        (c.range_error().prototype(), "RangeError"),
        (c.syntax_error().prototype(), "SyntaxError"),
        (c.uri_error().prototype(), "URIError"),
        (c.eval_error().prototype(), "EvalError"),
    ];
    classes
        .into_iter()
        .find(|(p, _)| proto.as_ref() == Some(p))
        .map_or("Error", |(_, n)| n)
}

/// Whether `message` is one the engine raises (not a script's own).
fn engine_message(class: &str, message: &str) -> bool {
    match class {
        "ReferenceError" => message.ends_with(" is not defined"),
        "TypeError" => {
            message.contains("not a callable function")
                || message.contains("not a constructor")
                || message.starts_with("cannot set non-writable property")
                || message.contains("'null' or 'undefined'")
                || message.starts_with("cannot read property")
        }
        "RangeError" | "URIError" | "SyntaxError" => true,
        _ => false,
    }
}

/// Shape `value` as ExtendScript shapes the error a `catch` block
/// receives (see the module documentation), in place. A value that is no
/// error object passes unchanged; an error shaped once stays as it is.
pub(crate) fn shape_value(value: &JsValue, ctx: &mut Context) -> JsResult<()> {
    let Some(obj) = value.as_object() else {
        return Ok(());
    };
    if !obj.is::<boa_engine::builtins::error::Error>() {
        return Ok(());
    }
    let mark = marker(ctx);
    if obj.has_own_property(mark.clone(), ctx)? {
        return Ok(());
    }
    let _ = obj.define_property_or_throw(
        mark,
        PropertyDescriptor::builder().value(true).enumerable(false),
        ctx,
    );
    let stack = own_string(&obj, "stack", ctx).unwrap_or_default();
    let frame = frame_of(&stack);
    // Without a frame (a parse error, an error made by the host), the
    // script's own unit.
    let unit_index = frame.map_or(0, |f| f.0);
    let unit = with_state(ctx, |s| s.es.units.get(unit_index).cloned());
    let class = class_of(&obj, ctx);
    let message = own_string(&obj, "message", ctx).unwrap_or_default();
    let mut line = frame.map(|f| f.1).filter(|&l| l > 0);
    let has_number = obj.has_own_property(js_string!("number"), ctx)?;
    if !has_number {
        let shaped = if engine_message(class, &message) {
            let at = match (&unit, line, frame.and_then(|f| f.2)) {
                (Some(u), Some(l), Some(c)) => Some((u.source.as_str(), l, c)),
                _ => None,
            };
            let s = if class == "SyntaxError" {
                let (s, pos) = syntax(&message, unit.as_ref().map_or("", |u| u.source.as_str()));
                line = line.or(pos.map(|p| p.0));
                s
            } else {
                runtime(class, &message, at)
            };
            // The engine records no position where a global name is
            // read: the stack's line is the last one it recorded, at or
            // before the name.
            if s.code == "reference" {
                if let (Some(u), Some(name)) = (&unit, message.strip_suffix(" is not defined")) {
                    line = crate::error::line_of_name(name, line, &u.source);
                }
            }
            s
        } else {
            shape("error", "Error", message.clone())
        };
        define(&obj, "number", shaped.number, ctx);
        define(&obj, "message", JsString::from(shaped.message), ctx);
        if shaped.name != "Error" || class != "Error" {
            define(&obj, "name", JsString::from(shaped.name), ctx);
        }
        if !obj.has_own_property(js_string!("pagedCode"), ctx)? {
            define(&obj, "pagedCode", JsString::from(shaped.code), ctx);
        }
    }
    let (file, file_line, source) = match &unit {
        Some(u) => {
            let (path, l) = u.origin(line.unwrap_or(1));
            (
                path.map(ToString::to_string).unwrap_or_default(),
                line.map(|_| l),
                u.files.first().map(|f| f.text.clone()).unwrap_or_default(),
            )
        }
        None => (String::new(), line, String::new()),
    };
    if !obj.has_own_property(js_string!("line"), ctx)? {
        match file_line {
            Some(l) => define(&obj, "line", l, ctx),
            None => define(&obj, "line", JsValue::undefined(), ctx),
        }
    }
    if !obj.has_own_property(js_string!("fileName"), ctx)? {
        define(&obj, "fileName", JsString::from(file), ctx);
    }
    if !obj.has_own_property(js_string!("source"), ctx)? {
        define(&obj, "source", JsString::from(source), ctx);
    }
    for key in ["start", "end"] {
        if !obj.has_own_property(JsString::from(key), ctx)? {
            define(&obj, key, 0, ctx);
        }
    }
    with_state(ctx, |s| s.es.last_error = Some(value.clone()));
    Ok(())
}

/// An error of ExtendScript's shape the adapter raises: `code`'s number,
/// the class `name`, `message`, at `at` (a file and its line) or at the
/// code that is running.
pub(crate) fn make(
    ctx: &mut Context,
    code: &str,
    name: &str,
    message: String,
    at: Option<(String, u32)>,
) -> boa_engine::JsError {
    let (file, line) = at.unwrap_or_else(|| super::dollar::here(ctx));
    let source = with_state(ctx, |s| {
        s.es.units
            .first()
            .and_then(|u| u.files.first())
            .map(|f| f.text.clone())
            .unwrap_or_default()
    });
    let obj = boa_engine::JsNativeError::error()
        .with_message(message)
        .into_opaque(ctx);
    let mark = marker(ctx);
    let _ = obj.define_property_or_throw(
        mark,
        PropertyDescriptor::builder().value(true).enumerable(false),
        ctx,
    );
    define(&obj, "number", def(code).number, ctx);
    define(&obj, "name", JsString::from(name), ctx);
    define(&obj, "pagedCode", JsString::from(code), ctx);
    if line > 0 {
        define(&obj, "line", line, ctx);
    }
    define(&obj, "fileName", JsString::from(file), ctx);
    define(&obj, "source", JsString::from(source), ctx);
    define(&obj, "start", 0, ctx);
    define(&obj, "end", 0, ctx);
    boa_engine::JsError::from_opaque(obj.into())
}

/// A unit that does not parse, as ExtendScript's syntax error at the line
/// of the file it names.
pub(crate) fn parse_error(
    ctx: &mut Context,
    e: &boa_engine::JsError,
    unit: usize,
) -> boa_engine::JsError {
    let message = e
        .as_native()
        .map_or_else(|| e.to_string(), |n| n.message().to_string());
    let Some(u) = with_state(ctx, |s| s.es.units.get(unit).cloned()) else {
        return e.clone();
    };
    let (s, pos) = syntax(&message, &u.source);
    let line = pos.map_or(1, |p| p.0);
    let (path, l) = u.origin(line);
    let file = path.map(ToString::to_string).unwrap_or_default();
    make(ctx, s.code, s.name, s.message, Some((file, l)))
}

/// The function the `catch` rewrite calls: shape and return the error.
pub(crate) fn shape_fn(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let value = args.get_or_undefined(0).clone();
    shape_value(&value, ctx)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_errors_take_extendscripts_numbers_and_messages() {
        let r =
            |class: &str, msg: &str, src: &str, col: u32| runtime(class, msg, Some((src, 1, col)));
        let s = runtime("ReferenceError", "pagedU is not defined", None);
        assert_eq!((s.number, s.message.as_str()), (2, "pagedU is undefined"));
        let s = r(
            "TypeError",
            "not a callable function",
            "var o = {}; o.f()",
            16,
        );
        assert_eq!(
            (s.number, s.name, s.message.as_str()),
            (24, "ReferenceError", "o.f is not a function")
        );
        let s = r("TypeError", "not a callable function", "(1)()", 4);
        assert_eq!(s.message, "1 is not a function");
        let s = r(
            "TypeError",
            "not a callable function",
            "x = $.noSuchMember();",
            19,
        );
        assert_eq!(s.message, "$.noSuchMember is not a function");
        let s = r("TypeError", "not a callable function", "a.b[c(1)].d()", 12);
        assert_eq!(s.message, "a.b[c(1)].d is not a function");
        let s = r("TypeError", "not a constructor", "var n = 1; new n()", 12);
        assert_eq!(
            (s.number, s.message.as_str()),
            (22, "n does not have a constructor")
        );
        let s = r(
            "TypeError",
            "cannot convert 'null' or 'undefined' to object",
            "var n = null; n.x",
            17,
        );
        assert_eq!(
            (s.number, s.message.as_str()),
            (21, "undefined is not an object")
        );
        let s = r(
            "TypeError",
            "cannot convert 'null' or 'undefined' to object",
            "null.x",
            6,
        );
        assert_eq!(s.message, "null is not an object");
        let s = runtime("TypeError", "cannot set non-writable property: PI", None);
        assert_eq!((s.number, s.message.as_str()), (46, "PI is read only"));
        assert_eq!(
            runtime("RangeError", "invalid array length", None).number,
            41
        );
        assert_eq!(runtime("URIError", "x", None).number, 31);
    }

    #[test]
    fn parse_errors_take_extendscripts_numbers() {
        let s = |m: &str, src: &str| {
            let (s, at) = syntax(m, src);
            (s.number, s.message, at.map(|a| a.0))
        };
        assert_eq!(
            s(
                "expected token 'identifier', got '=' in identifier parsing at line 1, col 5",
                "var = 1"
            ),
            (17, "Variable name expected".into(), Some(1))
        );
        assert_eq!(
            s(
                "unexpected token ';', primary expression at line 2, col 4",
                "1;\n2 +;"
            ),
            (23, "; does not have a value".into(), Some(2))
        );
        assert_eq!(
            s(
                "expected token ';', got 'b' in expression statement at line 1, col 3",
                "a b"
            ),
            (25, "Expected: ;".into(), Some(1))
        );
        assert_eq!(s("unterminated string literal", "'abc").0, 4);
        assert_eq!(s("abrupt end", "(1"), (25, "Expected: )".into(), Some(1)));
        assert_eq!(
            s("abrupt end", "x;\n{\n y"),
            (14, "No matching closing brace found".into(), Some(2))
        );
    }

    #[test]
    fn a_stack_names_the_unit_frame() {
        assert_eq!(
            frame_of("    at f (es-unit-1:2:12)\n    at <main> (es-unit-0:4:2)\n"),
            Some((1, 2, Some(12)))
        );
        assert_eq!(
            frame_of("    at File.read (paged-es-prelude:3:1)\n    at <main> (es-unit-0:4:2)\n"),
            Some((0, 4, Some(2)))
        );
        assert_eq!(
            frame_of("    at <main> (es-unit-0:?:?)"),
            Some((0, 0, None))
        );
        assert_eq!(frame_of(""), None);
    }
}
