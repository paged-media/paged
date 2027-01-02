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

//! Sheet ADR 537: a table's operations, new and brought up to date.

use dml_native::ops::TableRef;
use serde_json::{json, Value};
use sheet_file::page::content::PageContent;
use sheet_file::page::refresh::refresh;
use sheet_file::page::table::{insert_op, mint_ops, pour_ops};

use crate::page_support::{args, content, json_of, props, table};

const T: TableRef<'static> = TableRef {
    story: "S",
    table: "T",
    first_row: 0,
};

/// A window of a sheet: its tracks carry their sheet indices, a cell's text
/// its address; `header` rows at the top are header rows.
fn window(rows: &[u32], cols: &[u32], header: u32) -> PageContent {
    content(json!({
        "cols": cols.iter().map(|c| json!({"index": c, "widthPt": 40 + c % 3})).collect::<Vec<_>>(),
        "rows": rows.iter().map(|r| json!({
            "index": r, "heightPt": 15,
            "cells": cols.iter().map(|c| json!({
                "col": c, "text": format!("{r}:{c}"), "align": "left", "styleKey": 0,
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "headerRows": header,
    }))
}

fn widths(c: &PageContent) -> Vec<f64> {
    c.cells.cols.iter().map(|c| c.width_pt).collect()
}

/// `(structure, text, decor)` of a refresh.
fn change(prev: &PageContent, next: &PageContent) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let r = refresh(prev, next, &T, &widths(prev), &widths(next));
    (json_of(&r.structure), json_of(&r.text), json_of(&r.decor))
}

fn ats(ops: &[Value], op: &str) -> Vec<u64> {
    args(ops, op)
        .iter()
        .map(|a| a["at"].as_u64().unwrap())
        .collect()
}

#[test]
fn a_changed_cell_is_the_only_one_written() {
    let prev = table(&[&["Item", "Qty"], &["Pens", "3"]]);
    let next = table(&[&["Item", "Qty"], &["Pens", "4"]]);
    let (structure, text, _) = change(&prev, &next);
    assert!(structure.is_empty());
    let cell = json!({"tableId": "T", "row": 1, "col": 1});
    let names: Vec<_> = text.iter().map(|o| o["op"].as_str().unwrap()).collect();
    assert_eq!(names, ["deleteRange", "insertText"]);
    assert_eq!(
        (&text[0]["args"]["start"], &text[0]["args"]["end"]),
        (&json!(0), &json!(1))
    );
    assert_eq!(text[0]["args"]["cell"], cell);
    assert_eq!(
        (&text[1]["args"]["text"], &text[1]["args"]["cell"]),
        (&json!("4"), &cell)
    );

    // The old text is counted in the bytes the engine counts.
    let (_, text, _) = change(&table(&[&["Süd"]]), &table(&[&["Ost"]]));
    assert_eq!(text[0]["args"]["end"], json!(4));
}

#[test]
fn rows_go_and_come_where_they_were() {
    let three = table(&[&["a"], &["b"], &["c"]]);
    let one = table(&[&["a"]]);
    let (structure, text, _) = change(&three, &one);
    assert_eq!(ats(&structure, "deleteTableRow"), [2, 1]);
    assert_eq!((structure.len(), text.len()), (2, 0));
    let (structure, text, _) = change(&one, &three);
    assert_eq!(args(&structure, "insertTableRow").len(), 2);
    assert_eq!(args(&text, "insertText").len(), 2);

    // The frame above got shorter: z moved into this one, c out of it.
    let prev = table(&[&["H"], &["a"], &["b"], &["c"]]);
    let next = table(&[&["H"], &["z"], &["a"], &["b"]]);
    let (structure, text, _) = change(&prev, &next);
    assert_eq!(ats(&structure, "deleteTableRow"), [3]);
    assert_eq!(ats(&structure, "insertTableRow"), [1]);
    assert_eq!(args(&structure, "setRowHeight")[0]["row"], json!(1));
    assert_eq!(text.len(), 1);
    assert_eq!(text[0]["args"]["text"], json!("z"));
}

#[test]
fn scrolling_a_window_moves_only_what_left_and_came() {
    let rows: Vec<u32> = (0..8).collect();
    let cols = |from: u32, n: u32| (from..from + n).collect::<Vec<_>>();
    for k in [1, 3, 5] {
        let (structure, text, _) = change(
            &window(&rows, &cols(0, 10), 0),
            &window(&rows, &cols(k, 10), 0),
        );
        let (gone, new) = (
            ats(&structure, "deleteTableColumn"),
            ats(&structure, "insertTableColumn"),
        );
        assert_eq!((gone.len(), new.len()), (k as usize, k as usize));
        assert!(
            gone.iter().all(|&a| a < u64::from(k)) && new.iter().all(|&a| a >= u64::from(10 - k))
        );
        assert!(!structure
            .iter()
            .any(|o| o["op"].as_str().unwrap().ends_with("TableRow")));
        assert_eq!(text.len(), rows.len() * k as usize);
        assert!(text.iter().all(|o| o["op"] == "insertText"));
    }
    // A frozen column stays.
    let held = |from| [vec![0], cols(from, 6)].concat();
    let (structure, text, _) = change(&window(&rows, &held(5), 0), &window(&rows, &held(7), 0));
    assert_eq!(ats(&structure, "deleteTableColumn"), [2, 1]);
    assert_eq!(text.len(), rows.len() * 2);
    // Frozen rows stay while the body scrolls.
    let (structure, _, _) = change(
        &window(&held(10), &cols(0, 5), 1),
        &window(&held(12), &cols(0, 5), 1),
    );
    assert_eq!(ats(&structure, "deleteTableRow"), [2, 1]);
    assert_eq!(args(&structure, "insertTableRow").len(), 2);
    assert!(args(&structure, "insertTableColumn").is_empty());
}

#[test]
fn a_header_band_grows_and_shrinks_at_its_top() {
    let one = window(&[0, 5, 6, 7], &[0, 1], 1);
    let two = window(&[0, 1, 5, 6, 7], &[0, 1], 2);
    let (structure, _, _) = change(&one, &two);
    assert_eq!(args(&structure, "insertHeaderRow").len(), 1);
    assert!(!structure
        .iter()
        .any(|o| o["op"].as_str().unwrap().ends_with("TableRow")));
    let (structure, text, _) = change(&two, &one);
    assert_eq!(args(&structure, "removeHeaderRow").len(), 1);
    // Only cells of the band are written again.
    assert!(text.iter().all(|o| o["args"]["cell"]["row"] == 0));
}

#[test]
fn a_band_the_document_added_moves_every_row_below_it() {
    let mut prev = table(&[&["Item", "Qty"], &["Pens", "3"]]);
    prev.cells.rows[1].cells[1].text = "2".into();
    let next = table(&[&["Item", "Qty"], &["Pens", "4"], &["Ink", "9"]]);
    let row = |first_row: usize| {
        let t = TableRef { first_row, ..T };
        let r = refresh(&prev, &next, &t, &[50.0, 50.0], &[50.0, 60.0]);
        json_of(&[r.structure, r.text, r.decor].concat())
    };
    let (plain, moved) = (row(0), row(2));
    assert_eq!(plain.len(), moved.len());
    let rows = |o: &Value| {
        let a = &o["args"];
        [
            &a["at"],
            &a["row"],
            &a["cell"]["row"],
            &a["elementId"]["id"]["row"],
        ]
        .iter()
        .find_map(|v| v.as_u64())
    };
    let mut seen = 0;
    for (p, m) in plain.iter().zip(&moved) {
        assert_eq!(p["op"], m["op"]);
        assert_eq!(rows(p).map(|r| r + 2), rows(m), "{p}");
        seen += usize::from(rows(p).is_some());
    }
    assert!(seen > 4);
    assert_eq!(
        args(&plain, "setColumnWidth"),
        args(&moved, "setColumnWidth")
    );
}

/// One cell with this look.
fn styled(style: Value) -> PageContent {
    let mut style = style;
    style["key"] = json!(1);
    content(json!({
        "cols": [{"index": 0, "widthPt": 60}],
        "rows": [{"index": 0, "heightPt": 20, "cells": [
            {"col": 0, "text": "x", "align": "left", "styleKey": 1}]}],
        "styles": [{"key": 0}, style],
    }))
}

#[test]
fn a_new_table_is_sized_filled_and_drawn() {
    let c = content(json!({
        "cols": [{"index": 0, "widthPt": 60}, {"index": 4, "widthPt": 40}],
        "rows": [
            {"index": 2, "heightPt": 20, "cells": [
                {"col": 0, "text": "Head", "align": "left", "styleKey": 1},
                {"col": 4, "text": "", "align": "left", "styleKey": 0}]},
            {"index": 3, "heightPt": 15, "cells": [
                {"col": 4, "text": "7", "align": "right", "styleKey": 0}]},
        ],
        "merges": [{"row": 2, "col": 0, "rowSpan": 1, "colSpan": 5}, {"row": 9, "col": 0, "rowSpan": 2, "colSpan": 1}],
        "rules": {"h": [{"at": 20, "from": 0, "to": 60}, {"at": 7, "from": 0, "to": 60}], "v": []},
        "styles": [{"key": 0}, {"key": 1, "fillRgb": "#ffcc00", "borderBottom": true}],
        "headerRows": 1,
    }));
    let insert = serde_json::to_value(insert_op(&c, "S", &[61.0, 42.0])).unwrap();
    let a = &insert["args"];
    assert_eq!(insert["op"], "insertTable");
    assert_eq!(
        (&a["rows"], &a["cols"], &a["headerRows"]),
        (&json!(2), &json!(2), &json!(1))
    );
    assert_eq!(a["columnWidths"], json!([61.0, 42.0]));
    assert_eq!(a["rowHeights"], json!([20.0, 15.0]));

    let ops = json_of(&pour_ops(&c, &T, None));
    let texts: Vec<_> = args(&ops, "insertText")
        .iter()
        .map(|a| {
            (
                a["text"].as_str().unwrap(),
                a["cell"]["row"].as_u64(),
                a["cell"]["col"].as_u64(),
            )
        })
        .collect();
    assert_eq!(texts, [("Head", Some(0), Some(0)), ("7", Some(1), Some(1))]);
    // The merge spans the columns that are there; one outside is left out.
    let spans = args(&ops, "setCellSpan");
    assert_eq!(spans.len(), 1);
    assert_eq!(
        (&spans[0]["rowSpan"], &spans[0]["columnSpan"]),
        (&json!(1), &json!(2))
    );
    let p = props(&ops);
    assert!(p.contains(&("cellFillColor", &json!("Color/uPagedSheetCellFillFFCC00"))));
    // The rule at a row's edge strokes it; the one at no edge does nothing.
    assert!(p
        .iter()
        .any(|(path, _)| *path == "cellBottomEdgeStrokeWeight"));
}

#[test]
fn lines_shared_out_over_a_row_are_the_cells_vertical_justification() {
    for (v_align, want) in [
        ("center", "CenterAlign"),
        ("justify", "JustifyAlign"),
        ("distributed", "JustifyAlign"),
    ] {
        let ops = json_of(&pour_ops(&styled(json!({"vAlign": v_align})), &T, None));
        assert!(props(&ops).contains(&("cellVerticalJustification", &json!(want))));
    }
}

#[test]
fn a_colour_is_made_once_and_only_when_the_document_lacks_it() {
    let c = styled(json!({"fillRgb": "#FFCC00"}));
    let none = Default::default();
    let made = json_of(&mint_ops(&c, Some(&none)));
    assert_eq!(made.len(), 1);
    assert_eq!(
        made[0]["args"]["spec"]["selfId"],
        "Color/uPagedSheetCellFillFFCC00"
    );
    assert_eq!(made[0]["args"]["spec"]["value"], json!([255.0, 204.0, 0.0]));
    let has = ["Color/uPagedSheetCellFillFFCC00".to_string()].into();
    assert!(mint_ops(&c, Some(&has)).is_empty());
    // The document could not be read: a second of an id would sink the batch.
    assert!(mint_ops(&c, None).is_empty());

    // A theme colour is made once, following its slot.
    let theme = json!({"slot": "accent1", "transforms": [["lumMod", 40000]]});
    let c = styled(json!({"fillRgb": "#B4C6E7", "fillTheme": theme}));
    let made = json_of(&mint_ops(&c, Some(&none)));
    assert_eq!(made.len(), 1);
    assert_eq!(made[0]["args"]["spec"]["themeRef"], theme);
    let id = "Color/uPagedSheetCellFillThemeaccent1lumMod40000";
    let ops = json_of(&pour_ops(&c, &T, None));
    assert!(props(&ops).contains(&("cellFillColor", &json!(id))));

    // The document's own swatch is named, and nothing made. A colour that is
    // none is left out.
    let c = styled(json!({"fillRgb": "#E3000F", "fillSwatch": "Color/Brand"}));
    assert!(mint_ops(&c, Some(&none)).is_empty());
    let ops = json_of(&pour_ops(&c, &T, None));
    assert!(props(&ops).contains(&("cellFillColor", &json!("Color/Brand"))));
    let c = styled(json!({"fillRgb": "rebecca"}));
    assert!(mint_ops(&c, Some(&none)).is_empty());
    assert!(!props(&json_of(&pour_ops(&c, &T, None)))
        .iter()
        .any(|(p, _)| *p == "cellFillColor"));
}

#[test]
fn a_look_a_cell_lost_is_reset() {
    let (_, _, decor) = change(&styled(json!({"fillRgb": "#FFCC00"})), &styled(json!({})));
    assert!(props(&decor).contains(&("cellFillColor", &json!("Swatch/None"))));
    let taller = {
        let mut c = styled(json!({}));
        c.cells.rows[0].height_pt = 24.0;
        c
    };
    let r = refresh(&styled(json!({})), &taller, &T, &[60.0], &[70.0]);
    let names: Vec<_> = json_of(&r.structure)
        .iter()
        .map(|o| o["op"].to_string())
        .collect();
    assert_eq!(names.len(), 2);
    assert!(
        names.contains(&"\"setColumnWidth\"".into()) && names.contains(&"\"setRowHeight\"".into())
    );
}
