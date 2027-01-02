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

//! Sheet ADR 537: the text of a table's cells and what is drawn over it.

use std::collections::HashSet;

use dml_native::ops::TableRef;
use serde_json::{json, Value};
use sheet_file::page::art::{bar_ops, diagonal_ops, losses, picture_ops, Place};
use sheet_file::page::binding::{Binding, BINDING_KEY};
use sheet_file::page::cell_text::{
    cells_to_realign, cells_to_restyle, character_ops, paragraph_ops,
};
use sheet_file::page::chart::{draw_chart, ChartGeometry};
use sheet_file::page::content::PageContent;
use sheet_file::page::measure::TextMetrics;
use sheet_file::page::orientation::{rotation_ops, table_angle};
use sheet_file::page::shapes::{
    placed_shapes, preset_write, shape_ops, Over, PlacedShape, Stamp, StampedItem,
};
use sheet_file::page::table::{mint_ops, pour_ops};

use crate::page_support::{args, content, json_of, props};

const T: TableRef<'static> = TableRef {
    story: "S",
    table: "T",
    first_row: 0,
};

fn at(top: f64, left: f64) -> Place {
    Place {
        page: serde_json::from_value(json!("p1")).unwrap(),
        top,
        left,
        page_origin: (0.0, 0.0),
    }
}

fn none() -> HashSet<String> {
    HashSet::new()
}

/// One 60 × 20 pt cell with this look and these further fields.
fn cell(style: Value, more: Value) -> PageContent {
    let mut style = style;
    style["key"] = json!(1);
    let mut c = json!({"col": 0, "text": "Value", "align": "left", "styleKey": 1});
    for (k, v) in more.as_object().unwrap() {
        c[k] = v.clone();
    }
    content(json!({
        "cols": [{"index": 0, "widthPt": 60}],
        "rows": [{"index": 0, "heightPt": 20, "cells": [c]}],
        "styles": [{"key": 0}, style],
    }))
}

/// Two columns (40 and 60 pt, the sheet's 4 and 5) by two rows (15 and 20 pt,
/// its 1 and 2), with these further fields.
fn grid(more: Value) -> PageContent {
    let mut c = json!({
        "cols": [{"index": 4, "widthPt": 40}, {"index": 5, "widthPt": 60}],
        "rows": [
            {"index": 1, "heightPt": 15, "cells": []},
            {"index": 2, "heightPt": 20, "cells": []}],
    });
    for (k, v) in more.as_object().unwrap() {
        c[k] = v.clone();
    }
    content(c)
}

fn corners(op: &Value) -> Vec<[f64; 2]> {
    let anchors = op["anchors"].as_array().unwrap();
    let read = |a: &Value| serde_json::from_value(a["anchor"].clone()).unwrap();
    anchors.iter().map(read).collect()
}

#[test]
fn a_cells_type_is_written_on_its_text() {
    let c = cell(
        json!({"bold": true, "italic": true, "strike": true, "vertAlign": "superscript",
               "fontSizePt": 9, "fontName": "Georgia", "textRgb": "#123456", "textSwatch": "Color/Ink"}),
        json!({}),
    );
    let ops = json_of(&character_ops(&c, &T, None));
    let p = props(&ops);
    for want in [
        ("characterFontStyle", json!("Bold Italic")),
        ("characterFontSize", json!(9.0)),
        ("characterFontFamily", json!("Georgia")),
        ("characterStrikethru", json!(true)),
        ("characterPosition", json!("Superscript")),
        ("characterFillColor", json!("Color/Ink")),
    ] {
        assert!(p.contains(&(want.0, &want.1)), "{} in {p:?}", want.0);
    }
    assert_eq!(
        ops[0]["args"]["elementId"]["id"]["cell"],
        json!({"tableId": "T", "row": 0, "col": 0})
    );
    // The default style needs nothing, and neither does an empty cell.
    assert!(character_ops(&cell(json!({}), json!({})), &T, None).is_empty());
    assert!(character_ops(&cell(json!({"bold": true}), json!({"text": ""})), &T, None).is_empty());
}

