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

//! The grid scene against small models.

use super::*;
use sheet_core::{Cell, CellStyle};
use sheet_lower::condfmt;
use std::time::Instant;

fn num(n: f64) -> Cell {
    Cell {
        value: CellValue::Number(n),
        ..Default::default()
    }
}

fn text(s: &str) -> Cell {
    Cell {
        value: CellValue::from(s),
        ..Default::default()
    }
}

/// A one-sheet model with the given `(row, col, cell)` seeds.
fn model_with(cells: &[(u32, u32, Cell)]) -> (SheetModel, SheetId) {
    let mut m = SheetModel::new();
    let s = m.add_sheet("Sheet1");
    let ws = m.sheet_mut(s).unwrap();
    for (r, c, cell) in cells {
        ws.set_cell(*r, *c, cell.clone());
    }
    (m, s)
}

#[test]
fn sheet_grid_scene_windowing_touches_only_viewport_on_sparse_million_rows() {
    // A sparse 1M-row sheet: one cell in the viewport, a handful FAR
    // outside it. Windowing must materialize only the in-viewport cell,
    // and do so fast (no O(sheet) scan).
    let mut m = SheetModel::new();
    let s = m.add_sheet("Big");
    {
        let ws = m.sheet_mut(s).unwrap();
        ws.set_cell(0, 0, num(1.0)); // in viewport
        ws.set_cell(5, 1, num(2.0)); // in viewport (small window below)
                                     // Far away — must NOT be materialized.
        ws.set_cell(500_000, 0, num(9.0));
        ws.set_cell(1_000_000, 50, text("far"));
        ws.set_cell(900_000, 5, num(7.0));
    }

    let start = Instant::now();
    // A small viewport: ~3 default cols wide, ~6 default rows tall.
    let scene = grid_scene(&m, s, 0, 0, 140.0, 95.0, &GridOptions::default());
    let elapsed = start.elapsed();

    // Only the two in-window populated cells are materialized.
    assert_eq!(scene.cells.len(), 2, "windowing must skip far-away cells");
    let coords: Vec<(u32, u32)> = scene.cells.iter().map(|c| (c.row, c.col)).collect();
    assert!(coords.contains(&(0, 0)));
    assert!(coords.contains(&(5, 1)));
    // Timing sanity: a windowed query over a 5-cell sparse map is
    // sub-millisecond; generously bound it so CI noise never flakes.
    assert!(
        elapsed.as_millis() < 50,
        "windowing should be fast, took {elapsed:?}"
    );
}

#[test]
fn sheet_grid_scene_offsets_are_cumulative_with_trailing_edge() {
    let (m, s) = model_with(&[]);
    // Default cols (44.2575 pt) and rows (15 pt).
    let scene = grid_scene(&m, s, 0, 0, 100.0, 35.0, &GridOptions::default());
    let vp = &scene.viewport;
    // x_offsets carries cols+1 entries, cumulative from 0.
    assert_eq!(vp.x_offsets.len() as u32, vp.cols + 1);
    assert_eq!(vp.y_offsets.len() as u32, vp.rows + 1);
    assert_eq!(vp.x_offsets[0], 0.0);
    assert_eq!(vp.y_offsets[0], 0.0);
    for w in vp.x_offsets.windows(2) {
        assert!(w[1] > w[0], "x offsets strictly increasing");
    }
    // 100pt / 44.2575 ≈ 2 cols fit (the 3rd would overflow).
    assert_eq!(vp.cols, 2);
    // 35pt / 15 ≈ 2 rows fit.
    assert_eq!(vp.rows, 2);
    // Trailing x edge equals the summed widths.
    let last = *vp.x_offsets.last().unwrap();
    assert!((last - 2.0 * 44.2575).abs() < 1e-9);
}

#[test]
fn sheet_grid_scene_formatted_text_matches_lower() {
    // The grid cell text must equal what sheet-format/the page lowering
    // produces for the same value+format (spec §8.3 parity).
    let mut m = SheetModel::new();
    let s = m.add_sheet("Sheet1");
    let fmt = m.styles.intern_num_fmt("0.00");
    let style = m.styles.intern_style(CellStyle {
        num_fmt: fmt,
        ..Default::default()
    });
    m.sheet_mut(s).unwrap().set_cell(
        0,
        0,
        Cell {
            value: CellValue::Number(3.5),
            style,
            ..Default::default()
        },
    );
    let scene = grid_scene(&m, s, 0, 0, 200.0, 60.0, &GridOptions::default());
    let cell = scene
        .cells
        .iter()
        .find(|c| c.row == 0 && c.col == 0)
        .unwrap();
    assert_eq!(cell.text, "3.50");
    assert_eq!(cell.align, Align::Right);

    // Cross-check against the page lowering for the identical model/cell.
    let lc = sheet_lower::lower_range(
        &m,
        s,
        sheet_lower::CellRange {
            r0: 0,
            c0: 0,
            r1: 0,
            c1: 0,
        },
        &sheet_lower::ViewOptions::default(),
    );
    assert_eq!(cell.text, lc.rows[0].cells[0].text);
    assert_eq!(cell.align, lc.rows[0].cells[0].align);
}

