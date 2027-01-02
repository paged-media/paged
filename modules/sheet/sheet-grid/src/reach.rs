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

//! How far a cell's text goes: over the empty cells beside it, as it is
//! aligned, and over the ones it is centred across or fills with its own.

use sheet_core::{Align, Cell, CellValue, Worksheet};
use sheet_lower::{LoweredStyle, VisualStyleSource};

use crate::Tracks;

/// How many cells of a row are looked at beside a cell or a window.
const CELLS: usize = 64;

/// How far from a window a text that reaches into it may start, in points.
const FAR_PT: f64 = 3000.0;

/// A part of a sheet's width: points from the sheet's left edge.
pub type Extent = [f64; 2];

/// What a text takes beside its cell. `None` is the cell alone.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Reach {
    /// The cells it is set in: those it is centred across, or fills.
    pub across: Option<Extent>,
    /// Where its letters may show.
    pub ink: Option<Extent>,
}

/// Whether a style sets its value across the empty cells after it that have
/// the same alignment.
pub fn is_across(h_align: Option<&str>) -> bool {
    matches!(h_align, Some("centerContinuous" | "fill"))
}

/// The last column the value at `at` is set across: over the empty cells
/// after it in the same alignment, up to one that `is_merged`.
pub fn last_across(
    ws: &Worksheet,
    visual: &impl VisualStyleSource,
    (row, col): (u32, u32),
    h_align: &str,
    is_merged: impl Fn(u32) -> bool,
) -> u32 {
    let same = |cell: &Cell| {
        let style = visual.visual(cell.style);
        style.and_then(|v| v.h_align).as_deref() == Some(h_align)
    };
    let mut last = col;
    for (&(_, c), cell) in ws.cells.range((row, col + 1)..=(row, u32::MAX)).take(CELLS) {
        if c != last + 1 || cell.value != CellValue::Empty || is_merged(c) || !same(cell) {
            break;
        }
        last = c;
    }
    last
}

/// Whether a style breaks a text into lines as wide as its cell.
pub fn wraps(s: &LoweredStyle) -> bool {
    let justified = |a: &Option<String>| matches!(a.as_deref(), Some("justify" | "distributed"));
    s.wrap || justified(&s.h_align) || justified(&s.v_align)
}

/// The sides a text goes on to beyond its cell.
fn sides(align: Align, style: &LoweredStyle) -> (bool, bool) {
    let stays = wraps(style) || style.shrink || style.rotation.is_some();
    if stays || style.h_align.as_deref() == Some("fill") {
        return (false, false);
    }
    match align {
        Align::General | Align::Left => (false, true),
        Align::Right => (true, false),
        Align::Center => (true, true),
    }
}

/// A row of a sheet, as far as its texts go.
pub struct Row<'a, V> {
    pub ws: &'a Worksheet,
    pub cols: &'a Tracks,
    pub visual: &'a V,
    pub row: u32,
    /// The columns of the merged areas in the row.
    pub merged: Vec<(u32, u32)>,
}

impl<V: VisualStyleSource> Row<'_, V> {
    fn is_merged(&self, col: u32) -> bool {
        self.merged.iter().any(|m| (m.0..=m.1).contains(&col))
    }

    fn h_align(&self, cell: &Cell) -> Option<String> {
        self.visual.visual(cell.style).and_then(|v| v.h_align)
    }

    /// How far the value at `col` goes. `is_text` tells a text from a value
    /// that never leaves its cells, `taken` the columns beside it text cannot
    /// go into: the last one before it and the first one after it.
    pub fn of(
        &self,
        col: u32,
        (align, is_text): (Align, bool),
        style: &LoweredStyle,
        taken: impl Fn(u32, u32) -> (Option<u32>, Option<u32>),
    ) -> Reach {
        let h_align = style.h_align.as_deref().filter(|h| is_across(Some(h)));
        let last = match h_align {
            Some(h) if style.rotation.is_none() => {
                last_across(self.ws, self.visual, (self.row, col), h, |c| {
                    self.is_merged(c)
                })
            }
            _ => col,
        };
        let own = [self.cols.start(col), self.cols.start(last + 1)];
        let across = (last > col).then_some(own);
        let (left, right) = match is_text {
            true => sides(align, style),
            false => (false, false),
        };
        let mut ink = own;
        if left || right {
            let (before, after) = taken(col, last);
            if left {
                ink[0] = before.map_or(0.0, |c| self.cols.start(c + 1));
            }
            if right {
                ink[1] = after.map_or(self.cols.end(), |c| self.cols.start(c));
            }
        }
        let ink = (ink != own || across.is_some()).then_some(ink);
        Reach { across, ink }
    }

    /// The nearest cell before column `first` whose value may reach into it.
    pub fn before(&self, first: u32) -> Option<(u32, &Cell)> {
        let cells = self.ws.cells.range((self.row, 0)..(self.row, first));
        let (&(_, col), cell) = cells
            .rev()
            .take(CELLS)
            .find(|(_, cell)| cell.value != CellValue::Empty)?;
        let end = self.cols.start(col + 1);
        let near = self.cols.start(first) - end <= FAR_PT && end > self.cols.start(col);
        let free = !self.merged.iter().any(|m| m.0 < first && m.1 >= col);
        let reaches =
            matches!(cell.value, CellValue::Text(_)) || is_across(self.h_align(cell).as_deref());
        (near && free && reaches).then_some((col, cell))
    }

    /// The nearest cell after column `last` whose text may reach into it.
    pub fn after(&self, last: u32) -> Option<(u32, &Cell)> {
        let cells = self
            .ws
            .cells
            .range((self.row, last + 1)..=(self.row, u32::MAX));
        let (&(_, col), cell) = cells
            .take(CELLS)
            .find(|(_, cell)| cell.value != CellValue::Empty)?;
        let start = self.cols.start(col);
        let near = start - self.cols.start(last + 1) <= FAR_PT && self.cols.start(col + 1) > start;
        let free = !self.merged.iter().any(|m| m.0 <= col && m.1 > last);
        let text = matches!(cell.value, CellValue::Text(_));
        (near && free && text).then_some((col, cell))
    }
}
