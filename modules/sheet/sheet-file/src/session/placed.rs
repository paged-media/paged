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

//! What a placed table shows of the workbook (sheet ADR 510, 522, 536): its
//! range, or the window of the sheet that fits its frames, with the
//! pictures, shapes and sparklines in the cells.

use sheet_core::width::WidthRule;
use sheet_lower::LoweredContent;

use super::ops::{FramePageSpec, TracksSpec};
use super::{FrameBoxArg, LowerOptions, SessionError, SheetInfo, SheetSession};
use crate::page::binding::{Print, Sizing};
use crate::page::content::{PageContent, PageSparkline};

/// The grid's own padding of a cell's text (pt), which a frame page sets the
/// text with.
pub(super) const TEXT_PAD_PT: f64 = 3.0;

/// The height (pt) printed headings take from a frame.
const HEADING_ROW_PT: f64 = 15.0;

/// The rows one placement puts on pages at most. The engine adds 2,000 pages
/// at most, and a document is slow to work in long before.
pub const MAX_PLACED_ROWS: u32 = 10_000;

/// The cells one placement makes at most: as many rows as that of the
/// columns A to Z, fewer of a wider range. Each cell of a table takes room
/// in the document, an empty one too.
pub const MAX_PLACED_CELLS: u32 = MAX_PLACED_ROWS * 26;

impl SheetInfo {
    /// The cells it uses, from A1; that cell for an empty sheet.
    pub fn used_range(&self) -> String {
        if self.rows == 0 || self.cols == 0 {
            return "A1".into();
        }
        let end = sheet_core::format_a1(self.rows - 1, self.cols - 1, false, false);
        format!("A1:{end}")
    }
}

/// A window of a sheet as its frames show it.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageWindow {
    pub content: PageContent,
    /// The cells it covers, A1; none when it shows none.
    pub range: Option<String>,
    /// The first sheet row of each frame.
    pub starts: Vec<u32>,
}

/// The part of a longer range one placement takes.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct FirstRows {
    pub range: String,
    pub shown: u32,
    pub total: u32,
}

/// The cells a frame page covers, its printed headings aside.
fn covered(content: &LoweredContent) -> Option<String> {
    let sheet = |i: &u32| *i != sheet_lower::HEADING_INDEX;
    let rows = || content.rows.iter().map(|r| r.index).filter(sheet);
    let cols = || content.cols.iter().map(|c| c.index).filter(sheet);
    let a1 = |r, c| sheet_core::format_a1(r, c, false, false);
    Some(format!(
        "{}:{}",
        a1(rows().min()?, cols().min()?),
        a1(rows().max()?, cols().max()?)
    ))
}

impl SheetSession {
    /// What `ask` answers; or what it answered under the earlier width rule,
    /// when that is what the page shows (`shown`) and the present answer is
    /// not. Nothing but the rule has changed then, and a placed table keeps
    /// its widths until the workbook changes what it shows (sheet ADR 544).
    pub fn as_shown<T>(
        &mut self,
        ask: impl Fn(&SheetSession) -> T,
        shown: impl Fn(&T) -> bool,
    ) -> T {
        let now = ask(self);
        if shown(&now) {
            return now;
        }
        self.set_width_rule(WidthRule::Earlier);
        let earlier = ask(self);
        self.set_width_rule(WidthRule::Excel);
        if shown(&earlier) {
            earlier
        } else {
            now
        }
    }

    /// Which rule column widths follow. Everything but the comparison with
    /// what a document recorded asks under [`WidthRule::Excel`].
    pub fn set_width_rule(&mut self, rule: WidthRule) {
        self.engine_mut().set_width_rule(rule);
    }

    /// A frame page with what sits over its cells. One lowered without
    /// gridlines says so to the table writer.
    fn frame_page(&self, sheet: u16, cells: LoweredContent) -> PageContent {
        let sparklines = self
            .list_sparklines(sheet)
            .into_iter()
            .filter_map(|s| {
                let w_pt = cells.cols.iter().find(|c| c.index == s.col)?.width_pt;
                let h_pt = cells.rows.iter().find(|r| r.index == s.row)?.height_pt;
                let prims = self.sparkline_geometry(sheet, s.row, s.col, w_pt, h_pt)?;
                (!prims.is_empty()).then_some(PageSparkline {
                    row: s.row,
                    col: s.col,
                    w_pt,
                    h_pt,
                    prims,
                })
            })
            .collect();
        PageContent {
            pictures: self.page_pictures(sheet, &cells),
            shapes: self.page_shapes(sheet, &cells),
            text_inset_pt: Some(TEXT_PAD_PT),
            no_gridlines: cells.rules.h.is_empty() && cells.rules.v.is_empty(),
            sparklines,
            cells,
        }
    }

