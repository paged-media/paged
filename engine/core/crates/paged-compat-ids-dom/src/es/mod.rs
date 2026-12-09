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

//! ExtendScript: what a `.jsx` script has that JavaScript does not (engine
//! ADR 1326). The language itself is Boa's, with Annex B (engine ADR 001,
//! amendment of 2026-12-06); this layer adds:
//!
//! - the preprocessor ([`pre`]): directives, `#include` through the host's
//!   sandbox with a line map back to the files, and ExtendScript's syntax
//!   beyond ECMAScript rewritten line for line ([`dialect`]);
//! - `$` ([`dollar`]), member by member, nothing silent;
//! - `File` and `Folder` over the sandbox (`file.rs` and `prelude.js`),
//!   with ExtendScript's path spellings ([`path`]) and encodings;
//! - `XML` and `XMLList` ([`xml`], `xml.js`) over the engine's XML reader
//!   and XPath subset (engine ADR 1371);
//! - the engine's errors shaped as ExtendScript's ([`errors`]): its numbers,
//!   class names and messages, `line`, `fileName`, `source`, `start`.
//!
//! Every script the run evaluates (the script, each `$.evalFile`) is a
//! [`pre::Unit`] the engine knows by the path `es-unit-<n>`; positions in
//! it map back to the files the author wrote.

pub(crate) mod codec;
pub(crate) mod dialect;
pub(crate) mod dollar;
pub(crate) mod errors;
pub(crate) mod file;
pub(crate) mod lex;
pub mod path;
pub mod pre;
pub(crate) mod xml;

use std::collections::BTreeMap;
use std::rc::Rc;

use boa_engine::object::FunctionObjectBuilder;
use boa_engine::property::Attribute;
use boa_engine::{Context, JsError, JsResult, JsString, JsSymbol, JsValue, NativeFunction, Source};
use paged_host_api::VPath;

use crate::error::{throw, IdsError};
use crate::with_state;

pub use pre::{preprocess, SourceFile, Unit};

/// A preprocessor directive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Directive {
    /// `#target indesign` (the application a script is for; paged runs it).
    Target(String),
    /// `#targetengine session` (a persistent engine: [`crate::engine`]).
    TargetEngine(String),
    /// `#include "lib.jsxinc"`.
    Include(String),
    /// `#includepath "a;b"`.
    IncludePath(String),
    /// `#strict on`, `#script name` and any other directive.
    Other(String, String),
}

/// The ExtendScript state of a run.
pub(crate) struct EsState {
    /// The units evaluated, the script's first.
    pub units: Vec<Rc<Unit>>,
    /// The symbol that marks a shaped error.
    pub shaped: Option<JsSymbol>,
    /// `$.error`.
    pub last_error: Option<JsValue>,
    pub folders: path::Folders,
    /// `Folder.current`.
    pub current: VPath,
    pub open: file::OpenFiles,
    pub eval_depth: usize,
    /// When `$.hiresTimer` was last read.
    pub hires_last: Option<f64>,
    pub started_ms: f64,
    /// `$.engineName`.
    pub engine_name: String,
    /// The `$` members a script sets and reads back (`level`, `locale`).
    pub kept: BTreeMap<&'static str, JsValue>,
    /// The scripts `doScript` runs, innermost last: a file's path, or
    /// `None` for text (`app.activeScript`, engine ADR 1370).
    pub do_scripts: Vec<Option<VPath>>,
    /// The index in `units` of the run's own script (a kept engine's
    /// earlier runs come before it).
    pub main: usize,
}

impl EsState {
    /// A kept engine's state for its next run (engine ADR 1329): the
    /// script's folder and clock are the new run's, nothing is mid-way.
    pub fn renew(&mut self, current: VPath, started_ms: f64) {
        self.current = current;
        self.started_ms = started_ms;
        self.hires_last = None;
        self.eval_depth = 0;
        self.last_error = None;
        self.do_scripts.clear();
    }

    pub fn new(folders: path::Folders, current: VPath, started_ms: f64) -> EsState {
        EsState {
            units: Vec::new(),
            shaped: None,
            last_error: None,
            folders,
            current,
            open: file::OpenFiles::default(),
            eval_depth: 0,
            hires_last: None,
            started_ms,
            engine_name: "main".to_string(),
            kept: BTreeMap::new(),
            do_scripts: Vec::new(),
            main: 0,
        }
    }
}

const UNIT_PREFIX: &str = "es-unit-";

/// The path the engine knows the prelude by (`prelude.js`).
pub(crate) const PRELUDE_PATH: &str = "paged-es-prelude";

/// The path the engine knows unit `i` by.
pub(crate) fn unit_path(i: usize) -> String {
    format!("{UNIT_PREFIX}{i}")
}

/// The unit a path names.
pub(crate) fn unit_index(path: &str) -> Option<usize> {
    path.strip_prefix(UNIT_PREFIX)?.parse().ok()
}

/// Register a unit of the run; its index.
pub(crate) fn add_unit(ctx: &Context, unit: Unit) -> usize {
    with_state(ctx, |s| {
        if let Some(Directive::TargetEngine(name)) = unit
            .directives
            .iter()
            .find(|d| matches!(d, Directive::TargetEngine(_)))
        {
            if s.es.units.is_empty() && !name.is_empty() {
                s.es.engine_name = name.clone();
            }
        }
        s.es.units.push(Rc::new(unit));
        s.es.units.len() - 1
    })
}

