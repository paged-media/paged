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

//! What every surface writes from the same file (PM-0026 §6): the command
//! line, a script, the HTTP call, the MCP server, the session and the job
//! API each open a file and write it out in every form, and the forms are
//! compared with the command's. The table is
//! `docs/reference/surface-outputs.json`: a cell that is not `same` says
//! why, and a difference without a reason fails here.
//!
//! The editor, `paged-node` and the viewer are held to the same command by the
//! editor's `tests/headless/surface-outputs.test.ts`, which owns their rows.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use base64::Engine as _;
use paged_jobs::stub::Stub;
use serde_json::{json, Map, Value};

use crate::engine_serve::{call, serve};
use crate::golden::{engine_root, updating, Fx};
use crate::ids_surfaces::open_sans;
use crate::jobs_surfaces::{http, job_server, json_of, local, poll};
use crate::mcp_stdio::Mcp;

/// A document of each kind Paged opens as pages of its own.
const FIXTURES: &[(&str, &str)] = &[
    (
        "basic.idml",
        "engine/core/corpus/ids-scripts/templates/basic.idml",
    ),
    (
        "data.paged",
        "modules/data/packages/data-bundle/test/fixtures/native-data.paged",
    ),
    (
        "charts.pptx",
        "modules/slide/slide-conformance/fixtures/charts.pptx",
    ),
    (
        "structure.docx",
        "modules/doc/packages/doc-bundle/test/fixtures/structure.docx",
    ),
    (
        "formulas.xlsx",
        "modules/sheet/corpus/xlsx-corpus/02-formulas.xlsx",
    ),
];

/// The forms a document is written in. `source` is the file's own format.
const OUTPUTS: &[&str] = &[
    "pdf",
    "png",
    "svg",
    "paged",
    "idml",
    "source",
    "package",
    "preflight",
    "digest",
];

const COMMAND: &str = "paged";
const DPI: u32 = 96;

type Outputs = BTreeMap<&'static str, Vec<u8>>;

/// Why a surface does not write a form, or writes it otherwise than the
/// command does. `same parts`: the archive holds the same files.
const REASONS: &[(&str, &str, &str, &str)] = &[
    ("paged serve", "digest", "none", DIGEST),
    ("paged jobs", "digest", "none", DIGEST),
    ("paged mcp", "digest", "none", DIGEST),
    ("paged session", "preflight", "none", PREFLIGHT),
    ("paged session", "package", "none", PACKAGE),
    ("paged mcp", "paged", "same parts", LIBRARY),
    ("paged mcp", "idml", "same parts", LIBRARY),
    ("paged mcp", "source", "same parts", LIBRARY),
    ("paged mcp", "package", "same parts", LIBRARY),
];

const DIGEST: &str = "through a script: `paged.digest()`";
const PREFLIGHT: &str = "through a script: `doc.preflight()`";
const PACKAGE: &str = "through a script: `doc.package()`";
const LIBRARY: &str = "the library keeps a document as its parts, each once, and zips them again";

/// The face every surface is given: one of the files names it.
fn face() -> String {
    open_sans().to_string_lossy().into_owned()
}

fn file(name: &str) -> Vec<u8> {
    let (_, path) = FIXTURES.iter().find(|(n, _)| *n == name).unwrap();
    let path = engine_root().join("../..").join(path);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn own(name: &str) -> &str {
    name.rsplit_once('.').unwrap().1
}

fn stem(name: &str) -> &str {
    name.rsplit_once('.').unwrap().0
}

/// The formats a file is written in, by the form each is.
fn formats(name: &str) -> Vec<(&'static str, &str)> {
    let mut all = vec![("pdf", "pdf"), ("paged", "paged"), ("idml", "idml")];
    if !matches!(own(name), "paged" | "idml") {
        all.push(("source", own(name)));
    }
    all
}

/// Every file below `root` by its path.
fn folder(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else {
                let name = path.strip_prefix(root).unwrap().to_string_lossy();
                out.insert(name.replace('\\', "/"), std::fs::read(&path).unwrap());
            }
        }
    }
    out
}

