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
//! The role a command's sessions work in (engine ADR 1001) is the start
//! option of whoever runs it: `--role`, the same on `paged invoke`, `paged
//! session` and `paged mcp` as on `paged script`. Tagging is the measure, an
//! author's alone (engine ADR 1002). What a script, a request or a model's
//! tool call says changes nothing about it.

use paged_test_resources::covers;
use serde_json::{json, Value};

use crate::golden::Fx;
use crate::mcp_stdio::Mcp;

/// A script that tags a new frame of the document `paged.*` acts on, and
/// prints whether it could.
const TAG: &str = r#"
const tag = () => {
  const page = JSON.parse(paged.pages())[0].selfId;
  const frame = String(paged.insertFrame(page, [10, 10, 50, 50]));
  return paged.tagItem(frame.split(":").pop(), "Logo");
};
"#;

/// The lines a script printed, of a `ScriptResult`.
fn printed(result: &Value) -> Vec<&str> {
    assert_eq!(result["error"], Value::Null, "{result}");
    result["output"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap().trim_start_matches("[log] "))
        .collect()
}

#[test]
fn invoke_tags_as_an_author() {
    covers!("cli:paged invoke");
    let fx = Fx::new("role-invoke");
    fx.seeded("doc.paged");
    let frames = fx.run(&["query", "doc.paged", "textFrame"]).code(0).stdout;
    let frame = frames.lines().next().unwrap().trim();
    let args = json!({ "item": frame.trim_start_matches("textFrame:"), "tag": "Logo" }).to_string();

    for role in [&[][..], &["--role", "filler"], &["--role", "editor"]] {
        let command = [
            &["invoke", "doc.paged", "tagItem", &args, "-o", "no.paged"],
            role,
        ]
        .concat();
        let refused = fx.run(&command).code(1);
        assert!(
            refused.stderr.contains("template.author"),
            "{}",
            refused.stderr
        );
        assert!(!fx.exists("no.paged"));
    }
    fx.run(&[
        "invoke",
        "doc.paged",
        "tagItem",
        &args,
        "--role",
        "author",
        "-o",
        "tagged.paged",
    ])
    .code(0);
    let found = fx
        .run(&["xml", "xpath", "tagged.paged", "//Logo", "--json"])
        .code(0)
        .json();
    assert_eq!(found.as_array().map(Vec::len), Some(1), "{found}");
}

#[test]
fn a_session_s_scripts_work_in_its_role() {
    covers!("cli:paged session");
    let fx = Fx::new("role-session");
    // The document the session made, and one its script makes.
    let source =
        format!("{TAG} console.log(tag()); paged.create({{ size: \"a5\" }}); console.log(tag());");
    let requests = [
        json!({ "cmd": "new-blank", "width": 300, "height": 300 }),
        json!({ "cmd": "run-script", "source": source }),
        json!({ "cmd": "quit" }),
    ]
    .map(|r| format!("{r}\n"))
    .concat();
    for (args, tagged) in [
        (&["session"][..], "false"),
        (&["session", "--role", "author"], "true"),
    ] {
        let run = fx.run_stdin(args, Some(requests.as_bytes())).code(0);
        let replies: Vec<Value> = run
            .stdout
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(printed(&replies[2]["result"]), [tagged, tagged], "{args:?}");
    }
}