/// The adapter's error for a member paged does not support, counted.
pub(crate) fn unsupported(ctx: &mut Context, member: &str, reason: &str) -> JsError {
    with_state(ctx, |s| s.count(member.to_string(), "unsupported"));
    let (class, name) = member.rsplit_once('.').unwrap_or(("", member));
    throw(ctx, "unsupported", class, name, reason)
}

/// ExtendScript's `IOError` 48 for a file that is not there, at the line
/// that asked.
pub(crate) fn io_error(ctx: &mut Context) -> JsError {
    errors::make(
        ctx,
        "io",
        "IOError",
        "File or folder does not exist".into(),
        None,
    )
}

/// A preprocessor error (an include) as the error object a script catches.
pub(crate) fn directive_error(ctx: &mut Context, e: &IdsError) -> JsError {
    let name = if e.paged_code == "stackOverrun" {
        "InternalError"
    } else {
        "IOError"
    };
    let at = e.line.map(|l| (e.file.clone().unwrap_or_default(), l));
    let code = crate::error::CODES
        .iter()
        .find(|c| **c == e.paged_code)
        .copied()
        .unwrap_or("include");
    errors::make(ctx, code, name, e.message.clone(), at)
}

/// The member names the scripting runtime answers itself (engine ADR
/// 1344): ECMAScript's built-ins (their constructors, prototypes and the
/// global object's) and ExtendScript's `$`, `File` and `Folder`, as a fresh
/// context of the run's kind lists them, and the UXP layer's (engine ADR
/// 1370: `console`, `require` and the members of the modules it answers,
/// [`crate::UXP_MEMBERS`], which a UXP run's own listing holds). The
/// census's coverage counts a script's use of one of these as served, and
/// so an error's own members as a script catches it ([`ERROR_MEMBERS`],
/// engine ADR 1371).
pub fn runtime_member_names() -> Vec<String> {
    let mut names = extendscript_member_names();
    names.extend(crate::UXP_MEMBERS.iter().map(|s| s.to_string()));
    names.extend(ERROR_MEMBERS.iter().map(|s| s.to_string()));
    names.sort();
    names.dedup();
    names
}

/// The members an error a script catches has of its own (`errors.rs` gives
/// every caught error them; a test holds the list to a caught error).
pub const ERROR_MEMBERS: &[&str] = &["number", "line", "fileName", "source"];

fn extendscript_member_names() -> Vec<String> {
    let sandbox = paged_action::js::Sandbox {
        budget: paged_action::js::JsBudget::default(),
        stack_size: None,
        fixed_clock: true,
    };
    let Ok(mut ctx) = paged_action::js::sandbox_context(sandbox) else {
        return Vec::new();
    };
    if install(&mut ctx).is_err() {
        return Vec::new();
    }
    // `seen` has no prototype: an inherited accessor (`reflect`) would
    // swallow the assignment of its name.
    let listing = r#"(function () {
        var seen = Object.create(null);
        function add(o) {
            while (o) {
                var names = Object.getOwnPropertyNames(o);
                for (var i = 0; i < names.length; i++) seen[names[i]] = true;
                o = Object.getPrototypeOf(o);
            }
        }
        var roots = [Object, Function, Array, String, Number, Boolean, Math, JSON, Date,
            RegExp, Error, globalThis, $, File, Folder, Object.prototype, Function.prototype,
            Array.prototype, String.prototype, Number.prototype, Boolean.prototype,
            Date.prototype, RegExp.prototype, Error.prototype, File.prototype,
            Folder.prototype, UnitValue, UnitValue.prototype, XML, XMLList,
            XMLList.prototype, QName, QName.prototype, ({}).reflect,
            ({}).reflect.properties[0]];
        for (var r = 0; r < roots.length; r++) add(roots[r]);
        return Object.keys(seen).join("\n");
    })()"#;
    match ctx.eval(Source::from_bytes(listing.as_bytes())) {
        Ok(v) => v
            .as_string()
            .map(|s| {
                s.to_std_string_escaped()
                    .lines()
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

/// The ExtendScript globals: `$`, `File`, `Folder`, the error quirks and
/// the function the `catch` rewrite calls.
pub(crate) fn install(ctx: &mut Context) -> JsResult<()> {
    dollar::install(ctx)?;
    let shape =
        FunctionObjectBuilder::new(ctx.realm(), NativeFunction::from_fn_ptr(errors::shape_fn))
            .name(JsString::from(dialect::SHAPE_FN))
            .length(1)
            .build();
    ctx.register_global_property(JsString::from(dialect::SHAPE_FN), shape, Attribute::empty())?;
    let prelude = boa_engine::Script::parse(
        Source::from_bytes(include_str!("prelude.js"))
            .with_path(std::path::Path::new(PRELUDE_PATH)),
        None,
        ctx,
    )?
    .evaluate(ctx)?;
    let natives = file::natives(ctx);
    let global = ctx.global_object();
    let f = prelude.as_callable().ok_or_else(|| {
        boa_engine::JsNativeError::typ().with_message("the prelude is a function")
    })?;
    f.call(&JsValue::undefined(), &[natives.into(), global.into()], ctx)?;
    xml::install(ctx)
}