/// A package folder as one value: its files as an archive of the test's own.
fn packed(files: BTreeMap<String, Vec<u8>>) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in files {
        let stored = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file(name, stored).unwrap();
        zip.write_all(&bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn canonical(bytes: &[u8]) -> Vec<u8> {
    json_of(bytes).to_string().into_bytes()
}

/// `paged digest` and a session's `digest`: the values, without the reply's
/// frame.
fn digest(report: &Value) -> Vec<u8> {
    let keep = ["pageDigests", "combined", "stateHash"];
    let kept: Map<String, Value> = keep
        .iter()
        .map(|k| (k.to_string(), report[k].clone()))
        .collect();
    assert!(kept.values().all(|v| !v.is_null()), "{report}");
    Value::Object(kept).to_string().into_bytes()
}

/// The first page's pictures a run left in its folder.
fn images(fx: &Fx, out: &mut Outputs) {
    out.insert("png", fx.read("p.png"));
    out.insert("svg", fx.read("p.svg"));
}

fn over_command(name: &str) -> Outputs {
    let fx = Fx::new(&format!("outputs-command-{}", own(name)));
    fx.write(name, file(name));
    let face = face();
    let run = |args: &[&str]| fx.run(&[args, &["--fonts", &face]].concat()).code(0).stdout;
    let mut out = Outputs::new();
    for (form, format) in formats(name) {
        let to = format!("out.{format}");
        run(&["export", name, "-o", &to]);
        out.insert(form, fx.read(&to));
    }
    let dpi = DPI.to_string();
    run(&["render", name, "--page", "1", "--dpi", &dpi, "-o", "p.png"]);
    run(&["render", name, "--page", "1", "-o", "p.svg"]);
    images(&fx, &mut out);
    let report = run(&["preflight", name, "--json"]);
    out.insert("preflight", canonical(report.as_bytes()));
    run(&["package", name, "-o", "pkg", "--no-report"]);
    out.insert("package", packed(folder(&fx.path("pkg"))));
    let report = run(&["digest", name]);
    out.insert("digest", digest(&json_of(report.as_bytes())));
    out
}

fn over_script(name: &str) -> Outputs {
    let fx = Fx::new(&format!("outputs-script-{}", own(name)));
    fx.write(name, file(name));
    // A script sees the files of its folder.
    fx.write("OpenSans.ttf", std::fs::read(open_sans()).unwrap());
    let written: Vec<&str> = formats(name).iter().map(|(_, f)| *f).collect();
    fx.write(
        "job.js",
        format!(
            r#"const d = paged.open({name:?}, {{ fonts: ["OpenSans.ttf"] }});
               for (const format of {written:?}) d.export("out." + format);
               d.render("p.png", {{ page: 1, dpi: {DPI} }});
               d.render("p.svg", {{ page: 1 }});
               d.package("pkg", {{ noReport: true }});
               console.log(JSON.stringify(d.preflight()));
               console.log(paged.digest());"#
        ),
    );
    let printed = fx.run(&["script", "job.js"]).code(0).stdout;
    let mut reports = printed.lines().filter_map(|l| l.strip_prefix("[log] "));
    let mut report = || reports.next().unwrap_or_else(|| panic!("{printed}"));
    let mut out: Outputs = formats(name)
        .iter()
        .map(|(form, format)| (*form, fx.read(&format!("out.{format}"))))
        .collect();
    images(&fx, &mut out);
    out.insert("preflight", canonical(report().as_bytes()));
    out.insert("digest", digest(&json_of(report().as_bytes())));
    out.insert("package", packed(folder(&fx.path("pkg"))));
    out
}

fn over_session(name: &str) -> Outputs {
    let fx = Fx::new(&format!("outputs-session-{}", own(name)));
    fx.write(name, file(name));
    let mut child = Command::new(env!("CARGO_BIN_EXE_paged"))
        .arg("session")
        .current_dir(fx.path("."))
        .env("HOME", fx.path("."))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut asks = vec![json!({ "cmd": "load", "path": name, "fonts": [face()] })];
    for (_, format) in formats(name) {
        asks.push(json!({ "cmd": "export", "format": format, "out": format!("out.{format}") }));
    }
    asks.push(json!({ "cmd": "render", "page": 0, "dpi": DPI, "out": "p.png" }));
    asks.push(json!({ "cmd": "render", "page": 0, "out": "p.svg" }));
    asks.push(json!({ "cmd": "digest" }));
    let mut stdin = child.stdin.take().unwrap();
    for ask in &asks {
        writeln!(stdin, "{ask}").unwrap();
    }
    drop(stdin);
    let replies: Vec<Value> = BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map(|l| json_of(l.unwrap().as_bytes()))
        .collect();
    child.wait().unwrap();
    assert!(replies.iter().all(|r| r["ok"] == true), "{replies:?}");
    let mut out: Outputs = formats(name)
        .iter()
        .map(|(form, format)| (*form, fx.read(&format!("out.{format}"))))
        .collect();
    images(&fx, &mut out);
    out.insert("digest", digest(replies.last().unwrap()));
    out
}

fn over_serve(name: &str, port: u16) -> Outputs {
    let b64 = base64::engine::general_purpose::STANDARD;
    let bytes = |v: &Value| b64.decode(v.as_str().unwrap()).unwrap();
    let written: Vec<&str> = formats(name).iter().map(|(_, f)| *f).collect();
    let (status, answer) = call(
        port,
        &json!({
            "file": b64.encode(file(name)),
            "name": name,
            "export": written,
            "render": { "page": 1, "dpi": DPI },
            "preflight": true,
            "package": { "noReport": true },
        }),
    );
    assert_eq!(status, 200, "{name}: {answer}");
    let files = answer["files"].as_array().unwrap();
    let mut out: Outputs = formats(name)
        .iter()
        .zip(files)
        .map(|((form, _), f)| (*form, bytes(&f["file"])))
        .collect();
    out.insert("png", bytes(&answer["png"]));
    // A call draws one picture.
    let ask = json!({
        "file": b64.encode(file(name)),
        "name": name,
        "render": { "format": "svg" },
    });
    let (status, drawn) = call(port, &ask);
    assert_eq!(status, 200, "{name}: {drawn}");
    out.insert("svg", bytes(&drawn["svg"]));
    out.insert("preflight", answer["preflight"].to_string().into_bytes());
    let package = answer["package"].as_array().unwrap().iter();
    let package = package.map(|f| (f["path"].as_str().unwrap().to_string(), bytes(&f["file"])));
    out.insert("package", packed(package.collect()));
    out
}

fn over_mcp(name: &str) -> Outputs {
    let fx = Fx::new(&format!("outputs-mcp-{}", own(name)));
    fx.write(name, file(name));
    fx.run(&["library", "import", name, "--library", "lib"])
        .code(0);
    let exports = fx.path("lib/exports");
    let mut mcp = Mcp::spawn_with(&fx.path("lib"), &["--fonts", &face()]);
    let mut tool = |tool: &str, args: Value| mcp.tool(tool, args).unwrap();
    tool("open_document", json!({ "document": stem(name) }));
    let mut out = Outputs::new();
    let read = |f: &str| std::fs::read(exports.join(format!("{}.{f}", stem(name)))).unwrap();
    for (form, format) in formats(name) {
        tool("export_document", json!({ "format": format }));
        out.insert(form, read(format));
    }
    tool("export_document", json!({ "format": "png", "dpi": DPI }));
    out.insert("png", read("png"));
    tool("export_document", json!({ "format": "svg" }));
    out.insert("svg", read("svg"));
    let report = tool("preflight_document", json!({}));
    out.insert("preflight", report.to_string().into_bytes());
    tool("package_document", json!({ "noReport": true }));
    let package = exports.join(format!("{}-package", stem(name)));
    out.insert("package", packed(folder(&package)));
    out
}

fn over_jobs(name: &str, port: u16, stub: &Stub) -> Outputs {
    stub.file(&format!("/in/{name}"), file(name));
    let run = |operation: &str, mut params: Value| -> Value {
        params["document"] = json!(name);
        let job = json!({
            "operation": operation,
            "inputs": [{ "path": name, "url": stub.url(&format!("/in/{name}")) }],
            "params": params,
        });
        let (status, body) = http(port, "POST", "/jobs", Some(&job));
        assert_eq!(status, 202, "{}", String::from_utf8_lossy(&body));
        let id = json_of(&body)["id"].as_str().unwrap().to_string();
        let done = poll(port, &format!("/jobs/{id}"), |v| {
            matches!(v["state"].as_str(), Some("succeeded" | "failed"))
        });
        assert_eq!(done["state"], "succeeded", "{name} {operation}: {done}");
        done
    };
    let fetched = |output: &Value| {
        let (status, bytes) = http(port, "GET", local(output["url"].as_str().unwrap()), None);
        assert_eq!(status, 200, "{output}");
        bytes
    };
    let mut out = Outputs::new();
    for (form, format) in formats(name) {
        let done = run("export", json!({ "format": format }));
        out.insert(form, fetched(&done["outputs"][0]));
    }
    let done = run(
        "export",
        json!({ "format": "png", "pages": "1", "dpi": DPI }),
    );
    out.insert("png", fetched(&done["outputs"][0]));
    let done = run("export", json!({ "format": "svg", "pages": "1" }));
    out.insert("svg", fetched(&done["outputs"][0]));
    let done = run("info", json!({ "pages": false, "preflight": true }));
    out.insert(
        "preflight",
        done["result"]["preflight"].to_string().into_bytes(),
    );
    let done = run("package", json!({ "options": { "noReport": true } }));
    let files = done["outputs"].as_array().unwrap().iter().map(|o| {
        let path = o["path"].as_str().unwrap();
        let path = path.split_once("package/").map_or(path, |(_, p)| p);
        (path.to_string(), fetched(o))
    });
    out.insert("package", packed(files.collect()));
    out
}

/// The files of an archive, those that are archives themselves by theirs. The
/// manifest of a `.paged` says how large such an archive is and its hash, which
/// its packing decides: left out there.
fn parts(bytes: &[u8]) -> Option<BTreeMap<String, Vec<u8>>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut out = BTreeMap::new();
    let mut manifest = None;
    let mut archives = Vec::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).ok()?;
        let name = entry.name().ok()?.into_owned();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).ok()?;
        match parts(&bytes) {
            Some(inner) => {
                out.extend(inner.into_iter().map(|(n, b)| (format!("{name}/{n}"), b)));
                archives.push(name);
            }
            None if name == "manifest.json" => manifest = Some(json_of(&bytes)),
            None => {
                out.insert(name, bytes);
            }
        }
    }
    if let Some(mut manifest) = manifest {
        for part in manifest["parts"].as_array_mut()? {
            if archives.iter().any(|a| part["path"] == **a) {
                part["bytes"].take();
                part["hash"].take();
            }
        }
        out.insert("manifest.json".into(), manifest.to_string().into_bytes());
    }
    Some(out)
}

