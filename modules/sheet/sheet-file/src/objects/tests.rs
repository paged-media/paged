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

use super::write::{carry_out, plan, Pending};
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
fn a_whole_column_says_how_large_it_is_and_gives_no_list_of_its_cells() {
    let s = book();
    assert_eq!(
        at(&s, "range", "Sheet1!A1:A1048576", "rows"),
        json!(1_048_576)
    );
    for path in ["values", "inputs", "display"] {
        let e = read(&s, &Book::default(), "range", "Sheet1!A1:A1048576", path);
        let e = e.expect_err("refused").to_string();
        assert!(e.contains("1048576 cells") && e.contains(path), "{e}");
    }
    assert_eq!(
        at(&s, "range", "Sheet1!A1:A2", "values"),
        json!([["Item"], ["Pen"]])
    );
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
fn a_value_is_the_same_in_every_language_and_an_input_is_the_workbooks() {
    let german = "a;b\n1,5;31.12.2026\n";
    let mut s = SheetSession::load_csv(german, None, "de-DE", "Sheet1", 0.0).expect("read");
    let set = |id: &str, path: &str, value: Value| {
        let kind = if id.contains(':') { "range" } else { "cell" };
        json!({"op": "set", "kind": kind, "id": format!("Sheet1!{id}"), "path": path,
            "value": value})
    };
    let a2 = |s: &SheetSession, path: &str| at(s, "cell", "Sheet1!A2", path);
    assert_eq!(
        (a2(&s, "value"), a2(&s, "input")),
        (json!("1.5"), json!("1,5"))
    );
    for (path, written, value) in [
        ("value", json!(2.5), "2.5"),
        ("value", json!("1.234"), "1.234"),
        ("input", json!(2.5), "2.5"),
        ("input", json!("1,234"), "1.234"),
        ("input", json!("1.234"), "1234"),
    ] {
        done(&mut s, &[set("A2", path, written)]);
        assert_eq!(a2(&s, "value"), value);
    }
    // What was read, written back.
    done(&mut s, &[set("A2:B2", "values", json!([["1.5", 46387]]))]);
    for path in ["values", "inputs"] {
        let was = at(&s, "range", "Sheet1!A2:B2", path);
        done(&mut s, &[set("A2:B2", path, was)]);
        let now = at(&s, "range", "Sheet1!A2:B2", "values");
        assert_eq!(now, json!([["1.5", "46387"]]), "{path}");
    }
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

/// The sheets A to D, a word on each, and a print area on B.
fn four() -> SheetSession {
    let mut s = SheetSession::new();
    let mut of = vec![
        json!({"op": "set", "kind": "sheet", "id": "Sheet1", "path": "name",
        "value": "A"}),
    ];
    of.extend(
        ["B", "C", "D"].map(|n| json!({"op": "create", "kind": "sheet", "props": {"name": n}})),
    );
    done(&mut s, &of);
    for n in ["A", "B", "C", "D"] {
        let cell = json!({"op": "set", "kind": "cell", "id": format!("{n}!A1"), "path": "value",
            "value": format!("on {n}")});
        done(&mut s, &[cell]);
    }
    s
}

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn a_command_moves_a_sheet_and_says_what_number_each_has__feat__sheet_workbook_move() {
    let mut s = four();
    let ran = run(&mut s, "moveSheet", json!({"sheet": "a", "to": 2})).unwrap();
    assert_eq!(ran.value, Value::Null);
    assert_eq!(list(&s, "sheet", None, None).unwrap(), ["B", "C", "A", "D"]);
    assert_eq!(at(&s, "sheet", "A", "index"), 2);
    assert_eq!(at(&s, "cell", "A!A1", "value"), "on A");
    let now = |w: &Written| [0, 1, 2, 3].map(|id| w.sheet_now(id));
    assert_eq!(
        now(&ran.written.unwrap()),
        [Some(2), Some(0), Some(1), Some(3)]
    );

    let back = run(&mut s, "moveSheet", json!({"sheet": "A", "to": 0})).unwrap();
    assert_eq!(
        now(&back.written.unwrap()),
        [Some(1), Some(2), Some(0), Some(3)]
    );
    let stays = run(&mut s, "moveSheet", json!({"sheet": "B", "to": 1})).unwrap();
    assert_eq!(stays.written.unwrap(), Written::default());
    assert_eq!(list(&s, "sheet", None, None).unwrap(), ["A", "B", "C", "D"]);

    let mut why = |args: Value| run(&mut s, "moveSheet", args).unwrap_err().to_string();
    assert_eq!(
        why(json!({"sheet": "A", "to": 4})),
        "invalidValue: to 4: the last of 4 sheets is 3"
    );
    assert_eq!(
        why(json!({"sheet": "A", "to": 70000})),
        "invalidValue: to 70000: the last of 4 sheets is 3"
    );
    assert!(why(json!({"sheet": "Z", "to": 0})).contains("no sheet named \"Z\""));
}

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn a_command_copies_a_sheet_and_names_the_copy__feat__sheet_workbook_duplicate() {
    let mut s = four();
    let ran = run(&mut s, "duplicateSheet", json!({"sheet": "B"})).unwrap();
    assert_eq!(ran.value, "B%20(2)");
    let written = ran.written.unwrap();
    assert_eq!(written.created, ["B%20(2)"]);
    assert_eq!(
        [0, 1, 2, 3].map(|id| written.sheet_now(id)),
        [Some(0), Some(1), Some(3), Some(4)]
    );
    assert_eq!(at(&s, "cell", "B (2)!A1", "value"), "on B");
    let gone = done(
        &mut s,
        &[json!({"op": "delete", "kind": "sheet", "id": "B%20(2)"})],
    );
    assert_eq!(
        [0, 1, 2, 3].map(|id| gone.sheet_now(id)),
        [Some(0), Some(1), None, Some(2)]
    );
    assert_eq!(list(&s, "sheet", None, None).unwrap(), ["A", "B", "C", "D"]);
}

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn commands_set_and_clear_what_a_sheet_prints__feat__sheet_workbook_print_areas() {
    let mut s = book();
    let printed = |s: &SheetSession| {
        let ask = json!({"ref": "Sheet1", "source": "printArea"});
        place(s, &serde_json::from_value(ask).unwrap()).map(|p| p.ranges)
    };
    let args = json!({"sheet": "Sheet1", "ranges": ["A1:B4", "Sheet1!C1:C4"]});
    let ran = run(&mut s, "setPrintArea", args).unwrap();
    assert_eq!(ran.value, Value::Null);
    assert_eq!(printed(&s).unwrap(), ["A1:B4", "C1:C4"]);
    run(
        &mut s,
        "setPrintArea",
        json!({"sheet": "Sheet1", "ranges": ["A1:A2"]}),
    )
    .unwrap();
    assert_eq!(printed(&s).unwrap(), ["A1:A2"]);

    for (ranges, why) in [
        (json!([]), "ranges names no range"),
        (json!([3]), "ranges: 3 is not a range"),
        (json!(["nowhere!A1"]), "nowhere"),
    ] {
        let args = json!({"sheet": "Sheet1", "ranges": ranges});
        let refusal = run(&mut s, "setPrintArea", args).unwrap_err();
        assert!(refusal.reason.contains(why), "{refusal}");
    }
    assert_eq!(printed(&s).unwrap(), ["A1:A2"], "a refusal changes nothing");

    for _ in 0..2 {
        run(&mut s, "clearPrintArea", json!({"sheet": "Sheet1"})).unwrap();
        assert!(printed(&s).is_err());
    }
}

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn commands_read_and_change_a_page_setup__feat__sheet_print_setup() {
    let mut s = book();
    let read = |s: &mut SheetSession| {
        let ran = run(s, "pageSetup", json!({"sheet": "Sheet1"})).unwrap();
        assert_eq!(ran.written, None, "it only reads");
        ran.value
    };
    let before = read(&mut s);
    assert_eq!(before["orientation"], "portrait");
    let change = |setup: Value| json!({"sheet": "Sheet1", "setup": setup});

    let setup = json!({"orientation": "landscape", "titles": {"rows": "1:1"}, "firstPage": 3});
    let ran = run(&mut s, "setPageSetup", change(setup)).unwrap();
    assert_eq!(ran.value, Value::Null);
    let now = read(&mut s);
    assert_eq!(
        (&now["orientation"], &now["titles"], &now["firstPage"]),
        (
            &json!("landscape"),
            &json!({"rows": "1:1", "cols": null}),
            &json!(3)
        )
    );
    assert_eq!(now["margins"], before["margins"], "the rest stays");

    for (setup, why) in [
        (json!({"scale": 5}), "10"),
        (json!({"scael": 50}), "unknown field `scael`"),
        (json!({"paper": {"nmae": "A4"}}), "unknown field `nmae`"),
        (json!({"areas": ["nowhere!A1"]}), "nowhere"),
        (json!(7), "setup"),
    ] {
        let refusal = run(&mut s, "setPageSetup", change(setup)).unwrap_err();
        assert!(refusal.reason.contains(why), "{refusal}");
    }
    assert_eq!(read(&mut s), now, "a refusal changes nothing");
    // What it reads, it sets.
    run(&mut s, "setPageSetup", change(before.clone())).unwrap();
    assert_eq!(read(&mut s), before);
}

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn a_command_lists_the_pages_of_a_print__feat__sheet_print_pages() {
    let mut s = four();
    let mut pages = |args: Value| run(&mut s, "printPages", args).map(|ran| ran.value);
    let all = pages(json!({})).unwrap();
    let names: Vec<&Value> = all
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["sheet"])
        .collect();
    assert_eq!(names, ["A", "B", "C", "D"]);
    let one = pages(json!({"sheet": "B", "ranges": ["C3:D4"]})).unwrap();
    assert_eq!(one.as_array().unwrap().len(), 1);
    assert_eq!(
        (&one[0]["sheet"], &one[0]["rows"], &one[0]["cols"]),
        (&json!("B"), &json!([2, 3]), &json!([2, 3]))
    );
    for (args, why) in [
        (json!({"sheet": "E"}), "E"),
        (json!({"ranges": ["A1"]}), "say which"),
        (json!({"sheet": "A", "ranges": [1]}), "1 is not a range"),
    ] {
        assert!(pages(args).unwrap_err().reason.contains(why));
    }
}

#[test]
fn a_step_reaches_its_sheet_after_one_before_it_went() {
    let mut s = four();
    let gone = |n: &str| json!({"op": "delete", "kind": "sheet", "id": n});
    let wrote = done(
        &mut s,
        &[
            json!({"op": "set", "kind": "cell", "id": "C!B1", "path": "value", "value": "early"}),
            gone("A"),
            gone("B"),
            json!({"op": "set", "kind": "cell", "id": "C!B2", "path": "value", "value": "late"}),
        ],
    );
    assert_eq!(list(&s, "sheet", None, None).unwrap(), ["C", "D"]);
    assert_eq!(
        at(&s, "range", "C!A1:B2", "values"),
        json!([["on C", "early"], ["", "late"]])
    );
    // What it touched is where it is now.
    assert_eq!(
        wrote.touched.iter().map(|r| r.sheet).collect::<Vec<_>>(),
        [0, 0]
    );
    assert_eq!(
        [0, 1, 2, 3].map(|id| wrote.sheet_now(id)),
        [None, None, Some(0), Some(1)]
    );
}

#[test]
fn every_step_follows_every_change_of_the_sheets_numbers() {
    type Change = (fn(&mut SheetSession), Renumbered, [&'static str; 4]);
    let changes: [Change; 4] = [
        (
            |s| drop(s.move_sheet(0, 2).unwrap()),
            Renumbered::Moved { from: 0, to: 2 },
            ["Bee", "See", "A", "D"],
        ),
        (
            |s| drop(s.move_sheet(3, 0).unwrap()),
            Renumbered::Moved { from: 3, to: 0 },
            ["D", "A", "Bee", "See"],
        ),
        (
            |s| assert_eq!(s.duplicate_sheet(0).unwrap(), 1),
            Renumbered::Inserted { sheet: 1 },
            ["A", "A%20(2)", "Bee", "See"],
        ),
        (
            |s| drop(s.delete_sheet(0).unwrap()),
            Renumbered::Deleted { sheet: 0 },
            ["Bee", "See", "D", ""],
        ),
    ];
    for (change, by, sheets) in changes {
        let mut s = four();
        done(
            &mut s,
            &[json!({"op": "create", "kind": "namedRange",
                "props": {"name": "mine", "refersTo": "C!$A$1", "scope": "C"}})],
        );
        let set = |kind: &str, id: &str, path: &str, value: Value| json!({"op": "set", "kind": kind, "id": id, "path": path, "value": value});
        let of = ops(&[
            set("cell", "C!A2", "value", json!("2")),
            set("range", "C!B1:B2", "values", json!([["3"], ["4"]])),
            set("range", "C!C1:C2", "formula", json!("=B1*2")),
            set("cell", "C!A1", "bold", json!(true)),
            set("sheet", "C", "freezeRows", json!(1)),
            set("namedRange", "C!mine", "refersTo", json!("C!$A$2")),
            json!({"op": "create", "kind": "table", "props": {"sheet": "C", "range": "E1:F3"}}),
            json!({"op": "create", "kind": "chart", "props": {"series": [{"values": "C!B1:B2"}]}}),
            json!({"op": "create", "kind": "namedRange",
                "props": {"name": "other", "refersTo": "C!$B$1", "scope": "C"}}),
            json!({"op": "delete", "kind": "cell", "id": "B!A1"}),
            set("sheet", "B", "name", json!("Bee")),
            set("sheet", "C", "name", json!("See")),
        ]);
        let refs = StyleRefs::default();
        let steps = plan(&s, &of, &refs).unwrap();
        let mut p = Pending::over(&s);
        change(&mut s);
        p.renumber(by);
        carry_out(&mut s, steps, p).unwrap();

        let names = list(&s, "sheet", None, None).unwrap();
        assert_eq!(
            names[..sheets.iter().filter(|n| !n.is_empty()).count()],
            sheets
                .iter()
                .filter(|n| !n.is_empty())
                .copied()
                .collect::<Vec<_>>(),
            "{by:?}"
        );
        assert_eq!(
            at(&s, "range", "See!A1:C2", "values"),
            json!([["on C", "3", "6"], ["2", "4", "8"]]),
            "{by:?}"
        );
        assert_eq!(at(&s, "cell", "See!A1", "bold"), true);
        assert_eq!(at(&s, "sheet", "See", "freezeRows"), 1);
        assert_eq!(at(&s, "namedRange", "See!mine", "refersTo"), "See!$A$2");
        assert_eq!(at(&s, "namedRange", "See!other", "refersTo"), "See!$B$1");
        let table = list(&s, "table", None, None).unwrap().remove(0);
        assert_eq!(at(&s, "table", &table, "sheet"), "See");
        assert_eq!(at(&s, "chart", "0", "sheet"), "See");
        assert_eq!(at(&s, "cell", "Bee!A1", "value"), "");
        if names.iter().any(|n| n == "A") {
            assert_eq!(at(&s, "cell", "A!A1", "value"), "on A");
        }
    }
}

#[test]
fn a_step_on_a_sheet_deleted_before_it_refuses_the_write() {
    let gone = json!({"op": "delete", "kind": "sheet", "id": "B"});
    for late in [
        json!({"op": "set", "kind": "cell", "id": "B!A1", "path": "value", "value": "x"}),
        json!({"op": "set", "kind": "sheet", "id": "B", "path": "name", "value": "Bee"}),
        json!({"op": "delete", "kind": "range", "id": "B!A1:B2"}),
        gone.clone(),
    ] {
        let mut s = four();
        let write = write(&mut s, &ops(&[gone.clone(), late]), &StyleRefs::default());
        let refusal = write.unwrap_err();
        assert_eq!(
            refusal.reason,
            "the sheet \"B\" is deleted earlier in the same write"
        );
        assert!(
            refusal.half_done,
            "the host goes back to the workbook before"
        );
        assert_eq!(at(&s, "cell", "C!A1", "value"), "on C");
    }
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
    assert_eq!(first.hash, "521a8a3e65254f2e99fb81ff78e5c140");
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

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn a_chart_of_several_series_lies_beside_all_of_them__feat__sheet_objects_edit() {
    let mut s = book();
    let series = |values: &str| json!({"values": values, "categories": "Sheet1!A2:A4"});
    let two = [series("Sheet1!B2:B4"), series("Sheet1!E2:E4")];
    let chart = json!({"op": "create", "kind": "chart", "props": {"kind": "bar", "series": two}});
    done(&mut s, &[chart.clone(), chart]);
    let boxes: Vec<_> = lying(&mut s).iter().map(|o| o["box"].clone()).collect();
    // From column G and row 2 on, the second under the first.
    let corner = s.cell_box(0, 1, 6).unwrap();
    for (at, y) in boxes.iter().zip([corner.y, corner.y + 240.0]) {
        assert_eq!((&at["x"], &at["y"]), (&json!(corner.x), &json!(y)));
        assert_eq!(at["width"], 360.0);
    }
}

/// What `listObjects` says of Sheet1.
fn lying(s: &mut SheetSession) -> Vec<Value> {
    let ran = run(s, "listObjects", json!({"sheet": "Sheet1"})).unwrap();
    assert_eq!(ran.written, None, "it only reads");
    serde_json::from_value(ran.value).unwrap()
}

const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

#[test]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
fn commands_lay_charts_and_pictures_on_a_sheet__feat__sheet_objects_edit() {
    let mut s = book();
    assert!(lying(&mut s).is_empty());
    let on = |more: Value| {
        let mut args = json!({"sheet": "Sheet1"});
        let all = args.as_object_mut().unwrap();
        all.extend(more.as_object().unwrap().clone());
        args
    };
    let at = json!({"x": 200, "y": 30, "width": 240, "height": 150});
    let chart = on(
        json!({"values": "B2:B4", "categories": "A2:A4", "names": "B1",
        "kind": "bar", "title": "Prices", "box": at}),
    );
    let chart = run(&mut s, "addChart", chart).unwrap().value;
    assert_eq!(chart, "chart:0");
    let picture = on(json!({"bytes": PNG, "cell": "B3", "name": "Dot", "width": 20}));
    let picture = run(&mut s, "addPicture", picture).unwrap().value;
    let found = lying(&mut s);
    assert_eq!(found.len(), 2);
    assert_eq!(
        (&found[0]["id"], &found[0]["kind"], &found[0]["order"]),
        (&chart, &json!("chart"), &json!(0))
    );
    let side = |o: &Value, key: &str| o["box"][key].as_f64().unwrap();
    for (key, want) in [
        ("x", 200.0),
        ("y", 30.0),
        ("width", 240.0),
        ("height", 150.0),
    ] {
        assert!((side(&found[0], key) - want).abs() < 0.01, "{key}");
    }
    assert_eq!(
        (&found[1]["id"], &found[1]["name"], &found[1]["kind"]),
        (&picture, &json!("Dot"), &json!("picture"))
    );
    let corner = s.cell_box(0, 2, 1).unwrap();
    assert!((side(&found[1], "x") - corner.x).abs() < 0.01);
    assert!((side(&found[1], "height") - 20.0).abs() < 0.01);

    // Moved, and one behind the other.
    let to = on(json!({"object": picture, "x": 10, "y": 12, "width": 30, "height": 40}));
    assert_eq!(run(&mut s, "setObjectBox", to).unwrap().value, Value::Null);
    assert!((side(&lying(&mut s)[1], "height") - 40.0).abs() < 0.01);
    let back = on(json!({"object": picture, "to": "back"}));
    let picture = run(&mut s, "orderObject", back).unwrap().value;
    assert_eq!(lying(&mut s)[0]["id"], picture);

    for (name, args, why) in [
        (
            "addChart",
            json!({"values": "B2:B4", "kind": "pyramid"}),
            "pyramid",
        ),
        (
            "addChart",
            json!({"values": "B2:B4", "kind": "bar", "box": {"x": 1}}),
            "y is missing",
        ),
        (
            "addPicture",
            json!({"bytes": "%", "cell": "A1"}),
            "not base64",
        ),
        (
            "addPicture",
            json!({"bytes": "AAAA", "cell": "A1", "width": 9, "height": 9}),
            "picture",
        ),
        (
            "addPicture",
            json!({"bytes": PNG, "cell": "nowhere"}),
            "nowhere",
        ),
        (
            "orderObject",
            json!({"object": chart, "to": "up"}),
            "front, forward",
        ),
        (
            "setObjectBox",
            json!({"object": "chart:7", "x": 0, "y": 0, "width": 9, "height": 9}),
            "chart:7",
        ),
        ("deleteObject", json!({"object": "chart:7"}), "chart:7"),
    ] {
        let refusal = run(&mut s, name, on(args)).unwrap_err();
        assert!(refusal.reason.contains(why), "{name}: {refusal}");
    }
    assert_eq!(lying(&mut s).len(), 2, "a refusal changes nothing");

    let gone = run(&mut s, "deleteObject", on(json!({"object": chart}))).unwrap();
    assert_eq!(gone.written.unwrap().deleted_charts, [0]);
    let last = lying(&mut s)[0]["id"].clone();
    let gone = run(&mut s, "deleteObject", on(json!({"object": last})));
    assert!(gone.unwrap().written.unwrap().deleted_charts.is_empty());
    assert!(lying(&mut s).is_empty());
}
