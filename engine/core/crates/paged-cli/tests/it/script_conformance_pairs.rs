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
//! Conformance of the command line and scripting (engine ADR 1323), the
//! pairs `script_conformance.rs` does not hold: each runs through the
//! `paged` binary and through a `paged script` on the same fixture. Files
//! are compared byte for byte and a read's reply as the same text; a report
//! whose numbers crossed JavaScript is compared as JSON.

use paged_test_resources::covers;
use serde_json::{json, Value};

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

/// Two reports as the same JSON, a number read as a number: 20.0 comes back
/// from JavaScript as 20.
fn same_json(cli: Value, script: &str) {
    fn floats(v: Value) -> Value {
        match v {
            Value::Number(n) => n.as_f64().map_or(Value::Number(n), |f| f.into()),
            Value::Array(a) => a.into_iter().map(floats).collect(),
            Value::Object(o) => o.into_iter().map(|(k, v)| (k, floats(v))).collect(),
            other => other,
        }
    }
    let script: Value = serde_json::from_str(script).unwrap_or_else(|e| panic!("{e}: {script}"));
    assert_eq!(floats(script), floats(cli));
}

/// What `paged read ARGS --compact` prints is, byte for byte, what a script
/// that opened `doc` with `options` gets from `paged.read(request)`.
fn same_replies(fx: &Fx, doc: &str, options: &str, reads: &[(Vec<&str>, Value)]) {
    let mut source = format!("paged.open({doc:?}{options});\n");
    for (_, request) in reads {
        source.push_str(&format!("console.log(paged.read({request}));\n"));
    }
    let out = script(fx, &source);
    assert_eq!(out.len(), reads.len(), "{out:?}");
    for ((args, _), reply) in reads.iter().zip(&out) {
        let mut argv = vec!["read"];
        argv.extend(args);
        argv.push("--compact");
        let cli = fx.run(&argv).code(0);
        assert_eq!(reply, cli.stdout.trim_end(), "{args:?}");
    }
}

#[test]
fn reads_of_the_model() {
    covers!(
        "cli:paged read style-properties",
        "cli:paged read placeholders",
        "cli:paged read color-preview",
        "cli:paged read color-compute",
        "cli:paged read gradient-detail",
        "cli:paged read snippet",
        "cli:paged read group-leaves",
        "cli:paged read path-anchors",
        "cli:paged read text-outlines",
        "cli:paged read snap-point",
        "cli:paged read planar-regions",
        "script:paged.read"
    );
    let fx = Fx::new("conformance-model-reads");
    fx.seeded("doc.paged");
    let doc = "doc.paged";
    let style = "ParagraphStyle/$ID/[No paragraph style]";
    let ovals = json!([{ "kind": "oval", "id": "u2" }, { "kind": "oval", "id": "u3" }]);
    same_replies(
        &fx,
        doc,
        "",
        &[
            (
                vec!["style-properties", doc, "paragraph", style],
                json!({ "kind": "requestStyleProperties",
                    "payload": { "collection": "paragraph", "styleId": style } }),
            ),
            (
                vec!["placeholders", doc],
                json!({ "kind": "requestDocumentPlaceholders" }),
            ),
            (
                vec!["color-preview", doc, "Color/u1"],
                json!({ "kind": "requestColorPreview", "payload": { "swatchId": "Color/u1" } }),
            ),
            (
                vec![
                    "color-compute",
                    doc,
                    "CMYK",
                    "--value",
                    "0",
                    "--value",
                    "100",
                    "--value",
                    "100",
                    "--value",
                    "0",
                ],
                json!({ "kind": "requestColorCompute",
                    "payload": { "space": "CMYK", "value": [0, 100, 100, 0] } }),
            ),
            (
                vec!["gradient-detail", doc, "Gradient/u0"],
                json!({ "kind": "requestGradientDetail", "payload": { "gradientId": "Gradient/u0" } }),
            ),
            (
                vec!["snippet", doc, "oval:u2", "oval:u3"],
                json!({ "kind": "exportElements", "payload": { "elementIds": ovals } }),
            ),
            (
                vec!["path-anchors", doc, "polygon:u4"],
                json!({ "kind": "requestPathAnchors",
                    "payload": { "id": { "kind": "polygon", "id": "u4" } } }),
            ),
            (
                vec!["text-outlines", doc, "textFrame:u1"],
                json!({ "kind": "requestTextOutlines",
                    "payload": { "id": { "kind": "textFrame", "id": "u1" } } }),
            ),
            (
                vec!["snap-point", doc, "usp", "401", "99"],
                json!({ "kind": "requestSnapPoint",
                    "payload": { "query": { "pageId": "usp", "point": [401, 99] } } }),
            ),
            (
                vec!["planar-regions", doc, "oval:u2", "oval:u3"],
                json!({ "kind": "requestPlanarRegions", "payload": { "elementIds": ovals } }),
            ),
        ],
    );
    fx.write("group.js", "paged.createGroup(['oval:u2', 'oval:u3']);");
    fx.run(&["script", doc, "group.js", "-o", "grouped.paged"])
        .code(0);
    let group = fx.run(&["query", "grouped.paged", "group"]).code(0).stdout;
    let group = group.trim();
    assert!(group.starts_with("group:"), "one group: {group}");
    same_replies(
        &fx,
        "grouped.paged",
        "",
        &[(
            vec!["group-leaves", "grouped.paged", group],
            json!({ "kind": "requestGroupLeaves", "payload": { "groupId": group } }),
        )],
    );
}

