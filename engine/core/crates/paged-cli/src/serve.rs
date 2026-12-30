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

//! `paged serve` (also spelled `paged engine-serve`, its earlier name):
//! paged's own HTTP API, a service of the one server, `paged-serve` (engine
//! ADR 1324). paged.server's headless lane calls it (server ADR 953: a
//! Cloudflare Container runs this binary; local development runs it on a
//! port). Stateless: each call brings the working document and takes back
//! what the engine made of it, so any instance can answer any call.
//!
//! `POST /run` with JSON `{file, name?, template?, script?, render?: {page, dpi?},
//! export?, cmykProfile?, reports?}`: `file` is the document (any file
//! Paged opens) as base64 and `name` what it is called (`brochure.idml`; a
//! package's files are named by it, and a CSV file is known by it); the engine
//! loads it, fills the
//! template's fields, runs the script, renders a page (1-based) and/or
//! exports, and
//! answers `{output, error, png?, file?, format?, files?, links?, fonts?}` with bytes as
//! base64; `reports: true` adds the document's link and font reports (engine
//! ADRs 1330, 1331). `GET /healthz` answers `ok`. Nothing else is served, and nothing
//! is kept between calls. Every answer closes its connection, as the
//! service always did, so a caller that reads to the end of the stream
//! keeps working.
//!
//! `export` is `true` (the `.paged`, as before), a format (`"paged"`,
//! `"pdf"`, `"idml"`, `"pptx"`, `"docx"`, …), an object
//! `{format, pdf?}` whose `pdf` is the PDF options as the session protocol spells them (`standard: "pdfx4"`,
//! `pageFrom`, `outputIntentProfile`, …), or an array of those. One export
//! answers `file` + `format`; an array answers `files: [{format, file}]` in
//! order. A PDF/X export needs a CMYK output profile: the server's
//! `--cmyk-profile`, or the call's own `cmykProfile` (an ICC file as
//! base64), which wins for that call. Either must be an ICC profile whose
//! data colour space is CMYK: a call whose `cmykProfile` is not (empty,
//! not base64, an RGB profile) is answered 400 with a JSON error, and a
//! server whose `--cmyk-profile` is not refuses to start.
//!
//! Production jobs (engine ADRs 1350, 1352, 1353), each what the command
//! of its name does: `files` (`{path: base64}`) are written into the call's
//! sandbox first (a data source and its pictures, say); `dataMerge`
//! (`{source, options?}`) merges a data source from it into the document
//! after the template is filled and before the script runs, answered as
//! `dataMerge` (the report); after the script, `preflight` (`true` or the
//! options) answers `preflight` (the report) and `package` (`true` or the
//! options) answers `package`: every file of the package folder as `{path,
//! file}` in path order.
//!
//! `template` is `{values, role?}`: the session takes `role` (`filler` by
//! default) and sets the template's fields to `values` (`[{name, value}]`,
//! as `setTemplateFields` spells them) before the script runs, so the
//! engine checks them against the template's policy as the editor does. A
//! value that does not fit its field, or a refusal, answers 422 with the
//! problems; nothing is exported (editor plan F7).
//!
//! Each call's engine is opened with the server's font flags, as every
//! other command opens its documents: `--fonts` / `--font-family` register
//! faces, and the bundled fallback face (or `--font`; none with
//! `--no-default-font`) sets text no registered family answers for.
//!
//! A call runs on an application host of its own (`paged-host`'s `App`,
//! engine ADR 1323) whose sandbox is the call's scratch directory: it
//! opens, fills, runs, renders and exports through the functions
//! `paged template fill`, `paged script`, `paged render` and
//! `paged export` use (engine ADR 1324).
//!
//! Concurrency: `--instances` (earlier `--workers`) instances of the
//! server's pool (default: the machine's parallelism) each answer one call
//! at a time, and every call gets its own engine session and scratch
//! directory, so concurrent calls share nothing. Calls beyond the instances
//! wait in a queue of `--queue` (default 64) that holds at most
//! `--queue-bytes` (default 1 GiB); a call that finds the queue full is
//! answered 503 at once, so a caller can back off instead of
//! hanging.
//!
//! Isolation (engine ADR 1328): each instance is a child process of the
//! server (`--isolation process`, the default) that its supervisor starts
//! again when it ends, so a crash, a stack overflow or an out-of-memory
//! abort costs one call, answered 500, and the next call runs. A call that
//! panics is answered 500 too. `--script-timeout SECONDS` sets the script's
//! wall-clock budget, and an instance that has not answered a grace later
//! is killed and the call answered 504. `--isolation thread` runs the
//! instances as threads (development and tests: a crash ends the server).
//! `--admin-port` serves the admin endpoint, `--home` a configuration home
//! (`fonts/`, `profiles/`, `logs/`), `--port-per-instance` gives each
//! instance a port of its own.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Context as _, Result};
use base64::Engine as _;
use paged_serve::{
    Affinity, CallError, Config, ConnectionCtx, EventLog, Home, InstanceInfo, Isolation, Log, Pool,
    PoolConfig, Rejection, Request, RequestLog, Response, Routes, Server, Service, Worker,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use paged_canvas::template::TemplateFieldValue;
use paged_host::profiles::NamedProfile;
use paged_host::template::Filled;
use paged_host::{
    App, AppOptions, ConsoleSink, ExportFormat, Mount, NoticeSink, OpenOptions, OpenOptionsExt,
    RenderOptions,
};
use paged_host_api::VPath;
use paged_script::ScriptBudget;

use crate::cli::{IsolationArg, RuntimeArgs};
use crate::options::DocumentOptions;

/// Calls carry whole documents; anything larger is refused.
const BODY_MAX: usize = 256 * 1024 * 1024;

/// What a call that finds no instance and no room to wait is told.
const QUEUE_FULL: &str = "every engine worker is busy and the queue is full; retry later";

/// How long the server waits on a silent caller before dropping it.
const READ_TIMEOUT: Duration = Duration::from_secs(60);

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// A JSON answer that closes its connection.
fn json_response(status: u16, body: &Value) -> Response {
    Response::with_body(status, "application/json", body.to_string()).closing()
}

/// One export a call asks for: the format and, for PDF, its options (the
/// host's: what `paged export`, a script and a job take).
struct ExportAsk {
    format: String,
    pdf: paged_host::PdfExportOptions,
}

fn export_ask(v: &Value) -> Result<ExportAsk> {
    let (format, pdf) = match v {
        Value::Bool(true) => ("paged", None),
        Value::String(f) => (f.as_str(), None),
        Value::Object(o) => (
            o.get("format").and_then(Value::as_str).unwrap_or("paged"),
            o.get("pdf").filter(|p| !p.is_null()),
        ),
        other => {
            return Err(anyhow!(
                "`export` is true, a format, {{format, pdf?}} or an array of those — not {other}"
            ))
        }
    };
    if ExportFormat::parse(format).is_none() {
        return Err(anyhow!(
            "`export` format \"{format}\" is not {}",
            ExportFormat::names()
        ));
    }
    if pdf.is_some() && format != "pdf" {
        return Err(anyhow!("`export.pdf` options need format \"pdf\""));
    }
    Ok(ExportAsk {
        format: format.to_string(),
        pdf: match pdf {
            Some(pdf) => serde_json::from_value(pdf.clone())
                .map_err(|e| BadCall(format!("`export.pdf`: {e}")))?,
            None => Default::default(),
        },
    })
}

/// A call the caller got wrong in a way no engine run can fix: answered
/// 400, where a call the engine could not carry out is 422.
#[derive(Debug)]
struct BadCall(String);

impl std::fmt::Display for BadCall {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for BadCall {}

/// Field values the template refused: answered 422 with the engine's
/// problems or refusal.
#[derive(Debug)]
struct TemplateRefused(Value);

impl std::fmt::Display for TemplateRefused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "the template refused the values: {}", self.0)
    }
}

