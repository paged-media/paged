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

//! The registry of typed commands and named objects without an editor
//! (engine ADR 1539): what a script and the command line get for the same
//! names the editor answers.

use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::OpenOptions;
use paged_script::{ScriptBudget, ScriptResult};

fn app() -> App {
    App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

fn script(app: &mut App, source: &str) -> ScriptResult {
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    app.run_script(&format!("paged.create();\n{source}"), budget)
}

fn log(app: &mut App, source: &str) -> Vec<String> {
    let r = script(app, source);
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn a_script_runs_an_engine_command_and_goes_on_with_what_it_made() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const page = JSON.parse(paged.pages())[0].selfId;
const made = JSON.parse(await paged.invoke("core.insertTextFrame", { pageId: `page:${page}`, bounds: [36, 36, 136, 236] }));
const [box] = made.created;
console.log(box.startsWith("textFrame:"), made.undoSteps);
paged.set(box, "frameFillColor", "Color/Black");
console.log(paged.get(box, "frameFillColor"));
"#,
    );
    assert_eq!(out[0], "true 1", "{out:?}");
    assert!(out[1].contains("Color/Black"), "{out:?}");
}

#[test]
fn the_commands_are_listed_and_one_nobody_has_is_refused_by_its_code() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const all = JSON.parse(await paged.commands());
console.log(all.some((c) => c.id === "core.insertPage"));
console.log(JSON.parse(await paged.commands("no.such.module")).length);
for (const [id, args] of [
  ["media.nobody.command.x", {}],
  ["core.insertTextFrame", { pageId: "page:none" }],
  ["core.insertTextFrame", { pageId: "page:none", bounds: "wide" }],
]) {
  try { await paged.invoke(id, args); console.log("ran"); }
  catch (e) { console.log(e.code); }
}
try { await paged.get("plugin:media.nobody/thing/1", "name"); console.log("read"); }
catch (e) { console.log(e.code); }
"#,
    );
    assert_eq!(
        out,
        [
            "true",
            "0",
            "unknownCommand",
            "invalidValue",
            "invalidValue",
            "unknownAddress"
        ]
    );
}

#[test]
fn a_batch_of_commands_is_one_undo_step_and_none_of_it_when_one_fails() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const page = `page:${JSON.parse(paged.pages())[0].selfId}`;
const frames = () => JSON.parse(paged.query("textFrame")).length;
const done = await paged.batch([
  { op: "invoke", id: "core.insertTextFrame", args: { pageId: page, bounds: [36, 36, 136, 236] }, handle: "box" },
  { op: "set", address: "textFrame:$h:box", path: "frameFillColor", value: "Color/Black" },
]);
console.log(frames(), done);
const refused = JSON.parse(await paged.batch([
  { op: "invoke", id: "core.insertTextFrame", args: { pageId: page, bounds: [200, 36, 300, 236] } },
  { op: "set", address: "textFrame:none", path: "frameFillColor", value: "Color/Black" },
]));
console.log(refused.map((r) => r.code).join(" "));
console.log(frames());
paged.undo();
console.log(frames());
"#,
    );
    assert_eq!(out[0], r#"1 [{"ok":true},{"ok":true}]"#, "{out:?}");
    assert_eq!(out[1..], ["failed failed", "1", "0"], "{out:?}");
}

#[test]
fn a_module_writes_the_document_into_its_answer() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const run = async (id, args) => JSON.parse(await paged.invoke(id, args));
const idml = await run("media.paged.publish.exportIdml", {});
console.log(idml.fileName, idml.pageCount, idml.bytes.startsWith("UEs"));
const pdf = await run("media.paged.publish.exportPdf", { pages: "1" });
console.log(pdf.mimeType, pdf.pageCount, pdf.bytes.startsWith("JVBERi"));
const check = await run("media.paged.publish.preflight", {});
console.log(check.ok, check.errors);
for (const [id, args] of [
  ["exportPdf", { pages: "3-1" }],
  ["exportPdf", { effectDpi: 5 }],
  ["exportPdf", { standard: "pdfx4" }],
  ["exportPdf", { colour: "red" }],
  ["importIdml", { bytes: "AAAA" }],
]) {
  try { await run(`media.paged.publish.${id}`, args); console.log("ran"); }
  catch (e) { console.log(e.code); }
}
"#,
    );
    assert_eq!(out[0], "Untitled-1.idml 1 true", "{out:?}");
    assert_eq!(out[1], "application/pdf 1 true", "{out:?}");
    assert_eq!(out[2], "true 0", "{out:?}");
    let refused = ["invalidValue"; 4];
    assert_eq!(out[3..7], refused, "{out:?}");
    assert_eq!(out[7], "unmapped", "{out:?}");
}

/// Every command and kind a module declares is answered here or says why it
/// is not. `PAGED_UPDATE_GOLDEN=1` writes the list.
/// What the PDF command's schema says a setting is when nobody names it is
/// what the engine's own options say.
#[test]
fn the_pdf_command_s_defaults_are_the_engine_s() {
    let schema = include_str!(
        "../../../../../../modules/publish/packages/publish-bundle/schema/export-pdf.args.json"
    );
    let schema: serde_json::Value = serde_json::from_str(schema).unwrap();
    let fields = schema["fields"].as_object().unwrap().iter();
    let given = fields.filter_map(|(k, f)| Some((k.clone(), f.get("default")?.clone())));
    let given = serde_json::Value::Object(given.collect());
    let out = log(
        &mut app(),
        &format!(
            r#"
const page = JSON.parse(paged.pages())[0].selfId;
await paged.invoke("core.insertTextFrame", {{ pageId: `page:${{page}}`, bounds: [36, 36, 136, 236] }});
const pdf = async (args) => JSON.parse(await paged.invoke("media.paged.publish.exportPdf", args)).bytes;
const plain = await pdf({{}});
console.log(plain.length > 1000, JSON.stringify(plain) === JSON.stringify(await pdf({given})));
"#
        ),
    );
    assert_eq!(out, ["true true"]);
}

#[test]
fn the_register_of_module_commands_is_current() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/reference/module-commands.json"
    );
    let register = paged_host::modules::register();
    let text = serde_json::to_string_pretty(&register).unwrap() + "\n";
    if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
        std::fs::write(path, &text).unwrap();
    }
    let kept = std::fs::read_to_string(path).unwrap_or_default();
    assert_eq!(kept, text, "run this test with PAGED_UPDATE_GOLDEN=1");
}
