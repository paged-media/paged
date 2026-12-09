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

//! # paged-compat-ids-dom — the InDesign Server scripting adapter (PM-0022)
//!
//! A compatibility adapter: it runs ExtendScript (`.jsx`) and UXP (`.idjs`)
//! scripts written for InDesign Server against paged, mapping InDesign's
//! class, member and enumeration names, its enumeration and error numbers
//! and its specifiers onto paged's own surfaces. It reaches documents only
//! through generic paged surfaces: the document host
//! ([`paged_host_api::DocumentHost`], engine ADR 1319), paged's object model
//! and catalog, the wire's mutations and the set planner
//! ([`paged_script::plan`]). Nothing outside the `paged-compat-*` layer
//! depends on it.
//!
//! - [`run`] runs one script in the engine's one sandbox
//!   ([`paged_action::js`]) with Annex B, a whole-run work budget and a
//!   preemptive wall-clock budget, and answers its completion value, its
//!   console lines, the script arguments it leaves and the error it ended
//!   in, shaped as InDesign shapes errors (a number, a message, a line) with
//!   paged's code beside them.
//! - The object model is described in `dom/` (classes, enumerations,
//!   errors; engine ADR 1320); `dom-gen` writes the runtime's tables
//!   (`src/generated/`) and `docs/reference/ids-dom.json`, with the coverage
//!   computed from the bindings.
//! - ExtendScript ([`es`], engine ADR 1326): `#include` through the host's
//!   sandbox with a line map back to the files, ExtendScript's own syntax,
//!   `$`, `File` and `Folder` over the sandbox, and the engine's errors with
//!   ExtendScript's numbers, names and messages. The conformance cases
//!   (`corpus/ids-scripts`, `tests/conformance`) measure it against
//!   InDesign.
//! - The mapping ([`dom`], engine ADR 1327): every document member reaches
//!   paged's own object model (engine ADR 1322), which the run embeds
//!   ([`paged_script::embed_on_host`]) without a global and reaches through
//!   [`model`]: rows read and written by their paths in the script's unit,
//!   the model's collections, selectors, the document's open, save, export
//!   and close. The adapter keeps only what is InDesign's: names, ids and
//!   specifiers, units, text spelling, the collection protocol, presets.
//!   A use paged cannot serve throws `unsupported` (InDesign's 55, counted),
//!   an unknown member `unknownMember` — never a silent no-op.

pub mod converter;
pub mod description;
mod dom;
pub mod engine;
pub mod error;
pub mod es;
#[cfg(feature = "gen")]
pub mod gen;
pub mod generated;
mod host;
mod model;
pub mod server;
mod uxp;
mod value;

use std::cell::RefCell;

use boa_engine::Context;
use paged_action::js::{run_sliced, sandbox_context, Deadline, JsBudget, Sandbox, Stopped};
use paged_host_api::{ConsoleChannel, DocumentHost, VPath};
use serde::{Deserialize, Serialize};

pub use description::Bind;
pub use dom::COLLECTION_MEMBERS;
pub use error::IdsError;
pub use uxp::{UXP_LISTING, UXP_MEMBERS};
pub use value::IdsValue;

/// The host operations a `session:` binding may name, and whether this
/// runtime already executes it.
pub const SESSION_OPS: &[(&str, bool)] = &[
    ("documents", true),
    ("active-document", true),
    ("open", true),
    ("host-name", true),
    ("document-name", true),
    ("document-path", true),
    ("document-saved", true),
    ("document-modified", true),
    ("save", true),
    ("close", true),
    ("export", true),
    // Engine ADR 1349.
    ("document-folder", true),
];

