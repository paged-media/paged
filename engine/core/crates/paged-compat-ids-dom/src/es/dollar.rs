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

//! The `$` object: ExtendScript's helper, member by member.
//!
//! | Member | Behaviour |
//! |---|---|
//! | `write`, `writeln` | the run's console (and the host's) |
//! | `fileName`, `line`, `stack` | the file, line and calls of the code reading them, through the line map |
//! | `global` | the global object |
//! | `evalFile(file)` | reads the file from the sandbox, preprocesses it (includes, dialect) and evaluates it in the global scope; its completion value |
//! | `sleep(ms)` | advances the run's clock by `ms`: the wall-clock budget counts it, the host's thread is not held |
//! | `hiresTimer` | microseconds since it was last read (since the run started, the first time) |
//! | `getenv`, `setenv` | the session's environment: `HOME`, `TMPDIR`, `TEMP` and `TMP` name sandbox folders; others are `null` until a script sets them; the host's process environment is never read |
//! | `os` | `Macintosh OS` and the host's platform: the sandbox's paths are Macintosh-like (`File.fs`) |
//! | `version`, `build`, `engineName`, `locale`, `decimalPoint`, `appEncoding` | the ExtendScript version the dialect follows (`4.5.6`), paged's version, `main` or the `#targetengine` name, `en_US`, `.`, `MACINTOSH` |
//! | `level`, `flags`, `strict`, `memCache`, `localize` | kept and read back; there is no debugger |
//! | `error` | the error a `catch` block last received |
//! | `includePath` | the script's folder and its `#includepath` folders |
//! | `gc()` | collects garbage |
//! | `about`, `bp`, `clearbp`, `setbp`, `colorPicker`, `list`, `listLO`, `summary`, `screens`, `dictionary`, `buildDate` | unsupported: the adapter's error, counted |
//!
//! A read-only member written is ExtendScript's error 46.

use boa_engine::object::builtins::JsFunction;
use boa_engine::object::{FunctionObjectBuilder, ObjectInitializer};
use boa_engine::property::Attribute;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsString, JsValue, NativeFunction, Source};
use paged_host_api::{ConsoleChannel, VPath};

use super::{pre, unit_index};
use crate::error::throw;
use crate::host;
use crate::with_state;

/// The ExtendScript version the dialect follows (the desktop recording's).
pub const EXTENDSCRIPT_VERSION: &str = "4.5.6";

/// The deepest `$.evalFile` nesting.
const MAX_EVAL_DEPTH: usize = 32;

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

/// A frame of the script: its unit, its line there and its function's
/// name, innermost first; the adapter's own code is skipped.
fn frames(ctx: &Context) -> Vec<(usize, u32, String)> {
    ctx.stack_trace()
        .filter_map(|frame| {
            let at = frame.position();
            let unit = unit_index(&at.path.to_string())?;
            let line = at.position.map_or(0, |p| p.line_number());
            Some((unit, line, at.function_name.to_std_string_escaped()))
        })
        .collect()
}

/// The file and line of the code that is running: the innermost frame of
/// the script, mapped to the file its author wrote.
pub(crate) fn here(ctx: &Context) -> (String, u32) {
    let top = frames(ctx).into_iter().next();
    with_state(ctx, |s| {
        let (unit, line) = top.map_or((0, 0), |(u, l, _)| (u, l));
        match s.es.units.get(unit) {
            Some(u) => {
                let (path, l) = u.origin(line.max(1));
                (
                    path.map(ToString::to_string).unwrap_or_default(),
                    if line == 0 { 0 } else { l },
                )
            }
            None => (String::new(), line),
        }
    })
}

fn file_name(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsString::from(here(ctx).0).into())
}

fn line(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsValue::from(here(ctx).1))
}

/// `$.stack`: the calls, outermost first, each file named before its
/// calls (`[job.jsx]\nmain()\nf()\n`).
fn stack(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let frames = frames(ctx);
    let text = with_state(ctx, |s| {
        let mut out = String::new();
        let mut last_file: Option<String> = None;
        for (unit, line, name) in frames.into_iter().rev() {
            let file =
                s.es.units
                    .get(unit)
                    .and_then(|u| u.origin(line.max(1)).0.cloned())
                    .map_or_else(String::new, |p| {
                        p.file_name().unwrap_or_default().to_string()
                    });
            if last_file.as_deref() != Some(file.as_str()) {
                out.push_str(&format!("[{file}]\n"));
                last_file = Some(file);
            }
            let name = if name.is_empty() || name == "<main>" {
                "anonymous".to_string()
            } else {
                name
            };
            out.push_str(&format!("{name}()\n"));
        }
        out
    });
    Ok(JsString::from(text).into())
}

fn global(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(ctx.global_object().into())
}

fn os(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let platform = host::with_host(ctx, |h| h.host_info().platform);
    Ok(JsString::from(format!("Macintosh OS (paged on {platform})")).into())
}

fn version(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    Ok(js_string!(EXTENDSCRIPT_VERSION).into())
}

fn build(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let v = host::with_host(ctx, |h| h.host_info().version);
    Ok(JsString::from(v).into())
}

