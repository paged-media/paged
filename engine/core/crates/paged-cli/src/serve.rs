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
//! `POST /run` with JSON `{file, template?, script?, render?: {page, dpi?},
//! export?, cmykProfile?}`: `file` is the `.paged` (or `.idml`) as base64;
//! the engine loads it, fills the template's fields, runs the script,
//! renders a page (1-based) and/or exports, and
//! answers `{output, error, png?, file?, format?, files?}` with bytes as
//! base64. `GET /healthz` answers `ok`. Nothing else is served, and nothing
//! is kept between calls. Every answer closes its connection, as the
//! service always did, so a caller that reads to the end of the stream
//! keeps working.
//!
//! `export` is `true` (the `.paged`, as before), a format (`"paged"`,
//! `"pdf"`, `"idml"`), an object `{format, pdf?}` whose `pdf` is the PDF
//! options as the session protocol spells them (`standard: "pdfx4"`,
//! `pageFrom`, `outputIntentProfile`, …), or an array of those. One export
//! answers `file` + `format`; an array answers `files: [{format, file}]` in
//! order. A PDF/X export needs a CMYK output profile: the server's
//! `--cmyk-profile`, or the call's own `cmykProfile` (an ICC file as
//! base64), which wins for that call. Either must be an ICC profile whose
//! data colour space is CMYK: a call whose `cmykProfile` is not (empty,
//! not base64, an RGB profile) is answered 400 with a JSON error, and a
//! server whose `--cmyk-profile` is not refuses to start.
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
//! Concurrency: `--workers` instances of the server's pool (default: the
//! machine's parallelism) each answer one call at a time, and every call
//! gets its own engine session and scratch directory, so concurrent calls
//! share nothing. Calls beyond the workers wait in a queue of `--queue`
//! (default 64); a call that finds the queue full is answered 503 at once,
//! so a caller can back off instead of hanging. A call that panics inside
//! the engine is answered 500 and the instance answers the next one.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Context as _, Result};
use base64::Engine as _;
use paged_serve::{
    CallError, Config, ConnectionCtx, Pool, PoolConfig, Rejection, Request, Response, Routes,
    Server, Service,
};
use serde_json::{json, Value};

use paged_canvas::channel::ExportPdfWireOptions;
use paged_canvas::template::TemplateFieldValue;
use paged_host::template::Filled;
use paged_host::{
    App, AppOptions, ConsoleSink, ExportFormat, Mount, NoticeSink, OpenOptions, OpenOptionsExt,
    RenderOptions,
};
use paged_host_api::VPath;
use paged_script::ScriptBudget;

use crate::options::DocumentOptions;

/// Calls carry whole documents; anything larger is refused.
const BODY_MAX: usize = 256 * 1024 * 1024;

/// How long the server waits on a silent caller before dropping it.
const READ_TIMEOUT: Duration = Duration::from_secs(60);

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// A JSON answer that closes its connection.
fn json_response(status: u16, body: &Value) -> Response {
    Response::with_body(status, "application/json", body.to_string()).closing()
}

/// One export a call asks for: the format and, for PDF, its options.
struct ExportAsk {
    format: String,
    pdf: Option<Value>,
}