#[test]
fn reads_with_a_font() {
    covers!("cli:paged read measure-text", "script:paged.read");
    let fx = Fx::new("conformance-font-reads");
    fx.seeded("doc.paged");
    fx.write(
        "inter.ttf",
        std::fs::read(crate::golden::inter()).expect("Inter"),
    );
    same_replies(
        &fx,
        "doc.paged",
        r#", { fonts: ["inter.ttf"] }"#,
        &[(
            vec![
                "measure-text",
                "doc.paged",
                "Inter",
                "Hello",
                "--size-pt",
                "24",
                "--fonts",
                "inter.ttf",
            ],
            json!({ "kind": "requestMeasureText",
                "payload": { "family": "Inter", "text": "Hello", "sizePt": 24 } }),
        )],
    );
}

/// The reads that answer bytes: the command writes them to its file and
/// prints the rest of the reply; a script has both in the reply.
#[test]
fn reads_of_bytes() {
    covers!(
        "cli:paged read placed-asset",
        "cli:paged read font-face",
        "cli:paged read swatch-library",
        "script:paged.read"
    );
    let fx = Fx::new("conformance-byte-reads");
    fx.placed("doc.paged");
    fx.write(
        "inter.ttf",
        std::fs::read(crate::golden::inter()).expect("Inter"),
    );
    let out = script(
        &fx,
        r#"paged.open("doc.paged", { fonts: ["inter.ttf"] });
           console.log(paged.read({ kind: "requestPlacedAssetBytes", payload: { elementId: "u5" } }));
           console.log(paged.read({ kind: "requestFontFaceBytes", payload: { family: "Inter" } }));
           console.log(paged.read({ kind: "exportSwatchLibrary", payload: {} }));"#,
    );
    let split = |i: usize, field: &str| -> (Value, Vec<u8>) {
        let mut reply: Value = serde_json::from_str(&out[i]).unwrap();
        let bytes = reply["payload"][field].take();
        reply["payload"][field] = json!([]);
        (reply, serde_json::from_value(bytes).unwrap())
    };

    let (reply, bytes) = split(0, "encoded");
    let cli = fx
        .run(&["read", "placed-asset", "doc.paged", "u5", "-o", "cli.png"])
        .code(0);
    assert_eq!(reply, cli.json());
    assert_eq!(reply["payload"]["found"], true);
    assert!(bytes == fx.read("cli.png"), "the picture's bytes differ");

    let (reply, bytes) = split(1, "bytes");
    let cli = fx
        .run(&[
            "read",
            "font-face",
            "doc.paged",
            "Inter",
            "-o",
            "cli.ttf",
            "--fonts",
            "inter.ttf",
        ])
        .code(0);
    assert_eq!(reply, cli.json());
    assert!(bytes == fx.read("cli.ttf"), "the face's bytes differ");

    let (_, bytes) = split(2, "aseBytes");
    fx.run(&["read", "swatch-library", "doc.paged", "-o", "cli.ase"])
        .code(0);
    assert!(bytes == fx.read("cli.ase"), "the swatch library differs");
    assert!(bytes.starts_with(b"ASEF"));
}

