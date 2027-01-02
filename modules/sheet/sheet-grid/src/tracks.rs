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

//! Where the rows and columns of a sheet start, and which of them a surface
//! scrolled by points shows first.
//!
//! Most tracks of a sheet have the default size. [`Tracks`] keeps the others
//! as runs of one size, hidden ones as a run of none, so a question costs a
//! search among the runs, whatever the sheet's length.

use sheet_core::{SheetId, SheetModel, Worksheet, MAX_COL, MAX_ROW};
use sheet_lower::DEFAULT_ROW_PT;

/// Less than this is left of a track by rounding only.
const ROUNDING_PT: f64 = 1e-6;

/// Tracks next to each other that have one size.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Run {
    first: u32,
    last: u32,
    size: f64,
    start: f64,
}

impl Run {
    fn end(&self) -> f64 {
        self.start + f64::from(self.last - self.first + 1) * self.size
    }
}

/// The rows or the columns of a sheet, in points from its corner.
#[derive(Debug, Clone, PartialEq)]
pub struct Tracks {
    /// The sheet's last track.
    last: u32,
    /// The size of a track that is in no run.
    size: f64,
    runs: Vec<Run>,
}

/// Both axes of a sheet.
#[derive(Debug, Clone, PartialEq)]
pub struct SheetTracks {
    pub rows: Tracks,
    pub cols: Tracks,
}

impl SheetTracks {
    pub fn of(model: &SheetModel, sheet: SheetId) -> Self {
        let ws = model.sheet(sheet);
        SheetTracks {
            rows: rows(ws),
            cols: cols(model, sheet, ws),
        }
    }
}

fn rows(ws: Option<&Worksheet>) -> Tracks {
    let Some(ws) = ws else {
        return Tracks::new(MAX_ROW, DEFAULT_ROW_PT, [].into_iter(), [].into_iter());
    };
    Tracks::new(
        MAX_ROW,
        DEFAULT_ROW_PT,
        ws.row_heights.iter().map(|(r, h)| (*r, *h)),
        ws.hidden_rows.union(&ws.filtered_rows).map(|r| (*r, *r)),
    )
}

fn cols(model: &SheetModel, sheet: SheetId, ws: Option<&Worksheet>) -> Tracks {
    // A column past the last one has no width of its own.
    let size = model.col_width_pt(sheet, MAX_COL + 1);
    let Some(ws) = ws else {
        return Tracks::new(MAX_COL, size, [].into_iter(), [].into_iter());
    };
    let mut hidden: Vec<(u32, u32)> = ws
        .col_meta
        .iter()
        .filter(|m| m.hidden && m.min <= m.max)
        .map(|m| (m.min, m.max))
        .collect();
    hidden.sort_unstable();
    Tracks::new(
        MAX_COL,
        size,
        ws.col_widths
            .keys()
            .map(|c| (*c, model.col_width_pt(sheet, *c))),
        hidden.into_iter(),
    )
}

impl Tracks {
    /// `sized` and `hidden` in the order of the tracks; hidden ranges may
    /// overlap.
    fn new(
        last: u32,
        size: f64,
        sized: impl Iterator<Item = (u32, f64)>,
        hidden: impl Iterator<Item = (u32, u32)>,
    ) -> Self {
        let mut out = Tracks {
            last,
            size,
            runs: Vec::new(),
        };
        let mut sized = sized.peekable();
        for (from, to) in hidden {
            while let Some((i, size)) = sized.next_if(|(i, _)| *i < from) {
                out.push(i, i, size);
            }
            while sized.next_if(|(i, _)| *i <= to).is_some() {}
            out.push(from, to, 0.0);
        }
        for (i, size) in sized {
            out.push(i, i, size);
        }
        out
    }

    /// Add `first..=last`, which starts at or after every run that is there,
    /// without the tracks they already hold.
    fn push(&mut self, first: u32, last: u32, size: f64) {
        let size = size.max(0.0);
        let before = self.runs.last().map(|r| r.last + 1);
        let first = before.map_or(first, |next| first.max(next));
        let last = last.min(self.last);
        if first > last {
            return;
        }
        let start = self.start(first);
        match self.runs.last_mut() {
            Some(run) if run.last + 1 == first && run.size == size => run.last = last,
            _ => self.runs.push(Run {
                first,
                last,
                size,
                start,
            }),
        }
    }