#[test]
fn sheet_grid_scene_offsets_first_col_scroll_origin() {
    // Scrolling right: the viewport starts at first_col, offsets local.
    let (m, s) = model_with(&[(0, 5, num(5.0))]);
    let scene = grid_scene(&m, s, 0, 5, 200.0, 30.0, &GridOptions::default());
    assert_eq!(scene.viewport.first_col, 5);
    assert_eq!(scene.viewport.x_offsets[0], 0.0); // viewport-local
                                                  // The seeded cell at (0,5) is visible.
    assert!(scene.cells.iter().any(|c| c.row == 0 && c.col == 5));
}

#[test]
fn sheet_grid_scene_selection_is_none_in_phase_a() {
    let (m, s) = model_with(&[]);
    let scene = grid_scene(&m, s, 0, 0, 100.0, 30.0, &GridOptions::default());
    assert!(scene.selection.is_none());
    assert_eq!(scene.styles, vec![LoweredStyle::default_key0()]);
}

#[test]
fn sheet_grid_scene_gridlines_toggle() {
    let (m, s) = model_with(&[]);
    let on = grid_scene(&m, s, 0, 0, 100.0, 35.0, &GridOptions::default());
    assert!(!on.gridlines.h.is_empty());
    assert!(!on.gridlines.v.is_empty());
    let off = grid_scene(
        &m,
        s,
        0,
        0,
        100.0,
        35.0,
        &GridOptions {
            include_gridlines: false,
            ..GridOptions::default()
        },
    );
    assert!(off.gridlines.h.is_empty());
    assert!(off.gridlines.v.is_empty());
}

#[test]
fn sheet_grid_scene_unknown_sheet_is_shaped_empty() {
    let (m, _s) = model_with(&[]);
    let scene = grid_scene(&m, 99, 0, 0, 100.0, 35.0, &GridOptions::default());
    // Geometry still derives from the bounds; no cells crash.
    assert!(scene.cells.is_empty());
    assert!(scene.viewport.cols >= 1);
    assert!(scene.viewport.rows >= 1);
}

#[test]
fn sheet_grid_scene_freeze_panes_band_geometry() {
    // Frozen 1 col + 2 rows: the scene carries the split + the band pt
    // extents (summed from the sheet origin, independent of scroll).
    let (m, s) = model_with(&[]);
    let scene = grid_scene(
        &m,
        s,
        0,
        0,
        200.0,
        90.0,
        &GridOptions {
            include_gridlines: true,
            freeze_rows: 2,
            freeze_cols: 1,
        },
    );
    let fz = scene.freeze.expect("freeze present");
    assert_eq!(fz.rows, 2);
    assert_eq!(fz.cols, 1);
    // 1 default col = 44.2575 pt; 2 default rows = 30 pt.
    assert!((fz.frozen_width_pt - 44.2575).abs() < 1e-9);
    assert!((fz.frozen_height_pt - 30.0).abs() < 1e-9);
}

#[test]
fn sheet_grid_scene_freeze_none_when_no_split() {
    let (m, s) = model_with(&[]);
    let scene = grid_scene(&m, s, 0, 0, 200.0, 90.0, &GridOptions::default());
    assert!(scene.freeze.is_none());
    // The wire omits `freeze` only as null (the field is always present).
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"freeze\":null"));
}

#[test]
fn sheet_grid_scene_freeze_band_uses_explicit_widths() {
    // Explicit col width / row height feed the frozen band extents.
    let mut m = SheetModel::new();
    let s = m.add_sheet("Sheet1");
    {
        let ws = m.sheet_mut(s).unwrap();
        ws.col_widths.insert(0, 10.0); // 10 ch → 52.5 pt
        ws.row_heights.insert(0, 30.0); // pt
    }
    let scene = grid_scene(
        &m,
        s,
        0,
        0,
        300.0,
        120.0,
        &GridOptions {
            include_gridlines: true,
            freeze_rows: 1,
            freeze_cols: 1,
        },
    );
    let fz = scene.freeze.unwrap();
    assert!((fz.frozen_width_pt - 52.5).abs() < 1e-9);
    assert!((fz.frozen_height_pt - 30.0).abs() < 1e-9);
}

#[test]
fn sheet_grid_scene_comment_markers_visible_only() {
    // Two commented cells: one in the window, one far below. Only the
    // in-window one yields a marker, anchored at the cell's top-right corner.
    let (m, s) = model_with(&[(0, 0, num(1.0))]);
    let scene = grid_scene_with_comments(
        &m,
        s,
        0,
        0,
        200.0,
        90.0,
        &GridOptions::default(),
        &[(0, 0), (500_000, 3)],
    );
    assert_eq!(scene.comments.len(), 1, "only the visible comment marks");
    let mk = &scene.comments[0];
    assert_eq!((mk.row, mk.col), (0, 0));
    // Top-right corner of A1: x = col 0 right edge (44.2575), y = row 0 top (0).
    assert!((mk.x - 44.2575).abs() < 1e-9);
    assert!((mk.y - 0.0).abs() < 1e-9);
}