fn export_ask(v: &Value) -> Result<ExportAsk> {
    let ask = match v {
        Value::Bool(true) => ExportAsk {
            format: "paged".into(),
            pdf: None,
        },
        Value::String(f) => ExportAsk {
            format: f.clone(),
            pdf: None,
        },
        Value::Object(o) => ExportAsk {
            format: o
                .get("format")
                .and_then(Value::as_str)
                .unwrap_or("paged")
                .to_string(),
            pdf: o.get("pdf").filter(|p| !p.is_null()).cloned(),
        },
        other => {
            return Err(anyhow!(
                "`export` is true, a format, {{format, pdf?}} or an array of those — not {other}"
            ))
        }
    };
    if !matches!(ask.format.as_str(), "paged" | "pdf" | "idml") {
        return Err(anyhow!(
            "`export` format \"{}\" is not paged | pdf | idml",
            ask.format
        ));
    }
    if ask.pdf.is_some() && ask.format != "pdf" {
        return Err(anyhow!("`export.pdf` options need format \"pdf\""));
    }
    Ok(ask)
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
pub fn run_call(assets: &OpenOptions, call: &Value) -> Result<Value> {
    let scratch = std::env::temp_dir().join(format!(
        "paged-engine-{}-{}",
        std::process::id(),
        call_suffix()
    ));
    std::fs::create_dir_all(&scratch)?;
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
        let ext = if bytes.starts_with(b"PK") {
            "paged"
        } else {
            "idml"
        };
        let input = scratch.join(format!("in.{ext}"));
        std::fs::write(&input, bytes)?;
        // The call's own CMYK profile wins over the server's for this call.
        let mut call_assets = assets.clone();
        if let Some(icc) = call.get("cmykProfile").filter(|v| !v.is_null()) {
            let icc = icc
                .as_str()
                .ok_or_else(|| BadCall("`cmykProfile` is an ICC profile as base64".into()))?;
            let path = scratch.join("output.icc");
            std::fs::write(&path, call_cmyk_profile(icc)?)?;
            call_assets.cmyk_profile = Some(path.to_string_lossy().into_owned());
        }
        let mut app = App::new(AppOptions {
            mounts: vec![Mount {
                at: VPath::root(),
                dir: scratch.clone(),
                writable: true,
            }],
            assets: call_assets,
            notices: NoticeSink::Stderr,
            console: ConsoleSink::Discard,
        });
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
        if let Some(source) = call["script"].as_str() {
            // The editor's budgets, as the session's scripts always ran.
            let result = app.run_script(source, ScriptBudget::default());
            out["output"] = json!(result.output);
            out["error"] = json!(result.error);
        }
        if let Some(render) = call.get("render").filter(|r| r.is_object()) {
            let page = render["page"].as_u64().unwrap_or(1).max(1);
            let png = scratch.join("page.png");
            let options = RenderOptions {
                page: Some(page.to_string()),
                all: false,
                dpi: render["dpi"].as_f64().unwrap_or(96.0) as f32,
            };
            app.render_file(doc, &png, &options, |_| {})?;
            out["png"] = json!(b64().encode(std::fs::read(&png)?));
        }
        let mut files = Vec::new();
        for ask in &asks {
            let format = ExportFormat::parse(&ask.format)
                .ok_or_else(|| anyhow!("`export` format \"{}\"", ask.format))?;
            let pdf: ExportPdfWireOptions = match &ask.pdf {
                Some(pdf) => serde_json::from_value(pdf.clone())
                    .context("`options` is not ExportPdfWireOptions")
                    .with_context(|| format!("export {}", ask.format))?,
                None => ExportPdfWireOptions::default(),
            };
            let bytes = paged_host::export::export_wire(app.session(doc)?, format, pdf)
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
        Ok(out)
    })();
    result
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

/// What answers one call: [`run_call`], or a test's stand-in.
pub type Runner = fn(&OpenOptions, &Value) -> Result<Value>;

/// How the server spreads calls: `workers` instances, each answering one
/// call at a time with its own engine session, behind a queue of `queue`
/// calls.
#[derive(Debug, Clone, Copy)]
pub struct Concurrency {
    pub workers: usize,
    pub queue: usize,
}

impl Concurrency {
    /// `workers` absent: one per core the machine reports.
    pub fn new(workers: Option<usize>, queue: usize) -> Concurrency {
        let workers = workers
            .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get()))
            .max(1);
        Concurrency { workers, queue }
    }
}

/// paged's HTTP API as a service of the server: `POST /run` and
/// `GET /healthz`.
pub struct RunService {
    /// Stateless instances: every call opens its own engine session.
    pool: Pool<()>,
    assets: Arc<OpenOptions>,
    run: Runner,
}

