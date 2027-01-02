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

//! How far a sheet is used, as its print goes.

use std::cell::RefCell;
use std::collections::HashMap;

use sheet_core::{Align, Cell, CellValue, SheetId, StyleId};
use sheet_grid::{last_across, SheetTracks};
use sheet_lower::{VisualAttrs, VisualStyleSource};

use super::pages::Span;
use super::{Lying, SheetSession};

/// The space beside a cell's text.
const PAD_PT: f64 = 2.25;

/// What of a style counts here.
#[derive(Clone, Copy, Default)]
struct Style {
    /// An empty cell in it shows something.
    shows: bool,
    /// Where a text that may go on over the cells to the right starts from.
    spills: Option<Spill>,
    bold: bool,
    size: f64,
}

/// How a text is set that may go on over the cells to the right.
#[derive(Clone, Copy, PartialEq)]
enum Spill {
    Left,
    Center,
    /// Centred across the empty cells after it too.
    Across,
}

/// What a sheet prints: the cells that show something and the boxes of what
/// reaches over several.
pub(super) struct Used<'a> {
    session: &'a SheetSession,
    sheet: SheetId,
    styles: RefCell<HashMap<StyleId, Style>>,
    /// The rows and columns of areas and objects.
    boxes: Vec<(Span, Span)>,
    /// The last row and the last column of the cells.
    last: Option<(u32, u32)>,
}

impl<'a> Used<'a> {
    pub fn of(
        session: &'a SheetSession,
        sheet: SheetId,
        tracks: &SheetTracks,
        lying: &Lying,
    ) -> Self {
        let mut out = Used {
            session,
            sheet,
            styles: RefCell::default(),
            boxes: Vec::new(),
            last: None,
        };
        let Some(ws) = session.engine().model().sheet(sheet) else {
            return out;
        };
        // Row by row: a text goes on over the cells to the right only when it
        // is the last of its row.
        let mut before: Option<((u32, u32), &Cell)> = None;
        let mut spilled = Vec::new();
        let mut row_ends = |before: Option<((u32, u32), &Cell)>| {
            if let Some((at, cell)) = before {
                spilled.extend(out.spill(tracks, at, cell).map(|to| (at, to)));
            }
        };
        let mut last: Option<(u32, u32)> = None;
        for (&(row, col), cell) in &ws.cells {
            if !out.shows(cell) {
                continue;
            }
            let (r, c) = last.unwrap_or_default();
            last = Some((r.max(row), c.max(col)));
            if before.is_some_and(|(at, _)| at.0 != row) {
                row_ends(before);
            }
            before = Some(((row, col), cell));
        }
        row_ends(before);
        let last_col = last.map_or(0, |l| l.1);
        let further = spilled.into_iter().filter(|(_, to)| *to > last_col);
        out.boxes
            .extend(further.map(|((row, col), to)| ((row, row), (col, to))));
        out.last = last;
        for m in &ws.merges {
            let m = m.normalized();
            let first = ws.cells.get(&(m.start.row, m.start.col));
            if first.is_some_and(|c| out.shows(c)) {
                let (rows, cols) = ((m.start.row, m.end.row), (m.start.col, m.end.col));
                out.boxes.push((rows, cols));
            }
        }
        for t in &ws.tables {
            let t = t.range.normalized();
            out.boxes
                .push(((t.start.row, t.end.row), (t.start.col, t.end.col)));
        }
        let over = |tracks: &sheet_grid::Tracks, from: f64, size: f64| {
            let to = (from + size - 1e-3).max(from);
            (tracks.at(from).0, tracks.at(to).0)
        };
        out.boxes.extend(
            lying
                .printed()
                .map(|(_, o)| (over(&tracks.rows, o.y, o.h), over(&tracks.cols, o.x, o.w))),
        );
        out
    }

    fn style(&self, id: StyleId) -> Style {
        *self.styles.borrow_mut().entry(id).or_insert_with(|| {
            let visual = self.session.doc.visual_styles.visual(id);
            let v = visual.unwrap_or_default();
            let align = self.session.engine().model().styles.style(id).align;
            Style {
                shows: shows(&v),
                spills: spills(align, &v),
                bold: v.bold,
                size: v.font_size_pt.unwrap_or_else(|| self.session.normal_size()),
            }
        })
    }

