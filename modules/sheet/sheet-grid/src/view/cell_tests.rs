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

//! What a cell's style, its value and its comment draw.

use super::tests::{at, grid, view};
use super::*;
use crate::{grid_scene_in, FrameWindowSpec, SceneSpec, SheetTracks};
use paged_view_scene::{GradientShape, HAlign, TextBox, TooWide};
use sheet_core::{Align, Cell, CellRef, CellStyle, CellValue, RangeRef, SheetModel};
use sheet_lower::{
    condfmt::SheetCondFmt, BorderLine, FillGradient, FillGradientStop, FillPattern, LoweredRun,
    LoweredStyle, NoStyles,
};

/// A frame of a sheet nothing lies on.
fn view_scene(grid: &GridScene, view: &SheetView, marks: &Marks) -> ViewScene {
    super::view_scene(grid, view, marks, &SheetObjects::NONE)
}

/// The view of A1:… with A1, which says 1000, in `style`.
fn styled(style: LoweredStyle) -> ViewScene {
    let mut g = grid(0, (0, 0));
    g.styles.push(LoweredStyle { key: 1, ..style });
    g.cells[0].style_key = 1;
    view_scene(&g, &view((0.0, 0.0)), &Marks::default())
}

fn plain() -> LoweredStyle {
    LoweredStyle::default_key0()
}

fn text<'a>(scene: &'a ViewScene, says: &str) -> Option<&'a TextBox> {
    scene.items.iter().find_map(|i| match i {
        ViewItem::Text(t) if t.runs[0].text == says => Some(t),
        _ => None,
    })
}

/// A scene over `model`, as a surface asks for it.
fn surface(model: &SheetModel, first_col: u32, freeze_cols: u32) -> GridScene {
    let ask = SceneSpec {
        window: FrameWindowSpec {
            top_row: 0,
            left_col: first_col,
            width_pt: 300.0,
            height_pt: 200.0,
            freeze_rows: 0,
            freeze_cols,
        },
        scroll: (0.0, 0.0),
        cut: true,
        cells: true,
        gridlines: true,
    };
    let tracks = SheetTracks::of(model, 0);
    let cf = SheetCondFmt::default();
    grid_scene_in(model, 0, &tracks, &ask, &[], &cf, &NoStyles, None)
}

fn sheet(cells: &[(u32, u32, CellValue)]) -> SheetModel {
    let mut m = SheetModel::new();
    m.add_sheet("S");
    for (row, col, value) in cells {
        let cell = Cell {
            value: value.clone(),
            ..Default::default()
        };
        m.sheet_mut(0).unwrap().set_cell(*row, *col, cell);
    }
    m
}

#[test]
fn a_value_too_wide_for_its_cell_gives_way_by_what_it_is() {
    let mut m = sheet(&[
        (0, 0, CellValue::Number(-1234.5)),
        (1, 0, CellValue::Number(0.5)),
        (2, 0, CellValue::Bool(true)),
        (3, 0, CellValue::Text("text".into())),
    ]);
    let num_fmt = m.styles.intern_num_fmt("0.00%");
    let percent = m.styles.intern_style(CellStyle {
        num_fmt,
        ..Default::default()
    });
    let ws = m.sheet_mut(0).unwrap();
    ws.cells.get_mut(&(1, 0)).unwrap().style = percent;
    let scene = view_scene(&surface(&m, 0, 0), &view((0.0, 0.0)), &Marks::default());
    let way = |says: &str| text(&scene, says).expect(says).too_wide;
    assert_eq!(way("-1234.5"), TooWide::Number { start: 1, end: 7 });
    assert_eq!(way("50.00%"), TooWide::Hashes);
    assert_eq!(way("TRUE"), TooWide::Hashes);
    assert_eq!(way("text"), TooWide::Clip);
}

#[test]
fn a_style_shrinks_turns_and_raises_its_text() {
    let shrunk = styled(LoweredStyle {
        shrink: true,
        ..plain()
    });
    assert_eq!(text(&shrunk, "1000").unwrap().too_wide, TooWide::Shrink);
    let turn = |rotation: u32| {
        let scene = styled(LoweredStyle {
            rotation: Some(rotation),
            ..plain()
        });
        let t = text(&scene, "1000").unwrap().clone();
        (t.turn, t.ink.w)
    };
    assert_eq!(turn(90), (90.0, 48.0));
    assert_eq!(turn(180), (-90.0, 48.0));
    // A slanted text goes on over its neighbours.
    assert_eq!(turn(45), (45.0, 300.0 - 26.0));
    assert_eq!(turn(120).0, -30.0);
    let raised = |vert_align: &str| {
        let scene = styled(LoweredStyle {
            vert_align: Some(vert_align.into()),
            font_size_pt: Some(20.0),
            ..plain()
        });
        let run = text(&scene, "1000").unwrap().runs[0].clone();
        (run.size, run.rise)
    };
    let (size, rise) = raised("superscript");
    assert!(size == 13.0 && (rise - 6.6).abs() < 1e-3);
    assert_eq!(raised("subscript").0, 13.0);
    assert!(raised("subscript").1 < 0.0);
}

