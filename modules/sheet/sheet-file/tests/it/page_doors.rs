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

//! Sheet ADR 537: a placement, a refresh, a chain and a chart as the caller
//! outside Rust asks for them, and what a workbook's range shows on a page.

use serde_json::{json, Value};
use sheet_file::page::art::marked_items;
use sheet_file::page::binding::{Print, Sizing, BINDING_KEY};
use sheet_file::page::content::PageContent;
use sheet_file::page::doors::answer;
use sheet_file::page::shapes::StampedItem;
use sheet_file::session::SheetSession;

use crate::page_support::{args, props, table};

fn ask(request: Value) -> Value {
    serde_json::from_str(&answer(&request.to_string()).unwrap()).unwrap()
}

fn json(c: &PageContent) -> Value {
    serde_json::from_str(&c.json()).unwrap()
}

fn ops(answer: &Value) -> Vec<Value> {
    answer["ops"].as_array().unwrap().clone()
}

/// The binding written on `frame`.
fn stamped(ops: &[Value], frame: &str) -> Value {
    let meta = args(ops, "setPluginMetadata");
    let of = meta.iter().find(|a| a["elementId"]["id"] == frame).unwrap();
    assert_eq!(of["key"], BINDING_KEY);
    serde_json::from_str(of["value"].as_str().unwrap()).unwrap()
}

fn new_table(c: &PageContent, sizing: &str, bounds: [f64; 4]) -> Value {
    json!({
        "content": json(c), "sheet": 0, "pageId": "p1", "bounds": bounds, "fitHeight": true,
        "binding": {"sheet": "Budget", "range": "A1:B2", "contentVersion": 3, "sizing": sizing},
        "metrics": [{"advance": 30, "ascender": 10, "descender": -2}, null],
    })
}

const KNOWN: &str = r#"{"colors": [], "cellStyles": []}"#;

fn known() -> Value {
    serde_json::from_str(KNOWN).unwrap()
}

#[test]
fn a_placement_is_one_batch_with_its_binding() {
    let c = table(&[&["Item", "Qty"], &["Pens", "3"]]);
    let a = ask(json!({"door": "place", "known": known(),
        "tables": [new_table(&c, "fit", [100.0, 50.0, 140.0, 150.0])]}));
    let o = ops(&a);
    let names: Vec<_> = o
        .iter()
        .take(6)
        .map(|o| o["op"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "insertTextFrame",
            "bindCreated",
            "setElementProperty",
            "setPluginMetadata",
            "insertTable",
            "bindCreated"
        ]
    );
    assert_eq!(
        (&o[1]["args"]["handle"], &o[5]["args"]["handle"]),
        (&json!("f0"), &json!("t0"))
    );
    assert_eq!(props(&o)[0], ("textFrameAutoSizing", &json!("HeightOnly")));
    // As tall as its rows, and the box it was given to its right.
    assert_eq!(a["tables"][0]["bounds"], json!([100.0, 50.0, 136.5, 150.0]));
    let b = stamped(&o, "$h:f0");
    assert_eq!(
        (&b["v"], &b["data"]["sheet"], &b["data"]["contentVersion"]),
        (&json!(2), &json!("Budget"), &json!(3))
    );
    // Its ids do not exist yet: the record names none.
    let record = &b["data"]["table"];
    assert_eq!(
        (&record["hash"], record.get("tableId")),
        (&json!(c.hash()), None)
    );
    let widths = |v: &Value| serde_json::from_value::<Vec<f64>>(v.clone()).unwrap();
    assert_eq!(widths(&record["widths"]), widths(&a["tables"][0]["widths"]));

    // A flowing one keeps its box and goes on over more pages.
    let a = ask(json!({"door": "place", "known": known(),
        "tables": [new_table(&c, "flow", [100.0, 50.0, 756.0, 150.0])]}));
    assert_eq!(args(&ops(&a), "setFlowGrowRule")[0]["grow"], json!(true));
    assert_eq!(a["tables"][0]["bounds"], json!([100.0, 50.0, 756.0, 150.0]));

    // The areas of a print range stand under one another.
    let areas = [
        new_table(&c, "fit", [100.0, 50.0, 140.0, 150.0]),
        new_table(&c, "fit", [0.0, 0.0, 40.0, 100.0]),
    ];
    let a = ask(json!({"door": "place", "known": known(), "tables": areas, "gapPt": 12}));
    assert_eq!(a["tables"][1]["bounds"], json!([148.5, 50.0, 185.0, 150.0]));
}

