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

use super::*;

fn comment(id: &str) -> Comment {
    Comment {
        id: id.into(),
        root: id.into(),
        sheet_name: "Sheet1".into(),
        person: "{P1}".into(),
        name: "Ann Author".into(),
        user: "ann".into(),
        provider: "None".into(),
        time: "2026-11-01T10:00:00.00".into(),
        text: "hello".into(),
        ..Comment::default()
    }
}

fn answer(id: &str, root: &str) -> Comment {
    Comment {
        root: root.into(),
        ..comment(id)
    }
}

fn row(id: &str) -> Row {
    Row {
        id: id.into(),
        text: "hello".into(),
        ..Row::default()
    }
}

fn at(address: &str) -> Option<CommentAnchorSpec> {
    Some(CommentAnchorSpec::Cell {
        item: "f1".into(),
        address: address.into(),
    })
}

/// A thread of the workbook, in the document.
fn root(id: &str) -> Row {
    Row {
        anchor: at("Sheet1!A1"),
        source: Some(source("ann", "None", "")),
        ..row(id)
    }
}

fn frame(id: &str, sheet: &str, range: &str) -> Frame {
    Frame {
        id: id.into(),
        sheet: sheet.into(),
        range: range.into(),
    }
}

fn with(rows: Vec<Row>, agreed: &[(&str, &str, bool)]) -> Threads {
    let agreed = agreed.iter().map(|&(id, text, done)| {
        let text = text.into();
        (id.to_string(), Said { text, done })
    });
    Threads {
        rows,
        agreed: agreed.collect(),
        frames: vec![frame("f1", "Sheet1", "A1:C5")],
        ..Threads::default()
    }
}

fn plan<'a>(book: &[Comment], with: &'a Threads) -> Plan<'a> {
    Plan::new(book, with, &[(0, "Sheet1".into())])
}

/// The operations as they cross the wire.
fn json(ops: &[Mutation]) -> Vec<serde_json::Value> {
    ops.iter()
        .map(|op| serde_json::to_value(op).unwrap())
        .collect()
}

