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

#![allow(non_snake_case)]

use std::rc::Rc;

use paged_view_scene::{ShapeFill, StrokeStyle};

use super::tests::{grid, view};
use super::*;

/// What the boxes of these tests are filled with.
const INK: Rgba = Rgba::rgb(0x123456);

fn object(kind: ObjectKind, id: &str, [x, y, w, h]: [f64; 4]) -> SheetObject {
    SheetObject {
        kind,
        id: id.to_string(),
        x,
        y,
        w,
        h,
        beyond: 0.0,
        in_cell: false,
    }
}

/// Each object drawn as a filled box, a shape as a box without a fill.
fn with<T>(list: &[SheetObject], run: impl FnOnce(&SheetObjects<'_>) -> T) -> T {
    let drawing = |i: usize| {
        let o = &list[i];
        let mut s = ViewScene::new(o.w as f32, o.h as f32, Rgba::WHITE);
        let rect = ViewRect::new(0.0, 0.0, s.width, s.height);
        s.items.push(match o.kind {
            ObjectKind::Shape => ViewItem::Stroke(outline(rect), StrokeStyle::solid(1.0, INK)),
            _ => ViewItem::FillShape(outline(rect), ShapeFill::Solid(INK)),
        });
        Rc::new(s)
    };
    run(&SheetObjects {
        list,
        drawing: &drawing,
    })
}

/// The corners of the filled boxes a scene shows, in order.
fn drawn(scene: &ViewScene) -> Vec<(f32, f32)> {
    let corner = |i: &ViewItem| match i {
        ViewItem::FillShape(path, ShapeFill::Solid(INK)) => match path[0] {
            PathSeg::Move(x, y) => Some((x, y)),
            _ => None,
        },
        _ => None,
    };
    scene.items.iter().filter_map(corner).collect()
}

#[test]
fn an_object_lies_where_the_sheet_has_it_and_moves_with_it__feat__sheet_grid_surface() {
    let list = [object(ObjectKind::Chart, "a", [60.0, 40.0, 80.0, 50.0])];
    let frame = |scroll| {
        with(&list, |o| {
            view_scene(&grid(0, (0, 0)), &view(scroll), &Marks::default(), o)
        })
    };
    let (still, moved) = (drawn(&frame((0.0, 0.0))), drawn(&frame((10.0, 4.5))));
    let corner = (row_heading_width_pt(0), COLUMN_HEADING_PT);
    assert_eq!(still, [(corner.0 + 60.0, corner.1 + 40.0)]);
    assert_eq!(moved, [(corner.0 + 50.0, corner.1 + 35.5)]);
    // Out of sight it is not even drawn.
    let away = [object(ObjectKind::Chart, "a", [60.0, 4000.0, 80.0, 50.0])];
    let scene = SheetObjects {
        list: &away,
        drawing: &|_| panic!("nobody sees it"),
    };
    let g = grid(0, (0, 0));
    view_scene(&g, &view((0.0, 0.0)), &Marks::default(), &scene);
}

#[test]
fn every_pane_shows_its_part_of_an_object__feat__sheet_grid_surface() {
    let g = grid(5, (1, 1));
    // The body starts at row 6, five rows further down the sheet.
    let (w, h) = (g.viewport.x_offsets[1], g.viewport.y_offsets[1]);
    let v = SheetView {
        page: false,
        origin: (w, 5.0 * h),
        ..view((0.0, 0.0))
    };
    let corner = (
        f64::from(row_heading_width_pt(5)),
        f64::from(COLUMN_HEADING_PT),
    );
    // From the frozen cell to far into the body.
    let list = [object(ObjectKind::Chart, "a", [10.0, 5.0, 150.0, 200.0])];
    let scene = with(&list, |o| view_scene(&g, &v, &Marks::default(), o));
    let x = (corner.0 + 10.0) as f32;
    let (frozen, body) = (corner.1 + 5.0, corner.1 + h + 5.0 - 5.0 * h);
    // The body, the frozen column, the frozen row, the frozen corner.
    let ys = [body, body, frozen, frozen].map(|y| y as f32);
    assert_eq!(drawn(&scene), ys.map(|y| (x, y)));
    // A point is looked up in the pane it is in.
    let hit = |x: f64, y: f64| {
        let at = ((corner.0 + x) as f32, (corner.1 + y) as f32);
        with(&list, |o| object_at(&g, &v, o, at)).map(|o| o.on.y)
    };
    assert_eq!(hit(12.0, 7.0), Some(frozen as f32));
    assert_eq!(hit(w + 5.0, h + 20.0), Some(body as f32));
    // The box of an object is where most of it shows.
    let found = with(&list, |o| object_box(&g, &v, o, "a")).unwrap();
    assert_eq!((found.on.x, found.on.y), (x, body as f32));
}

#[test]
fn a_click_finds_the_topmost_object_that_is_drawn_there__feat__sheet_grid_surface() {
    let g = grid(0, (0, 0));
    let v = view((0.0, 0.0));
    let (left, top) = (row_heading_width_pt(0), COLUMN_HEADING_PT);
    let list = [
        object(ObjectKind::Picture, "low", [20.0, 20.0, 60.0, 60.0]),
        object(ObjectKind::Chart, "high", [50.0, 50.0, 60.0, 60.0]),
        object(ObjectKind::Shape, "frame", [0.0, 0.0, 150.0, 120.0]),
        object(ObjectKind::Picture, "away", [0.0, 900.0, 10.0, 10.0]),
    ];
    let at =
        |x: f32, y: f32| with(&list, |o| object_at(&g, &v, o, (left + x, top + y))).map(|o| o.id);
    assert_eq!(at(30.0, 30.0).as_deref(), Some("low"));
    assert_eq!(at(60.0, 60.0).as_deref(), Some("high"));
    // A frame without a fill is its line.
    assert_eq!(at(149.0, 60.0).as_deref(), Some("frame"));
    assert_eq!(at(130.0, 30.0), None);
    // The headings cover what is scrolled under them.
    assert_eq!(at(-5.0, 30.0), None);
    let away = with(&list, |o| object_box(&g, &v, o, "away")).unwrap();
    assert_eq!((away.on.y, away.on.h), (top + 900.0, 10.0));
    assert_eq!(with(&list, |o| object_box(&g, &v, o, "none")), None);
}

#[test]
fn the_selected_object_has_handles__feat__sheet_grid_surface() {
    let list = [
        object(ObjectKind::Chart, "a", [20.0, 20.0, 100.0, 60.0]),
        object(ObjectKind::Chart, "flat", [20.0, 90.0, 100.0, 10.0]),
    ];
    let knobs = |id: &str, to: Option<SheetRect>| {
        let object = Some(ObjectMark { id: id.into(), to });
        let marks = Marks {
            object,
            ..Default::default()
        };
        let g = grid(0, (0, 0));
        let scene = with(&list, |o| view_scene(&g, &view((0.0, 0.0)), &marks, o));
        let knob = |i: &&ViewItem| matches!(i, ViewItem::FillRect(r, Rgba::WHITE) if r.w == 6.0);
        let blue = SELECTION.with_alpha(26);
        let target = |i: &&ViewItem| matches!(i, ViewItem::FillRect(_, c) if *c == blue);
        let items = scene.items.iter();
        (
            items.clone().filter(knob).count(),
            items.filter(target).count(),
        )
    };
    assert_eq!(knobs("a", None), (8, 0));
    // Too flat for one in the middle of its short sides.
    assert_eq!(knobs("flat", None), (6, 0));
    assert_eq!(knobs("none", None), (0, 0));
    let to = SheetRect {
        x: 40.0,
        y: 40.0,
        w: 100.0,
        h: 60.0,
    };
    assert_eq!(knobs("a", Some(to)), (8, 1));
}
