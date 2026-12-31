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

//! Goldens of the container and host commands: `parts`, `library`,
//! `session` (and `paged-run`, which must answer it byte for byte),
//! `mcp` (and the MCP tool catalog), `serve` (also spelled `engine-serve`)
//! and `ids`.
//!
//! The protocol commands' success goldens are their transcripts: the
//! requests sent, one reply per line, canonicalised like every other
//! JSON output (`golden.rs`).

use std::io::{Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

use base64::Engine as _;
use paged_test_resources::{covers, skip, Resource};
use serde_json::{json, Value};

use crate::golden::{canonical, check_golden, golden_dir, Fx, Run};

// ── parts ───────────────────────────────────────────────────────────

#[test]
fn parts() {
    covers!("cli:paged parts");
    let fx = Fx::new("parts");
    fx.help("paged parts");
    fx.run(&["parts"])
        .code(2)
        .golden("paged parts", "usage-no-subcommand");
}

#[test]
fn parts_list() {
    covers!("cli:paged parts list");
    let fx = Fx::new("parts-list");
    fx.help("paged parts list");
    fx.seeded("doc.paged");
    fx.run(&["parts", "list"])
        .code(2)
        .golden("paged parts list", "usage-no-doc");
    fx.run(&["parts", "list", "missing.paged"])
        .code(1)
        .golden("paged parts list", "input-missing-doc");
    fx.run(&["parts", "list", "doc.paged"])
        .code(0)
        .golden("paged parts list", "model-part");
    fx.run(&["parts", "list", "doc.paged", "paged/plugins/"])
        .code(0)
        .golden("paged parts list", "empty-prefix");
}

#[test]
fn parts_read() {
    covers!("cli:paged parts read");
    let fx = Fx::new("parts-read");
    fx.help("paged parts read");
    fx.seeded("doc.paged");
    fx.write("data.json", r#"{"a":1}"#);
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/data.json",
        "data.json",
        "--caller",
        "tool",
        "--save",
        "w.paged",
    ])
    .code(0);
    fx.run(&["parts", "read", "w.paged"])
        .code(2)
        .golden("paged parts read", "usage-no-path");
    fx.run(&["parts", "read", "w.paged", "paged/none.json"])
        .code(1)
        .golden("paged parts read", "input-no-such-part");
    fx.run(&["parts", "read", "w.paged", "paged/tool/data.json"])
        .code(0)
        .golden("paged parts read", "json-part");
    fx.run(&[
        "parts",
        "read",
        "w.paged",
        "paged/tool/data.json",
        "-o",
        "back.json",
    ])
    .code(0)
    .golden("paged parts read", "to-file");
    assert_eq!(fx.read("back.json"), br#"{"a":1}"#);
}

#[test]
fn parts_write() {
    covers!("cli:paged parts write");
    let fx = Fx::new("parts-write");
    fx.help("paged parts write");
    fx.seeded("doc.paged");
    fx.write("data.json", r#"{"a":1}"#);
    fx.run(&["parts", "write", "doc.paged", "paged/tool/data.json"])
        .code(2)
        .golden("paged parts write", "usage-no-source");
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/data.json",
        "data.json",
        "--caller",
        "other",
    ])
    .code(1)
    .golden("paged parts write", "input-caller-gate");
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/x.json",
        "missing.json",
        "--caller",
        "tool",
    ])
    .code(1)
    .golden("paged parts write", "input-missing-source");
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/data.json",
        "data.json",
        "--caller",
        "tool",
    ])
    .code(0)
    .golden("paged parts write", "not-saved-without-save");
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/data.json",
        "data.json",
        "--caller",
        "tool",
        "--save",
        "w.paged",
    ])
    .code(0)
    .golden("paged parts write", "saved");
    fx.run(&["parts", "list", "w.paged"])
        .code(0)
        .golden("paged parts write", "listed-after-save");
}

#[test]
fn parts_delete() {
    covers!("cli:paged parts delete");
    let fx = Fx::new("parts-delete");
    fx.help("paged parts delete");
    fx.seeded("doc.paged");
    fx.write("data.json", r#"{"a":1}"#);
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        "paged/tool/data.json",
        "data.json",
        "--caller",
        "tool",
        "--save",
        "w.paged",
    ])
    .code(0);
    fx.run(&["parts", "delete", "w.paged"])
        .code(2)
        .golden("paged parts delete", "usage-no-path");
    fx.run(&[
        "parts",
        "delete",
        "w.paged",
        "paged/tool/data.json",
        "--caller",
        "other",
    ])
    .code(1)
    .golden("paged parts delete", "input-caller-gate");
    fx.run(&[
        "parts",
        "delete",
        "w.paged",
        "paged/tool/data.json",
        "--caller",
        "tool",
        "--save",
        "d.paged",
    ])
    .code(0)
    .golden("paged parts delete", "saved");
    fx.run(&["parts", "list", "d.paged", "paged/tool/"])
        .code(0)
        .golden("paged parts delete", "gone-after-save");
}

// ── library ─────────────────────────────────────────────────────────

#[test]
fn library() {
    covers!("cli:paged library");
    let fx = Fx::new("library");
    fx.help("paged library");
    fx.run(&["library"])
        .code(2)
        .golden("paged library", "usage-no-subcommand");
}

#[test]
fn library_import() {
    covers!("cli:paged library import");
    let fx = Fx::new("library-import");
    fx.help("paged library import");
    fx.seeded("brochure.paged");
    fx.write("junk.idml", "not a zip");
    fx.run(&["library", "import", "--library", "lib"])
        .code(2)
        .golden("paged library import", "usage-no-file");
    fx.run(&["library", "import", "missing.paged", "--library", "lib"])
        .code(1)
        .golden("paged library import", "input-missing-file");
    fx.run(&["library", "import", "junk.idml", "--library", "lib"])
        .code(1)
        .golden("paged library import", "input-not-a-package");
    fx.run(&[
        "library",
        "import",
        "brochure.paged",
        "--library",
        "lib",
        "--name",
        "Brochure",
    ])
    .code(1)
    .golden("paged library import", "input-bad-name");
    fx.run(&["library", "import", "brochure.paged", "--library", "lib"])
        .code(0)
        .golden("paged library import", "named-after-the-file");
    fx.run(&["library", "import", "brochure.paged", "--library", "lib"])
        .code(1)
        .golden("paged library import", "input-name-taken");
    fx.run(&[
        "library",
        "import",
        "brochure.paged",
        "--library",
        "lib",
        "--name",
        "copy-2",
    ])
    .code(0)
    .golden("paged library import", "explicit-name");
}