/// The adapter's own resolvers a `native:` binding may name, and whether
/// this runtime already executes it.
pub const NATIVE_RESOLVERS: &[(&str, bool)] = &[
    ("script-args", true),
    ("script-args.get-value", true),
    ("script-args.set-value", true),
    ("script-args.is-defined", true),
    ("script-args.clear", true),
    ("compat-version", true),
    ("script-preferences", true),
    ("measurement-unit", true),
    ("console-out", true),
    ("pdf-export-presets", true),
    ("pdf-export-preferences", true),
    ("pdf-page-range", true),
    ("preset-name", true),
    ("selection", true),
    ("to-specifier", true),
    ("object-id", true),
    ("object-index", true),
    ("is-valid", true),
    ("parent", true),
    ("document-offset", true),
    ("server-settings", true),
    ("server-setting", true),
    ("error-list", true),
    ("error-list-entry", true),
    ("document-links", true),
    ("document-fonts", true),
    ("link-member", true),
    ("link-relink", true),
    ("link-update", true),
    ("link-unlink", true),
    ("font-member", true),
    // Engine ADR 1341 — page items, layers, masters, swatches, styles.
    ("insert-label", true),
    ("extract-label", true),
    ("apply-object-style", true),
    ("rotation-angle", true),
    ("item-scale", true),
    ("graphic-scale", true),
    ("move", true),
    ("resize", true),
    ("duplicate", true),
    ("remove", true),
    ("fit", true),
    ("place", true),
    ("arrange", true),
    ("ungroup", true),
    ("get-elements", true),
    ("properties", true),
    ("margin-preferences", true),
    ("view-preferences", true),
    ("document-preferences", true),
    ("page-side", true),
    ("do-script", true),
    // Engine ADR 1359 — PDF presets, the export preferences, `.joboptions`.
    ("export-preference", true),
    ("preset-value", true),
    ("import-file", true),
    ("preset-remove", true),
    // Engine ADR 1359 — image export preferences, document presets, a
    // document's setup.
    ("own-object", true),
    ("image-export-preference", true),
    ("pages-per-document", true),
    ("bleed-offset", true),
    ("document-presets", true),
    ("document-preset", true),
    ("document-preset-remove", true),
    ("page-size", true),
    ("page-orientation", true),
    ("start-page-number", true),
    ("document-intent", true),
    ("uniform-size", true),
    // Engine ADR 1358 — the XML structure.
    ("xml-member", true),
    ("xml-place", true),
    ("xml-markup", true),
    ("xml-xpath", true),
    ("xml-import", true),
    ("xml-untag", true),
    ("xml-remove", true),
    // Engine ADR 1349 — text, find and change.
    ("text-units", true),
    ("text-contents", true),
    ("text-index", true),
    ("text-length", true),
    ("parent-story", true),
    ("parent-text-frames", true),
    ("applied-font", true),
    ("select", true),
    ("text-remove", true),
    ("apply-paragraph-style", true),
    ("apply-character-style", true),
    ("find-grep", true),
    ("change-grep", true),
    ("find-text", true),
    ("change-text", true),
    ("find-change-preferences", true),
    ("find-change-preference", true),
    ("text-frame-preferences", true),
    ("inset-spacing", true),
    ("style-groups", true),
    ("table-counts", true),
    ("cell-name", true),
    ("cell-merge", true),
    ("table-lines", true),
    ("line-index", true),
    ("line-cells", true),
    ("line-size", true),
    ("line-parent", true),
    ("line-remove", true),
    ("text-wrap-preferences", true),
    ("content-type", true),
    ("footnote-contents", true),
    ("footnote-story-offset", true),
    ("anchored-object-settings", true),
    // Engine ADR 1354 — data merge, snippets, preflight, package.
    ("data-merge", true),
    ("data-merge-options", true),
    ("dm-preferences", true),
    ("dm-select-source", true),
    ("dm-merge-records", true),
    ("dm-export-file", true),
    ("dm-remove-source", true),
    ("dm-update-source", true),
    ("package-for-print", true),
    ("export-snippet", true),
    ("preflight-profiles", true),
    ("preflight-processes", true),
    ("preflight-profile-name", true),
    ("preflight-wait", true),
    ("preflight-results", true),
    ("preflight-aggregated", true),
    ("preflight-profile", true),
    ("preflight-target", true),
    ("preflight-remove", true),
    // Engine ADR 1370 — the census queue.
    ("active-script", true),
    ("package-ucf", true),
    ("unpackage-ucf", true),
    // Engine ADR 1372 — a page item's paths and their points.
    ("paths", true),
    ("path-member", true),
    ("path-remove", true),
    // Engine ADR 1373 — placed graphics, their links and a PDF's page.
    ("graphics", true),
    ("all-graphics", true),
    ("graphic-member", true),
    ("graphic-fit", true),
    ("pdf-attribute", true),
    ("pdf-place-preferences", true),
    // Engine ADR 1374 — transparency and the general preferences.
    ("transparency-settings", true),
    ("blending-settings", true),
    ("blending-setting", true),
    ("general-preferences", true),
];

