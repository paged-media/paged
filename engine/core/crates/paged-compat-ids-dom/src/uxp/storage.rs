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

//! `require("uxp").storage` and `require("os")` (engine ADR 1359): UXP's
//! file system over the host's sandbox (`SandboxFs`, reached through the
//! run's host link), and the operating system as the sandbox shows it.
//! `storage.js` makes UXP's entries and promises; this module is its door
//! to the sandbox, a function per file system call on sandbox paths.

use boa_engine::object::builtins::JsArray;
use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{
    js_string, Context, JsArgs, JsNativeError, JsObject, JsResult, JsString, JsValue,
    NativeFunction, Source,
};
use paged_host_api::{EntryKind, HostError, VPath};

use crate::error::throw;
use crate::host::with_host;
use crate::with_state;

/// Argument `i` as a sandbox path.
fn path_arg(ctx: &mut Context, args: &[JsValue], i: usize) -> JsResult<VPath> {
    let text = args
        .get_or_undefined(i)
        .to_string(ctx)?
        .to_std_string_escaped();
    VPath::parse(&text).map_err(|e| io_error(ctx, &text, &e))
}

/// A file system failure, as the promise's rejection.
fn io_error(ctx: &mut Context, path: &str, e: &HostError) -> boa_engine::JsError {
    throw(
        ctx,
        "io",
        "storage",
        path,
        &format!("{path}: {}", e.message),
    )
}

/// `read(path, binary)`: the text, or the bytes as numbers.
fn read(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    let binary = args.get_or_undefined(1).to_boolean();
    let bytes =
        with_host(ctx, |h| h.fs().read(&path)).map_err(|e| io_error(ctx, path.as_str(), &e))?;
    if binary {
        let values = bytes.into_iter().map(JsValue::from);
        return Ok(JsArray::from_iter(values, ctx).into());
    }
    Ok(JsString::from(String::from_utf8_lossy(&bytes).as_ref()).into())
}

/// `write(path, data, append)`: data a string (UTF-8) or byte numbers;
/// the number of bytes written.
fn write(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    let data = args.get_or_undefined(1);
    let mut bytes: Vec<u8> = match data.as_string() {
        Some(s) => s.to_std_string_escaped().into_bytes(),
        None => {
            let Some(o) = data.as_object().filter(|o| o.is_array()) else {
                return Err(JsNativeError::typ()
                    .with_message("write takes a string or an ArrayBuffer")
                    .into());
            };
            let a = JsArray::from_object(o)?;
            let n = a.length(ctx)?;
            let mut out = Vec::with_capacity(n as usize);
            for i in 0..n {
                out.push(a.get(i, ctx)?.to_number(ctx)? as u8);
            }
            out
        }
    };
    let written = bytes.len();
    if args.get_or_undefined(2).to_boolean() {
        if let Ok(mut old) = with_host(ctx, |h| h.fs().read(&path)) {
            old.append(&mut bytes);
            bytes = old;
        }
    }
    with_host(ctx, |h| h.fs().write(&path, &bytes))
        .map_err(|e| io_error(ctx, path.as_str(), &e))?;
    Ok(JsValue::from(written as f64))
}