/// The reads a script also has a function of its own for: the function
/// answers the reply's payload.
#[test]
fn reads_with_a_function() {
    covers!(
        "cli:paged read provenance",
        "cli:paged read style-impact",
        "cli:paged read explain",
        "cli:paged read ink-at",
        "cli:paged read lookup",
        "cli:paged read page-delete-consequences",
        "script:paged.provenance",
        "script:paged.styleImpact",
        "script:paged.explain",
        "script:paged.inkAt",
        "script:paged.lookup",
        "script:paged.pageDeleteConsequences"
    );
    let fx = Fx::new("conformance-function-reads");
    fx.seeded("doc.paged");
    let doc = "doc.paged";
    let range = "storyRange:Story/u0@0..5";
    let style = "style:paragraph/ParagraphStyle/$ID/[No paragraph style]";
    let reads = [
        (
            vec![
                "provenance",
                doc,
                range,
                "textFrame:u1",
                "--path",
                "characterFontSize",
            ],
            json!({ "kind": "requestProvenance", "payload": { "items": [
                { "address": range, "paths": ["characterFontSize"] },
                { "address": "textFrame:u1", "paths": ["characterFontSize"] } ] } }),
        ),
        (
            vec![
                "style-impact",
                doc,
                style,
                "--path",
                "characterFontSize",
                "--value",
                "30",
            ],
            json!({ "kind": "requestStyleImpact", "payload": {
                "style": style, "change": { "path": "characterFontSize", "value": 30 } } }),
        ),
        (
            vec!["explain", doc, "textFrame:u1", "--aspect", "overset"],
            json!({ "kind": "requestExplain", "payload": {
                "item": { "kind": "textFrame", "id": "u1" }, "aspect": "overset" } }),
        ),
        (
            vec!["ink-at", doc, "usp", "580", "20"],
            json!({ "kind": "requestInkAt", "payload": { "pageId": "usp", "point": [580, 20] } }),
        ),
        (
            vec!["lookup", doc, r#"{"kind":"swatchUsage"}"#],
            json!({ "kind": "requestLookup", "payload": { "kind": "swatchUsage" } }),
        ),
        (
            vec!["page-delete-consequences", doc, "usp"],
            json!({ "kind": "requestPageDeleteConsequences", "payload": { "pageIds": ["usp"] } }),
        ),
    ];
    same_replies(&fx, doc, "", &reads);
    let functions = script(
        &fx,
        &format!(
            r#"paged.open({doc:?});
               console.log(paged.provenance([{{ address: {range:?}, paths: ["characterFontSize"] }},
                 {{ address: "textFrame:u1", paths: ["characterFontSize"] }}]));
               console.log(paged.styleImpact({style:?}, {{ path: "characterFontSize", value: 30 }}));
               console.log(paged.explain("textFrame:u1", "overset"));
               console.log(paged.inkAt("usp", 580, 20));
               console.log(paged.lookup({{ kind: "swatchUsage" }}));
               console.log(paged.pageDeleteConsequences(["usp"]));"#
        ),
    );
    assert_eq!(functions.len(), reads.len(), "{functions:?}");
    for ((args, _), answer) in reads.iter().zip(&functions) {
        let mut argv = vec!["read"];
        argv.extend(args);
        let cli = fx.run(&argv).code(0).json();
        assert!(!cli["payload"].is_null(), "{args:?}");
        same_json(cli["payload"].clone(), answer);
    }
}

/// `inspect` is a report a script composes from its reads: the page count,
/// the pages and their sizes, the stories and the page digests.
#[test]
fn inspect() {
    covers!(
        "cli:paged inspect",
        "script:paged.documentInfo",
        "script:paged.digest"
    );
    let fx = Fx::new("conformance-inspect");
    fx.seeded("doc.paged");
    let cli = fx.run(&["inspect", "doc.paged", "--json"]).code(0).json();
    let out = script(
        &fx,
        r#"const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
           paged.open("doc.paged");
           const pages = parse(paged.pages());
           const stories = parse(paged.stories());
           console.log(JSON.stringify({
             pageCount: parse(paged.documentInfo()).pages,
             pageIds: pages.map((p) => p.selfId),
             pageSizesPt: pages.map((p) => p.sizePt),
             stories: stories.length,
             oversetStories: stories.filter((s) => s.overset).length,
           }));
           console.log(paged.digest());"#,
    );
    same_json(
        json!({
            "pageCount": cli["pageCount"],
            "pageIds": cli["pageIds"],
            "pageSizesPt": cli["pageSizesPt"],
            "stories": cli["stats"]["stories"],
            "oversetStories": cli["stats"]["oversetStories"],
        }),
        &out[0],
    );
    // A digest is a 64-bit number: read from the reply's text, not through
    // JavaScript.
    let digest: Value = serde_json::from_str(&out[1]).unwrap();
    let ours: Vec<String> = cli["pageIds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|id| {
            let digest = &digest["pageDigests"][id.as_str().unwrap()];
            format!("{:016x}", digest.as_u64().unwrap())
        })
        .collect();
    assert_eq!(json!(ours), cli["pageDigests"]);
}