#[test]
fn a_document_style_is_applied_as_it_is() {
    let c = cell(
        json!({"bold": true, "docCellStyle": "CellStyle/Total", "docCharStyle": "CharacterStyle/Strong",
               "docParaStyle": "ParagraphStyle/Body", "indentPt": 6.75}),
        json!({}),
    );
    let ops = json_of(&pour_ops(&c, &T, None));
    assert!(props(&ops).contains(&("appliedCellStyle", &json!("CellStyle/Total"))));
    let ops = json_of(&character_ops(&c, &T, None));
    assert_eq!(
        (ops.len(), &ops[0]["args"]["style"]),
        (1, &json!("CharacterStyle/Strong"))
    );
    // What the workbook adds to the paragraph style goes on top of it.
    let ops = json_of(&paragraph_ops(&c, &T, None));
    assert_eq!(
        (ops.len(), &ops[0]["args"]["style"]),
        (2, &json!("ParagraphStyle/Body"))
    );
    assert_eq!(props(&ops), [("paragraphLeftIndent", &json!(6.75))]);
}

#[test]
fn ranges_count_characters() {
    let runs = json!({"text": "🙂ß x", "runs": [
        {"text": "🙂ß ", "styleKey": 2}, {"text": "x", "styleKey": 1}]});
    let mut c = cell(json!({}), runs);
    let mut bold = c.cells.styles[1].clone();
    (bold.key, bold.bold) = (2, true);
    c.cells.styles.push(bold);
    let ops = json_of(&character_ops(&c, &T, None));
    assert_eq!(ops.len(), 1);
    let id = &ops[0]["args"]["elementId"]["id"];
    assert_eq!((&id["start"], &id["end"]), (&json!(0), &json!(3)));
}

#[test]
fn alignment_is_the_paragraphs() {
    let ops = |align: &str| {
        json_of(&paragraph_ops(
            &cell(json!({}), json!({"align": align})),
            &T,
            None,
        ))
    };
    assert!(ops("left").is_empty() && ops("general").is_empty());
    assert_eq!(
        props(&ops("right")),
        [("paragraphJustification", &json!("RightAlign"))]
    );
    assert_eq!(
        props(&ops("center")),
        [("paragraphJustification", &json!("CenterAlign"))]
    );
    // What the workbook justifies, the paragraph is.
    for (h_align, words, want) in [
        ("justify", "a b", "LeftJustified"),
        ("distributed", "a b", "FullyJustified"),
        ("distributed", "a", "CenterAlign"),
    ] {
        let c = cell(json!({"hAlign": h_align}), json!({"text": words}));
        let ops = json_of(&paragraph_ops(&c, &T, None));
        assert_eq!(props(&ops), [("paragraphJustification", &json!(want))]);
    }
}

#[test]
fn a_changed_look_resets_what_it_lost_and_leaves_the_rest() {
    let two = |bold: bool, align: &str| {
        content(json!({
            "cols": [{"index": 0, "widthPt": 60}, {"index": 1, "widthPt": 60}],
            "rows": [{"index": 0, "heightPt": 20, "cells": [
                {"col": 0, "text": "a", "align": align, "styleKey": 1},
                {"col": 1, "text": "b", "align": "left", "styleKey": 2}]}],
            "styles": [{"key": 0}, {"key": 1, "bold": bold}, {"key": 2, "italic": true}],
        }))
    };
    let (prev, next) = (two(true, "right"), two(false, "left"));
    assert!(cells_to_restyle(&prev, &prev).is_empty() && cells_to_realign(&prev, &prev).is_empty());
    let restyle = json_of(&character_ops(
        &next,
        &T,
        Some(&cells_to_restyle(&prev, &next)),
    ));
    assert!(!restyle.is_empty());
    let col = |o: &Value| o["args"]["elementId"]["id"]["cell"]["col"].clone();
    assert!(restyle
        .iter()
        .all(|o| o["op"] != "setElementProperty" || col(o) == json!(0)));
    let realign = json_of(&paragraph_ops(
        &next,
        &T,
        Some(&cells_to_realign(&prev, &next)),
    ));
    assert!(!realign.is_empty());
}

