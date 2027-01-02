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

use super::cells::PAD_PT;
use super::headings::HEADING_ACTIVE;
use super::marks::{AREA, BUTTON_EDGE, CIRCLE};
use super::*;
use crate::{grid_scene_cf, FrameWindowSpec, GridSelection};
use sheet_core::{Cell, CellValue, SheetModel};
use sheet_lower::{condfmt::SheetCondFmt, NoStyles};

/// A frame of a sheet nothing lies on.
fn view_scene(grid: &GridScene, view: &SheetView, marks: &Marks) -> ViewScene {
    super::view_scene(grid, view, marks, &SheetObjects::NONE)
}

/// Forty rows of ten numbers from 1000 up, a hundred to the row.
pub(super) fn sheet() -> (SheetModel, u16) {
    let mut m = SheetModel::new();
    let s = m.add_sheet("Data");
    let ws = m.sheet_mut(s).unwrap();
    for r in 0..40u32 {
        for c in 0..10u32 {
            let value = CellValue::Number(f64::from(1000 + r * 100 + c));
            ws.set_cell(
                r,
                c,
                Cell {
                    value,
                    ..Default::default()
                },
            );
        }
    }
    (m, s)
}

pub(super) fn grid(top: u32, freeze: (u32, u32)) -> GridScene {
    let (m, s) = sheet();
    let spec = FrameWindowSpec {
        top_row: top,
        left_col: 0,
        width_pt: 400.0,
        height_pt: 300.0,
        freeze_rows: freeze.0,
        freeze_cols: freeze.1,
    };
    grid_scene_cf(
        &m,
        s,
        &spec,
        true,
        &[],
        &SheetCondFmt::default(),
        &NoStyles,
        None,
    )
}

pub(super) fn view(scroll: (f32, f32)) -> SheetView {
    SheetView {
        page: false,
        print: false,
        width_pt: 300.0,
        height_pt: 200.0,
        scroll,
        headings: true,
        font: "Carlito".to_string(),
        size_pt: 11.0,
        scale: None,
        origin: (0.0, 0.0),
    }
}

pub(super) fn at(scene: &ViewScene, text: &str) -> Option<ViewRect> {
    scene.items.iter().find_map(|i| match i {
        ViewItem::Text(t) if t.runs[0].text == text => Some(t.rect),
        _ => None,
    })
}

#[test]
fn cells_sit_below_and_beside_the_headings() {
    let scene = view_scene(&grid(0, (0, 0)), &view((0.0, 0.0)), &Marks::default());
    let first = at(&scene, "1000").expect("A1 shows");
    assert_eq!((first.x, first.y), (26.0 + PAD_PT, COLUMN_HEADING_PT));
    let (a, one) = (at(&scene, "A").unwrap(), at(&scene, "1").unwrap());
    assert_eq!((a.x, a.y), (26.0, 0.0));
    assert_eq!((one.x, one.y), (0.0, COLUMN_HEADING_PT));
    assert_eq!(ViewScene::decode(&scene.encode()), Ok(scene));
}

#[test]
fn the_body_moves_by_the_point_and_the_frozen_tracks_stay() {
    let still = view_scene(&grid(5, (1, 1)), &view((0.0, 0.0)), &Marks::default());
    let moved = view_scene(&grid(5, (1, 1)), &view((10.0, 4.5)), &Marks::default());
    let shift = |text: &str| {
        let (a, b) = (at(&still, text).unwrap(), at(&moved, text).unwrap());
        (a.x - b.x, a.y - b.y)
    };
    assert_eq!(shift("1000"), (0.0, 0.0), "the corner");
    assert_eq!(shift("1001"), (10.0, 0.0), "the frozen row");
    assert_eq!(shift("1500"), (0.0, 4.5), "the frozen column");
    assert_eq!(shift("1501"), (10.0, 4.5), "the body");
    assert_eq!(shift("6"), (0.0, 4.5), "the heading of row 6");
}

#[test]
fn every_part_is_inside_its_pane() {
    let scene = view_scene(&grid(5, (1, 1)), &view((10.0, 4.5)), &Marks::default());
    let mut clips = Vec::new();
    for item in &scene.items {
        match item {
            ViewItem::PushClip(r) => clips.push(*r),
            ViewItem::PopClip => {
                clips.pop().unwrap();
            }
            ViewItem::Text(_) => assert_eq!(clips.len(), 1, "text outside a pane"),
            _ => {}
        }
    }
    assert!(clips.is_empty());
}