#[test]
fn get_property() {
    covers!("cli:paged get", "script:paged.get");
    let fx = Fx::new("conformance-get");
    fx.seeded("doc.paged");
    let asked = [
        ("textFrame:u1", "frameBounds"),
        ("storyRange:Story/u0@0..5", "characterFontSize"),
        ("story:Story/u0", "text"),
    ];
    let mut source = "paged.open(\"doc.paged\");\n".to_string();
    for (address, path) in asked {
        source.push_str(&format!("console.log(paged.get({address:?}, {path:?}));\n"));
    }
    let out = script(&fx, &source);
    for ((address, path), ours) in asked.into_iter().zip(&out) {
        let cli = fx.run(&["get", "doc.paged", address, path]).code(0);
        assert_eq!(ours, cli.stdout.trim_end(), "{address} {path}");
    }
}

#[test]
fn invoke_operation() {
    covers!(
        "cli:paged invoke",
        "script:paged.batch",
        "script:paged.invoke"
    );
    let fx = Fx::new("conformance-invoke");
    fx.seeded("doc.paged");
    let args = r#"{"pageId":"usp","bounds":[10,10,60,120]}"#;
    fx.run(&[
        "invoke",
        "doc.paged",
        "insertTextFrame",
        args,
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        &format!(
            r#"const d = paged.open("doc.paged");
               paged.batch([{{ op: "insertTextFrame", args: {args} }}]);
               d.saveCopy("script.paged");"#
        ),
    );
    same_file(&fx, "cli.paged", "script.paged");
    // The same operation as a typed command, with an address for its page.
    let args = r#"{"pageId":"page:usp","bounds":[10,10,60,120]}"#;
    let id = "core.insertTextFrame";
    let cli = fx.run(&["invoke", "doc.paged", id, args, "-o", "cli2.paged"]);
    let out = script(
        &fx,
        &format!(
            r#"const d = paged.open("doc.paged");
               console.log(await paged.invoke("{id}", {args}));
               d.saveCopy("script2.paged");"#
        ),
    );
    same_json(serde_json::from_str(&cli.code(0).stdout).unwrap(), &out[0]);
    same_file(&fx, "cli2.paged", "script2.paged");
    same_file(&fx, "cli.paged", "cli2.paged");
}

#[test]
fn commands_are_the_same() {
    covers!("cli:paged ops", "script:paged.commands");
    let fx = Fx::new("conformance-commands");
    let ops: Vec<Value> = serde_json::from_str(&fx.run(&["ops", "--json"]).code(0).stdout).unwrap();
    let out = script(&fx, "paged.create();\nconsole.log(await paged.commands());");
    let commands: Vec<Value> = serde_json::from_str(&out[0]).unwrap();
    let ids = |module: bool| {
        let ids = commands.iter().map(|c| c["id"].as_str().unwrap());
        let mut ids: Vec<&str> = ids.filter(|id| id.starts_with("core.") != module).collect();
        ids.sort_unstable();
        ids
    };
    let named = |module: bool| {
        let rows = ops.iter().filter(|r| r["owner"].is_string() == module);
        let rows = rows.filter(|r| r["invokable"] == true);
        let mut ops: Vec<&str> = rows.map(|r| r["op"].as_str().unwrap()).collect();
        ops.sort_unstable();
        ops
    };
    assert_eq!(ids(true), named(true), "the modules' commands");
    // A command for every operation; what is none by itself is excused in the
    // registry's own table, where a test holds the two together.
    let operations = named(false);
    for id in ids(false) {
        let op = id.trim_start_matches("core.");
        assert!(operations.contains(&op), "{id} is an operation");
    }
}

#[test]
fn parts() {
    covers!(
        "cli:paged parts list",
        "cli:paged parts read",
        "script:paged.read"
    );
    let fx = Fx::new("conformance-parts");
    fx.seeded("doc.paged");
    fx.write("data.json", r#"{"a":1}"#);
    let path = "paged/tool/data.json";
    fx.run(&[
        "parts",
        "write",
        "doc.paged",
        path,
        "data.json",
        "--caller",
        "tool",
        "--save",
        "w.paged",
    ])
    .code(0);
    let out = script(
        &fx,
        &format!(
            r#"paged.open("w.paged");
               console.log(paged.read({{ kind: "listPagedParts", payload: {{ prefix: "" }} }}));
               console.log(paged.read({{ kind: "readPagedPart", payload: {{ path: {path:?} }} }}));"#
        ),
    );
    let list: Value = serde_json::from_str(&out[0]).unwrap();
    let cli = fx.run(&["parts", "list", "w.paged"]).code(0);
    let paths: Vec<&str> = cli.stdout.lines().collect();
    assert_eq!(list["payload"]["paths"], json!(paths));
    assert!(paths.contains(&path), "{paths:?}");
    let part: Value = serde_json::from_str(&out[1]).unwrap();
    let cli = fx.run(&["parts", "read", "w.paged", path]).code(0);
    assert_eq!(part["payload"]["bytes"], json!(cli.stdout.as_bytes()));
}

/// A part written, and one deleted, by the command and by the script: the
/// same `.paged`.
#[test]
fn parts_written() {
    covers!(
        "cli:paged parts write",
        "cli:paged parts delete",
        "script:paged.writePart",
        "script:paged.deletePart"
    );
    let fx = Fx::new("conformance-parts-written");
    fx.seeded("doc.paged");
    fx.write("data.json", r#"{"a":"ä"}"#);
    let (kept, gone) = ("paged/tool/data.json", "paged/tool/old.bin");
    let write = |doc: &str, path: &str, out: &str| {
        fx.run(&["parts", "write", doc, path, "data.json", "--save", out])
            .code(0);
    };
    write("doc.paged", gone, "w0.paged");
    write("w0.paged", kept, "w1.paged");
    fx.run(&["parts", "delete", "w1.paged", gone, "--save", "cli.paged"])
        .code(0);
    let out = script(
        &fx,
        &format!(
            r#"const doc = paged.open("w0.paged");
               doc.writePart({kept:?}, '{{"a":"ä"}}');
               const bytes = (path) => paged.read({{ kind: "readPagedPart", payload: {{ path }} }});
               const text = bytes({kept:?});
               paged.writePart({kept:?}, new Uint8Array([1, 2]));
               console.log(JSON.stringify(JSON.parse(bytes({kept:?})).payload.bytes));
               paged.writePart({kept:?}, JSON.parse(text).payload.bytes);
               console.log(bytes({kept:?}) === text);
               for (const bad of [
                 () => paged.writePart("mimetype", "x"),
                 () => paged.writePart({kept:?}, {{ a: 1 }}),
                 () => paged.deletePart("designmap.xml"),
               ])
                 try {{ bad(); console.log("written"); }} catch (e) {{ console.log(e.message); }}
               doc.save("js1.paged");
               const next = paged.open("w1.paged");
               console.log(next.deletePart({gone:?}), paged.deletePart({gone:?}));
               next.save("js.paged");"#
        ),
    );
    assert_eq!(&out[..2], ["[1,2]", "true"]);
    assert!(out[2].contains("must start with `paged/`"), "{}", out[2]);
    assert!(out[3].contains("its text or its bytes"), "{}", out[3]);
    assert!(out[4].contains("must start with `paged/`"), "{}", out[4]);
    assert_eq!(out[5], "true false");
    // Step by step: a part written since a file was opened is saved after
    // the parts it came with.
    same_file(&fx, "w1.paged", "js1.paged");
    same_file(&fx, "cli.paged", "js.paged");
}

/// A document bound to a CSV source by paged.data's labels, with the source
/// beside it.
fn bound(fx: &Fx) {
    fx.blank("blank.paged");
    fx.write("author.js", crate::data_cli::AUTHOR);
    fx.run(&["script", "blank.paged", "author.js", "-o", "bound.paged"])
        .code(0);
    fx.write("products.csv", "name,opacity\nAda,40\nGrace,75\n");
}

#[test]
fn data_override() {
    covers!("cli:paged data override", "script:paged.dataOverride");
    let fx = Fx::new("conformance-data-override");
    bound(&fx);
    let cli = fx
        .run(&[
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
            "--date",
            "2026-12-12",
            "-o",
            "cli.paged",
            "--json",
        ])
        .code(0)
        .json();
    let out = script(
        &fx,
        r#"const d = paged.open("bound.paged");
           const r = d.dataOverride({ binding: "v_name", value: "Countess of Lovelace",
             sources: { products: "products.csv" }, record: 0, evaluationDate: "2026-12-12" });
           console.log(JSON.stringify(r));
           d.saveCopy("script.paged");"#,
    );
    assert_eq!(cli["override"]["value"], "Countess of Lovelace");
    same_json(cli, &out[0]);
    same_file(&fx, "cli.paged", "script.paged");
}

/// The lighting publication (`modules/data/conformance/publication`): the
/// document its script `author` makes on a blank page, and its rows as
/// `products.csv`. What the script printed.
fn lighting(fx: &Fx, author: &str, doc: &str) -> String {
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/publication/lighting");
    let read = |name: &str| std::fs::read(fixture.join(name)).unwrap();
    fx.run(&["new", "--size", "a5", "-o", "blank.paged"])
        .code(0);
    fx.write("author.js", read(author));
    fx.write("products.csv", read("rows-v1.csv"));
    fx.run(&["script", "blank.paged", "author.js", "-o", doc])
        .code(0)
        .stdout
}

#[test]
fn data_compose() {
    covers!("cli:paged data compose", "script:paged.dataCompose");
    let fx = Fx::new("conformance-data-compose");
    let printed = lighting(&fx, "author-cards.js", "cards.paged");
    let group = printed
        .lines()
        .find_map(|l| l.split("group:").nth(1))
        .unwrap_or_else(|| panic!("the script printed no group: {printed}"))
        .trim();
    let cli = fx
        .run(&[
            "data",
            "compose",
            "cards.paged",
            "--group",
            group,
            "--query",
            "catalogue",
            "--row-gap",
            "12",
            "--source",
            "products=products.csv",
            "--date",
            "2026-12-12",
            "-o",
            "cli.paged",
            "--json",
        ])
        .code(0)
        .json();
    let out = script(
        &fx,
        &format!(
            r#"const d = paged.open("cards.paged");
               const r = d.dataCompose({{ group: {group:?}, query: "catalogue", rowGapPt: 12,
                 sources: {{ products: "products.csv" }}, evaluationDate: "2026-12-12" }});
               console.log(JSON.stringify(r));
               d.saveCopy("script.paged");"#
        ),
    );
    assert_eq!(cli["copies"], 8, "{cli:#}");
    same_json(cli, &out[0]);
    same_file(&fx, "cli.paged", "script.paged");
}

/// The command also writes the released document and its manifest, and
/// names both in its report.
#[test]
fn data_publish() {
    covers!("cli:paged data publish", "script:paged.dataPublish");
    let fx = Fx::new("conformance-data-publish");
    lighting(&fx, "author.js", "template.paged");
    let run = [
        "--source",
        "products=products.csv",
        "--key",
        "sku=P-100",
        "--date",
        "2026-12-12",
        "--json",
    ];
    let mut candidate = vec!["data", "candidate", "template.paged"];
    candidate.extend(run);
    fx.write("proof.json", fx.run(&candidate).code(0).stdout.as_bytes());
    let mut publish = vec!["data", "publish", "template.paged"];
    publish.extend(run);
    publish.extend(["--proof", "proof.json", "-o", "cli.paged"]);
    let mut cli = fx.run(&publish).code(0).json();
    assert_eq!(cli["disposition"], "released", "{cli:#}");
    for written in ["saved", "manifest"] {
        let named = cli.as_object_mut().unwrap().remove(written);
        assert!(named.is_some(), "the report names no {written}");
    }
    let out = script(
        &fx,
        r#"const d = paged.open("template.paged");
           const r = d.dataPublish({ sources: { products: "products.csv" }, key: { sku: "P-100" },
             evaluationDate: "2026-12-12", proof: "proof.json" });
           console.log(JSON.stringify(r));
           d.saveCopy("script.paged");"#,
    );
    same_json(cli, &out[0]);
    same_file(&fx, "cli.paged", "script.paged");
}

/// The tagged template at `t.idml` and the data at `data.xml`.
fn tagged(fx: &Fx) {
    fx.write("t.idml", paged_gen::fixtures::tagged_template_idml());
    fx.write(
        "data.xml",
        "<Root><Headline>Autumn Sale</Headline><Extra a=\"1\">more</Extra></Root>",
    );
}

/// A command's report: the first line it prints, before what it wrote.
fn report(stdout: &str) -> Value {
    serde_json::from_str(stdout.lines().next().unwrap_or_default()).unwrap()
}

#[test]
fn xml_import() {
    covers!("cli:paged xml import", "script:paged.importXml");
    let fx = Fx::new("conformance-xml-import");
    tagged(&fx);
    let cli = fx
        .run(&["xml", "import", "t.idml", "data.xml", "-o", "cli.paged"])
        .code(0);
    let out = script(
        &fx,
        r#"const d = paged.open("t.idml");
           const r = d.importXml("data.xml");
           console.log(typeof r === "string" ? r : JSON.stringify(r));
           d.saveCopy("script.paged");"#,
    );
    same_json(report(&cli.stdout), &out[0]);
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn xml_place() {
    covers!("cli:paged xml place", "script:paged.placeXml");
    let fx = Fx::new("conformance-xml-place");
    tagged(&fx);
    let cli = fx
        .run(&[
            "xml",
            "place",
            "t.idml",
            "di2i4",
            "rectangle:rLogo",
            "-o",
            "cli.paged",
        ])
        .code(0);
    let out = script(
        &fx,
        r#"const d = paged.open("t.idml");
           const r = paged.placeXml("di2i4", "rectangle:rLogo");
           console.log(typeof r === "string" ? r : JSON.stringify(r));
           d.saveCopy("script.paged");"#,
    );
    same_json(report(&cli.stdout), &out[0]);
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn xml_export() {
    covers!("cli:paged xml export", "script:paged.exportXml");
    let fx = Fx::new("conformance-xml-export");
    tagged(&fx);
    fx.run(&["xml", "export", "t.idml", "-o", "cli.xml"])
        .code(0);
    fx.run(&[
        "xml",
        "export",
        "t.idml",
        "--from",
        "di2i5",
        "-o",
        "cli-letter.xml",
    ])
    .code(0);
    script(
        &fx,
        r#"const d = paged.open("t.idml");
           d.exportXml("script.xml");
           d.exportXml("script-letter.xml", { from: "di2i5" });"#,
    );
    same_file(&fx, "cli.xml", "script.xml");
    same_file(&fx, "cli-letter.xml", "script-letter.xml");
}

#[test]
fn xml_xpath() {
    covers!("cli:paged xml xpath", "script:paged.evaluateXPath");
    let fx = Fx::new("conformance-xml-xpath");
    tagged(&fx);
    let expression = "//Letter/*[@label] | //Price/text()";
    let whole = fx
        .run(&["xml", "xpath", "t.idml", expression, "--json"])
        .code(0)
        .json();
    let from = fx
        .run(&[
            "xml",
            "xpath",
            "t.idml",
            "@*",
            "--context",
            "di2i3",
            "--json",
        ])
        .code(0)
        .json();
    assert!(whole.as_array().is_some_and(|a| !a.is_empty()));
    let out = script(
        &fx,
        &format!(
            r#"const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
               paged.open("t.idml");
               console.log(text(paged.evaluateXPath({expression:?})));
               console.log(text(paged.evaluateXPath("@*", "di2i3")));"#
        ),
    );
    same_json(whole, &out[0]);
    same_json(from, &out[1]);
}

/// A template: `headline`, a text field, beside a frame the template does
/// not open.
const TEMPLATE: &str = r#"
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const page = parse(paged.pages())[0].selfId;
const frame = paged.insertTextFrame(page, [72, 72, 200, 300]);
paged.insertText(parse(paged.stories())[0].selfId, 0, "Old title");
paged.setPluginMetadata(String(frame), "x-paged:template",
  JSON.stringify({ v: 1, data: { field: { name: "headline", kind: "text" } } }));
paged.insertFrame(page, [300, 72, 360, 200]);
"#;

/// `template check` is a verdict a script composes: the template refilled
/// with the submission's values is the submission, page by page and in
/// state.
#[test]
fn template_check() {
    covers!("cli:paged template check", "script:paged.templateFields");
    let fx = Fx::new("conformance-template-check");
    fx.run(&["new", "--size", "a5", "-o", "blank.paged"])
        .code(0);
    fx.write("author.js", TEMPLATE);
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
    fx.write(
        "move.js",
        r#"const [frame] = JSON.parse(paged.query("rectangle"));
           if (!paged.set(frame, "frameBounds", [320, 90, 380, 220])) throw new Error("not moved");"#,
    );
    fx.run(&["script", "filled.paged", "move.js", "-o", "moved.paged"])
        .code(0);
    for (submission, code, verdict) in [("filled.paged", 0, true), ("moved.paged", 1, false)] {
        let cli = fx
            .run(&["template", "check", "t.paged", submission, "--json"])
            .code(code)
            .json();
        assert_eq!(cli["ok"], verdict, "{submission}: {cli:#}");
        let out = script(
            &fx,
            &format!(
                r#"const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
                   paged.open({submission:?});
                   const values = parse(paged.templateFields()).filter((f) => f.value)
                     .map((f) => ({{ name: f.field.name, value: f.value }}));
                   const submitted = paged.digest();
                   paged.open("t.paged").fillTemplate(values);
                   console.log(paged.digest() === submitted);
                   console.log(JSON.stringify(values));"#
            ),
        );
        assert_eq!(out[0], verdict.to_string(), "{submission}");
        same_json(cli["values"].clone(), &out[1]);
    }
}

#[test]
fn template_kinds() {
    covers!(
        "cli:paged template kinds",
        "script:paged.templateFieldKinds"
    );
    let fx = Fx::new("conformance-template-kinds");
    let cli = fx.run(&["template", "kinds", "--json"]).code(0).json();
    assert!(cli["kinds"].as_array().is_some_and(|k| !k.is_empty()));
    let out = script(
        &fx,
        "console.log(JSON.stringify(paged.templateFieldKinds()));",
    );
    same_json(cli["kinds"].clone(), &out[0]);
}

/// A document whose items have names, made a template by both.
#[test]
fn template_ingest() {
    covers!("cli:paged template ingest", "script:paged.openAsTemplate");
    let fx = Fx::new("conformance-template-ingest");
    fx.run(&["new", "--size", "a5", "-o", "blank.paged"])
        .code(0);
    fx.write(
        "name.js",
        r#"const [page] = JSON.parse(paged.pages());
           const box = paged.insertFrame(page.selfId, [40, 40, 120, 200]);
           if (!paged.set(String(box), "itemName", "Cover")) throw new Error("not named");"#,
    );
    fx.run(&["script", "blank.paged", "name.js", "-o", "named.paged"])
        .code(0);
    let ingest = ["template", "ingest", "named.paged", "-o"];
    fx.run(&[&ingest[..], &["none.paged"]].concat()).code(1);
    let mut cli = fx
        .run(&[&ingest[..], &["cli.paged", "--names", "--json"]].concat())
        .code(0)
        .json();
    assert_eq!(cli["fields"][0]["field"]["name"], "Cover");
    fx.write(
        "conformance.js",
        r#"try { paged.openAsTemplate(); console.log("made") } catch (e) { console.log(e.code) }
           console.log(JSON.stringify(paged.openAsTemplate({ names: true })));"#,
    );
    let args = [
        "script",
        "named.paged",
        "conformance.js",
        "--role",
        "author",
        "-o",
        "script.paged",
    ];
    let said = fx.run(&args).code(0).stdout;
    let said: Vec<&str> = said.lines().collect();
    assert_eq!(said[0], "[log] noFields");
    // The command also says what file it wrote.
    let row = cli.as_object_mut().unwrap();
    assert!(row.remove("path").is_some() && row.remove("bytes").is_some());
    same_json(cli, said[1].trim_start_matches("[log] "));
    same_file(&fx, "cli.paged", "script.paged");
}
