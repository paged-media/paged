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

//! Where a new chart is laid when nobody says where, and how far a surface
//! scrolls to show an object.

#![allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)

use sheet_file::session::drawn::{ChartOptions, PictureAt};
use sheet_file::session::outline::Axis;
use sheet_file::session::{GridAt, SheetSession};
use sheet_grid::ViewWindow;

use crate::objects::window;
use crate::w2_annotations::{fixture, PNG_1X1};

/// Fill an area with numbers, its first row and column with texts.
fn table(s: &mut SheetSession, sheet: u16, (top, left): (u32, u32), (rows, cols): (u32, u32)) {
    for r in 0..rows {
        for c in 0..cols {
            let text = match (r, c) {
                (0, 0) => String::new(),
                (0, c) => format!("S{c}"),
                (r, 0) => format!("L{r}"),
                (r, c) => (r * c).to_string(),
            };
            s.set_cell(sheet, top + r, left + c, &text).unwrap();
        }
    }
}

/// Lay a chart of the cells around one where nobody says where; its id.
fn chart(s: &mut SheetSession, sheet: u16, cell: &str) -> String {
    let d = s.chart_data(sheet, cell).unwrap();
    let options = ChartOptions {
        rect: None,
        names: d.names.clone(),
    };
    let made = s.add_chart_at(
        sheet,
        &d.values,
        &d.categories,
        "column",
        "",
        d.series_in,
        &options,
    );
    format!("chart:{}", made.unwrap())
}

fn place(s: &SheetSession, sheet: u16, id: &str) -> [f64; 4] {
    let list = s.list_objects(sheet).unwrap();
    let o = list.iter().find(|o| o.id == id).unwrap();
    [o.x, o.y, o.w, o.h].map(|v| (v * 100.0).round() / 100.0)
}

#[test]
fn a_chart_is_laid_beside_its_data__feat__sheet_objects_edit() {
    let mut s = SheetSession::new();
    // A4:C8: column D stays empty.
    table(&mut s, 0, (3, 0), (5, 3));
    let first = chart(&mut s, 0, "B5");
    assert_eq!(place(&s, 0, &first), [192.0, 45.0, 360.0, 216.0]);
    // Another one of the same cells goes under it, with a row between, and
    // the next one under that.
    let second = chart(&mut s, 0, "B5");
    assert_eq!(place(&s, 0, &second), [192.0, 285.0, 360.0, 216.0]);
    let third = chart(&mut s, 0, "B5");
    assert_eq!(place(&s, 0, &third), [192.0, 525.0, 360.0, 216.0]);
    // Where the first one was there is room again.
    s.delete_object(0, &first).unwrap();
    let again = chart(&mut s, 0, "B5");
    assert_eq!(place(&s, 0, &again), [192.0, 45.0, 360.0, 216.0]);

    // Twenty columns from row 12 on: right of all of them, and a hidden
    // column is none that is left empty.
    table(&mut s, 0, (11, 1), (3, 20));
    s.set_hidden(0, Axis::Cols, 21, 21, true).unwrap();
    let wide = chart(&mut s, 0, "C13");
    assert_eq!(place(&s, 0, &wide), [1056.0, 165.0, 360.0, 216.0]);

    // The file says the same, also of a sheet that is new in it.
    let sheet = s.add_sheet("More").unwrap();
    table(&mut s, sheet, (0, 0), (3, 2));
    let other = chart(&mut s, sheet, "B2");
    let want = [144.0, 0.0, 360.0, 216.0];
    assert_eq!(place(&s, sheet, &other), want);
    let again = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
    assert_eq!(place(&again, sheet, &other), want);
    for id in [&second, &third, &wide] {
        assert_eq!(place(&again, 0, id), place(&s, 0, id));
    }
}

#[test]
fn a_chart_goes_under_what_is_in_its_place__feat__sheet_objects_edit() {
    let mut s = SheetSession::new();
    table(&mut s, 0, (0, 0), (4, 2));
    let mut picture = |x, y, h| {
        let at = PictureAt {
            x,
            y,
            w: Some(60.0),
            h: Some(h),
        };
        s.add_picture(0, PNG_1X1, &at, "p").unwrap();
    };
    // Right of the chart's place, in it, and where it goes instead.
    picture(600.0, 0.0, 900.0);
    picture(300.0, 30.0, 30.0);
    picture(200.0, 200.0, 40.0);
    let id = chart(&mut s, 0, "B2");
    assert_eq!(place(&s, 0, &id), [144.0, 255.0, 360.0, 216.0]);
}

#[test]
fn a_surface_scrolls_just_far_enough_to_show_an_object__feat__sheet_grid_surface() {
    // A chart from B9 to H21 and a picture at L2, 600 by 400 points.
    let s = SheetSession::load_xlsx(&fixture("16-structure.xlsx")).unwrap();
    let at = |first_row, first_col, scroll_x, scroll_y| GridAt {
        first_row,
        first_col,
        scroll_x,
        scroll_y,
    };
    let to = |w: &ViewWindow, id: &str| s.show_object(0, w, id).unwrap();
    // It is there already.
    assert_eq!(to(&window(0, 0), "chart:0"), Some(at(0, 0, 0.0, 0.0)));
    assert_eq!(to(&window(0, 0), "chart:9"), None);
    // From the far end: its corner, and the handles on it.
    let back = to(&window(40, 20), "chart:0").unwrap();
    assert_eq!(back, at(7, 0, 45.0, 12.0));
    // From the near one: its other corner at the end, 336 by 300 points from
    // the sheet's.
    let small = |first_row, first_col, width_pt, height_pt| ViewWindow {
        width_pt,
        height_pt,
        ..window(first_row, first_col)
    };
    let on = to(&small(0, 0, 300.0, 200.0), "chart:0").unwrap();
    assert_eq!(on, at(6, 0, 39.0, 13.0));
    let shown = ViewWindow {
        scroll_x: on.scroll_x,
        scroll_y: on.scroll_y,
        ..small(on.first_row, on.first_col, 300.0, 200.0)
    };
    assert_eq!(to(&shown, "chart:0"), Some(on));
    // Larger than the surface on one axis: its corner there.
    let part = to(&small(0, 0, 300.0, 100.0), "chart:0").unwrap();
    assert_eq!(part, at(7, 0, 39.0, 12.0));
}

#[test]
fn what_lies_over_frozen_cells_is_in_sight__feat__sheet_grid_surface() {
    let mut s = SheetSession::new();
    table(&mut s, 0, (0, 0), (4, 2));
    let id = chart(&mut s, 0, "B2");
    s.set_freeze(0, 2, 1).unwrap();
    // Rows 1 and 2 stay; the rest of the chart begins under them.
    let far = s.show_object(0, &window(50, 1), &id).unwrap().unwrap();
    assert_eq!((far.first_row, far.scroll_y), (2, 0.0));
    let at = PictureAt {
        x: 10.0,
        y: 5.0,
        w: Some(20.0),
        h: Some(10.0),
    };
    let logo = s.add_picture(0, PNG_1X1, &at, "logo").unwrap();
    let stays = s.show_object(0, &window(50, 9), &logo).unwrap().unwrap();
    assert_eq!((stays.first_row, stays.first_col), (50, 9));
}