#[test]
fn sheet_grid_scene_no_comments_when_none_supplied() {
    let (m, s) = model_with(&[]);
    let scene = grid_scene(&m, s, 0, 0, 200.0, 90.0, &GridOptions::default());
    assert!(scene.comments.is_empty());
    // The wire shape carries the (empty) comments array.
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"comments\":[]"));
}

#[test]
fn sheet_grid_scene_camelcase_wire_shape() {
    let (m, s) = model_with(&[(0, 0, num(1.0))]);
    let scene = grid_scene(&m, s, 0, 0, 100.0, 30.0, &GridOptions::default());
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"firstRow\""));
    assert!(json.contains("\"xOffsets\""));
    assert!(json.contains("\"styleKey\""));
    assert!(!json.contains("first_row"));
    assert!(!json.contains("x_offsets"));
}

/// A data-bar cf model over A1:A5 (derived [10,90] domain) yields one
/// `GridDataBar` per visible numeric cell, with `(value-lo)/(hi-lo)` clamped
/// fractions and the rule colour — the same proportion math the page lowering
/// uses. Geometry is viewport-local + inside the cell box.
fn databar_cf(range: (u32, u32, u32, u32), rgb: (u8, u8, u8)) -> SheetCondFmt {
    SheetCondFmt {
        tables: Vec::new(),
        blocks: vec![condfmt::CfBlock {
            ranges: vec![range],
            rules: vec![condfmt::CfRule {
                kind: condfmt::CfRuleKind::DataBar(condfmt::DataBar {
                    min: None,
                    max: None,
                    rgb,
                }),
                priority: 1,
                dxf: sheet_lower::VisualAttrs::default(),
            }],
        }],
    }
}

#[test]
fn sheet_grid_scene_databars_proportional_per_visible_cell() {
    // A1:A5 = 10,40,70,20,90 → domain [10,90]. Fractions: 0, 0.375, 0.75,
    // 0.125, 1.0.
    let (m, s) = model_with(&[
        (0, 0, num(10.0)),
        (1, 0, num(40.0)),
        (2, 0, num(70.0)),
        (3, 0, num(20.0)),
        (4, 0, num(90.0)),
    ]);
    let cf = databar_cf((0, 0, 4, 0), (0x63, 0x8E, 0xC6));
    let scene = grid_scene_with_cf(&m, s, 0, 0, 300.0, 200.0, &GridOptions::default(), &[], &cf);
    assert_eq!(scene.databars.len(), 5, "one bar per A-column numeric cell");
    let frac = |row: u32| {
        scene
            .databars
            .iter()
            .find(|b| b.row == row && b.col == 0)
            .unwrap()
            .fill_fraction
    };
    assert!((frac(0) - 0.0).abs() < 1e-9);
    assert!((frac(1) - 0.375).abs() < 1e-9);
    assert!((frac(2) - 0.75).abs() < 1e-9);
    assert!((frac(4) - 1.0).abs() < 1e-9);
    // Geometry: inset, positive height, width never exceeds the cell, and the
    // colour is the rule colour. Cell A3's bar starts at its row's top edge.
    let cell_w = 44.2575_f64; // one default column
    for b in &scene.databars {
        assert_eq!(b.fill, "#638EC6");
        assert!(b.h > 0.0);
        assert!(b.w <= cell_w);
        assert!(b.x >= 0.0 && b.y >= 0.0);
    }
    let b2 = scene.databars.iter().find(|b| b.row == 2).unwrap();
    // A3 top edge = 2 default rows down = 30 pt; the bar is inset 1.5 pt.
    assert!((b2.y - (30.0 + 1.5)).abs() < 1e-9);
    // The bar width = 0.75 of the inset-available width (cell_w - 2*1.5).
    assert!((b2.w - 0.75 * (cell_w - 3.0)).abs() < 1e-9);
}

#[test]
fn sheet_grid_scene_databars_windowed_and_numeric_only() {
    // A far-below numeric cell (still in the cf range) must NOT bar — only
    // visible cells materialize. A text cell never bars.
    let (m, s) = model_with(&[
        (0, 0, num(10.0)),
        (1, 0, text("hi")),      // non-numeric → no bar
        (900_000, 0, num(90.0)), // far below the window → not visible
    ]);
    let cf = databar_cf((0, 0, 900_000, 0), (1, 2, 3));
    let scene = grid_scene_with_cf(&m, s, 0, 0, 120.0, 45.0, &GridOptions::default(), &[], &cf);
    // Only the visible numeric A1 bars.
    assert_eq!(scene.databars.len(), 1);
    assert_eq!((scene.databars[0].row, scene.databars[0].col), (0, 0));
}

