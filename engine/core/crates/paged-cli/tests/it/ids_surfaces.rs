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

//! Engine ADR 1327 — the InDesign Server surfaces the `paged` binary
//! assembles, held to the adapter's conformance: the fifteen cases of
//! `corpus/ids-scripts` replayed over SOAP (the adapter's service on
//! `paged-serve`, in process, through a real HTTP request) and over
//! `paged ids run` (the binary), each against the ratchet the adapter
//! holds (`docs/reference/ids-conformance.json`); and one job — open the
//! template, set the headline, export page 1 as PDF — run over SOAP,
//! `paged ids run`, `paged serve`'s HTTP API and `paged script` (paged's own
//! script, the same job through paged's own object model), which must give
//! the same text and byte-identical PDFs: every surface reaches the same
//! host functions.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use paged_compat_ids_dom::server::ServerSettings;
use paged_compat_ids_dom::{IdsError, IdsValue};
use paged_compat_ids_soap::flags::{parse, Parsed};
use paged_compat_ids_soap::{worker, Logs, Started};
use paged_fmt::xml::escape_text;
use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::{
    CanvasModel, ConsoleChannel, DocHandle, DocumentHost, DocumentInfo, ExportProfile,
    ExportReport, ExportRequest, FontInfo, HostError, HostInfo, HostState, NewDocument,
    PackageOptions, PlaceOptions, ProfileKind, RenderOptions, SandboxFs, SaveChoice,
    TemplateFieldValue, VPath,
};
use paged_serve::{InstanceInfo, Isolation};
use serde_json::{json, Value};

use crate::ids_harness::case::{files, Case, Kind, WORK};
use crate::ids_harness::runner::{
    normalize, shim_error, shim_type, shim_value, Exported, Observation, Runner, SANDBOX_WORK,
};
use crate::ids_harness::{case, engine, public_cases, ratchet, replay};

/// The fonts a case names, as files.
fn fonts(case: &Case) -> Vec<PathBuf> {
    case.config
        .fonts
        .iter()
        .map(|f| {
            if f.contains('/') {
                case.dir.join(f)
            } else {
                engine().join("corpus/fonts").join(f)
            }
        })
        .collect()
}

/// An application host as `paged ids serve` gives its instance: paged's
/// `App`, its sandbox the folder `root`, the documents opened with `fonts`.
pub(crate) fn app(root: &Path, fonts: Vec<PathBuf>) -> App {
    App::new(AppOptions {
        mounts: vec![Mount {
            at: VPath::root(),
            dir: root.to_path_buf(),
            writable: true,
        }],
        assets: OpenOptions {
            fonts,
            ..OpenOptions::default()
        },
        notices: NoticeSink::Keep,
        console: ConsoleSink::Discard,
        profiles: Vec::new(),
    })
}

/// The instance's host with its console kept where the test reads it:
/// InDesign Server's console is the server's, not the SOAP answer's.
pub(crate) struct Console {
    pub(crate) app: App,
    pub(crate) lines: Arc<Mutex<Vec<String>>>,
}

