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

//! A workbook's threaded comments without an editor (sheet ADR 528): the
//! document has them as its own, and what is said there reaches the workbook.

use paged_canvas::channel::{CommentSummary, Mutation};
use paged_canvas::CanvasModel;
use paged_host::export::{export, ExportFormat};
use paged_host::{App, PdfExportOptions, PlaceOptions};
use paged_host_api::DocHandle;
use serde_json::{json, Value};
use sheet_file::session::annotations::ThreadInfo;
use sheet_file::session::SheetSession;

use super::workbooks::{app, open, workbook};

fn model(app: &mut App, doc: DocHandle) -> &mut CanvasModel {
    app.session(doc).unwrap().model_mut().unwrap()
}

fn comments(app: &mut App, doc: DocHandle) -> Vec<CommentSummary> {
    model(app, doc).comments()
}

fn apply(app: &mut App, doc: DocHandle, op: &str, args: Value) {
    let op: Mutation = serde_json::from_value(json!({ "op": op, "args": args })).unwrap();
    model(app, doc).apply_mutation(&op).unwrap();
}

fn write(app: &mut App, doc: DocHandle, format: ExportFormat) -> Vec<u8> {
    let session = app.session(doc).unwrap();
    export(session, format, &PdfExportOptions::default()).unwrap()
}

/// The threads of the workbook the document writes.
fn threads(app: &mut App, doc: DocHandle) -> Vec<ThreadInfo> {
    let bytes = write(app, doc, ExportFormat::Xlsx);
    let book = SheetSession::load_xlsx(&bytes).unwrap();
    let sheets = book.list_sheets().into_iter();
    sheets
        .flat_map(|s| book.list_threads(s.id).unwrap())
        .collect()
}

fn texts(thread: &ThreadInfo) -> Vec<&str> {
    thread.comments.iter().map(|c| &*c.text).collect()
}

fn anchor(c: &CommentSummary) -> Value {
    serde_json::to_value(&c.anchor).unwrap()
}

const COMMENTED: &str = "16-structure.xlsx";

#[test]
fn a_document_has_the_threads_of_its_workbook() {
    let mut app = app();
    let doc = open(&mut app, &workbook(COMMENTED));
    let in_book = threads(&mut app, doc);
    let rows = comments(&mut app, doc);
    let ids: Vec<_> = in_book.iter().flat_map(|t| &t.comments).collect();
    assert!(!ids.is_empty());
    assert_eq!(
        rows.iter().map(|r| &r.id).collect::<Vec<_>>(),
        ids.iter().map(|c| &c.id).collect::<Vec<_>>()
    );
    let first = anchor(&rows[0]);
    assert_eq!(
        (&first["kind"], &first["address"]),
        (&json!("cell"), &json!("Data!D3"))
    );
    assert!(!rows[0].orphaned, "it is on the frame that shows the cell");
    // Nothing was said since: the workbook is written as it came.
    let own = std::fs::read(workbook(COMMENTED)).unwrap();
    assert!(write(&mut app, doc, ExportFormat::Xlsx) == own);
}

#[test]
fn what_is_said_in_the_document_reaches_the_workbook() {
    let mut app = app();
    let doc = open(&mut app, &workbook(COMMENTED));
    let root = comments(&mut app, doc)[0].id.clone();
    let before = threads(&mut app, doc)[0].comments.len();
    let reply = json!({ "parentId": root, "comment": { "author": "Bob", "text": "looks fine" } });
    apply(&mut app, doc, "replyComment", reply);
    let edit = json!({ "commentId": root, "text": "read again" });
    apply(&mut app, doc, "editComment", edit);

    let paged = write(&mut app, doc, ExportFormat::Paged);
    let saved = threads(&mut app, doc);
    assert_eq!(saved[0].comments.len(), before + 1);
    assert_eq!(saved[0].comments[0].text, "read again");
    let bob = saved[0].comments.last().unwrap();
    assert_eq!(
        (&*bob.text, bob.display_name.as_deref()),
        ("looks fine", Some("Bob"))
    );
    // Both call the reply what the workbook does.
    let rows = comments(&mut app, doc);
    assert!(rows.iter().any(|r| r.id == bob.id));
    assert_eq!(
        rows.len(),
        saved.iter().map(|t| t.comments.len()).sum::<usize>()
    );

    // The file holds it, and a deletion made after opening it.
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("again.paged");
    std::fs::write(&file, paged).unwrap();
    let again = open(&mut app, &file);
    assert_eq!(threads(&mut app, again), saved);
    apply(
        &mut app,
        again,
        "deleteComment",
        json!({ "commentId": bob.id }),
    );
    apply(
        &mut app,
        again,
        "resolveComment",
        json!({ "commentId": root, "resolved": true }),
    );
    let left = threads(&mut app, again);
    assert_eq!(left[0].comments.len(), before);
    assert!(left[0].resolved);
}

#[test]
fn a_thread_started_on_a_cell_becomes_the_workbooks() {
    let mut app = app();
    let doc = open(&mut app, &workbook("01-minimal.xlsx"));
    assert_eq!(comments(&mut app, doc).len(), 0);
    let model = model(&mut app, doc);
    let frame = model.scene().stories.iter().find_map(|s| {
        let chain = model.frame_chain(&s.self_id).into_iter().next();
        chain.map(|f| f.frame_id)
    });
    let sheet = SheetSession::load_xlsx(&std::fs::read(workbook("01-minimal.xlsx")).unwrap());
    let sheet = sheet.unwrap().list_sheets()[0].name.clone();
    let start = json!({
        "anchor": { "kind": "cell", "item": frame.unwrap(), "address": format!("{sheet}!B2") },
        "comment": { "author": "Ann", "text": "look at this", "date": "2026-11-01T10:00:00Z" },
    });
    apply(&mut app, doc, "insertCommentThread", start);
    let there = threads(&mut app, doc);
    assert_eq!((there[0].row, there[0].col), (1, 1));
    assert_eq!(texts(&there[0]), ["look at this"]);
    assert_eq!(there[0].comments[0].timestamp, "2026-11-01T10:00:00.00");
    let rows = comments(&mut app, doc);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, there[0].comments[0].id);
    assert_eq!(rows[0].date.as_deref(), Some("2026-11-01T10:00:00Z"));
}

#[test]
fn a_placed_workbook_brings_its_threads_and_takes_those_of_the_one_before() {
    let mut app = app();
    let doc = open(&mut app, &workbook(COMMENTED));
    let model = model(&mut app, doc);
    let page = model.pages()[0].self_id.clone();
    let mut frame = || {
        let op = json!({ "op": "insertFrame", "args": { "pageId": page, "bounds": [500, 40, 600, 300] } });
        let made = model.apply_mutation(&serde_json::from_value(op).unwrap());
        format!("rectangle:{}", made.unwrap().created_id.unwrap().raw_id())
    };
    let (first, second) = (frame(), frame());
    let place = |app: &mut App, frame: &str, file: &str| {
        let options = PlaceOptions::default();
        app.place_file(doc, frame, &workbook(file), &options)
            .unwrap();
    };
    place(&mut app, &first, "01-minimal.xlsx");
    assert_eq!(comments(&mut app, doc).len(), 0, "their workbook is gone");
    place(&mut app, &second, COMMENTED);
    let rows = comments(&mut app, doc);
    assert!(!rows.is_empty());
    let undone = self::model(&mut app, doc).undo();
    assert!(undone.is_some());
    assert_eq!(comments(&mut app, doc).len(), 0, "one step");
}
