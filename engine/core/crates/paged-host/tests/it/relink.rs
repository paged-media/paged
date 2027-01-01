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

//! Sheet ADR 543 — what the pages show belongs to the workbook it was placed
//! from: another one in its place does not take it over until it is relinked.

use std::num::NonZeroU32;

use paged_host::{App, PlaceOptions};
use paged_host_api::DocHandle;
use serde_json::{json, Value};

use super::sheet::{bound, log, shown};
use super::workbooks::{add_frame, app, notices, workbook};

/// The document's workbook is a table of `rows` on the sheet `name`.
fn import(app: &mut App, doc: DocHandle, name: &str, rows: &str) {
    let args = json!({ "text": rows, "name": format!("{name}.csv") });
    log(
        app,
        doc,
        &format!("await run('importCsv', {args}); console.log('');"),
    );
}

fn run(app: &mut App, doc: DocHandle, name: &str, args: &Value) -> Value {
    let source = format!("console.log(JSON.stringify(await run('{name}', {args})));");
    let out = log(app, doc, &source);
    serde_json::from_str(&out[0]).unwrap()
}

fn write(app: &mut App, doc: DocHandle, cell: &str, value: &str) {
    let source = format!("console.log(await set('cell/{cell}', 'value', '{value}'));");
    assert_eq!(log(app, doc, &source), [r#"[{"ok":true}]"#]);
}

/// The numbers of the workbooks the pages show.
fn workbooks(app: &mut App, doc: DocHandle) -> Vec<Option<u32>> {
    bound(app, doc).iter().map(|b| b.workbook).collect()
}

/// A document whose page shows `q!A1:B2` of a workbook that another has
/// replaced, and the frame's address.
fn replaced(app: &mut App) -> (DocHandle, String) {
    let doc = app.create_document(&Default::default()).unwrap();
    import(app, doc, "q", "a,1\nb,2");
    let placed = run(app, doc, "place", &json!({ "ref": "q!A1:B2" }));
    notices(app, doc);
    import(app, doc, "q", "a,10\nb,20");
    (doc, placed["frame"].as_str().unwrap().to_string())
}

#[test]
fn a_table_stays_with_its_workbook_until_it_is_relinked() {
    let mut app = app();
    let (doc, frame) = replaced(&mut app);
    let said = notices(&mut app, doc);
    assert!(said.iter().any(|n| n.contains("until they are relinked")));

    write(&mut app, doc, "q!B1", "99");
    assert_eq!(shown(&mut app, doc), [["a", "1"], ["b", "2"]]);
    assert_eq!(workbooks(&mut app, doc), [None]);

    let done = run(&mut app, doc, "relink", &json!({}));
    assert_eq!(done, json!({ "relinked": [frame], "left": [] }));
    assert_eq!(shown(&mut app, doc), [["a", "99"], ["b", "20"]]);
    assert_eq!(workbooks(&mut app, doc), [Some(2)]);
    write(&mut app, doc, "q!B2", "98");
    assert_eq!(shown(&mut app, doc), [["a", "99"], ["b", "98"]]);

    // The write is one step and the relink another.
    log(&mut app, doc, "paged.undo();");
    assert_eq!(shown(&mut app, doc), [["a", "99"], ["b", "20"]]);
    log(&mut app, doc, "paged.undo();");
    assert_eq!(shown(&mut app, doc), [["a", "1"], ["b", "2"]]);
    assert_eq!(workbooks(&mut app, doc), [None]);
    log(&mut app, doc, "paged.redo();");
    assert_eq!(shown(&mut app, doc), [["a", "99"], ["b", "20"]]);

    let done = run(&mut app, doc, "relink", &json!({}));
    assert_eq!(done, json!({ "relinked": [], "left": [] }));
}

#[test]
fn a_saved_document_knows_which_workbook_a_table_is_of() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let (doc, frame) = replaced(&mut app);
    let file = dir.path().join("two.paged");
    app.save_file(doc, Some(&file), false).unwrap();
    let doc = super::workbooks::open(&mut app, &file);
    write(&mut app, doc, "q!B1", "99");
    assert_eq!(shown(&mut app, doc)[0], ["a", "1"]);
    let second = run(&mut app, doc, "place", &json!({ "ref": "q!A1:B2" }));
    let mut numbers = workbooks(&mut app, doc);
    numbers.sort_unstable();
    assert_eq!(numbers, [None, Some(2)]);

    // A third is neither of the two.
    import(&mut app, doc, "q", "c,3");
    write(&mut app, doc, "q!A1", "d");
    assert_eq!(shown(&mut app, doc)[0], ["a", "1"]);
    let done = run(&mut app, doc, "relink", &json!({ "items": [frame] }));
    assert_eq!(done["relinked"], json!([frame]));
    let mut numbers = workbooks(&mut app, doc);
    numbers.sort_unstable();
    assert_eq!(numbers, [Some(2), Some(3)], "{second} was not asked for");
}

#[test]
fn what_the_workbook_does_not_have_is_left() {
    let mut app = app();
    let (doc, frame) = replaced(&mut app);
    import(&mut app, doc, "other", "x,y");
    assert_eq!(notices(&mut app, doc).len(), 1, "the import before");
    let done = run(&mut app, doc, "relink", &json!({}));
    let left = json!([{ "item": frame, "sheet": "q" }]);
    assert_eq!(done, json!({ "relinked": [], "left": left }));
    assert_eq!(shown(&mut app, doc), [["a", "1"], ["b", "2"]]);

    let source = "try { await run('relink', { items: ['textFrame:none'] }) } \
                  catch (e) { console.log(String(e)); }";
    let out = log(&mut app, doc, source);
    assert!(out[0].contains("shows nothing of a workbook"), "{out:?}");
}

#[test]
fn a_range_over_linked_frames_is_relinked() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    import(&mut app, doc, "q", "a,1\nb,2\nc,3\nd,4");
    let model = app.session(doc).unwrap().model_mut().unwrap();
    let page = model.pages()[0].self_id.clone();
    let mut apply = |op: Value| {
        let made = model.apply_mutation(&serde_json::from_value(op).unwrap());
        made.unwrap().created_id.map(|id| id.raw_id().to_string())
    };
    let [from, to] = [[36, 36, 80, 296], [36, 316, 200, 576]].map(|bounds| {
        let args = json!({ "pageId": page, "bounds": bounds });
        apply(json!({ "op": "insertTextFrame", "args": args })).unwrap()
    });
    apply(json!({ "op": "linkFrames", "args": { "from": from, "to": to } }));
    let head = format!("textFrame:{from}");
    let args = json!({ "ref": "q!A1:B4", "chain": head });
    run(&mut app, doc, "place", &args);
    let text = |app: &mut App| {
        let model = app.session(doc).unwrap().model().unwrap();
        super::workbooks::tables(model).concat().concat().join(" ")
    };
    assert_eq!(text(&mut app), "a 1 b 2 c 3 d 4");
    import(&mut app, doc, "q", "e,5\nf,6\ng,7\nh,8");
    write(&mut app, doc, "q!B1", "55");
    assert_eq!(text(&mut app), "a 1 b 2 c 3 d 4");
    let done = run(&mut app, doc, "relink", &json!({}));
    assert_eq!(done["relinked"], json!([head]));
    assert_eq!(text(&mut app), "e 55 f 6 g 7 h 8");
    write(&mut app, doc, "q!B4", "88");
    assert_eq!(text(&mut app), "e 55 f 6 g 7 h 88");
}

