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

//! A job's operations (engine ADR 1360), run on an instance's application
//! host whose sandbox is the job's working folder. Each is what a command
//! of the `paged` command line does, through the function that command
//! calls, with the option types its flags fill:
//!
//! | Operation | Command | Through |
//! |---|---|---|
//! | `export` | `paged export`, `paged render` | `App::export_file`, `App::render_file` |
//! | `dataMerge` | `paged data merge` | `DocumentHost::data_merge`, then as `export` |
//! | `dataPublish` | `paged data publish` | `DocumentHost::data_publish`; released, as `export`, and the manifest after it |
//! | `relink` | `paged links relink` | `DocumentHost::relink`, then as `export` |
//! | `info` | `paged inspect`, `paged links list`, `paged fonts`, `paged preflight` | the model's pages, `DocumentHost::links`, `DocumentHost::document_fonts`, `paged_preflight::on_host`, the merge's template read |
//! | `package` | `paged package` | `App::package_folder` |
//! | `script` | `paged script` | `App::run_script`, or a script runner an adapter registered |
//!
//! Every operation that opens a document takes `document` (a path of the
//! working folder), `open` (the folders its fonts and links are found in,
//! and whether a missing font fails the job) and `relink` (links pointed
//! at files of the working folder before anything else). Every operation
//! that writes one takes `format`, `to` and the format's options (`pdf`:
//! `PdfExportOptions`, `render`: `RenderOptions`, the types the command
//! line's flags fill). Every file an operation writes goes to the job's
//! output folder `out/`; what is there when it ends is the job's outputs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use paged_host::{App, ExportFormat, PdfExportOptions, RenderOptions};
use paged_host_api::{
    DataApplyOptions, DataMergeOptions, DocHandle, DocumentHost, FontStatus, HostError,
    HostErrorKind, OpenOptions, PackageOptions, PreflightOptions, VPath,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::spec::{plain_relative, JobError};

/// The operations a job runs, by name.
pub const OPERATIONS: &[&str] = &[
    "export",
    "dataMerge",
    "dataPublish",
    "relink",
    "info",
    "package",
    "script",
];

/// The job's output folder, below its working folder.
pub const OUT: &str = "out";

/// One script run a job asks for, as a runner gets it.
pub struct ScriptCall<'a> {
    /// The script, a file of the working folder.
    pub script: &'a VPath,
    /// The document opened for it (`document`), active when it starts.
    pub document: Option<DocHandle>,
    /// The job's `args`.
    pub args: &'a Map<String, Value>,
    /// The job's `options`, for the runner.
    pub options: &'a Value,
    /// The job's id.
    pub job: &'a str,
    /// The script's wall clock, in milliseconds.
    pub budget_ms: Option<u64>,
}

/// What a script run answers.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ScriptReply {
    /// The run's report.
    pub result: Value,
    pub error: Option<JobError>,
    pub warnings: Vec<JobError>,
}

