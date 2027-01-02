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

//! The sheet module without an editor (engine ADR 1540): a script writes the
//! document's workbook by name, the pages follow, and one undo takes back
//! both.

use paged_host::App;
use paged_host_api::DocHandle;
use paged_script::ScriptBudget;
use sheet_file::page::binding::Binding;

use super::workbooks::{app, bindings, notices, open, tables, workbook};

/// What a script on the document `doc` logs, a line each.
pub(super) fn log(app: &mut App, doc: DocHandle, source: &str) -> Vec<String> {
    app.activate(Some(doc));
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    const SHORT: &str = r#"
const S = "plugin:media.paged.sheet/";
const run = async (name, args = {}) => JSON.parse(await paged.invoke(`media.paged.sheet.command.${name}`, args));
const set = async (id, path, value) => paged.batch([{ op: "set", address: S + id, path, value }]);
const value = async (id, path) => JSON.parse(await paged.get(S + id, path));
const all = async (kind) => JSON.parse(await paged.query(S + kind));
"#;
    let r = app.run_script(&format!("{SHORT}{source}"), budget);
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

/// The text of the document's first table.
pub(super) fn shown(app: &mut App, doc: DocHandle) -> Vec<Vec<String>> {
    tables(app.session(doc).unwrap().model().unwrap()).remove(0)
}

pub(super) fn bound(app: &mut App, doc: DocHandle) -> Vec<Binding> {
    let items = bindings(app.session(doc).unwrap().model().unwrap());
    items.iter().filter_map(|v| Binding::parse(v)).collect()
}

#[test]
fn a_cell_is_written_and_the_page_follows_as_one_step() {
    let mut app = app();
    let doc = open(&mut app, &workbook("02-formulas.xlsx"));
    let was = shown(&mut app, doc);
    let out = log(
        &mut app,
        doc,
        r#"
const before = await value("cell/Sheet1!A1", "value");
console.log(await set("cell/Sheet1!A1", "value", "1000"));
console.log(before, await value("cell/Sheet1!A1", "value"));
console.log(await value("workbook/main", "version") !== null);
"#,
    );
    assert_eq!(out[0], r#"[{"ok":true}]"#, "{out:?}");
    let now = shown(&mut app, doc);
    assert_eq!(now[0][0], "1000", "{now:?}");
    assert_ne!(now, was);
    assert_eq!(bound(&mut app, doc).len(), 1, "it is the same frame");

    log(&mut app, doc, "paged.undo();");
    assert_eq!(shown(&mut app, doc), was);
    let out = log(
        &mut app,
        doc,
        r#"
console.log(await value("cell/Sheet1!A1", "value"), await value("workbook/main", "version"));
paged.redo();
console.log(await value("cell/Sheet1!A1", "value"));
"#,
    );
    assert_ne!(out[0], "1000 null", "the workbook went back too");
    assert!(out[0].ends_with(" null"), "{out:?}");
    assert_eq!(out[1], "1000");
    assert_eq!(shown(&mut app, doc), now);
}

/// How many page items the document has.
fn items(app: &mut App, doc: DocHandle) -> usize {
    let mut nodes = app.session(doc).unwrap().model().unwrap().scene_tree();
    let mut count = 0;
    while let Some(node) = nodes.pop() {
        count += 1;
        nodes.extend(node.children);
    }
    count
}

#[test]
fn a_saved_document_goes_on_where_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    // A bar in every cell of a column, an icon in every cell of the next.
    let doc = open(&mut app, &workbook("08-condfmt.xlsx"));
    let count = items(&mut app, doc);
    assert!(count > 10, "{count}");
    let write = |n: u32| format!(r#"console.log(await set("cell/Sheet1!D2", "value", "{n}"));"#);
    notices(&mut app, doc);
    assert_eq!(log(&mut app, doc, &write(5)), [r#"[{"ok":true}]"#]);
    assert_eq!(shown(&mut app, doc)[1][3], "5");
    assert_eq!(items(&mut app, doc), count, "nothing is drawn twice");
    let own = dir.path().join("cf.paged");
    app.save_file(doc, Some(&own), false).unwrap();

    let again = open(&mut app, &own);
    assert_eq!(log(&mut app, again, &write(60)), [r#"[{"ok":true}]"#]);
    assert_eq!(shown(&mut app, again)[1][3], "60");
    assert_eq!(items(&mut app, again), count, "nor after it was saved");
    assert_eq!(notices(&mut app, again), Vec::<String>::new());
    log(&mut app, again, "paged.undo();");
    assert_eq!(shown(&mut app, again)[1][3], "5");
}

/// The middle of its frame is off the page: the engine names no page for it.
#[test]
fn a_table_that_hangs_over_its_page_follows_too() {
    let mut app = app();
    let doc = open(&mut app, &workbook("20-condfmt-all.xlsx"));
    let count = items(&mut app, doc);
    notices(&mut app, doc);
    log(&mut app, doc, r#"await set("cell/cf!A2", "value", "77");"#);
    assert_eq!(shown(&mut app, doc)[1][0], "77");
    assert_eq!(items(&mut app, doc), count);
    assert_eq!(notices(&mut app, doc), Vec::<String>::new());
}

#[test]
fn a_write_that_changes_nothing_leaves_nothing() {
    let mut app = app();
    let doc = open(&mut app, &workbook("02-formulas.xlsx"));
    let out = log(
        &mut app,
        doc,
        r#"
const at = await value("cell/Sheet1!A1", "value");
await set("cell/Sheet1!A1", "value", at);
console.log(await value("workbook/main", "version"));
const r = JSON.parse(await paged.batch([
  { op: "set", address: S + "cell/Sheet1!A1", path: "value", value: "5" },
  { op: "set", address: S + "cell/Nowhere!A1", path: "value", value: "5" },
]));
console.log(r.map((x) => x.code).join(" "));
console.log(await value("cell/Sheet1!A1", "value") === at, await value("workbook/main", "version"));
"#,
    );
    assert_eq!(out[0], "null");
    assert_eq!(out[2], "true null", "{out:?}");
    assert!(!app.modified(doc).unwrap());
}

#[test]
fn a_chart_is_drawn_again_when_its_numbers_change_and_goes_with_its_copies() {
    let mut app = app();
    let doc = open(&mut app, &workbook("09-chart.xlsx"));
    let out = log(
        &mut app,
        doc,
        r#"
console.log((await all("chart")).length);
console.log(await run("lowerChartToFrame", { chart: 0 }));
"#,
    );
    assert_eq!(out, ["1", "true"]);
    let art = |app: &mut App| {
        let of = bound(app, doc);
        let chart = of.iter().find(|b| b.range == "chart:0")?;
        Some((chart.chart_box?, chart.content_version))
    };
    let (at, version) = art(&mut app).unwrap();
    let sheet = bound(&mut app, doc)[0].sheet.clone();
    log(
        &mut app,
        doc,
        &format!(r#"await set("cell/{sheet}!B2", "value", "9000");"#),
    );
    let (then, newer) = art(&mut app).unwrap();
    assert_eq!(then, at, "it stays where it is");
    assert!(newer > version, "{newer}");
    let out = log(
        &mut app,
        doc,
        r#"
console.log(await run("deleteChart", { chart: 0 }));
console.log((await all("chart")).length);
"#,
    );
    assert_eq!(out, ["1", "0"]);
    assert_eq!(art(&mut app), None);
    log(&mut app, doc, "paged.undo();");
    assert!(art(&mut app).is_some(), "one step took it away");
}

#[test]
fn a_sheet_keeps_its_table_under_another_name() {
    let mut app = app();
    let doc = open(&mut app, &workbook("06-multisheet-1904.xlsx"));
    let out = log(
        &mut app,
        doc,
        r#"
console.log(await run("addSheet", { name: "New one" }));
await set("sheet/Summary", "name", "Result");
await paged.batch([{ op: "delete", address: S + "sheet/Data" }]);
console.log((await all("sheet")).join(" "));
"#,
    );
    assert_eq!(out[0], "plugin:media.paged.sheet/sheet/New%20one");
    assert_eq!(
        out[1].replace("plugin:media.paged.sheet/sheet/", ""),
        "Result Notes New%20one"
    );
    assert_eq!(bound(&mut app, doc)[0].sheet, "Result");
}

#[test]
fn a_batch_deletes_the_sheets_it_names_or_nothing() {
    let mut app = app();
    let doc = open(&mut app, &workbook("06-multisheet-1904.xlsx"));
    let out = log(
        &mut app,
        doc,
        r#"
const names = async () => (await all("sheet")).join(" ").replaceAll(S + "sheet/", "");
const gone = (name) => ({ op: "delete", address: S + "sheet/" + name });
const write = (at) => ({ op: "set", address: S + "cell/" + at, path: "value", value: "new" });
await run("addSheet", { name: "Last" });
const r = JSON.parse(await paged.batch([write("Notes!A9"), gone("Data"), write("Data!A1")]));
console.log(JSON.stringify(r));
console.log(await names(), await value("cell/Notes!A9", "value") === "");
await paged.batch([gone("Summary"), gone("Data"), write("Notes!A9")]);
console.log(await names(), await value("cell/Notes!A9", "value"));
"#,
    );
    assert!(
        out[0].contains("is deleted earlier in the same write"),
        "{out:?}"
    );
    assert_eq!(out[1], "Summary Data Notes Last true");
    assert_eq!(out[2], "Notes Last new");
}

/// Sheet ADR 544.
#[test]
fn a_sheet_is_copied_and_moved_and_its_table_goes_with_it() {
    let mut app = app();
    let doc = open(&mut app, &workbook("06-multisheet-1904.xlsx"));
    let out = log(
        &mut app,
        doc,
        r#"
const names = async () => (await all("sheet")).join(" ").replaceAll(S + "sheet/", "");
console.log(await names());
console.log(await run("duplicateSheet", { sheet: "Summary" }));
await run("moveSheet", { sheet: "Summary", to: 3 });
console.log(await names());
await set("cell/Summary!A1", "value", "the one placed");
await set("cell/Summary%20(2)!A1", "value", "the copy");
try { await run("moveSheet", { sheet: "Summary", to: 4 }); } catch (e) { console.log(e.message); }
"#,
    );
    assert_eq!(out[0], "Summary Data Notes");
    assert_eq!(out[1], "plugin:media.paged.sheet/sheet/Summary%20(2)");
    assert_eq!(out[2], "Summary%20(2) Data Notes Summary");
    assert!(out[3].contains("the last of 4 sheets is 3"), "{out:?}");
    assert_eq!(bound(&mut app, doc)[0].sheet, "Summary");
    let model = app.session(doc).unwrap().model().unwrap();
    assert_eq!(tables(model)[0][0][0], "the one placed");
}

#[test]
fn a_print_area_is_set_placed_and_cleared() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let out = log(
        &mut app,
        doc,
        r#"
await run("importCsv", { text: "a,b,c\n1,2,3", name: "list.csv" });
const printed = { source: "printArea", ref: "list" };
await run("setPrintArea", { sheet: "list", ranges: ["A1:A2", "C1:C2"] });
console.log((await run("place", printed)).frames.length);
await run("clearPrintArea", { sheet: "list" });
try { await run("place", printed); } catch (e) { console.log(e.message); }
"#,
    );
    assert_eq!(out[0], "2");
    assert!(out[1].contains("has no print area"), "{out:?}");
}

/// Sheet ADR 548.
#[test]
fn a_page_setup_is_read_changed_and_divides_the_sheet() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let out = log(
        &mut app,
        doc,
        r#"
await run("importCsv", { text: "a,b\n" + "1,2\n".repeat(99), name: "list.csv" });
const sheet = "list";
const before = await run("pageSetup", { sheet });
console.log(before.orientation, before.paper.name, before.fit);
console.log((await run("printPages")).length);
await run("setPageSetup", { sheet, setup: { orientation: "landscape", fit: { wide: 1, tall: 1 } } });
console.log(JSON.stringify((await run("printPages")).map((p) => [p.sheet, p.number, p.rows])));
await run("setPageSetup", { sheet, setup: before });
console.log(JSON.stringify(await run("pageSetup", { sheet })) === JSON.stringify(before));
for (const setup of [{ scale: 5 }, { scael: 50 }, { orientation: "up" }])
  try { await run("setPageSetup", { sheet, setup }); } catch (e) { console.log(e.message); }
"#,
    );
    assert!(out[0].starts_with("portrait "), "{out:?}");
    assert!(out[0].ends_with(" null"), "{out:?}");
    assert!(out[1].parse::<u32>().unwrap() > 1, "{out:?}");
    assert_eq!(out[2], r#"[["list",1,[0,99]]]"#);
    assert_eq!(out[3], "true");
    assert!(out[4].contains("10"), "{out:?}");
    assert!(out[5].contains("unknown field `scael`"), "{out:?}");
    assert!(out[6].contains("one of portrait | landscape"), "{out:?}");
}

/// A red square, as a file.
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/// Sheet ADR 544: every change is one step, which one undo takes back.
#[test]
fn what_lies_on_a_sheet_is_put_moved_ordered_and_deleted_by_name() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let out = log(
        &mut app,
        doc,
        &r#"
await run("importCsv", { text: "city,sum\nGraz,3\nWien,5\n", name: "list.csv" });
const sheet = "list";
const on = async () => (await run("listObjects", { sheet })).map((o) => [o.id, o.kind, o.name, o.box, o.order]);
const step = async (name, args) => {
  const before = JSON.stringify(await on());
  let answer = await run(name, { sheet, ...args });
  const after = JSON.stringify(await on());
  paged.undo();
  const undone = JSON.stringify(await on()) === before;
  paged.redo();
  console.log(JSON.stringify(answer), undone, JSON.stringify(await on()) === after, after !== before);
  return answer;
};
const box = { x: 200, y: 20, width: 240, height: 160 };
const chart = await step("addChart", { values: "B2:B3", categories: "A2:A3", kind: "column", title: "Sums", box });
const dot = await step("addPicture", { bytes: "PNG", name: "Dot", cell: "B2", width: 12 });
await step("setObjectBox", { object: dot, x: 210, y: 30, width: 50, height: 40 });
const back = await step("orderObject", { object: dot, to: "back" });
console.log(JSON.stringify((await on()).map(([id, kind, , box]) => [id === back || id === chart, kind, Math.round(box.width)])));
await step("deleteObject", { object: back });
await step("deleteObject", { object: chart });
console.log((await on()).length);
for (const [name, args] of [
  ["addChart", { values: "B2:B3", kind: "cone" }],
  ["addPicture", { bytes: "AAAA", cell: "A1" }],
  ["orderObject", { object: "chart:0", to: "up" }],
  ["deleteObject", { object: "chart:0" }],
])
  try { await run(name, { sheet, ...args }); } catch (e) { console.log(e.message); }
"#
        .replace("PNG", PNG),
    );
    assert_eq!(out[0], r#""chart:0" true true true"#, "{out:?}");
    for line in [1, 2, 3, 5, 6] {
        assert!(out[line].ends_with(" true true true"), "{out:?}");
    }
    assert_eq!(out[4], r#"[[true,"picture",50],[true,"chart",240]]"#);
    // No page shows a copy of the chart.
    assert!(out[6].starts_with("0 "), "{out:?}");
    assert_eq!(out[7], "0");
    assert!(out[8].contains("one of"), "{out:?}");
    assert!(out[9].contains("picture"), "{out:?}");
    assert!(out[10].contains("front"), "{out:?}");
    assert!(out[11].contains("chart:0"), "{out:?}");
}

#[test]
fn a_chart_deleted_as_an_object_takes_its_placed_copies_along() {
    let mut app = app();
    let doc = open(&mut app, &workbook("09-chart.xlsx"));
    let charts = |app: &mut App| {
        let of = bound(app, doc);
        of.iter().filter(|b| b.range == "chart:0").count()
    };
    log(
        &mut app,
        doc,
        r#"await run("lowerChartToFrame", { chart: 0 });"#,
    );
    let placed = charts(&mut app);
    assert!(placed > 0);
    let out = log(
        &mut app,
        doc,
        r#"
for (const sheet of await all("sheet")) {
  const name = decodeURIComponent(sheet.replace(S + "sheet/", ""));
  const found = await run("listObjects", { sheet: name });
  if (found.some((o) => o.id === "chart:0"))
    console.log(await run("deleteObject", { sheet: name, object: "chart:0" }));
}
"#,
    );
    assert_eq!(out, [placed.to_string()]);
    assert_eq!(charts(&mut app), 0);
    log(&mut app, doc, "paged.undo();");
    assert_eq!(charts(&mut app), placed, "one step took them away");
}

/// Engine ADR 1586: the pages `printPages` lists, in the engine's own PDF.
#[test]
fn the_printed_pages_are_a_pdf_with_their_text() {
    use base64::Engine as _;
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let out = log(
        &mut app,
        doc,
        &r#"
await run("importCsv", { text: "city,sum\n" + "Graz,3\n".repeat(99), name: "Städte.csv" });
const sheet = "Städte";
const args = { sheet, bytes: "PNG", cell: "D2", width: 40, height: 40 };
await run("addPicture", args);
await run("setPageSetup", { sheet, setup: { footer: { center: "&F, &P of &N" } } });
const pages = (await run("printPages")).length;
const book = await run("exportPdf");
console.log(pages > 1 && book.pages === pages, book.fileName, JSON.stringify(book.missingFaces));
console.log(book.bytes);
const part = await run("exportPdf", { sheet, ranges: ["A1:B2"], title: "Two rows" });
console.log(part.pages);
console.log(part.bytes);
for (const args of [{ sheet: "nowhere" }, { ranges: ["A1:B2"] }])
  try { await run("exportPdf", args); } catch (e) { console.log(e.message); }
await run("newWorkbook");
try { await run("exportPdf"); } catch (e) { console.log(e.message); }
"#
        .replace("PNG", PNG),
    );
    assert!(out[0].starts_with("true Städte.pdf "), "{}", out[0]);
    let file = |line: &str| {
        let bytes = base64::engine::general_purpose::STANDARD.decode(line);
        lopdf::Document::load_mem(&bytes.unwrap()).expect("a PDF")
    };
    let text = |pdf: &lopdf::Document, page| {
        let text = pdf.extract_text(&[page]).expect("its text");
        text.split_whitespace().collect::<String>()
    };
    let book = file(&out[1]);
    let pages = book.get_pages().len();
    let first = text(&book, 1);
    assert!(first.contains("citysumGraz3"), "{first}");
    let foot = format!("Städte.csv,1of{pages}");
    assert!(first.contains(&foot), "{first}");
    let pictures = book.objects.values().filter_map(|o| o.as_stream().ok());
    let is = |s: &&lopdf::Stream| {
        let of = s.dict.get(b"Subtype").and_then(|t| t.as_name());
        matches!(of, Ok(b"Image"))
    };
    assert!(pictures.filter(is).count() > 0, "the picture is in it");
    assert_eq!(out[2], "1");
    let part = text(&file(&out[3]), 1);
    assert_eq!(part.matches("Graz").count(), 1, "{part}");
    assert!(out[4].contains("nowhere"), "{}", out[4]);
    assert!(out[5].contains("say which"), "{}", out[5]);
    assert!(out[6].contains("nothing to print"), "{}", out[6]);
}

#[test]
fn text_becomes_a_workbook_and_its_ranges_frames() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let out = log(
        &mut app,
        doc,
        r#"
try { await run("addSheet"); } catch (e) { console.log(e.code, e.message); }
console.log((await all("sheet")).length);
console.log(await run("importCsv", { text: "Name;Amount\nA;1,5\nB;2,5\nC;3\n", name: "list.csv" }));
const whole = await run("place", { ref: "list!A1:B4" });
console.log(whole.frames.length, whole.frame === whole.frames[0], whole.frame.startsWith("textFrame:"));
const fixed = await run("place", { ref: "list!A1:B4", sizing: "fixed", box: { width: 200, height: 30 }, view: { topLeft: "A2", lock: true } });
console.log(fixed.frames.length);
console.log((await run("lowerToFrame", { range: "A1:B2" })).frame.startsWith("textFrame:"));
console.log((await run("findInSheet", { needle: "B" })).join(" "));
console.log(await run("exportCsv", {}));
"#,
    );
    assert!(out[0].contains("no workbook is open"), "{out:?}");
    assert_eq!(
        out[1..6],
        [
            "0",
            "plugin:media.paged.sheet/workbook/main",
            "1 true true",
            "1",
            "true"
        ]
    );
    assert_eq!(out[6], "plugin:media.paged.sheet/cell/list!A3");
    assert!(out[7].starts_with("Name,Amount"), "{out:?}");
    let views: Vec<_> = bound(&mut app, doc)
        .into_iter()
        .map(|b| (b.view.top_left, b.view.lock))
        .collect();
    assert!(views.contains(&("A2".into(), true)), "{views:?}");
    assert_eq!(notices(&mut app, doc), Vec::<String>::new());
}

#[test]
fn a_range_runs_through_the_frames_of_a_chain() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let rows: String = (1..=40).map(|n| format!("{n},item {n}\\n")).collect();
    let source = r#"
const page = `page:${JSON.parse(paged.pages())[0].selfId}`;
const frame = async (bounds) => JSON.parse(await paged.invoke("core.insertTextFrame", { pageId: page, bounds })).created[0];
const one = await frame([36, 36, 236, 276]);
const two = await frame([36, 300, 336, 540]);
await paged.invoke("core.linkFrames", { from: one, to: two });
await run("importCsv", { text: "no,name\nROWS", name: "list.csv" });
const placed = await run("place", { ref: "A1:B41", chain: one, repeatHeaderRows: 1 });
console.log(placed.frame === one);
await set("cell/list!B2", "value", "changed");
"#
    .replace("ROWS", &rows);
    assert_eq!(log(&mut app, doc, &source), ["true"]);
    let model = app.session(doc).unwrap().model().unwrap();
    let parts = tables(model);
    assert!(parts.len() > 1, "a table a frame: {parts:?}");
    assert!(parts.iter().all(|t| t[0] == ["no", "name"]), "{parts:?}");
    assert_eq!(parts[0][1][1], "changed");
    let chain = bound(&mut app, doc).remove(0).chain.unwrap();
    assert_eq!(chain.tables.len(), parts.len());
    assert_eq!(chain.repeat_header_rows, 1);
}

/// Type `text` into the cell of a placed table that says `was`.
const TYPED: &str = r#"
const type = (was, text) => {
  const cells = JSON.parse(paged.query("cell"));
  const at = cells.find((c) => JSON.parse(paged.get(c, "cellText")).value === was);
  if (!at) throw new Error(`no cell says ${was}`);
  paged.set(at, "cellText", text);
};
"#;

/// Sheet ADR 542.
#[test]
fn a_text_typed_into_a_placed_table_stays_until_the_workbooks_value_changes() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let source = r#"
await run("importCsv", { text: "item,qty\npens,3\nink,4", name: "list.csv" });
await run("place", { ref: "A1:B3" });
type("pens", "Stifte, größer");
"#;
    log(&mut app, doc, &format!("{TYPED}{source}"));
    notices(&mut app, doc);
    // Another cell changes, and a row comes in above.
    let write = r#"
await set("cell/list!B2", "value", "30");
await run("insertRows", { sheet: "list", at: 1 });
"#;
    log(&mut app, doc, write);
    assert_eq!(shown(&mut app, doc)[2], ["Stifte, größer", "30"]);
    let said = notices(&mut app, doc).join("\n");
    assert!(said.contains("kept"), "{said}");
    assert!(said.contains("“Stifte, größer”"), "{said}");
    // Its own value changes.
    log(
        &mut app,
        doc,
        r#"await set("cell/list!A3", "value", "pencils");"#,
    );
    assert_eq!(shown(&mut app, doc)[2], ["pencils", "30"]);
    let said = notices(&mut app, doc).join("\n");
    assert!(said.contains("replaced by the workbook"), "{said}");
    // One undo brings the typed text back.
    log(&mut app, doc, "paged.undo();");
    assert_eq!(shown(&mut app, doc)[2], ["Stifte, größer", "30"]);
}

/// What a refresh reads of a table nobody touched is what was written:
/// every workbook of the test set, its first cell changed.
#[test]
fn a_table_nobody_typed_into_is_not_said_to_be_changed() {
    let folder = workbook("");
    let files = std::fs::read_dir(folder).unwrap().map(|f| f.unwrap());
    let mut files: Vec<_> = files.map(|f| f.path()).collect();
    files.retain(|f| f.extension().is_some_and(|e| e == "xlsx"));
    files.sort();
    assert!(files.len() > 10);
    let mut seen = 0;
    for file in files {
        let mut app = app();
        let doc = open(&mut app, &file);
        let before = bound(&mut app, doc);
        let Some(first) = before.first().filter(|b| b.table.is_some()) else {
            continue;
        };
        let cell = first.range.split(':').next().unwrap();
        notices(&mut app, doc);
        let source = format!(
            "await set({}, \"value\", \"changed\");",
            serde_json::json!(format!("cell/{}!{cell}", first.sheet))
        );
        log(&mut app, doc, &source);
        let said = notices(&mut app, doc);
        let wrong: Vec<_> = said
            .iter()
            .filter(|n| n.contains("on the page") || n.contains("other rows"))
            .collect();
        assert!(wrong.is_empty(), "{}: {wrong:?}", file.display());
        seen += 1;
    }
    assert!(seen > 10, "{seen}");
}