impl std::error::Error for TemplateRefused {}

/// The call's own CMYK profile, held to the check the server's flag is.
fn call_cmyk_profile(icc: &str) -> Result<Vec<u8>> {
    let bytes = b64()
        .decode(icc)
        .map_err(|e| BadCall(format!("`cmykProfile` is not base64: {e}")))?;
    paged_host::check_cmyk_icc(&bytes).map_err(|e| BadCall(format!("`cmykProfile` {e}")))?;
    Ok(bytes)
}

/// One call on an application host of its own (engine ADR 1323), its
/// sandbox the call's scratch directory: open, fill the template, run the
/// script, render and export through the functions `paged export`,
/// `paged render`, `paged template fill` and `paged script` reach — one
/// path, the command line's.
pub fn run_call(ctx: &CallContext, call: &Value) -> Result<Value> {
    let assets = &ctx.assets;
    let scratch = std::env::temp_dir().join(format!(
        "{}{}-{}",
        ctx.scratch,
        call_suffix(),
        paged_serve::random_hex(8)
    ));
    // A new folder only the server's user enters, never one that was there
    // (another user's, or a link to elsewhere; engine ADR 1366).
    let mut folder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut folder, 0o700);
    folder
        .create(&scratch)
        .with_context(|| format!("the call's scratch folder {}", scratch.display()))?;
    // Removed when the call ends, also when the engine panics in it.
    struct Scratch(std::path::PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Scratch(scratch.clone());
    let result = (|| -> Result<Value> {
        let bytes = b64().decode(
            call["file"]
                .as_str()
                .ok_or_else(|| anyhow!("`file` is required"))?,
        )?;
        // The exports are read before anything runs: a call that asks for
        // something the engine cannot make is refused before it costs a load.
        let (asks, many) = match call.get("export") {
            None | Some(Value::Null) | Some(Value::Bool(false)) => (Vec::new(), false),
            Some(Value::Array(list)) => (
                list.iter().map(export_ask).collect::<Result<Vec<_>>>()?,
                true,
            ),
            Some(one) => (vec![export_ask(one)?], false),
        };
        // What the call says the document is called: its title and the files
        // of a package are named by it.
        let name = match call.get("name").filter(|n| !n.is_null()) {
            None if bytes.starts_with(b"PK") => "in.paged",
            None => "in.idml",
            Some(name) => name
                .as_str()
                .filter(|n| plain_path(n) && !n.contains('/') && *n != OWN)
                .ok_or_else(|| BadCall(format!("`name`: {name} is not a plain file name")))?,
        };
        if call["files"].get(name).is_some() {
            return Err(BadCall(format!("`files`: {name:?} is the document's name")).into());
        }
        let input = scratch.join(name);
        std::fs::write(&input, bytes)?;
        // What the call itself writes, apart from the document's files.
        let own = scratch.join(OWN);
        std::fs::create_dir(&own)?;
        // The call's own CMYK profile wins over the server's for this call.
        let mut call_assets = assets.clone();
        if let Some(icc) = call.get("cmykProfile").filter(|v| !v.is_null()) {
            let icc = icc
                .as_str()
                .ok_or_else(|| BadCall("`cmykProfile` is an ICC profile as base64".into()))?;
            let path = own.join("output.icc");
            std::fs::write(&path, call_cmyk_profile(icc)?)?;
            call_assets.cmyk_profile = Some(path.to_string_lossy().into_owned());
        }
        let mut app = App::new(AppOptions {
            mounts: vec![Mount {
                at: VPath::root(),
                dir: scratch.clone(),
                writable: true,
            }],
            // The call's documents read links in its folder only (engine
            // ADR 1366).
            assets: OpenOptions {
                link_roots: Some(Vec::new()),
                ..call_assets
            },
            notices: NoticeSink::Stderr,
            console: ConsoleSink::Discard,
            profiles: ctx.profiles.clone(),
        });
        write_files(&scratch, call.get("files"))?;
        let doc = app.open_file(&input, &OpenOptions::default())?;
        app.activate(Some(doc));
        if let Some(template) = call.get("template").filter(|t| !t.is_null()) {
            let bad = |e: serde_json::Error| BadCall(format!("`template`: {e}"));
            let values = template
                .get("values")
                .cloned()
                .ok_or_else(|| BadCall("`template` needs `values`".into()))?;
            let values: Vec<TemplateFieldValue> = serde_json::from_value(values).map_err(bad)?;
            let role = match template.get("role").filter(|r| !r.is_null()) {
                Some(role) => serde_json::from_value(role.clone()).map_err(bad)?,
                None => paged_template::Role::Filler,
            };
            match paged_host::template::fill_as(app.session(doc)?, values, role)? {
                Filled::Applied => {}
                Filled::Refused(problems) => {
                    return Err(
                        TemplateRefused(json!({ "ok": false, "problems": problems })).into(),
                    )
                }
                Filled::Failed(error) => {
                    return Err(TemplateRefused(json!({ "ok": false, "error": error })).into())
                }
            }
        }
        let mut out = json!({ "output": [], "error": null });
        if let Some(merge) = call.get("dataMerge").filter(|m| !m.is_null()) {
            let bad = |e: String| BadCall(format!("`dataMerge`: {e}"));
            let source = merge["source"]
                .as_str()
                .ok_or_else(|| bad("needs `source`, a data source among `files`".into()))?;
            let source = VPath::root().join(source).map_err(|e| bad(e.message))?;
            let options: paged_host_api::DataMergeOptions =
                serde_json::from_value(merge.get("options").cloned().unwrap_or(json!({})))
                    .map_err(|e| bad(e.to_string()))?;
            use paged_host_api::DocumentHost as _;
            out["dataMerge"] = app
                .data_merge(doc, &source, &options)
                .map_err(paged_host::app::host_error)?;
        }
        if let Some(source) = call["script"].as_str() {
            // The editor's budgets, as the session's scripts always ran, the
            // wall clock `--script-timeout`'s when it is given.
            let result = app.run_script(source, ctx.budget);
            out["output"] = json!(result.output);
            out["error"] = json!(result.error);
        }
        if let Some(ask) = call
            .get("preflight")
            .filter(|p| !p.is_null() && **p != json!(false))
        {
            let options: paged_host_api::PreflightOptions = match ask {
                Value::Bool(true) => Default::default(),
                other => serde_json::from_value(other.clone())
                    .map_err(|e| BadCall(format!("`preflight`: {e}")))?,
            };
            // On the host's link and font reports (engine ADRs 1330, 1331).
            let report =
                paged_preflight::on_host(&mut app, doc, &options).map_err(|e| match e.kind {
                    paged_host_api::HostErrorKind::Invalid => {
                        anyhow::Error::from(BadCall(format!("`preflight`: {e}")))
                    }
                    _ => anyhow::Error::from(paged_host::app::host_error(e)),
                })?;
            out["preflight"] = serde_json::to_value(report)?;
        }
        if let Some(ask) = call
            .get("package")
            .filter(|p| !p.is_null() && **p != json!(false))
        {
            let options: paged_host::PackageOptions = match ask {
                Value::Bool(true) => Default::default(),
                other => serde_json::from_value(other.clone())
                    .map_err(|e| BadCall(format!("`package`: {e}")))?,
            };
            let folder = own.join("package");
            app.package_folder(doc, &folder, &options)?;
            out["package"] = Value::Array(
                folder_files(&folder)?
                    .into_iter()
                    .map(|(path, bytes)| json!({ "path": path, "file": b64().encode(bytes) }))
                    .collect(),
            );
        }
        if let Some(render) = call.get("render").filter(|r| r.is_object()) {
            // Engine ADR 1356 — the render options a script names (page,
            // dpi, format, quality, colorSpace, bleed, spreads, item,
            // transparent, svgText); the image comes back under its
            // format's name (`png`, `svg`).
            let mut given = render.clone();
            if given.get("page").is_none() && given.get("item").is_none() {
                given["page"] = json!(1);
            }
            if given.get("dpi").is_none() {
                given["dpi"] = json!(96.0);
            }
            let options: RenderOptions =
                serde_json::from_value(given).map_err(|e| BadCall(format!("`render`: {e}")))?;
            let format = paged_host::render::image_format(&options, std::path::Path::new("page"))?;
            let file = own.join(format!("page.{}", format.extension()));
            app.render_file(doc, &file, &options, |_| {})?;
            out[format.name()] = json!(b64().encode(std::fs::read(&file)?));
        }
        let mut files = Vec::new();
        for ask in &asks {
            let format = ExportFormat::parse(&ask.format)
                .ok_or_else(|| anyhow!("`export` format \"{}\"", ask.format))?;
            let bytes = app
                .export_bytes(doc, format, &ask.pdf)
                .with_context(|| format!("export {}", ask.format))?;
            files.push(json!({
                "format": ask.format,
                "file": b64().encode(bytes),
            }));
        }
        if many {
            out["files"] = Value::Array(files);
        } else if let Some(one) = files.pop() {
            out["file"] = one["file"].clone();
            out["format"] = one["format"].clone();
        }
        // Engine ADRs 1330, 1331: what the document's links and fonts are,
        // as `paged links list` and `paged fonts` report them.
        if call["reports"].as_bool() == Some(true) {
            let session = app.session(doc)?;
            out["links"] = serde_json::to_value(paged_host::links::list(session)?)?;
            out["fonts"] = serde_json::to_value(paged_host::links::fonts(session)?)?;
        }
        Ok(out)
    })();
    result
}