/// `push`, `pull` and `clone` against the sync routes in this process
/// (`library_sync.rs` tests what they do).
#[test]
fn library_sync() {
    covers!("cli:paged library push");
    covers!("cli:paged library pull");
    covers!("cli:paged library clone");
    let server = paged_sync::testing::TestServer::start().unwrap();
    let fx = Fx::new("library-sync").env("PAGED_SERVER_TOKEN", paged_sync::testing::TOKEN);
    let check = |run: Run, command: &str, golden: &str| {
        run.mask(&server.url, "<SERVER>").golden(command, golden);
    };
    fx.help("paged library push");
    fx.help("paged library pull");
    fx.help("paged library clone");
    fx.run(&["library", "push"])
        .code(2)
        .golden("paged library push", "usage-no-document");
    fx.run(&["library", "pull"])
        .code(2)
        .golden("paged library pull", "usage-no-document");
    fx.run(&["library", "clone", "brochure"])
        .code(2)
        .golden("paged library clone", "usage-no-server");
    fx.seeded("brochure.paged");
    fx.run(&["library", "import", "brochure.paged"]).code(0);
    fx.run(&["library", "push", "brochure"])
        .code(1)
        .golden("paged library push", "input-no-server");
    check(
        fx.run(&["library", "pull", "brochure", "--server", &server.url])
            .code(1),
        "paged library pull",
        "input-not-on-the-server",
    );
    check(
        fx.run(&["library", "push", "brochure", "--server", &server.url])
            .code(0),
        "paged library push",
        "a-new-document",
    );
    check(
        fx.run(&["library", "pull", "brochure"]).code(0),
        "paged library pull",
        "up-to-date",
    );
    check(
        fx.run(&["library", "clone", "brochure", "--server", &server.url])
            .code(1),
        "paged library clone",
        "input-name-taken",
    );
    check(
        fx.run(&[
            "library",
            "clone",
            "brochure",
            "--server",
            &server.url,
            "--name",
            "copy",
        ])
        .code(0),
        "paged library clone",
        "under-another-name",
    );
}

/// `<name>\t<head>`: the head is a content hash, masked by the golden.
#[test]
fn library_list() {
    covers!("cli:paged library list");
    let fx = Fx::new("library-list");
    fx.help("paged library list");
    fx.run(&["library", "list", "--library", "lib", "extra"])
        .code(2)
        .golden("paged library list", "usage-unexpected-argument");
    fx.run(&["library", "list", "--library", "lib"])
        .code(0)
        .golden("paged library list", "empty");
    fx.seeded("brochure.paged");
    fx.run(&["library", "import", "brochure.paged", "--library", "lib"])
        .code(0);
    fx.run(&["library", "list", "--library", "lib"])
        .code(0)
        .golden("paged library list", "one-document");
    // The default library is `$HOME/.paged/library` (HOME is the fixture).
    fx.run(&["library", "import", "brochure.paged"]).code(0);
    fx.run(&["library", "list"])
        .code(0)
        .golden("paged library list", "default-library");
    assert!(
        fx.exists(".paged/library"),
        "the default library is under HOME"
    );
    // A library whose document record is not JSON is an input error.
    fx.write("broken/repos/brochure/meta.json", "not json");
    fx.write("broken/repos/brochure/refs.json", "{}");
    fx.run(&["library", "list", "--library", "broken"])
        .code(1)
        .golden("paged library list", "input-corrupt-record");
}

// ── session and paged-run ───────────────────────────────────────────

/// The requests a session golden sends: the original commands, a script,
/// the refusals (an unknown command, a line that is not JSON, a backend
/// the CLI will not fake), then `quit`.
fn session_requests() -> String {
    [
        json!({"cmd": "pages"}).to_string(),
        json!({"cmd": "new-blank", "width": 200, "height": 100}).to_string(),
        json!({"cmd": "pages"}).to_string(),
        json!({"cmd": "run-script", "source": "console.log(JSON.parse(paged.pages()).length)"})
            .to_string(),
        json!({"cmd": "digest"}).to_string(),
        json!({"cmd": "render", "page": 0, "dpi": 36, "out": "p.png"}).to_string(),
        json!({"cmd": "render", "page": 0, "backend": "vello", "out": "q.png"}).to_string(),
        json!({"cmd": "export", "format": "paged", "out": "s.paged"}).to_string(),
        json!({"cmd": "nope"}).to_string(),
        "not json".to_string(),
        json!({"cmd": "quit"}).to_string(),
    ]
    .join("\n")
        + "\n"
}

#[test]
fn session() {
    covers!("cli:paged session");
    let fx = Fx::new("session");
    fx.help("paged session");
    fx.run(&["session", "extra"])
        .code(2)
        .golden("paged session", "usage-unexpected-argument");
    let input = session_requests();
    let r = fx.run_stdin(&["session"], Some(input.as_bytes())).code(0);
    let replies: Vec<Value> = r
        .stdout
        .lines()
        .map(|l| serde_json::from_str(l).expect("one JSON reply per line"))
        .collect();
    // A greeting, then one reply per request before `quit`.
    assert_eq!(replies.len(), input.lines().count(), "{}", r.stdout);
    assert_eq!(replies[0]["ready"], true);
    assert_eq!(
        replies[1]["ok"], false,
        "pages before a document is refused"
    );
    assert_eq!(
        replies[2]["pageIds"].as_array().map(Vec::len),
        Some(1),
        "new-blank"
    );
    assert!(replies[3]["pages"].is_array(), "pages after a document");
    assert!(fx.path("p.png").is_file(), "render wrote the page");
    assert_eq!(
        replies[7]["ok"], false,
        "the vello backend is refused, not faked"
    );
    assert!(fx.path("s.paged").is_file(), "export wrote the container");
    r.golden("paged session", "transcript");
}