#[test]
fn a_chart_stays_with_its_workbook_until_it_is_relinked() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let frame = add_frame(&mut app, doc, [100.0, 50.0, 300.0, 450.0]);
    let chart = PlaceOptions {
        sheet: Some("Charts".into()),
        chart: NonZeroU32::new(2),
        ..PlaceOptions::default()
    };
    let charts = workbook("annual-charts.xlsx");
    app.place_file(doc, &frame, &charts, &chart).unwrap();
    // The same file is the same workbook; another one is not.
    let place = |app: &mut App, file: &str, sheet: &str| {
        let frame = add_frame(app, doc, [400.0, 50.0, 500.0, 450.0]);
        let cells = PlaceOptions {
            sheet: Some(sheet.into()),
            ..PlaceOptions::default()
        };
        let placed = app.place_file(doc, &frame, &workbook(file), &cells);
        placed.unwrap().report()["notes"].to_string()
    };
    assert!(!place(&mut app, "annual-charts.xlsx", "Data").contains("relinked"));
    assert_eq!(workbooks(&mut app, doc), [None, None]);
    let notes = place(&mut app, "16-structure.xlsx", "Report");
    assert!(
        notes.contains("stays as it is until it is relinked"),
        "{notes}"
    );
    place(&mut app, "annual-charts.xlsx", "Data");
    let mut numbers = workbooks(&mut app, doc);
    numbers.sort_unstable();
    assert_eq!(numbers, [None, None, Some(2), Some(3)]);

    // A chart is found by its number: only its own workbook may delete it.
    assert_eq!(run(&mut app, doc, "deleteChart", &json!({ "chart": 1 })), 0);
    log(&mut app, doc, "paged.undo(); console.log('');");
    let done = run(&mut app, doc, "relink", &json!({}));
    let items: Vec<&str> = done["relinked"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert_eq!(
        items.len(),
        2,
        "the chart and the table of the same file: {done}"
    );
    assert!(items[0].starts_with("group:"), "{done}");
    assert_eq!(done["left"][0]["sheet"], "Report", "{done}");
    assert_eq!(run(&mut app, doc, "deleteChart", &json!({ "chart": 1 })), 1);
}
