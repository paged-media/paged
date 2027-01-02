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

//! Sheet ADR 544 — a worksheet as a surface of its own: the frame the engine
//! draws, the window a pointer reads and the one a scroll moves to.
#![allow(non_snake_case)] // `__feat__<id>` test-name links

use paged_view_scene::{Rgba, ViewItem, ViewRect, ViewScene};
use serde_json::{json, Value};
use sheet_file::session::{DocSwatchArg, GridAt, GridSceneOptions, SheetSession, StylePatchArg};
use sheet_grid::{Marks, ViewWindow};

use super::wave6_format::package;

const STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="12"/><name val="Georgia"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf/></cellXfs></styleSheet>"#;

/// Fifty rows of eight numbers: 101 in A1, 102 in B1, 201 in A2. Row 1 and
/// column A are frozen, rows 6 to 9 hidden, B2:C3 is merged.
fn book(view: &str) -> SheetSession {
    let cell = |r: u32, c: u32| {
        let at = format!("{}{r}", sheet_core::col_to_a1(c - 1));
        format!(r#"<c r="{at}"><v>{}</v></c>"#, r * 100 + c)
    };
    let row = |r: u32| {
        let hidden = if (6..=9).contains(&r) {
            r#" hidden="1""#
        } else {
            ""
        };
        let cells: String = (1..=8).map(|c| cell(r, c)).collect();
        format!(r#"<row r="{r}"{hidden}>{cells}</row>"#)
    };
    let rows: String = (1..=50).map(row).collect();
    let body = format!(
        r#"<sheetViews><sheetView{view} workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetData>{rows}</sheetData><mergeCells count="1"><mergeCell ref="B2:C3"/></mergeCells>"#
    );
    SheetSession::load_xlsx(&package("", &body, Some(STYLES))).unwrap()
}

fn window(more: Value) -> ViewWindow {
    let mut window = json!({"firstRow": 1, "firstCol": 1, "widthPt": 300, "heightPt": 200});
    let all = window.as_object_mut().unwrap();
    all.extend(more.as_object().unwrap().clone());
    serde_json::from_value(window).unwrap()
}

fn frame(s: &SheetSession, more: Value) -> ViewScene {
    s.get_grid_view(0, &window(more), &Marks::default())
        .unwrap()
}

fn text(scene: &ViewScene, text: &str) -> Option<ViewRect> {
    scene.items.iter().find_map(|i| match i {
        ViewItem::Text(t) if t.runs[0].text == text => Some(t.rect),
        _ => None,
    })
}

fn at(first_row: u32, first_col: u32, scroll_x: f64, scroll_y: f64) -> GridAt {
    GridAt {
        first_row,
        first_col,
        scroll_x,
        scroll_y,
    }
}

#[test]
fn a_frame_shows_the_window_the_host_names__feat__sheet_grid_surface() {
    let s = book("");
    let scene = frame(&s, json!({}));
    assert_eq!((scene.width, scene.height), (300.0, 200.0));
    // The Normal style's face, for the headings too.
    assert!(scene.faces.iter().all(|f| f.family == "Georgia"));
    let size = scene.items.iter().find_map(|i| match i {
        ViewItem::Text(t) if t.runs[0].text == "101" => Some(t.runs[0].size),
        _ => None,
    });
    assert_eq!(size, Some(12.0));
    let scrolled = frame(&s, json!({"scrollX": 10, "scrollY": 4}));
    let moved = |t: &str| {
        let (a, b) = (text(&scene, t).unwrap(), text(&scrolled, t).unwrap());
        (a.x - b.x, a.y - b.y)
    };
    assert_eq!(moved("101"), (0.0, 0.0), "the corner is frozen");
    assert_eq!(moved("104"), (10.0, 0.0));
    assert_eq!(moved("401"), (0.0, 4.0));
    assert_eq!(moved("404"), (10.0, 4.0));
    let plain = frame(&s, json!({"headings": false, "font": "Inter", "sizePt": 9}));
    assert!(text(&plain, "A").is_none());
    assert!(plain.faces.iter().all(|f| f.family == "Inter"));
    let unknown = s.get_grid_view(7, &window(json!({})), &Marks::default());
    assert!(unknown.is_err());
}

/// A cell that holds its string itself is set in the runs the string has, as
/// one whose string is shared.
#[test]
fn a_cells_own_rich_string_is_set_in_its_runs__feat__sheet_xlsx_shared_strings() {
    let body = r##"<sheetData><row r="1"><c r="B1" s="1" t="inlineStr"><is><r><t xml:space="preserve">Total </t></r><r><rPr><b/><sz val="18"/><color rgb="FFC00000"/><rFont val="Verdana"/></rPr><t>net</t></r><r><t>, or</t></r><r><rPr><i/></rPr><t xml:space="preserve"> gross</t></r></is></c></row></sheetData>"##;
    let font = r#"<font><sz val="20"/><color rgb="FF0000FF"/><name val="Arial"/></font></fonts>"#;
    let styles = STYLES
        .replace("</fonts>", font)
        .replace("</cellXfs>", r#"<xf fontId="1"/></cellXfs>"#);
    let runs = |s: &SheetSession| -> Vec<(String, f32, Rgba, String)> {
        let scene = frame(s, json!({"firstRow": 0, "headings": false}));
        let text = scene.items.iter().find_map(|i| match i {
            ViewItem::Text(t) => Some(t.runs.clone()),
            _ => None,
        });
        let of = |r: &paged_view_scene::TextRun| {
            let face = &scene.faces[usize::from(r.face)];
            (face.family.clone(), r.size, r.color, r.text.clone())
        };
        text.unwrap().iter().map(of).collect()
    };
    let run = |face: &str, size, color, text: &str| {
        (face.to_string(), size, Rgba::rgb(color), text.to_string())
    };
    let mut s = SheetSession::load_xlsx(&package("", body, Some(&styles))).unwrap();
    // The cell's font is the one the text begins in. After that, what a run
    // does not say is the workbook's.
    let want = [
        run("Arial", 20.0, 0x0000FF, "Total "),
        run("Verdana", 18.0, 0xC00000, "net"),
        run("Georgia", 12.0, 0, ", or"),
        run("Georgia", 12.0, 0, " gross"),
    ];
    assert_eq!(runs(&s), want);
    // The file keeps them when something else was changed.
    s.set_cell(0, 4, 4, "x").unwrap();
    let again = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    assert_eq!(runs(&again), want);
    // Another text is plain.
    s.set_cell(0, 0, 1, "Total gross").unwrap();
    assert_eq!(runs(&s).len(), 1);
}

/// The tracks the surface's edge cuts are drawn, however wide they are.
#[test]
fn a_frame_reaches_to_the_edge_of_the_surface__feat__sheet_grid_surface() {
    let mut s = book("");
    s.set_col_width(0, 4, 4, Some(120.0)).unwrap();
    let scene = frame(&s, json!({}));
    let wide = text(&scene, "405").expect("the cut column's text");
    assert!(wide.x < 300.0 && wide.right() > 600.0, "{wide:?}");
    assert!(text(&scene, "406").is_none(), "it is past the edge");
}

/// The grid over a frame of a page shows what the page does: whole tracks,
/// and the colours the document's swatches have now.
#[test]
fn a_frame_of_a_page_shows_whole_tracks_in_the_documents_look__feat__sheet_grid_surface() {
    let mut s = book("");
    let whole = frame(&s, json!({"page": true}));
    let (cut, first) = (text(&frame(&s, json!({})), "405"), text(&whole, "404"));
    assert!(first.is_some());
    assert!(cut.is_some() && text(&whole, "405").is_none());

    let sand = DocSwatchArg {
        id: "Color/Sand".into(),
        model: "rgb".into(),
        fallback_rgb: "#102030".into(),
    };
    let style = StylePatchArg {
        fill_swatch: Some(sand),
        ..StylePatchArg::default()
    };
    s.set_style(0, "D4", style).unwrap();
    let fills = |scene: &ViewScene, color: Rgba| {
        let mut items = scene.items.iter();
        items.any(|i| matches!(i, ViewItem::FillRect(_, c) if *c == color))
    };
    let sand = json!({"look": {"swatches": {"Color/Sand": "#DDCCAA"}}});
    assert!(fills(&frame(&s, json!({})), Rgba::rgb(0x102030)));
    assert!(fills(&frame(&s, sand), Rgba::rgb(0xDDCCAA)));
}

#[test]
fn the_sheet_says_whether_its_gridlines_show__feat__sheet_grid_surface() {
    let grid = Rgba::rgb(0xD4D4D4);
    let lines = |s: &SheetSession, more: Value| {
        let scene = frame(s, more);
        let mut items = scene.items.iter();
        items.any(|i| matches!(i, ViewItem::Rules(_, s) if s.color == grid))
    };
    let (with, without) = (book(""), book(r#" showGridLines="0""#));
    assert!(lines(&with, json!({})) && !lines(&without, json!({})));
    assert!(!lines(&with, json!({"gridlines": false})));
    assert!(lines(&without, json!({"gridlines": true})));
}

#[test]
fn a_scrolled_scene_says_where_what_shows_is__feat__sheet_grid_surface() {
    let s = book("");
    let scene = |scroll: (f64, f64), cells: bool| {
        let opts = GridSceneOptions {
            scroll_x: Some(scroll.0),
            scroll_y: Some(scroll.1),
            cells: Some(cells),
            ..Default::default()
        };
        s.get_grid_scene(0, 1, 1, 300.0, 200.0, opts).unwrap()
    };
    let (still, moved) = (scene((0.0, 0.0), true), scene((10.0, 4.0), true));
    let boxed = |g: &sheet_grid::GridScene, r, c| g.viewport.cell_box(r, c).unwrap();
    let col = boxed(&still, 3, 0).2;
    assert_eq!(boxed(&moved, 0, 0), boxed(&still, 0, 0), "the corner");
    // The first track after the frozen ones is cut, the next ones move.
    assert_eq!(boxed(&moved, 3, 1), (col, 41.0, col - 10.0, 15.0));
    assert_eq!(boxed(&moved, 1, 3), (3.0 * col - 10.0, 15.0, col, 11.0));
    let merge = &moved.merges[0];
    assert_eq!(
        (merge.x, merge.y, merge.w, merge.h),
        (col, 15.0, 2.0 * col - 10.0, 26.0)
    );
    // A view draws the same cells where the scene says they are.
    let drawn = text(&frame(&s, json!({"scrollX": 10, "scrollY": 4})), "404").unwrap();
    let said = boxed(&moved, 3, 3);
    assert_eq!(
        (drawn.x - 26.0 - 2.25, drawn.y - 16.0),
        (said.0 as f32, said.1 as f32)
    );

    // Without cells it says the same of the window and lowers none.
    let bare = scene((10.0, 4.0), false);
    assert_eq!(bare.viewport, moved.viewport);
    assert_eq!(bare.freeze, moved.freeze);
    let b = &bare.merges[0];
    assert_eq!((b.x, b.y, b.w, b.h), (merge.x, merge.y, merge.w, merge.h));
    assert!(bare.cells.is_empty() && b.text.is_empty());
}

#[test]
fn a_window_scrolls_by_points__feat__sheet_grid_surface() {
    let mut s = book("");
    let scroll =
        |s: &SheetSession, from: GridAt, dx: f64, dy: f64| s.scroll_grid(0, from, dx, dy).unwrap();
    assert_eq!(
        scroll(&s, at(1, 1, 0.0, 0.0), 5.0, 20.0),
        at(2, 1, 5.0, 5.0)
    );
    // Rows 6 to 9 are hidden.
    assert_eq!(
        scroll(&s, at(4, 1, 0.0, 0.0), 0.0, 16.0),
        at(9, 1, 0.0, 1.0)
    );
    assert_eq!(
        scroll(&s, at(9, 3, 2.0, 1.0), -1e9, -1e9),
        at(1, 1, 0.0, 0.0)
    );
    let end = scroll(&s, at(9, 3, 2.0, 1.0), 1e9, 1e9);
    assert_eq!(end, at(1_048_575, 16_383, 0.0, 0.0));
    let far = scroll(&s, at(1, 1, 0.0, 0.0), 0.0, 1_500_000.0);
    assert_eq!(far, at(100_005, 1, 0.0, 0.0));
    // A row that gets another height counts from then on.
    s.set_row_height(0, 1, 1, Some(40.0)).unwrap();
    assert_eq!(
        scroll(&s, at(1, 1, 0.0, 0.0), 0.0, 20.0),
        at(1, 1, 0.0, 20.0)
    );
    assert!(s.scroll_grid(7, at(0, 0, 0.0, 0.0), 0.0, 0.0).is_err());
}

/// With `cut` a pointer reads the tracks a frame draws.
#[test]
fn a_scene_lists_the_tracks_its_box_cuts_when_asked__feat__sheet_grid_surface() {
    let s = book("");
    let tracks = |cut: bool, scroll: f64| {
        let opts = GridSceneOptions {
            cut: Some(cut),
            scroll_x: Some(scroll),
            scroll_y: Some(scroll),
            ..Default::default()
        };
        s.get_grid_scene(0, 1, 1, 300.0, 200.0, opts).unwrap()
    };
    let (whole, cut) = (tracks(false, 4.0).viewport, tracks(true, 4.0).viewport);
    assert_eq!(cut.cols, whole.cols + 1);
    assert_eq!(cut.rows, whole.rows + 1);
    assert_eq!(whole.partial_col, cut.col_indices.last().copied());
    assert_eq!((cut.partial_row, cut.partial_col), (None, None));
    // The last ones in their full size, past the box.
    let n = cut.cols as usize;
    assert!(cut.x_offsets[n] > 300.0 && cut.x_offsets[n - 1] < 300.0);
    let width = cut.x_offsets[n] - cut.x_offsets[n - 1];
    assert_eq!(width, cut.x_offsets[1]);
    // The cells of the cut column are there, as the frame draws them.
    let scene = tracks(true, 4.0);
    let last = *cut.col_indices.last().unwrap();
    assert!(scene.cells.iter().any(|c| c.col == last));
}

#[test]
fn a_frame_on_whole_pixels_shows_the_same_cells__feat__sheet_grid_surface() {
    let s = book("");
    // 125 % on a screen of two pixels a point.
    let at = json!({"firstRow": 3, "scrollX": 10.3, "scrollY": 4.7, "scale": 10.0 / 3.0});
    let mut plain = at.clone();
    plain.as_object_mut().unwrap().remove("scale");
    let (sharp, plain) = (frame(&s, at), frame(&s, plain));
    assert_eq!(sharp.items.len(), plain.items.len());
    for (a, b) in sharp.items.iter().zip(&plain.items) {
        if let (ViewItem::Text(a), ViewItem::Text(b)) = (a, b) {
            assert_eq!(a.runs, b.runs);
            assert!(
                (a.rect.x - b.rect.x).abs() < 0.5,
                "{:?} {:?}",
                a.rect,
                b.rect
            );
            assert!((a.rect.y - b.rect.y).abs() < 0.5);
        }
    }
}
