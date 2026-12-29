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

//! `paged mcp` end to end: the real binary over stdio, a library on disk, the
//! engine run natively. What Claude Desktop or Claude Code would do with no
//! server: list, open, script, render, save as an agent's version, propose.
//! And with no file at all: create a document, build it, export the PDF.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{json, Value};

struct Mcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next: u64,
}

impl Mcp {
    fn spawn(library: &std::path::Path) -> Mcp {
        let mut child = Command::new(env!("CARGO_BIN_EXE_paged"))
            .args(["mcp", "--library"])
            .arg(library)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Mcp {
            child,
            stdin,
            stdout,
            next: 0,
        }
    }

    fn send(&mut self, msg: Value) {
        writeln!(self.stdin, "{msg}").unwrap();
        self.stdin.flush().unwrap();
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        self.send(json!({ "jsonrpc": "2.0", "id": self.next, "method": method, "params": params }));
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    fn tool(&mut self, name: &str, args: Value) -> Result<Value, String> {
        let r = self.rpc("tools/call", json!({ "name": name, "arguments": args }));
        let res = &r["result"];
        if res["isError"] == true {
            return Err(res.to_string());
        }
        Ok(res
            .get("structuredContent")
            .cloned()
            .unwrap_or_else(|| res["content"].clone()))
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn paged(args: &[&str]) {
    let s = Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(args)
        .status()
        .unwrap();
    assert!(s.success(), "paged {args:?}");
}

#[test]
fn a_model_works_on_a_local_document_with_no_server() {
    let dir = std::env::temp_dir().join(format!("paged-mcp-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("brochure.paged");
    let lib = dir.join("library");
    paged(&["new", "--size", "a5", "--out", file.to_str().unwrap()]);
    paged(&[
        "library",
        "import",
        file.to_str().unwrap(),
        "--library",
        lib.to_str().unwrap(),
    ]);

    let mut mcp = Mcp::spawn(&lib);
    let init = mcp.rpc(
        "initialize",
        json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
    );
    assert_eq!(init["result"]["serverInfo"]["name"], "paged (local)");
    mcp.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    let tools = mcp.rpc("tools/list", json!({}));
    let names: Vec<&str> = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"run_script") && !names.contains(&"list_live_sessions"));

    let docs = mcp.tool("list_documents", json!({})).unwrap();
    assert_eq!(docs["documents"][0]["name"], "brochure");

    mcp.tool("open_document", json!({ "document": "brochure" }))
        .unwrap();
    let script = r#"
        const pages = paged.pages();
        const list = typeof pages === "string" ? JSON.parse(pages) : pages;
        const frame = paged.insertTextFrame(list[0].selfId, [72, 72, 200, 360]);
        const stories = paged.stories();
        const all = typeof stories === "string" ? JSON.parse(stories) : stories;
        paged.insertText(all[all.length - 1].selfId, 0, "Hello from a model");
        console.log(frame);
    "#;
    let ran = mcp.tool("run_script", json!({ "source": script })).unwrap();
    assert!(ran["result"]["error"].is_null(), "{ran}");

    let page = mcp.rpc(
        "tools/call",
        json!({ "name": "render_page", "arguments": { "page": 1 } }),
    );
    let image = &page["result"]["content"][0];
    assert_eq!(image["type"], "image");
    assert!(
        image["data"].as_str().unwrap().starts_with("iVBOR"),
        "a PNG"
    );

    let saved = mcp
        .tool("save_document", json!({ "message": "Add a headline" }))
        .unwrap();
    let branch = saved["ref"].as_str().unwrap().to_string();
    assert!(branch.starts_with("agent/local-"));
    let history = mcp
        .tool("history", json!({ "document": "brochure", "ref": branch }))
        .unwrap();
    assert_eq!(history["versions"][0]["agent"], true);
    assert_eq!(history["versions"][0]["for"], "user:local");
    assert_eq!(
        mcp.tool("history", json!({ "document": "brochure" }))
            .unwrap()["versions"]
            .as_array()
            .unwrap()
            .len(),
        1,
        "main is untouched"
    );

    let refused = mcp.tool("commit_parts", json!({ "document": "brochure", "branch": "main", "message": "x", "parts": [{ "path": "x.txt", "text": "x" }] }));
    assert!(refused.unwrap_err().contains("may not write"));

    let proposed = mcp
        .tool(
            "propose_change",
            json!({ "document": "brochure", "branch": branch, "title": "Headline" }),
        )
        .unwrap();
    assert_eq!(proposed["change_request"]["status"], "open");
    let api = mcp
        .tool("lookup_api", json!({ "query": "insertTextFrame" }))
        .unwrap();
    assert!(api["matches"].as_u64().unwrap() > 0);
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Two assistants on one branch: the second save would undo the first, so it
/// is refused, and main opened again gets a branch of its own.
#[test]
fn a_save_never_undoes_what_another_client_saved() {
    let dir = std::env::temp_dir().join(format!("paged-mcp-stale-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let lib = dir.join("library");
    let connect = || {
        let mut mcp = Mcp::spawn(&lib);
        mcp.rpc(
            "initialize",
            json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
        );
        mcp
    };
    let frame = |mcp: &mut Mcp, x: u32| {
        let source = format!(
            "paged.insertFrame(paged.pages()[0].selfId, [{x}, 10, {}, 50]);",
            x + 40
        );
        mcp.tool("run_script", json!({ "source": source })).unwrap();
    };
    let mut one = connect();
    one.tool(
        "create_document",
        json!({ "name": "poster", "width": 300, "height": 300 }),
    )
    .unwrap();
    frame(&mut one, 10);
    let first = one.tool("save_document", json!({})).unwrap();
    let branch = first["ref"].as_str().unwrap().to_string();

    let mut two = connect();
    let open = json!({ "document": "poster", "ref": branch });
    two.tool("open_document", open.clone()).unwrap();
    frame(&mut one, 60);
    let second = one.tool("save_document", json!({})).unwrap();
    assert_eq!(second["ref"], first["ref"]);
    frame(&mut two, 120);
    let stale = two.tool("save_document", json!({})).unwrap_err();
    assert!(stale.contains("moved"), "{stale}");
    let history = two
        .tool(
            "history",
            json!({ "document": "poster", "ref": branch.clone() }),
        )
        .unwrap();
    assert_eq!(history["versions"][0]["version"], second["at"]);

    one.tool("open_document", json!({ "document": "poster" }))
        .unwrap();
    frame(&mut one, 180);
    let apart = one.tool("save_document", json!({})).unwrap();
    assert_ne!(
        apart["ref"], first["ref"],
        "main opened again: a new branch"
    );
    drop((one, two));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_model_makes_a_document_from_nothing_and_exports_it() {
    let dir = std::env::temp_dir().join(format!("paged-mcp-create-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let lib = dir.join("library");
    let mut mcp = Mcp::spawn(&lib);
    mcp.rpc(
        "initialize",
        json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
    );

    assert!(mcp
        .tool("export_document", json!({ "format": "pdf" }))
        .unwrap_err()
        .contains("open a document first"));
    assert!(mcp
        .tool(
            "create_document",
            json!({ "name": "Poster", "width": 100, "height": 100 })
        )
        .is_err());
    // A2 portrait.
    let made = mcp
        .tool(
            "create_document",
            json!({ "name": "poster", "width": 1190.55, "height": 1683.78 }),
        )
        .unwrap();
    assert_eq!(made["pages"], 1);
    assert!(mcp
        .tool(
            "create_document",
            json!({ "name": "poster", "width": 10, "height": 10 })
        )
        .unwrap_err()
        .contains("exists"));

    let script = r#"
        const pages = paged.pages();
        const list = typeof pages === "string" ? JSON.parse(pages) : pages;
        paged.insertFrame(list[0].selfId, [100, 100, 600, 600]);
    "#;
    let ran = mcp.tool("run_script", json!({ "source": script })).unwrap();
    assert!(ran["result"]["error"].is_null(), "{ran}");
    let saved = mcp
        .tool("save_document", json!({ "message": "A frame" }))
        .unwrap();
    assert!(saved["ref"].as_str().unwrap().starts_with("agent/local-"));
    let main = mcp
        .tool("history", json!({ "document": "poster" }))
        .unwrap();
    assert_eq!(
        main["versions"].as_array().unwrap().len(),
        1,
        "main is the blank page"
    );

    let pdf = mcp
        .tool(
            "export_document",
            json!({ "format": "pdf", "file": "poster-a2", "marks": true }),
        )
        .unwrap();
    let path = std::path::PathBuf::from(pdf["path"].as_str().unwrap());
    assert_eq!(path, lib.join("exports").join("poster-a2.pdf"));
    let bytes = std::fs::read(&path).unwrap();
    assert!(bytes.starts_with(b"%PDF-"));
    assert_eq!(pdf["bytes"], bytes.len());
    let text = String::from_utf8_lossy(&bytes);
    assert!(text.contains("/TrimBox"), "marks give the page a trim box");

    let idml = mcp
        .tool("export_document", json!({ "format": "idml" }))
        .unwrap();
    assert!(idml["path"]
        .as_str()
        .unwrap()
        .ends_with("exports/poster.idml"));
    assert!(mcp
        .tool("export_document", json!({ "format": "png" }))
        .is_err());
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}