/// The folder of a call's scratch directory the call itself writes into.
const OWN: &str = ".run";

/// A relative path of plain names: no `..`, nothing absolute.
fn plain_path(path: &str) -> bool {
    let plain = |s: &str| !s.is_empty() && s != "." && s != ".." && !s.contains('\\');
    path.split('/').all(plain)
}

/// Write a call's `files` (`{path: base64}`) into its scratch directory: a
/// path is relative, its segments plain names (no `..`, nothing absolute).
fn write_files(scratch: &std::path::Path, files: Option<&Value>) -> Result<()> {
    let Some(files) = files.filter(|f| !f.is_null()) else {
        return Ok(());
    };
    let files = files
        .as_object()
        .ok_or_else(|| BadCall("`files` is {path: base64}".into()))?;
    for (path, bytes) in files {
        if !plain_path(path) {
            return Err(BadCall(format!(
                "`files`: {path:?} is not a relative path of plain names"
            ))
            .into());
        }
        let bytes = b64()
            .decode(bytes.as_str().unwrap_or_default())
            .map_err(|e| BadCall(format!("`files`: {path}: not base64: {e}")))?;
        let target = scratch.join(path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&target, bytes)?;
    }
    Ok(())
}

/// Every file below `root`, by its path relative to it (`/` separated),
/// in path order.
fn folder_files(root: &std::path::Path) -> Result<Vec<(String, Vec<u8>)>> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir)? {
            let path = entry?.path();
            if path.is_dir() {
                stack.push(path);
            } else {
                let rel = path
                    .strip_prefix(root)?
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push((rel, std::fs::read(&path)?));
            }
        }
    }
    out.sort();
    Ok(out)
}