#[test]
fn a_formats_repeated_character_fills_the_cell() {
    let mut g = grid(0, (0, 0));
    g.cells[0].text = "$\t1,000".into();
    g.cells[0].fill = Some("*".into());
    let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
    assert_eq!(text(&scene, "$\t1,000").unwrap().fill, Some('*'));
}

#[test]
fn a_gradient_and_a_pattern_fill_the_cell() {
    let stop = |position: f64, rgb: &str| FillGradientStop {
        position,
        rgb: rgb.into(),
        swatch: None,
    };
    let gradient = |kind: &str, degree: f64| FillGradient {
        kind: kind.into(),
        degree,
        left: 0.5,
        right: 0.5,
        top: 1.0,
        bottom: 0.0,
        stops: vec![stop(0.0, "#FF0000"), stop(1.0, "#0000FF")],
    };
    let drawn = |g: FillGradient| -> Vec<_> {
        let scene = styled(LoweredStyle {
            fill_rgb: Some("#800080".into()),
            fill_gradient: Some(g),
            ..plain()
        });
        let ways = scene.items.iter().filter_map(|i| match i {
            ViewItem::FillGradient(path, g) => match g.shape {
                GradientShape::Linear { from, to } => Some((path[0], from, to)),
                _ => None,
            },
            _ => None,
        });
        ways.collect()
    };
    let near = |a: (f32, f32), b: (f32, f32)| {
        assert!(
            (a.0 - b.0).abs() < 1e-3 && (a.1 - b.1).abs() < 1e-3,
            "{a:?} {b:?}"
        );
    };
    // A1 is 48 by 15 beside 26 and below 16 points of headings.
    let down = drawn(gradient("linear", 90.0));
    near(down[0].1, (50.0, 16.0));
    near(down[0].2, (50.0, 31.0));
    // At 45 degrees the other two corners are half way.
    let (_, from, to) = drawn(gradient("linear", 45.0))[0];
    let along = |x: f32, y: f32| {
        let (dx, dy) = (to.0 - from.0, to.1 - from.1);
        ((x - from.0) * dx + (y - from.1) * dy) / (dx * dx + dy * dy)
    };
    for (x, y, t) in [
        (26.0, 16.0, 0.0),
        (74.0, 16.0, 0.5),
        (26.0, 31.0, 0.5),
        (74.0, 31.0, 1.0),
    ] {
        assert!((along(x, y) - t).abs() < 1e-3, "{x} {y}");
    }
    // From the middle of the lower edge the colours run up and to the sides.
    let path = drawn(gradient("path", 0.0));
    let ways: Vec<_> = path.iter().map(|(_, from, to)| (*from, *to)).collect();
    assert_eq!(
        ways,
        [
            ((50.0, 31.0), (50.0, 16.0)),
            ((50.0, 31.0), (74.0, 31.0)),
            ((50.0, 31.0), (26.0, 31.0)),
        ]
    );

    let mut g = grid(0, (0, 0));
    g.styles.push(LoweredStyle {
        key: 1,
        fill_rgb: Some("#AAAAAA".into()),
        fill_pattern: Some(FillPattern {
            pattern: "lightGrid".into(),
            fg_rgb: Some("#FF0000".into()),
            bg_rgb: Some("#FFFF00".into()),
            ..Default::default()
        }),
        ..plain()
    });
    for cell in &mut g.cells[..3] {
        cell.style_key = 1;
    }
    let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
    let patterns: Vec<_> = scene
        .items
        .iter()
        .filter_map(|i| match i {
            ViewItem::FillPattern(path, p) => Some((path.len(), p.color, p.origin)),
            _ => None,
        })
        .collect();
    // One item for the three cells, counted from the sheet's corner.
    assert_eq!(patterns, [(15, Rgba::rgb(0xFF0000), (2.0, 1.0))]);
    let below = Rgba::rgb(0xFFFF00);
    let yellow = scene.items.iter().filter(|i| match i {
        ViewItem::FillRect(_, c) => *c == below,
        _ => false,
    });
    assert_eq!(yellow.count(), 3);
}