/// `list(path)`: `[name, "file" | "folder"]` per entry.
fn list(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    let entries =
        with_host(ctx, |h| h.fs().list(&path)).map_err(|e| io_error(ctx, path.as_str(), &e))?;
    let mut out = Vec::with_capacity(entries.len());
    for e in entries {
        let kind = match e.kind {
            EntryKind::Dir => js_string!("folder"),
            EntryKind::File => js_string!("file"),
        };
        let pair = [JsValue::from(JsString::from(e.name)), kind.into()];
        out.push(JsArray::from_iter(pair, ctx).into());
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// `stat(path)`: `[kind, size, modified ms or null]`, or `null` when
/// nothing is there.
fn stat(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    let Ok(s) = with_host(ctx, |h| h.fs().stat(&path)) else {
        return Ok(JsValue::null());
    };
    let kind = match s.kind {
        EntryKind::Dir => js_string!("folder"),
        EntryKind::File => js_string!("file"),
    };
    let modified = s
        .modified_ms
        .map_or(JsValue::null(), |ms| JsValue::from(ms as f64));
    let parts = [kind.into(), JsValue::from(s.size as f64), modified];
    Ok(JsArray::from_iter(parts, ctx).into())
}

fn mkdir(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    with_host(ctx, |h| h.fs().mkdir(&path)).map_err(|e| io_error(ctx, path.as_str(), &e))?;
    Ok(JsValue::undefined())
}

fn remove(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(ctx, args, 0)?;
    with_host(ctx, |h| h.fs().remove(&path)).map_err(|e| io_error(ctx, path.as_str(), &e))?;
    Ok(JsValue::undefined())
}

fn rename(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let from = path_arg(ctx, args, 0)?;
    let to = path_arg(ctx, args, 1)?;
    with_host(ctx, |h| h.fs().rename(&from, &to)).map_err(|e| io_error(ctx, from.as_str(), &e))?;
    Ok(JsValue::undefined())
}

/// `folder("temp" | "data")`: the sandbox's temporary folder, or the data
/// folder UXP gives a script (the sandbox's user data folder).
fn folder(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let which = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let path = with_state(ctx, |s| match which.as_str() {
        "temp" => s.es.folders.temp.clone(),
        _ => s.es.folders.user_data.clone(),
    });
    Ok(JsString::from(path.as_str()).into())
}

/// `refuse(name)`: the error a picker rejects with, counted. A picker asks
/// a user to choose; a server has no dialogs.
fn refuse(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let e = crate::dom::unsupported(
        ctx,
        "localFileSystem",
        &name,
        "uxp-picker",
        "a picker asks a user, and a server has none",
    );
    e.into_opaque(ctx)
}

/// A function of the door.
type DoorFn = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// The `storage` module.
pub(super) fn module(ctx: &mut Context) -> JsResult<JsObject> {
    let functions: [(&str, DoorFn); 9] = [
        ("read", read),
        ("write", write),
        ("list", list),
        ("stat", stat),
        ("mkdir", mkdir),
        ("remove", remove),
        ("rename", rename),
        ("folder", folder),
        ("refuse", refuse),
    ];
    let mut door = ObjectInitializer::new(ctx);
    for (name, f) in functions {
        door.function(NativeFunction::from_fn_ptr(f), JsString::from(name), 0);
    }
    let door = door.build();
    let factory = ctx.eval(Source::from_bytes(include_str!("storage.js").as_bytes()))?;
    let f = factory
        .as_callable()
        .ok_or_else(|| JsNativeError::typ().with_message("storage.js answers a function"))?;
    let module = f.call(&JsValue::undefined(), &[door.into()], ctx)?;
    module.as_object().ok_or_else(|| {
        JsNativeError::typ()
            .with_message("storage.js answers an object")
            .into()
    })
}

/// The operating system's name as Node and UXP spell it.
fn platform_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        "linux" => "linux",
        _ => "linux",
    }
}

/// The processor's architecture as Node and UXP spell it.
fn arch_name() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        "wasm32" => "wasm32",
        other => other,
    }
}

/// The `os` module: the platform and the architecture paged runs on, the
/// sandbox's home and temporary folders (never a path of the host), and
/// the line end.
pub(super) fn os(ctx: &mut Context) -> JsResult<JsObject> {
    let (home, temp) = with_state(ctx, |s| {
        (
            s.es.folders.home.as_str().to_string(),
            s.es.folders.temp.as_str().to_string(),
        )
    });
    let constant = |text: String| {
        NativeFunction::from_copy_closure_with_captures(
            |_, _, text: &JsString, _| Ok(text.clone().into()),
            JsString::from(text),
        )
    };
    Ok(ObjectInitializer::new(ctx)
        .function(constant(platform_name().into()), js_string!("platform"), 0)
        .function(constant(arch_name().into()), js_string!("arch"), 0)
        .function(constant(home), js_string!("homedir"), 0)
        .function(constant(temp), js_string!("tmpdir"), 0)
        .property(js_string!("EOL"), js_string!("\n"), Attribute::ENUMERABLE)
        .build())
}
