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

//! The headless, deterministic engine session driven over
//! line-delimited stdio (NDJSON). One process holds one `CanvasModel`
//! across its whole lifetime so a host (the editor-server `agent_generate`
//! job) can `load` once, then issue many `run-script` / `inspect` /
//! `render` / `export` commands without reloading.
//!
//! This is the execution + verification substrate for agent-driven
//! document automation: the LLM never runs here — it only emits the Boa
//! scripts this binary executes (every write funnels through the same
//! `paged.*` bridge + `apply_mutation` the editor uses).
//!
//! Every request is answered by the application host ([`paged_host::App`],
//! PM-0026), the one `paged script`, `paged serve` and `paged jobs` run on:
//! a script here opens, saves, exports and packages documents as it does
//! there. Its files are the folders `--mount` names and its network the
//! origins `--allow-origin` lists; without them it has neither, because a
//! session's scripts are often another program's.
//!
//! ## Protocol
//!
//! Read one JSON request object per line on stdin; write one JSON
//! response object per line on stdout. The first line emitted is a
//! `{"ok":true,"ready":true,"protocol":N}` greeting. Requests are
//! tagged by `cmd`:
//!
//! - `{"cmd":"load","path":"<file.idml|.paged>"}` — optionally with
//!   `fonts:["dir"]`, `fontFamily:["Name[/Style]=path"]`, `cmykProfile:"name|path"`
//! - `{"cmd":"new-blank","width":612,"height":792}` — same three optional fields
//!   plus `defaultFont:"path"` — the fallback face, which core does not ship
//! - `{"cmd":"register-font","family":"Inter","style":null,"path":"…"}`
//! - `{"cmd":"register-color-profile","name":"Coated FOGRA39","path":"…"}`
//! - `{"cmd":"run-script","source":"<js>"}` → `{ok, result:ScriptResult}`
//! - `{"cmd":"inspect"}` → `{ok, meta, pages, sceneTree}`
//! - `{"cmd":"pages"}` → `{ok, pages}`
//! - `{"cmd":"digest"}` → `{ok, pageDigests, combined, stateHash}`
//! - `{"cmd":"describe"}` → `{ok, protocol, catalog}` (capability catalog for a
//!   consumer/LLM — host fns, id grammar, settable paths, constraints; no doc needed)
//! - `{"cmd":"render","page":<index|id>,"dpi":96,"out":"<file.png>","backend":"cpu"}`
//! - `{"cmd":"export","format":"pdf|idml|paged|pptx|docx|…","out":"<file>","options":{…}}`
//! - `{"cmd":"quit"}`
//!
//! ## Verification oracle: digest first, pixels second
//!
//! `digest` is the **primary** verification signal: per-page
//! `DisplayList::digest()` is the *same* display list the forward
//! WebGPU/Vello backend rasterizes, so it is faithful to what ships,
//! deterministic, and backend-agnostic (no CPU-vs-GPU drift). Use it for
//! structural / regression checks.
//!
//! `render` produces a PNG via the **CPU** backend, `vello_cpu` — core's
//! headless rasterizer (it also backs the fidelity gate). It draws the
//! rendering model the editor's WebGPU lane draws (Vello on both lanes,
//! one mapping from the display list), held to it page by page by the
//! parity gate, so it agrees with what users see to within that gate's
//! budget; it is not the GPU's own pixels.
//!
//! The asset fields and the two `register-*` commands are ADDITIVE: a
//! host that never sends them sees the protocol it always saw. They
//! exist because a session built on `CanvasOptions::default()` has no
//! fonts and no colour management, so it shapes no glyphs and converts
//! CMYK naively — the two things that made the editor and the headless
//! lane disagree. The registries seed shaping AT LOAD, so a
//! `register-*` sent after a `load` applies to the next one; the reply
//! says so rather than looking like it worked.
//!
//! `run-script` keeps the SHIPPED 2 s budget, deliberately: the docs
//! gate validates its corpus against that default, and raising it here
//! would let an example that times out in the editor pass the gate.
//! `paged script` is the batch lane with the larger budget.
//!
//! A malformed request or a command error yields `{"ok":false,"error":...}`
//! and the session stays alive (the host can recover / retry).