impl DocumentHost for Console {
    fn documents(&self) -> Vec<DocHandle> {
        self.app.documents()
    }
    fn open(
        &mut self,
        path: &VPath,
        options: &paged_host_api::OpenOptions,
    ) -> Result<DocHandle, HostError> {
        self.app.open(path, options)
    }
    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError> {
        self.app.create(spec)
    }
    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError> {
        self.app.model(doc)
    }
    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError> {
        self.app.info(doc)
    }
    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError> {
        self.app.save(doc, to, copy)
    }
    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError> {
        self.app.close(doc, choice)
    }
    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> Result<ExportReport, HostError> {
        self.app.export(doc, request)
    }
    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError> {
        self.app.asset(path)
    }
    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile> {
        self.app.export_profiles(kind)
    }
    fn fonts(&self) -> Vec<FontInfo> {
        self.app.fonts()
    }
    fn fs(&mut self) -> &mut dyn SandboxFs {
        self.app.fs()
    }
    fn console(&mut self, _: ConsoleChannel, line: &str) {
        self.lines.lock().unwrap().push(line.to_string());
    }
    fn state(&mut self) -> &mut HostState {
        self.app.state()
    }
    fn host_info(&self) -> HostInfo {
        self.app.host_info()
    }
    fn now_ms(&self) -> f64 {
        self.app.now_ms()
    }
    fn unix_ms(&self) -> f64 {
        self.app.unix_ms()
    }
    fn render(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &RenderOptions,
    ) -> Result<ExportReport, HostError> {
        self.app.render(doc, to, options)
    }
    fn package(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &PackageOptions,
    ) -> Result<Value, HostError> {
        self.app.package(doc, to, options)
    }
    fn place(
        &mut self,
        doc: DocHandle,
        frame: &str,
        file: &VPath,
        options: &PlaceOptions,
    ) -> Result<Value, HostError> {
        self.app.place(doc, frame, file, options)
    }
    fn read(&mut self, doc: DocHandle, request: &Value) -> Result<String, HostError> {
        self.app.read(doc, request)
    }
    fn fill_template(
        &mut self,
        doc: DocHandle,
        values: &[TemplateFieldValue],
    ) -> Result<(), HostError> {
        self.app.fill_template(doc, values)
    }
    fn links(&mut self, doc: DocHandle) -> Result<Vec<paged_host_api::LinkInfo>, HostError> {
        self.app.links(doc)
    }
    fn relink(
        &mut self,
        doc: DocHandle,
        link: &str,
        file: &VPath,
    ) -> Result<paged_host_api::LinkInfo, HostError> {
        self.app.relink(doc, link, file)
    }
    fn update_link(
        &mut self,
        doc: DocHandle,
        link: &str,
    ) -> Result<paged_host_api::LinkInfo, HostError> {
        self.app.update_link(doc, link)
    }
    fn embed_link(
        &mut self,
        doc: DocHandle,
        link: &str,
    ) -> Result<paged_host_api::LinkInfo, HostError> {
        self.app.embed_link(doc, link)
    }
    fn document_fonts(
        &mut self,
        doc: DocHandle,
    ) -> Result<Vec<paged_host_api::DocumentFont>, HostError> {
        self.app.document_fonts(doc)
    }
    fn import_xml(
        &mut self,
        doc: DocHandle,
        source: &paged_host_api::XmlSource,
        options: &paged_host_api::XmlImportOptions,
    ) -> Result<Value, HostError> {
        self.app.import_xml(doc, source, options)
    }
    fn evaluate_xpath(
        &mut self,
        doc: DocHandle,
        expression: &str,
        context: Option<&str>,
    ) -> Result<Vec<paged_host_api::XPathHit>, HostError> {
        self.app.evaluate_xpath(doc, expression, context)
    }
}

// ---------------------------------------------------------------- SOAP

/// `paged ids serve`'s server in process, on a free port, its one instance
/// on a thread (`--isolation thread`), its host made by `factory`.
pub(crate) fn soap_server(factory: impl Fn() -> Console + Send + Sync + 'static) -> Started {
    let args: Vec<String> = ["-port", "0", "--isolation", "thread"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let Ok(Parsed::Serve(flags)) = parse(&args) else {
        panic!("the flags parse")
    };
    let budget = paged_compat_ids_soap::budget(&flags);
    paged_compat_ids_soap::start(
        &flags,
        Isolation::Thread(Arc::new(move |_: &InstanceInfo| {
            let host = Box::new(factory()) as paged_compat_ids_soap::Host;
            Ok(worker::worker(
                host,
                ServerSettings::default(),
                &[],
                budget,
                &mut |_| {},
            ))
        })),
        Logs::default(),
    )
    .expect("the SOAP server starts")
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let end = rest[at..].find(';').map_or(rest.len(), |e| at + e);
        let entity = &rest[at + 1..end];
        let ch = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            e if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16)
                .ok()
                .and_then(char::from_u32),
            e if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => out.push(c),
            None => out.push_str(&rest[at..=end.min(rest.len() - 1)]),
        }
        rest = &rest[(end + 1).min(rest.len())..];
    }
    out.push_str(rest);
    out
}

