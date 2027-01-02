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

//! Where a text shows beside its cell, as Excel for Mac 16 shows and prints
//! it.

#![allow(non_snake_case)] // test names end in `__feat__<cockpit id>`

use std::collections::HashMap;

use super::tests::view;
use super::*;
use crate::{grid_scene_in, FrameWindowSpec, SceneSpec, SheetTracks};
use paged_view_scene::{HAlign, TextBox, VAlign};
use sheet_core::{Align, Cell, CellRef, CellStyle, CellValue, RangeRef, SheetModel, StyleId};
use sheet_lower::{condfmt::SheetCondFmt, VisualAttrs};

/// A column is this wide.
const COL: f32 = 48.0;
/// Where the cells start, after the row numbers.
const LEFT: f32 = 26.0;
const PAD: f32 = cells::PAD_PT;

/// The style of a cell that names none.
const PLAIN: StyleId = StyleId(0);

const LONG: &str = "the quick brown fox jumps over";

struct Book {
    model: SheetModel,
    looks: HashMap<StyleId, VisualAttrs>,
}

impl Book {
    fn new() -> Self {
        let mut model = SheetModel::new();
        model.add_sheet("S");
        let looks = HashMap::new();
        Book { model, looks }
    }

    /// A style aligned as a file names it.
    fn style(&mut self, h_align: &str) -> StyleId {
        let align = match h_align {
            "right" => Align::Right,
            "center" | "centerContinuous" => Align::Center,
            "justify" | "distributed" | "left" => Align::Left,
            _ => Align::General,
        };
        // A style is as new as its number format.
        let num_fmt = self
            .model
            .styles
            .intern_num_fmt(&format!("General;{h_align}"));
        let id = self.model.styles.intern_style(CellStyle {
            num_fmt,
            align,
            ..Default::default()
        });
        let named = ["centerContinuous", "fill", "justify", "distributed"];
        let look = VisualAttrs {
            h_align: named.contains(&h_align).then(|| h_align.to_string()),
            ..Default::default()
        };
        self.looks.insert(id, look);
        id
    }

    fn set(&mut self, (row, col): (u32, u32), value: CellValue, style: StyleId) {
        let cell = Cell {
            value,
            style,
            ..Default::default()
        };
        self.model.sheet_mut(0).unwrap().set_cell(row, col, cell);
    }

    /// `texts` in the first row, one after another from column A; an empty
    /// one is an empty cell in the style.
    fn row(&mut self, texts: &[&str], style: StyleId) {
        for (col, text) in (0..).zip(texts) {
            let value = match *text {
                "" => CellValue::Empty,
                text => CellValue::Text(text.into()),
            };
            self.set((0, col), value, style);
        }
    }

    /// The surface from column `first` on, with `frozen` columns before it.
    fn view(&self, first: u32, frozen: u32) -> ViewScene {
        let ask = SceneSpec {
            window: FrameWindowSpec {
                top_row: 0,
                left_col: first,
                width_pt: 300.0,
                height_pt: 200.0,
                freeze_rows: 0,
                freeze_cols: frozen,
            },
            scroll: (0.0, 0.0),
            cut: true,
            cells: true,
            gridlines: true,
        };
        let tracks = SheetTracks::of(&self.model, 0);
        let cf = SheetCondFmt::default();
        let looks = |id: StyleId| self.looks.get(&id).cloned();
        let grid = grid_scene_in(&self.model, 0, &tracks, &ask, &[], &cf, &looks, None);
        let mut view = view((0.0, 0.0));
        view.origin.0 = f64::from(first) * f64::from(COL);
        view_scene(&grid, &view, &Marks::default(), &SheetObjects::NONE)
    }
}

/// The text boxes that say `says`.
fn texts<'a>(scene: &'a ViewScene, says: &str) -> Vec<&'a TextBox> {
    let text = |i: &'a ViewItem| match i {
        ViewItem::Text(t) if t.runs[0].text == says => Some(t),
        _ => None,
    };
    scene.items.iter().filter_map(text).collect()
}