fn select(row: u32, col: u32, rows: u32, cols: u32) -> GridSelection {
    GridSelection {
        anchor_row: row,
        anchor_col: col,
        rows,
        cols,
    }
}

fn selected(selection: GridSelection) -> Marks {
    Marks {
        selection: Some(selection),
        ..Marks::default()
    }
}

/// The outlines drawn in `color`, each by its first and third corner.
fn outlines(scene: &ViewScene, color: Rgba) -> Vec<[f32; 4]> {
    let corners = |p: &[PathSeg]| match p {
        [PathSeg::Move(x0, y0), _, PathSeg::Line(x1, y1), _, PathSeg::Close] => {
            Some([*x0, *y0, *x1, *y1])
        }
        _ => None,
    };
    let strokes = scene.items.iter().filter_map(|i| match i {
        ViewItem::Stroke(p, s) if s.color == color => corners(p),
        _ => None,
    });
    strokes.collect()
}

fn filled(scene: &ViewScene, color: Rgba) -> Vec<ViewRect> {
    let fills = scene.items.iter().filter_map(|i| match i {
        ViewItem::FillRect(r, c) if *c == color => Some(*r),
        _ => None,
    });
    fills.collect()
}

#[test]
fn a_selection_the_frozen_split_cuts_shows_on_both_sides() {
    let scene = view_scene(
        &grid(5, (1, 1)),
        &view((0.0, 0.0)),
        &selected(select(0, 0, 8, 3)),
    );
    let drawn = outlines(&scene, SELECTION);
    assert_eq!(drawn.len(), 4, "one in each pane");
    // The body's part goes on past the split on both sides and ends there.
    let split = at(&scene, "1501").unwrap();
    assert!(drawn[0][0] < split.x - PAD_PT && drawn[0][1] < split.y);
    assert_eq!(filled(&scene, SELECTION).len(), 1, "one knob");
    let active = filled(&scene, HEADING_ACTIVE).len();
    assert_eq!(active, 7, "columns A to C, rows 1 and 6 to 8");
}

#[test]
fn a_selection_that_goes_on_has_no_edge_and_no_knob_where_the_window_ends() {
    let all = selected(select(0, 0, 1_048_576, 2));
    let scene = view_scene(&grid(3, (0, 0)), &view((0.0, 5.0)), &all);
    let [x0, y0, x1, y1] = outlines(&scene, SELECTION)[0];
    assert_eq!(x0, 26.0);
    assert!(y0 < 16.0, "its first row is scrolled away");
    assert!(y1 > 200.0 && x1 < 300.0);
    assert!(filled(&scene, SELECTION).is_empty());
}

#[test]
fn the_active_cell_of_a_selection_is_not_tinted() {
    let mut marks = selected(select(1, 1, 3, 3));
    marks.active = Some(CellAt { row: 2, col: 2 });
    let scene = view_scene(&grid(0, (0, 0)), &view((0.0, 0.0)), &marks);
    let tint = filled(&scene, SELECTION.with_alpha(31));
    let cell = at(&scene, "1202").unwrap();
    let middle = (cell.x + 1.0, cell.y + 1.0);
    let holds = |r: &ViewRect| {
        (r.x..r.right()).contains(&middle.0) && (r.y..r.bottom()).contains(&middle.1)
    };
    assert!(!tint.iter().any(holds));
    let area: f32 = tint.iter().map(|r| r.w * r.h).sum();
    assert_eq!(area, 8.0 * 48.0 * 15.0, "the other eight cells");
    // Alone it has no tint at all.
    marks.selection = Some(select(2, 2, 1, 1));
    let scene = view_scene(&grid(0, (0, 0)), &view((0.0, 0.0)), &marks);
    assert!(filled(&scene, SELECTION.with_alpha(31)).is_empty());
    assert_eq!(outlines(&scene, SELECTION).len(), 1);
}