    /// The last run that starts at or before track `i`.
    fn run_before(&self, i: u32) -> Option<&Run> {
        let n = self.runs.partition_point(|r| r.first <= i);
        self.runs.get(n.checked_sub(1)?)
    }

    /// Where track `i` starts.
    pub fn start(&self, i: u32) -> f64 {
        match self.run_before(i) {
            None => f64::from(i) * self.size,
            Some(r) if i <= r.last => r.start + f64::from(i - r.first) * r.size,
            Some(r) => r.end() + f64::from(i - r.last - 1) * self.size,
        }
    }

    /// Where the last track ends.
    pub fn end(&self) -> f64 {
        self.start(self.last) + self.size(self.last)
    }

    /// The size of track `i`, 0 for a hidden one.
    pub fn size(&self, i: u32) -> f64 {
        match self.run_before(i) {
            Some(r) if i <= r.last => r.size,
            _ => self.size,
        }
    }

    /// The first track from `i` on that is not hidden.
    pub fn shown_from(&self, i: u32) -> Option<u32> {
        let mut i = i;
        // Runs of one size next to each other are one run, so the track
        // after a hidden run is shown.
        if let Some(r) = self.run_before(i).filter(|r| i <= r.last) {
            if r.size <= 0.0 {
                i = r.last + 1;
            }
        }
        (i <= self.last).then_some(i)
    }

    /// Where the tracks start that leave one shown track free after `i`.
    pub fn after_one(&self, i: u32) -> f64 {
        let next = |i: u32| self.shown_from(i.saturating_add(1)).unwrap_or(self.last);
        self.start(next(next(i)))
    }

    /// The last track that is not hidden; the first when all are.
    fn last_shown(&self) -> u32 {
        match self.runs.last() {
            Some(r) if r.last == self.last && r.size <= 0.0 => r.first.saturating_sub(1),
            _ => self.last,
        }
    }

    /// The shown track at `pt`, and how far into it that is.
    pub fn at(&self, pt: f64) -> (u32, f64) {
        let n = self.runs.partition_point(|r| r.start <= pt);
        let run = n.checked_sub(1).and_then(|n| self.runs.get(n));
        let (from, start, size) = match run {
            None => (0, 0.0, self.size),
            Some(r) if pt < r.end() => (r.first, r.start, r.size),
            Some(r) => (r.last + 1, r.end(), self.size),
        };
        let i = from.saturating_add(((pt - start) / size) as u32);
        let last = self.last_shown();
        if i >= last {
            return (last, (pt - self.start(last)).max(0.0));
        }
        let rest = (pt - self.start(i)).max(0.0);
        match self.shown_from(i + 1) {
            Some(next) if self.size(i) - rest < ROUNDING_PT => (next, 0.0),
            _ => (i, rest),
        }
    }