    fn shows(&self, cell: &Cell) -> bool {
        cell.value != CellValue::Empty || cell.formula.is_some() || self.style(cell.style).shows
    }

    /// The last column a cell's text reaches over, when that is another one.
    fn spill(&self, tracks: &SheetTracks, (row, col): (u32, u32), cell: &Cell) -> Option<u32> {
        let CellValue::Text(text) = &cell.value else {
            return None;
        };
        let style = self.style(cell.style);
        let start = |col| tracks.cols.start(col);
        let middle = |last| (start(col) + start(last + 1)) / 2.0;
        let width = width(text, &style);
        let end = match style.spills? {
            Spill::Left => start(col) + PAD_PT + width,
            Spill::Center => middle(col) + width / 2.0,
            Spill::Across => {
                let ws = self.session.engine().model().sheet(self.sheet)?;
                let visual = &self.session.doc.visual_styles;
                let last = last_across(ws, visual, (row, col), "centerContinuous", |_| false);
                middle(last) + width / 2.0
            }
        };
        let to = tracks.cols.at(end).0;
        (end > tracks.cols.start(col + 1) && to > col).then_some(to)
    }

    /// The last row and the last column that show something.
    pub fn end(&self) -> Option<(u32, u32)> {
        let boxes = self.boxes.iter().map(|(rows, cols)| (rows.1, cols.1));
        let all = boxes.chain(self.last);
        all.reduce(|a, b| (a.0.max(b.0), a.1.max(b.1)))
    }

    /// Whether anything shows in a part of the sheet.
    pub fn any(&self, rows: Span, cols: Span) -> bool {
        let meet = |a: Span, b: Span| a.0 <= b.1 && b.0 <= a.1;
        if self
            .boxes
            .iter()
            .any(|(r, c)| meet(*r, rows) && meet(*c, cols))
        {
            return true;
        }
        let ws = self.session.engine().model().sheet(self.sheet);
        ws.is_some_and(|ws| {
            let mut cells = ws.cells.range((rows.0, 0)..=(rows.1, u32::MAX));
            cells.any(|((_, c), cell)| (cols.0..=cols.1).contains(c) && self.shows(cell))
        })
    }
}

fn shows(v: &VisualAttrs) -> bool {
    let b = &v.border_lines;
    let lines = [
        &b.top,
        &b.right,
        &b.bottom,
        &b.left,
        &b.diagonal_up,
        &b.diagonal_down,
    ];
    v.fill_rgb.is_some()
        || v.fill_pattern.is_some()
        || v.fill_gradient.is_some()
        || v.border_top
        || v.border_right
        || v.border_bottom
        || v.border_left
        || lines.iter().any(|l| l.is_some())
}

fn spills(align: Align, v: &VisualAttrs) -> Option<Spill> {
    let across = match v.h_align.as_deref() {
        None | Some("general" | "left" | "center") => false,
        Some("centerContinuous") => true,
        _ => return None,
    };
    let justified = matches!(v.v_align.as_deref(), Some("justify" | "distributed"));
    if v.wrap || justified || v.shrink || v.rotation.unwrap_or(0) != 0 {
        return None;
    }
    match align {
        _ if across => Some(Spill::Across),
        Align::General | Align::Left => Some(Spill::Left),
        Align::Center => Some(Spill::Center),
        Align::Right => None,
    }
}

/// About how wide a text is. The page is not drawn here, so the letters are
/// not measured: each counts as wide as its like in the usual faces.
fn width(text: &str, style: &Style) -> f64 {
    let first = text.lines().next().unwrap_or_default();
    let ems: f64 = first
        .chars()
        .map(|c| match c {
            'i' | 'j' | 'l' | 'I' | '.' | ',' | ':' | ';' | '\'' | '!' | '|' | ' ' => 0.24,
            'f' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' | '/' | '"' => 0.33,
            'm' | 'w' | 'M' | 'W' | '@' | '%' => 0.82,
            c if c.is_ascii_uppercase() => 0.58,
            c if c as u32 >= 0x1100 => 1.0,
            _ => 0.5,
        })
        .sum();
    ems * style.size * if style.bold { 1.04 } else { 1.0 }
}