#[test]
fn every_mark_of_the_host_is_drawn_where_its_cells_are() {
    let marks: Marks = serde_json::from_value(serde_json::json!({
        "selection": {"anchorRow": 0, "anchorCol": 0, "rows": 1, "cols": 1},
        "areas": [{"anchorRow": 4, "anchorCol": 0, "rows": 1, "cols": 2}],
        "active": null,
        "fill": {"anchorRow": 0, "anchorCol": 0, "rows": 3, "cols": 1},
        "references": [
            {"top": 1, "left": 1, "bottom": 2, "right": 1, "color": "#118833"},
            {"top": 90, "left": 1, "bottom": 92, "right": 1, "color": "#118833"},
        ],
        "circles": [{"row": 1, "col": 2}],
        "editing": {"row": 0, "col": 1},
        "guide": {"axis": "col", "at": 120},
        "filters": [{"row": 0, "col": 2, "on": true}, {"row": 0, "col": 3, "on": false}],
        "page": [{"top": 0, "left": 0, "bottom": 5, "right": 2}],
    }))
    .unwrap();
    let scene = view_scene(&grid(0, (0, 0)), &view((0.0, 0.0)), &marks);
    assert_eq!(outlines(&scene, AREA.with_alpha(204)).len(), 1);
    let green = Rgba::rgb(0x118833);
    assert_eq!(
        outlines(&scene, green),
        [[74.0, 31.0, 122.0, 61.0]],
        "the reference that shows"
    );
    assert_eq!(filled(&scene, green.with_alpha(0x22)).len(), 1);
    let red = scene.items.iter().find_map(|i| match i {
        ViewItem::Stroke(p, s) if s.color == CIRCLE => Some(p[0]),
        _ => None,
    });
    assert_eq!(red, Some(PathSeg::Move(172.0, 38.5)));
    assert!(at(&scene, "1001").is_none(), "a text field covers it");
    assert!(at(&scene, "1000").is_some());
    assert_eq!(filled(&scene, BUTTON_EDGE).len(), 2);
    // Selection, fill target and page outline; the last item is the guide.
    assert_eq!(outlines(&scene, SELECTION).len(), 3);
    assert!(matches!(
        scene.items.last(),
        Some(ViewItem::Stroke(p, _)) if p[..] == [PathSeg::Move(120.0, 0.0), PathSeg::Line(120.0, 200.0)]
    ));
    assert_eq!(ViewScene::decode(&scene.encode()), Ok(scene));
}

/// Every edge a frame draws, in device pixels at `scale`, but the surface's
/// own.
fn edges(scene: &ViewScene, scale: f64) -> Vec<f64> {
    let mut out = Vec::new();
    for item in &scene.items {
        match item {
            ViewItem::PushClip(r) => out.extend([r.x, r.y]),
            ViewItem::Stroke(p, _) => out.extend(p.iter().flat_map(|s| match *s {
                PathSeg::Move(x, y) | PathSeg::Line(x, y) => vec![x, y],
                _ => vec![],
            })),
            ViewItem::FillRect(r, HEADING_ACTIVE) => {
                out.extend([r.x, r.y, r.right(), r.bottom()]);
            }
            _ => {}
        }
    }
    out.retain(|v| *v != scene.width && *v != scene.height);
    out.iter().map(|v| f64::from(*v) * scale).collect()
}

#[test]
fn edges_fall_on_whole_pixels_and_a_track_keeps_its_width() {
    for scale in [4.0 / 3.0, 5.0 / 3.0, 8.0 / 3.0, 1.1 * 4.0 / 3.0, 0.9] {
        let widths: Vec<Vec<i64>> = [0.0, 3.3, 7.1]
            .iter()
            .map(|by| {
                let mut v = view((*by, by / 2.0));
                v.scale = Some(scale);
                // Row 6 is the first after the frozen one: five rows above it.
                v.origin = (48.0, 75.0);
                let scene = view_scene(&grid(5, (1, 1)), &v, &selected(select(6, 2, 2, 2)));
                let drawn = edges(&scene, scale);
                assert!(!drawn.is_empty());
                let off = drawn.iter().map(|e| (e - e.round()).abs());
                let worst = off.fold(0.0, f64::max);
                assert!(worst < 1e-3, "{worst} of a pixel at {scale}, {by}");
                let text = |t: &str| f64::from(at(&scene, t).unwrap().x) * scale;
                let px = |a: &str, b: &str| (text(b) - text(a)).round() as i64;
                vec![px("1501", "1502"), px("1502", "1503"), px("1503", "1504")]
            })
            .collect();
        assert!(widths.iter().all(|w| *w == widths[0]), "{widths:?}");
    }
}

#[test]
fn without_a_scale_edges_are_where_their_sizes_put_them() {
    let scene = view_scene(&grid(0, (0, 0)), &view((0.3, 0.0)), &Marks::default());
    let first = at(&scene, "1000").unwrap();
    assert!((first.x - (26.0 - 0.3 + PAD_PT)).abs() < 1e-4);
}
