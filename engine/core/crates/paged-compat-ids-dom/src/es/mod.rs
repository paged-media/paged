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

//! ExtendScript: what a `.jsx` script has that JavaScript does not.
//!
//! - The preprocessor directives (`#target`, `#targetengine`, `#strict`,
//!   `#script`, `#include`, `#includepath`, and their `//@` spellings).
//!   [`preprocess`] reads them and blanks the `#` lines, so line numbers
//!   stay those of the file. `#include` is refused until Phase 1, which
//!   resolves it through the host's sandbox.
//! - The `$` object: `$.writeln` and `$.write` print to the console.
//!
//! The rest of the dialect (ExtendScript's error messages, `File` and
//! `Folder`, the `$` members beyond printing, operator overloading, XML
//! literals) arrives with the later phases; the language itself is Boa's,
//! with Annex B (engine ADR 001, amendment of 2026-12-06).

use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{js_string, Context, JsResult, JsValue, NativeFunction};
use paged_host_api::ConsoleChannel;

use crate::error::IdsError;
use crate::with_state;

/// A preprocessor directive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Directive {
    /// `#target indesign` (the application a script is for; paged runs it).
    Target(String),
    /// `#targetengine session` (a persistent engine; Phase 2A).
    TargetEngine(String),
    /// `#include "lib.jsxinc"`.
    Include(String),
    /// `#includepath "a;b"`.
    IncludePath(String),
    /// `#strict on`, `#script name` and any other directive.
    Other(String, String),
}

/// A script after the preprocessor: its text with the `#` lines blanked,
/// and the directives it named, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Preprocessed {
    pub source: String,
    pub directives: Vec<Directive>,
}

fn directive(line: &str) -> Option<(String, String)> {
    let body = line
        .trim_start()
        .strip_prefix('#')
        .or_else(|| line.trim_start().strip_prefix("//@"))?;
    let mut parts = body.splitn(2, char::is_whitespace);
    let name = parts.next()?.to_string();
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let arg = parts
        .next()
        .unwrap_or("")
        .trim()
        .trim_end_matches(';')
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .to_string();
    Some((name, arg))
}

/// Read and blank the directives (see the module documentation).
pub fn preprocess(source: &str) -> Result<Preprocessed, IdsError> {
    let mut out = String::with_capacity(source.len());
    let mut directives = Vec::new();
    for (i, line) in source.split_inclusive('\n').enumerate() {
        let Some((name, arg)) = directive(line) else {
            out.push_str(line);
            continue;
        };
        let directive = match name.to_ascii_lowercase().as_str() {
            "target" => Directive::Target(arg),
            "targetengine" => Directive::TargetEngine(arg),
            "include" => Directive::Include(arg),
            "includepath" => Directive::IncludePath(arg),
            _ => Directive::Other(name, arg),
        };
        if let Directive::Include(file) = &directive {
            let mut e = IdsError::of(
                "include",
                "",
                "",
                &format!("#include {file:?}: including files arrives with Phase 1"),
                None,
            );
            e.line = Some(i as u32 + 1);
            return Err(e);
        }
        directives.push(directive);
        // A `//@` line is a comment already; a `#` line becomes empty.
        if line.trim_start().starts_with('#') {
            if line.ends_with('\n') {
                out.push('\n');
            }
        } else {
            out.push_str(line);
        }
    }
    Ok(Preprocessed {
        source: out,
        directives,
    })
}

/// The arguments as text, joined as `$.write` joins them.
fn joined(args: &[JsValue], ctx: &mut Context) -> JsResult<String> {
    let mut text = String::new();
    for arg in args {
        text.push_str(&arg.to_string(ctx)?.to_std_string_escaped());
    }
    Ok(text)
}

fn writeln(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let text = joined(args, ctx)?;
    with_state(ctx, |s| {
        let line = std::mem::take(&mut s.pending) + &text;
        s.line(ConsoleChannel::Log, line);
    });
    Ok(JsValue::undefined())
}

fn write(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let text = joined(args, ctx)?;
    with_state(ctx, |s| {
        // A newline in the text ends a line.
        let mut parts = text.split('\n').peekable();
        while let Some(part) = parts.next() {
            s.pending.push_str(part);
            if parts.peek().is_some() {
                let line = std::mem::take(&mut s.pending);
                s.line(ConsoleChannel::Log, line);
            }
        }
    });
    Ok(JsValue::undefined())
}

/// The `$` object.
pub(crate) fn install(ctx: &mut Context) -> JsResult<()> {
    let dollar = ObjectInitializer::new(ctx)
        .function(
            NativeFunction::from_fn_ptr(writeln),
            js_string!("writeln"),
            1,
        )
        .function(NativeFunction::from_fn_ptr(write), js_string!("write"), 1)
        .build();
    ctx.register_global_property(js_string!("$"), dollar, Attribute::empty())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directives_are_read_and_blanked_keeping_lines() {
        let pre =
            preprocess("#target indesign\n#targetengine \"session\"\n//@strict on\nvar a = 1;\n")
                .unwrap();
        assert_eq!(pre.source, "\n\n//@strict on\nvar a = 1;\n");
        assert_eq!(
            pre.directives,
            vec![
                Directive::Target("indesign".into()),
                Directive::TargetEngine("session".into()),
                Directive::Other("strict".into(), "on".into()),
            ]
        );
        // `#` inside code is not a directive.
        let pre = preprocess("var s = '#x';\n  # not a directive name 1\n").unwrap();
        assert_eq!(pre.source, "var s = '#x';\n  # not a directive name 1\n");
    }

    #[test]
    fn include_is_refused_with_its_line() {
        let e = preprocess("var a;\n#include \"lib.jsxinc\"\n").unwrap_err();
        assert_eq!(e.paged_code, "include");
        assert_eq!(e.line, Some(2));
        assert!(e.message.contains("lib.jsxinc"), "{}", e.message);
    }
}