#[test]
fn sheet_grid_scene_no_databars_when_cf_empty() {
    let (m, s) = model_with(&[(0, 0, num(5.0))]);
    let scene = grid_scene(&m, s, 0, 0, 200.0, 90.0, &GridOptions::default());
    assert!(scene.databars.is_empty());
    // The wire shape always carries the (empty) databars array.
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"databars\":[]"));
}

#[test]
fn sheet_grid_scene_databar_camelcase_wire_shape() {
    let (m, s) = model_with(&[(0, 0, num(50.0)), (1, 0, num(100.0))]);
    let cf = databar_cf((0, 0, 1, 0), (0x12, 0x34, 0x56));
    let scene = grid_scene_with_cf(&m, s, 0, 0, 200.0, 90.0, &GridOptions::default(), &[], &cf);
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"databars\""));
    assert!(json.contains("\"fillFraction\""));
    assert!(json.contains("\"fill\":\"#123456\""));
    assert!(!json.contains("fill_fraction"));
}

// ---- frame_window (ADR 510) ----

fn spec(top_row: u32, left_col: u32, w: f64, h: f64) -> FrameWindowSpec {
    FrameWindowSpec {
        top_row,
        left_col,
        width_pt: w,
        height_pt: h,
        freeze_rows: 0,
        freeze_cols: 0,
    }
}

#[test]
fn sheet_frame_window_lists_whole_tracks_and_names_the_partial_one() {
    let (m, s) = model_with(&[]);
    let w = frame_window(&m, s, &spec(0, 0, 200.0, 60.0));
    // Default column 8.43 chars x 5.25 pt = 44.2575 pt: four fit in 200.
    assert_eq!(w.cols, vec![0, 1, 2, 3]);
    assert_eq!(w.partial_col, Some(4));
    // Default row 15 pt: exactly four fit in 60, nothing partial.
    assert_eq!(w.rows, vec![0, 1, 2, 3]);
    assert_eq!(w.partial_row, None);
    assert!((w.width_pt - 4.0 * 44.2575).abs() < 1e-9);
    assert_eq!(w.height_pt, 60.0);
    assert_eq!((w.frozen_rows, w.frozen_cols), (0, 0));
}

#[test]
#[allow(non_snake_case)]
fn sheet_frame_window_skips_hidden_columns__feat__sheet_grid_inframe() {
    let mut m = SheetModel::new();
    let s = m.add_sheet("S");
    m.sheet_mut(s).unwrap().col_meta.push(sheet_core::ColMeta {
        min: 1,
        max: 2,
        hidden: true,
        ..Default::default()
    });
    let w = frame_window(
        &m,
        s,
        &FrameWindowSpec {
            top_row: 0,
            left_col: 0,
            width_pt: 200.0,
            height_pt: 30.0,
            freeze_rows: 0,
            freeze_cols: 0,
        },
    );
    assert_eq!(&w.cols[..3], &[0, 3, 4]);
}

#[test]
fn sheet_frame_window_starts_at_the_top_left_cell_and_skips_hidden_rows() {
    let (mut m, s) = model_with(&[]);
    {
        let ws = m.sheet_mut(s).unwrap();
        ws.hidden_rows.insert(11);
        ws.filtered_rows.insert(12);
        ws.row_heights.insert(13, 30.0);
    }
    let w = frame_window(&m, s, &spec(10, 2, 100.0, 61.0));
    assert_eq!(w.rows, vec![10, 13, 14]);
    assert_eq!(w.row_heights_pt, vec![15.0, 30.0, 15.0]);
    assert_eq!(w.partial_row, Some(15));
    assert_eq!(w.cols, vec![2, 3]);
}

#[test]
fn sheet_frame_window_pins_the_frozen_band_above_the_scrolled_body() {
    let (m, s) = model_with(&[]);
    let mut sp = spec(40, 7, 200.0, 75.0);
    sp.freeze_rows = 2;
    sp.freeze_cols = 1;
    let w = frame_window(&m, s, &sp);
    assert_eq!(w.rows, vec![0, 1, 40, 41, 42]);
    assert_eq!(w.frozen_rows, 2);
    assert_eq!(w.cols, vec![0, 7, 8, 9]);
    assert_eq!(w.frozen_cols, 1);
    // A top-left inside the frozen band starts the body right after it.
    let w = frame_window(
        &m,
        s,
        &FrameWindowSpec {
            top_row: 0,
            left_col: 0,
            ..sp
        },
    );
    assert_eq!(w.rows, vec![0, 1, 2, 3, 4]);
    assert_eq!(w.cols, vec![0, 1, 2, 3]);
}

#[test]
fn sheet_frame_window_always_shows_one_body_track() {
    let (mut m, s) = model_with(&[]);
    m.sheet_mut(s).unwrap().col_widths.insert(0, 100.0);
    let w = frame_window(&m, s, &spec(0, 0, 50.0, 5.0));
    assert_eq!(w.cols, vec![0]);
    assert_eq!(w.rows, vec![0]);
    assert_eq!(w.partial_col, None);
}