/// Runs a script of one kind on the job's host.
pub type ScriptRunner = fn(&mut App, &ScriptCall<'_>) -> ScriptReply;

/// The script runners an instance offers, by name: `paged` (paged's own
/// `paged.*` scripts) always; an adapter adds its own (engine ADR 1364).
#[derive(Clone)]
pub struct ScriptRunners {
    runners: BTreeMap<String, ScriptRunner>,
}

impl Default for ScriptRunners {
    fn default() -> Self {
        let mut runners: BTreeMap<String, ScriptRunner> = BTreeMap::new();
        runners.insert("paged".into(), paged_script);
        ScriptRunners { runners }
    }
}

impl ScriptRunners {
    /// Add (or replace) the runner `name`.
    pub fn with(mut self, name: &str, runner: ScriptRunner) -> ScriptRunners {
        self.runners.insert(name.to_string(), runner);
        self
    }

    /// The runners' names.
    pub fn names(&self) -> Vec<String> {
        self.runners.keys().cloned().collect()
    }

    fn get(&self, name: &str) -> Option<ScriptRunner> {
        self.runners.get(name).copied()
    }
}

/// A host error as a job's error.
pub fn host_error(e: HostError) -> JobError {
    let code = match e.kind {
        HostErrorKind::NotFound => "not-found",
        HostErrorKind::Denied => "denied",
        HostErrorKind::Invalid => "invalid",
        HostErrorKind::Unsupported => "unsupported",
        HostErrorKind::Io => "io",
        HostErrorKind::Engine => "engine",
    };
    JobError::new(code, e.message)
}

fn app_error(e: paged_host::Error) -> JobError {
    host_error(HostError::from(e))
}

fn invalid(message: impl Into<String>) -> JobError {
    JobError::new("invalid-params", message)
}

fn params<T: for<'de> Deserialize<'de>>(op: &str, params: Value) -> Result<T, JobError> {
    serde_json::from_value(params).map_err(|e| invalid(format!("{op}: {e}")))
}

/// `p` split in two: the keys `keys` and the rest.
fn split(p: &Value, keys: &[&str]) -> Result<(Value, Value), JobError> {
    let mut rest = p
        .as_object()
        .cloned()
        .ok_or_else(|| invalid("`params` is an object"))?;
    let mut taken = Map::new();
    for k in keys {
        if let Some(v) = rest.remove(*k) {
            taken.insert((*k).to_string(), v);
        }
    }
    Ok((Value::Object(taken), Value::Object(rest)))
}

/// A path of the working folder a parameter names.
fn in_folder(what: &str, path: &str) -> Result<VPath, JobError> {
    if !plain_relative(path) {
        return Err(invalid(format!(
            "`{what}` {path:?} is not a relative path of plain names"
        )));
    }
    VPath::root().join(path).map_err(host_error)
}

/// A path of the output folder a parameter names.
fn in_out(what: &str, path: &str) -> Result<String, JobError> {
    if !plain_relative(path) {
        return Err(invalid(format!(
            "`{what}` {path:?} is not a relative path of plain names"
        )));
    }
    Ok(path.to_string())
}

/// The raster options `value` (an object) names, as `paged render`'s flags
/// fill them. An option this build's `RenderOptions` does not have is
/// refused as `unsupported`, never dropped.
pub fn render_options(value: &Value) -> Result<RenderOptions, JobError> {
    serde_json::from_value(value.clone()).map_err(|e| {
        let text = e.to_string();
        if text.contains("unknown field") {
            JobError::new(
                "unsupported",
                format!("`render`: this build's raster export does not offer it ({text})"),
            )
        } else {
            invalid(format!("`render`: {text}"))
        }
    })
}

/// Where an operation runs: the host, the working folder on disk, the
/// runners and the job.
pub struct OpContext<'a> {
    pub app: &'a mut App,
    pub dir: &'a Path,
    pub runners: &'a ScriptRunners,
    pub job: &'a str,
    pub budget_ms: Option<u64>,
}

/// How a job's documents open: folders of the working folder.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenParams {
    /// Folders whose faces the document's text may be set in.
    #[serde(default)]
    font_folders: Vec<String>,
    /// Folders a link is looked for in.
    #[serde(default)]
    link_folders: Vec<String>,
    /// `fallback` (the default: text no face serves is set in the fallback
    /// face) or `fail` (the job fails).
    #[serde(default)]
    missing_fonts: Option<String>,
}

/// One relink: the link (by id, or every link with a URI) and the file of
/// the working folder it is pointed at.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RelinkMap {
    /// The link, by its id (`rectangle:u1f`).
    #[serde(default)]
    link: Option<String>,
    /// Every link whose URI is this, as the document spells it.
    #[serde(default)]
    uri: Option<String>,
    to: String,
}

/// The document an operation opens.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DocParams {
    document: String,
    #[serde(default)]
    open: OpenParams,
    #[serde(default)]
    relink: Vec<RelinkMap>,
}

const DOC_KEYS: &[&str] = &["document", "open", "relink"];

/// How the files of an export of several pages are named.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Numbering {
    /// The first page `to`, each later page `<stem>-<page>.<ext>`: what the
    /// host's own export of a range names them.
    #[default]
    Page,
    /// The first file `to`, the k-th after it `<stem><k>.<ext>` (2, 3, …):
    /// the n-th file of the series, whatever its page.
    Sequence,
}

/// What a document is written out as, and where.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WriteParams {
    /// `pdf`, `png`, `jpeg`, `idml` or `paged`.
    #[serde(default)]
    format: Option<String>,
    /// The file in the output folder; by default the document's name with
    /// the format's extension.
    #[serde(default)]
    to: Option<String>,
    #[serde(default)]
    pdf: Option<PdfExportOptions>,
    /// `RenderOptions` of a `png` or `jpeg` export, as an object.
    #[serde(default)]
    render: Option<Value>,
    /// The 1-based pages (`3`, `1-3, 5`); all by default.
    #[serde(default)]
    pages: Option<String>,
    /// A raster export's resolution (`render.dpi`).
    #[serde(default)]
    dpi: Option<f32>,
    /// A PDF a page.
    #[serde(default)]
    separate: bool,
    #[serde(default)]
    numbering: Numbering,
}