/// A scratch name no other call in this process has: concurrent calls start
/// in the same nanosecond often enough to collide on a clock alone.
fn call_suffix() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos() as u64);
    format!("{nanos}-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

/// What every call of an instance runs with: the server's assets, the
/// operator's export profiles, the script's budget.
pub struct CallContext {
    pub assets: OpenOptions,
    pub profiles: Vec<NamedProfile>,
    pub budget: ScriptBudget,
    /// What the names of the calls' scratch folders start with.
    pub scratch: String,
}

/// What answers one call: [`run_call`], or a test's stand-in.
pub type Runner = fn(&CallContext, &Value) -> Result<Value>;

/// The settings an instance is built from; they cross into its child
/// process as JSON (`paged internal-instance serve <settings>`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallSettings {
    pub assets: OpenOptions,
    /// A configuration home's `profiles/`.
    pub profiles: Option<PathBuf>,
    /// `--script-timeout`, in milliseconds.
    pub script_timeout_ms: Option<u64>,
    /// The server's name in its calls' scratch folders ([`scratch_prefix`]):
    /// what a killed instance leaves is known by it, and removed by the
    /// instance's next call or the server's end.
    #[serde(default)]
    pub scratch: Option<String>,
}

/// What the scratch folders of a server's calls (or of one instance's)
/// start with. `tag` is the server's own random name, so nobody else's
/// folder has it.
fn scratch_prefix(tag: &str, instance: Option<usize>) -> String {
    match instance {
        Some(i) => format!("paged-engine-{tag}-{i}-"),
        None => format!("paged-engine-{tag}-"),
    }
}