fn placed(shown: Option<&PageContent>, header_rows: usize) -> Value {
    json!({
        "frameId": "f1", "storyId": "s1", "tableId": "t1", "sheet": 0, "headerRows": header_rows,
        "at": {"pageId": "p1", "bounds": [100, 50, 140, 150]},
        "shown": shown.map(|c| json!({"content": json(c), "widths": [50, 50]})),
        "drawn": "m1", "stamped": [drawn_with("old1", "m1"), drawn_with("old2", "m1"),
            drawn_with("other", "m2")],
    })
}

/// An item of the document that was drawn with a table.
fn drawn_with(id: &str, mark: &str) -> Value {
    json!({"element": {"kind": "polygon", "id": id},
        "value": json!({"v": 1, "data": {"drawn": mark}}).to_string()})
}

fn refresh(shown: Option<&PageContent>, next: &PageContent, header_rows: usize) -> Vec<Value> {
    ops(&ask(
        json!({"door": "refresh", "placed": placed(shown, header_rows), "next": json(next),
        "metrics": [null, null], "known": known(),
        "binding": {"sheet": "Budget", "range": "A1:B2", "contentVersion": 4, "sizing": "window"}}),
    ))
}

#[test]
fn a_refresh_keeps_the_table_and_draws_the_rest_again() {
    let (was, now) = (table(&[&["Item", "3"]]), table(&[&["Item", "4"]]));
    let o = refresh(Some(&was), &now, 2);
    assert!(args(&o, "insertTable").is_empty());
    let text = args(&o, "insertText");
    assert_eq!((text.len(), &text[0]["cell"]["row"]), (1, &json!(2)));
    let gone: Vec<_> = args(&o, "deleteFrame")
        .iter()
        .map(|a| a["frameId"].clone())
        .collect();
    assert_eq!(gone, ["old1", "old2"]);
    let b = stamped(&o, "f1");
    assert_eq!(b["data"]["table"]["tableId"], "t1");
    assert_eq!(
        (&b["data"]["table"]["hash"], &b["data"]["contentVersion"]),
        (&json!(now.hash()), &json!(4))
    );

    // Nobody knows what it shows: a new one takes its place in the frame.
    let o = refresh(None, &now, 0);
    assert_eq!(args(&o, "deleteTable")[0]["tableId"], "t1");
    assert_eq!(args(&o, "insertTable")[0]["storyId"], "s1");
    assert_eq!(args(&o, "insertText")[0]["cell"]["tableId"], "$h:t0");
    assert_eq!(stamped(&o, "f1")["data"]["table"].get("tableId"), None);

    // The binding alone.
    let op = ask(
        json!({"door": "stamp", "frameId": "f1", "storyId": "s1", "tableId": "t1",
        "shown": {"content": json(&now), "widths": [50, 50]},
        "binding": {"sheet": "Budget 2", "range": "A1:B1"}}),
    );
    assert_eq!(stamped(&[op], "f1")["data"]["sheet"], "Budget 2");
}