    /// `range` cut to the rows a placement takes; none when it fits.
    pub fn first_rows(&self, sheet: u16, range: &str) -> Result<Option<FirstRows>, SessionError> {
        let (at, r) = self.resolve_range(sheet, range)?;
        let (top, total) = (r.r0.min(r.r1), r.r0.abs_diff(r.r1) + 1);
        let wide = r.c0.abs_diff(r.c1) + 1;
        let shown = (MAX_PLACED_CELLS / wide).clamp(1, MAX_PLACED_ROWS);
        if total <= shown {
            return Ok(None);
        }
        let a1 = |r, c| sheet_core::format_a1(r, c, false, false);
        let of = match self.engine().model().sheets.get(usize::from(at)) {
            Some(s) if at != sheet => format!("{}!", sheet_xlsx::structure::quote_sheet(&s.name)),
            _ => String::new(),
        };
        Ok(Some(FirstRows {
            range: format!(
                "{of}{}:{}",
                a1(top, r.c0.min(r.c1)),
                a1(top + shown - 1, r.c0.max(r.c1))
            ),
            shown,
            total,
        }))
    }

    /// What a table bound to `range` shows: the range as it is, or, for one
    /// that takes the sheet's own look, its rows and columns as a frame page.
    pub fn placed_range(
        &self,
        sheet: u16,
        range: &str,
        sizing: Sizing,
        print: Print,
    ) -> Result<PageContent, SessionError> {
        if !sizing.sheet_sized() {
            let opts = LowerOptions {
                include_grid_rules: Some(true),
                header_rows: None,
            };
            return Ok(self.get_range_page(sheet, range, opts)?.into());
        }
        let (sheet, r) = self.resolve_range(sheet, range)?;
        let cells = self.get_tracks_page(
            sheet,
            TracksSpec {
                rows: (r.r0.min(r.r1)..=r.r0.max(r.r1)).collect(),
                cols: (r.c0.min(r.c1)..=r.c0.max(r.c1)).collect(),
                print_headings: print.headings,
                print_gridlines: print.gridlines,
                ..TracksSpec::default()
            },
        )?;
        Ok(self.frame_page(sheet, cells))
    }

    /// What a window shows from its first cell: the whole rows and columns
    /// that fit its box, or, over a chain of frames, the first one's columns
    /// and the rows that fill every frame in turn, the frozen ones repeated.
    /// `trim` (pt) is taken off the last box: the laid-out table did not fit
    /// it.
    pub fn placed_window(
        &self,
        sheet: u16,
        first: (u32, u32),
        boxes: &[FrameBoxArg],
        trim: f64,
        print: Print,
    ) -> Result<PageWindow, SessionError> {
        self.validate_sheet(sheet)?;
        let mut heights: Vec<f64> = boxes.iter().map(|b| b.height_pt).collect();
        let (Some(head), Some(last)) = (boxes.first(), heights.last_mut()) else {
            return Err(SessionError("a window needs a frame".into()));
        };
        if trim > 0.0 {
            *last = (*last - trim).max(1.0);
        }
        let (top_row, left_col) = first;
        if heights.len() == 1 {
            let cells = self.get_frame_page(
                sheet,
                FramePageSpec {
                    top_row,
                    left_col,
                    width_pt: head.width_pt,
                    height_pt: heights[0].max(1.0),
                    print_headings: print.headings,
                    print_gridlines: print.gridlines,
                    ..FramePageSpec::default()
                },
            )?;
            return Ok(PageWindow {
                range: covered(&cells),
                content: self.frame_page(sheet, cells),
                starts: Vec::new(),
            });
        }
        let stored = self.doc.freeze_panes_of(sheet);
        let win = self.get_frame_window(
            sheet,
            sheet_grid::FrameWindowSpec {
                top_row,
                left_col,
                width_pt: head.width_pt,
                height_pt: heights.iter().sum(),
                freeze_rows: stored.rows,
                freeze_cols: stored.cols,
            },
        )?;
        let frozen = (win.frozen_rows as usize).min(win.rows.len());
        let headings = if print.headings { HEADING_ROW_PT } else { 0.0 };
        let header: f64 = win.row_heights_pt[..frozen].iter().sum::<f64>() + headings;
        let body = &win.rows[frozen..];
        let tall = &win.row_heights_pt[frozen..];
        let mut rows = win.rows[..frozen].to_vec();
        let mut starts = Vec::with_capacity(heights.len());
        let mut i = 0;
        for height in heights {
            starts.push(body.get(i).or(body.last()).copied().unwrap_or(top_row));
            let mut room = height - header;
            let from = i;
            // At least one row: one taller than its frame runs over rather
            // than holding up the chain.
            while i < body.len() && (tall[i] <= room || i == from) {
                room -= tall[i];
                i += 1;
            }
            rows.extend(&body[from..i]);
        }
        let cells = self.get_tracks_page(
            sheet,
            TracksSpec {
                rows,
                cols: win.cols,
                header_rows: win.frozen_rows,
                frozen_cols: win.frozen_cols,
                print_headings: print.headings,
                print_gridlines: print.gridlines,
            },
        )?;
        Ok(PageWindow {
            range: covered(&cells),
            content: self.frame_page(sheet, cells),
            starts,
        })
    }
}