const WRITE_KEYS: &[&str] = &[
    "format",
    "to",
    "pdf",
    "render",
    "pages",
    "dpi",
    "separate",
    "numbering",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MergeParams {
    source: String,
    #[serde(default)]
    options: DataMergeOptions,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PublishParams {
    /// The run's options (`paged data publish`'s flags): `sources` (files
    /// of the working folder), `record` or `key`, `evaluationDate`,
    /// `locale`, `allowOrigins` and `proof` (a file of the working folder) or
    /// `approved` (the pages the document was signed off for).
    #[serde(default)]
    options: DataApplyOptions,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Nothing {}

fn yes() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InfoParams {
    #[serde(default = "yes")]
    pages: bool,
    #[serde(default)]
    links: bool,
    #[serde(default)]
    fonts: bool,
    /// `true` or the options.
    #[serde(default)]
    preflight: Option<Value>,
    /// The record template's merge fields.
    #[serde(default)]
    fields: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PackageParams {
    #[serde(default)]
    options: PackageOptions,
    #[serde(default)]
    to: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScriptParams {
    #[serde(default = "paged_runner_name")]
    runner: String,
    script: String,
    #[serde(default)]
    args: Map<String, Value>,
    #[serde(default)]
    options: Value,
}

fn paged_runner_name() -> String {
    "paged".into()
}

impl OpContext<'_> {
    /// Open the document `d` names and relink its links.
    fn open(&mut self, d: &DocParams) -> Result<(DocHandle, Vec<Value>), JobError> {
        let path = in_folder("document", &d.document)?;
        let folder = |what: &str, f: &String| -> Result<PathBuf, JobError> {
            Ok(PathBuf::from(in_folder(what, f)?.as_str()))
        };
        let options = OpenOptions {
            font_folders: d
                .open
                .font_folders
                .iter()
                .map(|f| folder("open.fontFolders", f))
                .collect::<Result<_, _>>()?,
            link_folders: d
                .open
                .link_folders
                .iter()
                .map(|f| folder("open.linkFolders", f))
                .collect::<Result<_, _>>()?,
            ..OpenOptions::default()
        };
        let doc = DocumentHost::open(&mut *self.app, &path, &options)
            .map_err(|e| host_error(e).at(&d.document))?;
        match d.open.missing_fonts.as_deref() {
            None | Some("fallback") => {}
            Some("fail") => {
                let fonts =
                    DocumentHost::document_fonts(&mut *self.app, doc).map_err(host_error)?;
                let missing: Vec<String> = fonts
                    .iter()
                    .filter(|f| f.status != FontStatus::Installed)
                    .map(|f| format!("{} {}", f.family, f.style))
                    .collect();
                if !missing.is_empty() {
                    return Err(JobError::new(
                        "missing-fonts",
                        format!("no face serves {}", missing.join(", ")),
                    )
                    .at(&d.document));
                }
            }
            Some(other) => {
                return Err(invalid(format!(
                    "`open.missingFonts` {other:?} is not fallback or fail"
                )))
            }
        }
        let relinked = self.relink(doc, &d.document, &d.relink)?;
        Ok((doc, relinked))
    }

    /// Point each map's links at its file.
    fn relink(
        &mut self,
        doc: DocHandle,
        document: &str,
        maps: &[RelinkMap],
    ) -> Result<Vec<Value>, JobError> {
        if maps.is_empty() {
            return Ok(Vec::new());
        }
        let links = DocumentHost::links(&mut *self.app, doc).map_err(host_error)?;
        let mut out = Vec::new();
        for map in maps {
            let file = in_folder("relink.to", &map.to)?;
            let ids: Vec<String> = match (&map.link, &map.uri) {
                (Some(id), _) => vec![id.clone()],
                (None, Some(uri)) => links
                    .iter()
                    .filter(|l| &l.uri == uri)
                    .map(|l| l.id.clone())
                    .collect(),
                (None, None) => return Err(invalid("a relink names its `link` or its `uri`")),
            };
            if ids.is_empty() {
                return Err(JobError::new(
                    "link-not-found",
                    format!(
                        "no link of the document has the URI {:?}",
                        map.uri.as_deref().unwrap_or_default()
                    ),
                )
                .at(document));
            }
            for id in ids {
                let info = DocumentHost::relink(&mut *self.app, doc, &id, &file)
                    .map_err(|e| host_error(e).at(&map.to))?;
                out.push(serde_json::to_value(info).unwrap_or(Value::Null));
            }
        }
        Ok(out)
    }

    /// The native path of `rel` in the output folder, its folder made.
    fn out_file(&self, rel: &str) -> Result<PathBuf, JobError> {
        let path = self.dir.join(OUT).join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| JobError::new("io", format!("{}: {e}", parent.display())))?;
        }
        Ok(path)
    }
}

/// Run `operation` with `params`.
pub fn run(cx: &mut OpContext<'_>, operation: &str, p: &Value) -> Result<Value, JobError> {
    std::fs::create_dir_all(cx.dir.join(OUT))
        .map_err(|e| JobError::new("io", format!("the output folder: {e}")))?;
    match operation {
        "export" | "relink" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let (write_part, rest) = split(&rest, WRITE_KEYS)?;
            let _: Nothing = params(operation, rest)?;
            let d: DocParams = params(operation, doc_part)?;
            let w: WriteParams = params(operation, write_part)?;
            if operation == "relink" && d.relink.is_empty() {
                return Err(invalid("relink: `relink` names at least one link"));
            }
            if operation == "export" && w.format.is_none() {
                return Err(invalid("export: `format` is pdf, png, jpeg, idml or paged"));
            }
            let (doc, relinked) = cx.open(&d)?;
            // A relinked document is written in its own format by default;
            // an InDesign document's name keeps its extension and holds
            // `.paged` bytes, as a script's save to it does (PM-0022 §3).
            let own = d
                .document
                .rsplit_once('.')
                .map(|(_, e)| e.to_ascii_lowercase());
            let mut w = w;
            if w.format.is_none() {
                w.format = Some(
                    if own.as_deref() == Some("idml") {
                        "idml"
                    } else {
                        "paged"
                    }
                    .into(),
                );
                if matches!(own.as_deref(), Some("indd" | "indt")) && w.to.is_none() {
                    w.to = Some(format!(
                        "{}.{}",
                        stem_of(&d.document),
                        own.unwrap_or_default()
                    ));
                }
            }
            let mut out = write_out(cx, doc, &d.document, &w)?;
            if !relinked.is_empty() {
                out["relinked"] = json!(relinked);
            }
            Ok(out)
        }
        "dataMerge" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let (write_part, rest) = split(&rest, WRITE_KEYS)?;
            let m: MergeParams = params(operation, rest)?;
            let d: DocParams = params(operation, doc_part)?;
            let mut w: WriteParams = params(operation, write_part)?;
            if w.format.is_none() {
                w.format = Some("paged".into());
            }
            let (doc, _) = cx.open(&d)?;
            let source = in_folder("source", &m.source)?;
            let report = DocumentHost::data_merge(&mut *cx.app, doc, &source, &m.options)
                .map_err(|e| host_error(e).at(&m.source))?;
            let mut out = write_out(cx, doc, &d.document, &w)?;
            out["merge"] = report;
            Ok(out)
        }
        "dataPublish" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let (write_part, rest) = split(&rest, WRITE_KEYS)?;
            let m: PublishParams = params(operation, rest)?;
            let d: DocParams = params(operation, doc_part)?;
            let mut w: WriteParams = params(operation, write_part)?;
            if w.format.is_none() {
                w.format = Some("paged".into());
            }
            let (doc, _) = cx.open(&d)?;
            let report =
                DocumentHost::data_publish(&mut *cx.app, doc, &m.options).map_err(host_error)?;
            // Engine ADR 1386: the disposition is the run's, not the job's.
            // Withheld, the job succeeds with no output and says why.
            if report["disposition"] != "released" {
                return Ok(json!({ "publish": report }));
            }
            let mut out = write_out(cx, doc, &d.document, &w)?;
            let to = out["files"][0]["path"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            let file = cx.dir.join(OUT).join(&to);
            let written = std::fs::read(&file).map_err(|e| invalid(format!("read {to}: {e}")))?;
            let name = Path::new(&to)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let manifest = paged_host::data::manifest(
                &report,
                &name,
                &written,
                paged_host::data::ENGINE_VERSION,
            );
            let path = format!("{to}.manifest.json");
            let bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
            std::fs::write(cx.dir.join(OUT).join(&path), bytes)
                .map_err(|e| invalid(format!("write {path}: {e}")))?;
            out["manifest"] = json!(path);
            out["publish"] = report;
            Ok(out)
        }
        "info" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let i: InfoParams = params(operation, rest)?;
            let d: DocParams = params(operation, doc_part)?;
            let (doc, _) = cx.open(&d)?;
            info(cx, doc, &i)
        }
        "package" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let k: PackageParams = params(operation, rest)?;
            let d: DocParams = params(operation, doc_part)?;
            let (doc, _) = cx.open(&d)?;
            let to = in_out("to", k.to.as_deref().unwrap_or("package"))?;
            let folder = cx.dir.join(OUT).join(&to);
            let packaged = cx
                .app
                .package_folder(doc, &folder, &k.options)
                .map_err(app_error)?;
            Ok(json!({ "package": packaged.report, "folder": to }))
        }
        "script" => {
            let (doc_part, rest) = split(p, DOC_KEYS)?;
            let s: ScriptParams = params(operation, rest)?;
            let runner = cx.runners.get(&s.runner).ok_or_else(|| {
                invalid(format!(
                    "script: no runner {:?}; this server runs {}",
                    s.runner,
                    cx.runners.names().join(", ")
                ))
            })?;
            let script = in_folder("script", &s.script)?;
            let document = if doc_part.as_object().is_some_and(|o| !o.is_empty()) {
                let d: DocParams = params(operation, doc_part)?;
                Some(cx.open(&d)?.0)
            } else {
                None
            };
            let reply = runner(
                &mut *cx.app,
                &ScriptCall {
                    script: &script,
                    document,
                    args: &s.args,
                    options: &s.options,
                    job: cx.job,
                    budget_ms: cx.budget_ms,
                },
            );
            match reply.error {
                Some(e) => Err(e),
                None => Ok(json!({ "script": reply.result, "warnings": reply.warnings })),
            }
        }
        other => Err(JobError::new(
            "unknown-operation",
            format!(
                "no operation {other:?}; the operations are {}",
                OPERATIONS.join(", ")
            ),
        )),
    }
}