use std::io::{self, BufRead, Write};

use anyhow::{anyhow, bail, Context as _, Result};
use paged_canvas::PageId;
use serde::Deserialize;
use serde_json::{json, Value};

use paged_host::template::Filled;
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions, RenderOptions};
use paged_host_api::options::PdfOpenOptions;
use paged_host_api::{DocHandle, DocumentHost as _, NewDocument, SaveChoice};
use paged_jobs::fetch::FetchPolicy;

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "kebab-case")]
enum Request {
    #[serde(rename_all = "camelCase")]
    Load {
        path: String,
        /// Font files or directories, as `paged --fonts`. Additive to
        /// anything `register-font` already put in the registry.
        #[serde(default)]
        fonts: Vec<String>,
        /// `"Family[/Style]=path"`, as `paged --font-family`.
        #[serde(default)]
        font_family: Vec<String>,
        /// A profile file path, or a name resolved against the host's
        /// installed profiles.
        #[serde(default)]
        cmyk_profile: Option<String>,
        /// Fallback face for text that names a family nothing answers
        /// for. Core ships none, so a document that names no font at
        /// all — everything a script authors from blank — shapes zero
        /// glyphs without this.
        #[serde(default)]
        default_font: Option<String>,
        /// How a PDF opens as a document, as `paged.open`'s `pdf`.
        #[serde(default)]
        pdf: PdfOpenOptions,
    },
    #[serde(rename_all = "camelCase")]
    NewBlank {
        width: f32,
        height: f32,
        #[serde(default)]
        fonts: Vec<String>,
        #[serde(default)]
        font_family: Vec<String>,
        #[serde(default)]
        cmyk_profile: Option<String>,
        #[serde(default)]
        default_font: Option<String>,
    },
    /// Add one face to the registry. Takes effect on the NEXT `load` /
    /// `new-blank`: the registry seeds shaping at load, so registering
    /// after one cannot retroactively shape anything.
    RegisterFont {
        family: String,
        #[serde(default)]
        style: Option<String>,
        path: String,
    },
    /// Register a named ICC profile, same ordering rule.
    RegisterColorProfile {
        name: String,
        path: String,
    },
    /// Fill template fields (editor plan F7, engine ADR 1001): the session
    /// takes `role` (`filler` by default), no higher than the one it was
    /// started in, and applies `values` as one batch, checked against the
    /// template's policy. A value that does not fit its field answers
    /// `problems`; the engine's refusal answers `error`.
    Template {
        values: Vec<paged_canvas::template::TemplateFieldValue>,
        #[serde(default)]
        role: Option<paged_template::Role>,
    },
    RunScript {
        source: String,
    },
    Inspect,
    Pages,
    Digest,
    Describe,
    /// A page to the file `out`, in the format its name says (engine ADR
    /// 1534), with the options a script's render takes beside the page and
    /// the resolution.
    Render {
        page: Value,
        #[serde(default = "default_dpi")]
        dpi: f32,
        out: String,
        #[serde(default)]
        options: Option<RenderOptions>,
        /// Accepted so a host can ASK for the GPU backend and get a
        /// straight answer rather than CPU pixels labelled as GPU
        /// ones. Core's native vello-backend is a stub, so anything
        /// but "cpu" is refused rather than silently downgraded.
        #[serde(default)]
        backend: Option<String>,
    },
    Export {
        format: String,
        out: String,
        /// The host's PDF options, for `format:"pdf"`: what `paged export`
        /// and a script's export take. Absent = their defaults.
        #[serde(default)]
        options: Option<Box<paged_host::PdfExportOptions>>,
    },
    Quit,
}