/// Bars, icons and pictures say which table they were drawn with: another
/// host finds them by that alone.
#[test]
fn what_is_drawn_with_a_table_is_found_again_by_its_mark() {
    let mut c = json(&table(&[&["Item", "3"]]));
    c["databars"] = json!([{"row": 0, "col": 1, "x": 51, "y": 1, "w": 30, "h": 13,
        "fillFraction": 1, "fill": "#638EC6"}]);
    let c: PageContent = serde_json::from_value(c).unwrap();
    let mut new = new_table(&c, "window", [100.0, 50.0, 118.0, 150.0]);
    new["metrics"] = json!([null, null]);
    let a = ask(json!({"door": "place", "known": known(), "tables": [new]}));
    let o = ops(&a);
    let mark = stamped(&o, "$h:f0")["data"]["table"]["drawn"].clone();
    assert!(mark.is_string(), "{o:?}");
    let of = args(&o, "setPluginMetadata");
    let values = of.iter().map(|a| a["value"].as_str().unwrap());
    let items: Vec<StampedItem> = values
        .enumerate()
        .map(|(i, value)| StampedItem {
            element: serde_json::from_value(json!({"kind": "polygon", "id": format!("i{i}")}))
                .unwrap(),
            value: value.into(),
        })
        .collect();
    assert_eq!(marked_items(&items, mark.as_str().unwrap()).len(), 1);
    assert!(marked_items(&items, "another").is_empty());
    // The same cells elsewhere are another table's.
    let mut new = new_table(&c, "window", [300.0, 50.0, 318.0, 150.0]);
    new["metrics"] = json!([null, null]);
    let b = ask(json!({"door": "place", "known": known(), "tables": [new]}));
    assert_ne!(stamped(&ops(&b), "$h:f0")["data"]["table"]["drawn"], mark);
}

#[test]
fn the_rows_above_a_tables_own_are_the_documents() {
    let c = table(&[&["Item", "3"], &["Pens", "4"]]);
    let above = |rows: usize, cols: usize, header: usize, footer: usize| {
        ask(json!({"door": "rowsAbove", "shown": json(&c),
            "table": {"rows": rows, "cols": cols, "header": header, "footer": footer}}))
    };
    assert_eq!(above(2, 2, 0, 0), json!(0));
    assert_eq!(above(4, 2, 1, 1), json!(1));
    // A row or a column someone put among the workbook's.
    assert_eq!(above(3, 2, 0, 0), json!(null));
    assert_eq!(above(2, 3, 0, 0), json!(null));
}