fn names(ops: &[Mutation]) -> Vec<String> {
    let ops = json(ops).into_iter();
    ops.map(|op| op["op"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn an_address_quotes_the_names_a_formula_quotes() {
    assert_eq!(address("Sheet1", 2, 1), "Sheet1!B3");
    assert_eq!(address("My Sheet", 0, 0), "'My Sheet'!A1");
    assert_eq!(address("it's", 0, 27), "'it''s'!AB1");
    assert_eq!(address("A1", 0, 0), "'A1'!A1");
    assert_eq!(address("r1C2", 0, 0), "'r1C2'!A1");
    assert_eq!(address("Größe", 0, 0), "'Größe'!A1");
    let parsed = |a| parse_address(a);
    assert_eq!(parsed("Sheet1!B3"), Some(("Sheet1".into(), 2, 1)));
    assert_eq!(parsed("'it''s'!AB1"), Some(("it's".into(), 0, 27)));
    assert_eq!(parsed("nonsense"), None);
}

#[test]
fn a_thread_is_pinned_to_the_frame_that_shows_its_cell_else_to_the_first() {
    let frames = [
        frame("f1", "S", "A1:B2"),
        frame("f2", "S", "C3:D4"),
        frame("f3", "T", "A1:B2"),
    ];
    assert_eq!(frame_for(&frames, "S", 2, 2), Some("f2"));
    assert_eq!(frame_for(&frames, "S", 50, 50), Some("f1"));
    assert_eq!(frame_for(&frames, "U", 0, 0), None);
}

#[test]
fn a_time_is_excels() {
    let of = |date| excel_time(Some(date), 0.0);
    assert_eq!(of("2026-11-01T10:11:12.345Z"), "2026-11-01T10:11:12.34");
    assert_eq!(of("2026-11-01T10:11:12+02:00"), "2026-11-01T08:11:12.00");
    assert_eq!(of("2026-01-01T00:30:00-01:30"), "2026-01-01T02:00:00.00");
    // One that is Excel's stays.
    assert_eq!(of("2026-11-01T10:11:12.50"), "2026-11-01T10:11:12.50");
    // No time, or none that can be read: now.
    assert_eq!(of("yesterday"), "1970-01-01T00:00:00.00");
    assert_eq!(excel_time(None, 1234.0), "1970-01-01T00:00:01.23");
}

#[test]
fn a_thread_of_the_workbook_comes_with_its_replies_and_its_state() {
    let resolved = Comment {
        done: true,
        ..comment("{R}")
    };
    let nothing = with(vec![], &[]);
    let p = plan(&[resolved, answer("{Y}", "{R}")], &nothing);
    assert!(p.writes.is_empty());
    let want = [
        "setPerson",
        "insertCommentThread",
        "replyComment",
        "resolveComment",
    ];
    assert_eq!(names(&p.ops), want);
    let insert = &json(&p.ops)[1]["args"];
    let anchor = serde_json::json!({"kind": "cell", "item": "f1", "address": "Sheet1!A1"});
    assert_eq!(insert["anchor"], anchor);
    assert_eq!(insert["comment"]["id"], "{R}");
    assert_eq!(insert["comment"]["initials"], "AA");
}

#[test]
fn a_sheet_no_frame_shows_brings_no_thread() {
    let elsewhere = Threads::default();
    let p = plan(&[comment("{R}"), answer("{Y}", "{R}")], &elsewhere);
    assert!(p.ops.is_empty());
}

#[test]
fn two_sides_that_agree_change_nothing() {
    let agreed = with(vec![root("{R}")], &[("{R}", "hello", false)]);
    let p = plan(&[comment("{R}")], &agreed);
    assert!(p.ops.is_empty() && p.writes.is_empty() && p.replies.is_empty() && p.starts.is_empty());
    assert!(!moved(&agreed.rows, &agreed.agreed));
}

#[test]
fn what_the_document_changed_goes_to_the_workbook() {
    let changed = Row {
        text: "changed".into(),
        resolved: true,
        ..root("{R}")
    };
    let changed = with(vec![changed], &[("{R}", "hello", false)]);
    assert!(moved(&changed.rows, &changed.agreed));
    let p = plan(&[comment("{R}")], &changed);
    let edit = Write::Edit {
        sheet: 0,
        id: "{R}".into(),
        text: "changed".into(),
    };
    let done = Write::Done {
        sheet: 0,
        row: 0,
        col: 0,
        done: true,
    };
    assert_eq!(p.writes, [edit, done]);
    assert!(p.ops.is_empty());
}

#[test]
fn the_workbooks_text_stands_where_both_changed_it() {
    let panel = Row {
        text: "from the panel".into(),
        ..root("{R}")
    };
    let both = with(vec![panel], &[("{R}", "hello", false)]);
    let excel = Comment {
        text: "from excel".into(),
        ..comment("{R}")
    };
    let p = plan(&[excel], &both);
    let args = &json(&p.ops)[0]["args"];
    assert_eq!(names(&p.ops), ["editComment"]);
    assert_eq!(args["text"], "from excel");
    assert!(p.writes.is_empty());
}

#[test]
fn a_comment_deleted_on_one_side_goes_on_the_other() {
    let agreed = [
        ("{A}", "hello", false),
        ("{B}", "hello", false),
        ("{Y}", "hello", false),
    ];
    // {A} is gone from the document with its reply, {B} from the workbook.
    let left = with(vec![root("{B}")], &agreed);
    let p = plan(&[comment("{A}"), answer("{Y}", "{A}")], &left);
    let gone = Write::Delete {
        sheet: 0,
        id: "{A}".into(),
    };
    assert_eq!(p.writes, [gone]);
    assert_eq!(names(&p.ops), ["deleteComment"]);
    assert_eq!(json(&p.ops)[0]["args"]["commentId"], "{B}");
    assert!(moved(&left.rows, &left.agreed));
}

#[test]
fn a_placement_taken_back_deletes_no_thread_of_the_workbook() {
    let agreed = [("{A}", "hello", false), ("{Y}", "hello", false)];
    let undone = Threads {
        frames: vec![],
        ..with(vec![], &agreed)
    };
    let p = plan(&[comment("{A}"), answer("{Y}", "{A}")], &undone);
    assert!(p.writes.is_empty() && p.ops.is_empty());
}

#[test]
fn a_reply_of_the_document_is_the_workbooks_to_take() {
    let reply = Row {
        parent_id: Some("{R}".into()),
        author: Some("Bob".into()),
        ..row("c-7")
    };
    let agreed = with(vec![root("{R}"), reply], &[("{R}", "hello", false)]);
    assert!(moved(&agreed.rows, &agreed.agreed));
    let p = plan(&[comment("{R}")], &agreed);
    let ids: Vec<_> = p.replies.iter().map(|(r, to)| (&*r.id, &*to.id)).collect();
    assert_eq!(ids, [("c-7", "{R}")]);
}

#[test]
fn a_resolved_thread_stays_resolved_when_a_reply_comes_in() {
    let done = Comment {
        done: true,
        ..comment("{R}")
    };
    let there = Row {
        resolved: true,
        ..root("{R}")
    };
    let agreed = with(vec![there], &[("{R}", "hello", true)]);
    let p = plan(&[done, answer("{Y}", "{R}")], &agreed);
    let want = ["setPerson", "replyComment", "resolveComment"];
    assert_eq!(names(&p.ops), want);
}

#[test]
fn a_thread_of_another_workbook_stays_unless_the_two_once_agreed_on_it() {
    let stale = with(vec![root("{OLD}")], &[]);
    assert!(plan(&[], &stale).ops.is_empty());
    let held = with(vec![root("{OLD}")], &[("{OLD}", "hello", false)]);
    assert_eq!(names(&plan(&[], &held).ops), ["deleteComment"]);
}

#[test]
fn a_thread_follows_its_cell_and_the_name_of_its_sheet() {
    let agreed = with(vec![root("{R}")], &[("{R}", "hello", false)]);
    let moved = Comment {
        row: 4,
        sheet_name: "My Sheet".into(),
        ..comment("{R}")
    };
    let p = plan(&[moved], &agreed);
    assert_eq!(names(&p.ops), ["setCommentAnchor"]);
    let anchor = serde_json::json!({"kind": "cell", "item": "f1", "address": "'My Sheet'!A5"});
    assert_eq!(json(&p.ops)[0]["args"]["anchor"], anchor);
}

fn started(id: &str, address: &str) -> Row {
    Row {
        anchor: at(address),
        ..row(id)
    }
}

#[test]
fn a_thread_started_on_a_cell_is_the_workbooks_to_take() {
    let new = with(vec![started("p1", "Sheet1!C4")], &[]);
    assert!(moved(&new.rows, &new.agreed));
    let p = plan(&[], &new);
    let starts: Vec<_> = p
        .starts
        .iter()
        .map(|s| (&*s.row.id, s.sheet, s.cell, s.item))
        .collect();
    assert_eq!(starts, [("p1", 0, (3, 2), "f1")]);
}

#[test]
fn a_thread_on_no_cell_of_its_own_stays_the_documents() {
    let orphan = Row {
        orphaned: true,
        ..started("c", "Sheet1!A1")
    };
    let rows = vec![
        started("a", "Other!A1"),
        started("b", "Sheet1!C4"),
        orphan,
        started("d", "nonsense"),
    ];
    let there = Comment {
        row: 3,
        col: 2,
        ..comment("{R}")
    };
    assert!(plan(&[there], &with(rows, &[])).starts.is_empty());
}

/// Apply what the document has to take to `rows`, as the engine does.
fn take(rows: &mut Vec<Row>, ops: Vec<Mutation>) {
    let new = |c: CommentSpec, parent_id, anchor| Row {
        id: c.id.unwrap(),
        parent_id,
        anchor,
        author: c.author,
        text: c.text,
        source: c.source,
        ..Row::default()
    };
    for op in ops {
        match op {
            Mutation::InsertCommentThread {
                anchor, comment, ..
            } => rows.push(new(comment, None, Some(anchor))),
            Mutation::ReplyComment { parent_id, comment } => {
                let root = rows.iter_mut().find(|r| r.id == parent_id).unwrap();
                root.resolved = false;
                rows.push(new(comment, Some(parent_id), None));
            }
            Mutation::DeleteComment { comment_id: gone } => {
                rows.retain(|r| r.id != gone && r.parent_id.as_ref() != Some(&gone));
            }
            Mutation::ResolveComment {
                comment_id,
                resolved,
            } => {
                let root = rows.iter_mut().find(|r| r.id == comment_id).unwrap();
                root.resolved = resolved;
            }
            _ => {}
        }
    }
}

#[test]
fn the_workbook_takes_a_conversation_held_in_the_document() {
    let mut book = SheetSession::new();
    let name = book.list_sheets()[0].name.clone();
    let mut rows = vec![
        started("p1", &format!("{name}!B2")),
        Row {
            parent_id: Some("p1".into()),
            author: Some("Bob".into()),
            text: "looks fine".into(),
            ..row("p1.1")
        },
    ];
    rows[0].resolved = true;
    let settle = |book: &mut SheetSession, rows: &mut Vec<Row>, agreed: Agreed| {
        let with = Threads {
            rows: rows.clone(),
            agreed,
            seed: 7,
            ..Threads::default()
        };
        let done = book.settle_threads(&with);
        assert_eq!(done.refused, Vec::<String>::new());
        take(rows, done.ops);
        (done.changed, book.agreed_threads(rows))
    };
    let (changed, agreed) = settle(&mut book, &mut rows, Agreed::new());
    assert!(changed);
    let threads = book.list_threads(0).unwrap();
    let texts: Vec<_> = threads[0].comments.iter().map(|c| &*c.text).collect();
    assert_eq!(texts, ["hello", "looks fine"]);
    assert_eq!((threads[0].row, threads[0].col), (1, 1));
    assert!(threads[0].resolved && rows[0].resolved);
    // Both call the comments what the workbook does, and agree.
    let ids: Vec<_> = threads[0].comments.iter().map(|c| c.id.clone()).collect();
    assert_eq!(rows.iter().map(|r| r.id.clone()).collect::<Vec<_>>(), ids);
    assert_eq!(agreed, said(&rows));
    assert!(!moved(&rows, &agreed));
    let (changed, agreed) = settle(&mut book, &mut rows, agreed);
    assert!(!changed);

    // An edit, a deleted reply and a reopened thread, saved and read again.
    rows[0].text = "hello & more".into();
    rows[0].resolved = false;
    rows.truncate(1);
    let (changed, _) = settle(&mut book, &mut rows, agreed);
    assert!(changed);
    let again = SheetSession::load_xlsx(&book.save_xlsx().unwrap()).unwrap();
    let threads = again.list_threads(0).unwrap();
    assert_eq!(threads[0].comments.len(), 1);
    assert_eq!(threads[0].comments[0].text, "hello & more");
    assert!(!threads[0].resolved);
}