/// 96 dpi ≈ on-screen thumbnail density; the agent's visual oracle does
/// not need print resolution. Hosts override per-`render`.
fn default_dpi() -> f32 {
    96.0
}

/// What the session's scripts reach beyond the document. `paged-run`, which
/// takes no arguments, gives them nothing.
#[derive(Debug, Clone, Default)]
pub struct SessionOptions {
    /// The folders, at their sandbox paths.
    pub mounts: Vec<Mount>,
    /// The origins a data apply may fetch pictures from.
    pub allow_origins: Vec<String>,
    /// The role its documents are worked on in; absent, an editor's.
    pub role: Option<paged_template::Role>,
}

/// Run the session until `quit` or EOF. `paged-run` and
/// `paged session` are both this function — one protocol, one
/// implementation, so the two can never answer differently.
pub fn run(options: SessionOptions) -> Result<()> {
    serve(Live::new(options)?, io::stdin().lock(), io::stdout())
}

/// The protocol over any pair of streams.
fn serve(mut live: Live, mut input: impl BufRead, mut stdout: impl Write) -> Result<()> {
    // Handshake: announce liveness + the engine protocol the host is
    // talking to, so a version mismatch surfaces immediately.
    emit(
        &mut stdout,
        &json!({
            "ok": true,
            "ready": true,
            "protocol": paged_canvas::channel::PROTOCOL_VERSION.0,
        }),
    )?;

    let mut line = Vec::new();
    loop {
        line.clear();
        if input.read_until(b'\n', &mut line)? == 0 {
            break;
        }
        // Read as bytes: a line that is not UTF-8 is one bad request, not
        // the end of the session.
        let line = line.trim_ascii();
        if line.is_empty() {
            continue;
        }
        let req: Request = match serde_json::from_slice(line) {
            Ok(req) => req,
            Err(e) => {
                emit(
                    &mut stdout,
                    &json!({"ok": false, "error": format!("bad request: {e}")}),
                )?;
                continue;
            }
        };
        if matches!(req, Request::Quit) {
            break;
        }
        let resp =
            // The whole chain: "read a.idml" alone does not say why.
            handle(&mut live, req)
                .unwrap_or_else(|e| json!({"ok": false, "error": format!("{e:#}")}));
        emit(&mut stdout, &resp)?;
    }
    Ok(())
}

/// Everything the loop holds between requests.
struct Live {
    app: App,
    /// The document the requests act on: the last one loaded or made.
    doc: Option<DocHandle>,
    /// Asset flags that arrived as their own `register-*` commands.
    /// Applied at the next load or blank document, which is exactly
    /// what those replies promise.
    pending: OpenOptions,
}

impl Live {
    fn new(options: SessionOptions) -> Result<Live> {
        let mut app = App::new(AppOptions {
            mounts: options.mounts,
            assets: OpenOptions::default(),
            notices: NoticeSink::Stderr,
            console: ConsoleSink::Stderr,
            profiles: Vec::new(),
        });
        app.set_fetch(Some(paged_jobs::fetch::within(
            FetchPolicy::from_flags(&options.allow_origins).map_err(|e| anyhow!(e))?,
        )));
        app.set_role(options.role.unwrap_or_default());
        Ok(Live {
            app,
            doc: None,
            // The protocol's fallback face is `defaultFont`, the caller's
            // to give (its docs say so): no bundled face stands in here.
            pending: OpenOptions {
                no_default_font: true,
                ..OpenOptions::default()
            },
        })
    }

    /// The document the requests act on.
    fn current(&self) -> Result<DocHandle> {
        self.doc.ok_or_else(|| anyhow!("no document loaded"))
    }

    fn model(&mut self) -> Result<&paged_canvas::CanvasModel> {
        let doc = self.current()?;
        Ok(self.app.session(doc)?.model()?)
    }