#[test]
fn a_double_border_is_two_lines() {
    let scene = styled(LoweredStyle {
        border_top: true,
        border_lines: sheet_lower::BorderLines {
            top: Some(BorderLine {
                style: "double".into(),
                weight_pt: 2.25,
                rgb: Some("#123456".into()),
                swatch: None,
            }),
            ..Default::default()
        },
        ..plain()
    });
    let line = scene.items.iter().find_map(|i| match i {
        ViewItem::Stroke(path, s) if s.color == Rgba::rgb(0x123456) => Some((path, s.width)),
        _ => None,
    });
    let (path, width) = line.expect("a border");
    assert_eq!(width, 0.75);
    assert_eq!(
        path[..],
        [
            PathSeg::Move(26.0, 15.25),
            PathSeg::Line(74.0, 15.25),
            PathSeg::Move(26.0, 16.75),
            PathSeg::Line(74.0, 16.75),
        ]
    );
}

/// What Excel does with turned text whose style names no alignment.
#[test]
fn turned_text_has_an_alignment_of_its_own_and_its_borders_lean() {
    let mut g = grid(0, (0, 0));
    g.styles.push(LoweredStyle {
        key: 1,
        border_left: true,
        ..plain()
    });
    g.cells[0].style_key = 1;
    let mut with = |rotation: u32, general: bool| {
        g.styles[1].rotation = Some(rotation);
        (g.cells[0].general, g.cells[0].align) = (general, Align::Center);
        let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
        let side = scene.items.iter().find_map(|i| match i {
            ViewItem::Stroke(path, s) if s.width == 0.75 => Some(path.clone()),
            _ => None,
        });
        let Some([PathSeg::Move(top, _), PathSeg::Line(bottom, _)]) = side.as_deref() else {
            panic!("a side");
        };
        assert_eq!(*bottom, 26.0);
        (text(&scene, "1000").unwrap().h_align, (*top - 26.0).round())
    };
    assert_eq!(with(45, true), (HAlign::Left, 15.0));
    assert_eq!(with(90, true), (HAlign::Right, 0.0));
    assert_eq!(with(135, true), (HAlign::Right, -15.0));
    assert_eq!(with(180, true), (HAlign::Left, 0.0));
    assert_eq!(with(135, false).0, HAlign::Center);
}

#[test]
fn a_data_bar_has_its_gradient_border_and_axis() {
    let mut g = grid(0, (0, 0));
    g.databars.push(crate::GridDataBar {
        row: 1,
        col: 0,
        x: 4.0,
        y: 17.0,
        w: 20.0,
        h: 11.0,
        fill_fraction: 0.4,
        fill: "#638EC6".into(),
        negative: true,
        gradient: true,
        border: Some("#112233".into()),
        axis_x: Some(24.0),
        axis_color: Some("#445566".into()),
        swatch: None,
    });
    let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
    let fill = scene.items.iter().find_map(|i| match i {
        ViewItem::FillGradient(_, g) => Some(g.clone()),
        _ => None,
    });
    let fill = fill.expect("a gradient");
    // A negative bar fades towards its tip on the left.
    let GradientShape::Linear { from, to } = fill.shape else {
        panic!("linear");
    };
    assert_eq!((from.0, to.0), (50.0, 30.0));
    assert_eq!(fill.stops[1], (1.0, Rgba::WHITE));
    let stroked = |color: u32| {
        scene.items.iter().find_map(|i| match i {
            ViewItem::Stroke(path, s) if s.color == Rgba::rgb(color) => Some((path[0], &s.dash)),
            _ => None,
        })
    };
    assert_eq!(stroked(0x112233).unwrap().0, PathSeg::Move(30.0, 33.0));
    let (from, dash) = stroked(0x445566).expect("the axis");
    assert_eq!((from, dash.len()), (PathSeg::Move(50.0, 33.0), 2));
}