fn engine_name(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsString::from(with_state(ctx, |s| s.es.engine_name.clone())).into())
}

fn decimal_point(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let comma = with_state(ctx, |s| {
        let l =
            s.es.kept
                .get("locale")
                .and_then(JsValue::as_string)
                .map(|l| l.to_std_string_escaped())
                .unwrap_or_default();
        [
            "de", "fr", "it", "es", "nl", "pt", "ru", "pl", "sv", "da", "fi", "nb", "cs",
        ]
        .iter()
        .any(|p| l.starts_with(p))
    });
    Ok(js_string!(if comma { "," } else { "." }).into())
}

fn app_encoding(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    Ok(js_string!(super::codec::FALLBACK).into())
}

/// `$.hiresTimer`: microseconds since the last read.
fn hires_timer(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let now = host::link(ctx).now_ms();
    let since = with_state(ctx, |s| {
        let last = s.es.hires_last.replace(now).unwrap_or(s.es.started_ms);
        ((now - last) * 1000.0).max(0.0).round()
    });
    Ok(JsValue::from(since))
}

fn include_path(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let text = with_state(ctx, |s| {
        let main = s.es.units.first();
        let mut parts: Vec<String> = main
            .and_then(|u| u.files.first())
            .and_then(|f| f.path.as_ref())
            .and_then(VPath::parent)
            .map(|p| vec![p.to_string()])
            .unwrap_or_default();
        if let Some(u) = main {
            parts.extend(u.include_path.iter().map(ToString::to_string));
        }
        parts.join(";")
    });
    Ok(JsString::from(text).into())
}

fn last_error(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(with_state(ctx, |s| s.es.last_error.clone()).unwrap_or_else(JsValue::null))
}

fn set_last_error(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let v = args.get_or_undefined(0).clone();
    with_state(ctx, |s| s.es.last_error = Some(v));
    Ok(JsValue::undefined())
}

/// The value of a kept member (`$.level`).
fn kept(name: &'static str, default: fn() -> JsValue) -> NativeFunction {
    NativeFunction::from_copy_closure(move |_, _, ctx| {
        Ok(with_state(ctx, |s| s.es.kept.get(name).cloned()).unwrap_or_else(default))
    })
}

fn keep(name: &'static str) -> NativeFunction {
    NativeFunction::from_copy_closure(move |_, args, ctx| {
        let v = args.get_or_undefined(0).clone();
        with_state(ctx, |s| s.es.kept.insert(name, v));
        Ok(JsValue::undefined())
    })
}

fn read_only(name: &'static str) -> NativeFunction {
    NativeFunction::from_copy_closure(move |_, _, ctx| {
        Err(throw(ctx, "readOnlyProperty", "", name, ""))
    })
}

fn refused(member: &'static str) -> NativeFunction {
    NativeFunction::from_copy_closure(move |_, _, ctx| {
        Err(super::unsupported(
            ctx,
            &format!("$.{member}"),
            "a server has no debugger or desktop",
        ))
    })
}

fn sleep(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let ms = args.get_or_undefined(0).to_number(ctx)?;
    host::link(ctx).sleep(ms);
    Ok(JsValue::undefined())
}

fn getenv(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let value = with_state(ctx, |s| {
        if let Some(v) = s.session.env.get(&name) {
            return Some(v.clone());
        }
        let f = &s.es.folders;
        match name.as_str() {
            "HOME" => Some(f.home.to_string()),
            "TMPDIR" | "TEMP" | "TMP" => Some(f.temp.to_string()),
            _ => None,
        }
    });
    Ok(value.map_or(JsValue::null(), |v| JsString::from(v).into()))
}

fn setenv(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let value = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    with_state(ctx, |s| s.session.env.insert(name, value));
    Ok(JsValue::undefined())
}

fn gc(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    boa_engine::gc::force_collect();
    Ok(JsValue::undefined())
}

fn to_string(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    Ok(js_string!("[Helper Object]").into())
}

/// The sandbox path an `evalFile` argument names: a `File`, or a path.
fn eval_target(value: &JsValue, ctx: &mut Context) -> JsResult<Option<VPath>> {
    if let Some(obj) = value.as_object() {
        let p = obj.get(js_string!("_p"), ctx)?;
        if let Some(p) = p.as_string() {
            return Ok(VPath::parse(&p.to_std_string_escaped()).ok());
        }
    }
    let text = value.to_string(ctx)?.to_std_string_escaped();
    let (folders, current) = with_state(ctx, |s| (s.es.folders.clone(), s.es.current.clone()));
    Ok(super::path::resolve(&text, &current, &folders).ok())
}