/// Remove the scratch folders whose name starts with `prefix`.
fn remove_scratch(prefix: &str) {
    let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(prefix) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

impl CallSettings {
    /// The context every call of an instance runs with.
    fn context(&self, info: &InstanceInfo) -> Result<CallContext, String> {
        let profiles = match &self.profiles {
            Some(dir) => paged_host::profiles::load_profiles(dir).map_err(|e| format!("{e:#}"))?,
            None => Vec::new(),
        };
        let mut budget = ScriptBudget::default();
        if let Some(ms) = self.script_timeout_ms {
            budget.wall_clock_ms = Some(ms);
        }
        Ok(CallContext {
            assets: self.assets.clone(),
            profiles,
            budget,
            scratch: match &self.scratch {
                Some(tag) => scratch_prefix(tag, Some(info.index)),
                None => format!("paged-engine-{}-", std::process::id()),
            },
        })
    }
}

/// How the server spreads calls: `workers` instances, each answering one
/// call at a time with its own engine session, behind a queue of `queue`
/// calls.
#[derive(Debug, Clone, Copy)]
pub struct Concurrency {
    pub workers: usize,
    pub queue: usize,
    /// The bytes of the calls that wait, together.
    pub queue_bytes: usize,
    /// Warm spares per instance (engine ADR 1365).
    pub spares: usize,
}

impl Concurrency {
    /// `workers` absent: one per core the machine reports; no spares.
    pub fn new(workers: Option<usize>, queue: usize) -> Concurrency {
        let workers = workers
            .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get()))
            .max(1);
        Concurrency {
            workers,
            queue,
            queue_bytes: paged_serve::DEFAULT_QUEUE_BYTES,
            spares: 0,
        }
    }

    /// With at most `bytes` of calls waiting.
    pub fn with_queue_bytes(self, bytes: usize) -> Concurrency {
        Concurrency {
            queue_bytes: bytes,
            ..self
        }
    }

    /// With `spares` warm spares per instance.
    pub fn with_spares(self, spares: usize) -> Concurrency {
        Concurrency { spares, ..self }
    }
}

/// The status and JSON body a call's outcome is answered with.
fn answer_of(result: Result<Value>) -> (u16, Value) {
    match result {
        Ok(out) => (200, out),
        Err(e) => {
            if let Some(TemplateRefused(r)) = e.downcast_ref::<TemplateRefused>() {
                let mut body = json!({ "error": "the template refused the values" });
                if let Some(p) = r.get("problems") {
                    body["problems"] = p.clone();
                }
                if let Some(err) = r.get("error") {
                    body["refusal"] = err.clone();
                }
                return (422, body);
            }
            let status = if e.is::<BadCall>() { 400 } else { 422 };
            (status, json!({ "error": format!("{e:#}") }))
        }
    }
}

/// An instance: answers a call's JSON with `{status, body}`.
struct RunWorker {
    ctx: CallContext,
    run: Runner,
    /// The prefix of what an earlier process of this instance may have left;
    /// taken by the first call. Not before: a warm spare is built while the
    /// process it stands by for still runs its calls.
    leftovers: Option<String>,
}

impl Worker for RunWorker {
    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        if let Some(prefix) = self.leftovers.take() {
            remove_scratch(&prefix);
        }
        let (status, body) = match serde_json::from_slice::<Value>(request) {
            Ok(call) => answer_of((self.run)(&self.ctx, &call)),
            Err(e) => (
                400,
                json!({ "error": format!("the request body is not JSON: {e}") }),
            ),
        };
        json!({ "status": status, "body": body })
            .to_string()
            .into_bytes()
    }

    fn warm(&mut self) {
        if let Err(e) = paged_host::warm(&self.ctx.assets) {
            eprintln!("the instance's warm-up: {e}");
        }
    }
}

