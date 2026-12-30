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

use serde_json::{json, Value};

use super::*;

/// A workbook with a small price list: A1:C4, prices as numbers, the total
/// in C a formula.
fn book() -> SheetSession {
    let mut s = SheetSession::new();
    let ops = [
        json!({"op": "set", "kind": "range", "id": "Sheet1!A1:B4", "path": "values",
            "value": [["Item", "Price"], ["Pen", "1.5"], ["Book", "12"], ["Lamp", "30"]]}),
        json!({"op": "set", "kind": "range", "id": "Sheet1!C2:C4", "path": "formula",
            "value": "=B2*2"}),
    ];
    done(&mut s, &ops);
    s
}

fn ops(of: &[Value]) -> Vec<Op> {
    of.iter()
        .map(|v| serde_json::from_value(v.clone()).expect("an operation"))
        .collect()
}

fn done(s: &mut SheetSession, of: &[Value]) -> Written {
    write(s, &ops(of), &StyleRefs::default()).expect("written")
}

fn refused(s: &mut SheetSession, op: Value) -> String {
    let e = write(s, &ops(&[op]), &StyleRefs::default()).expect_err("refused");
    e.to_string()
}

fn at(s: &SheetSession, kind: &str, id: &str, path: &str) -> Value {
    match read(s, &Book::default(), kind, id, path).expect("read") {
        Held::Value(v) => v,
        Held::Mixed => json!("(mixed)"),
    }
}

fn run(s: &mut SheetSession, name: &str, args: Value) -> Result<Ran, Refusal> {
    let Value::Object(args) = args else {
        panic!("arguments are an object")
    };
    command(s, name, &args, None)
}

#[test]
fn a_cell_reads_its_value_its_input_and_its_text() {
    let mut s = book();
    done(
        &mut s,
        &[
            json!({"op": "set", "kind": "cell", "id": "Sheet1!B3", "path": "numberFormat",
            "value": "0.00"}),
        ],
    );
    assert_eq!(at(&s, "cell", "Sheet1!B3", "value"), "12");
    assert_eq!(at(&s, "cell", "Sheet1!B3", "display"), "12.00");
    assert_eq!(at(&s, "cell", "Sheet1!B3", "formula"), Value::Null);
    assert_eq!(at(&s, "cell", "sheet1!C2", "value"), "3");
    assert_eq!(at(&s, "cell", "Sheet1!C2", "input"), "=B2*2");
    assert_eq!(at(&s, "cell", "Sheet1!C4", "formula"), "=B4*2");
    assert_eq!(at(&s, "cell", "Sheet1!B2", "value"), "1.5");
}

#[test]
fn a_range_reads_its_rows_and_says_where_its_cells_differ() {
    let mut s = book();
    assert_eq!(
        at(&s, "range", "Sheet1!A2:C3", "values"),
        json!([["Pen", "1.5", "3"], ["Book", "12", "24"]])
    );
    assert_eq!(at(&s, "range", "Sheet1!A1:C4", "rows"), 4);
    assert_eq!(at(&s, "range", "Sheet1!A1:C4", "cols"), 3);
    assert_eq!(at(&s, "range", "Sheet1!A1:C4", "bold"), false);
    let bold =
        |id: &str| json!({"op": "set", "kind": "range", "id": id, "path": "bold", "value": true});
    let written = done(&mut s, &[bold("Sheet1!A1:C1")]);
    assert_eq!(at(&s, "range", "Sheet1!A1:C1", "bold"), true);
    assert_eq!(at(&s, "range", "Sheet1!A1:C4", "bold"), "(mixed)");
    assert_eq!(
        serde_json::to_value(&written.touched).unwrap(),
        json!([{"sheet": 0, "firstRow": 0, "firstCol": 0, "lastRow": 0, "lastCol": 2}])
    );
}

#[test]
fn an_id_carries_a_space_and_a_percent_sign() {
    let mut s = book();
    let made = done(
        &mut s,
        &[json!({"op": "create", "kind": "sheet", "props": {"name": "10% off"}})],
    );
    assert_eq!(made.created, ["10%25%20off"]);
    done(
        &mut s,
        &[
            json!({"op": "set", "kind": "cell", "id": "10%25%20off!A1", "path": "value", "value": "x"}),
        ],
    );
    assert_eq!(
        list(&s, "cell", Some("10%25%20off"), None).unwrap(),
        ["10%25%20off!A1"]
    );
    assert_eq!(list(&s, "sheet", None, None).unwrap().len(), 2);
    assert_eq!(list(&s, "cell", None, Some(3)).unwrap().len(), 3);
}