#[test]
fn paged_run() {
    covers!("cli:paged-run");
    // The shim delegates; the transcript is the session's, byte for byte.
    let shim = include_str!("../../../paged-run/src/main.rs");
    assert!(
        shim.contains("paged_cli::session::run"),
        "paged-run delegates to the session"
    );
    let Some(bin) = crate::session_compat::paged_run() else {
        skip!(
            Resource::Fixtures,
            "paged-run is absent or older than the engine sources; build the whole workspace \
             (`cargo nextest run --workspace`, as CI does)"
        );
    };
    let fx = Fx::new("paged-run");
    let input = session_requests();
    let via_run = fx
        .run_bin(
            "paged-run",
            bin.to_str().unwrap(),
            &[],
            Some(input.as_bytes()),
        )
        .code(0);
    let via_paged = fx.run_stdin(&["session"], Some(input.as_bytes())).code(0);
    assert_eq!(
        via_run.stdout, via_paged.stdout,
        "paged-run answers what `paged session` answers"
    );
    // The same golden file: a difference between the two binaries is a
    // golden failure here as well as an inequality above.
    let mut expected = std::fs::read_to_string(golden_dir("paged session").join("transcript.txt"))
        .unwrap_or_default();
    expected = expected.replacen("$ paged session", "$ paged-run", 1);
    assert_eq!(
        via_run.transcript(),
        expected,
        "paged-run's transcript is the session golden"
    );
}

// ── mcp ─────────────────────────────────────────────────────────────

fn rpc(id: u64, method: &str, params: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string()
}