/// The version of the scripting object model the adapter answers as
/// `app.version` (engine ADR 1320; the desktop probe confirms the members
/// it describes against this version).
pub const COMPAT_VERSION: &str = "20.0";

/// paged's PDF export options for the PDF preset InDesign names `name`
/// (`High Quality Print`, with or without its brackets, in any recorded
/// spelling), from the one table `exportFile` through a preset reads
/// (engine ADR 1359): every setting explicit over the profile of the
/// preset's PDF/X level, so a field set afterwards wins. For the cloud
/// adapter's `pdfPreset` (engine ADR 1363). An error names a preset there
/// is not, or the setting paged cannot honour.
pub fn pdf_preset_options(
    name: &str,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    let bracketed = if name.starts_with('[') {
        name.to_string()
    } else {
        format!("[{name}]")
    };
    match dom::presets::builtin_options(&bracketed) {
        Some(Ok(options)) => Ok(options),
        Some(Err(r)) => Err(format!("{}: {}", r.member, r.reason)),
        None => Err(format!("no PDF preset is named {bracketed}")),
    }
}

/// Whether this runtime executes a binding (the rest throws `notYetBound`).
/// Members of paged's object model, catalog paths and selectors run through
/// paged's own object model (engine ADR 1327).
pub fn runnable(bind: &Bind) -> bool {
    match bind {
        Bind::Const { .. }
        | Bind::Noop { .. }
        | Bind::Object { .. }
        | Bind::Path { .. }
        | Bind::PathOnDoc { .. }
        | Bind::Collection { .. } => true,
        Bind::Native { resolver } => NATIVE_RESOLVERS
            .iter()
            .any(|(r, done)| r == resolver && *done),
        Bind::Session { op } => SESSION_OPS.iter().any(|(o, done)| o == op && *done),
        Bind::Unsupported { .. } => false,
    }
}

/// The language of a script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Language {
    /// `.jsx`: ExtendScript, with `$`, the preprocessor directives and the
    /// object model as globals.
    ExtendScript,
    /// `.idjs`: UXP, with `require("indesign")` and `require("uxp")`.
    Uxp,
}

/// Where a script comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    /// A file of the host's sandbox: errors name it, and when the request's
    /// `source` is empty the runtime reads the script from it.
    File(VPath),
    /// Text the client sent.
    Text,
}

/// The budget of one run. `wall_clock_ms` of `None` runs without a
/// deadline (the work budget still applies).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunBudget {
    pub loop_iterations: u64,
    pub recursion_depth: usize,
    pub wall_clock_ms: Option<u64>,
}

impl Default for RunBudget {
    /// A server job's budget: a hundred million loop iterations' work, the
    /// sandbox's recursion depth, a minute.
    fn default() -> Self {
        RunBudget {
            loop_iterations: 100_000_000,
            recursion_depth: 512,
            wall_clock_ms: Some(60_000),
        }
    }
}

/// One script run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub language: Language,
    pub source: String,
    pub origin: Origin,
    /// `app.scriptArgs` when the run starts, in order.
    pub args: Vec<(String, String)>,
    pub budget: RunBudget,
}

/// A line a script printed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleLine {
    pub channel: ConsoleChannel,
    pub text: String,
}

/// A described member the run reached that paged does not run (yet).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsupportedUse {
    /// `Class.member`.
    pub member: String,
    /// The binding's `unsupported:` code, or `notYetBound`.
    pub code: String,
    pub count: u32,
}

/// What a run answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunOutcome {
    /// The completion value (ExtendScript) or the value handed to
    /// `require("uxp").script.setResult` (UXP); `Undefined` after an error.
    pub result: IdsValue,
    pub error: Option<IdsError>,
    pub console: Vec<ConsoleLine>,
    /// `app.scriptArgs` when the run ended, in order.
    pub script_args_out: Vec<(String, String)>,
    pub unsupported: Vec<UnsupportedUse>,
}

