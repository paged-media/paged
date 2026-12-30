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

//! Engine ADRs 1360 and 1363 — one rendition, the template's first page as
//! PDF with InDesign's "High Quality Print" (its settings as paged's PDF
//! options, engine ADR 1359; on the job API and the command line spelled
//! out), over four surfaces: the cloud route `POST /v3/create-rendition` and paged's
//! own job API, both on `paged jobs serve` (its instance a supervised child
//! process, the input fetched from a local presigned-URL stub, the cloud's
//! output uploaded to it), InDesign Server's SOAP `RunScript` of an
//! `exportFile`, and `paged export`. The four PDFs are byte-identical: every
//! surface reaches the one export.

use std::io::{Read as _, Write as _};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use paged_compat_ids_dom::IdsValue;
use paged_jobs::stub::Stub;
use serde_json::{json, Value};

use crate::ids_harness::engine;
use crate::ids_surfaces::{
    app, free_port, open_sans, post, response, run_script, soap_server, Console,
};

/// The job server, killed when dropped.
pub(crate) struct JobServer {
    child: Child,
    pub(crate) port: u16,
    _store: tempfile::TempDir,
}

impl Drop for JobServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(crate) fn job_server(stub: &Stub) -> JobServer {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let mut server = start(stub);
        loop {
            if http(server.port, "GET", "/healthz", None).0 == 200 {
                return server;
            }
            assert!(Instant::now() < deadline, "paged jobs serve listens");
            // Gone: a test beside this one took the port in between.
            if server.child.try_wait().unwrap().is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

fn start(stub: &Stub) -> JobServer {
    let port = free_port();
    let store = tempfile::tempdir().unwrap();
    let child = Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(["jobs", "serve", "--port", &port.to_string(), "--ids-cloud"])
        .args(["--instances", "1", "--allow-private-addresses"])
        .arg("--allow-origin")
        .arg(stub.origin())
        .arg("--store")
        .arg(store.path())
        .arg("--fonts")
        .arg(open_sans())
        .env("HOME", store.path())
        .env_remove("PAGED_API_KEYS")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn paged jobs serve");
    JobServer {
        child,
        port,
        _store: store,
    }
}

/// One exchange on a connection of its own: the status and the body.
pub(crate) fn http(port: u16, method: &str, target: &str, body: Option<&Value>) -> (u16, Vec<u8>) {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else {
        return (0, Vec::new());
    };
    s.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
    let body = body.map(Value::to_string).unwrap_or_default();
    let head = format!(
        "{method} {target} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\
         content-type: application/json\r\ncontent-length: {}\r\n\r\n",
        body.len()
    );
    if s.write_all(head.as_bytes()).is_err() || s.write_all(body.as_bytes()).is_err() {
        return (0, Vec::new());
    }
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    let Some(split) = out.windows(4).position(|w| w == b"\r\n\r\n") else {
        return (0, Vec::new());
    };
    let head = String::from_utf8_lossy(&out[..split]).to_string();
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut body = out[split + 4..].to_vec();
    if head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        body = dechunk(&body);
    }
    (status, body)
}

fn dechunk(mut raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let Some(eol) = raw.windows(2).position(|w| w == b"\r\n") else {
            return out;
        };
        let size = String::from_utf8_lossy(&raw[..eol]);
        let n =
            usize::from_str_radix(size.split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
        if n == 0 {
            return out;
        }
        out.extend_from_slice(&raw[eol + 2..eol + 2 + n]);
        raw = &raw[eol + 2 + n + 2..];
    }
}

pub(crate) fn json_of(body: &[u8]) -> Value {
    serde_json::from_slice(body)
        .unwrap_or_else(|e| panic!("not JSON ({e}): {}", String::from_utf8_lossy(body)))
}

/// The path and query of an absolute URL of the server.
pub(crate) fn local(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    rest.find('/').map_or("/", |i| &rest[i..])
}

pub(crate) fn poll(port: u16, target: &str, done: impl Fn(&Value) -> bool) -> Value {
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        let (status, body) = http(port, "GET", target, None);
        assert_eq!(status, 200, "{}", String::from_utf8_lossy(&body));
        let v = json_of(&body);
        if done(&v) {
            return v;
        }
        assert!(Instant::now() < deadline, "{target} did not end: {v}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// The SOAP client's script: page 1 through InDesign's preset.
const EXPORT_JSX: &str = r#"var doc = app.open(File("/in/basic.idml"), false);
app.pdfExportPreferences.pageRange = "1";
doc.exportFile(ExportFormat.PDF_TYPE, File("/out/soap.pdf"), false,
    app.pdfExportPresets.item("[High Quality Print]"));
app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
doc.close(SaveOptions.NO);
"exported";
"#;

fn over_soap(dir: &Path) -> Vec<u8> {
    let (root, lines) = (dir.to_path_buf(), Arc::new(Mutex::new(Vec::new())));
    let server = soap_server(move || Console {
        app: app(&root, vec![open_sans()]),
        lines: lines.clone(),
    });
    let (number, string, result) = response(&post(
        server.soap[0],
        &run_script("/export.jsx", "javascript", &[]),
    ));
    server.server.shutdown();
    assert_eq!((number, string), (0, None));
    assert_eq!(result, IdsValue::String("exported".into()));
    std::fs::read(dir.join("out/soap.pdf")).unwrap()
}

/// `paged export`'s flags for PDF options as a script spells them
/// (`fontSubsetBelow` → `--font-subset-below`): a switch for a setting
/// on, `--no-hyperlinks`, the bleed as `T,I,B,O`.
fn flags(options: &serde_json::Map<String, Value>) -> Vec<String> {
    let mut out = Vec::new();
    for (key, value) in options {
        let flag: String = key
            .chars()
            .flat_map(|c| {
                if c.is_ascii_uppercase() {
                    vec!['-', c.to_ascii_lowercase()]
                } else {
                    vec![c]
                }
            })
            .collect();
        match (key.as_str(), value) {
            ("hyperlinks", Value::Bool(false)) => out.push("--no-hyperlinks".into()),
            (_, Value::Bool(true)) => out.push(format!("--{flag}")),
            (_, Value::Bool(false)) => {}
            ("bleed", Value::Array(sides)) => {
                let sides: Vec<String> = sides.iter().map(Value::to_string).collect();
                out.extend([format!("--{flag}"), sides.join(",")]);
            }
            (_, Value::String(s)) => out.extend([format!("--{flag}"), s.clone()]),
            (_, other) => out.extend([format!("--{flag}"), other.to_string()]),
        }
    }
    out
}

#[test]
fn one_rendition_gives_one_pdf_on_four_surfaces() {
    let template = std::fs::read(engine().join("corpus/ids-scripts/templates/basic.idml")).unwrap();
    let stub = Stub::start();
    stub.file("/in/basic.idml", template.clone());
    let server = job_server(&stub);
    let port = server.port;

    // The cloud route.
    let request = json!({
        "assets": [{
            "source": { "url": stub.url("/in/basic.idml?X-Sig=read"), "storageType": "AWS" },
            "destination": "basic.idml",
        }],
        "params": {
            "targetDocuments": ["basic.idml"],
            "outputMediaType": "application/pdf",
            "pdfPreset": "High Quality Print",
            "createTaggedPDF": true,
            "pageRange": "1",
        },
        "outputs": [{
            "source": "basic.pdf",
            "destination": { "url": stub.url("/out/cloud.pdf?X-Sig=write"), "storageType": "AWS" },
        }],
    });
    let (status, body) = http(port, "POST", "/v3/create-rendition", Some(&request));
    assert_eq!(status, 202, "{}", String::from_utf8_lossy(&body));
    let status_url = json_of(&body)["statusUrl"].as_str().unwrap().to_string();
    let ev = poll(port, local(&status_url), |v| {
        v["status"] != "not_started" && v["status"] != "running"
    });
    assert_eq!(ev["status"], "succeeded", "{ev}");
    let cloud = stub
        .uploaded("/out/cloud.pdf")
        .expect("the cloud route's upload");

    // paged's job API, the preset's settings spelled out.
    let preset = paged_compat_ids_dom::pdf_preset_options("High Quality Print").unwrap();
    let job = json!({
        "operation": "export",
        "inputs": [{ "path": "basic.idml", "url": stub.url("/in/basic.idml?X-Sig=read") }],
        "params": { "document": "basic.idml", "format": "pdf", "pdf": preset, "pages": "1" },
    });
    let (status, body) = http(port, "POST", "/jobs", Some(&job));
    assert_eq!(status, 202, "{}", String::from_utf8_lossy(&body));
    let id = json_of(&body)["id"].as_str().unwrap().to_string();
    let done = poll(port, &format!("/jobs/{id}"), |v| {
        matches!(
            v["state"].as_str(),
            Some("succeeded" | "failed" | "cancelled")
        )
    });
    assert_eq!(done["state"], "succeeded", "{done}");
    let url = done["outputs"][0]["url"].as_str().unwrap();
    let (status, api) = http(port, "GET", local(url), None);
    assert_eq!(status, 200);

    // SOAP, and the command line, on a folder of their own.
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    std::fs::create_dir_all(dir.path().join("out")).unwrap();
    std::fs::write(dir.path().join("in/basic.idml"), &template).unwrap();
    std::fs::write(dir.path().join("export.jsx"), EXPORT_JSX).unwrap();
    let soap = over_soap(dir.path());
    let out = Command::new(env!("CARGO_BIN_EXE_paged"))
        .current_dir(dir.path())
        .args(["export", "in/basic.idml", "-o", "out/cli.pdf"])
        .args(flags(&preset))
        .args(["--pages", "1", "--fonts"])
        .arg(open_sans())
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cli = std::fs::read(dir.path().join("out/cli.pdf")).unwrap();

    assert!(cloud.starts_with(b"%PDF-"));
    assert_eq!(cloud, api, "the cloud route and the job API");
    assert_eq!(cloud, soap, "the cloud route and SOAP");
    assert_eq!(cloud, cli, "the cloud route and paged export");
}