/// An instance's worker: what `paged internal-instance serve` runs in a
/// child, and a thread runs in the server.
pub fn instance_worker(
    settings: &CallSettings,
    info: &InstanceInfo,
    run: Runner,
) -> Result<Box<dyn Worker>, String> {
    let ctx = settings.context(info)?;
    let leftovers = settings.scratch.is_some().then(|| ctx.scratch.clone());
    Ok(Box::new(RunWorker {
        ctx,
        run,
        leftovers,
    }))
}

/// Instances as threads of the server, each call answered by `run`.
pub fn thread_isolation(settings: CallSettings, run: Runner) -> Isolation {
    Isolation::Thread(Arc::new(move |info: &InstanceInfo| {
        instance_worker(&settings, info, run)
    }))
}

/// paged's HTTP API as a service of the server: `POST /run` and
/// `GET /healthz`.
pub struct RunService {
    /// Stateless instances: every call opens its own engine session.
    pool: Pool,
    /// The one instance this service's port serves (`--port-per-instance`).
    instance: Option<usize>,
}

impl RunService {
    /// The service over `conc.workers` instances isolated as `isolation`
    /// says; a call that has not answered after `call_timeout` kills its
    /// instance.
    pub fn start(
        conc: Concurrency,
        isolation: Isolation,
        call_timeout: Option<Duration>,
        events: EventLog,
    ) -> Result<RunService> {
        let pool = Pool::start(
            PoolConfig {
                name: "paged-engine".into(),
                instances: conc.workers,
                queue: conc.queue,
                queue_bytes: conc.queue_bytes,
                call_timeout,
                spares: conc.spares,
                events,
                ..PoolConfig::default()
            },
            isolation,
        )
        .map_err(|e| anyhow!(e))?;
        Ok(RunService {
            pool,
            instance: None,
        })
    }

    /// The service of instance `i`'s own port.
    pub fn for_instance(&self, i: usize) -> RunService {
        RunService {
            pool: self.pool.clone(),
            instance: Some(i),
        }
    }

    /// The pool the service runs calls on.
    pub fn pool(&self) -> &Pool {
        &self.pool
    }

    fn run(&self, body: &[u8]) -> Response {
        // CLI-9: a body that is not JSON is the caller's error, said as one
        // (400 with a JSON error body), not a dropped connection.
        if let Err(e) = serde_json::from_slice::<serde::de::IgnoredAny>(body) {
            return json_response(
                400,
                &json!({ "error": format!("the request body is not JSON: {e}") }),
            );
        }
        let affinity = match self.instance {
            Some(i) => Affinity::Instance(i),
            None => Affinity::Any,
        };
        match self.pool.call_on(affinity, body.to_vec()) {
            Ok(answer) => match serde_json::from_slice::<Value>(&answer) {
                Ok(a) => json_response(
                    a["status"]
                        .as_u64()
                        .and_then(|s| u16::try_from(s).ok())
                        .unwrap_or(500),
                    &a["body"],
                ),
                Err(e) => json_response(
                    500,
                    &json!({ "error": format!("the engine's answer did not arrive whole: {e}") }),
                ),
            },
            // The server's log names it; the caller is told only that the
            // engine failed, not what its internals said. Every call has its
            // own engine session and scratch directory, and a crashed
            // instance is a new process, so nothing a failure left half-done
            // is seen by the next call.
            Err(CallError::Panicked(why)) => {
                eprintln!("engine call panicked: {why}");
                json_response(
                    500,
                    &json!({ "error": "the engine failed on this call (an internal error)" }),
                )
            }
            Err(CallError::Crashed(how)) => {
                eprintln!("engine instance crashed: {how}");
                json_response(
                    500,
                    &json!({ "error": "the engine failed on this call (its instance crashed and was restarted)" }),
                )
            }
            Err(CallError::TimedOut) => json_response(
                504,
                &json!({ "error": "the call ran past the server's time limit; its instance was restarted" }),
            ),
            Err(CallError::Busy) => json_response(503, &json!({ "error": QUEUE_FULL })),
            Err(CallError::Stopped | CallError::Restarted) => {
                json_response(503, &json!({ "error": "every engine worker has stopped" }))
            }
        }
    }
}

impl Service for RunService {
    fn name(&self) -> &str {
        "paged"
    }

    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/healthz") => json_response(200, &json!("ok")),
            ("POST", "/run") => self.run(&request.body),
            _ => json_response(404, &json!({ "error": "POST /run or GET /healthz" })),
        }
    }

    fn max_body(&self) -> usize {
        BODY_MAX
    }

    fn reject(&self, why: &Rejection) -> Response {
        let error = match why {
            Rejection::TooLarge { .. } => "the document is too large".to_string(),
            other => other.to_string(),
        };
        json_response(why.status(), &json!({ "error": error }))
    }

    fn overloaded(&self) -> Response {
        json_response(503, &json!({ "error": QUEUE_FULL }))
    }
}