/// What the adapter keeps on the host for the session: the application
/// preferences scripts set and the environment `$.setenv` writes (they
/// last from one run to the next, as an application's do).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DomSessionState {
    pub(crate) prefs: std::collections::BTreeMap<String, dom::Stored>,
    pub(crate) env: std::collections::BTreeMap<String, String>,
    /// The document InDesign calls active: the last opened with a window.
    pub(crate) active: Option<u32>,
    /// `app.documents`' order as the last document opened with a window
    /// left it (newest first); those opened since without one follow.
    pub(crate) order: Vec<u32>,
    /// The ids given to objects whose `Self` is not InDesign's number, by
    /// document and `Self`.
    pub(crate) ids: std::collections::BTreeMap<(u32, String), i64>,
    /// The PDF presets `.joboptions` files added (engine ADR 1359).
    pub(crate) pdf_presets: Vec<dom::presets::SessionPreset>,
    /// The document presets, the built-in one first (engine ADR 1359).
    pub(crate) document_presets: Vec<dom::setup::DocPreset>,
    /// The data source a script selected for a document's Data Merge (engine
    /// ADR 1354), by document.
    pub(crate) data_sources: std::collections::BTreeMap<u32, String>,
    /// The file a document was opened from (a merge copies it).
    pub(crate) opened_from: std::collections::BTreeMap<u32, String>,
}

/// The state of one run, held in its context while it runs.
pub(crate) struct RunState {
    pub console: Vec<ConsoleLine>,
    /// A `$.write` not yet ended by a newline.
    pub pending: String,
    pub args: Vec<(String, String)>,
    pub session: DomSessionState,
    pub host_name: String,
    pub unsupported: Vec<UnsupportedUse>,
    pub dom: dom::Registry,
    /// `require("uxp").script.setResult`'s value.
    pub uxp_result: Option<boa_engine::JsValue>,
    /// The modules `require` made, each once a run (engine ADR 1359).
    pub uxp_modules: Vec<(&'static str, boa_engine::JsObject)>,
    /// ExtendScript's state: units, open files, `$`.
    pub es: es::EsState,
    /// The door to paged's object model (`model.js`), once installed.
    pub model: Option<boa_engine::JsObject>,
    /// The preflights the run started (`app.preflightProcesses.add`).
    pub preflights: Vec<dom::Preflight>,
}

impl RunState {
    pub fn line(&mut self, channel: ConsoleChannel, text: String) {
        self.console.push(ConsoleLine { channel, text });
    }

