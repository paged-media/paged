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

//! What a chart of a selection is made of: which cells are its values, which
//! label them and which name its series.
//!
//! As in Excel for Mac 16, asked with forty selections: texts and dates at
//! the left and at the top label, an empty corner cell makes labels of its
//! row and its column whatever is in them, and the series are in the
//! direction that has fewer of them, in rows when there are as many rows as
//! columns. Excel looks at the last row and the last column alone, so a text
//! among the values there makes labels of everything before it; here a row
//! or a column labels when most of it is no number.

use sheet_core::CellValue;
use sheet_format::FormatCache;

use super::super::fill::is_date_format;
use super::super::tables::a1_range;
use super::*;

/// The ranges of a chart, as `add_chart_at` takes them.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChartData {
    pub values: String,
    /// Empty when nothing labels the values.
    pub categories: String,
    /// `columns` or `rows`.
    pub series_in: &'static str,
    /// A cell for each series.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub names: Option<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Holds {
    Nothing,
    Number,
    Date,
    Text,
}

/// A rectangle of cells: top, left, bottom, right.
type Area = [u32; 4];

/// What the cells of a sheet hold.
struct Cells<'a> {
    model: &'a SheetModel,
    sheet: SheetId,
    formats: std::cell::RefCell<FormatCache>,
}

impl Cells<'_> {
    fn at(&self, row: u32, col: u32) -> Holds {
        let sheet = self.model.sheet(self.sheet);
        let Some(cell) = sheet.and_then(|s| s.cell(row, col)) else {
            return Holds::Nothing;
        };
        match &cell.value {
            CellValue::Empty => Holds::Nothing,
            CellValue::Number(n) => {
                let code = self.model.styles.num_fmt_of(cell.style);
                match is_date_format(&mut self.formats.borrow_mut(), code, *n) {
                    true => Holds::Date,
                    false => Holds::Number,
                }
            }
            // One counts as the number the chart draws for it.
            CellValue::Bool(_) | CellValue::Error(_) => Holds::Number,
            _ => Holds::Text,
        }
    }

    fn any(&self, [top, left, bottom, right]: Area) -> bool {
        (top..=bottom).any(|r| (left..=right).any(|c| self.at(r, c) != Holds::Nothing))
    }

    /// Whether more of an area labels than counts.
    fn labels(&self, [top, left, bottom, right]: Area) -> bool {
        let (mut for_, mut against) = (0u32, 0u32);
        for cell in (top..=bottom).flat_map(|r| (left..=right).map(move |c| (r, c))) {
            match self.at(cell.0, cell.1) {
                Holds::Text | Holds::Date => for_ += 1,
                Holds::Number => against += 1,
                Holds::Nothing => {}
            }
        }
        for_ > against
    }

    /// The cells around one that touch each other, up to an empty row and an
    /// empty column on every side.
    fn region(&self, row: u32, col: u32, end: (u32, u32)) -> Area {
        let [mut top, mut left, mut bottom, mut right] = [row, col, row, col];
        loop {
            // Down and up as far as it goes before the sides are looked at
            // again: a side is as long as the sheet.
            let (l, r) = (left.saturating_sub(1), (right + 1).min(end.1));
            while bottom < end.0 && self.any([bottom + 1, l, bottom + 1, r]) {
                bottom += 1;
            }
            while top > 0 && self.any([top - 1, l, top - 1, r]) {
                top -= 1;
            }
            let (t, b) = (top.saturating_sub(1), (bottom + 1).min(end.0));
            let more_left = left > 0 && self.any([t, left - 1, b, left - 1]);
            let more_right = right < end.1 && self.any([t, right + 1, b, right + 1]);
            left -= u32::from(more_left);
            right += u32::from(more_right);
            if !more_left && !more_right {
                return [top, left, bottom, right];
            }
        }
    }

    /// How many rows at the top and columns at the left label the rest.
    fn headings(&self, [top, left, bottom, right]: Area) -> (u32, u32) {
        let (rows, cols) = (bottom - top + 1, right - left + 1);
        let corner = rows > 1 && cols > 1 && self.at(top, left) == Holds::Nothing;
        // The first row may name the columns, whatever they hold.
        let below = if rows > 1 { top + 1 } else { top };
        let mut side = 0;
        while side + 1 < cols {
            let c = left + side;
            let more = self.labels([below, c, bottom, c]);
            // Dates beside the first labels are values or labels as well;
            // Excel labels with them.
            if !more && !(corner && side == 0) {
                break;
            }
            side += 1;
        }
        let from = left + side;
        let names = |r: u32| {
            let mut held = (from..=right).map(|c| self.at(r, c));
            let texts = held
                .clone()
                .filter(|h| *h != Holds::Nothing)
                .all(|h| h == Holds::Text || h == Holds::Date);
            let text = held.clone().any(|h| h == Holds::Text);
            // Dates name columns of numbers, not columns of dates.
            let date = held.any(|h| h == Holds::Date);
            texts && (text || (date && self.at(r + 1, right) == Holds::Number))
        };
        let mut head = u32::from(corner);
        for r in top..bottom {
            // A row of names after the first has no label of its own.
            if r > top && (side == 0 || self.any([r, left, r, from - 1])) {
                break;
            }
            if names(r) {
                head = r - top + 1;
            }
        }
        (head, side)
    }
}

