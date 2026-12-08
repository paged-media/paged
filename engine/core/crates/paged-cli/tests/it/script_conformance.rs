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

//! Byte-for-byte conformance of the command line and scripting (engine ADR
//! 1323): each pair of `paged-cli/src/parity.rs` that names a test here runs
//! through the `paged` binary and through a `paged script` on the same
//! fixture, and the outputs are compared byte for byte (files), or as the
//! same JSON text (the reads: the script prints the reply's text, the
//! command prints it with `--compact`).

use paged_test_resources::covers;

use crate::golden::Fx;

/// Run `source` as a `paged script` with no document, in the fixture's
/// directory (the sandbox's root); its `[log]` lines.
fn script(fx: &Fx, source: &str) -> Vec<String> {
    fx.write("conformance.js", source);
    let run = fx.run(&["script", "conformance.js"]).code(0);
    run.stdout
        .lines()
        .map(|l| l.strip_prefix("[log] ").unwrap_or(l).to_string())
        .collect()
}

fn same_file(fx: &Fx, cli: &str, script: &str) {
    let (a, b) = (fx.read(cli), fx.read(script));
    assert!(!a.is_empty(), "{cli} is empty");
    assert!(
        a == b,
        "{cli} ({} bytes) and {script} ({} bytes) differ",
        a.len(),
        b.len()
    );
}

/// Every file below `dir`, by its path relative to it.
fn files(root: &std::path::Path) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else {
                let rel = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                out.push((rel, std::fs::read(&path).unwrap()));
            }
        }
    }
    out.sort();
    out
}

#[test]
fn export_pdf_idml_paged() {
    covers!("cli:paged export", "script:paged.exportDocument");
    let fx = Fx::new("conformance-export");
    fx.placed("doc.paged");
    for (format, out) in [
        ("pdf", "cli.pdf"),
        ("idml", "cli.idml"),
        ("paged", "cli.paged"),
    ] {
        fx.run(&["export", "doc.paged", "--format", format, "-o", out])
            .code(0);
    }
    fx.run(&[
        "export",
        "doc.paged",
        "--profile",
        "screen",
        "--tagged",
        "--pages",
        "0-0",
        "-o",
        "cli-screen.pdf",
    ])
    .code(0);
    script(
        &fx,
        r#"const d = paged.open("doc.paged");
           d.export("script.pdf");
           d.export("script.idml");
           d.export("script.paged");
           d.export("script-screen.pdf", { profile: "screen", tagged: true, pageFrom: 0, pageTo: 0 });"#,
    );
    same_file(&fx, "cli.pdf", "script.pdf");
    same_file(&fx, "cli.idml", "script.idml");
    same_file(&fx, "cli.paged", "script.paged");
    same_file(&fx, "cli-screen.pdf", "script-screen.pdf");
}

#[test]
fn render_png() {
    covers!("cli:paged render", "script:paged.renderDocument");
    let fx = Fx::new("conformance-render");
    fx.placed("doc.paged");
    fx.run(&[
        "render",
        "doc.paged",
        "--dpi",
        "36",
        "--page",
        "1",
        "-o",
        "cli.png",
    ])
    .code(0);
    script(
        &fx,
        r#"paged.open("doc.paged").render("script.png", { dpi: 36, page: 1 });"#,
    );
    same_file(&fx, "cli.png", "script.png");
}