/// A `RunScript` envelope: the script by its sandbox path, its arguments.
pub(crate) fn run_script(file: &str, language: &str, args: &[(String, String)]) -> String {
    let args: String = args
        .iter()
        .map(|(n, v)| {
            format!(
                "<scriptArgs><name>{}</name><value>{}</value></scriptArgs>",
                escape_text(n),
                escape_text(v)
            )
        })
        .collect();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/"><SOAP-ENV:Body><IDSP:RunScript><runScriptParameters><scriptLanguage>{language}</scriptLanguage><scriptFile>{}</scriptFile>{args}</runScriptParameters></IDSP:RunScript></SOAP-ENV:Body></SOAP-ENV:Envelope>"#,
        escape_text(file)
    )
}

/// POST `xml` to the server and answer the response's body.
pub(crate) fn post(addr: SocketAddr, xml: &str) -> String {
    let mut w = TcpStream::connect(addr).expect("connect");
    w.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
    write!(
        w,
        "POST /service HTTP/1.1\r\nhost: localhost\r\ncontent-type: text/xml; charset=utf-8\r\nsoapaction: \"\"\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{xml}",
        xml.len()
    )
    .unwrap();
    let mut r = BufReader::new(w);
    let mut status = String::new();
    r.read_line(&mut status).unwrap();
    assert!(status.contains(" 200 "), "{status}");
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        r.read_line(&mut h).unwrap();
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                len = v.trim().parse().unwrap();
            }
        }
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).unwrap();
    String::from_utf8(body).unwrap()
}

/// The text of the first `<tag>…</tag>`.
fn element<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&format!("</{tag}>"))? + start;
    Some(&xml[start..end])
}

/// One `<data xsi:type="…">…</data>` at the start of `xml`: its value and
/// what follows it.
fn data(xml: &str) -> (IdsValue, &str) {
    let xml = xml.trim_start();
    let head_end = xml.find('>').expect("a data element");
    let head = &xml[..head_end];
    let ty = head
        .split("xsi:type=\"")
        .nth(1)
        .and_then(|t| t.split('"').next())
        .unwrap_or("");
    let mut rest = &xml[head_end + 1..];
    if ty == "IDSP:List" {
        let mut items = Vec::new();
        while let Some(inner) = rest.trim_start().strip_prefix("<item>") {
            // An item with no data: `null` or `undefined`.
            if inner.trim_start().starts_with("</item>") {
                items.push(IdsValue::Null);
                rest = inner.trim_start().strip_prefix("</item>").expect("</item>");
                continue;
            }
            let (v, after) = data(inner);
            items.push(v);
            rest = after.trim_start().strip_prefix("</item>").expect("</item>");
        }
        let rest = rest.trim_start().strip_prefix("</data>").expect("</data>");
        return (IdsValue::List(items), rest);
    }
    let end = rest.find("</data>").expect("</data>");
    let text = unescape(&rest[..end]);
    rest = &rest[end + "</data>".len()..];
    let value = match ty {
        "xsd:boolean" => IdsValue::Bool(text == "true"),
        "xsd:long" => IdsValue::Int(text.parse().unwrap()),
        "xsd:double" => IdsValue::Double(text.parse().unwrap_or(f64::NAN)),
        "IDSP:Object" => IdsValue::Object {
            specifier: element(&text, "specifierData")
                .map(unescape)
                .unwrap_or_default(),
            class: element(&text, "objectType")
                .map(unescape)
                .unwrap_or_default(),
        },
        _ => IdsValue::String(text),
    };
    (value, rest)
}

/// A `RunScriptResponse`: the error number and string, the typed result.
pub(crate) fn response(body: &str) -> (i32, Option<String>, IdsValue) {
    let number = element(body, "errorNumber")
        .and_then(|n| n.parse().ok())
        .unwrap_or(-1);
    let string = element(body, "errorString").map(unescape);
    let result = element(body, "scriptResult").map_or(IdsValue::Undefined, |x| data(x).0);
    (number, string, result)
}

/// The files of a job's folder before a run, with their bytes.
type Snapshot = Vec<(String, Vec<u8>)>;

/// Lay a case out in a fresh folder: the job's folder at `/ids-work`, the
/// state dump beside it.
fn layout(case: &Case, dump: &Path) -> Result<(tempfile::TempDir, Snapshot), String> {
    let root = tempfile::tempdir().map_err(|e| e.to_string())?;
    let work = root.path().join(SANDBOX_WORK.trim_start_matches('/'));
    case.layout(&work)?;
    std::fs::copy(dump, root.path().join("dump-state.jsx")).map_err(|e| e.to_string())?;
    let before = files(&work, None)
        .into_iter()
        .map(|f| {
            let bytes = std::fs::read(work.join(&f)).unwrap_or_default();
            (f, bytes)
        })
        .collect();
    Ok((root, before))
}