impl SheetSession {
    /// What a chart of `range` on `sheet` is made of. One cell stands for the
    /// cells around it that touch each other.
    pub fn chart_data(&self, sheet: u16, range: &str) -> Result<ChartData, SessionError> {
        let none =
            || SessionError("There are no numbers in these cells to make a chart of.".into());
        let (on, at) = self.resolve_range(sheet, range)?;
        if on != sheet {
            return Err(SessionError(
                "These cells are on another sheet. A chart is made on the sheet of its data."
                    .into(),
            ));
        }
        let model = self.engine().model();
        let ws = model.sheet(sheet).ok_or_else(none)?;
        let used = ws.used_range().ok_or_else(none)?;
        let end = (used.row1, used.col1);
        let (top, left) = (at.r0.min(at.r1), at.c0.min(at.c1));
        let (bottom, right) = (at.r0.max(at.r1), at.c0.max(at.c1));
        let cells = Cells {
            model,
            sheet,
            formats: Default::default(),
        };
        let merged = ws.merges.iter().map(|m| m.normalized()).any(|m| {
            (m.start.row, m.start.col, m.end.row, m.end.col) == (top, left, bottom, right)
        });
        let [mut top, mut left, mut bottom, mut right] =
            match (top, left) == (bottom, right) || merged {
                true => cells.region(top, left, end),
                false => [top, left, bottom.min(end.0), right.min(end.1)],
            };
        while bottom > top && !cells.any([bottom, left, bottom, right]) {
            bottom -= 1;
        }
        while top < bottom && !cells.any([top, left, top, right]) {
            top += 1;
        }
        while right > left && !cells.any([top, right, bottom, right]) {
            right -= 1;
        }
        while left < right && !cells.any([top, left, bottom, left]) {
            left += 1;
        }
        if top > bottom || left > right {
            return Err(none());
        }
        let (head, side) = cells.headings([top, left, bottom, right]);
        let (from_row, from_col) = (top + head, left + side);
        let counts = |r, c| matches!(cells.at(r, c), Holds::Number | Holds::Date);
        if !(from_row..=bottom).any(|r| (from_col..=right).any(|c| counts(r, c))) {
            return Err(none());
        }
        let in_columns = bottom - from_row > right - from_col;
        let a1 = |[t, l, b, r]: Area| match (t, l) == (b, r) {
            true => super::super::a1_of(t, l),
            false => a1_range((t, l, b, r)),
        };
        let across = (head > 0).then(|| [top, from_col, from_row - 1, right]);
        let down = (side > 0).then(|| [from_row, left, bottom, from_col - 1]);
        // Each series has the name next to its values.
        let (labels, names) = match in_columns {
            true => (down, across.map(|a| [from_row - 1, a[1], a[2], a[3]])),
            false => (across, down.map(|d| [d[0], from_col - 1, d[2], d[3]])),
        };
        Ok(ChartData {
            values: a1([from_row, from_col, bottom, right]),
            categories: labels.map(a1).unwrap_or_default(),
            series_in: if in_columns { "columns" } else { "rows" },
            names: names.map(a1),
        })
    }
}