/// The columns the letters of a text may show over, counted from the first
/// one shown.
fn shows(t: &TextBox) -> (f32, f32) {
    let col = |x: f32| ((x - LEFT) / COL).clamp(-9.0, 9.0);
    (col(t.ink.x), col(t.ink.right()))
}

#[test]
fn a_text_goes_on_to_the_sides_its_alignment_leaves__feat__sheet_grid_text_reach() {
    // D1, with a neighbour two cells before it and one after.
    for (align, near, far) in [
        ("left", (3.0, 4.0), (3.0, 9.0)),
        ("right", (2.0, 4.0), (0.0, 4.0)),
        ("center", (2.0, 4.0), (0.0, 9.0)),
    ] {
        let mut b = Book::new();
        let style = b.style(align);
        b.set((0, 3), CellValue::Text(LONG.into()), style);
        assert_eq!(shows(texts(&b.view(0, 0), LONG)[0]), far, "{align} alone");
        b.set((0, 1), CellValue::Number(1.0), PLAIN);
        // A formula without a text to show is in the way too.
        b.set((0, 4), CellValue::Text("".into()), PLAIN);
        assert_eq!(
            shows(texts(&b.view(0, 0), LONG)[0]),
            near,
            "{align} between"
        );
    }
}

#[test]
fn a_text_shows_in_a_window_its_cell_is_not_in() {
    let mut b = Book::new();
    let (left, right, center) = (b.style("left"), b.style("right"), b.style("center"));
    b.set((0, 0), CellValue::Text("from the left".into()), left);
    b.set((1, 9), CellValue::Text("from the right".into()), right);
    b.set((2, 9), CellValue::Text("both ways".into()), center);
    b.set((3, 0), CellValue::Text("the other way".into()), right);
    b.set((4, 9), CellValue::Text("away".into()), left);
    b.set((5, 9), CellValue::Number(55.0), right);
    b.set((6, 9), CellValue::Text("behind".into()), right);
    b.set((6, 8), CellValue::Number(5.0), PLAIN);
    let scene = b.view(2, 0);
    for shown in ["from the left", "from the right", "both ways"] {
        assert_eq!(texts(&scene, shown).len(), 1, "{shown}");
    }
    for not in ["the other way", "away", "55", "behind"] {
        assert!(texts(&scene, not).is_empty(), "{not}");
    }
    let from = texts(&scene, "from the right")[0];
    assert_eq!(from.rect.right(), LEFT + 8.0 * COL - PAD);
}

#[test]
fn a_text_goes_on_past_a_frozen_split() {
    let mut b = Book::new();
    b.set((0, 0), CellValue::Text(LONG.into()), PLAIN);
    // In both panes, each where its columns are.
    let scene = b.view(1, 1);
    let both: Vec<f32> = texts(&scene, LONG).iter().map(|t| t.rect.x).collect();
    assert_eq!(both, [LEFT + PAD, LEFT + PAD]);
    let scrolled = b.view(2, 1);
    let both: Vec<f32> = texts(&scrolled, LONG).iter().map(|t| t.rect.x).collect();
    assert_eq!(both, [LEFT + PAD - COL, LEFT + PAD]);
}

