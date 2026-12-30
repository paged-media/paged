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

//! Web frames and HTML files without an editor (engine ADR 1545): one
//! document's PDF is the same file whichever surface writes it, and shows
//! what the frame's HTML says; the checks of its pages see it; and an HTML
//! file opens, and goes into a frame, as the editor has it.

use base64::Engine as _;
use paged_test_resources::covers;
use serde_json::{json, Value};

use crate::engine_serve::{call, serve};
use crate::golden::Fx;
use crate::mcp_stdio::Mcp;

const HTML: &str = "<style>div { background: #0055aa; color: #ffcc00; font-size: 20px }</style>\
    <div>Tide tables</div>";

fn script(fx: &Fx, source: &str) -> Vec<String> {
    fx.write("web.js", source);
    let run = fx.run(&["script", "web.js"]).code(0);
    let lines = run.stdout.lines();
    lines
        .map(|l| l.strip_prefix("[log] ").unwrap_or(l).to_string())
        .collect()
}

/// A document with [`HTML`] in the frame `u5`.
pub(crate) fn web_document(tag: &str) -> Fx {
    let fx = Fx::new(tag);
    fx.seeded("seed.paged");
    let source = json!({ "v": 1, "data": { "html": HTML, "css": "" } }).to_string();
    script(
        &fx,
        &format!(
            "const d = paged.open('seed.paged');
             paged.setPluginMetadata('rectangle:u5', 'x-paged:media.paged.web', {source:?});
             d.save('web.paged');"
        ),
    );
    fx
}

/// Whether the page `file` shows is the HTML's: its blue box with the words
/// in yellow, which stand as outlines (ADR 126: a module's face is not
/// embedded).
fn shows_the_html(fx: &Fx, file: &str) -> bool {
    fx.run(&["render", file, "-o", "shown.svg"]).code(0);
    let svg = String::from_utf8(fx.read("shown.svg")).unwrap();
    svg.contains("#0055aa") && svg.contains("#ffcc00")
}

#[test]
fn every_surface_draws_the_same_web_frame() {
    covers!("cli:paged export", "script:paged.exportDocument");
    let fx = web_document("web-every-surface");
    let quiet = fx.run(&["export", "web.paged", "-o", "cli.pdf"]).code(0);
    assert!(!quiet.stderr.contains("web frame"), "{}", quiet.stderr);
    let pdf = fx.read("cli.pdf");
    assert!(shows_the_html(&fx, "cli.pdf"));

    let said = script(
        &fx,
        "const d = paged.open('web.paged');
         console.log(d.export('script.pdf').diagnostics.length);
         console.log(d.modified);",
    );
    assert_eq!(said, ["0", "false"], "drawing it is no edit");
    assert!(pdf == fx.read("script.pdf"), "a script's");

    // Requests on standard input.
    let ask = |v: Value| format!("{v}\n");
    let requests = ask(
        json!({ "cmd": "load", "path": fx.path("web.paged"), "defaultFont": crate::golden::inter() }),
    ) + &ask(
        json!({ "cmd": "render", "page": 0, "dpi": 72.0, "out": fx.path("session.png") }),
    );
    fx.run_stdin(&["session"], Some(requests.as_bytes()))
        .code(0);
    fx.run(&["render", "web.paged", "-o", "cli.png", "--dpi", "72"])
        .code(0);
    assert!(fx.read("session.png") == fx.read("cli.png"), "a session's");

    let b64 = base64::prelude::BASE64_STANDARD;
    let server = serve("web", &[]);
    let file = b64.encode(fx.read("web.paged"));
    let (status, out) = call(server.port, &json!({ "file": file, "export": "pdf" }));
    assert_eq!(status, 200, "{out}");
    let served = b64.decode(out["file"].as_str().unwrap()).unwrap();
    assert!(pdf == served, "/run's");

    let library = fx.path("library");
    let library = library.to_str().unwrap();
    fx.run(&["library", "import", "web.paged", "--library", library])
        .code(0);
    let mut mcp = Mcp::spawn_with(std::path::Path::new(library), &[]);
    mcp.rpc(
        "initialize",
        json!({ "protocolVersion": "2025-06-18", "capabilities": {} }),
    );
    mcp.tool("open_document", json!({ "document": "web" }))
        .unwrap();
    mcp.tool("export_document", json!({ "format": "pdf" }))
        .unwrap();
    assert!(pdf == fx.read("library/exports/web.pdf"), "a model's");
}