#[test]
fn sheet_frame_window_agrees_with_the_grid_viewport() {
    let (mut m, s) = model_with(&[]);
    {
        let ws = m.sheet_mut(s).unwrap();
        ws.col_widths.insert(3, 20.0);
        ws.col_widths.insert(5, 4.0);
        ws.row_heights.insert(2, 40.0);
    }
    for (r0, c0, w, h) in [
        (0, 0, 300.0, 200.0),
        (1, 2, 123.4, 99.9),
        (5, 4, 1000.0, 20.0),
    ] {
        let fw = frame_window(&m, s, &spec(r0, c0, w, h));
        let scene = grid_scene(&m, s, r0, c0, w, h, &GridOptions::default());
        let vp = &scene.viewport;
        assert_eq!(
            fw.rows,
            (vp.first_row..vp.first_row + vp.rows).collect::<Vec<_>>()
        );
        assert_eq!(
            fw.cols,
            (vp.first_col..vp.first_col + vp.cols).collect::<Vec<_>>()
        );
        assert!((fw.width_pt - vp.x_offsets[vp.cols as usize]).abs() < 1e-9);
        assert!((fw.height_pt - vp.y_offsets[vp.rows as usize]).abs() < 1e-9);
    }
}

#[test]
fn sheet_frame_window_serializes_camel_case() {
    let (m, s) = model_with(&[]);
    let json = serde_json::to_string(&frame_window(&m, s, &spec(0, 0, 50.0, 20.0))).unwrap();
    assert!(json.contains("\"colWidthsPt\"") && json.contains("\"partialRow\""));
    let back: FrameWindowSpec =
        serde_json::from_str(r#"{"topRow":3,"leftCol":1,"widthPt":10,"heightPt":20}"#).unwrap();
    assert_eq!(
        back,
        FrameWindowSpec {
            top_row: 3,
            left_col: 1,
            width_pt: 10.0,
            height_pt: 20.0,
            freeze_rows: 0,
            freeze_cols: 0
        }
    );
}

// ---- the scene on the frame window (ADR 510, P2) ----

use sheet_core::{CellRef, RangeRef, StyleId};
use sheet_lower::VisualAttrs;

fn merge(ws: &mut sheet_core::Worksheet, r0: u32, c0: u32, r1: u32, c1: u32) {
    let at = |row, col| CellRef {
        sheet: 0,
        row,
        col,
        row_abs: false,
        col_abs: false,
    };
    ws.merges.push(RangeRef {
        start: at(r0, c0),
        end: at(r1, c1),
    });
}

fn styled(n: f64, style: u32) -> Cell {
    Cell {
        value: CellValue::Number(n),
        style: StyleId(style),
        ..Default::default()
    }
}

/// A visual source keyed by `StyleId`: 1 = bold red fill, 2 = italic
/// wrap top, 3 = a bottom border, 4 = the same look as 1 (dedups).
fn visual(id: StyleId) -> Option<VisualAttrs> {
    match id.0 {
        1 | 4 => Some(VisualAttrs {
            bold: true,
            fill_rgb: Some("#FF0000".into()),
            ..Default::default()
        }),
        2 => Some(VisualAttrs {
            italic: true,
            wrap: true,
            v_align: Some("top".into()),
            font_name: Some("Georgia".into()),
            font_size_pt: Some(14.0),
            ..Default::default()
        }),
        3 => Some(VisualAttrs {
            border_bottom: true,
            border_lines: sheet_lower::BorderLines {
                bottom: Some(sheet_lower::BorderLine {
                    style: "thin".into(),
                    weight_pt: 0.75,
                    rgb: Some("#000000".into()),
                    swatch: None,
                }),
                ..Default::default()
            },
            ..Default::default()
        }),
        _ => None,
    }
}

fn wspec(top_row: u32, left_col: u32, w: f64, h: f64, fr: u32, fc: u32) -> FrameWindowSpec {
    FrameWindowSpec {
        top_row,
        left_col,
        width_pt: w,
        height_pt: h,
        freeze_rows: fr,
        freeze_cols: fc,
    }
}

fn styled_scene(m: &SheetModel, s: SheetId, sp: &FrameWindowSpec) -> GridScene {
    grid_scene_styled(m, s, sp, true, &[], &SheetCondFmt::default(), &visual)
}

#[test]
fn sheet_grid_scene_pins_the_frozen_band_while_the_body_scrolls__feat__sheet_grid_freeze_render() {
    let (m, s) = model_with(&[
        (0, 0, text("corner")),
        (1, 3, num(1.0)),
        (40, 0, text("frozen col")),
        (40, 7, num(7.0)),
        (5, 7, num(5.0)), // scrolled away above the body
    ]);
    let scene = styled_scene(&m, s, &wspec(40, 7, 200.0, 75.0, 2, 1));
    let vp = &scene.viewport;
    assert_eq!(vp.row_indices, vec![0, 1, 40, 41, 42]);
    assert_eq!(vp.col_indices, vec![0, 7, 8, 9]);
    assert_eq!((vp.frozen_rows, vp.frozen_cols), (2, 1));
    assert_eq!((vp.first_row, vp.first_col), (40, 7));
    assert_eq!((vp.rows, vp.cols), (5, 4));
    let at: Vec<(u32, u32)> = scene.cells.iter().map(|c| (c.row, c.col)).collect();
    assert_eq!(at, vec![(0, 0), (40, 0), (40, 7)]);
    let fz = scene.freeze.unwrap();
    assert_eq!((fz.rows, fz.cols), (2, 1));
    assert_eq!(fz.frozen_height_pt, vp.y_offsets[2]);
    assert_eq!(fz.frozen_width_pt, vp.x_offsets[1]);
    assert!((fz.frozen_height_pt - 30.0).abs() < 1e-9);
    // The partial track past the print edge is named, not listed.
    assert_eq!(vp.partial_col, Some(10));
    // Comment markers find their display position through the index arrays.
    let sc = grid_scene_styled(
        &m,
        s,
        &wspec(40, 7, 200.0, 75.0, 2, 1),
        true,
        &[(40, 7), (5, 7)],
        &SheetCondFmt::default(),
        &visual,
    );
    assert_eq!(sc.comments.len(), 1);
    assert_eq!(sc.comments[0].x, vp.x_offsets[2]);
    assert_eq!(sc.comments[0].y, vp.y_offsets[2]);
}

#[test]
fn sheet_grid_scene_skips_hidden_and_filtered_rows__feat__sheet_grid_inframe() {
    let (mut m, s) = model_with(&[
        (0, 0, num(0.0)),
        (1, 0, num(1.0)),
        (2, 0, num(2.0)),
        (3, 0, num(3.0)),
    ]);
    {
        let ws = m.sheet_mut(s).unwrap();
        ws.hidden_rows.insert(1);
        ws.filtered_rows.insert(2);
    }
    let scene = grid_scene(&m, s, 0, 0, 100.0, 45.0, &GridOptions::default());
    assert_eq!(scene.viewport.row_indices, vec![0, 3, 4]);
    let rows: Vec<u32> = scene.cells.iter().map(|c| c.row).collect();
    assert_eq!(rows, vec![0, 3]);
    assert_eq!(scene.gridlines.h.len(), 4);
}

#[test]
fn sheet_grid_scene_skips_hidden_columns__feat__sheet_grid_inframe() {
    let (mut m, s) = model_with(&[(0, 0, text("a")), (0, 1, text("hidden")), (0, 2, text("c"))]);
    m.sheet_mut(s).unwrap().col_meta.push(sheet_core::ColMeta {
        min: 1,
        max: 1,
        hidden: true,
        ..Default::default()
    });
    let scene = grid_scene(&m, s, 0, 0, 100.0, 15.0, &GridOptions::default());
    assert_eq!(scene.viewport.col_indices, vec![0, 2]);
    let cols: Vec<u32> = scene.cells.iter().map(|c| c.col).collect();
    assert_eq!(cols, vec![0, 2]);
    // "a" may overflow over nothing: its neighbour (C) is occupied.
    assert_eq!(scene.cells[0].overflow_to, None);
}

#[test]
fn sheet_grid_scene_resolves_real_styles_and_text_facets__feat__sheet_style_mapping() {
    let (mut m, s) = model_with(&[
        (0, 0, styled(1.0, 1)),
        (0, 1, styled(2.0, 4)),
        (
            1,
            0,
            Cell {
                value: CellValue::from("wrapped"),
                style: StyleId(2),
                ..Default::default()
            },
        ),
        (1, 1, styled(3.0, 0)),
    ]);
    // A styled EMPTY cell still paints (its border).
    m.sheet_mut(s).unwrap().set_cell(
        2,
        0,
        Cell {
            style: StyleId(3),
            ..Default::default()
        },
    );
    let scene = styled_scene(&m, s, &wspec(0, 0, 300.0, 100.0, 0, 0));
    let cell = |r: u32, c: u32| {
        scene
            .cells
            .iter()
            .find(|x| x.row == r && x.col == c)
            .unwrap()
    };
    assert_eq!(cell(0, 0).style_key, 1);
    assert_eq!(cell(0, 1).style_key, 1, "same look → same key");
    assert_eq!(cell(1, 0).style_key, 2);
    assert!(cell(1, 0).wrap);
    assert_eq!(cell(1, 0).v_align.as_deref(), Some("top"));
    assert_eq!(cell(1, 1).style_key, 0);
    assert_eq!(cell(2, 0).style_key, 3);
    assert_eq!(cell(2, 0).text, "");
    let st = &scene.styles;
    assert_eq!(st.len(), 4);
    assert!(st[1].bold && st[1].fill_rgb.as_deref() == Some("#FF0000"));
    assert_eq!(st[2].font_name.as_deref(), Some("Georgia"));
    assert!(st[3].border_lines.bottom.is_some());
}

#[test]
fn sheet_grid_scene_styles_equal_the_page_lowering__feat__sheet_style_mapping() {
    let (mut m, s) = model_with(&[]);
    {
        let ws = m.sheet_mut(s).unwrap();
        for r in 0..12 {
            for c in 0..6 {
                if (r * 7 + c * 3) % 5 != 0 {
                    ws.set_cell(r, c, styled((r * 10 + c) as f64, (r + c) % 5));
                }
            }
        }
        ws.hidden_rows.insert(4);
    }
    let cf = SheetCondFmt {
        tables: Vec::new(),
        blocks: vec![condfmt::CfBlock {
            ranges: vec![(0, 2, 11, 2)],
            rules: vec![condfmt::CfRule {
                kind: condfmt::CfRuleKind::ColorScale(condfmt::ColorScale {
                    stops: vec![
                        condfmt::ScaleStop {
                            value: None,
                            rgb: (255, 255, 255),
                        },
                        condfmt::ScaleStop {
                            value: None,
                            rgb: (0, 128, 0),
                        },
                    ],
                }),
                priority: 1,
                dxf: VisualAttrs::default(),
            }],
        }],
    };
    let sp = wspec(1, 1, 200.0, 120.0, 0, 0);
    let scene = grid_scene_styled(&m, s, &sp, true, &[], &cf, &visual);
    let vp = &scene.viewport;
    let range = sheet_lower::CellRange {
        r0: vp.row_indices[0],
        c0: vp.col_indices[0],
        r1: *vp.row_indices.last().unwrap(),
        c1: *vp.col_indices.last().unwrap(),
    };
    let page = sheet_lower::lower_range_condfmt(
        &m,
        s,
        range,
        &sheet_lower::ViewOptions::default(),
        &visual,
        &cf,
    );
    assert_eq!(scene.styles, page.styles);
    assert_page_parity(&scene, &page);
}

/// Every grid cell has the page cell's text, alignment and style key at
/// the same sheet position (`page` lowers the window's bounding range).
fn assert_page_parity(scene: &GridScene, page: &sheet_lower::LoweredContent) {
    let vp = &scene.viewport;
    let (r0, c0) = (vp.row_indices[0], vp.col_indices[0]);
    for cell in &scene.cells {
        let row = page
            .rows
            .iter()
            .find(|row| row.index == cell.row - r0)
            .expect("row lowered");
        let pc = row
            .cells
            .iter()
            .find(|pc| pc.col == cell.col - c0)
            .expect("column lowered");
        assert_eq!(cell.text, pc.text, "text at {:?}", (cell.row, cell.col));
        assert_eq!(cell.align, pc.align);
        assert_eq!(cell.style_key, pc.style_key);
        assert_eq!(
            scene.styles[cell.style_key as usize],
            page.styles[pc.style_key as usize]
        );
    }
    // And no styled page cell is missing from the grid.
    for row in &page.rows {
        for pc in &row.cells {
            if pc.style_key != 0 || !pc.text.is_empty() {
                let (r, c) = (row.index + r0, pc.col + c0);
                assert!(
                    scene.cells.iter().any(|g| g.row == r && g.col == c),
                    "page cell {r},{c} missing from the grid"
                );
            }
        }
    }
}

#[test]
fn sheet_grid_scene_merges_carry_the_anchor_and_break_gridlines__feat__sheet_grid_inframe() {
    let (mut m, s) = model_with(&[(
        1,
        1,
        Cell {
            value: CellValue::from("Merged"),
            style: StyleId(1),
            ..Default::default()
        },
    )]);
    merge(m.sheet_mut(s).unwrap(), 1, 1, 2, 2);
    let scene = styled_scene(&m, s, &wspec(0, 0, 200.0, 60.0, 0, 0));
    assert!(scene.cells.is_empty(), "the anchor rides on the merge");
    assert_eq!(scene.merges.len(), 1);
    let mg = &scene.merges[0];
    let vp = &scene.viewport;
    assert_eq!((mg.row, mg.col, mg.row_span, mg.col_span), (1, 1, 2, 2));
    assert_eq!((mg.x, mg.y), (vp.x_offsets[1], vp.y_offsets[1]));
    assert_eq!(mg.w, vp.x_offsets[3] - vp.x_offsets[1]);
    assert_eq!(mg.h, 30.0);
    assert_eq!(mg.text, "Merged");
    assert_eq!(mg.style_key, 1);
    // The h rule between rows 1 and 2 (y = 30) is broken around the merge.
    let mid: Vec<&Rule> = scene.gridlines.h.iter().filter(|r| r.at == 30.0).collect();
    assert_eq!(mid.len(), 2);
    assert_eq!(mid[0].to, vp.x_offsets[1]);
    assert_eq!(mid[1].from, vp.x_offsets[3]);
    let vmid: Vec<&Rule> = scene
        .gridlines
        .v
        .iter()
        .filter(|r| r.at == vp.x_offsets[2])
        .collect();
    assert_eq!(vmid.len(), 2);
    // Outer edges stay whole.
    assert_eq!(scene.gridlines.h.iter().filter(|r| r.at == 15.0).count(), 1);
}

#[test]
fn sheet_grid_scene_merge_split_by_the_frozen_band_and_scrolled_anchor__feat__sheet_grid_inframe() {
    let (mut m, s) = model_with(&[(0, 0, text("Title"))]);
    {
        let ws = m.sheet_mut(s).unwrap();
        merge(ws, 0, 0, 0, 5); // across the frozen column split
        merge(ws, 10, 3, 30, 3); // anchor scrolled above the body
        ws.set_cell(10, 3, styled(9.0, 2));
    }
    let scene = styled_scene(&m, s, &wspec(20, 3, 300.0, 120.0, 1, 1));
    let title: Vec<&GridMerge> = scene.merges.iter().filter(|g| g.row == 0).collect();
    assert_eq!(title.len(), 2, "one rect per side of the split");
    assert!(title.iter().all(|g| g.text == "Title"));
    assert_eq!(title[0].x, 0.0);
    assert_eq!(title[1].x, scene.viewport.x_offsets[1]);
    let tall = scene.merges.iter().find(|g| g.row == 10).unwrap();
    assert_eq!(tall.text, "9");
    assert!(scene.styles[tall.style_key as usize].italic);
    assert!(tall.wrap);
    // Its visible part starts at the first body row (row 20).
    assert_eq!(tall.y, scene.viewport.y_offsets[1]);
}

#[test]
fn sheet_grid_scene_text_overflow_hints__feat__sheet_grid_inframe() {
    let right = |s: &str| {
        let mut m = SheetModel::new();
        let style = m.styles.intern_style(CellStyle {
            align: Align::Right,
            ..Default::default()
        });
        (
            Cell {
                value: CellValue::from(s),
                style,
                ..Default::default()
            },
            m,
        )
    };
    let (mut m, s) = model_with(&[
        (0, 0, text("a long label")),
        (0, 3, text("stop")),
        (1, 0, num(123456789.0)), // numbers never overflow
        (2, 0, text("x")),
        (2, 1, text("neighbour")),
        (3, 4, text("last col")),
    ]);
    let (rc, rm) = right("right side");
    m.styles = rm.styles;
    m.sheet_mut(s).unwrap().set_cell(4, 3, rc);
    let scene = grid_scene(&m, s, 0, 0, 230.0, 90.0, &GridOptions::default());
    let ov = |r: u32, c: u32| {
        scene
            .cells
            .iter()
            .find(|x| x.row == r && x.col == c)
            .unwrap()
            .overflow_to
    };
    assert_eq!(scene.viewport.cols, 5);
    assert_eq!(ov(0, 0), Some(2), "spills into B and C, stops before D");
    assert_eq!(ov(0, 3), Some(4), "to the window edge");
    assert_eq!(ov(1, 0), None);
    assert_eq!(ov(2, 0), None, "occupied neighbour");
    assert_eq!(ov(3, 4), None, "already at the edge");
    assert_eq!(ov(4, 3), Some(0), "right-aligned spills left");
    let json = serde_json::to_string(&scene).unwrap();
    assert!(json.contains("\"overflowTo\":2"));
    assert!(json.contains("\"rowIndices\"") && json.contains("\"frozenRows\":0"));
}

/// Work stays O(visible cells): the per-cell styler is asked exactly once
/// per visible populated cell of a 50-column × 200-row window over a
/// large sheet, wherever the window sits.
#[test]
fn sheet_grid_scene_work_is_visible_cells_only__feat__sheet_grid_inframe() {
    use std::cell::Cell as Counter;
    let (mut m, s) = model_with(&[]);
    {
        let ws = m.sheet_mut(s).unwrap();
        for r in 0..3000 {
            for c in 0..80 {
                ws.set_cell(r, c, styled(1.0, 1 + (r + c) % 3));
            }
        }
    }
    // A cf block far away forces the per-cell (uncached) style path.
    let cf = SheetCondFmt {
        tables: Vec::new(),
        blocks: vec![condfmt::CfBlock {
            ranges: vec![(900_000, 0, 900_000, 0)],
            rules: vec![],
        }],
    };
    let calls = Counter::new(0u32);
    let counting = |id: StyleId| {
        calls.set(calls.get() + 1);
        visual(id)
    };
    // 50 default columns × 200 default rows, plus a frozen band.
    let (w, h) = (50.0 * 44.2575 + 1.0, 200.0 * 15.0 + 1.0);
    for (top, left) in [(0, 0), (1400, 20), (2790, 30)] {
        calls.set(0);
        let scene = grid_scene_styled(
            &m,
            s,
            &wspec(top, left, w, h, 2, 1),
            true,
            &[],
            &cf,
            &counting,
        );
        let visible = scene.viewport.rows * scene.viewport.cols;
        assert_eq!(
            scene.cells.len() as u32,
            visible.min(scene.cells.len() as u32)
        );
        assert_eq!(
            calls.get(),
            scene.cells.len() as u32,
            "one style lookup per visible cell"
        );
        assert!(scene.cells.len() <= 200 * 50);
    }
}