#[test]
fn what_cannot_be_written_is_refused_with_its_reason() {
    let mut s = book();
    let cell = |path: &str, v: &str| json!({"op": "set", "kind": "cell", "id": "Sheet1!A1", "path": path, "value": v});
    assert_eq!(
        refused(&mut s, cell("value", "=1+1")),
        "value: \"=1+1\" starts with \"=\" — write the formula path"
    );
    assert_eq!(
        refused(&mut s, cell("formula", "1+1")),
        "formula \"1+1\" must start with \"=\""
    );
    assert_eq!(
        refused(&mut s, cell("display", "x")),
        "cell has no writable path \"display\""
    );
    assert_eq!(
        refused(
            &mut s,
            json!({"op": "set", "kind": "range", "id": "Sheet1!A1:B2", "path": "values",
                "value": [["1", "2"]]})
        ),
        "values must be 2×2 for Sheet1!A1:B2"
    );
    assert_eq!(
        refused(&mut s, json!({"op": "delete", "kind": "cell", "id": "A1"})),
        "\"A1\" must name its sheet (Sheet1!B4)"
    );
    assert_eq!(
        read(&s, &Book::default(), "cell", "Nope!A1", "value"),
        Err(unknown("no sheet named \"Nope\""))
    );
    // Planned as a whole first: nothing of a refused write is done.
    let both = ops(&[cell("value", "kept?"), cell("formula", "no")]);
    assert!(write(&mut s, &both, &StyleRefs::default()).is_err());
    assert_eq!(at(&s, "cell", "Sheet1!A1", "value"), "Item");
}

#[test]
fn names_tables_and_charts_are_made_changed_and_deleted() {
    let mut s = book();
    let made = done(
        &mut s,
        &[
            json!({"op": "create", "kind": "namedRange",
                "props": {"name": "prices", "refersTo": "Sheet1!$B$2:$B$4"}}),
            json!({"op": "create", "kind": "namedRange",
                "props": {"name": "first", "refersTo": "Sheet1!$B$2", "scope": "Sheet1"}}),
            json!({"op": "create", "kind": "table",
                "props": {"range": "A1:C4", "name": "List"}}),
            json!({"op": "create", "kind": "chart", "props": {"kind": "bar", "title": "Prices",
                "legend": false,
                "series": [{"values": "Sheet1!B2:B4", "categories": "Sheet1!A2:A4"}]}}),
        ],
    );
    assert_eq!(made.created, ["prices", "Sheet1!first", "List", "0"]);
    assert_eq!(
        list(&s, "namedRange", None, None).unwrap(),
        ["prices", "Sheet1!first"]
    );
    assert_eq!(at(&s, "namedRange", "Sheet1!first", "scope"), "Sheet1");
    assert_eq!(at(&s, "table", "list", "rowCount"), 3);
    assert_eq!(at(&s, "chart", "0", "kind"), "bar");
    assert_eq!(at(&s, "chart", "0", "legend"), false);
    assert_eq!(
        at(&s, "chart", "0", "series")[0]["categories"],
        "Sheet1!A2:A4"
    );
    assert_eq!(at(&s, "chart", "0", "roles"), json!({}));

    let set = |kind: &str, id: &str, path: &str, value: Value| json!({"op": "set", "kind": kind, "id": id, "path": path, "value": value});
    done(
        &mut s,
        &[
            set("namedRange", "prices", "name", json!("Prices")),
            set("table", "List", "totalsRow", json!(true)),
            set("chart", "0", "valueAxisMax", json!(40)),
            set("chart", "0", "title", Value::Null),
        ],
    );
    assert_eq!(at(&s, "namedRange", "Prices", "name"), "Prices");
    assert_eq!(at(&s, "table", "List", "totalsRow"), true);
    assert_eq!(at(&s, "chart", "0", "valueAxisMax"), json!(40));
    assert_eq!(at(&s, "chart", "0", "title"), Value::Null);

    let gone = done(
        &mut s,
        &[
            json!({"op": "delete", "kind": "chart", "id": "0"}),
            json!({"op": "delete", "kind": "namedRange", "id": "Sheet1!first"}),
        ],
    );
    assert_eq!(gone.deleted_charts, [0]);
    assert!(list(&s, "chart", None, None).unwrap().is_empty());
}