#[test]
fn a_comment_has_its_triangle_and_hidden_tracks_their_double_rule() {
    let mut m = super::tests::sheet().0;
    let ws = m.sheet_mut(0).unwrap();
    ws.row_heights.insert(2, 0.0);
    ws.col_widths.insert(1, 0.0);
    let tracks = SheetTracks::of(&m, 0);
    let ask = SceneSpec {
        window: FrameWindowSpec {
            top_row: 0,
            left_col: 0,
            width_pt: 300.0,
            height_pt: 200.0,
            freeze_rows: 0,
            freeze_cols: 0,
        },
        scroll: (0.0, 0.0),
        cut: true,
        cells: true,
        gridlines: true,
    };
    let cf = SheetCondFmt::default();
    let commented = [(3, 2), (30, 2)];
    let g = grid_scene_in(&m, 0, &tracks, &ask, &commented, &cf, &NoStyles, None);
    let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
    let paths = |color: u32| -> Vec<&Vec<PathSeg>> {
        let filled =
            |i: &'_ ViewItem| matches!(i, ViewItem::FillPath(_, c) if *c == Rgba::rgb(color));
        let items = scene.items.iter().filter(|i| filled(i));
        items
            .filter_map(|i| match i {
                ViewItem::FillPath(p, _) => Some(p),
                _ => None,
            })
            .collect()
    };
    let triangles = paths(0xD93636);
    assert_eq!(triangles.len(), 1, "the other cell does not show");
    // C4 is the second column and the third row that show.
    assert_eq!(triangles[0][1], PathSeg::Line(26.0 + 96.0, 16.0 + 30.0));
    let rules: Vec<_> = scene
        .items
        .iter()
        .filter_map(|i| match i {
            ViewItem::Stroke(p, s) if s.color == Rgba::rgb(0x5B5B57) => Some(p[0]),
            _ => None,
        })
        .collect();
    // Between A and C, and between 2 and 4.
    assert_eq!(rules, [PathSeg::Move(73.0, 1.0), PathSeg::Move(1.0, 45.0)]);
}

fn cell(row: u32, col: u32) -> CellRef {
    CellRef {
        sheet: 0,
        row,
        col,
        row_abs: false,
        col_abs: false,
    }
}

#[test]
fn a_merged_areas_text_stays_where_it_is_as_the_area_leaves() {
    let mut m = sheet(&[(0, 0, CellValue::Text("A wide title".into()))]);
    m.sheet_mut(0).unwrap().merges.push(RangeRef {
        start: cell(0, 0),
        end: cell(1, 7),
    });
    let place = |first_col: u32| {
        let mut v = view((0.0, 0.0));
        v.origin.0 = f64::from(first_col) * 48.0;
        let scene = view_scene(&surface(&m, first_col, 0), &v, &Marks::default());
        text(&scene, "A wide title").expect("the title").rect
    };
    let (whole, cut) = (place(0), place(2));
    assert_eq!(whole.w, 8.0 * 48.0 - 4.5);
    assert_eq!((cut.w, cut.x), (whole.w, whole.x - 96.0));
    // Its runs are the anchor's.
    let mut g = surface(&m, 0, 0);
    let run = |text: &str| LoweredRun {
        text: text.into(),
        style_key: 0,
    };
    g.merges[0].runs = Some(vec![run("A wide "), run("title")]);
    let scene = view_scene(&g, &view((0.0, 0.0)), &Marks::default());
    assert_eq!(text(&scene, "A wide ").unwrap().runs.len(), 2);
}

#[test]
fn text_reaches_in_from_a_column_scrolled_away() {
    let long = "A note that is longer than the three columns it starts before";
    let m = sheet(&[
        (0, 0, CellValue::Text(long.into())),
        (0, 5, CellValue::Number(5.0)),
        (1, 0, CellValue::Text("behind a number".into())),
        (1, 1, CellValue::Number(7.0)),
        (2, 0, CellValue::Number(123.0)),
        (3, 2, CellValue::Text("in the way".into())),
        (3, 0, CellValue::Text("covered".into())),
    ]);
    let g = surface(&m, 2, 0);
    assert_eq!(g.spilled.len(), 1, "{:?}", g.spilled);
    assert!(!serde_json::to_string(&g).unwrap().contains("A note"));
    let mut v = view((7.0, 0.0));
    v.origin.0 = 96.0;
    let scene = view_scene(&g, &v, &Marks::default());
    let note = text(&scene, long).expect("the note");
    assert_eq!(note.rect.x, 26.0 + PAD - 96.0 - 7.0);
    // As far as the cell with the 5.
    assert_eq!(note.ink.right(), 26.0 + 3.0 * 48.0 - 7.0);
    // A column that is still frozen shows its text itself.
    assert!(surface(&m, 2, 1).spilled.is_empty());
    assert!(at(&scene, "behind a number").is_none());
}

const PAD: f32 = super::cells::PAD_PT;