impl RunService {
    /// The service over `conc.workers` instances, each call answered by
    /// `run` with the server's `assets`.
    pub fn start(assets: OpenOptions, conc: Concurrency, run: Runner) -> Result<RunService> {
        let pool = Pool::start(
            PoolConfig {
                name: "paged-engine".into(),
                instances: conc.workers,
                queue: conc.queue,
            },
            || Ok(()),
        )
        .map_err(|e| anyhow!(e))?;
        Ok(RunService {
            pool,
            assets: Arc::new(assets),
            run,
        })
    }

    fn run(&self, body: &[u8]) -> Response {
        // CLI-9: a body that is not JSON is the caller's error, said as one
        // (400 with a JSON error body), not a dropped connection.
        let call: Value = match serde_json::from_slice(body) {
            Ok(call) => call,
            Err(e) => {
                return json_response(
                    400,
                    &json!({ "error": format!("the request body is not JSON: {e}") }),
                )
            }
        };
        let (assets, run) = (self.assets.clone(), self.run);
        match self.pool.call(move |_: &mut ()| run(&assets, &call)) {
            Ok(Ok(out)) => json_response(200, &out),
            Ok(Err(e)) => {
                if let Some(TemplateRefused(r)) = e.downcast_ref::<TemplateRefused>() {
                    let mut body = json!({ "error": "the template refused the values" });
                    if let Some(p) = r.get("problems") {
                        body["problems"] = p.clone();
                    }
                    if let Some(err) = r.get("error") {
                        body["refusal"] = err.clone();
                    }
                    return json_response(422, &body);
                }
                let status = if e.is::<BadCall>() { 400 } else { 422 };
                json_response(status, &json!({ "error": format!("{e:#}") }))
            }
            // The server's log names it; the caller is told only that the
            // engine failed, not what its internals said. Every call has its
            // own engine session and scratch directory, so nothing the panic
            // left half-done is seen by the next call.
            Err(CallError::Panicked(why)) => {
                eprintln!("engine call panicked: {why}");
                json_response(
                    500,
                    &json!({ "error": "the engine failed on this call (an internal error)" }),
                )
            }
            Err(CallError::Busy) => json_response(
                503,
                &json!({ "error": "every engine worker is busy and the queue is full; retry later" }),
            ),
            Err(CallError::Stopped) => {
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
}

pub fn run(port: u16, bind: &str, assets: DocumentOptions, conc: Concurrency) -> Result<()> {
    // The flags every call's engine opens with are checked once, here:
    // a bad profile or an unreadable fallback face is the operator's
    // error, and a server that starts with one fails every call.
    let assets = assets.host();
    assets.check_cmyk_profile()?;
    assets.fallback_font()?;
    let service = RunService::start(assets, conc, run_call)?;
    let server = Server::new(Config {
        header_timeout: READ_TIMEOUT,
        body_timeout: READ_TIMEOUT,
        ..Config::default()
    })
    .listen((bind, port), Routes::new().fallback(Arc::new(service)))
    .with_context(|| format!("binding {bind}:{port}"))?
    .start()?;
    eprintln!("paged engine on {bind}:{port}");
    eprintln!("{} worker(s), queue {}", conc.workers, conc.queue);
    server.join();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assets() -> OpenOptions {
        OpenOptions {
            no_default_font: true,
            ..OpenOptions::default()
        }
    }

    /// Stands in for the engine: panics when the call says so.
    fn runner(_: &OpenOptions, call: &Value) -> Result<Value> {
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
        let service = RunService::start(assets(), Concurrency::new(Some(1), 8), runner).unwrap();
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
        let service = RunService::start(assets(), Concurrency::new(Some(1), 8), runner).unwrap();
        let answer = service.reject(&Rejection::TooLarge { limit: BODY_MAX });
        assert_eq!(answer.status, 413);
        assert_eq!(answer.body, br#"{"error":"the document is too large"}"#);
    }
}
