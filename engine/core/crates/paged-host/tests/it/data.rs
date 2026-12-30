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

//! The data module without an editor (engine ADR 1541): a script imports a
//! source, binds the page to it and runs the module's commands; what it did
//! is in the document, one undo step a call.

use base64::Engine as _;
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::{DocHandle, OpenOptions};
use paged_script::ScriptBudget;

const PARTS: &str = "sku,name,price,shown\nA1,Alpha,2,true\nB2,Beta,4,false\nC3,Gamma,6,true\n";

fn app() -> App {
    App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

fn budget() -> ScriptBudget {
    ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    }
}

/// What a script on the document `doc` logs, a line each.
fn log(app: &mut App, doc: DocHandle, source: &str) -> Vec<String> {
    app.activate(Some(doc));
    const SHORT: &str = r#"
const D = "plugin:media.paged.data/";
const run = async (name, args = {}) => JSON.parse(await paged.invoke(`media.paged.data.${name}`, args));
const no = async (what) => { try { await what; return "ran"; } catch (e) { return `${e.code}: ${e.message}`; } };
const all = async (kind) => JSON.parse(await paged.query(D + kind));
const value = async (id, path) => JSON.parse(await paged.get(D + id, path));
const page = `page:${JSON.parse(paged.pages())[0].selfId}`;
const frame = async (bounds) => JSON.parse(await paged.invoke("core.insertTextFrame", { pageId: page, bounds })).created[0];
const own = (at, path) => JSON.parse(paged.get(at, path)).value;
const weight = (at) => own(at, "frameStrokeWeight");
const say = (...x) => console.log(x.map((v) => typeof v === "string" ? v : JSON.stringify(v)).join(" "));
"#;
    let r = app.run_script(&format!("{SHORT}{source}"), budget());
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

/// A document with the parts list imported, and what importing it said.
fn with_parts(app: &mut App) -> (DocHandle, Vec<String>) {
    let r = app.run_script("paged.create();", budget());
    assert_eq!(r.error, None);
    let doc = app.active().expect("the new document");
    let bytes = base64::engine::general_purpose::STANDARD.encode(PARTS);
    let import = format!(
        r#"
say(await run("importSource", {{ bytes: "{bytes}", fileName: "parts.csv" }}));
say(await paged.batch([{{ op: "create", kind: D + "query", handle: "q", props: {{ sql: "SELECT * FROM parts ORDER BY sku" }} }}]));
"#
    );
    let out = log(app, doc, &import);
    (doc, out)
}

#[test]
fn a_file_is_imported_and_its_query_read() {
    let mut app = app();
    let (doc, out) = with_parts(&mut app);
    assert_eq!(
        out,
        [r#"{"format":"csv","source":"parts"}"#, r#"[{"ok":true}]"#]
    );
    let out = log(
        &mut app,
        doc,
        r#"
say(await all("source"), await all("query"));
say(await value("source/parts", "type"), await value("source/parts", "fileName"));
say(await value("query/q", "sql"), await value("query/q", "recordCount"));
say(await run("refresh"));
say(await run("previewQuery", { sql: "SELECT name FROM parts", limit: 1 }));
say(await run("checkExpression", { query: "q", expr: "colour" }));
"#,
    );
    assert_eq!(
        out,
        [
            r#"["plugin:media.paged.data/source/parts"] ["plugin:media.paged.data/query/q"]"#,
            "csv parts.csv",
            "SELECT * FROM parts ORDER BY sku 3",
            r#"{"failed":[],"missingSources":[],"recordCounts":{"q":3}}"#,
            r#"{"columns":["name"],"rows":[["Alpha"]],"total":3}"#,
            r#"{"error":"no such field: colour","fields":["colour"],"ok":false,"unknownFields":["colour"]}"#,
        ]
    );
}

#[test]
fn a_property_is_bound_applied_and_taken_back() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
const bind = (selector, path) => run("defineProperty", { id: "weight", selector, path, query: "q", expr: "MM(price)" });
say(await bind(box, "noSuch"));
say(await bind("textFrame:none", "frameStrokeWeight"));
say(await all("binding"));
const bound = await bind(box, "frameStrokeWeight");
say(bound.ok, JSON.parse(paged.query(bound.selector)));
const [row] = await run("propertyBindings", { address: box });
say(row.binding, row.path, row.selector === bound.selector, row.addresses, row.status);
say(await run("propertyBindings", { path: "frameFillColor" }));
"#,
    );
    assert_eq!(
        out,
        [
            r#"{"ok":false,"reason":"textFrame:u1 has no property \"noSuch\""}"#,
            r#"{"ok":false,"reason":"the target textFrame:none names nothing in this document"}"#,
            "[]",
            r#"true ["textFrame:u1"]"#,
            r#"weight frameStrokeWeight true ["textFrame:u1"] linked"#,
            "[]",
        ]
    );
    // Applied, looked at with another record, and applied again; one step
    // each.
    let out = log(
        &mut app,
        doc,
        r#"
const box = "textFrame:u1";
const was = weight(box);
const r = await run("apply", { record: 0 });
say(r.recordCounts, r.failed, r.missingSources, r.applied.length, weight(box).toFixed(3));
await run("apply", { record: 1 });
say(weight(box).toFixed(3));
await run("apply", { record: 0 });
say(weight(box).toFixed(3));
paged.undo();
say(weight(box).toFixed(3));
paged.undo();
paged.undo();
say(weight(box) === was);
"#,
    );
    assert_eq!(
        out,
        [
            r#"{"q":3} [] [] 1 5.669"#,
            "11.339",
            "5.669",
            "11.339",
            "true"
        ]
    );
}