    pub fn count(&mut self, member: String, code: &str) {
        match self
            .unsupported
            .iter_mut()
            .find(|u| u.member == member && u.code == code)
        {
            Some(u) => u.count += 1,
            None => self.unsupported.push(UnsupportedUse {
                member,
                code: code.to_string(),
                count: 1,
            }),
        }
    }
}

/// The run's state, borrowed for `f`. `f` must not call into JavaScript.
pub(crate) fn with_state<R>(ctx: &Context, f: impl FnOnce(&mut RunState) -> R) -> R {
    let cell = ctx
        .get_data::<RefCell<RunState>>()
        .expect("a run's context holds its state");
    f(&mut cell.borrow_mut())
}

/// The outcome of a run that ended before the script started: the arguments
/// come back as they went in.
fn outcome_error(error: IdsError, args: &[(String, String)]) -> RunOutcome {
    RunOutcome {
        result: IdsValue::Undefined,
        error: Some(error),
        console: Vec::new(),
        script_args_out: args.to_vec(),
        unsupported: Vec::new(),
    }
}

/// The script's text: the request's, or its file's.
fn script_text(host: &mut dyn DocumentHost, req: &RunRequest) -> Result<String, IdsError> {
    if !req.source.is_empty() {
        return Ok(req.source.clone());
    }
    let Origin::File(p) = &req.origin else {
        return Ok(String::new());
    };
    match host.fs().read(p) {
        Ok(bytes) => Ok(es::pre::decode(&bytes)),
        Err(_) => Err(IdsError::of(
            "include",
            "",
            "",
            "File or folder does not exist",
            Some(p.to_string()),
        )),
    }
}

/// Run one script on `host` (see the crate documentation). The host's
/// documents and the adapter's session state outlive the run; the console
/// lines are also handed to [`DocumentHost::console`] when it ends.
pub fn run(host: &mut dyn DocumentHost, req: RunRequest) -> RunOutcome {
    let path = match &req.origin {
        Origin::File(p) => Some(p.clone()),
        Origin::Text => None,
    };
    let file = path.as_ref().map(ToString::to_string);
    let folders = es::path::Folders::default();
    let current = path
        .as_ref()
        .and_then(VPath::parent)
        .unwrap_or_else(VPath::root);
    let text = match script_text(host, &req) {
        Ok(t) => t,
        Err(e) => return outcome_error(e, &req.args),
    };
    let unit = match req.language {
        Language::ExtendScript => {
            match es::preprocess(&text, path.as_ref(), &*host.fs(), &folders, &current) {
                Ok(unit) => unit,
                Err(e) => return outcome_error(e, &req.args),
            }
        }
        Language::Uxp => es::Unit::plain(&text, path.clone()),
    };

    let session = std::mem::take(host.state().get_or_default::<DomSessionState>());
    let budget = JsBudget {
        loop_iterations: req.budget.loop_iterations,
        recursion_depth: req.budget.recursion_depth,
    };
    // `#targetengine "name"`: the host's persistent engine of that name
    // (engine ADR 1329), else a fresh context.
    let engine_name = match req.language {
        Language::ExtendScript => engine::named(&unit),
        Language::Uxp => None,
    };
    let kept = engine_name
        .as_deref()
        .and_then(|name| engine::take(host, name));
    let fresh = kept.is_none();
    let (mut ctx, kept) = match kept {
        Some((mut ctx, kept)) => {
            let limits = ctx.runtime_limits_mut();
            limits.set_loop_iteration_limit(budget.loop_iterations);
            limits.set_recursion_limit(budget.recursion_depth);
            (ctx, Some(kept))
        }
        None => match sandbox_context(Sandbox {
            budget,
            stack_size: None,
            // Boa's own clock panics on wasm32-unknown-unknown (engine ADR 1059).
            fixed_clock: cfg!(target_arch = "wasm32"),
        }) {
            Ok(ctx) => (ctx, None),
            Err(e) => {
                *host.state().get_or_default::<DomSessionState>() = session;
                return outcome_error(IdsError::of("internal", "", "", &e, file), &req.args);
            }
        },
    };
    let host_name = host.host_info().name;
    let started = host.now_ms();
    let (es, dom, model) = match kept {
        Some(engine::Kept { mut es, dom, model }) => {
            es.renew(current, started);
            (es, dom, model)
        }
        None => (
            es::EsState::new(folders, current, started),
            dom::Registry::default(),
            None,
        ),
    };
    ctx.insert_data(RefCell::new(RunState {
        console: Vec::new(),
        pending: String::new(),
        args: req.args.clone(),
        session,
        host_name,
        unsupported: Vec::new(),
        dom,
        uxp_result: None,
        uxp_modules: Vec::new(),
        es,
        model,
        preflights: Vec::new(),
    }));

    // From here until the link is dropped and paged's object model is
    // finished, the host is reached through those two only (host.rs): one
    // pointer, each use exclusive, never nested.
    let raw: *mut (dyn DocumentHost + '_) = host;
    // SAFETY: `raw` is `host`'s own borrow, which this function holds and
    // leaves alone until both users are gone.
    let link = host::HostLink::new(unsafe { &mut *raw });
    ctx.insert_data(host::HostData(link.clone()));
    let paged_clock_link = link.clone();
    let paged_clock = move || paged_clock_link.now_ms();
    let paged_budget = paged_script::ScriptBudget {
        loop_iterations: req.budget.loop_iterations,
        recursion_depth: req.budget.recursion_depth,
        wall_clock_ms: req.budget.wall_clock_ms,
        ..paged_script::ScriptBudget::default()
    };
    // SAFETY: as the link's; paged's calls and the adapter's natives take
    // the host one at a time.
    let embedded = paged_script::embed_on_host(unsafe { &mut *raw }, &paged_budget, &paged_clock);
    let main = es::add_unit(&ctx, unit);
    let source = with_state(&ctx, |s| {
        s.es.main = main;
        s.es.units[main].source.clone()
    });
    let unit_path = es::unit_path(main);

    // paged's object model first (a fresh engine): it leaves no global
    // behind, and the language's globals follow. A kept engine has both
    // from its first run, its door to the model kept beside it.
    let installed = match (req.language, fresh) {
        (_, false) => Ok(()),
        (language, true) => embedded
            .install(&mut ctx)
            .and_then(|paged| model::install(&mut ctx, paged))
            .and_then(|()| match language {
                Language::ExtendScript => {
                    dom::install_globals(&mut ctx).and_then(|()| es::install(&mut ctx))
                }
                Language::Uxp => uxp::install(&mut ctx),
            }),
    };
    let evaluated = match installed {
        Err(e) => Err(Stopped::Js(e)),
        Ok(()) => {
            let clock_link = link.clone();
            let clock = move || clock_link.now_ms();
            let deadline = req.budget.wall_clock_ms.map(|ms| Deadline {
                clock: &clock,
                at_ms: started + ms as f64,
            });
            // A UXP script's promises settle after its synchronous part
            // (engine ADR 1359).
            let source = match req.language {
                Language::Uxp => uxp::source_for(&mut ctx, &source),
                Language::ExtendScript => source.clone(),
            };
            run_sliced(
                &mut ctx,
                &source,
                Some(std::path::Path::new(&unit_path)),
                budget,
                deadline,
            )
            .and_then(|value| match req.language {
                Language::Uxp => uxp::settle(&mut ctx, value).map_err(Stopped::Js),
                Language::ExtendScript => Ok(value),
            })
        }
    };

    let (result, error) = match evaluated {
        Ok(value) => {
            let value = match req.language {
                Language::Uxp => with_state(&ctx, |s| s.uxp_result.take()).unwrap_or_default(),
                Language::ExtendScript => value,
            };
            (value::to_ids(&value, &mut ctx), None)
        }
        Err(Stopped::Js(e)) => (
            IdsValue::Undefined,
            Some(error::from_js(&e, &mut ctx, file)),
        ),
        Err(Stopped::OverBudget) => (
            IdsValue::Undefined,
            Some(IdsError::of("overBudget", "", "", "loop", file)),
        ),
        Err(Stopped::OverTime) => (
            IdsValue::Undefined,
            Some(IdsError::of(
                "overTime",
                "",
                "",
                &req.budget.wall_clock_ms.unwrap_or_default().to_string(),
                file,
            )),
        ),
    };
    // What a script wrote and did not close reaches the sandbox.
    es::file::flush_all(&ctx);
    // The run's writes to each document are one undo step.
    let _ = embedded.finish();
    drop(paged_clock);

    let state = ctx
        .remove_data::<RefCell<RunState>>()
        .expect("a run's context holds its state")
        .into_inner();
    ctx.remove_data::<host::HostData>();
    drop(link);
    let RunState {
        mut console,
        pending,
        args,
        session,
        unsupported,
        es,
        dom,
        model,
        ..
    } = state;
    // A context a budget stopped (the whole run's, or one of Boa's
    // per-frame limits) is mid-script: never kept.
    let stopped = error
        .as_ref()
        .is_some_and(|e| matches!(e.paged_code.as_str(), "overBudget" | "overTime"));
    match engine_name {
        Some(name) if !stopped => engine::keep(host, &name, ctx, engine::Kept { es, dom, model }),
        _ => drop(ctx),
    }
    if !pending.is_empty() {
        console.push(ConsoleLine {
            channel: ConsoleChannel::Log,
            text: pending,
        });
    }
    *host.state().get_or_default::<DomSessionState>() = session;
    for line in &console {
        host.console(line.channel, &line.text);
    }
    RunOutcome {
        result,
        error,
        console,
        script_args_out: args,
        unsupported,
    }
}