#[test]
fn a_chart_style_names_what_the_document_has() {
    let mut s = book();
    let style = json!({"op": "set", "kind": "workbook", "id": "main", "path": "chartStyle",
        "value": {"roles": {"plotArea": {"swatch": "Color/Brand"},
            "title": {"paragraphStyle": "ParagraphStyle/Head"}}, "seriesColorGroup": "ColorGroup/Set"}});
    let of = ops(&[style]);
    let named = needs(&of);
    assert_eq!(
        serde_json::to_value(&named).unwrap(),
        json!({"swatches": ["Color/Brand"], "groups": ["ColorGroup/Set"]})
    );
    let missing = write(&mut s, &of, &StyleRefs::default()).unwrap_err();
    assert_eq!(missing.reason, "no swatch \"Color/Brand\" in the document");
    let brand = json!({"id": "Color/Brand", "model": "rgb", "fallbackRgb": "#102030"});
    let refs: StyleRefs = serde_json::from_value(json!({
        "swatches": {"Color/Brand": brand}, "groups": {"ColorGroup/Set": [brand]}
    }))
    .unwrap();
    write(&mut s, &of, &refs).unwrap();
    assert_eq!(
        at(&s, "workbook", "main", "chartStyle"),
        json!({"roles": {"plotArea": {"swatch": "Color/Brand"},
            "title": {"paragraphStyle": "ParagraphStyle/Head"}}, "seriesColorGroup": "ColorGroup/Set"})
    );
}

#[test]
fn commands_change_the_sheet_and_say_which_cells() {
    let mut s = book();
    let ran = run(
        &mut s,
        "insertRows",
        json!({"sheet": "Sheet1", "at": 1, "count": 2}),
    )
    .unwrap();
    assert_eq!(ran.value, Value::Null);
    assert_eq!(at(&s, "cell", "Sheet1!A4", "value"), "Pen");
    run(
        &mut s,
        "deleteRows",
        json!({"sheet": "Sheet1", "at": 1, "count": 2}),
    )
    .unwrap();

    let sorted =
        json!({"range": "Sheet1!A1:C4", "keyColumn": 1, "ascending": false, "hasHeader": true});
    let ran = run(&mut s, "sortRange", sorted).unwrap();
    assert_eq!(ran.written.unwrap().touched.len(), 1);
    assert_eq!(at(&s, "cell", "Sheet1!A2", "value"), "Lamp");

    let found = run(&mut s, "findInSheet", json!({"needle": "book"})).unwrap();
    assert_eq!((found.value, found.written), (json!(["Sheet1!A3"]), None));
    let replaced = json!({"needle": "Book", "replacement": "Notebook"});
    assert_eq!(run(&mut s, "findReplace", replaced).unwrap().value, 1);

    assert_eq!(
        run(&mut s, "mergeCells", json!({"range": "A6:C6"}))
            .unwrap()
            .value,
        Value::Null
    );
    assert_eq!(
        run(&mut s, "unmergeCells", json!({"range": "A6:C6"}))
            .unwrap()
            .value,
        1
    );
    let csv = run(
        &mut s,
        "exportCsv",
        json!({"delimiter": ";", "range": "A1:B2"}),
    )
    .unwrap();
    assert_eq!(csv.value, "Item;Price\r\nLamp;30\r\n");

    run(
        &mut s,
        "setBorders",
        json!({"range": "A1:B2", "edges": "outline"}),
    )
    .unwrap();
    let style = s.get_style(0, 0, 0).unwrap();
    let style = serde_json::to_value(style).unwrap();
    assert_eq!(style["borderTop"]["style"], "thin");
    assert_ne!(style["borderBottom"]["style"], "thin");

    let refusal = run(
        &mut s,
        "setRowHeight",
        json!({"sheet": "Sheet1", "first": 3, "last": 1}),
    );
    assert_eq!(refusal.unwrap_err().to_string(), "invalidValue: rows 3..1");
    assert!(is_command("addSheet") && !is_command("place"));
}