#[test]
fn images_and_checks_show_what_the_html_says() {
    covers!(
        "cli:paged render",
        "cli:paged preflight",
        "cli:paged digest"
    );
    let fx = web_document("web-images");
    assert!(!shows_the_html(&fx, "seed.paged"));
    assert!(shows_the_html(&fx, "web.paged"));
    let digest = |doc: &str| fx.run(&["digest", doc]).code(0).json()["combined"].clone();
    assert_ne!(digest("seed.paged"), digest("web.paged"));
    let ours = script(
        &fx,
        "console.log(paged.open('web.paged') && paged.digest())",
    );
    let ours: Value = serde_json::from_str(&ours[0]).unwrap();
    assert_eq!(ours["combined"], digest("web.paged"));
}

/// What cannot be drawn as the HTML says is said, on every export.
#[test]
fn what_a_web_frame_lacks_is_said() {
    let fx = web_document("web-problems");
    let source = json!({ "v": 1, "data": {
        "html": "<img src=\"logo.png\"><img src=\"https://example.com/a.png\"><p>{{doc.author}}</p>",
        "css": ""
    } });
    let out = script(
        &fx,
        &format!(
            "const d = paged.open('web.paged');
             paged.setPluginMetadata('rectangle:u5', 'x-paged:media.paged.web', {:?});
             d.save('lacks.paged');
             console.log(d.export('script.pdf').diagnostics.join('|'));",
            source.to_string()
        ),
    );
    let cli = fx.run(&["export", "lacks.paged", "-o", "cli.pdf"]).code(0);
    for said in ["logo.png", "https://example.com/a.png", "doc.author"] {
        assert!(out[0].contains(said), "{said}: {}", out[0]);
        assert!(cli.stderr.contains(said), "{said}: {}", cli.stderr);
    }
}

#[test]
fn web_frames() {
    covers!("cli:paged bake", "script:paged.bakeWebFrame");
    let fx = web_document("web-bake");
    let cli = fx.run(&["bake", "web.paged", "-o", "cli.paged"]).code(0);
    assert!(
        cli.stdout.contains("2 item(s) from 1 web frame(s)"),
        "{}",
        cli.stdout
    );
    let out = script(
        &fx,
        "const d = paged.open('web.paged');
         console.log(JSON.stringify(d.object('rectangle:u5').bake()));
         d.save('script.paged');
         console.log(d.stories.map((s) => s.content).join(' '));",
    );
    let report: Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(report["items"], 2.0);
    assert!(out[1].contains("Tide tables"), "{}", out[1]);
    assert!(fx.read("cli.paged") == fx.read("script.paged"));
}

/// An HTML file opens as a document of its own, whatever it is called, with
/// the files it names beside it, and goes into a frame.
#[test]
fn an_html_file_is_opened_and_placed() {
    covers!(
        "cli:paged place",
        "script:paged.placeFile",
        "script:paged.open"
    );
    let fx = web_document("web-files");
    fx.run(&["render", "seed.paged", "--dpi", "18", "-o", "picture.png"])
        .code(0);
    fx.write(
        "page.txt",
        format!("<!doctype html><title>T</title><body><img src='picture.png'>{HTML}</body>"),
    );
    let run = fx.run(&["export", "page.txt", "-o", "page.pdf"]).code(0);
    assert!(!run.stderr.contains("picture.png"), "{}", run.stderr);
    assert!(shows_the_html(&fx, "page.pdf"));

    let place = ["place", "seed.paged", "rectangle:u5", "page.txt"];
    fx.run(&[&place[..], &["-o", "cli.paged"]].concat()).code(0);
    let out = script(
        &fx,
        "const d = paged.open('seed.paged');
         console.log(JSON.stringify(d.object('rectangle:u5').place('page.txt')));
         d.save('script.paged');",
    );
    let report: Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(report, json!({ "kind": "html", "notes": [] }));
    assert!(fx.read("cli.paged") == fx.read("script.paged"));
    assert!(shows_the_html(&fx, "cli.paged"));
}