#[test]
fn a_placed_table_is_taken_away_with_what_was_drawn_with_it() {
    let op = ask(json!({"door": "remove", "placed": placed(None, 0)}));
    assert_eq!(op["op"], "deleteItems");
    let ids: Vec<_> = (op["args"]["items"].as_array().unwrap().iter())
        .map(|i| i["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["old1", "old2", "f1"]);
}

fn paginate(tables: Value, pages: &[&PageContent]) -> Value {
    ask(
        json!({"door": "paginate", "known": known(), "tables": tables,
        "pages": pages.iter().map(|c| json!({"content": json(c), "metrics": [null]})).collect::<Vec<_>>(),
        "chain": {"storyId": "s1", "head": "f1", "areas": ["A1:A9"], "repeatHeaderRows": 1,
            "binding": {"sheet": "Budget", "range": "A1:A9"}}}),
    )
}

#[test]
fn a_chain_keeps_its_tables_adds_and_drops_them() {
    let (one, two) = (table(&[&["H"], &["a"]]), table(&[&["H"], &["b"]]));
    let own = |id: &str, c: Option<&PageContent>| json!({"tableId": id, "shown": c.map(|c| json!({"content": json(c), "widths": [50]}))});
    // The first time: two tables, whose ids the record must wait for.
    let a = paginate(json!([]), &[&one, &two]);
    let o = ops(&a);
    assert_eq!(args(&o, "insertTable").len(), 2);
    let handles: Vec<_> = args(&o, "bindCreated")
        .iter()
        .map(|a| a["handle"].clone())
        .collect();
    assert_eq!(
        (handles, &a["recorded"]),
        (vec![json!("c0"), json!("c1")], &json!(false))
    );
    let op = ask(json!({"door": "chainRecord", "tables": ["t1", "t2"],
        "pages": [{"content": json(&one), "widths": [50]}, {"content": json(&two), "widths": [50]}],
        "chain": {"storyId": "s1", "head": "f1", "areas": ["A1:A9"], "repeatHeaderRows": 1,
            "binding": {"sheet": "Budget", "range": "A1:A9"}}}));
    let chain = stamped(&[op], "f1")["data"]["chain"].clone();
    assert_eq!(
        (&chain["repeatHeaderRows"], chain.get("areas")),
        (&json!(1), None)
    );
    assert_eq!(
        (&chain["tables"][1]["tableId"], &chain["tables"][1]["hash"]),
        (&json!("t2"), &json!(two.hash()))
    );

    // A page moved a row: both tables stay, and the record goes with them.
    let a = paginate(
        json!([own("t1", Some(&one)), own("t2", Some(&two))]),
        &[&one, &one],
    );
    let o = ops(&a);
    assert!(args(&o, "insertTable").is_empty() && args(&o, "deleteTable").is_empty());
    assert_eq!(
        (args(&o, "insertText").len(), &a["recorded"]),
        (1, &json!(true))
    );
    // A frame less: its table goes, none is left blank.
    let o = ops(&paginate(
        json!([own("t1", Some(&one)), own("t2", Some(&two))]),
        &[&one],
    ));
    assert_eq!(args(&o, "deleteTable")[0]["tableId"], "t2");
    // One nobody knows sends all of them away.
    let o = ops(&paginate(
        json!([own("t1", Some(&one)), own("t2", None)]),
        &[&one, &two],
    ));
    assert_eq!(
        (args(&o, "deleteTable").len(), args(&o, "insertTable").len()),
        (2, 2)
    );
}

#[test]
fn what_a_table_needs_read_of_the_document() {
    let read = |c: &PageContent| ask(json!({"door": "read", "content": json(c)}));
    let plain = read(&table(&[&["a", "long"], &["ab", ""]]));
    assert_eq!(
        (&plain["texts"][0]["text"], &plain["texts"][1]["text"]),
        (&json!("ab"), &json!("long"))
    );
    for part in ["colors", "gradients", "cellStyles", "place", "origin"] {
        assert_eq!(plain[part], json!(false), "{part}");
    }
    let mut filled = table(&[&["a"]]);
    filled.cells.styles[0].fill_rgb = Some("#FFCC00".into());
    let mut turned = filled.cells.styles[0].clone();
    (turned.key, turned.rotation) = (1, Some(90));
    filled.cells.styles.push(turned);
    filled.cells.rows[0].cells[0].style_key = 1;
    let read = read(&filled);
    assert_eq!(
        (&read["colors"], &read["cellStyles"]),
        (&json!(true), &json!(true))
    );
    assert!(answer(r#"{"door": "nothing"}"#).is_err());
}

/// A chart 300 by 200 pt of a bar with a gradient, a wedge and two labels.
fn chart() -> Value {
    json!({"widthPt": 300, "heightPt": 200, "prims": [
        {"kind": "rect", "x": 10, "y": 20, "w": 40, "h": 100, "fill": "#4472C4", "stroke": null, "strokeW": 0,
         "fx": {"gradient": {"kind": "linear", "stops": [[0, "#4472C4"], [100, "#203864"]],
                             "angle": -90, "length": 100, "start": [30, 20]}, "opacity": 80}},
        {"kind": "wedge", "cx": 200, "cy": 100, "r": 50, "startDeg": 0, "endDeg": 90,
         "fill": "#4472C4", "stroke": null, "strokeW": 0},
        {"kind": "line", "pts": [[0, 0], [10, 10]], "stroke": "#000000", "strokeW": 1},
        {"kind": "text", "x": 100, "y": 50, "s": "Amount", "sizePt": 10, "anchor": "middle"},
        {"kind": "text", "x": 4, "y": 90, "s": "Notebooks", "sizePt": 8, "anchor": "end"},
    ]})
}

fn draw(geometry: Value, origin: Option<[f64; 2]>, known: Value) -> Value {
    ask(
        json!({"door": "chart", "geometry": geometry, "pageId": "p1", "pageOrigin": origin,
        "corner": [100, 50], "binding": {"sheet": "Budget", "range": "chart:0"},
        "metrics": [{"advance": 66, "ascender": 9.7, "descender": -2.4}, null], "known": known}),
    )
}

#[test]
fn a_chart_is_drawn_as_items_with_its_labels() {
    let read = ask(json!({"door": "readChart", "geometry": chart()}));
    assert_eq!(
        (&read["texts"][1]["text"], &read["gradients"]),
        (&json!("Notebooks"), &json!(true))
    );

    let a = draw(chart(), Some([612.0, 0.0]), json!({"colors": []}));
    let o = ops(&a);
    assert_eq!(a["box"], json!([100.0, 50.0, 300.0, 350.0]));
    // The bar's corners on the page, the wedge closed over its centre.
    let paths = args(&o, "insertPath");
    assert_eq!(paths.len(), 3);
    assert_eq!(paths[0]["anchors"][0]["anchor"], json!([60.0, 120.0]));
    assert_eq!(paths[1]["anchors"][0]["anchor"], json!([250.0, 200.0]));
    assert_eq!(
        (&paths[1]["open"], &paths[2]["open"]),
        (&json!(false), &json!(true))
    );
    // Each colour once, then the gradient that names them.
    let made: Vec<_> = args(&o, "createSwatch")
        .iter()
        .map(|a| a["spec"]["selfId"].clone())
        .collect();
    assert_eq!(made.len(), 3);
    assert_eq!(
        args(&o, "createGradient")[0]["spec"]["selfId"],
        "Gradient/uPagedSheetChartL-0-4472C4-100-203864"
    );
    // A label is as wide as its text about its anchor, ends its line on it,
    // and is never outside the chart.
    let labels: Vec<[f64; 4]> = args(&o, "insertTextFrame")
        .iter()
        .map(|a| serde_json::from_value(a["bounds"].clone()).unwrap())
        .collect();
    let [top, left, _, right] = labels[0];
    assert!(((left + right) / 2.0 - 150.0).abs() < 1e-3 && right - left >= 66.0);
    assert!((top - (150.0 - 12.1)).abs() < 1e-3);
    assert_eq!(labels[1][1], 50.0);
    assert!(props(&o).contains(&("paragraphJustification", &json!("RightAlign"))));
    // The chart is found again by the binding on its anchor item.
    assert_eq!(a["anchor"], "p0");
    let b = stamped(&o, "$created");
    assert_eq!(b["data"]["range"], "chart:0");
    assert_eq!(b["data"]["box"], json!([100, 50, 300, 350]));

    // Colours the document has, or that could not be read, are not made.
    let has = json!({"colors": made});
    assert!(args(&ops(&draw(chart(), None, has)), "createSwatch").is_empty());
    assert!(args(&ops(&draw(chart(), None, json!({}))), "createSwatch").is_empty());
    let empty = draw(
        json!({"widthPt": 10, "heightPt": 10, "prims": []}),
        None,
        json!({"colors": []}),
    );
    assert!(ops(&empty).is_empty());
}

#[test]
fn the_palette_is_what_a_placement_makes() {
    let mut c = table(&[&["a"]]);
    c.cells.styles[0].fill_rgb = Some("#FF0000".into());
    let mut looked = c.cells.styles[0].clone();
    looked.key = 1;
    looked.fill_rgb = Some("#FC0".into());
    c.cells.styles.push(looked);
    let a = ask(
        json!({"door": "palette", "charts": [chart()["prims"], chart()["prims"]], "regions": [json(&c)]}),
    );
    let ids: Vec<_> = a
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["spec"]["selfId"].clone())
        .collect();
    let cell = json!("Color/uPagedSheetCellFillFFCC00");
    assert!(ids.contains(&cell) && ids.contains(&json!("Color/uPagedSheetChart4472C4")));
    // The default look is not a colour of the workbook, and none is there twice.
    assert!(!ids.contains(&json!("Color/uPagedSheetCellFillFF0000")));
    let once: std::collections::HashSet<_> = ids.iter().map(Value::to_string).collect();
    assert_eq!(once.len(), ids.len());

    let a = ask(
        json!({"door": "swatches", "facet": "chart", "colors": ["#4472c4", "4472C4", "nope"],
        "known": {"colors": []}}),
    );
    assert_eq!(ops(&a).len(), 1);
    assert_eq!(
        a["ids"],
        json!([
            "Color/uPagedSheetChart4472C4",
            "Color/uPagedSheetChart4472C4",
            null
        ])
    );

    let bold = json!({"key": 1, "bold": true, "italic": false, "borderTop": false, "borderRight": false,
        "borderBottom": false, "borderLeft": false});
    let a = ask(json!({"door": "textProps", "styles": [bold]}));
    assert_eq!(
        a[0],
        json!([{"path": "characterFontStyle", "value": {"type": "text", "value": "Bold"}}])
    );
}

#[test]
fn a_chart_moved_by_hand_and_a_table_past_its_page_are_asked_for_too() {
    let page = json!({"width": 612, "height": 792, "margins": [36, 36, 36, 36]});
    let c = table(&[&["a"]]);
    assert_eq!(
        ask(json!({"door": "tableBox", "content": json(&c), "corner": [10, 20]})),
        json!([10.0, 20.0, 28.0, 70.0])
    );
    assert_eq!(
        ask(
            json!({"door": "flowBox", "page": page, "bounds": [36, 36, 54, 86], "content": json(&c)})
        ),
        json!(null)
    );
    assert_eq!(
        ask(json!({"door": "chartBox", "page": page})),
        json!([36.0, 36.0, 276.0, 396.0])
    );
    let moved = ask(
        json!({"door": "follow", "chart": [0, 0, 10, 10], "art": [0, 0, 5, 5], "now": [1, 2, 6, 7], "scale": true}),
    );
    assert_eq!(moved, json!([1.0, 2.0, 11.0, 12.0]));
}

/// A CSV as a workbook.
fn csv(text: &str) -> SheetSession {
    SheetSession::load_csv(text, Some(','), "en-US", "Data", 0.0).unwrap()
}

#[test]
fn a_range_longer_than_a_placement_holds_shows_its_first_rows() {
    let long: String = (0..10_005).map(|i| format!("{i},x\n")).collect();
    let s = csv(&long);
    assert_eq!(s.first_rows(0, "A1:B10000").unwrap(), None);
    let cut = s.first_rows(0, "A1:B10005").unwrap().unwrap();
    assert_eq!(
        (cut.range.as_str(), cut.shown, cut.total),
        ("A1:B10000", 10_000, 10_005)
    );
    assert_eq!(
        s.first_rows(0, "B3:B99999").unwrap().unwrap().range,
        "B3:B10002"
    );
}

#[test]
fn a_range_is_shown_as_its_sizing_says() {
    let s = csv("Item,Qty\nPens,3\nInk,12\n");
    let fit = s
        .placed_range(0, "A1:B3", Sizing::Fit, Print::default())
        .unwrap();
    assert_eq!((fit.cells.rows.len(), fit.no_gridlines), (3, false));
    let window = s
        .placed_range(0, "A1:B3", Sizing::Window, Print::default())
        .unwrap();
    // The sheet's padding, and no line where it prints none.
    assert!(window.text_inset_pt.is_some() && window.no_gridlines);
    let printed = Print {
        headings: true,
        gridlines: true,
    };
    let window = s.placed_range(0, "A1:B3", Sizing::Window, printed).unwrap();
    assert_eq!((window.cells.rows.len(), window.cells.cols.len()), (4, 3));
    assert!(!window.no_gridlines);
    let texts: Vec<_> = window.cells.rows[1]
        .cells
        .iter()
        .map(|c| c.text.as_str())
        .collect();
    assert_eq!(texts, ["1", "Item", "Qty"]);
}
