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

//! Sheet ADR 542: a text typed into a placed table stays while the
//! workbook's own value there stays, wherever its row moves to.

use serde_json::{json, Value};
use sheet_file::page::content::PageContent;
use sheet_file::page::doors::answer;

use crate::page_support::{args, table};

type Texts = Vec<Vec<String>>;

fn ask(request: Value) -> Value {
    serde_json::from_str(&answer(&request.to_string(), None).unwrap()).unwrap()
}

fn shown(c: &PageContent) -> Value {
    let json: Value = serde_json::from_str(&c.json()).unwrap();
    json!({"content": json, "widths": vec![50; c.cells.cols.len()]})
}

/// The document's table saying `texts`, the first `header` rows of them a
/// header band and the last `footer` a footer band.
fn now(texts: &[&[&str]], header: usize, footer: usize) -> Value {
    let cells = texts.iter().enumerate().flat_map(|(r, row)| {
        let cell = move |(c, t): (usize, &&str)| json!({"row": r, "column": c, "text": t});
        row.iter().enumerate().map(cell)
    });
    json!({"rows": texts.len(), "columns": texts[0].len(), "headerRows": header,
        "footerRows": footer, "cells": cells.collect::<Vec<_>>()})
}

fn refresh(was: &PageContent, now: Value, next: &PageContent) -> Value {
    ask(
        json!({"door": "refresh", "known": {"colors": [], "cellStyles": []},
        "placed": {"frameId": "f1", "storyId": "s1", "tableId": "t1", "sheet": 0,
            "shown": shown(was), "now": now},
        "next": shown(next)["content"], "metrics": vec![Value::Null; next.cells.cols.len()],
        "binding": {"sheet": "Budget", "range": "A1:B2", "contentVersion": 2}}),
    )
}

/// What the table `id` says once `answer`'s text and row operations are done
/// on `texts`.
fn after(answer: &Value, id: &str, texts: &[&[&str]]) -> Texts {
    let mut out: Texts = (texts.iter())
        .map(|r| r.iter().map(|t| t.to_string()).collect())
        .collect();
    let cols = texts[0].len();
    for op in answer["ops"].as_array().unwrap() {
        let a = &op["args"];
        let of_table = a["tableId"] == id || a["cell"]["tableId"] == id;
        if !of_table {
            continue;
        }
        let at = |v: &Value| v.as_u64().unwrap() as usize;
        let cell = |a: &Value| (at(&a["cell"]["row"]), at(&a["cell"]["col"]));
        match op["op"].as_str().unwrap() {
            "insertTableRow" => out.insert(at(&a["at"]), vec![String::new(); cols]),
            "deleteTableRow" => {
                out.remove(at(&a["at"]));
            }
            "deleteRange" => {
                let (r, c) = cell(a);
                out[r][c].replace_range(at(&a["start"])..at(&a["end"]), "");
            }
            "insertText" => {
                let (r, c) = cell(a);
                out[r][c].insert_str(at(&a["offset"]), a["text"].as_str().unwrap());
            }
            _ => {}
        }
    }
    out
}

fn texts_of(answer: &Value, which: &str) -> Vec<(String, String)> {
    let edits = answer["outcome"][which].as_array().unwrap().iter();
    let text = |v: &Value| v.as_str().unwrap().to_string();
    edits.map(|e| (text(&e["was"]), text(&e["text"]))).collect()
}

fn pair(was: &str, text: &str) -> (String, String) {
    (was.into(), text.into())
}

#[test]
fn a_text_typed_on_the_page_stays_while_the_workbooks_value_does() {
    let was = table(&[&["Item", "3"], &["Pens", "4"]]);
    // Two cells were typed over, one was emptied, one of them is longer than
    // it was in bytes.
    let page: &[&[&str]] = &[&["Stück", "3"], &["", "vier"]];
    let next = table(&[&["Item", "30"], &["Pens", "4"]]);
    let a = refresh(&was, now(page, 0, 0), &next);
    assert_eq!(after(&a, "t1", page), [["Stück", "30"], ["", "vier"]]);
    assert_eq!(
        texts_of(&a, "kept"),
        [pair("Item", "Stück"), pair("Pens", ""), pair("4", "vier")]
    );
    assert!(texts_of(&a, "replaced").is_empty());
    // The record is the workbook's: the next refresh finds them again.
    let meta = args(a["ops"].as_array().unwrap(), "setPluginMetadata")[0].clone();
    assert!(meta["value"].as_str().unwrap().contains(&next.hash()));
}