/// `paged.*` scripts, as `paged script` runs them: the document active,
/// the sandbox the working folder.
fn paged_script(app: &mut App, call: &ScriptCall<'_>) -> ScriptReply {
    if !call.args.is_empty() {
        return ScriptReply {
            error: Some(invalid(
                "a paged.* script takes no `args`: it reads the job's files",
            )),
            ..ScriptReply::default()
        };
    }
    let source = match app.fs().read(call.script) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(e) => {
            return ScriptReply {
                error: Some(host_error(e).at(call.script.as_str())),
                ..ScriptReply::default()
            }
        }
    };
    if let Some(doc) = call.document {
        app.activate(Some(doc));
    }
    let mut budget = paged_script::ScriptBudget::default();
    if call.budget_ms.is_some() {
        budget.wall_clock_ms = call.budget_ms;
    }
    let result = app.run_script(&source, budget);
    let error = result
        .error
        .as_ref()
        .map(|e| JobError::new("script-error", e.clone()).at(call.script.as_str()));
    ScriptReply {
        result: json!({ "output": result.output, "error": result.error }),
        error,
        warnings: Vec::new(),
    }
}

/// The 1-based pages `spec` names of `count` (`all`, `3`, `1-3, 5`).
pub fn page_list(spec: Option<&str>, count: u32) -> Result<Vec<u32>, JobError> {
    let spec = spec.map(str::trim).unwrap_or("all");
    if spec.is_empty() || spec.eq_ignore_ascii_case("all") {
        return Ok((1..=count).collect());
    }
    let mut out = Vec::new();
    for part in spec.split(',').map(str::trim) {
        let (a, b) = match part.split_once('-') {
            Some((a, b)) => (a.trim(), b.trim()),
            None => (part, part),
        };
        let a: u32 = a
            .parse()
            .map_err(|_| invalid(format!("`pages` {spec:?}: {a:?} is not a page number")))?;
        let b: u32 = b
            .parse()
            .map_err(|_| invalid(format!("`pages` {spec:?}: {b:?} is not a page number")))?;
        if a == 0 || b < a || b > count {
            return Err(invalid(format!(
                "`pages` {spec:?}: the document has pages 1 to {count}"
            )));
        }
        out.extend(a..=b);
    }
    Ok(out)
}