#[test]
fn a_set_is_captured_and_applied() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
await run("defineProperty", { id: "weight", selector: box, path: "frameStrokeWeight", query: "q", expr: "MM(price)" });
await run("defineBinding", { id: "badge", kind: "visibility", query: "q", target: box, expr: "shown" });
await run("apply", { record: 0 });
say(own(box, "elementVisible"));
say(await run("captureDataSet", { name: "Beta", record: 1 }));
say(await all("dataSet"), await value("dataSet/Beta", "values"));
say(await run("applyDataSet", { name: "Beta" }), weight(box).toFixed(3), own(box, "elementVisible"));
say(await no(run("applyDataSet", { name: "none" })));
const third = async () => (await run("apply", { record: 2 })).applied.map((a) => a.outcome);
say(await third(), weight(box).toFixed(3));
for (const id of ["weight", "badge"]) await paged.set(`${D}binding/${id}`, "status", "linked");
say(await third(), weight(box).toFixed(3));
"#,
    );
    assert_eq!(
        out,
        [
            "true",
            r#"["Beta"]"#,
            r#"["plugin:media.paged.data/dataSet/Beta"] {"badge":"false","weight":"11.338582677165356"}"#,
            r#"{"applied":2,"skipped":{}} 11.339 false"#,
            r#"invalidValue: invalidValue: no data set "none""#,
            r#"["kept","kept"] 11.339"#,
            r#"["written","written"] 17.008"#,
        ]
    );
}

#[test]
fn records_are_merged_and_merged_again() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
const story = JSON.parse(paged.query("story"))[0];
await paged.invoke("core.insertText", { storyId: story, offset: 0, text: "<<name>> costs <<price>>" });
const pages = () => JSON.parse(paged.pages()).length;
const { diagnostics, keys, ...first } = await run("merge", {});
say(first, diagnostics, keys, pages());
const again = await run("merge", {});
say(again.ok, again.message, pages());
paged.undo();
paged.undo();
say(pages());
say((await no(run("merge", { destination: "newDocument" }))).split(":")[0]);
say((await run("merge", { query: "none" })).message);
"#,
    );
    assert_eq!(
        out,
        [
            r##"{"message":"Merged 3 records onto 3 pages.","ok":true,"overset":0,"oversetRecords":[],"pages":3,"records":3,"revision":1,"undoSteps":1} [] ["#1","#2","#3"] 4"##,
            "true Merged 3 records onto 3 pages. 4",
            "1",
            "unmapped",
            r#"Merge failed: no query "none""#,
        ]
    );
}