    /// `doc` is the document from now on, and the one before it is closed.
    fn take(&mut self, doc: DocHandle) -> Result<Vec<String>> {
        let before = self.doc.replace(doc);
        if let Some(before) = before.filter(|d| self.app.documents().contains(d)) {
            self.app.close_document(before, SaveChoice::Discard)?;
        }
        self.app.activate(Some(doc));
        Ok(self.model()?.page_ids().map(|p| p.0.clone()).collect())
    }

    /// The flags for this load: the ones that arrived as `register-*`
    /// commands, plus the ones on the request itself.
    fn options(
        &self,
        fonts: &[String],
        font_family: &[String],
        cmyk_profile: Option<&str>,
        default_font: Option<&str>,
    ) -> OpenOptions {
        let mut opts = self.pending.clone();
        opts.fonts
            .extend(fonts.iter().map(std::path::PathBuf::from));
        opts.font_family.extend(font_family.iter().cloned());
        if let Some(p) = default_font {
            opts.font = Some(p.into());
        }
        if let Some(p) = cmyk_profile {
            opts.cmyk_profile = Some(p.to_string());
        }
        opts
    }
}

/// Serialize one response object as a single NDJSON line and flush, so
/// the host reads a complete record per `readLine`.
fn emit(out: &mut impl Write, value: &Value) -> Result<()> {
    serde_json::to_writer(&mut *out, value)?;
    out.write_all(b"\n")?;
    out.flush()?;
    Ok(())
}

/// The verification oracle, in one place.
///
/// Per-page `DisplayList::digest()` is the GPU-faithful, backend-
/// agnostic signal — the same display list the WebGPU backend
/// rasterizes — so it is deterministic and free of CPU-vs-GPU drift.
/// `combined` folds the pages order-sensitively into one document-level
/// value; `stateHash` is the canonical pre-render scene hash, a second
/// and independent equality signal.
///
/// Shared by the NDJSON `{"cmd":"digest"}` and the `paged digest`
/// subcommand, so the two surfaces cannot answer the same question
/// differently — which two copies of a hash fold eventually always do.
pub fn digest_payload(session: &mut paged_host::DocSession) -> Result<Value> {
    session.show_web_frames()?;
    Ok(session.model()?.digest_report())
}

