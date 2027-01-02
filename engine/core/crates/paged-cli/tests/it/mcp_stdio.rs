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

pub(crate) struct Mcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next: u64,
}

impl Mcp {
    fn spawn(library: &std::path::Path) -> Mcp {
        Mcp::spawn_with(library, &[])
    }

    /// `paged mcp` with the start options `args`.
    pub(crate) fn spawn_with(library: &std::path::Path, args: &[&str]) -> Mcp {
        let mut child = Command::new(env!("CARGO_BIN_EXE_paged"))
            .args(["mcp", "--library"])
            .arg(library)
            .args(args)
            .env("HOME", library)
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

    pub(crate) fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        self.send(json!({ "jsonrpc": "2.0", "id": self.next, "method": method, "params": params }));
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    pub(crate) fn tool(&mut self, name: &str, args: Value) -> Result<Value, String> {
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
            json!({ "format": "pdf", "file": "poster-a2", "marks": true, "pages": "all" }),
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
    // Engine ADR 1534 — a page as a picture, with the render's options.
    for (args, start) in [
        (json!({ "format": "svg", "svgText": "text" }), &b"<svg "[..]),
        (json!({ "format": "png", "dpi": 18 }), b"\x89PNG"),
    ] {
        let made = mcp.tool("export_document", args).unwrap();
        let bytes = std::fs::read(made["files"][0]["path"].as_str().unwrap()).unwrap();
        assert!(bytes.starts_with(start), "{made}");
    }
    for args in [
        json!({ "format": "avif" }),
        json!({ "format": "png", "standard": "pdf17" }),
    ] {
        assert!(mcp.tool("export_document", args).is_err());
    }
    // `paged-mcp` lists the formats by hand: it depends on no engine crate.
    let listed = mcp.rpc("tools/list", json!({}));
    let tools = listed["result"]["tools"].as_array().unwrap();
    let export = tools.iter().find(|t| t["name"] == "export_document");
    let formats = &export.unwrap()["inputSchema"]["properties"]["format"]["enum"];
    let images = paged_host::render::ImageFormat::ALL.map(|f| f.name());
    let documents = paged_host::ExportFormat::ALL.map(|f| f.as_str());
    let all: Vec<&str> = documents.into_iter().chain(images).collect();
    assert_eq!(*formats, json!(all));
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A library with one document, `brochure`, and a server on it with that
/// document open.
fn opened(tag: &str) -> (std::path::PathBuf, std::path::PathBuf, Mcp) {
    let dir = std::env::temp_dir().join(format!("paged-mcp-{tag}-{}", std::process::id()));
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
    mcp.rpc(
        "initialize",
        json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
    );
    mcp.tool("open_document", json!({ "document": "brochure" }))
        .unwrap();
    (dir, lib, mcp)
}

/// A model's script is a script of the application host (PM-0026): it opens,
/// saves and exports as `paged script` does, in the library's folder, and
/// writes nowhere but its exports.
#[test]
fn a_script_reaches_the_library_and_writes_its_exports_only() {
    let (dir, lib, mut mcp) = opened("sandbox");
    std::fs::copy(dir.join("brochure.paged"), lib.join("other.paged")).unwrap();
    let ran = mcp
        .tool(
            "run_script",
            json!({ "source": r#"
                const mine = paged.activeDocument();
                console.log(mine.name);
                mine.export("/exports/from-script.pdf");
                const other = paged.open("/other.paged");
                paged.insertTextFrame(JSON.parse(paged.pages())[0].selfId, [10, 10, 50, 50]);
                for (const to of ["/repos/brochure/x.pdf", "/x.pdf", "/exports/../../x.pdf"]) {
                  try { other.export(to); console.log("WROTE " + to); } catch (e) { console.log("refused"); }
                }
            "# }),
        )
        .unwrap();
    let lines: Vec<&str> = ran["result"]["output"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap_or_default().trim_start_matches("[log] "))
        .collect();
    assert_eq!(
        lines,
        ["brochure.paged", "refused", "refused", "refused"],
        "{ran}"
    );
    assert!(lib.join("exports/from-script.pdf").exists());
    let said = ran["diagnostics"].to_string();
    assert!(
        said.contains("other.paged was closed with unsaved changes"),
        "{said}"
    );
    // The next script starts on the library's document again.
    let again = mcp
        .tool(
            "run_script",
            json!({ "source": "console.log(paged.activeDocument().name)" }),
        )
        .unwrap();
    assert!(again["result"]["output"].to_string().contains("brochure"));
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A tool answers what the command of its name answers.
#[test]
fn the_document_tools_are_the_commands() {
    let (dir, lib, mut mcp) = opened("tools");
    let checked = mcp.tool("preflight_document", json!({})).unwrap();
    mcp.tool("export_document", json!({ "format": "paged" }))
        .unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(["preflight", "--json"])
        .arg(lib.join("exports/brochure.paged"))
        .output()
        .unwrap();
    let command: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(checked, command);

    let packed = mcp
        .tool(
            "package_document",
            json!({ "pdf": { "profile": "standard" } }),
        )
        .unwrap();
    let folder = lib.join("exports/brochure-package");
    assert_eq!(packed["path"], json!(folder));
    for file in ["brochure.idml", "brochure.paged", "brochure.pdf"] {
        assert!(folder.join(file).exists(), "{file}: {packed}");
    }
    assert!(
        mcp.tool("package_document", json!({}))
            .unwrap_err()
            .contains("not empty"),
        "a package goes into a new folder"
    );

    let links = mcp.tool("list_links", json!({})).unwrap();
    assert_eq!(links["links"], json!([]));
    assert!(mcp.tool("list_fonts", json!({})).unwrap()["fonts"].is_array());
    assert!(mcp.tool("data_bindings", json!({})).unwrap()["bindings"].is_array());

    // An option the host does not know is refused by its name, on every tool.
    for (tool, args) in [
        (
            "export_document",
            json!({ "format": "pdf", "colour": "red" }),
        ),
        ("package_document", json!({ "file": "b", "colour": "red" })),
        ("preflight_document", json!({ "colour": "red" })),
        ("sign_off_document", json!({ "colour": "red" })),
        ("apply_data", json!({ "colour": "red" })),
        (
            "create_document",
            json!({ "name": "new", "size": "a4", "colour": "red" }),
        ),
    ] {
        let refused = mcp.tool(tool, args).unwrap_err();
        assert!(refused.contains("colour"), "{tool}: {refused}");
    }
    // An agent signs as itself, whatever it is told.
    let signed = mcp.tool("sign_off_document", json!({ "by": "Jane" }));
    let answer = signed.map_or_else(|e| e, |v| v.to_string());
    assert!(!answer.contains("Jane"), "{answer}");
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A link is pointed at another file of the library's folder, by a path from
/// its root or a relative one, as a script's `relinkLink` takes both; one
/// outside the folder is refused.
#[test]
fn a_link_is_changed_by_a_path_in_the_library() {
    let (dir, lib, mut mcp) = opened("links");
    let seed = dir.join("brochure.paged");
    for name in ["first.png", "second.png"] {
        let out = lib.join(name);
        paged(&[
            "render",
            seed.to_str().unwrap(),
            "--dpi",
            "18",
            "-o",
            out.to_str().unwrap(),
        ]);
    }
    std::fs::copy(lib.join("first.png"), dir.join("outside.png")).unwrap();
    mcp.tool(
        "run_script",
        json!({ "source": r#"
            const page = JSON.parse(paged.pages())[0].selfId;
            const frame = paged.insertFrame(page, [10, 10, 100, 100]);
            paged.activeDocument().object(frame).place("/first.png");
        "# }),
    )
    .unwrap();
    let links = |mcp: &mut Mcp| mcp.tool("list_links", json!({})).unwrap()["links"].clone();
    let rows = links(&mut mcp);
    assert_eq!(rows[0]["path"], "/first.png", "{rows}");
    let id = rows[0]["id"].clone();
    let mut relink = |file: &str| {
        mcp.tool(
            "change_link",
            json!({ "link": id, "action": "relink", "file": file }),
        )
    };
    assert_eq!(relink("second.png").unwrap()["path"], "/second.png");
    assert_eq!(relink("/first.png").unwrap()["path"], "/first.png");
    assert!(relink("../outside.png").is_err());
    assert_eq!(links(&mut mcp)[0]["path"], "/first.png");
    drop(mcp);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Every option a tool's schema lists is one its host option type takes, so
/// a schema cannot promise what the host refuses.
#[test]
fn a_schema_lists_the_host_s_own_options() {
    use paged_host_api::{
        DataApplyOptions, NewDocument, PackageOptions, PdfExportOptions, PreflightOptions,
        RenderOptions,
    };
    use serde::de::DeserializeOwned;
    fn takes<T: DeserializeOwned>(option: &str) -> bool {
        // A known option may refuse the value; an unknown one is refused by
        // its name.
        serde_json::from_value::<T>(json!({ option: null }))
            .err()
            .is_none_or(|e| !e.to_string().contains("unknown field"))
    }
    type Takes = fn(&str) -> bool;
    let typed: [(&str, &[&str], Takes); 5] = [
        ("create_document", &["name"], takes::<NewDocument>),
        (
            "export_document",
            &["format", "file", "pages"],
            // A picture takes a render's options, a PDF an export's.
            |option| takes::<PdfExportOptions>(option) || takes::<RenderOptions>(option),
        ),
        ("package_document", &["file"], takes::<PackageOptions>),
        ("preflight_document", &[], takes::<PreflightOptions>),
        ("apply_data", &[], takes::<DataApplyOptions>),
    ];
    let open: Vec<_> = paged_mcp::tools::catalog()
        .into_iter()
        .filter(|t| t.input_schema["additionalProperties"] == true)
        .collect();
    assert_eq!(
        open.len(),
        typed.len(),
        "a tool with host options and no type here"
    );
    for tool in open {
        let (_, own, takes) = typed
            .iter()
            .find(|(name, ..)| *name == tool.name)
            .unwrap_or_else(|| panic!("{} has host options: name its type here", tool.name));
        for option in tool.input_schema["properties"].as_object().unwrap().keys() {
            assert!(
                own.contains(&option.as_str()) || takes(option),
                "{} lists {option}, which its option type does not know",
                tool.name
            );
        }
    }
}