fn stem_of(document: &str) -> &str {
    let name = document.rsplit('/').next().unwrap_or(document);
    match name.rfind('.') {
        Some(i) if i > 0 => &name[..i],
        _ => name,
    }
}

/// The name of the `k`-th file (from 0) of a series, for page `n`.
fn series_name(to: &str, k: usize, n: u32, numbering: Numbering) -> String {
    if k == 0 {
        return to.to_string();
    }
    let (dir, name) = match to.rfind('/') {
        Some(i) => (&to[..=i], &to[i + 1..]),
        None => ("", to),
    };
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    match numbering {
        Numbering::Page => format!("{dir}{stem}-{n}{ext}"),
        Numbering::Sequence => format!("{dir}{stem}{}{ext}", k + 1),
    }
}

/// A spread an image (engine ADR 1356): the host groups the chosen pages
/// by spread and writes one file each into a scratch folder of the job;
/// the files move to the series' names, numbered by each spread's first
/// page.
fn spread_files(
    cx: &mut OpContext<'_>,
    doc: DocHandle,
    mut base: Map<String, Value>,
    pages: &[u32],
    to: &str,
    numbering: Numbering,
) -> Result<Vec<Value>, JobError> {
    // The scratch file's extension follows the job's format (`render.format`
    // is set for a JPEG), so the host encodes what the job asked for.
    let ext = if base.get("format") == Some(&json!("jpeg")) {
        "jpg"
    } else {
        "png"
    };
    let list: Vec<String> = pages.iter().map(u32::to_string).collect();
    base.insert("pages".into(), json!(list.join(",")));
    base.insert("all".into(), json!(false));
    let options = render_options(&Value::Object(base))?;
    // A folder no input or earlier step holds: removed whole afterwards.
    let scratch = (0u32..)
        .map(|i| cx.dir.join(format!(".spreads{i}")))
        .find(|p| !p.exists())
        .expect("a free name");
    std::fs::create_dir_all(&scratch)
        .map_err(|e| JobError::new("io", format!("{}: {e}", scratch.display())))?;
    let mut written = Vec::new();
    cx.app
        .render_file(doc, &scratch.join(format!("spread.{ext}")), &options, |r| {
            written.push((r.path.clone(), r.index))
        })
        .map_err(app_error)?;
    let mut files = Vec::new();
    for (k, (path, index)) in written.into_iter().enumerate() {
        let first = index as u32 + 1;
        let name = series_name(to, k, first, numbering);
        let native = cx.out_file(&name)?;
        std::fs::rename(&path, &native).map_err(|e| JobError::new("io", format!("{name}: {e}")))?;
        files.push(json!({ "spread": k + 1, "page": first, "path": name }));
    }
    let _ = std::fs::remove_dir_all(&scratch);
    Ok(files)
}