#[test]
fn a_group_is_repeated_and_the_kept_repeat_made_again() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 66, 136]);
const label = await frame([70, 36, 100, 136]);
const [, story] = JSON.parse(paged.query("story"));
await run("defineBinding", { id: "name", kind: "variable", query: "q", target: "name", expr: "name" });
paged.createGroup([box, label]);
const [group] = JSON.parse(paged.query("group"));
const frames = () => JSON.parse(paged.query("textFrame")).length;
say(await no(run("repeat", { group: "" })));
say(await no(run("repeat", { group, query: "none" })));
const seen = await run("repeat", { group, preview: true });
say(seen.ok, seen.copies, frames());
const r = await run("repeat", { group, columns: 2, columnGapPt: 12 });
say(r.ok, r.copies, frames());
await run("apply", { record: 0 });
say(frames());
paged.undo();
paged.undo();
say(frames());
"#,
    );
    assert_eq!(
        out,
        [
            "invalidValue: invalidValue: select a group to repeat",
            r#"invalidValue: invalidValue: no query "none""#,
            "true 3 2",
            "true 3 8",
            // The apply puts the variable no frame shows on the first page.
            "9",
            "2",
        ]
    );
}

#[test]
fn a_template_page_is_filled_once_per_record() {
    let mut app = app();
    app.set_role(paged_template::Role::Author);
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 66, 236]);
const story = JSON.parse(paged.query("story"))[0];
await paged.invoke("core.insertText", { storyId: story, offset: 0, text: "Product" });
const policy = (constraints) => paged.setPluginMetadata(box, "x-paged:template",
  JSON.stringify({ v: 1, data: { field: { name: "title", kind: "text", constraints } } }));
say(policy({ maxLength: 20 }));
const pages = () => JSON.parse(paged.pages()).length;
say(await run("templateFieldTargets"));
say((await run("runCatalogue", {})).message);
say(await run("bindTemplateField", { field: "nope", query: "q", expr: "name" }));
say(await run("bindTemplateField", { field: "title", query: "q", expr: "colour" }));
say(await run("bindTemplateField", { field: "title", query: "q", expr: "name" }));
const { pages: at, ...made } = await run("runCatalogue", {});
say(made, at.length, pages());
const grouped = await run("runCatalogue", { mode: "perGroup", by: ["shown"] });
say(grouped.message, pages());
paged.undo();
say(pages());
policy({ maxLength: 4 });
const refused = await run("runCatalogue", { mode: "perRecord" });
say(refused.ok, refused.message, refused.problems, pages());
"#,
    );
    assert_eq!(
        out,
        [
            "true",
            r#"[{"binding":null,"kind":"text","maxLength":20,"name":"title","page":"usp","required":false}]"#,
            "No template field is bound to the data yet.",
            r#"{"ok":false,"reason":"The template has no field \"nope\"."}"#,
            r#"{"ok":false,"reason":"The query has no column colour."}"#,
            r#"{"ok":true}"#,
            r#"{"instances":3,"message":"Catalog: 3 page(s) from 3 record(s).","ok":true,"problems":[],"records":3,"undoSteps":1} 3 3"#,
            "Catalog: 2 page(s) from 3 record(s). 2",
            "3",
            r#"false The catalog was not made: 1, field "title": longer than 4 characters. [{"field":"title","instance":"1","problem":"longer than 4 characters"},{"field":"title","instance":"3","problem":"longer than 4 characters"}] 3"#,
        ]
    );
}

#[test]
fn what_was_done_is_in_the_saved_document() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
await run("defineProperty", { id: "weight", selector: box, path: "frameStrokeWeight", query: "q", expr: "MM(price)" });
await run("captureDataSet", { name: "Beta", record: 1 });
"#,
    );
    let file = dir.path().join("parts.paged");
    app.save_file(doc, Some(&file), false).unwrap();
    let again = app.open_file(&file, &OpenOptions::default()).unwrap();
    let out = log(
        &mut app,
        again,
        r#"
const [box] = JSON.parse(paged.query("textFrame"));
say(await all("source"), await all("query"), await all("binding"), await all("dataSet"));
const r = await run("apply", { record: 0 });
say(r.recordCounts, r.missingSources, weight(box).toFixed(3));
say(await paged.batch([
  { op: "set", address: D + "query/q", path: "sql", value: "SELECT * FROM parts ORDER BY sku DESC" },
  { op: "delete", address: D + "dataSet/Beta" },
]));
await run("apply", { record: 0 });
say(await all("dataSet"), weight(box).toFixed(3));
"#,
    );
    assert_eq!(
        out,
        [
            r#"["plugin:media.paged.data/source/parts"] ["plugin:media.paged.data/query/q"] ["plugin:media.paged.data/binding/weight"] ["plugin:media.paged.data/dataSet/Beta"]"#,
            r#"{"q":3} [] 5.669"#,
            r#"[{"ok":true},{"ok":true}]"#,
            "[] 17.008",
        ]
    );
}

