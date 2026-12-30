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
        "1",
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
    // Engine ADR 1534 — the other formats, by the render and by the export.
    for (ext, flags, options) in [
        ("svg", &["--svg-text", "text"][..], r#"{ svgText: "text" }"#),
        (
            "webp",
            &["--dpi", "36", "--transparent"][..],
            "{ dpi: 36, transparent: true }",
        ),
        (
            "tif",
            &["--dpi", "36", "--color-space", "gray"][..],
            r#"{ dpi: 36, colorSpace: "gray" }"#,
        ),
    ] {
        let cli = format!("cli.{ext}");
        let mut args = vec!["render", "doc.paged", "-o", &cli];
        args.extend(flags);
        fx.run(&args).code(0);
        script(
            &fx,
            &format!(
                r#"const d = paged.open("doc.paged");
                   d.render("render.{ext}", {options});
                   d.export("export.{ext}", {options});"#
            ),
        );
        same_file(&fx, &cli, &format!("render.{ext}"));
        same_file(&fx, &cli, &format!("export.{ext}"));
    }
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
    // InDesign's Package for Print options (engine ADR 1353): a PDF with
    // the PDF options an export takes (screen: print is PDF/X-4, which
    // needs an output intent), no fonts, no report.
    std::fs::remove_dir_all(fx.path("package")).unwrap();
    fx.run(&[
        "package",
        "doc.paged",
        "--pdf",
        "--profile",
        "screen",
        "--no-fonts",
        "--no-report",
        "--no-paged",
        "-o",
        "package",
    ])
    .code(0);
    let a = files(&fx.path("package"));
    std::fs::remove_dir_all(fx.path("package")).unwrap();
    script(
        &fx,
        r#"paged.open("doc.paged").package("package", { pdf: { profile: "screen" }, noFonts: true, noReport: true, noPaged: true });"#,
    );
    let b = files(&fx.path("package"));
    assert_eq!(names(&a), names(&b));
    assert!(
        names(&a).iter().any(|n| n.ends_with(".pdf")),
        "{:?}",
        names(&a)
    );
    assert!(!names(&a).iter().any(|n| n.ends_with("Report.txt")));
    for ((name, x), (_, y)) in a.iter().zip(&b) {
        // A PDF carries its creation date; the rest is byte for byte.
        if !name.ends_with(".pdf") {
            assert!(x == y, "{name} differs");
        }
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

/// Engine ADR 1307 — a facing document's margins land on each page's own
/// side: a left-hand page binds on its right, so its inside margin is its
/// right one.
#[test]
fn a_facing_documents_margins_mirror_on_left_hand_pages() {
    covers!("cli:paged new", "script:paged.create");
    let fx = Fx::new("conformance-new-facing-margins");
    fx.run(&[
        "new",
        "--pages",
        "4",
        "--facing",
        "--margins",
        "10,54,20,36",
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        r#"paged.create({ pages: 4, facing: true, margins: [10, 54, 20, 36] }).save("script.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
    let margin = |page: usize, side: &str| {
        fx.run(&[
            "get",
            "cli.paged",
            &format!("page:#{page}"),
            &format!("pageMargin{side}"),
        ])
        .code(0)
        .json()["value"]
            .as_f64()
            .unwrap()
    };
    let sides = |page| ["Top", "Left", "Bottom", "Right"].map(|side| margin(page, side));
    for page in [1, 3] {
        assert_eq!(sides(page), [10.0, 54.0, 20.0, 36.0], "page {page}");
    }
    for page in [2, 4] {
        assert_eq!(sides(page), [10.0, 36.0, 20.0, 54.0], "page {page}");
    }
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

/// Cells of a workbook, and a document made from one (sheet ADR 538).
#[test]
fn place_and_open_a_workbook() {
    covers!("cli:paged place", "script:paged.placeFile");
    let fx = Fx::new("conformance-workbook");
    fx.seeded("seed.paged");
    fx.write("figures.csv", "name;price\nLamp;1.234,50\nDesk;900\n");
    fx.run(&[
        "place",
        "seed.paged",
        "rectangle:u5",
        "figures.csv",
        "--range",
        "A1:B2",
        "--headings",
        "--csv-locale",
        "de-DE",
        "-o",
        "cli.paged",
    ])
    .code(0);
    let csv = ["export", "figures.csv", "--csv-locale", "de-DE", "-o"];
    for out in ["cli-open.paged", "cli.xlsx", "cli.tsv"] {
        fx.run(&[&csv[..], &[out]].concat()).code(0);
    }
    script(
        &fx,
        r#"const csvLocale = "de-DE";
           const d = paged.open("seed.paged");
           d.object("rectangle:u5").place("figures.csv", { range: "A1:B2", headings: true, csvLocale });
           d.saveCopy("script.paged");
           const book = paged.open("figures.csv", { csvLocale });
           book.saveCopy("script-open.paged");
           book.export("script.xlsx");
           book.export("script.tsv");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
    same_file(&fx, "cli-open.paged", "script-open.paged");
    same_file(&fx, "cli.xlsx", "script.xlsx");
    same_file(&fx, "cli.tsv", "script.tsv");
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
           d.saveCopy("script.paged");
           // Filling is one operation, not a change of role: the script goes
           // on editing.
           console.log(JSON.stringify(paged.insertTextFrame(
             JSON.parse(paged.pages())[0].selfId, [10, 10, 60, 60])));"#,
    );
    assert!(out[1].contains("textFrame"), "{}", out[1]);
    same_file(&fx, "cli.paged", "script.paged");
    let read: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(read, fields["fields"]);
}

/// One of InDesign's Data Merge recordings (modules/data's conformance
/// lane), copied into the fixture: its template, data source and images.
fn merge_lane(fx: &Fx, id: &str) {
    let lane = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge");
    let copy = |from: std::path::PathBuf, to: &str| {
        fx.write(
            to,
            std::fs::read(&from).unwrap_or_else(|e| panic!("{from:?}: {e}")),
        );
    };
    copy(lane.join(format!("templates/{id}.idml")), "template.idml");
    copy(lane.join(format!("csv/{id}.csv")), "data.csv");
    for image in ["red.png", "green.png", "blue.png"] {
        copy(lane.join("images").join(image), image);
    }
}

#[test]
fn data_merge() {
    covers!("cli:paged data merge", "script:paged.dataMerge");
    let fx = Fx::new("conformance-data-merge");
    merge_lane(&fx, "image-field");
    fx.run(&[
        "data",
        "merge",
        "template.idml",
        "--source",
        "data.csv",
        "--records",
        "1-2",
        "-o",
        "cli.paged",
    ])
    .code(0);
    let report = fx
        .run(&[
            "data",
            "merge",
            "template.idml",
            "--source",
            "data.csv",
            "--per-page",
            "multiple",
            "--row-spacing",
            "6",
            "--json",
            "-o",
            "cli-multiple.paged",
        ])
        .code(0)
        .json();
    script(
        &fx,
        r#"const d = paged.open("template.idml");
           d.dataMerge("data.csv", { records: "1-2" });
           d.saveCopy("script.paged");"#,
    );
    let out = script(
        &fx,
        r#"const d = paged.open("template.idml");
           const r = d.dataMerge("data.csv", { recordsPerPage: "multiple", rowSpacing: 6 });
           console.log(JSON.stringify(r.pages.length));
           d.saveCopy("script-multiple.paged");"#,
    );
    same_file(&fx, "cli.paged", "script.paged");
    same_file(&fx, "cli-multiple.paged", "script-multiple.paged");
    assert_eq!(
        out[0],
        report["pages"].as_array().unwrap().len().to_string()
    );
}

/// A document bound to a CSV source by paged.data's labels (the data
/// lane's fixture of `data_cli.rs`), with the source beside it.
fn bound(fx: &Fx) {
    fx.blank("blank.paged");
    fx.write("author.js", crate::data_cli::AUTHOR);
    fx.run(&["script", "blank.paged", "author.js", "-o", "bound.paged"])
        .code(0);
    fx.write("products.csv", "name,opacity\nAda,40\nGrace,75\n");
}

#[test]
fn data_bindings() {
    covers!("cli:paged data bindings", "script:paged.dataBindings");
    let fx = Fx::new("conformance-data-bindings");
    bound(&fx);
    let cli = fx
        .run(&["data", "bindings", "bound.paged", "--json"])
        .code(0)
        .json();
    let out = script(
        &fx,
        r#"console.log(JSON.stringify(paged.open("bound.paged").dataBindings()));"#,
    );
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(ours, cli);
    assert!(!cli["bindings"].as_array().unwrap().is_empty());
}

#[test]
fn data_apply() {
    covers!("cli:paged data apply", "script:paged.dataApply");
    let fx = Fx::new("conformance-data-apply");
    bound(&fx);
    fx.run(&[
        "data",
        "apply",
        "bound.paged",
        "--source",
        "products=products.csv",
        "--record",
        "1",
        "-o",
        "cli.paged",
    ])
    .code(0);
    let out = script(
        &fx,
        r#"const d = paged.open("bound.paged");
           const r = d.dataApply({ sources: { products: "products.csv" }, record: 1 });
           console.log(r.failed.length, r.applied.filter(a => a.outcome === "written").length > 0);
           d.saveCopy("script.paged");"#,
    );
    assert_eq!(out[0], "0 true");
    same_file(&fx, "cli.paged", "script.paged");
}

#[test]
fn data_candidate() {
    covers!("cli:paged data candidate", "script:paged.dataCandidate");
    let fx = Fx::new("conformance-data-candidate");
    bound(&fx);
    let cli = fx
        .run(&[
            "data",
            "candidate",
            "bound.paged",
            "--source",
            "products=products.csv",
            "--record",
            "1",
            "--date",
            "2026-12-12",
            "--json",
        ])
        .code(0)
        .json();
    let out = script(
        &fx,
        r#"paged.open("bound.paged").saveCopy("plain.paged");
           const d = paged.open("bound.paged");
           const before = JSON.stringify(d.dataBindings());
           const r = d.dataCandidate({ sources: { products: "products.csv" }, record: 1, evaluationDate: "2026-12-12" });
           console.log(JSON.stringify(r));
           console.log(JSON.stringify(d.dataBindings()) === before);
           d.saveCopy("after.paged");"#,
    );
    // A script's numbers cross JavaScript, so 75 comes back as 75.0.
    fn floats(v: serde_json::Value) -> serde_json::Value {
        match v {
            serde_json::Value::Number(n) => serde_json::json!(n.as_f64()),
            serde_json::Value::Array(a) => a.into_iter().map(floats).collect(),
            serde_json::Value::Object(o) => o.into_iter().map(|(k, v)| (k, floats(v))).collect(),
            other => other,
        }
    }
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(floats(ours), floats(cli.clone()));
    assert_eq!(out[1], "true");
    assert!(cli["apply"]["applied"]
        .as_array()
        .is_some_and(|a| !a.is_empty()));
    // The candidate wrote nothing: the document saves as one never asked.
    same_file(&fx, "plain.paged", "after.paged");
}

#[test]
fn data_batch() {
    covers!("cli:paged data batch", "script:paged.dataBatch");
    let fx = Fx::new("conformance-data-batch");
    fx.write("job.json", crate::golden_hosts::BATCH_JOB);
    let cli = fx.run(&["data", "batch", "job.json"]).code(0).json();
    let out = script(
        &fx,
        &format!(
            "console.log(JSON.stringify(paged.dataBatch({})));",
            crate::golden_hosts::BATCH_JOB
        ),
    );
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    // A script's numbers went through JavaScript: 20.0 comes back as 20.
    assert_eq!(numbers_as_f64(ours), numbers_as_f64(cli));
}

/// `value` with every number a float, so an integer and the same float
/// compare equal.
fn numbers_as_f64(value: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    match value {
        Value::Number(n) => n.as_f64().map_or(Value::Number(n), |f| f.into()),
        Value::Array(a) => Value::Array(a.into_iter().map(numbers_as_f64).collect()),
        Value::Object(o) => {
            Value::Object(o.into_iter().map(|(k, v)| (k, numbers_as_f64(v))).collect())
        }
        other => other,
    }
}

#[test]
fn preflight() {
    covers!("cli:paged preflight", "script:paged.preflight");
    let fx = Fx::new("conformance-preflight");
    merge_lane(&fx, "overset");
    // The merged document holds an overset record: preflight finds it.
    fx.run(&[
        "data",
        "merge",
        "template.idml",
        "--source",
        "data.csv",
        "-o",
        "merged.paged",
    ])
    .code(0);
    let cli = fx
        .run(&["preflight", "merged.paged", "--json"])
        .code(0)
        .json();
    let out = script(
        &fx,
        r#"console.log(JSON.stringify(paged.open("merged.paged").preflight({ profile: "basic" })));"#,
    );
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(numbers_as_f64(ours), numbers_as_f64(cli.clone()));
    assert!(cli["findings"]
        .as_array()
        .unwrap()
        .iter()
        .any(|f| f["rule"] == "text.overset" && f["page"] == 2));
}

#[test]
#[allow(non_snake_case)] // the `__feat__<id>` suffix links the test to its cockpit feature
fn sign_off__feat__data_sign_off() {
    covers!("cli:paged sign-off", "script:paged.signOff");
    let fx = Fx::new("conformance-sign-off");
    fx.run(&["new", "-o", "blank.paged"]).code(0);
    script(
        &fx,
        r#"const d = paged.open("blank.paged");
           paged.setDocumentMetadata("x-paged:contract", JSON.stringify({ v: 1, data: {
             standard: "pdf17",
             approval: { status: "draft", reviewers: [], secondPerson: true } } }));
           d.save("draft.paged");"#,
    );
    let sign = |doc: &str, by: &str, at: &str, out: &str| {
        fx.run(&["sign-off", doc, "--by", by, "--at", at, "-o", out, "--json"])
            .code(0)
            .json()
    };
    let first = sign("draft.paged", "Ada Reader", "1797410714241", "one.paged");
    assert_eq!(first["status"], "awaitingSecond");
    let cli = sign("one.paged", "Ben Writer", "1797410714242", "cli.paged");
    assert_eq!(cli["status"], "approved");
    let out = script(
        &fx,
        r#"const d = paged.open("draft.paged");
           d.signOff({ by: "Ada Reader", at: 1797410714241 });
           const r = d.signOff({ by: "Ben Writer", at: 1797410714242 });
           d.save("script.paged");
           console.log(JSON.stringify(r));"#,
    );
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    assert_eq!(numbers_as_f64(ours), numbers_as_f64(cli));
    same_file(&fx, "cli.paged", "script.paged");
}

/// A web frame's HTML is rendered by the editor alone: a PDF or an image
/// made here says so instead of showing an empty frame in silence.
#[test]
fn a_web_frame_that_is_not_drawn_is_said() {
    covers!("cli:paged export", "script:paged.exportDocument");
    let fx = Fx::new("conformance-web-frame");
    fx.seeded("seed.paged");
    let out = script(
        &fx,
        r#"const d = paged.open("seed.paged");
           console.log(d.export("before.pdf").diagnostics.length);
           paged.setPluginMetadata("rectangle:u5", "x-paged:media.paged.web",
             JSON.stringify({ v: 1, data: { html: "<p>Hello</p>" } }));
           console.log(d.export("script.pdf").diagnostics.join("|"));
           d.save("web.paged");"#,
    );
    assert_eq!(out[0], "0");
    assert!(out[1].contains("1 web frame(s) hold HTML"), "{}", out[1]);
    assert!(out[1].contains("(u5)"), "{}", out[1]);
    for args in [
        ["export", "web.paged", "-o", "cli.pdf"],
        ["render", "web.paged", "-o", "cli.png"],
    ] {
        let run = fx.run(&args).code(0);
        assert!(run.stderr.contains("web frame(s) hold HTML"), "{args:?}");
    }
}

/// A sign-off that names no time is dated by the wall clock through both
/// doors: the approval's `at` is milliseconds since 1970.
#[test]
fn a_sign_off_is_dated_by_the_wall_clock() {
    covers!("cli:paged sign-off", "script:paged.signOff");
    let fx = Fx::new("conformance-sign-off-clock");
    fx.run(&["new", "-o", "blank.paged"]).code(0);
    let now = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as f64
    };
    let before = now();
    let out = script(
        &fx,
        r#"const d = paged.open("blank.paged");
           paged.setDocumentMetadata("x-paged:contract", JSON.stringify({ v: 1, data: {
             standard: "pdf17", approval: { status: "draft", reviewers: [] } } }));
           d.save("draft.paged");
           console.log(JSON.stringify(d.signOff({ by: "Ada Reader" })));"#,
    );
    let cli = fx
        .run(&[
            "sign-off",
            "draft.paged",
            "--by",
            "Ada Reader",
            "-o",
            "cli.paged",
            "--json",
        ])
        .code(0)
        .json();
    let ours: serde_json::Value = serde_json::from_str(&out[0]).unwrap();
    for (door, report) in [("script", &ours), ("cli", &cli)] {
        let at = report["signatures"][0]["at"].as_f64().unwrap();
        assert!(
            (before..=now()).contains(&at),
            "{door}: signed at {at}, not between {before} and now"
        );
    }
}

#[test]
fn snippets() {
    covers!(
        "cli:paged snippet export",
        "cli:paged snippet place",
        "script:paged.exportSnippet",
        "script:paged.placeSnippet"
    );
    let fx = Fx::new("conformance-snippets");
    fx.seeded("doc.paged");
    fx.run(&["new", "-o", "blank.paged"]).code(0);
    let frames = fx
        .run(&["query", "doc.paged", "textFrame", "--json"])
        .code(0)
        .json();
    let first = frames["payload"]["addresses"][0]
        .as_str()
        .unwrap()
        .to_string();
    fx.run(&[
        "snippet",
        "export",
        "doc.paged",
        "--items",
        &first,
        "-o",
        "cli.idms",
    ])
    .code(0);
    fx.run(&[
        "snippet",
        "place",
        "blank.paged",
        "cli.idms",
        "--at",
        "36,48",
        "-o",
        "cli.paged",
    ])
    .code(0);
    script(
        &fx,
        &format!(
            r#"const d = paged.open("doc.paged");
               d.exportSnippet([{first:?}], "script.idms");
               const b = paged.open("blank.paged");
               const placed = b.placeSnippet("script.idms", {{ at: [36, 48] }});
               console.log(placed.length);
               b.saveCopy("script.paged");"#
        ),
    );
    same_file(&fx, "cli.idms", "script.idms");
    same_file(&fx, "cli.paged", "script.paged");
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