/// Write the document out as `w` says.
fn write_out(
    cx: &mut OpContext<'_>,
    doc: DocHandle,
    document: &str,
    w: &WriteParams,
) -> Result<Value, JobError> {
    let format = w.format.clone().unwrap_or_default().to_ascii_lowercase();
    let (format, ext) = match format.as_str() {
        "pdf" | "idml" | "paged" | "png" => (format.clone(), format.clone()),
        "jpeg" | "jpg" => ("jpeg".to_string(), "jpg".to_string()),
        other => {
            return Err(invalid(format!(
                "`format` {other:?} is not pdf, png, jpeg, idml or paged"
            )))
        }
    };
    let to = in_out(
        "to",
        &w.to
            .clone()
            .unwrap_or_else(|| format!("{}.{ext}", stem_of(document))),
    )?;
    let count = DocumentHost::info(&*cx.app, doc).map_err(host_error)?.pages;
    let raster = format == "png" || format == "jpeg";
    if raster {
        if w.pdf.is_some() || w.separate {
            return Err(invalid("`pdf` and `separate` are for a pdf export"));
        }
        let mut base = match &w.render {
            Some(Value::Object(o)) => o.clone(),
            Some(_) => return Err(invalid("`render` is an object")),
            None => Map::new(),
        };
        if format == "jpeg" {
            base.insert("format".into(), json!("jpeg"));
        }
        if let Some(dpi) = w.dpi {
            base.insert("dpi".into(), json!(dpi));
        }
        if base.get("item").is_some_and(|v| !v.is_null()) {
            // An item's image is the item alone: one file, no pages.
            if w.pages.is_some() {
                return Err(invalid(
                    "`pages` and `render.item`: an item's image is the item alone",
                ));
            }
            let options = render_options(&Value::Object(base))?;
            let native = cx.out_file(&to)?;
            cx.app
                .render_file(doc, &native, &options, |_| {})
                .map_err(app_error)?;
            return Ok(json!({ "format": format, "files": [{ "path": to }], "pages": count }));
        }
        let pages = page_list(w.pages.as_deref(), count)?;
        if base.get("spreads").and_then(Value::as_bool) == Some(true) {
            let files = spread_files(cx, doc, base, &pages, &to, w.numbering)?;
            return Ok(json!({ "format": format, "files": files, "pages": count }));
        }
        let mut files = Vec::new();
        for (k, n) in pages.iter().enumerate() {
            let mut o = base.clone();
            o.insert("page".into(), json!(n.to_string()));
            o.insert("all".into(), json!(false));
            let options = render_options(&Value::Object(o))?;
            let name = series_name(&to, k, *n, w.numbering);
            let native = cx.out_file(&name)?;
            cx.app
                .render_file(doc, &native, &options, |_| {})
                .map_err(app_error)?;
            files.push(json!({ "page": n, "path": name }));
        }
        return Ok(json!({ "format": format, "files": files, "pages": count }));
    }
    if w.render.is_some() || w.dpi.is_some() {
        return Err(invalid("`render` and `dpi` are for a png or jpeg export"));
    }
    let kind = ExportFormat::parse(&format).expect("pdf, idml or paged");
    if format != "pdf" {
        if w.pdf.is_some() || w.pages.is_some() || w.separate {
            return Err(invalid(
                "`pdf`, `pages` and `separate` are for a pdf (or raster) export",
            ));
        }
        let native = cx.out_file(&to)?;
        let bytes = cx
            .app
            .export_file(doc, &native, kind, &PdfExportOptions::default())
            .map_err(app_error)?;
        return Ok(
            json!({ "format": format, "files": [{ "path": to }], "pages": count, "bytes": bytes }),
        );
    }
    let pdf = w.pdf.clone().unwrap_or_default();
    // One span of pages a file: every page apart, or the whole range.
    let pages = page_list(w.pages.as_deref(), count)?;
    let spans: Vec<(u32, u32)> = if w.separate {
        pages.iter().map(|n| (*n, *n)).collect()
    } else if w.pages.is_none() {
        vec![(1, count)]
    } else {
        let (first, last) = (pages[0], pages[pages.len() - 1]);
        if pages.len() as u32 != last - first + 1 {
            return Err(invalid(format!(
                "`pages` {:?}: a pdf export takes one span of pages (or `separate`)",
                w.pages.as_deref().unwrap_or_default()
            )));
        }
        vec![(first, last)]
    };
    let mut files = Vec::new();
    for (k, (first, last)) in spans.iter().enumerate() {
        let mut options = pdf.clone();
        if w.pages.is_some() || w.separate {
            options.page_from = Some(first - 1);
            options.page_to = Some(last - 1);
        }
        let name = series_name(&to, k, *first, w.numbering);
        let native = cx.out_file(&name)?;
        let bytes = cx
            .app
            .export_file(doc, &native, kind, &options)
            .map_err(app_error)?;
        files.push(json!({ "page": first, "pages": [first, last], "path": name, "bytes": bytes }));
    }
    Ok(json!({ "format": "pdf", "files": files, "pages": count }))
}