#[test]
fn a_placement_is_checked_before_anything_is_placed() {
    let mut s = book();
    let ask = |v: Value| -> Ask { serde_json::from_value(v).unwrap() };
    let whole = place(
        &s,
        &ask(json!({"ref": "Sheet1!$A$1:$C$4", "view": {"topLeft": "$a$2"}})),
    );
    assert_eq!(
        whole.unwrap(),
        Place {
            sheet: 0,
            ranges: vec!["A1:C4".into()],
            top_left: Some("A2".into())
        }
    );
    let why = |s: &SheetSession, v: Value| place(s, &ask(v)).unwrap_err().to_string();
    assert_eq!(
        why(&s, json!({"ref": "A1:B2", "sizing": "fixed"})),
        "invalidValue: sizing fixed needs a box with a width and height above 0"
    );
    assert_eq!(
        why(&s, json!({"ref": "A1:B2", "view": {"topLeft": "nope"}})),
        "invalidValue: view topLeft \"nope\" is not a cell"
    );
    assert_eq!(
        why(&s, json!({"ref": "Sheet1", "source": "printArea"})),
        "invalidValue: sheet \"Sheet1\" has no print area"
    );
    let named = json!({"op": "create", "kind": "namedRange",
        "props": {"name": "prices", "refersTo": "Sheet1!$B$2:$B$4"}});
    done(&mut s, &[named]);
    let by_name = place(&s, &ask(json!({"ref": "prices", "source": "name"}))).unwrap();
    assert_eq!(by_name.ranges, ["prices"]);
}

#[test]
fn a_version_brings_back_what_its_file_does_not_hold() {
    let mut s = book();
    for title in ["One", "Two"] {
        s.add_chart(0, "B2:B4", "A2:A4", "column", title, "")
            .unwrap();
    }
    let first = version::save(&mut s, "prices.xlsx").unwrap();
    assert_eq!(first.hash.len(), 32);
    assert_eq!(version::save(&mut s, "prices.xlsx").unwrap(), first);
    // It is made of the parts, not of how a surface packs them (the hash of a
    // packed file would be another one in the browser).
    assert_eq!(first.hash, "75fad696f97b6ca3046bfa189f363045");
    // The name is part of it.
    assert_ne!(
        version::save(&mut s, "costs.xlsx").unwrap().hash,
        first.hash
    );

    s.delete_chart(0).unwrap();
    let v = version::save(&mut s, "prices.xlsx").unwrap();
    let mut back = SheetSession::load_xlsx(&v.xlsx).unwrap();
    let was = version::restore(&mut back, &v.meta).unwrap();
    assert_eq!(was.name, "prices.xlsx");
    // The chart that is left keeps its number, also once the other is deleted
    // from the file it came with.
    assert_eq!(list(&back, "chart", None, None).unwrap(), ["1"]);
    let mut read = SheetSession::load_xlsx(&first.xlsx).unwrap();
    read.delete_chart(0).unwrap();
    let v = version::save(&mut read, "prices.xlsx").unwrap();
    let mut back = SheetSession::load_xlsx(&v.xlsx).unwrap();
    assert!(version::restore(&mut back, &v.meta).unwrap().deleted_charts);
    assert_eq!(list(&back, "chart", None, None).unwrap(), ["1"]);
    assert_eq!(at(&back, "chart", "1", "title"), "Two");

    // A version from before the file held charts has the work on them beside it.
    let old = json!({"v": 1, "name": "old.xlsx", "chartOps": [
        {"op": "add", "sheet": 0, "values": "B2:B4", "categories": "A2:A4", "kind": "line",
         "title": "Old"},
        {"op": "delete", "index": 7}]});
    let mut s = book();
    let was = version::restore(&mut s, &old.to_string()).unwrap();
    assert_eq!(was.refused.len(), 1, "{was:?}");
    assert_eq!(at(&s, "chart", "0", "title"), "Old");
    assert!(version::restore(&mut s, "{").is_err());
}