#[test]
fn it_gives_way_whole_when_that_value_changes() {
    let was = table(&[&["Item", "3"], &["Pens", ""]]);
    let page: &[&[&str]] = &[&["Item", "drei Stück"], &["Pens", "neu"]];
    let next = table(&[&["Item", "5"], &["Pens", "7"]]);
    let a = refresh(&was, now(page, 0, 0), &next);
    assert_eq!(after(&a, "t1", page), [["Item", "5"], ["Pens", "7"]]);
    assert_eq!(
        texts_of(&a, "replaced"),
        [pair("3", "drei Stück"), pair("", "neu")]
    );
    // A table nobody typed into says so.
    let a = refresh(&was, now(&[&["Item", "3"], &["Pens", ""]], 0, 0), &next);
    assert_eq!(a["outcome"]["kept"], json!([]));
    assert_eq!(a["outcome"]["replaced"], json!([]));
}

#[test]
fn it_goes_along_with_its_row() {
    let was = table(&[&["Item", "3"], &["Pens", "4"], &["Ink", "5"]]);
    let page: &[&[&str]] = &[&["Item", "3"], &["Pens", "four"], &["Ink", "5"]];
    let next = table(&[&["New", "1"], &["Item", "3"], &["Pens", "4"], &["Ink", "5"]]);
    let a = refresh(&was, now(page, 0, 0), &next);
    assert_eq!(
        after(&a, "t1", page),
        [["New", "1"], ["Item", "3"], ["Pens", "four"], ["Ink", "5"]]
    );
    assert_eq!(texts_of(&a, "kept"), [pair("4", "four")]);
    // Its row went from the workbook, and the text with it.
    let next = table(&[&["Item", "3"], &["Ink", "5"]]);
    let a = refresh(&was, now(page, 0, 0), &next);
    assert_eq!(after(&a, "t1", page), [["Item", "3"], ["Ink", "5"]]);
    assert_eq!(texts_of(&a, "replaced"), [pair("4", "four")]);
}

#[test]
fn the_documents_own_bands_are_told_from_the_workbooks_rows() {
    let was = table(&[&["Item", "3"], &["Pens", "4"]]);
    let next = table(&[&["Item", "3"], &["Pens", "40"]]);
    let page: &[&[&str]] = &[
        &["Bought", ""],
        &["Item", "three"],
        &["Pens", "4"],
        &["Sum", "7"],
    ];
    let a = refresh(&was, now(page, 1, 1), &next);
    assert_eq!(
        after(&a, "t1", page),
        [
            ["Bought", ""],
            ["Item", "three"],
            ["Pens", "40"],
            ["Sum", "7"]
        ]
    );
    assert_eq!((&a["headerRows"], &a["anew"]), (&json!(1), &json!(false)));
    assert_eq!(texts_of(&a, "kept"), [pair("3", "three")]);

    // A row or a column someone put among the workbook's: a new table.
    let row: &[&[&str]] = &[&["Item", "3"], &["Mine", ""], &["Pens", "4"]];
    let column: &[&[&str]] = &[&["Item", "3", ""], &["Pens", "4", ""]];
    for page in [row, column] {
        let a = refresh(&was, now(page, 0, 0), &next);
        assert_eq!((&a["anew"], &a["headerRows"]), (&json!(true), &json!(0)));
        assert_eq!(a["outcome"]["reshaped"], json!(true));
        assert_eq!(args(a["ops"].as_array().unwrap(), "deleteTable").len(), 1);
    }
}

#[test]
fn it_goes_along_to_another_table_of_its_chain() {
    let (one, two) = (
        table(&[&["a"], &["b"], &["c"]]),
        table(&[&["d"], &["e"], &["f"]]),
    );
    let (first, second): (&[&[&str]], &[&[&str]]) =
        (&[&["a"], &["b"], &["sea"]], &[&["d"], &["e"], &["eff"]]);
    // A row more at the top: the third row goes on to the second frame, the
    // sixth to a third one.
    let next = [
        table(&[&["new"], &["a"], &["b"]]),
        table(&[&["c"], &["d"], &["e"]]),
        table(&[&["f"]]),
    ];
    let own = |id: &str, was: &PageContent, page: &[&[&str]]| json!({"tableId": id, "shown": shown(was), "now": now(page, 0, 0)});
    let pages = next.iter();
    let a = ask(
        json!({"door": "paginate", "known": {"colors": [], "cellStyles": []},
        "tables": [own("t1", &one, first), own("t2", &two, second)],
        "pages": pages.map(|c| json!({"content": shown(c)["content"], "metrics": [null]}))
            .collect::<Vec<_>>(),
        "chain": {"storyId": "s1", "head": "f1", "areas": ["A1:A7"],
            "binding": {"sheet": "Budget", "range": "A1:A7"}}}),
    );
    assert_eq!(after(&a, "t1", first), [["new"], ["a"], ["b"]]);
    assert_eq!(after(&a, "t2", second), [["sea"], ["d"], ["e"]]);
    assert_eq!(after(&a, "$h:c2", &[&[""]]), [["eff"]]);
    assert_eq!(texts_of(&a, "kept"), [pair("c", "sea"), pair("f", "eff")]);
    assert_eq!(a["headerRows"], json!([0, 0, 0]));
}