/// The document a script is given, one it opens and one it makes; without
/// a document, the two of its own.
#[test]
fn a_script_s_documents_all_run_in_its_role() {
    covers!("cli:paged script");
    let fx = Fx::new("role-script");
    fx.seeded("doc.paged");
    fx.seeded("other.paged");
    fx.write(
        "own.js",
        format!(
            "{TAG} paged.open(\"/other.paged\"); console.log(tag());
             paged.create({{ size: \"a5\" }}); console.log(tag());"
        ),
    );
    fx.write("given.js", format!("{TAG} console.log(tag());"));
    for (role, tagged) in [
        (&[][..], "[log] false"),
        (&["--role", "filler"], "[log] false"),
        (&["--role", "author"], "[log] true"),
    ] {
        for (args, documents) in [
            (&["script", "doc.paged", "given.js"][..], 1),
            (&["script", "doc.paged", "own.js"], 2),
            (&["script", "own.js"], 2),
        ] {
            let command = [args, role].concat();
            let run = fx.run(&command).code(0);
            let lines: Vec<&str> = run.stdout.lines().collect();
            assert_eq!(lines, vec![tagged; documents], "{command:?}");
        }
    }
}

/// A `template` request may fill in a lower role than the session's, never
/// in a higher one.
#[test]
fn a_session_s_template_request_stays_below_its_role() {
    let fx = Fx::new("role-session-template");
    template(&fx);
    let reply = |start: &[&str], role: Option<&str>| -> Value {
        let mut fill = json!({ "cmd": "template",
            "values": [{ "name": "headline", "value": { "kind": "text", "text": "New" } }] });
        if let Some(role) = role {
            fill["role"] = json!(role);
        }
        let requests = format!(
            "{}\n{fill}\n{}\n",
            json!({ "cmd": "load", "path": "brochure.paged" }),
            json!({ "cmd": "quit" })
        );
        let args = [&["session"], start].concat();
        let run = fx.run_stdin(&args, Some(requests.as_bytes())).code(0);
        serde_json::from_str(run.stdout.lines().nth(2).unwrap()).unwrap()
    };
    let author = &["--role", "author"][..];
    for (start, role) in [
        (&[][..], None),
        (&[], Some("filler")),
        (&[], Some("editor")),
        (author, Some("author")),
    ] {
        assert_eq!(reply(start, role)["ok"], true, "{start:?} {role:?}");
    }
    for (start, role) in [
        (&[][..], "author"),
        (&["--role", "filler"], "editor"),
        (&["--role", "viewer"], "filler"),
    ] {
        let refused = reply(start, Some(role));
        let why = refused["error"].as_str().unwrap_or_default();
        assert!(
            why.contains("the most it can have"),
            "{start:?} {role}: {refused}"
        );
    }
    // Without a role a viewer's session fills as a viewer: the engine refuses.
    let refused = reply(&["--role", "viewer"], None);
    assert_eq!(refused["ok"], false, "{refused}");
    assert!(refused.to_string().contains("notPermitted"), "{refused}");
}

/// `brochure.paged`, a template with the text field `headline`.
fn template(fx: &Fx) {
    fx.blank("blank.paged");
    fx.write(
        "author.js",
        r#"
        const page = JSON.parse(paged.pages())[0].selfId;
        const frame = paged.insertTextFrame(page, [72, 72, 200, 300]);
        paged.insertText(JSON.parse(paged.stories())[0].selfId, 0, "Old title");
        paged.setPluginMetadata(String(frame), "x-paged:template",
          JSON.stringify({ v: 1, data: { field: { name: "headline", kind: "text" } } }));
        "#,
    );
    fx.run(&[
        "script",
        "blank.paged",
        "author.js",
        "--role",
        "author",
        "-o",
        "brochure.paged",
    ])
    .code(0);
}

/// A library holding `brochure`, the [`template`], and `other.paged` beside
/// it.
fn library(fx: &Fx) -> std::path::PathBuf {
    template(fx);
    fx.run(&[
        "library",
        "import",
        "brochure.paged",
        "--library",
        "library",
    ])
    .code(0);
    fx.write("library/other.paged", fx.read("brochure.paged"));
    fx.path("library")
}

/// Tag in the library's document, in one the script opens and in one it
/// makes.
fn tags(mcp: &mut Mcp) -> Vec<String> {
    let source = format!(
        "{TAG} console.log(tag());
         paged.open(\"/other.paged\"); console.log(tag());
         paged.create({{ size: \"a5\" }}); console.log(tag());"
    );
    let ran = mcp.tool("run_script", json!({ "source": source })).unwrap();
    printed(&ran["result"])
        .iter()
        .map(ToString::to_string)
        .collect()
}

fn opened(library: &std::path::Path, args: &[&str]) -> Mcp {
    let mut mcp = Mcp::spawn_with(library, args);
    mcp.tool("open_document", json!({ "document": "brochure" }))
        .unwrap();
    mcp
}

#[test]
fn a_model_works_in_the_role_the_server_was_started_in() {
    covers!("cli:paged mcp");
    let fx = Fx::new("role-mcp");
    let library = library(&fx);
    assert_eq!(tags(&mut opened(&library, &[])), ["false"; 3]);

    let mut author = opened(&library, &["--role", "author"]);
    assert_eq!(tags(&mut author), ["true"; 3]);
    // Filling is a filler's, and leaves the role as it was.
    let values = json!({ "values": { "headline": "New title" } });
    author.tool("fill_template", values).unwrap();
    assert_eq!(tags(&mut author), ["true"; 3]);
}

/// Nothing a connected model says raises the role: no tool takes one, no
/// function of a script names one, and a fill is no way around a viewer's.
#[test]
fn a_model_cannot_change_the_role() {
    let fx = Fx::new("role-mcp-fixed");
    let library = library(&fx);
    let mut mcp = opened(&library, &["--role", "viewer"]);

    let listed = mcp.rpc("tools/list", json!({}));
    let tools = listed["result"]["tools"].as_array().unwrap();
    assert!(tools.len() > 10, "{} tools", tools.len());
    for tool in tools {
        let name = tool["name"].as_str().unwrap();
        assert_eq!(
            tool["inputSchema"]["properties"]["role"],
            Value::Null,
            "{name}"
        );
        let args = json!({ "role": "author", "document": "brochure", "source": "1" });
        let refused = mcp.tool(name, args).unwrap_err();
        assert!(refused.contains("takes no `role`"), "{name}: {refused}");
    }

    let source = r#"
        const names = (o) => o && o !== Object.prototype
          ? [...Object.getOwnPropertyNames(o), ...names(Object.getPrototypeOf(o))] : [];
        console.log(JSON.stringify(names(paged).filter((n) => /role|policy|permission/i.test(n))));
        const page = JSON.parse(paged.pages())[0].selfId;
        console.log(String(paged.insertFrame(page, [10, 10, 50, 50])));
    "#;
    let ran = mcp.tool("run_script", json!({ "source": source })).unwrap();
    assert_eq!(printed(&ran["result"]), ["[]", "null"]);

    let values = json!({ "values": { "headline": "New title" } });
    let refused = mcp.tool("fill_template", values).unwrap_err();
    assert!(refused.contains("notPermitted"), "{refused}");
    let ran = mcp
        .tool(
            "run_script",
            json!({ "source": "paged.fillTemplate([{ name: 'headline', value: { kind: 'text', text: 'x' } }])" }),
        )
        .unwrap_err();
    assert!(ran.contains("notPermitted"), "{ran}");
}