fn handle(live: &mut Live, req: Request) -> Result<Value> {
    match req {
        Request::Load {
            path,
            fonts,
            font_family,
            cmyk_profile,
            default_font,
            pdf,
        } => {
            let opts = OpenOptions {
                pdf,
                ..live.options(
                    &fonts,
                    &font_family,
                    cmyk_profile.as_deref(),
                    default_font.as_deref(),
                )
            };
            let doc = live.app.open_file(std::path::Path::new(&path), &opts)?;
            let page_ids = live.take(doc)?;
            Ok(json!({
                "ok": true,
                "loaded": path,
                "pageCount": page_ids.len(),
                "pageIds": page_ids,
            }))
        }
        Request::NewBlank {
            width,
            height,
            fonts,
            font_family,
            cmyk_profile,
            default_font,
        } => {
            let opts = live.options(
                &fonts,
                &font_family,
                cmyk_profile.as_deref(),
                default_font.as_deref(),
            );
            let spec = NewDocument {
                width_pt: width,
                height_pt: height,
                ..NewDocument::default()
            };
            let doc = live.app.create_document_with(&spec, &opts)?;
            let page_ids = live.take(doc)?;
            Ok(json!({
                "ok": true,
                "pageCount": page_ids.len(),
                "pageIds": page_ids,
            }))
        }
        Request::RegisterFont {
            family,
            style,
            path,
        } => {
            // Recorded as the `--font-family` spec a load would carry,
            // so ONE code path installs fonts. The reply already
            // promised "the next load"; this is that promise held by
            // construction rather than by a parallel registry.
            let spec = match &style {
                Some(st) => format!("{family}/{st}={path}"),
                None => format!("{family}={path}"),
            };
            std::fs::metadata(&path).with_context(|| format!("read font {path}"))?;
            live.pending.font_family.push(spec);
            Ok(json!({
                "ok": true,
                "family": family,
                "style": style,
                // Say the ordering rule in the reply rather than only in
                // the docs: a host that registers after loading gets an
                // unchanged document and no error, which is the one way
                // this can silently do nothing.
                "appliesTo": "the next load / new-blank",
            }))
        }
        Request::RegisterColorProfile { name, path } => {
            std::fs::metadata(&path).with_context(|| format!("read profile {path}"))?;
            live.pending.cmyk_profile = Some(path);
            Ok(json!({
                "ok": true,
                "name": name,
                "appliesTo": "the next load / new-blank",
            }))
        }
        Request::Template { values, role } => {
            let doc = live.current()?;
            let start = live.app.role();
            let role = match role {
                None => start.at_most(paged_template::Role::Filler),
                Some(role) if start.at_most(role) == role => role,
                Some(role) => bail!(
                    "a session started as {} fills no template as {}: --role is the most it can have",
                    json!(start),
                    json!(role)
                ),
            };
            Ok(
                match paged_host::template::fill_as(live.app.session(doc)?, values, role)? {
                    Filled::Applied => json!({ "ok": true }),
                    Filled::Refused(problems) => json!({ "ok": false, "problems": problems }),
                    Filled::Failed(error) => json!({ "ok": false, "error": error }),
                },
            )
        }
        Request::RunScript { source } => {
            // Every write inside `source` funnels through the `paged.*`
            // bridge → `apply_mutation`; budgets (loop/recursion/stack/
            // 2s wall-clock) are the editor's, kept deliberately so a
            // docs example that passes here cannot hang the REPL.
            live.app.activate(live.doc);
            let result = live
                .app
                .run_script(&source, paged_script::ScriptBudget::default());
            // A script that closed the document leaves the one it made
            // active, if any.
            if !live.doc.is_some_and(|d| live.app.documents().contains(&d)) {
                live.doc = live.app.active();
            }
            Ok(json!({ "ok": result.error.is_none(), "result": result }))
        }
        Request::Describe => {
            // The capability catalog for a consumer/LLM: host fns, the id
            // grammar, the settable property paths, and the constraints —
            // generated from the engine's own definitions (no loaded doc
            // needed). `protocol` lets a consumer detect a stale catalog.
            Ok(json!({
                "ok": true,
                "protocol": paged_canvas::channel::PROTOCOL_VERSION.0,
                "catalog": paged_script::api_catalog(),
            }))
        }
        Request::Inspect => {
            let m = live.model()?;
            Ok(json!({
                "ok": true,
                "meta": m.document_meta(),
                "pages": m.pages(),
                "sceneTree": m.scene_tree(),
            }))
        }
        Request::Pages => {
            let m = live.model()?;
            Ok(json!({ "ok": true, "pages": m.pages() }))
        }
        Request::Digest => {
            let doc = live.current()?;
            let mut payload = digest_payload(live.app.session(doc)?)?;
            payload["ok"] = json!(true);
            Ok(payload)
        }
        Request::Render {
            page,
            dpi,
            out,
            options,
            backend,
        } => {
            // Refuse rather than downgrade: answering a `"vello"` (GPU)
            // request with CPU pixels would report a GPU render that never
            // happened. `"tiny-skia"` is the CPU lane's former name, still
            // accepted.
            if let Some(b) = backend.as_deref() {
                if !matches!(b, "cpu" | "vello_cpu" | "tiny-skia") {
                    return Err(anyhow!(
                        "backend '{b}' is not available headlessly: core's \
                         headless rasterizer is the CPU one, vello_cpu (it also \
                         backs the fidelity gate). Omit `backend`, or pass \"cpu\"."
                    ));
                }
            }
            let doc = live.current()?;
            let page_id = resolve_page(live.model()?, &page)?;
            let options = RenderOptions {
                page: Some(page_id.0.clone()),
                dpi,
                ..options.unwrap_or_default()
            };
            let mut size = (0, 0);
            live.app
                .render_file(doc, std::path::Path::new(&out), &options, |page| {
                    size = (page.width_px, page.height_px);
                })?;
            Ok(json!({
                "ok": true,
                "out": out,
                "pageId": page_id.0,
                "widthPx": size.0,
                "heightPx": size.1,
            }))
        }
        Request::Export {
            format,
            out,
            options,
        } => {
            let kind = paged_host::ExportFormat::parse(&format).ok_or_else(|| {
                let names = paged_host::ExportFormat::names();
                anyhow!("unsupported export format '{format}' ({names})")
            })?;
            if options.is_some() && kind != paged_host::ExportFormat::Pdf {
                return Err(anyhow!("`options` are a PDF's: the format is {format}"));
            }
            let doc = live.current()?;
            let bytes = live.app.export_file(
                doc,
                std::path::Path::new(&out),
                kind,
                &options.unwrap_or_default(),
            )?;
            Ok(json!({ "ok": true, "out": out, "format": format, "bytes": bytes }))
        }
        Request::Quit => unreachable!("quit is handled in the main loop"),
    }
}