    /// The window of a surface that shows track `first` at its start,
    /// scrolled `scroll` into it, moved by `by` points: its first track and
    /// how far into that it is. Never before the first track after the
    /// `frozen` ones, never past the last.
    pub fn moved(&self, first: u32, scroll: f64, by: f64, frozen: u32) -> (u32, f64) {
        let finite = |v: f64| if v.is_finite() { v } else { 0.0 };
        let frozen = frozen.min(self.last);
        let first = first.clamp(frozen, self.last);
        let top = self.start(frozen);
        let end = self.start(self.last_shown()).max(top);
        let to = self.start(first) + finite(scroll).max(0.0) + finite(by);
        self.at(to.clamp(top, end))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::ColMeta;

    fn sheet() -> (SheetModel, SheetId) {
        let mut m = SheetModel::new();
        let s = m.add_sheet("Data");
        let ws = m.sheet_mut(s).unwrap();
        // Row 3 is 30 pt high, rows 5 to 7 are hidden (6 has a height).
        ws.row_heights.extend([(2, 30.0), (5, 40.0)]);
        ws.hidden_rows.extend([4, 5]);
        ws.filtered_rows.extend([5, 6]);
        ws.col_widths.insert(1, 20.0);
        ws.col_meta.push(ColMeta {
            min: 3,
            max: 4,
            hidden: true,
            ..Default::default()
        });
        (m, s)
    }

    /// Every track's start as a walk over the sheet finds it.
    #[test]
    fn a_track_starts_where_the_ones_before_it_end() {
        let (m, s) = sheet();
        let ws = m.sheet(s).unwrap();
        let t = SheetTracks::of(&m, s);
        let (mut x, mut y) = (0.0, 0.0);
        for i in 0..40 {
            assert_eq!(t.rows.start(i), y, "row {i}");
            assert_eq!(t.cols.start(i), x, "column {i}");
            let h = if ws.row_hidden(i) {
                0.0
            } else {
                sheet_lower::row_height_pt(Some(ws), i)
            };
            let w = if ws.col_hidden(i) {
                0.0
            } else {
                m.col_width_pt(s, i)
            };
            assert_eq!((t.rows.size(i), t.cols.size(i)), (h, w), "track {i}");
            (x, y) = (x + w, y + h);
        }
        assert_eq!(t.rows.runs.len(), 2);
    }

    #[test]
    fn a_window_moves_by_the_point_over_tracks_of_any_size() {
        let (m, s) = sheet();
        let rows = SheetTracks::of(&m, s).rows;
        assert_eq!(rows.moved(0, 0.0, 4.0, 0), (0, 4.0));
        assert_eq!(rows.moved(0, 14.0, 1.0, 0), (1, 0.0));
        assert_eq!(rows.moved(1, 5.0, 35.0, 0), (2, 25.0));
        // Rows 5 to 7 are hidden: after row 4 comes row 8.
        assert_eq!(rows.moved(3, 10.0, 7.0, 0), (7, 2.0));
        assert_eq!(rows.moved(7, 2.0, -7.0, 0), (3, 10.0));
        // A step there and back is none.
        let there = rows.moved(2, 0.1, 1_500_000.3, 0);
        let (i, rest) = rows.moved(there.0, there.1, -1_500_000.3, 0);
        assert!(i == 2 && (rest - 0.1).abs() < 1e-6, "{i} {rest}");
    }

    #[test]
    fn a_window_stays_on_the_sheet_and_after_its_frozen_tracks() {
        let (mut m, s) = sheet();
        let rows = SheetTracks::of(&m, s).rows;
        assert_eq!(rows.moved(9, 3.0, -1e9, 2), (2, 0.0));
        assert_eq!(rows.moved(0, 0.0, 0.0, 4), (7, 0.0), "row 5 is hidden");
        assert_eq!(rows.moved(9, 3.0, 1e12, 0), (MAX_ROW, 0.0));
        assert_eq!(rows.moved(9, 3.0, f64::NAN, 0), (9, 3.0));
        let ws = m.sheet_mut(s).unwrap();
        ws.hidden_rows.extend(100..=MAX_ROW);
        let rows = SheetTracks::of(&m, s).rows;
        assert_eq!(rows.moved(9, 3.0, 1e12, 0), (99, 0.0));
        assert_eq!(rows.shown_from(100), None);
        ws_all_hidden(&mut m, s);
        let rows = SheetTracks::of(&m, s).rows;
        assert_eq!(rows.moved(9, 3.0, 50.0, 0), (0, 0.0));
    }

    fn ws_all_hidden(m: &mut SheetModel, s: SheetId) {
        m.sheet_mut(s).unwrap().hidden_rows.extend(0..=MAX_ROW);
    }

    #[test]
    fn hidden_ranges_that_overlap_count_once() {
        let t = Tracks::new(
            100,
            10.0,
            [(4, 5.0), (9, 7.0)].into_iter(),
            [(2, 5), (4, 7), (8, 8)].into_iter(),
        );
        assert_eq!(t.start(8), 20.0);
        assert_eq!(t.start(10), 27.0);
        assert_eq!(t.shown_from(3), Some(9));
    }
}