/// The files the run made or changed in the job's folder.
fn exported(root: &Path, before: &Snapshot) -> Result<Vec<Exported>, String> {
    let work = root.join(SANDBOX_WORK.trim_start_matches('/'));
    let mut out = Vec::new();
    for f in files(&work, None) {
        let bytes = std::fs::read(work.join(&f)).map_err(|e| e.to_string())?;
        if before.iter().any(|(p, b)| *p == f && *b == bytes) {
            continue;
        }
        out.push(Exported { path: f, bytes });
    }
    Ok(out)
}

fn state_of(dump: &IdsValue, number: i32) -> Result<Value, String> {
    match dump {
        IdsValue::String(text) if number == 0 => {
            serde_json::from_str(text).map_err(|e| format!("the state dump: {e}"))
        }
        _ => Ok(json!({ "error": number })),
    }
}

fn language(case: &Case) -> &'static str {
    match case.config.kind {
        Kind::Extendscript => "javascript",
        Kind::Uxp => "uxpscript",
    }
}

/// The cases over SOAP: a server per case (a fresh instance), the script
/// and then the state dump as two `RunScript` calls of its instance.
struct SoapRunner;

impl Runner for SoapRunner {
    fn name(&self) -> &'static str {
        "soap"
    }

    fn run(&mut self, case: &Case, dump: &Path) -> Result<Observation, String> {
        let (root, before) = layout(case, dump)?;
        let lines = Arc::new(Mutex::new(Vec::new()));
        let (dir, fonts, kept) = (root.path().to_path_buf(), fonts(case), lines.clone());
        let server = soap_server(move || Console {
            app: app(&dir, fonts.clone()),
            lines: kept.clone(),
        });
        let addr = server.soap[0];
        let script = format!("{SANDBOX_WORK}/{}", case.config.script);
        let body = post(
            addr,
            &run_script(&script, language(case), &case.args(SANDBOX_WORK)),
        );
        let (number, string, result) = response(&body);
        let console: String = lines
            .lock()
            .unwrap()
            .drain(..)
            .map(|l| format!("{l}\n"))
            .collect();
        let (dump_number, _, dump_value) = response(&post(
            addr,
            &run_script("/dump-state.jsx", "javascript", &[]),
        ));
        server.server.shutdown();
        let error = (number != 0).then(|| json!({ "number": number, "message": string }));
        Ok(Observation {
            result: normalize(shim_value(&result), SANDBOX_WORK),
            result_type: shim_type(&result),
            console: console.replace(SANDBOX_WORK, WORK),
            error: error.map(|e| normalize(e, SANDBOX_WORK)),
            state: Some(normalize(state_of(&dump_value, dump_number)?, SANDBOX_WORK)),
            exports: exported(root.path(), &before)?,
            // InDesign Server's answer carries the number and the string.
            error_fields: Some(vec!["number", "message"]),
        })
    }
}

/// The cases over `paged ids run`: the script, then the state dump with
/// `--then`, in the job's folder, the case's fonts named.
struct CliRunner;