/// How `got` compares with what the command wrote.
fn compared(want: &[u8], got: &[u8]) -> Result<&'static str, String> {
    if want == got {
        return Ok("same");
    }
    let (Some(a), Some(b)) = (parts(want), parts(got)) else {
        let at = want.iter().zip(got).position(|(a, b)| a != b);
        return Err(format!(
            "{} bytes, the command {}; first at {at:?}",
            got.len(),
            want.len()
        ));
    };
    let names: std::collections::BTreeSet<_> = a.keys().chain(b.keys()).collect();
    let other: Vec<_> = names.iter().filter(|n| a.get(**n) != b.get(**n)).collect();
    if other.is_empty() {
        return Ok("same parts");
    }
    Err(format!("other parts: {other:?}"))
}

fn table() -> PathBuf {
    engine_root().join("docs/reference/surface-outputs.json")
}

#[test]
fn every_surface_writes_what_the_command_writes() {
    let server = serve("outputs", &["--fonts", &face()]);
    let stub = Stub::start();
    let jobs = job_server(&stub);
    // surface → form → (what it is, for every file)
    let mut cells: BTreeMap<&str, BTreeMap<&str, &'static str>> = BTreeMap::new();
    let mut wrong = Vec::new();
    for (name, _) in FIXTURES {
        let want = over_command(name);
        std::thread::scope(|s| {
            let runs = [
                ("paged script", s.spawn(|| over_script(name))),
                ("paged session", s.spawn(|| over_session(name))),
                ("paged serve", s.spawn(|| over_serve(name, server.port))),
                ("paged mcp", s.spawn(|| over_mcp(name))),
                ("paged jobs", s.spawn(|| over_jobs(name, jobs.port, &stub))),
            ];
            for (surface, run) in runs {
                let got = run.join().unwrap_or_else(|_| panic!("{surface}: {name}"));
                let row = cells.entry(surface).or_default();
                for form in OUTPUTS {
                    let Some(want) = want.get(form) else { continue };
                    let is = match got.get(form) {
                        None => "none",
                        Some(got) => match compared(want, got) {
                            Ok(is) => is,
                            Err(how) => {
                                wrong.push(format!("{surface}: {name} as {form}: {how}"));
                                continue;
                            }
                        },
                    };
                    // One file whose archive differs makes the cell.
                    let cell = row.entry(form).or_insert(is);
                    if *cell == "same" {
                        *cell = is;
                    }
                }
            }
        });
    }
    let reason = |surface: &str, form: &str| {
        let row = |r: &&(&str, &str, &str, &str)| r.0 == surface && r.1 == form;
        REASONS.iter().find(row)
    };
    let mut rows = Map::new();
    for (surface, forms) in &cells {
        let mut row = Map::new();
        for (form, is) in forms {
            let cell = match (*is, reason(surface, form)) {
                ("same", None) => json!("same"),
                (is, Some(r)) if r.2 == is => json!({ "is": is, "why": r.3 }),
                (is, Some(r)) => {
                    wrong.push(format!(
                        "{surface}: {form} is {is}, its reason is for {}",
                        r.2
                    ));
                    continue;
                }
                (is, None) => {
                    wrong.push(format!("{surface}: {form} is {is}, and no reason says why"));
                    continue;
                }
            };
            row.insert(form.to_string(), cell);
        }
        rows.insert(surface.to_string(), Value::Object(row));
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));

    // This test owns its rows; the editor's owns the others'.
    let before = std::fs::read(table()).map_or(json!({}), |b| json_of(&b));
    let mut doc = before.clone();
    let files: Vec<&str> = FIXTURES.iter().map(|(n, _)| *n).collect();
    doc["reference"] = json!(COMMAND);
    doc["files"] = json!(files);
    doc["forms"] = json!(OUTPUTS);
    for (surface, row) in rows {
        doc["surfaces"][surface] = row;
    }
    if updating() {
        let text = serde_json::to_string_pretty(&doc).unwrap() + "\n";
        std::fs::write(table(), text).unwrap();
    } else {
        assert!(
            before == doc,
            "docs/reference/surface-outputs.json is not what the surfaces do: \
             PAGED_UPDATE_GOLDEN=1 cargo nextest run -p paged-cli --test it -E 'test(surface_outputs)'"
        );
    }
}