/// `$.evalFile(file)`: see the module documentation.
fn eval_file(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let target = eval_target(args.get_or_undefined(0), ctx)?;
    super::file::flush_all(ctx);
    let bytes = target.as_ref().and_then(|p| {
        host::with_host(ctx, |h| match h.fs().stat(p) {
            Ok(s) if s.kind == paged_host_api::EntryKind::File => h.fs().read(p).ok(),
            _ => None,
        })
    });
    let (Some(path), Some(bytes)) = (target, bytes) else {
        return Err(super::io_error(ctx));
    };
    let depth = with_state(ctx, |s| s.es.eval_depth);
    if depth >= MAX_EVAL_DEPTH {
        return Err(throw(ctx, "stackOverrun", "", "", ""));
    }
    let (folders, current) = with_state(ctx, |s| (s.es.folders.clone(), s.es.current.clone()));
    let text = pre::decode(&bytes);
    let unit = host::with_host(ctx, |h| {
        pre::preprocess(&text, Some(&path), &*h.fs(), &folders, &current)
    });
    let unit = match unit {
        Ok(u) => u,
        Err(e) => return Err(super::directive_error(ctx, &e)),
    };
    let index = super::add_unit(ctx, unit);
    let unit_path = super::unit_path(index);
    let source = with_state(ctx, |s| s.es.units[index].source.clone());
    let script = match boa_engine::Script::parse(
        Source::from_bytes(&source).with_path(std::path::Path::new(&unit_path)),
        None,
        ctx,
    ) {
        Ok(script) => script,
        Err(e) => return Err(super::errors::parse_error(ctx, &e, index)),
    };
    with_state(ctx, |s| s.es.eval_depth += 1);
    let out = script.evaluate(ctx);
    with_state(ctx, |s| s.es.eval_depth -= 1);
    out
}

fn function(ctx: &mut Context, f: NativeFunction, name: &str) -> JsFunction {
    FunctionObjectBuilder::new(ctx.realm(), f)
        .name(JsString::from(name))
        .length(0)
        .build()
}

/// The `$` object.
pub(crate) fn install(ctx: &mut Context) -> JsResult<()> {
    type Getter = (&'static str, NativeFunction);
    let read_only_members: Vec<Getter> = vec![
        ("fileName", NativeFunction::from_fn_ptr(file_name)),
        ("line", NativeFunction::from_fn_ptr(line)),
        ("stack", NativeFunction::from_fn_ptr(stack)),
        ("global", NativeFunction::from_fn_ptr(global)),
        ("os", NativeFunction::from_fn_ptr(os)),
        ("version", NativeFunction::from_fn_ptr(version)),
        ("build", NativeFunction::from_fn_ptr(build)),
        ("engineName", NativeFunction::from_fn_ptr(engine_name)),
        ("decimalPoint", NativeFunction::from_fn_ptr(decimal_point)),
        ("appEncoding", NativeFunction::from_fn_ptr(app_encoding)),
        ("hiresTimer", NativeFunction::from_fn_ptr(hires_timer)),
        ("includePath", NativeFunction::from_fn_ptr(include_path)),
    ];
    type Kept = (&'static str, fn() -> JsValue);
    let kept_members: [Kept; 6] = [
        ("level", || JsValue::from(0)),
        ("flags", || JsValue::from(0)),
        ("strict", || JsValue::from(true)),
        ("memCache", || JsValue::from(0)),
        ("localize", || JsValue::from(false)),
        ("locale", || js_string!("en_US").into()),
    ];
    let methods: [(&str, boa_engine::native_function::NativeFunctionPointer); 9] = [
        ("writeln", writeln),
        ("write", write),
        ("evalFile", eval_file),
        ("sleep", sleep),
        ("getenv", getenv),
        ("setenv", setenv),
        ("gc", gc),
        ("toString", to_string),
        ("toSource", to_string),
    ];
    let refused_methods = [
        "about",
        "bp",
        "clearbp",
        "setbp",
        "colorPicker",
        "list",
        "listLO",
        "summary",
    ];
    let refused_props = ["screens", "dictionary", "buildDate"];

    let mut accessors: Vec<(&'static str, JsFunction, JsFunction)> = Vec::new();
    for (name, get) in read_only_members {
        let g = function(ctx, get, name);
        let s = function(ctx, read_only(name), name);
        accessors.push((name, g, s));
    }
    for (name, default) in kept_members {
        let g = function(ctx, kept(name, default), name);
        let s = function(ctx, keep(name), name);
        accessors.push((name, g, s));
    }
    let g = function(ctx, NativeFunction::from_fn_ptr(last_error), "error");
    let s = function(ctx, NativeFunction::from_fn_ptr(set_last_error), "error");
    accessors.push(("error", g, s));
    for name in refused_props {
        let g = function(ctx, refused(name), name);
        let s = function(ctx, refused(name), name);
        accessors.push((name, g, s));
    }
    let mut init = ObjectInitializer::new(ctx);
    for (name, f) in methods {
        init.function(NativeFunction::from_fn_ptr(f), JsString::from(name), 1);
    }
    for name in refused_methods {
        init.function(refused(name), JsString::from(name), 0);
    }
    for (name, g, s) in accessors {
        init.accessor(
            JsString::from(name),
            Some(g),
            Some(s),
            Attribute::CONFIGURABLE,
        );
    }
    let dollar = init.build();
    ctx.register_global_property(
        js_string!("$"),
        dollar,
        Attribute::WRITABLE | Attribute::CONFIGURABLE,
    )?;
    Ok(())
}