#[test]
fn excels_rotation_becomes_a_quarter_turn_in_a_cell_style() {
    let turns = [10, 45, 90, 135, 180, 255].map(|r| table_angle(Some(r)));
    assert_eq!(turns, [0, 90, 90, 270, 270, 0]);
    let c = cell(json!({"rotation": 90}), json!({}));
    let ops = json_of(&rotation_ops(&c, &T, Some(&none())));
    let names: Vec<_> = ops.iter().map(|o| o["op"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        ["createCellStyle", "setStyleProperty", "setElementProperty"]
    );
    // The document's styles could not be read: none is made.
    assert!(rotation_ops(&c, &T, None).is_empty());
}

#[test]
fn a_diagonal_border_is_a_line_on_the_page() {
    let c = cell(
        json!({"borderLines": {"diagonalUp": {"style": "thin", "weightPt": 0.75, "rgb": "#FF0000"}}}),
        json!({}),
    );
    let ops = json_of(&diagonal_ops(&c, &[80.0], &at(100.0, 50.0)));
    assert_eq!(
        corners(args(&ops, "insertPath")[0]),
        [[50.0, 120.0], [130.0, 100.0]]
    );
    assert!(props(&ops).iter().any(|(p, _)| *p == "frameStrokeWeight"));
    // Its colour comes with the table's own.
    assert_eq!(mint_ops(&c, Some(&none())).len(), 1);
}

#[test]
fn bars_and_icons_are_drawn_in_their_cells() {
    let bar = |row: u32, x: f64, w: f64| {
        json!({"row": row, "col": 5, "x": x, "y": 1, "w": w, "h": 13,
        "fillFraction": 1, "fill": "#638EC6"})
    };
    // The second column is twice as wide on the page; row 9 is hidden.
    let c = grid(json!({"databars": [bar(1, 41.0, 58.0), bar(9, 41.0, 10.0)]}));
    let ops = json_of(&bar_ops(
        &c,
        &[60.0, 120.0],
        &at(100.0, 20.0),
        Some(&none()),
    ));
    let names: Vec<_> = ops.iter().map(|o| o["op"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "createSwatch",
            "insertPath",
            "bindCreated",
            "setElementProperty",
            "reorderElement"
        ]
    );
    let ring = corners(&ops[1]["args"]);
    assert_eq!((ring[0], ring[2]), ([82.0, 101.0], [198.0, 114.0]));
    // Behind the frame, so the cells' text stays in front.
    assert_eq!(ops[4]["args"]["to"], "backward");

    let bordered = json!({"row": 1, "col": 5, "x": 70, "y": 1, "w": 20, "h": 13, "fillFraction": 0.3,
        "fill": "#638EC6", "border": "#638EC6", "axisX": 70, "axisColor": "#000000"});
    let c = grid(json!({"databars": [bordered]}));
    let ops = json_of(&bar_ops(&c, &[40.0, 60.0], &at(0.0, 0.0), Some(&none())));
    assert_eq!(args(&ops, "insertPath").len(), 2);
    assert!(props(&ops).iter().any(|(p, _)| *p == "frameStrokeColor"));

    let icon = json!({"row": 1, "col": 4, "x": 1.5, "y": 4, "size": 11, "set": "3Arrows", "index": 2,
        "shapes": [{"points": [[2, 5], [8, 5], [5, 12]], "fill": "#3E9E47"}]});
    let c = grid(json!({"icons": [icon]}));
    let ops = json_of(&bar_ops(&c, &[40.0, 60.0], &at(10.0, 20.0), Some(&none())));
    assert_eq!(corners(args(&ops, "insertPath")[0])[0], [22.0, 15.0]);
}

fn picture() -> Value {
    json!({"id": "xl/drawings/drawing1.xml#0", "row": 2, "col": 5, "dx": 3, "dy": 2,
        "wPt": 50, "hPt": 30, "inCell": false, "uri": "data:image/png;base64,AA=="})
}

#[test]
fn a_picture_stands_at_its_cell_with_its_look() {
    let place = |widths: &[f64], p: Value| {
        json_of(&picture_ops(
            &grid(json!({"pictures": [p]})),
            widths,
            &at(100.0, 50.0),
            Some(&none()),
        ))
    };
    let ops = place(&[40.0, 60.0], picture());
    let names: Vec<_> = ops.iter().map(|o| o["op"].as_str().unwrap()).collect();
    assert_eq!(names, ["insertFrame", "bindCreated", "placeImage"]);
    assert_eq!(ops[0]["args"]["bounds"], json!([117.0, 93.0, 147.0, 143.0]));
    // Wider columns move it; a picture in its cell widens with it.
    assert_eq!(
        place(&[80.0, 120.0], picture())[0]["args"]["bounds"],
        json!([117.0, 136.0, 147.0, 186.0])
    );
    let mut inside = picture();
    inside["inCell"] = json!(true);
    assert_eq!(
        place(&[80.0, 120.0], inside)[0]["args"]["bounds"],
        json!([117.0, 136.0, 147.0, 236.0])
    );
    let mut elsewhere = picture();
    elsewhere["col"] = json!(9);
    assert!(place(&[40.0, 60.0], elsewhere).is_empty());

    let mut styled = picture();
    styled["fx"] = json!({"opacity": 60, "dropShadow":
        {"xOffset": 2, "yOffset": 2, "size": 2, "opacity": 40, "color": "#000000"}});
    styled["placement"] = json!([2, 0, 0, 1, -50, 0]);
    styled["link"] = json!("https://paged.media");
    styled["losses"] = json!([{"code": "dml.picture.tint", "count": 1, "severity": "approximated",
        "message": "picture effect a:tint is not carried"}]);
    let two = grid(json!({"pictures": [styled, styled]}));
    let ops = json_of(&picture_ops(
        &two,
        &[40.0, 60.0],
        &at(0.0, 0.0),
        Some(&none()),
    ));
    assert_eq!(args(&ops, "createSwatch").len(), 1);
    let p = props(&ops);
    assert!(p.contains(&("frameOpacity", &json!(60.0))));
    assert!(p.contains(&("frameDropShadow", &json!(true))));
    assert!(p.contains(&(
        "imageContentTransform",
        &json!([2.0, 0.0, 0.0, 1.0, -50.0, 0.0])
    )));
    assert_eq!(
        args(&ops, "insertItemHyperlink")[0]["url"],
        "https://paged.media"
    );
    // What is not carried is said once.
    assert_eq!(losses(&two), ["picture effect a:tint is not carried"]);
}

fn corner(x: f64, y: f64) -> Value {
    json!({"anchor": [x, y], "left": [x, y], "right": [x, y]})
}

fn shape(more: Value) -> Value {
    let mut s = json!({
        "id": "xl/drawings/drawing1.xml#1", "name": "Rectangle 1",
        "row": 2, "col": 5, "dx": 3, "dy": 2, "wPt": 50, "hPt": 30,
        "items": [{
            "anchors": [corner(0.0, 0.0), corner(50.0, 0.0), corner(50.0, 30.0), corner(0.0, 30.0)],
            "closed": true, "filled": true, "stroked": true,
        }],
        "fx": {"fill": "#FF0000", "stroke": {"color": "#0000FF", "weight": 2}},
    });
    for (k, v) in more.as_object().unwrap() {
        s[k] = v.clone();
    }
    s
}

fn draw(shapes: &[Value], at: &Place, over: &Over) -> Vec<Value> {
    let c = grid(json!({ "shapes": shapes }));
    json_of(&shape_ops(&c, &[40.0, 60.0], at, Some(&none()), over))
}

#[test]
fn a_shape_is_drawn_at_its_cell_and_painted() {
    let ops = draw(
        &[shape(json!({})), shape(json!({"row": 1}))],
        &at(0.0, 0.0),
        &Over::default(),
    );
    assert_eq!(args(&ops, "createSwatch").len(), 2);
    let path = args(&ops, "insertPath")[0];
    assert_eq!(path["open"], json!(false));
    assert_eq!(
        corners(path),
        [[43.0, 17.0], [93.0, 17.0], [93.0, 47.0], [43.0, 47.0]]
    );
    let p = props(&ops);
    assert!(p.contains(&("frameFillColor", &json!("Color/uPagedSheetChartFF0000"))));
    assert!(p.contains(&("frameStrokeColor", &json!("Color/uPagedSheetChart0000FF"))));
    assert!(p.contains(&("frameStrokeWeight", &json!(2.0))));

    // Several contours are one path, and a contour without a stroke none.
    let ring = json!({
        "anchors": [corner(0.0, 0.0), corner(10.0, 0.0), corner(10.0, 10.0),
                    corner(2.0, 2.0), corner(8.0, 2.0), corner(8.0, 8.0)],
        "subpathStarts": [0, 3], "closed": true, "filled": true, "stroked": false,
    });
    let ops = draw(
        &[shape(json!({"items": [ring]}))],
        &at(0.0, 0.0),
        &Over::default(),
    );
    let p = props(&ops);
    let path = p.iter().find(|(p, _)| *p == "framePath").unwrap().1;
    assert_eq!(path["subpathStarts"], json!([0, 3]));
    assert!(p.contains(&("frameStrokeColor", &json!("Swatch/None"))));

    // The first path of a shape carries its link.
    let twice = shape(json!({}))["items"][0].clone();
    let linked = shape(json!({"link": "https://paged.media", "items": [twice, twice]}));
    let ops = draw(&[linked], &at(0.0, 0.0), &Over::default());
    assert_eq!(args(&ops, "insertItemHyperlink").len(), 1);
}

#[test]
fn a_preset_and_its_turn_are_written_in_the_spreads_coordinates() {
    let mut turned = shape(json!({"transform": [0, 1, -1, 0, 40, -10]}));
    turned["items"][0]["preset"] = json!({"name": "roundRect", "adjusts": [["adj", "val 5000"]],
        "frame": [0, 0, 50, 30], "key": turned["id"]});
    let right_page = Place {
        page_origin: (612.0, 0.0),
        ..at(0.0, 0.0)
    };
    let ops = draw(&[turned], &right_page, &Over::default());
    // The path is drawn on its page.
    assert_eq!(corners(args(&ops, "insertPath")[0])[0], [43.0, 17.0]);
    let p = props(&ops);
    let of = |path: &str| p.iter().find(|(p, _)| *p == path).unwrap().1;
    let preset: Value = serde_json::from_str(of("frameShapePreset").as_str().unwrap()).unwrap();
    assert_eq!(preset["frame"], json!([655, 17, 50, 30]));
    assert_eq!(preset["adjusts"], json!([["adj", "val 5000"]]));
    assert_eq!(
        of("frameTransform"),
        &json!([0.0, 1.0, -1.0, 0.0, 712.0, -648.0])
    );
}

#[test]
#[allow(non_snake_case)]
fn a_label_read_from_the_bottom_up_is_turned_on_its_page__feat__sheet_chart_category_levels() {
    let label = json!({"kind": "text", "x": 20.0, "y": 50.0, "s": "2024", "sizePt": 10.0,
        "anchor": "middle", "upward": true});
    let chart: ChartGeometry =
        serde_json::from_value(json!({"widthPt": 200.0, "heightPt": 100.0, "prims": [label]}))
            .unwrap();
    let right_page = Place {
        page_origin: (612.0, 0.0),
        ..at(30.0, 10.0)
    };
    let metrics = [Some(TextMetrics {
        advance: 38.0,
        ascender: 8.0,
        descender: -2.0,
    })];
    let of = |spread_known| {
        let d = draw_chart(
            &chart,
            &right_page,
            spread_known,
            &Binding::new("Data", "", 1),
            None,
            &metrics,
        );
        json_of(&d.ops)
    };
    // The upright frame, 40 by 10.5 pt, has the middle the turned one keeps:
    // its line lies left of the anchor at (30, 80).
    let ops = of(true);
    let frame = args(&ops, "insertTextFrame")[0]["bounds"].clone();
    assert_eq!(frame, json!([74.75, 5.25, 85.25, 45.25]));
    let p = props(&ops);
    let m = p.iter().find(|(p, _)| *p == "frameTransform").unwrap().1;
    let m: [f64; 6] = serde_json::from_value(m.clone()).unwrap();
    let on = |x: f64, y: f64| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    // Its bottom left corner goes to the bottom right, its top left below it
    // on the left.
    assert_eq!(on(612.0 + 5.25, 85.25), (612.0 + 30.5, 100.0));
    assert_eq!(on(612.0 + 5.25, 74.75), (612.0 + 20.0, 100.0));
    // Where the page lies in its spread is not known, the label stays level.
    assert!(!props(&of(false))
        .iter()
        .any(|(p, _)| *p == "frameTransform"));
}

#[test]
fn a_line_keeps_offices_ends() {
    let line = json!({"anchors": [corner(0.0, 0.0), corner(50.0, 0.0)], "closed": false, "filled": false,
        "stroked": true, "startHead": {"kind": "oval"}, "endHead": {"kind": "triangle", "w": "lg"},
        "startArrowhead": "CircleSolidArrowHead", "endArrowhead": "TriangleArrowHead"});
    let ops = draw(
        &[shape(json!({"items": [line]}))],
        &at(0.0, 0.0),
        &Over::default(),
    );
    let p = props(&ops);
    assert!(p.contains(&("frameStrokeStartArrowhead", &json!("CircleSolidArrowHead"))));
    assert!(p.contains(&("frameStrokeEndArrowhead", &json!("TriangleArrowHead"))));
    let end = p
        .iter()
        .find(|(p, _)| *p == "frameStrokeEndOfficeHead")
        .unwrap()
        .1;
    let end: Value = serde_json::from_str(end.as_str().unwrap()).unwrap();
    assert_eq!(end, json!({"kind": "triangle", "w": "lg"}));
}

#[test]
fn a_shape_the_workbook_did_not_change_is_left_alone() {
    let new = Over {
        sheet: Some(0),
        ..Over::default()
    };
    let ops = draw(&[shape(json!({}))], &at(0.0, 0.0), &new);
    let meta = args(&ops, "setPluginMetadata")[0];
    assert_eq!(meta["key"], BINDING_KEY);
    let stamp = Stamp::parse(meta["value"].as_str().unwrap()).unwrap();
    assert_eq!(
        (stamp.item, stamp.sheet, stamp.table.as_deref()),
        (0, Some(0), None)
    );

    let placed = |hash: &str, table: Option<&str>| {
        vec![PlacedShape {
            id: stamp.id.clone(),
            hash: hash.into(),
            workbook: None,
            table: table.map(Into::into),
            items: vec![serde_json::from_value(json!({"kind": "polygon", "id": "u9"})).unwrap()],
        }]
    };
    let again = |placed: &[PlacedShape], shapes: &[Value]| {
        draw(
            shapes,
            &at(0.0, 0.0),
            &Over {
                placed,
                table: Some("tf1"),
                sheet: Some(0),
                workbook: None,
            },
        )
    };
    let same = [shape(json!({}))];
    assert!(again(&placed(&stamp.hash, Some("tf1")), &same).is_empty());
    // Drawn before its table had an id: only the stamp is completed.
    let ops = again(&placed(&stamp.hash, None), &same);
    assert_eq!(ops.len(), 1);
    let named = Stamp::parse(ops[0]["args"]["value"].as_str().unwrap()).unwrap();
    assert_eq!(named.table.as_deref(), Some("tf1"));
    // Changed in the workbook: drawn again. Gone from it: removed.
    let ops = again(&placed("old", Some("tf1")), &same);
    assert_eq!(args(&ops, "deleteFrame")[0]["frameId"], "u9");
    assert_eq!(args(&ops, "insertPath").len(), 1);
    let ops = again(&placed(&stamp.hash, Some("tf1")), &[]);
    assert_eq!((ops.len(), &ops[0]["args"]["frameId"]), (1, &json!("u9")));
}

#[test]
fn a_tables_shapes_are_found_by_their_stamps() {
    let item = |el: &str, id: &str, item: usize, sheet: u16, table: Option<&str>| StampedItem {
        element: serde_json::from_value(json!({"kind": "polygon", "id": el})).unwrap(),
        value: Stamp {
            id: id.into(),
            item,
            hash: "h".into(),
            sheet: Some(sheet),
            workbook: None,
            table: table.map(Into::into),
        }
        .value(),
    };
    let binding = StampedItem {
        element: serde_json::from_value(json!({"kind": "textFrame", "id": "tf1"})).unwrap(),
        value: r#"{"v":2,"data":{}}"#.into(),
    };
    let items = [
        item("a1", "s1", 1, 0, Some("tf1")),
        item("a0", "s1", 0, 0, Some("tf1")),
        item("b0", "s2", 0, 0, None),
        item("c0", "s3", 0, 0, Some("tf2")),
        item("d0", "s4", 0, 1, None),
        binding,
    ];
    let found = placed_shapes(&items, "tf1", Some(0));
    let ids: Vec<_> = found.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(ids, ["s1", "s2"]);
    let of: Vec<_> = found[0]
        .items
        .iter()
        .map(|e| serde_json::to_value(e).unwrap()["id"].clone())
        .collect();
    assert_eq!(of, ["a0", "a1"]);
    assert_eq!(
        (found[0].table.as_deref(), found[1].table.as_deref()),
        (Some("tf1"), None)
    );
}

#[test]
fn a_shapes_live_preset_is_written_to_the_workbook() {
    let stamp = |item| Stamp {
        id: "d#3".into(),
        item,
        hash: "h".into(),
        sheet: None,
        workbook: None,
        table: None,
    };
    let preset = r#"{"name":"roundRect","adjusts":[["adj","val 40000"]],"frame":[0,0,10,10]}"#;
    let write = preset_write(&stamp(0), preset).unwrap();
    assert_eq!(
        (write.id.as_str(), write.name.as_str()),
        ("d#3", "roundRect")
    );
    assert_eq!(
        write.adjusts,
        [("adj".to_string(), "val 40000".to_string())]
    );
    // A path reshaped by hand has no preset; a shape's second item asks nothing.
    assert_eq!(preset_write(&stamp(0), ""), None);
    assert_eq!(preset_write(&stamp(1), preset), None);
}