/// The data bundle's test opens this document in the editor
/// (`test/headless/native-document.headless.test.ts`): it is what this host
/// makes. `PAGED_UPDATE_GOLDEN=1` writes it.
#[test]
fn the_document_the_editor_s_test_opens_is_current() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
await run("defineProperty", { id: "weight", selector: box, path: "frameStrokeWeight", query: "q", expr: "MM(price)" });
await run("captureDataSet", { name: "Beta", record: 1 });
await run("apply", { record: 0 });
await frame([236, 36, 336, 236]);
const story = JSON.parse(paged.query("story")).at(-1);
await paged.invoke("core.insertText", { storyId: story, offset: 0, text: "<<name>> costs <<price>>" });
await run("merge", {});
"#,
    );
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/packages/data-bundle/test/fixtures/native-data.paged");
    if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
        app.save_file(doc, Some(&file), false).unwrap();
    }
    let kept = app.open_file(&file, &OpenOptions::default()).unwrap();
    let [now, then] = [doc, kept].map(|doc| {
        log(
            &mut app,
            doc,
            r#"
say(await all("source"), await all("query"), await all("binding"), await all("dataSet"));
say(await value("query/q", "sql"), await value("binding/weight", "expr"));
say(JSON.parse(paged.pages()).length, JSON.parse(paged.query("textFrame")).map((f) => own(f, "frameStrokeWeight")));
"#,
        )
    });
    assert_eq!(
        now, then,
        "the kept document is not what the host makes now"
    );
}

#[test]
fn a_document_is_written_as_a_data_merge_template() {
    let mut app = app();
    let (doc, _) = with_parts(&mut app);
    let out = log(
        &mut app,
        doc,
        r#"
const box = await frame([36, 36, 136, 236]);
const story = JSON.parse(paged.query("story"))[0];
const ask = () => run("exportDataMergeTemplate", { save: false });
say(await ask());
await paged.invoke("core.insertText", { storyId: story, offset: 0, text: "SKU: <<sku>>" });
const { idml, csv, ...made } = await ask();
say(made);
console.log(idml);
console.log(csv);
say((await no(run("exportDataMergeTemplate", { save: true }))).split(":")[0]);
"#,
    );
    assert_eq!(
        out[0],
        r#"{"fields":[],"ok":false,"reason":"no merge field: place a variable or image binding over a column, or type <<field>> into a frame","skipped":[]}"#
    );
    assert_eq!(
        out[1],
        r#"{"csvName":"q.csv","fields":["sku"],"fileName":"Untitled-1 (Data Merge).idml","ok":true,"skipped":[]}"#
    );
    let bytes = |text: &str| {
        let engine = base64::engine::general_purpose::STANDARD;
        engine.decode(text).unwrap()
    };
    let csv = bytes(&out[3]);
    let units: Vec<u16> = csv
        .chunks(2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .collect();
    let text = String::from_utf16(&units).unwrap();
    assert_eq!(text, "\u{feff}sku\r\nA1\r\nB2\r\nC3\r\n");
    assert_eq!(out[4], "unmapped");
    // It is IDML with nothing of paged's own parts, and opens as such.
    let idml = bytes(&out[2]);
    assert_eq!(&idml[30..38], b"mimetype");
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("template.idml");
    std::fs::write(&file, &idml).unwrap();
    let again = app.open_file(&file, &OpenOptions::default()).unwrap();
    let model = app.session(again).unwrap().model().unwrap();
    assert_eq!(model.page_count(), 1);
}