/// `paged serve`'s command line.
pub struct ServeArgs {
    pub port: u16,
    pub bind: String,
    pub assets: DocumentOptions,
    pub conc: Concurrency,
    pub isolation: IsolationArg,
    pub script_timeout: Option<f64>,
    pub port_per_instance: bool,
    pub admin_port: Option<u16>,
    pub runtime: RuntimeArgs,
    pub home: Option<PathBuf>,
}

/// The request log: standard error, and the home's `logs/requests.log`.
pub fn request_log(home: Option<&Home>) -> Result<Log> {
    Ok(match home {
        None => Log::Stderr,
        Some(home) => {
            let sink = paged_serve::line_file(&home.logs().join("requests.log"), true)?;
            Log::With(Arc::new(move |l: &RequestLog| sink(&l.to_json())))
        }
    })
}

/// The instances' events: standard error, and one file per instance in the
/// home's `logs/`.
pub fn event_log(home: Option<&Home>) -> Result<EventLog> {
    let log = EventLog::stderr();
    Ok(match home {
        None => log,
        Some(home) => log.in_dir(&home.logs())?,
    })
}

/// `--script-timeout SECONDS`, checked.
pub fn script_timeout(seconds: Option<f64>) -> Result<Option<Duration>> {
    match seconds {
        None => Ok(None),
        Some(s) if s > 0.0 && s.is_finite() => Ok(Some(Duration::from_secs_f64(s))),
        Some(s) => Err(anyhow!("--script-timeout wants seconds above 0, not {s}")),
    }
}