#[test]
fn mcp() {
    covers!("cli:paged mcp");
    let fx = Fx::new("mcp");
    fx.help("paged mcp");
    fx.run(&["mcp", "--port", "1"])
        .code(2)
        .golden("paged mcp", "usage-unknown-flag");
    fx.seeded("brochure.paged");
    fx.run(&["library", "import", "brochure.paged", "--library", "lib"])
        .code(0);
    let input = [
        rpc(
            1,
            "initialize",
            json!({"protocolVersion": "2025-06-18", "capabilities": {}}),
        ),
        json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string(),
        rpc(
            2,
            "tools/call",
            json!({"name": "list_documents", "arguments": {}}),
        ),
        rpc(
            3,
            "tools/call",
            json!({"name": "no_such_tool", "arguments": {}}),
        ),
        rpc(
            4,
            "tools/call",
            json!({"name": "describe_document", "arguments": {"document": "nope"}}),
        ),
        rpc(5, "no/such/method", json!({})),
        "{not json".to_string(),
    ]
    .join("\n")
        + "\n";
    let r = fx
        .run_stdin(&["mcp", "--library", "lib"], Some(input.as_bytes()))
        .code(0);
    let replies: Vec<Value> = r
        .stdout
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    // The notification gets no answer.
    assert_eq!(replies.len(), 6, "{}", r.stdout);
    assert_eq!(replies[0]["result"]["serverInfo"]["name"], "paged (local)");
    assert_eq!(
        replies[5]["error"]["code"], -32700,
        "a line that is not JSON"
    );
    r.golden("paged mcp", "stdio-transcript");

    // The tools this host serves, with their schemas: the surface a
    // model is shown.
    let listed = fx
        .run_stdin(
            &["mcp", "--library", "lib"],
            Some((rpc(1, "tools/list", json!({})) + "\n").as_bytes()),
        )
        .code(0);
    let names: Vec<String> = listed.json()["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .collect();
    assert!(names.contains(&"run_script".to_string()));
    assert!(
        !names.contains(&"list_live_sessions".to_string()),
        "no live sessions without a server"
    );
    listed.golden("paged mcp", "tools-list");

    // And the whole catalog, every host's tools, as paged-mcp declares it.
    let catalog: Vec<Value> = paged_mcp::tools::catalog()
        .iter()
        .map(|t| t.to_json())
        .collect();
    let text =
        serde_json::to_string_pretty(&canonical(&Value::Array(catalog), None)).unwrap() + "\n";
    check_golden(&golden_dir("paged mcp").join("tool-catalog.txt"), &text);
}

// ── serve (engine-serve) ────────────────────────────────────────────

fn free_port() -> u16 {
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .expect("a free port")
}

fn post(port: u16, body: &str) -> (u16, Value) {
    let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
    write!(
        s,
        "POST /run HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    // No status line at all is status 0: the server closed without one.
    let status: u16 = out
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let body = out
        .split_once("\r\n\r\n")
        .map(|(_, b)| b)
        .unwrap_or_default();
    (
        status,
        serde_json::from_str(body).unwrap_or(Value::String(body.to_string())),
    )
}

#[test]
fn serve() {
    covers!("cli:paged serve");
    let fx = Fx::new("serve");
    fx.help("paged serve");
    // `engine-serve` is the same command under its earlier name.
    let help = |name: &str| {
        let out = fx.run(&[name, "--help"]).code(0);
        out.stdout.clone()
    };
    assert_eq!(
        help("engine-serve"),
        help("serve"),
        "one command, two spellings"
    );
    fx.run(&["serve", "--port", "http"])
        .code(2)
        .golden("paged serve", "usage-port-not-a-number");
    // A port somebody holds: the bind fails, exit 1.
    let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = held.local_addr().unwrap().port().to_string();
    fx.run(&["serve", "--port", &port])
        .code(1)
        .mask(&port, "<PORT>")
        .golden("paged serve", "input-port-in-use");
    drop(held);

    // Success: serve, take one call, answer it.
    fx.blank("blank.paged");
    let port = free_port();
    let mut child = fx
        .command(
            env!("CARGO_BIN_EXE_paged"),
            &["serve", "--port", &port.to_string()],
        )
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn serve");
    let mut up = false;
    for _ in 0..200 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            up = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(up, "serve listens on {port}");
    let b64 = base64::engine::general_purpose::STANDARD;
    let call = json!({
        "file": b64.encode(fx.read("blank.paged")),
        "script": "console.log('pages', JSON.parse(paged.pages()).length)",
    });
    let (ok_status, ok) = post(port, &call.to_string());
    let (refused_status, refused) = post(port, &json!({"script": "1"}).to_string());
    let (bad_status, bad) = post(port, "{not json");
    let _ = child.kill();
    let out = child.wait_with_output().expect("wait");
    let greeting = String::from_utf8_lossy(&out.stderr)
        .lines()
        .next()
        .unwrap_or_default()
        .replace(&port.to_string(), "<PORT>");
    assert_eq!(ok_status, 200, "{ok}");
    assert_eq!(
        refused_status, 422,
        "a call without a document is refused: {refused}"
    );
    // finding CLI-9 (fixed): a body that is not JSON got no HTTP answer at
    // all. It is a 400 with a JSON error body.
    assert_eq!(bad_status, 400, "a body that is not JSON: {bad}");
    assert!(
        bad["error"]
            .as_str()
            .is_some_and(|e| e.contains("not JSON")),
        "{bad}"
    );
    let mask = |v: &Value| {
        let mut v = v.clone();
        if let Some(obj) = v.as_object_mut() {
            for key in ["file", "png", "pdf"] {
                if obj.get(key).is_some_and(Value::is_string) {
                    obj.insert(key.into(), json!("<BASE64>"));
                }
            }
        }
        serde_json::to_string_pretty(&canonical(&v, None)).unwrap()
    };
    let transcript = format!(
        "$ paged serve --port <PORT>\n--- stderr (first line)\n{greeting}\n\
         --- POST /run (blank document, a script)\n{ok_status}\n{}\n\
         --- POST /run (no document)\n{refused_status}\n{}\n\
         --- POST /run (not JSON)\n{bad_status}\n{}\n",
        mask(&ok),
        mask(&refused),
        mask(&bad),
    );
    check_golden(&golden_dir("paged serve").join("call.txt"), &transcript);
}

/// A template: `headline`, a text field of at most 20 characters ("Old
/// title"), beside a frame the template does not open.
const TEMPLATE_AUTHOR: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const pages = parse(paged.pages());
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const frame = paged.insertTextFrame(pages[0].selfId, [72, 72, 200, 300]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "Old title");
paged.setPluginMetadata(String(frame), "x-paged:template",
  JSON.stringify({ v: 1, data: { field: { name: "headline", kind: "text", constraints: { maxLength: 20 } } } }));
paged.insertFrame(pages[0].selfId, [300, 72, 360, 200]);
"#;

fn template_fixture(tag: &str) -> Fx {
    let fx = Fx::new(tag);
    fx.blank("blank.paged");
    fx.write("author.js", TEMPLATE_AUTHOR);
    fx.run(&[
        "script",
        "blank.paged",
        "author.js",
        "--role",
        "author",
        "-o",
        "t.paged",
    ])
    .code(0);
    fx
}

/// Engine ADR 1017: a text field written in the styles and breaks its
/// author allows, and an alternates field choosing one of two frames.
const STYLED_AUTHOR: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const pages = parse(paged.pages());
paged.createCharacterStyle({ selfId: "CharacterStyle/Bold", name: "Bold" });
paged.createCharacterStyle({ selfId: "CharacterStyle/Italic", name: "Italic" });
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const frame = paged.insertTextFrame(pages[0].selfId, [72, 72, 200, 300]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "Old title");
paged.setPluginMetadata(String(frame), "x-paged:template",
  JSON.stringify({ v: 1, data: { field: { name: "headline", kind: "text",
    constraints: { allowedStyles: ["Bold"], breaks: "none" } } } }));
const left = paged.insertFrame(pages[0].selfId, [300, 72, 360, 200]);
const right = paged.insertFrame(pages[0].selfId, [300, 220, 360, 340]);
const prop = (id, path, value) => ({ op: "setElementProperty",
  args: { elementId: { kind: "rectangle", id: String(id).split(":").pop() }, path, value } });
paged.batch([
  prop(left, "itemName", { type: "text", value: "left" }),
  prop(right, "itemName", { type: "text", value: "right" }),
  prop(right, "elementVisible", { type: "bool", value: false }),
]);
paged.setDocumentMetadata("x-paged:template", JSON.stringify({ v: 1, data: {
  alternates: { layout: { name: "layout", kind: "alternates", members: ["left", "right"] } } } }));
"#;

#[test]
fn template_styled_values_and_alternates() {
    let fx = Fx::new("template-styled");
    fx.blank("blank.paged");
    fx.write("author.js", STYLED_AUTHOR);
    fx.run(&[
        "script",
        "blank.paged",
        "author.js",
        "--role",
        "author",
        "-o",
        "t.paged",
    ])
    .code(0);
    let fields = fx.run(&["template", "fields", "t.paged"]).code(0);
    assert!(
        fields.stdout.contains("styles: Bold; breaks: none"),
        "{}",
        fields.stdout
    );
    assert!(
        fields.stdout.contains("alternates: left | right"),
        "{}",
        fields.stdout
    );
    fx.run(&[
        "template",
        "fill",
        "t.paged",
        "--values",
        r#"{"headline":[{"text":"Ada "},{"text":"Lovelace","style":"Bold"}],"layout":"right"}"#,
        "-o",
        "filled.paged",
    ])
    .code(0);
    let got = fx
        .run(&["template", "fields", "filled.paged", "--json"])
        .code(0)
        .json();
    let value = |name: &str| {
        got["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["field"]["name"] == name)
            .map(|f| f["value"].clone())
            .unwrap()
    };
    assert_eq!(
        value("headline"),
        serde_json::json!({ "kind": "runs", "runs": [
            { "text": "Ada " }, { "text": "Lovelace", "style": "Bold" }
        ] })
    );
    assert_eq!(
        value("layout"),
        serde_json::json!({ "kind": "alternate", "member": "right" })
    );
    fx.run(&["template", "check", "t.paged", "filled.paged"])
        .code(0);
    for refused in [
        r#"{"headline":[{"text":"Ada","style":"Italic"}]}"#,
        r#"{"headline":"two\nlines"}"#,
        r#"{"layout":"middle"}"#,
    ] {
        let r = fx
            .run(&[
                "template", "fill", "t.paged", "--values", refused, "-o", "no.paged",
            ])
            .code(1);
        assert!(r.stderr.contains("do not fit"), "{}", r.stderr);
    }
    assert!(!fx.exists("no.paged"));
}

#[test]
fn template_group() {
    covers!("cli:paged template");
    let fx = Fx::new("template");
    fx.help("paged template");
    fx.run(&["template"])
        .code(2)
        .golden("paged template", "usage-no-subcommand");
}

#[test]
fn template_fields() {
    covers!("cli:paged template fields");
    let fx = template_fixture("template-fields");
    fx.help("paged template fields");
    fx.run(&["template", "fields"])
        .code(2)
        .golden("paged template fields", "usage-no-document");
    fx.run(&["template", "fields", "missing.paged"])
        .code(1)
        .golden("paged template fields", "input-missing-file");
    fx.run(&["template", "fields", "t.paged"])
        .code(0)
        .golden("paged template fields", "text");
}

#[test]
fn template_fill() {
    covers!("cli:paged template fill");
    let fx = template_fixture("template-fill");
    fx.help("paged template fill");
    fx.run(&["template", "fill", "t.paged", "-o", "out.paged"])
        .code(2)
        .golden("paged template fill", "usage-no-values");
    fx.run(&[
        "template",
        "fill",
        "t.paged",
        "--values",
        r#"{"headline":"A title much longer than twenty"}"#,
        "-o",
        "refused.paged",
    ])
    .code(1)
    .golden("paged template fill", "input-value-too-long");
    assert!(!fx.exists("refused.paged"));
    fx.run(&[
        "template",
        "fill",
        "t.paged",
        "--values",
        r#"{"headline":"Ada Example"}"#,
        "-o",
        "filled.paged",
    ])
    .code(0)
    .golden("paged template fill", "filled");
}

#[test]
fn template_check() {
    covers!("cli:paged template check");
    let fx = template_fixture("template-check");
    fx.help("paged template check");
    fx.run(&[
        "template",
        "fill",
        "t.paged",
        "--values",
        r#"{"headline":"Ada Example"}"#,
        "-o",
        "filled.paged",
    ])
    .code(0);
    fx.run(&["template", "check", "t.paged"])
        .code(2)
        .golden("paged template check", "usage-no-filled");
    fx.run(&["template", "check", "t.paged", "missing.paged"])
        .code(1)
        .golden("paged template check", "input-missing-file");
    fx.run(&["template", "check", "t.paged", "filled.paged"])
        .code(0)
        .golden("paged template check", "clean");
    fx.write(
        "move.js",
        r#"const f = JSON.parse(JSON.stringify(paged.query("rectangle")));
           paged.set(Array.isArray(f) ? f[0] : JSON.parse(f)[0], "frameBounds", [320, 90, 380, 220]);"#,
    );
    fx.run(&["script", "filled.paged", "move.js", "-o", "tampered.paged"])
        .code(0);
    fx.run(&["template", "check", "t.paged", "tampered.paged"])
        .code(1)
        .golden("paged template check", "changed-outside-the-fields");
}

#[test]
fn template_kinds() {
    covers!("cli:paged template kinds");
    let fx = Fx::new("template-kinds");
    fx.help("paged template kinds");
    fx.run(&["template", "kinds", "extra"])
        .code(2)
        .golden("paged template kinds", "usage-extra-argument");
    fx.run(&["template", "kinds"])
        .code(0)
        .golden("paged template kinds", "text");
}

#[test]
fn template_ingest() {
    covers!("cli:paged template ingest");
    let fx = template_fixture("template-ingest");
    fx.help("paged template ingest");
    fx.run(&["template", "ingest", "t.paged"])
        .code(2)
        .golden("paged template ingest", "usage-no-out");
    fx.run(&["template", "ingest", "missing.paged", "-o", "out.paged"])
        .code(1)
        .golden("paged template ingest", "input-missing-file");
    fx.write(
        "name.js",
        r#"paged.set(JSON.parse(paged.query("rectangle"))[0], "itemName", "photo");"#,
    );
    fx.run(&["script", "t.paged", "name.js", "-o", "named.paged"])
        .code(0);
    fx.run(&[
        "template",
        "ingest",
        "named.paged",
        "--names",
        "-o",
        "out.paged",
    ])
    .code(0)
    .golden("paged template ingest", "names");
}

/// A document whose rectangle carries paged.data's label (a property and a
/// variable binding, a source and two queries, one the guard refuses), and
/// the source's file.
fn data_fixture(tag: &str) -> Fx {
    let fx = Fx::new(tag);
    fx.blank("blank.paged");
    fx.write("author.js", crate::data_cli::AUTHOR);
    fx.run(&["script", "blank.paged", "author.js", "-o", "bound.paged"])
        .code(0);
    fx.write("products.csv", "name,opacity\nAda,40\nGrace,75\n");
    fx
}

#[test]
fn data_group() {
    covers!("cli:paged data");
    let fx = Fx::new("data");
    fx.help("paged data");
    fx.run(&["data"])
        .code(2)
        .golden("paged data", "usage-no-subcommand");
}

#[test]
fn data_bindings() {
    covers!("cli:paged data bindings");
    let fx = data_fixture("data-bindings");
    fx.help("paged data bindings");
    fx.run(&["data", "bindings"])
        .code(2)
        .golden("paged data bindings", "usage-no-document");
    fx.run(&["data", "bindings", "missing.paged"])
        .code(1)
        .golden("paged data bindings", "input-missing-file");
    fx.run(&["data", "bindings", "bound.paged"])
        .code(0)
        .golden("paged data bindings", "text");
}

#[test]
fn data_apply() {
    covers!("cli:paged data apply");
    let fx = data_fixture("data-apply");
    fx.help("paged data apply");
    fx.run(&["data", "apply"])
        .code(2)
        .golden("paged data apply", "usage-no-document");
    fx.run(&["data", "apply", "bound.paged", "--source", "nope"])
        .code(1)
        .golden("paged data apply", "input-bad-source");
    fx.run(&[
        "data",
        "apply",
        "bound.paged",
        "--source",
        "products=products.csv",
        "--record",
        "1",
        "-o",
        "grace.paged",
    ])
    .code(0)
    .golden("paged data apply", "record-1");
}

#[test]
fn data_candidate() {
    covers!("cli:paged data candidate");
    let fx = data_fixture("data-candidate");
    fx.help("paged data candidate");
    fx.run(&["data", "candidate"])
        .code(2)
        .golden("paged data candidate", "usage-no-document");
    fx.run(&["data", "candidate", "bound.paged", "--source", "nope"])
        .code(1)
        .golden("paged data candidate", "input-bad-source");
    fx.run(&[
        "data",
        "candidate",
        "bound.paged",
        "--source",
        "products=products.csv",
        "--record",
        "1",
    ])
    .code(0)
    .golden("paged data candidate", "record-1");
}

#[test]
fn data_override() {
    covers!("cli:paged data override");
    let fx = data_fixture("data-override");
    fx.help("paged data override");
    fx.run(&["data", "override"])
        .code(2)
        .golden("paged data override", "usage-no-document");
    fx.run(&[
        "data",
        "override",
        "bound.paged",
        "--binding",
        "v_name",
        "--value",
        "x",
        "--source",
        "nope",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged data override", "input-bad-source");
    fx.run(&[
        "data",
        "override",
        "bound.paged",
        "--binding",
        "v_name",
        "--value",
        "Countess of Lovelace",
        "--source",
        "products=products.csv",
        "--record",
        "0",
        "-o",
        "kept.paged",
    ])
    .code(0)
    .golden("paged data override", "record-0");
}

#[test]
fn data_compose() {
    covers!("cli:paged data compose");
    let fx = data_fixture("data-compose");
    fx.help("paged data compose");
    fx.run(&["data", "compose"])
        .code(2)
        .golden("paged data compose", "usage-no-document");
    fx.run(&[
        "data",
        "compose",
        "bound.paged",
        "--group",
        "g",
        "--query",
        "q",
        "--source",
        "nope",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged data compose", "input-bad-source");
}

#[test]
fn data_publish() {
    covers!("cli:paged data publish");
    let fx = data_fixture("data-publish");
    fx.help("paged data publish");
    fx.run(&["data", "publish"])
        .code(2)
        .golden("paged data publish", "usage-no-document");
    fx.run(&[
        "data",
        "publish",
        "bound.paged",
        "--source",
        "nope",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged data publish", "input-bad-source");
    // Its query reaches for a file: the run is withheld, nothing written.
    fx.run(&[
        "data",
        "publish",
        "bound.paged",
        "--source",
        "products=products.csv",
        "--record",
        "1",
        "--date",
        "2026-12-12",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged data publish", "withheld");
}

#[test]
fn snippet() {
    covers!("cli:paged snippet");
    covers!("cli:paged snippet export");
    covers!("cli:paged snippet place");
    let fx = Fx::new("snippet");
    fx.seeded("doc.paged");
    fx.blank("blank.paged");
    fx.help("paged snippet");
    fx.help("paged snippet export");
    fx.help("paged snippet place");
    fx.run(&["snippet"])
        .code(2)
        .golden("paged snippet", "usage-no-subcommand");
    fx.run(&["snippet", "export", "doc.paged", "-o", "x.idms"])
        .code(2)
        .golden("paged snippet export", "usage-no-items");
    fx.run(&[
        "snippet",
        "export",
        "doc.paged",
        "--items",
        "page:1",
        "-o",
        "x.idms",
    ])
    .code(1)
    .golden("paged snippet export", "input-not-an-item");
    fx.run(&[
        "snippet",
        "export",
        "doc.paged",
        "--items",
        "textFrame:u1",
        "-o",
        "one.idms",
    ])
    .code(0)
    .golden("paged snippet export", "one-frame");
    fx.run(&["snippet", "place", "blank.paged"])
        .code(2)
        .golden("paged snippet place", "usage-no-snippet");
    fx.write("bad.idms", "<Document/>");
    fx.run(&[
        "snippet",
        "place",
        "blank.paged",
        "bad.idms",
        "-o",
        "x.paged",
    ])
    .code(1)
    .golden("paged snippet place", "input-no-items");
    fx.run(&[
        "snippet",
        "place",
        "blank.paged",
        "one.idms",
        "--at",
        "36,36",
        "-o",
        "placed.paged",
    ])
    .code(0)
    .golden("paged snippet place", "at-a-point");
}

#[test]
fn preflight() {
    covers!("cli:paged preflight");
    let fx = Fx::new("preflight");
    fx.blank("blank.paged");
    fx.help("paged preflight");
    fx.run(&["preflight"])
        .code(2)
        .golden("paged preflight", "usage-no-document");
    fx.run(&["preflight", "missing.paged"])
        .code(1)
        .golden("paged preflight", "input-missing-file");
    fx.run(&["preflight", "blank.paged", "--profile", "press"])
        .code(1)
        .golden("paged preflight", "input-unknown-profile");
    fx.run(&["preflight", "blank.paged"])
        .code(0)
        .golden("paged preflight", "blank");
    // Against a printer's specification; no CMYK profile, so no output
    // intent, which `--strict` fails on.
    fx.run(&["preflight", "blank.paged", "--profile", "print"])
        .code(0)
        .golden("paged preflight", "print");
    fx.run(&["preflight", "blank.paged", "--profile", "print", "--strict"])
        .code(1);
    fx.write("spec.json", r#"{ "bleedPt": 0 }"#);
    fx.run(&["preflight", "blank.paged", "--spec", "spec.json"])
        .code(0)
        .golden("paged preflight", "print-spec");
    fx.write("typo.json", r#"{ "bleed": 0 }"#);
    fx.run(&["preflight", "blank.paged", "--spec", "typo.json"])
        .code(1);
    // The design checks: a picture without an alternative text, text too
    // small to read.
    fx.placed("placed.paged");
    let story = fx.run(&["query", "placed.paged", "story"]).code(0).stdout;
    let story = story.trim().trim_start_matches("story:");
    let small = format!("storyRange:{story}@0..5");
    let set = [
        "set",
        "placed.paged",
        &small,
        "characterFontSize",
        "4",
        "-o",
        "design.paged",
    ];
    fx.run(&set).code(0);
    fx.run(&["preflight", "design.paged", "--profile", "design"])
        .code(0)
        .golden("paged preflight", "design");
    // A finished PDF is read back.
    fx.run(&["export", "blank.paged", "-o", "blank.pdf"])
        .code(0);
    fx.run(&["preflight", "blank.pdf", "--strict"])
        .code(0)
        .golden("paged preflight", "finished-pdf");
    fx.run(&["preflight", "blank.pdf", "--profile", "print"])
        .code(1);
}

/// Engine ADR 1388: one name approves; a contract the document breaks, or
/// one that is not there, is not signed and nothing is written.
#[test]
fn sign_off() {
    covers!("cli:paged sign-off");
    let fx = Fx::new("sign-off");
    fx.blank("blank.paged");
    let contract = |contract: &str, out: &str| {
        fx.write(
            "contract.js",
            format!(
                r#"const d = paged.open("blank.paged");
                   paged.setDocumentMetadata("x-paged:contract", JSON.stringify({{ v: 1, data: {contract} }}));
                   d.save("{out}");"#
            ),
        );
        fx.run(&["script", "contract.js"]).code(0);
    };
    let draft = r#"approval: { status: "draft", reviewers: [] }"#;
    contract(
        &format!(r#"{{ standard: "pdf17", {draft} }}"#),
        "draft.paged",
    );
    contract(
        &format!(r#"{{ standard: "pdf17", page: {{ widthPt: 10, heightPt: 10 }}, {draft} }}"#),
        "broken.paged",
    );
    fx.help("paged sign-off");
    fx.run(&["sign-off"])
        .code(2)
        .golden("paged sign-off", "usage-no-document");
    let sign = |doc: &str, code: i32, name: &str| {
        fx.run(&[
            "sign-off",
            doc,
            "--by",
            "Ada Reader",
            "--at",
            "1000",
            "-o",
            "signed.paged",
        ])
        .code(code)
        .golden("paged sign-off", name);
    };
    sign("blank.paged", 1, "no-contract");
    sign("broken.paged", 1, "blocked");
    assert!(
        !fx.path("signed.paged").exists(),
        "a blocked sign-off writes nothing"
    );
    sign("draft.paged", 0, "approved");
}

#[test]
fn data_merge() {
    covers!("cli:paged data merge");
    let fx = Fx::new("data-merge");
    let lane = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge");
    let copy = |from: &str, to: &str| {
        fx.write(to, std::fs::read(lane.join(from)).expect("the merge lane"));
    };
    copy("templates/multi-record-grid.idml", "template.idml");
    copy("csv/multi-record-grid.csv", "data.csv");
    // The template declares InDesign's CMYK profile by name: a machine that
    // has it installed converts with it, another says it does not (a
    // notice on stderr). What the merge prints is the same on both.
    let installed = |s: &str| -> String {
        s.lines()
            .filter(|l| !l.starts_with("colour: no installed profile matches"))
            .map(|l| format!("{l}\n"))
            .collect()
    };
    fx.help("paged data merge");
    fx.run(&["data", "merge", "template.idml"])
        .code(2)
        .golden("paged data merge", "usage-no-source");
    fx.run(&[
        "data",
        "merge",
        "template.idml",
        "--source",
        "data.csv",
        "--records",
        "99",
        "-o",
        "merged.paged",
    ])
    .code(1)
    .map_stderr(installed)
    .golden("paged data merge", "input-no-such-record");
    fx.run(&[
        "data",
        "merge",
        "template.idml",
        "--source",
        "data.csv",
        "--per-page",
        "multiple",
        "--row-spacing",
        "12",
        "--column-spacing",
        "18",
        "-o",
        "merged.paged",
    ])
    .code(0)
    .map_stderr(installed)
    .golden("paged data merge", "multiple");
}

/// A small batch job: two regions, one record-flow binding, a two-frame chain.
pub const BATCH_JOB: &str = r#"{
  "today": 0,
  "locale": "de",
  "payload": {
    "queries": [{ "id": "q1", "sql": "", "params": [], "shape": { "shape": "recordStream" } }],
    "templates": [{
      "id": "tmpl",
      "fields": [{ "label": "", "expr": "name" }, { "label": "$", "expr": "CURRENCY(price)" }],
      "lineHeightPt": 10.0
    }],
    "bindings": [{
      "id": "rf", "kind": "recordFlow", "chain": "chain", "query": "q1", "template": "tmpl",
      "options": { "groupBy": ["region"], "repeatHeader": true, "continuedMarker": true }
    }]
  },
  "results": {
    "q1": {
      "schema": { "fields": [
        { "name": "region", "ty": "text", "nullable": true },
        { "name": "name", "ty": "text", "nullable": true },
        { "name": "price", "ty": "float", "nullable": true }
      ]},
      "columns": [
        [{ "t": "text", "v": "east" }, { "t": "text", "v": "west" }],
        [{ "t": "text", "v": "Store E" }, { "t": "text", "v": "Store W" }],
        [{ "t": "number", "v": 9.99 }, { "t": "number", "v": 19.99 }]
      ],
      "row_count": 2
    }
  },
  "binding": "rf",
  "mode": { "mode": "perGroup", "by": ["region"] },
  "chain": [
    { "frame": "f0", "page": "p0", "heightPt": 200.0 },
    { "frame": "f1", "page": "p1", "heightPt": 200.0 }
  ]
}"#;

#[test]
fn data_batch() {
    covers!("cli:paged data batch");
    let fx = Fx::new("data-batch");
    fx.help("paged data batch");
    fx.run(&["data", "batch"])
        .code(2)
        .golden("paged data batch", "usage-no-job");
    fx.run(&["data", "batch", "missing.json"])
        .code(1)
        .golden("paged data batch", "input-missing-file");
    fx.write("bad.json", "{ not json");
    fx.run(&["data", "batch", "bad.json"])
        .code(1)
        .golden("paged data batch", "input-invalid-job");
    fx.write("job.json", BATCH_JOB);
    fx.run(&["data", "batch", "job.json"])
        .code(0)
        .golden("paged data batch", "job-file");
    fx.run_stdin(&["data", "batch", "-"], Some(BATCH_JOB.as_bytes()))
        .code(0)
        .golden("paged data batch", "job-stdin");
}

// ── ids ─────────────────────────────────────────────────────────────

#[test]
fn ids() {
    covers!("cli:paged ids");
    let fx = Fx::new("ids");
    fx.help("paged ids");
    fx.run(&["ids"])
        .code(2)
        .golden("paged ids", "usage-no-subcommand");
}

#[test]
fn ids_wsdl() {
    covers!("cli:paged ids wsdl");
    let fx = Fx::new("ids-wsdl");
    fx.help("paged ids wsdl");
    fx.run(&["ids", "wsdl", "--port", "1"])
        .code(2)
        .golden("paged ids wsdl", "usage-unknown-flag");
    fx.run(&[
        "ids",
        "wsdl",
        "--location",
        "http://ids.example:18383/service",
    ])
    .code(0)
    .golden("paged ids wsdl", "description");
}

#[test]
fn ids_run() {
    covers!("cli:paged ids run");
    let fx = Fx::new("ids-run");
    fx.help("paged ids run");
    fx.write(
        "hello.jsx",
        "$.writeln('Hello, ' + app.scriptArgs.getValue('who'));\n1 + 1\n",
    );
    fx.write("broken.jsx", "// no such name\nnotDefined.x;\n");
    fx.run(&["ids", "run", "hello.jsx", "--arg", "who"])
        .code(2)
        .golden("paged ids run", "usage-arg-without-value");
    fx.run(&["ids", "run", "hello.jsx", "--arg", "who=paged"])
        .code(0)
        .golden("paged ids run", "result");
    fx.run(&["ids", "run", "hello.jsx", "--arg", "who=paged", "--json"])
        .code(0)
        .golden("paged ids run", "json");
    fx.run(&["ids", "run", "broken.jsx"])
        .code(1)
        .golden("paged ids run", "input-script-error");
    fx.run(&["ids", "run", "hello.jsx", "--lang", "applescript"])
        .code(1)
        .golden("paged ids run", "input-applescript");
    fx.run(&["ids", "run", "missing.jsx"])
        .code(1)
        .golden("paged ids run", "input-missing-script");
}

/// One SOAP call on a connection of its own: the status and the body.
fn soap_post(port: u16, body: &str) -> (u16, String) {
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/"><SOAP-ENV:Body>{body}</SOAP-ENV:Body></SOAP-ENV:Envelope>"#
    );
    let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
    write!(
        s,
        "POST /service HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\ncontent-type: text/xml; charset=utf-8\r\ncontent-length: {}\r\n\r\n{xml}",
        xml.len()
    )
    .unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    let status = out
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let body = out
        .split_once("\r\n\r\n")
        .map(|(_, b)| b.to_string())
        .unwrap_or_default();
    (status, body)
}

#[test]
fn ids_serve() {
    covers!("cli:paged ids serve");
    let fx = Fx::new("ids-serve");
    // `--help` and `-help` both print the server's own usage.
    fx.help("paged ids serve");
    fx.run(&["ids", "serve"])
        .code(2)
        .golden("paged ids serve", "usage-no-port");
    fx.run(&["ids", "serve", "-port", "1", "-turbo"])
        .code(2)
        .golden("paged ids serve", "usage-unknown-flag");
    let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = held.local_addr().unwrap().port().to_string();
    fx.run(&["ids", "serve", "-port", &port])
        .code(1)
        .mask(&port, "<PORT>")
        .golden("paged ids serve", "input-port-in-use");
    drop(held);

    // Success: serve, answer a RunScript and a BeginSession.
    let port = free_port();
    let mut child = fx
        .command(
            env!("CARGO_BIN_EXE_paged"),
            &["ids", "serve", "-port", &port.to_string()],
        )
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn ids serve");
    let mut up = false;
    for _ in 0..200 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            up = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(up, "ids serve listens on {port}");
    let (run_status, run) = soap_post(
        port,
        "<IDSP:RunScript><runScriptParameters><scriptText>1+1</scriptText><scriptLanguage>javascript</scriptLanguage></runScriptParameters></IDSP:RunScript>",
    );
    let (begin_status, begin) = soap_post(port, "<IDSP:BeginSession/>");
    let (bad_status, bad) = soap_post(port, "<IDSP:Explode/>");
    let _ = child.kill();
    let out = child.wait_with_output().expect("wait");
    let greeting = String::from_utf8_lossy(&out.stderr)
        .lines()
        .next()
        .unwrap_or_default()
        .replace(&port.to_string(), "<PORT>");
    assert_eq!(run_status, 200, "{run}");
    assert!(
        run.contains(r#"<data xsi:type="xsd:long">2</data>"#),
        "{run}"
    );
    assert_eq!(begin_status, 200, "{begin}");
    assert_eq!(bad_status, 500, "{bad}");
    let transcript = format!(
        "$ paged ids serve -port <PORT>\n--- stderr (first line)\n{greeting}\n\
         --- RunScript 1+1\n{run_status}\n{run}\n\
         --- BeginSession\n{begin_status}\n{begin}\n\
         --- an operation the service does not have\n{bad_status}\n{bad}\n"
    );
    check_golden(&golden_dir("paged ids serve").join("call.txt"), &transcript);
}