/// Resolve a `render`/page reference that is either a zero-based page
/// index (JSON number, or a numeric string) or a literal page id.
fn resolve_page(model: &paged_canvas::CanvasModel, page: &Value) -> Result<PageId> {
    let ids: Vec<PageId> = model.page_ids().cloned().collect();
    let by_index = |i: usize| {
        ids.get(i)
            .cloned()
            .ok_or_else(|| anyhow!("page index {i} out of range (0..{})", ids.len()))
    };
    match page {
        Value::Number(n) => {
            let i = n
                .as_u64()
                .ok_or_else(|| anyhow!("page index must be a non-negative integer"))?;
            by_index(i as usize)
        }
        Value::String(s) => {
            if let Ok(i) = s.parse::<usize>() {
                by_index(i)
            } else {
                let pid = PageId(s.clone());
                if model.page(&pid).is_some() {
                    Ok(pid)
                } else {
                    Err(anyhow!("no page with id '{s}'"))
                }
            }
        }
        _ => Err(anyhow!(
            "`page` must be an index (number) or a page-id string"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answers(input: &[u8]) -> Vec<Value> {
        let mut out = Vec::new();
        let live = Live::new(SessionOptions::default()).expect("a session");
        serve(live, input, &mut out).expect("the session ends with its input");
        out.split(|b| *b == b'\n')
            .filter(|l| !l.is_empty())
            .map(|l| serde_json::from_slice(l).unwrap())
            .collect()
    }

    #[test]
    fn a_line_that_is_not_utf_8_is_one_bad_request() {
        let mut input = b"{\"cmd\":\"describe\",\"x\":\"\xff\xfe\"}\n\xff\n".to_vec();
        input.extend_from_slice(b"{\"cmd\":\"describe\"}\r\n");
        let answers = answers(&input);
        assert_eq!(answers.len(), 4, "the greeting and an answer each");
        for bad in &answers[1..3] {
            assert_eq!(bad["ok"], false);
            let error = bad["error"].as_str().unwrap();
            assert!(error.starts_with("bad request: "), "{error}");
        }
        assert_eq!(answers[3]["ok"], true);
    }

    #[test]
    fn an_error_says_its_cause() {
        let missing = answers(b"{\"cmd\":\"load\",\"path\":\"/nowhere/a.idml\"}\n");
        let error = missing[1]["error"].as_str().unwrap();
        assert!(error.starts_with("read /nowhere/a.idml: "), "{error}");
    }
}