impl Runner for CliRunner {
    fn name(&self) -> &'static str {
        "paged ids run"
    }

    fn run(&mut self, case: &Case, dump: &Path) -> Result<Observation, String> {
        let (root, before) = layout(case, dump)?;
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_paged"));
        cmd.current_dir(root.path())
            .args(["ids", "run"])
            .arg(format!(
                "{}/{}",
                SANDBOX_WORK.trim_start_matches('/'),
                case.config.script
            ))
            .args([
                "--then",
                "dump-state.jsx",
                "--json",
                "--lang",
                language(case),
            ]);
        for (n, v) in case.args(SANDBOX_WORK) {
            cmd.arg("--arg").arg(format!("{n}={v}"));
        }
        for f in fonts(case) {
            cmd.arg("--fonts").arg(f);
        }
        let out = cmd.output().map_err(|e| e.to_string())?;
        let json: Value = serde_json::from_slice(&out.stdout).map_err(|e| {
            format!(
                "paged ids run: {e}: {}",
                String::from_utf8_lossy(&out.stderr)
            )
        })?;
        let value = |v: &Value| -> IdsValue {
            serde_json::from_value(v.clone()).unwrap_or(IdsValue::Undefined)
        };
        let result = value(&json["scriptResult"]);
        let console: String = json["console"]
            .as_array()
            .map(|lines| {
                lines
                    .iter()
                    .map(|l| format!("{}\n", l["text"].as_str().unwrap_or("")))
                    .collect()
            })
            .unwrap_or_default();
        let error = serde_json::from_value::<Option<IdsError>>(json["error"].clone())
            .map_err(|e| e.to_string())?;
        let then = &json["then"][0];
        let dump_number = then["errorNumber"].as_i64().unwrap_or(-1) as i32;
        Ok(Observation {
            result: normalize(shim_value(&result), SANDBOX_WORK),
            result_type: shim_type(&result),
            console: console.replace(SANDBOX_WORK, WORK),
            error: error.map(|e| normalize(shim_error(&e), SANDBOX_WORK)),
            state: Some(normalize(
                state_of(&value(&then["scriptResult"]), dump_number)?,
                SANDBOX_WORK,
            )),
            exports: exported(root.path(), &before)?,
            error_fields: None,
        })
    }
}

/// Replay the public cases through `runner` and hold them to the ratchet
/// the adapter holds: every surface answers what the adapter answers.
fn hold(runner: &mut dyn Runner) {
    let cases = case::load_cases(&public_cases()).expect("the cases load");
    let (problems, verdicts) = replay(&cases, runner);
    println!("{}\n{}", runner.name(), ratchet::table(&verdicts));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
    let path = engine().join("docs/reference/ids-conformance.json");
    let problems = ratchet::check(&path, &verdicts);
    assert!(
        problems.is_empty(),
        "{} does not answer what the adapter answers:\n{}",
        runner.name(),
        problems.join("\n")
    );
}

#[test]
fn the_cases_answer_over_soap_as_the_adapter_does() {
    hold(&mut SoapRunner);
}

#[test]
fn the_cases_answer_over_paged_ids_run_as_the_adapter_does() {
    hold(&mut CliRunner);
}

// ------------------------------------------------------------- one job

const HEADLINE: &str = "Quarterly Report 2026";

/// The job in ExtendScript, as an InDesign Server client sends it.
const JOB_JSX: &str = r#"var doc = app.open(File("/in/basic.idml"), false);
var frames = doc.textFrames, set = "";
for (var i = 0; i < frames.length; i++) {
    if (frames[i].label === "headline") {
        frames[i].contents = app.scriptArgs.getValue("headline");
        set = frames[i].parentStory.contents;
    }
}
app.pdfExportPreferences.pageRange = "1";
doc.exportFile(ExportFormat.PDF_TYPE, File(app.scriptArgs.getValue("pdf")), false,
    app.pdfExportPresets.item("[High Quality Print]"));
doc.close(SaveOptions.NO);
set;
"#;

/// The same job in paged's own script, through paged's own object model.
const JOB_JS: &str = r#"const doc = paged.open("/in/basic.idml", { copy: true });
const head = doc.frames.toArray().find((f) => f.label === "headline");
head.story.content = "Quarterly Report 2026";
doc.export("/out/script.pdf", { profile: "proof", pageFrom: 0, pageTo: 0 });
console.log(head.story.content);
doc.close();
"#;

/// A folder with the template at `/in/basic.idml` and the job's scripts.
fn job_folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    std::fs::create_dir_all(dir.path().join("out")).unwrap();
    std::fs::copy(
        engine().join("corpus/ids-scripts/templates/basic.idml"),
        dir.path().join("in/basic.idml"),
    )
    .unwrap();
    std::fs::write(dir.path().join("job.jsx"), JOB_JSX).unwrap();
    std::fs::write(dir.path().join("job.js"), JOB_JS).unwrap();
    dir
}

pub(crate) fn open_sans() -> PathBuf {
    engine().join("corpus/fonts/OpenSans.ttf")
}

pub(crate) fn free_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0))
        .expect("bind a free port")
        .local_addr()
        .expect("its address")
        .port()
}

