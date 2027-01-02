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

//! Cells as a printed page shows them (sheet ADR 548): without what belongs
//! to a surface (headings that scroll, a frozen split, marks, the corners of
//! comments), and with the column letters and row numbers in a plain table
//! around them when the sheet prints its headings.

use paged_view_scene::{
    HAlign, PathSeg, Rgba, StrokeStyle, TextBox, TextRun, Underline, VAlign, ViewItem, ViewRect,
    ViewScene,
};

use super::{cells, objects, outline, panes, SheetObjects, SheetView};
use crate::GridScene;

/// How far a page's cells may draw past their edges: a border is on both
/// sides of its edge.
const EDGE: f32 = 1.5;

const LINE: f32 = 0.5;
const APART: Rgba = Rgba::rgb(0xD0D0D0);

/// The cells `grid` shows, from their corner, with what lies on them.
pub fn page_scene(grid: &GridScene, view: &SheetView, on: &SheetObjects<'_>) -> ViewScene {
    let mut out = ViewScene::new(view.width_pt, view.height_pt, Rgba::WHITE);
    for mut pane in panes(grid, view, 0.0, 0.0) {
        let c = pane.clip;
        pane.clip = ViewRect::new(c.x - EDGE, c.y - EDGE, c.w + 2.0 * EDGE, c.h + 2.0 * EDGE);
        out.items.push(ViewItem::PushClip(pane.clip));
        let before = out.items.len();
        cells::paint(&mut out, grid, view, &pane, None);
        // A text that goes on over the next page ends with the last column.
        for item in &mut out.items[before..] {
            if let ViewItem::Text(text) = item {
                text.ink = within(text.ink, c);
            }
        }
        objects::paint(&mut out, view, &pane, on, true);
        objects::paint(&mut out, view, &pane, on, false);
        out.items.push(ViewItem::PopClip);
    }
    out
}

/// What of a box is in another one.
fn within(a: ViewRect, b: ViewRect) -> ViewRect {
    let (x, y) = (a.x.max(b.x), a.y.max(b.y));
    let (right, bottom) = (a.right().min(b.right()), a.bottom().min(b.bottom()));
    ViewRect::new(x, y, (right - x).max(0.0), (bottom - y).max(0.0))
}

/// A printed heading: where it is along its strip, and what it says.
pub struct Strip {
    pub from: f32,
    pub to: f32,
    pub name: String,
}

/// The headings of a printed page.
pub struct Strips {
    /// Where the cells start: as wide as the row numbers, as high as the
    /// column letters.
    pub corner: (f32, f32),
    /// Where the table ends.
    pub end: (f32, f32),
    pub cols: Vec<Strip>,
    pub rows: Vec<Strip>,
}

impl Strips {
    /// Draw them in the workbook's own font, with a line around the table and
    /// one between the headings and the cells.
    pub fn paint(&self, out: &mut ViewScene, view: &SheetView) {
        let ((left, top), (right, bottom)) = (self.corner, self.end);
        let face = out.face(&view.font, 400, false);
        let mut apart = Vec::new();
        let mut names = Vec::new();
        for s in &self.cols {
            names.push((ViewRect::new(s.from, 0.0, s.to - s.from, top), &s.name));
            apart.extend([PathSeg::Move(s.from, 0.0), PathSeg::Line(s.from, top)]);
        }
        for s in &self.rows {
            names.push((ViewRect::new(0.0, s.from, left, s.to - s.from), &s.name));
            apart.extend([PathSeg::Move(0.0, s.from), PathSeg::Line(left, s.from)]);
        }
        out.items
            .push(ViewItem::Stroke(apart, StrokeStyle::solid(LINE, APART)));
        for (rect, name) in names {
            out.items.push(ViewItem::Text(TextBox {
                rect,
                ink: rect,
                h_align: HAlign::Center,
                v_align: VAlign::Bottom,
                runs: vec![TextRun {
                    face,
                    size: view.size_pt,
                    color: Rgba::BLACK,
                    underline: Underline::None,
                    strikethrough: false,
                    rise: 0.0,
                    text: name.clone(),
                }],
                ..Default::default()
            }));
        }
        let mut frame = outline(ViewRect::new(0.0, 0.0, right, bottom));
        frame.extend([
            PathSeg::Move(left, 0.0),
            PathSeg::Line(left, bottom),
            PathSeg::Move(0.0, top),
            PathSeg::Line(right, top),
        ]);
        out.items.push(ViewItem::Stroke(
            frame,
            StrokeStyle::solid(LINE, Rgba::BLACK),
        ));
    }
}