/// `info`: what the document is, as paged reports it.
fn info(cx: &mut OpContext<'_>, doc: DocHandle, p: &InfoParams) -> Result<Value, JobError> {
    let mut out = json!({
        "document": DocumentHost::info(&*cx.app, doc).map_err(host_error)?,
    });
    if p.pages {
        let model = DocumentHost::model(&mut *cx.app, doc).map_err(host_error)?;
        out["pages"] = serde_json::to_value(model.pages()).unwrap_or(Value::Null);
        out["spreads"] = serde_json::to_value(model.spreads()).unwrap_or(Value::Null);
    }
    if p.links {
        out["links"] =
            serde_json::to_value(DocumentHost::links(&mut *cx.app, doc).map_err(host_error)?)
                .unwrap_or(Value::Null);
    }
    if p.fonts {
        out["fonts"] = serde_json::to_value(
            DocumentHost::document_fonts(&mut *cx.app, doc).map_err(host_error)?,
        )
        .unwrap_or(Value::Null);
    }
    if let Some(ask) = p.preflight.clone().filter(|v| *v != Value::Bool(false)) {
        let options: PreflightOptions = match ask {
            Value::Bool(true) => PreflightOptions::default(),
            other => {
                serde_json::from_value(other).map_err(|e| invalid(format!("`preflight`: {e}")))?
            }
        };
        let report = paged_preflight::on_host(&mut *cx.app, doc, &options).map_err(host_error)?;
        out["preflight"] = serde_json::to_value(report).unwrap_or(Value::Null);
    }
    if p.fields {
        out["fields"] = merge_fields(cx.app, doc)?;
    }
    Ok(out)
}