/// `paged serve`'s `/run`: the template, the headline set by a paged
/// script, page 1 exported as PDF with paged's `proof` profile, the one
/// InDesign's `[High Quality Print]` maps onto (engine ADR 1359).
fn over_paged_serve(dir: &Path) -> (Value, Vec<u8>) {
    let port = free_port();
    let mut child = Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(["serve", "--port", &port.to_string(), "--fonts"])
        .arg(open_sans())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    // A minute: a busy machine is slow to start a new program.
    for _ in 0..1200 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let script = r#"const head = paged.activeDocument().frames.toArray().find((f) => f.label === "headline");
        head.story.content = "Quarterly Report 2026";
        console.log(head.story.content);"#;
    let body = json!({
        "file": b64.encode(std::fs::read(dir.join("in/basic.idml")).unwrap()),
        "script": script,
        // The wire takes options, not profiles: `proof`'s, spelled out.
        "export": { "format": "pdf", "pdf": {
            "pageFrom": 0, "pageTo": 0, "pdfVersion": "1.4", "tagged": true,
            "downsamplePpi": 300.0, "downsampleAbovePpi": 450.0,
            "grayDownsamplePpi": 300.0, "grayDownsampleAbovePpi": 450.0,
            "monoDownsamplePpi": 1200.0, "monoDownsampleAbovePpi": 1800.0,
            "imageCompression": "auto", "jpegQuality": 95,
            "effectDpi": 200.0, "effectCompression": "jpeg", "iccProfiles": "tagged",
        } },
    })
    .to_string();
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(
        s,
        "POST /run HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    let _ = child.kill();
    let _ = child.wait();
    let answer: Value = serde_json::from_str(out.split_once("\r\n\r\n").unwrap().1).unwrap();
    let pdf = b64.decode(answer["file"].as_str().expect("a PDF")).unwrap();
    (answer, pdf)
}

#[test]
fn one_job_gives_one_pdf_on_every_surface() {
    let dir = job_folder();
    let args = |pdf: &str| {
        vec![
            ("headline".to_string(), HEADLINE.to_string()),
            ("pdf".to_string(), pdf.to_string()),
        ]
    };

    // SOAP, in process.
    let (root, kept) = (dir.path().to_path_buf(), Arc::new(Mutex::new(Vec::new())));
    let server = soap_server(move || Console {
        app: app(&root, vec![open_sans()]),
        lines: kept.clone(),
    });
    let (number, string, soap) = response(&post(
        server.soap[0],
        &run_script("/job.jsx", "javascript", &args("/out/soap.pdf")),
    ));
    server.server.shutdown();
    assert_eq!((number, string), (0, None));
    assert_eq!(soap, IdsValue::String(HEADLINE.into()));

    // paged ids run.
    let out = Command::new(env!("CARGO_BIN_EXE_paged"))
        .current_dir(dir.path())
        .args(["ids", "run", "job.jsx", "--json", "--fonts"])
        .arg(open_sans())
        .args([
            "--arg",
            &format!("headline={HEADLINE}"),
            "--arg",
            "pdf=/out/cli.pdf",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cli: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        serde_json::from_value::<IdsValue>(cli["scriptResult"].clone()).unwrap(),
        soap
    );

    // paged script: the same job in paged's own object model.
    let out = Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(["script", "job.js", "--mount"])
        .arg(format!("/={}", dir.path().display()))
        .arg("--fonts")
        .arg(open_sans())
        .current_dir(dir.path())
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        String::from_utf8_lossy(&out.stdout).contains(HEADLINE),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );

    // paged serve's HTTP API.
    let (answer, served) = over_paged_serve(dir.path());
    assert!(answer["error"].is_null(), "{answer}");
    assert!(answer["output"].to_string().contains(HEADLINE), "{answer}");

    let read = |name: &str| std::fs::read(dir.path().join("out").join(name)).unwrap();
    let soap_pdf = read("soap.pdf");
    assert!(soap_pdf.starts_with(b"%PDF-"));
    assert_eq!(soap_pdf, read("cli.pdf"), "SOAP and paged ids run");
    assert_eq!(soap_pdf, read("script.pdf"), "SOAP and paged script");
    assert_eq!(soap_pdf, served, "SOAP and paged serve");
}