#[test]
fn package_folder() {
    covers!("cli:paged package", "script:paged.packageDocument");
    let fx = Fx::new("conformance-package");
    fx.placed("doc.paged");
    // One folder for both: the IDML's links point into it by its path.
    fx.run(&["package", "doc.paged", "-o", "package"]).code(0);
    let a = files(&fx.path("package"));
    std::fs::remove_dir_all(fx.path("package")).unwrap();
    script(&fx, r#"paged.open("doc.paged").package("package");"#);
    let b = files(&fx.path("package"));
    assert!(
        a.len() >= 4,
        "the package holds the document, links and notes"
    );
    let names = |f: &[(String, Vec<u8>)]| f.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>();
    assert_eq!(names(&a), names(&b));
    for ((name, x), (_, y)) in a.iter().zip(&b) {
        assert!(x == y, "{name} differs");
    }
}

#[test]
fn new_document() {
    covers!("cli:paged new", "script:paged.create");
    let fx = Fx::new("conformance-new");
    fx.run(&[
        "new",
        "--size",
        "a5",
        "--pages",
        "2",
        "--facing",
        "-o",
        "cli.paged",
    ])
    .code(0);
    fx.run(&["new", "--format", "idml", "-o", "cli.idml"])
        .code(0);
    script(
        &fx,
        r#"paged.create({ size: "a5", pages: 2, facing: true }).save("script.paged");
           paged.create().save("script.idml");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
    same_file(&fx, "cli.idml", "script.idml");
}

#[test]
fn place_file() {
    covers!("cli:paged place", "script:paged.placeFile");
    let fx = Fx::new("conformance-place");
    fx.seeded("seed.paged");
    fx.run(&["render", "seed.paged", "--dpi", "18", "-o", "picture.png"])
        .code(0);
    fx.run(&[
        "place",
        "seed.paged",
        "rectangle:u5",
        "picture.png",
        "--fit",
        "FillProportionally",
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        r#"const d = paged.open("seed.paged");
           d.object("rectangle:u5").place("picture.png", { fit: "FillProportionally" });
           d.saveCopy("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn set_property() {
    covers!("cli:paged set", "script:paged.set");
    let fx = Fx::new("conformance-set");
    fx.seeded("seed.paged");
    fx.run(&[
        "set",
        "seed.paged",
        "textFrame:u1",
        "frameStrokeWeight",
        "3",
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        r#"const d = paged.open("seed.paged");
           paged.set("textFrame:u1", "frameStrokeWeight", 3);
           d.saveCopy("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
}

/// The template of `template.rs`: `headline`, a text field of at most 20
/// characters.
const AUTHOR: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const pages = parse(paged.pages());
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const frame = paged.insertTextFrame(pages[0].selfId, [72, 72, 200, 300]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "Old title");
paged.setPluginMetadata(String(frame), "x-paged:template",
  JSON.stringify({ v: 1, data: { field: { name: "headline", kind: "text", constraints: { maxLength: 20 } } } }));
"#;

#[test]
fn template() {
    covers!("cli:paged template fill", "script:paged.fillTemplate");
    let fx = Fx::new("conformance-template");
    fx.run(&["new", "--size", "a5", "-o", "blank.paged"])
        .code(0);
    fx.write("author.js", AUTHOR);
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
    let values = r#"{"headline":"A new title"}"#;
    fx.run(&[
        "template",
        "fill",
        "t.paged",
        "--values",
        values,
        "-o",
        "cli.paged",
    ])
    .code(0);
    let fields = fx
        .run(&["template", "fields", "t.paged", "--json"])
        .code(0)
        .json();
    let out = script(
        &fx,
        r#"const d = paged.open("t.paged");
           console.log(paged.templateFields());
           d.fillTemplate({ headline: "A new title" });
           d.saveCopy("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
    let read: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(read, fields["fields"]);
}

#[test]
fn reads() {
    covers!("cli:paged read", "script:paged.read", "script:paged.digest");
    let fx = Fx::new("conformance-reads");
    fx.seeded("doc.paged");
    let story = fx
        .run(&["read", "collection", "doc.paged", "stories", "--compact"])
        .code(0)
        .json()["payload"]["items"][0]["selfId"]
        .as_str()
        .unwrap()
        .to_string();
    let cli = |args: &[&str]| -> String {
        let mut argv = vec!["read"];
        argv.extend_from_slice(args);
        argv.push("--compact");
        fx.run(&argv).code(0).stdout.trim_end().to_string()
    };
    let wanted = [
        cli(&["layers", "doc.paged"]),
        cli(&["collection", "doc.paged", "stories"]),
        cli(&["frame-chain", "doc.paged", &story]),
        cli(&["story-content", "doc.paged", &story]),
        cli(&["element-properties", "doc.paged", "textFrame:u1"]),
        cli(&["element-geometry", "doc.paged", "textFrame:u1", "oval:u3"]),
        fx.run(&["digest", "doc.paged", "--compact"])
            .code(0)
            .stdout
            .trim_end()
            .to_string(),
    ];
    let out = script(
        &fx,
        &format!(
            r#"paged.open("doc.paged");
               console.log(paged.read({{ kind: "requestLayers" }}));
               console.log(paged.read({{ kind: "requestCollection", payload: {{ name: "stories" }} }}));
               console.log(paged.read({{ kind: "requestFrameChain", payload: {{ storyId: {story:?} }} }}));
               console.log(paged.read({{ kind: "requestStoryContent", payload: {{ storyId: {story:?} }} }}));
               console.log(paged.read({{ kind: "requestElementProperties", payload: {{ id: {{ kind: "textFrame", id: "u1" }} }} }}));
               console.log(paged.read({{ kind: "requestElementGeometry", payload: {{ ids: [{{ kind: "textFrame", id: "u1" }}, {{ kind: "oval", id: "u3" }}] }} }}));
               console.log(paged.digest());
               console.log(paged.query("textFrame, oval"));"#
        ),
    );
    for (i, want) in wanted.iter().enumerate() {
        assert_eq!(&out[i], want, "read {i}");
    }
    let query: Vec<String> = fx
        .run(&["query", "doc.paged", "textFrame, oval"])
        .code(0)
        .stdout
        .lines()
        .map(str::to_string)
        .collect();
    let from_script: Vec<String> = serde_json::from_str(&out[7]).unwrap();
    assert_eq!(query, from_script);
}

/// A report as both doors give it, but for where a file is: the command
/// line names a file-system path, a script a sandbox path. Each is held
/// to its file's name; a number is read as a number.
fn same_report(cli: serde_json::Value, script: serde_json::Value) {
    fn normal(mut v: serde_json::Value) -> serde_json::Value {
        for row in v.as_array_mut().into_iter().flatten() {
            if let Some(path) = row.get_mut("path") {
                if let Some(p) = path.as_str() {
                    *path = p.rsplit('/').next().unwrap_or_default().into();
                }
            }
            if let Some(m) = row.get_mut("modified") {
                if let Some(n) = m.as_f64() {
                    *m = serde_json::json!(n);
                }
            }
        }
        v
    }
    assert_eq!(normal(cli), normal(script));
}

#[test]
fn links_list() {
    covers!("cli:paged links list", "script:paged.documentLinks");
    let fx = Fx::new("conformance-links-list");
    crate::golden_links::linked(&fx);
    let cli = fx.run(&["links", "list", "linked.paged", "--json"]).code(0);
    let out = script(
        &fx,
        r#"console.log(JSON.stringify(paged.open("linked.paged").links));"#,
    );
    same_report(cli.json(), serde_json::from_str(&out[0]).unwrap());
}

#[test]
fn links_relink() {
    covers!("cli:paged links relink", "script:paged.relinkLink");
    let fx = Fx::new("conformance-links-relink");
    crate::golden_links::linked(&fx);
    fx.write("other.png", fx.read("picture.png"));
    fx.run(&[
        "links",
        "relink",
        "linked.paged",
        "rectangle:u5",
        "other.png",
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        r#"const d = paged.open("linked.paged");
           d.links[0].relink("other.png");
           d.saveCopy("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn links_embed() {
    covers!("cli:paged links embed", "script:paged.embedLink");
    let fx = Fx::new("conformance-links-embed");
    crate::golden_links::linked(&fx);
    fx.run(&["links", "embed", "linked.paged", "-o", "cli.paged"])
        .code(0);
    script(
        &fx,
        r#"const d = paged.open("linked.paged");
           d.links.forEach((l) => l.embed());
           d.saveCopy("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn fonts() {
    covers!("cli:paged fonts", "script:paged.documentFonts");
    let fx = Fx::new("conformance-fonts");
    fx.seeded("seed.paged");
    let cli = fx
        .run(&["fonts", "seed.paged", "--no-system-fonts", "--json"])
        .code(0);
    let out = script(
        &fx,
        r#"console.log(JSON.stringify(paged.open("seed.paged", { noSystemFonts: true }).fonts));"#,
    );
    same_report(cli.json(), serde_json::from_str(&out[0]).unwrap());
}