/// The record template's merge fields, as `paged data merge` reads the
/// template: each text frame's `<<field>>` placeholders and each image
/// placeholder's field, with the frame.
fn merge_fields(app: &mut App, doc: DocHandle) -> Result<Value, JobError> {
    let model = DocumentHost::model(app, doc).map_err(host_error)?;
    let page = paged_merge::template_page(model, None).map_err(|e| JobError::new("invalid", e))?;
    let none = BTreeMap::new();
    let template = paged_merge::read_template(
        model,
        &paged_merge::ReadTemplate {
            page_id: &page,
            image_fields: &none,
            frames: None,
        },
    );
    let template = match template {
        Ok(t) => t,
        // A page with no merge frame has no fields.
        Err(_) => return Ok(json!({ "page": page, "fields": [] })),
    };
    let mut fields = Vec::new();
    for frame in &template.spec.frames {
        match &frame.content {
            data_lower::merge::MergeFrameContent::Text { text } => {
                for span in data_lower::merge::placeholder_spans(text) {
                    fields.push(json!({
                        "field": span.field,
                        "kind": if span.image { "image" } else { "text" },
                        "frame": frame.id,
                    }));
                }
            }
            data_lower::merge::MergeFrameContent::Image { field } => {
                fields.push(json!({
                    "field": field.trim_start_matches('@'),
                    "kind": "image",
                    "frame": frame.id,
                }));
            }
        }
    }
    Ok(json!({ "page": page, "fields": fields }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_read_as_lists() {
        assert_eq!(page_list(None, 3).unwrap(), [1, 2, 3]);
        assert_eq!(page_list(Some("All"), 2).unwrap(), [1, 2]);
        assert_eq!(page_list(Some("2"), 3).unwrap(), [2]);
        assert_eq!(page_list(Some("1-2, 4"), 4).unwrap(), [1, 2, 4]);
        assert!(page_list(Some("0"), 3).is_err());
        assert!(page_list(Some("2-1"), 3).is_err());
        assert!(page_list(Some("4"), 3).is_err());
        assert!(page_list(Some("x"), 3).is_err());
    }

    #[test]
    fn a_series_is_numbered_by_page_or_by_position() {
        assert_eq!(series_name("a/b.png", 0, 1, Numbering::Page), "a/b.png");
        assert_eq!(series_name("a/b.png", 1, 3, Numbering::Page), "a/b-3.png");
        assert_eq!(series_name("b.png", 1, 3, Numbering::Sequence), "b2.png");
        assert_eq!(series_name("b.png", 2, 9, Numbering::Sequence), "b3.png");
        assert_eq!(stem_of("x/Template.indd"), "Template");
        assert_eq!(stem_of("noext"), "noext");
    }

    #[test]
    fn params_split_into_their_parts() {
        let p = json!({"document": "a.idml", "format": "pdf", "x": 1});
        let (d, rest) = split(&p, DOC_KEYS).unwrap();
        assert_eq!(d, json!({"document": "a.idml"}));
        let (w, rest) = split(&rest, WRITE_KEYS).unwrap();
        assert_eq!(w, json!({"format": "pdf"}));
        assert!(params::<Nothing>("export", rest).is_err());
        assert!(render_options(&json!({"dpi": 72})).is_ok());
        assert_eq!(
            render_options(&json!({"noSuchOption": 1}))
                .unwrap_err()
                .code,
            "unsupported"
        );
    }
}