pub fn run(args: ServeArgs) -> Result<()> {
    // The flags every call's engine opens with are checked once, here:
    // a bad profile or an unreadable fallback face is the operator's
    // error, and a server that starts with one fails every call.
    let assets = args.assets.host();
    assets.check_cmyk_profile()?;
    assets.fallback_font()?;
    // Refused before anything starts: an admin endpoint off loopback
    // without a key (engine ADR 1366).
    let access = args
        .admin_port
        .map(|_| args.runtime.admin_access())
        .transpose()
        .map_err(|e| anyhow!(e))?;
    crate::instance::say_exposure(
        "paged serve",
        &args.bind,
        false,
        args.isolation == IsolationArg::Thread,
    );
    let home = args
        .home
        .as_deref()
        .map(Home::open)
        .transpose()
        .context("the configuration home")?;
    let timeout = script_timeout(args.script_timeout)?;
    let mut settings = CallSettings {
        assets,
        profiles: None,
        script_timeout_ms: timeout.map(|t| t.as_millis() as u64),
        scratch: Some(paged_serve::random_hex(8)),
    };
    let scratch = settings.scratch.clone();
    if let Some(home) = &home {
        // The home's faces are read when a document asks for them (engine
        // ADR 1331).
        settings.assets.font_folders.push(home.fonts());
        paged_host::profiles::load_profiles(&home.profiles())?;
        settings.profiles = Some(home.profiles());
        if !home.startup_scripts(&["js"])?.is_empty() {
            eprintln!(
                "{}: not run: paged serve keeps nothing between calls, so no instance has a host to start",
                home.startup().display()
            );
        }
    }
    let isolation = match args.isolation {
        IsolationArg::Thread => thread_isolation(settings, run_call),
        IsolationArg::Process => {
            Isolation::Process(crate::instance::child_command("serve", &settings)?)
        }
    };
    let service = Arc::new(RunService::start(
        args.conc.with_spares(args.runtime.spares),
        isolation,
        timeout.map(paged_serve::kill_after),
        event_log(home.as_ref())?,
    )?);
    let pool = service.pool().clone();
    let mut server = Server::new(Config {
        header_timeout: READ_TIMEOUT,
        body_timeout: READ_TIMEOUT,
        // The calls that wait and one of any size on every instance.
        max_body_bytes: args
            .conc
            .workers
            .saturating_mul(BODY_MAX)
            .saturating_add(args.conc.queue_bytes),
        log: request_log(home.as_ref())?,
        ..Config::default()
    });
    if args.port_per_instance {
        for k in 0..args.conc.workers {
            let port = if args.port == 0 {
                0
            } else {
                u16::try_from(usize::from(args.port) + k)
                    .map_err(|_| anyhow!("port {} + {k} is past 65535", args.port))?
            };
            server = server
                .listen(
                    (args.bind.as_str(), port),
                    Routes::new().fallback(Arc::new(service.for_instance(k))),
                )
                .with_context(|| format!("binding {}:{port}", args.bind))?;
        }
    } else {
        server = server
            .listen(
                (args.bind.as_str(), args.port),
                Routes::new().fallback(service.clone()),
            )
            .with_context(|| format!("binding {}:{}", args.bind, args.port))?;
    }
    let mut admin = None;
    if let (Some(port), Some(access)) = (args.admin_port, &access) {
        let about = json!({
            "command": "paged serve",
            "port": args.port,
            "portPerInstance": args.port_per_instance,
            "home": home.as_ref().map(|h| h.root().to_path_buf()),
            "scriptTimeout": timeout.map(|t| t.as_secs_f64()),
        });
        let (with_admin, endpoint) = server.admin(access, port, about, vec![pool.clone()])?;
        server = with_admin;
        admin = Some(endpoint);
    }
    let server = server.start()?;
    if let Some(admin) = &admin {
        admin.stop_with(server.stopper());
    }
    // The address bound: `--port 0` names the free port taken.
    eprintln!("paged engine on {}", server.local_addrs()[0]);
    if admin.is_some() {
        // The admin endpoint listens last.
        if let Some(addr) = server.local_addrs().last() {
            eprintln!("admin endpoint on {addr}");
        }
    }
    eprintln!(
        "{} instance(s) ({}), queue {}",
        args.conc.workers,
        pool.isolation(),
        args.conc.queue
    );
    if args.port_per_instance || args.admin_port.is_some() {
        let addrs: Vec<String> = server.local_addrs().iter().map(|a| a.to_string()).collect();
        eprintln!("listening on {}", addrs.join(", "));
    }
    server.join();
    // The last instances end with their pool; what a killed one left goes.
    drop((service, admin, pool));
    if let Some(tag) = scratch {
        remove_scratch(&scratch_prefix(&tag, None));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> CallSettings {
        CallSettings {
            assets: OpenOptions {
                no_default_font: true,
                ..OpenOptions::default()
            },
            ..CallSettings::default()
        }
    }

    fn start(runner: Runner) -> RunService {
        RunService::start(
            Concurrency::new(Some(1), 8),
            thread_isolation(settings(), runner),
            None,
            EventLog::off(),
        )
        .unwrap()
    }

    /// Stands in for the engine: panics when the call says so.
    fn runner(_: &CallContext, call: &Value) -> Result<Value> {
        if call["panic"] == json!(true) {
            panic!("the engine hit a bug");
        }
        Ok(json!({ "echo": call["n"] }))
    }

    fn post(service: &RunService, body: &str) -> Response {
        let addr = "127.0.0.1:1".parse().unwrap();
        let mut ctx = ConnectionCtx::new(paged_serve::ConnId(1), addr, addr);
        let mut request = Request::new("POST", "/run");
        request.body = body.as_bytes().to_vec();
        service.call(request, &mut ctx)
    }

    /// One worker, so a worker lost to a panic would leave nobody to answer
    /// the next call: the panicking call is answered 500 and the service
    /// answers the calls after it.
    #[test]
    fn a_panicking_call_is_answered_and_the_worker_lives_on() {
        let service = start(runner);
        for round in 0..3 {
            let answer = post(&service, r#"{"panic":true}"#);
            let text = String::from_utf8_lossy(&answer.body).into_owned();
            assert_eq!(answer.status, 500, "round {round}: {text}");
            assert!(answer.close, "every answer closes its connection");
            assert!(text.contains("the engine failed on this call"), "{text}");
            assert!(
                !text.contains("hit a bug"),
                "the panic's text stays in the server's log: {text}"
            );
            let answer = post(&service, &format!(r#"{{"n":{round}}}"#));
            assert_eq!(answer.status, 200);
            assert_eq!(answer.body, format!(r#"{{"echo":{round}}}"#).into_bytes());
        }
    }

    #[test]
    fn a_body_too_large_is_refused_in_json() {
        let service = start(runner);
        let answer = service.reject(&Rejection::TooLarge { limit: BODY_MAX });
        assert_eq!(answer.status, 413);
        assert_eq!(answer.body, br#"{"error":"the document is too large"}"#);
    }

    /// A child killed in a call leaves its scratch folder: the instance's
    /// next call removes it, and nobody else's.
    #[test]
    fn what_a_killed_instance_left_goes_with_its_next_call() {
        let tag = paged_serve::random_hex(8);
        let info = |index| InstanceInfo {
            pool: "test".into(),
            index,
            generation: 2,
        };
        let settings = CallSettings {
            scratch: Some(tag.clone()),
            ..settings()
        };
        let left = |i| std::env::temp_dir().join(format!("{}left", scratch_prefix(&tag, Some(i))));
        for i in [1, 10] {
            std::fs::create_dir(left(i)).unwrap();
            std::fs::write(left(i).join("in.paged"), b"x").unwrap();
        }
        let seen: Runner = |ctx, _| Ok(json!(ctx.scratch));
        let mut worker = instance_worker(&settings, &info(1), seen).unwrap();
        assert!(left(1).exists(), "a spare being built removes nothing");
        let answer: Value = serde_json::from_slice(&worker.call(b"{}")).unwrap();
        assert_eq!(answer["body"], json!(scratch_prefix(&tag, Some(1))));
        assert!(!left(1).exists());
        assert!(left(10).exists(), "another instance's");
        remove_scratch(&scratch_prefix(&tag, None));
        assert!(!left(10).exists());
    }
}
