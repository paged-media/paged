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
//! - `require("uxp").storage` ([`storage`], engine ADR 1359): UXP's file
//!   system over the host's sandbox; the pickers are refused (a server has
//!   no dialogs);
//! - `require("os")`: the platform, the architecture, the sandbox's home
//!   and temporary folders, the line end;
//! - `console`.
//!
//! A UXP script is chosen by `scriptLanguage` (`uxpscript`) or a script
//! file's `.idjs` extension (`paged-compat-ids-soap`'s `script::plan`).
//! After the script's synchronous part the run drives the promise jobs to
//! completion ([`settle`]), so `await` and `.then` work, and a script that
//! awaits at its top level runs as the body of an async function. Any
//! other module is refused with InDesign's "Module not found" error (counted).

mod script;
mod storage;

/// Engine ADR 1370 — the member names the UXP layer answers: `console`'s,
/// and those of the modules `require` gives (`uxp`, its `script` and
/// `storage` with `localFileSystem`, the entries and the constants, `os`).
/// The census counts a use of one as served (`es::runtime_member_names`);
/// a test holds the list to what [`UXP_LISTING`] lists in a UXP run.
pub const UXP_MEMBERS: &[&str] = &[
    "EOL",
    "Entry",
    "File",
    "Folder",
    "arch",
    "args",
    "binary",
    "copyTo",
    "createEntry",
    "createEntryWithUrl",
    "createFile",
    "createFolder",
    "delete",
    "error",
    "file",
    "folder",
    "formats",
    "getDataFolder",
    "getEntries",
    "getEntry",
    "getEntryWithUrl",
    "getFileForOpening",
    "getFileForSaving",
    "getFolder",
    "getFsUrl",
    "getMetadata",
    "getNativePath",
    "getTemporaryFolder",
    "homedir",
    "info",
    "isEntry",
    "isFile",
    "isFolder",
    "localFileSystem",
    "log",
    "mode",
    "modes",
    "moveTo",
    "name",
    "nativePath",
    "platform",
    "read",
    "readOnly",
    "readWrite",
    "renameEntry",
    "script",
    "setResult",
    "storage",
    "tmpdir",
    "toString",
    "types",
    "url",
    "utf8",
    "warn",
    "write",
];

/// The UXP source that lists the names [`UXP_MEMBERS`] holds, one per line:
/// every own name of `console`, the modules and their objects, and of the
/// entries' prototypes (not `Object.prototype`'s).
pub const UXP_LISTING: &str = r#"(function () {
    var seen = {};
    function add(o) {
        while (o && o !== Object.prototype && o !== Function.prototype) {
            Object.getOwnPropertyNames(o).forEach(function (n) { seen[n] = true; });
            o = Object.getPrototypeOf(o);
        }
    }
    var uxp = require("uxp");
    var s = uxp.storage;
    [console, uxp, uxp.script, s, s.localFileSystem, s.formats, s.types, s.modes,
        s.Entry.prototype, s.File.prototype, s.Folder.prototype, require("os")].forEach(add);
    delete seen.constructor;
    return Object.keys(seen).sort().join("\n");
})()"#;

use boa_engine::builtins::promise::PromiseState;
use boa_engine::object::builtins::JsPromise;
use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{
    js_string, Context, JsArgs, JsError, JsNativeError, JsResult, JsValue, NativeFunction, Script,
    Source,
};
use paged_host_api::ConsoleChannel;

use crate::generated::ENUMS;
use crate::with_state;

fn require(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    // One object per module and run: `storage.formats.binary` is the same
    // value however often the module is required.
    let known = ["indesign", "uxp", "os"].into_iter().find(|m| *m == name);
    if let Some(m) = known {
        let kept = with_state(ctx, |s| {
            s.uxp_modules
                .iter()
                .find(|(k, _)| *k == m)
                .map(|(_, o)| o.clone())
        });
        if let Some(o) = kept {
            return Ok(o.into());
        }
        let made = module(ctx, m)?;
        if let Some(o) = made.as_object() {
            with_state(ctx, |s| s.uxp_modules.push((m, o.clone())));
        }
        return Ok(made);
    }
    // InDesign's UXP raises a plain `Error` with this text for a module it
    // has not (observed, InDesign 20.0.1); paged counts the use.
    with_state(ctx, |s| s.count(format!("require.{name}"), "uxp-module"));
    Err(JsNativeError::error()
        .with_message(format!(
            "Module not found: \"{name}\" (Without a leading './' or '../' to indicate a \
             relative path, the module was not searched) ."
        ))
        .into())
}

/// The source a UXP script runs as: itself, or, when it parses only with
/// `await` at its top level, the body of an async function opened on its
/// first line (its lines keep their numbers).
pub(crate) fn source_for(ctx: &mut Context, source: &str) -> String {
    let parses = |ctx: &mut Context, text: &str| {
        Script::parse(Source::from_bytes(text.as_bytes()), None, ctx).is_ok()
    };
    if !source.contains("await") || parses(ctx, source) {
        return source.to_string();
    }
    let wrapped = format!("(async () => {{{source}\n}})()");
    if parses(ctx, &wrapped) {
        wrapped
    } else {
        source.to_string()
    }
}

/// Drive the promise jobs to completion after a script's synchronous
/// part (within the run's limits). A promise the script answers (the async
/// body of a top-level `await`) that was rejected is the run's error.
pub(crate) fn settle(ctx: &mut Context, value: JsValue) -> JsResult<JsValue> {
    ctx.run_jobs()?;
    let Some(promise) = value
        .as_object()
        .and_then(|o| JsPromise::from_object(o.clone()).ok())
    else {
        return Ok(value);
    };
    match promise.state() {
        PromiseState::Rejected(e) => Err(JsError::from_opaque(e)),
        PromiseState::Fulfilled(v) => Ok(v),
        PromiseState::Pending => Ok(JsValue::undefined()),
    }
}

/// A module `require` answers.
fn module(ctx: &mut Context, name: &str) -> JsResult<JsValue> {
    match name {
        "os" => Ok(storage::os(ctx)?.into()),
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
        _ => {
            let script = script::object(ctx)?;
            let storage = storage::module(ctx)?;
            let module = ObjectInitializer::new(ctx)
                .property(js_string!("script"), script, Attribute::ENUMERABLE)
                .property(js_string!("storage"), storage, Attribute::ENUMERABLE)
                .build();
            Ok(module.into())
        }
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