#[test]
fn a_value_is_centred_across_the_empty_cells_after_it__feat__sheet_grid_text_reach() {
    let mut b = Book::new();
    let across = b.style("centerContinuous");
    // The selection is A1:E1; what is before a value stays empty.
    b.row(&["", "one", "", "two", ""], across);
    b.set((1, 0), CellValue::Number(12.0), across);
    b.set((1, 1), CellValue::Empty, across);
    b.set((1, 2), CellValue::Empty, PLAIN);
    let scene = b.view(0, 0);
    let set = |says: &str| {
        let t = texts(&scene, says)[0];
        assert_eq!(t.h_align, HAlign::Center);
        (t.rect.x - PAD, t.rect.right() + PAD)
    };
    assert_eq!(set("one"), (LEFT + COL, LEFT + 3.0 * COL));
    assert_eq!(set("two"), (LEFT + 3.0 * COL, LEFT + 5.0 * COL));
    assert_eq!(set("12"), (LEFT, LEFT + 2.0 * COL));
    // A text goes on past them, a number does not.
    assert_eq!(shows(texts(&scene, "one")[0]), (0.0, 3.0));
    assert_eq!(shows(texts(&scene, "12")[0]), (0.0, 2.0));
    // No grid line is between them.
    let y = texts(&scene, "one")[0].rect.y + 5.0;
    let lines = |x: f32| {
        let over = |p: &[PathSeg]| match *p {
            [PathSeg::Move(a, from), PathSeg::Line(b, to)] => {
                a == x && b == x && from < y && y < to
            }
            _ => false,
        };
        scene.items.iter().any(|i| match i {
            ViewItem::Rules(path, _) => path.chunks(2).any(over),
            _ => false,
        })
    };
    assert!(lines(LEFT + COL) && !lines(LEFT + 2.0 * COL) && lines(LEFT + 3.0 * COL));
    // Scrolled half away it stays where it is.
    let rest = b.view(2, 0);
    assert_eq!(texts(&rest, "one")[0].rect.x, LEFT + PAD - COL);
}

#[test]
fn a_text_is_filled_justified_and_distributed__feat__sheet_grid_text_reach() {
    let mut b = Book::new();
    let (fill, justify, distribute) = (b.style("fill"), b.style("justify"), b.style("distributed"));
    let text = |t: &str| CellValue::Text(t.into());
    b.set((0, 0), text("ab-"), fill);
    b.set((0, 1), CellValue::Empty, fill);
    b.set((1, 0), text("words\nto justify"), justify);
    b.set((2, 0), text("words to spread"), distribute);
    b.looks.get_mut(&distribute).unwrap().indent_pt = Some(7.0);
    b.looks.get_mut(&justify).unwrap().v_align = Some("distributed".into());
    b.set((3, 0), text("one\nline"), PLAIN);
    let scene = b.view(0, 0);
    let filled = texts(&scene, "ab-")[0];
    assert_eq!((filled.h_align, filled.wrap), (HAlign::Repeated, false));
    assert_eq!(filled.rect.w, 2.0 * COL - 2.0 * PAD);
    assert_eq!(shows(filled), (0.0, 2.0));
    let justified = texts(&scene, "words\nto justify")[0];
    assert_eq!(
        (justified.h_align, justified.wrap),
        (HAlign::Justified, true)
    );
    assert_eq!(justified.v_align, VAlign::Distributed);
    assert_eq!(shows(justified), (0.0, 1.0));
    let spread = texts(&scene, "words to spread")[0];
    assert_eq!((spread.h_align, spread.wrap), (HAlign::Distributed, true));
    // An indent is on both sides.
    assert_eq!(
        (spread.rect.x, spread.rect.right()),
        (LEFT + PAD + 7.0, LEFT + COL - PAD - 7.0)
    );
    // A text that does not wrap has no lines.
    assert_eq!(texts(&scene, "oneline").len(), 1);
}

#[test]
fn a_merged_area_stops_a_text() {
    let mut b = Book::new();
    let center = b.style("center");
    b.set((0, 3), CellValue::Text(LONG.into()), center);
    let cell = |row, col| CellRef {
        sheet: 0,
        row,
        col,
        row_abs: false,
        col_abs: false,
    };
    b.model.sheet_mut(0).unwrap().merges.push(RangeRef {
        start: cell(0, 1),
        end: cell(1, 1),
    });
    assert_eq!(shows(texts(&b.view(0, 0), LONG)[0]).0, 2.0);
}
