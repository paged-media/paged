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

//! Printing (sheet ADR 548): how a sheet is printed, which pages that makes,
//! and each page as a scene.
//!
//! A printed page is drawn as a surface draws the worksheet, so it looks the
//! same: the preview shows the scene and the engine writes the PDF from it.
//! Which cells are on which page follows from the sizes of the rows and
//! columns alone, so a long sheet is divided without drawing any of it.

mod draw;
mod pages;
mod papers;
mod setup;
#[cfg(test)]
mod tests;
mod text;
mod used;

use std::cell::RefCell;
use std::rc::Rc;

use sheet_core::{SheetId, SheetState};
use sheet_grid::SheetTracks;
use sheet_xlsx::parts::page_setup::PageSetup;

pub use draw::PageViewOptions;
pub(super) use papers::turned;
pub use papers::{papers, PaperSize};
pub(super) use setup::room;
pub use setup::{
    Breaks, Centered, Fit, HeadFootText, MarginsPt, PageSetupInfo, PageSetupPatch, Paper, Sections,
    Titles,
};

use super::{SessionError, SheetSession};
use crate::session::drawn::Lying;
use pages::{Axis, Span};
use setup::Area;
use used::Used;

/// More pages than this are refused: something far away on the sheet makes
/// them, and nobody prints them.
const MOST_PAGES: u64 = 50_000;

/// What is printed.
#[derive(serde::Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PrintScope {
    /// The sheet; without one every sheet that is not hidden.
    pub sheet: Option<u16>,
    /// The areas of it, in A1, instead of the sheet's own print areas.
    pub ranges: Option<Vec<String>>,
}

/// A page of a print.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrintPage {
    pub sheet: u16,
    /// The number a header or footer shows for it.
    pub number: u32,
    /// It is a chartsheet, which has no cells.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub chart: bool,
    /// The first and the last row and column it shows, zero-based.
    pub rows: Span,
    pub cols: Span,
    /// The rows and columns it repeats before them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title_rows: Option<Span>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title_cols: Option<Span>,
    /// The paper as it is turned, in points.
    pub width: f64,
    pub height: f64,
    /// The size of the cells, in percent.
    pub scale: u32,
}

/// A sheet of a print: all its pages depend on.
#[derive(Debug, Clone)]
struct Printed {
    sheet: SheetId,
    setup: PageSetup,
    areas: Vec<Area>,
    /// The areas are the whole sheet: pages at its end that show nothing are
    /// left out.
    whole: bool,
    titles: (Option<Span>, Option<Span>),
    tracks: Rc<SheetTracks>,
    lying: Rc<Lying>,
}

impl PartialEq for Printed {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.tracks, &other.tracks)
            && Rc::ptr_eq(&self.lying, &other.lying)
            && (self.sheet, self.whole, &self.areas, self.titles)
                == (other.sheet, other.whole, &other.areas, other.titles)
            && self.setup == other.setup
    }
}

/// A divided print.
#[derive(Debug)]
struct Run {
    sheets: Vec<Printed>,
    pages: Vec<PrintPage>,
    /// For each page its sheet in `sheets`, and whether it is that one's
    /// first.
    of: Vec<(usize, bool)>,
    /// How wide the row numbers and how high the column letters of each sheet
    /// are.
    headings: Vec<(f64, f64)>,
}

/// The last print that was divided: a preview asks for one page of it after
/// another.
#[derive(Debug, Default)]
pub(in crate::session) struct PrintCache(RefCell<Option<Rc<Run>>>);

impl SheetSession {
    /// The pages `scope` prints as. None when there is nothing on its sheets.
    pub fn print_pages(&self, scope: &PrintScope) -> Result<Vec<PrintPage>, SessionError> {
        Ok(self.run(scope)?.pages.clone())
    }

    fn run(&self, scope: &PrintScope) -> Result<Rc<Run>, SessionError> {
        let sheets = match (scope.sheet, &scope.ranges) {
            (Some(sheet), _) => vec![self.printed(sheet, scope.ranges.as_deref())?],
            (None, Some(_)) => {
                return Err(SessionError(
                    "An area is printed of one sheet: say which.".into(),
                ))
            }
            (None, None) => {
                let all = self.engine().model().sheets.iter().enumerate();
                all.filter(|(_, ws)| ws.state == SheetState::Visible)
                    .map(|(i, _)| self.printed(i as u16, None))
                    .collect::<Result<_, _>>()?
            }
        };
        let last = self.view.print.0.borrow().clone();
        if let Some(last) = last.filter(|l| l.sheets == sheets) {
            return Ok(last);
        }
        let run = Rc::new(self.divide(sheets)?);
        *self.view.print.0.borrow_mut() = Some(run.clone());
        Ok(run)
    }

    fn printed(&self, sheet: u16, ranges: Option<&[String]>) -> Result<Printed, SessionError> {
        self.check_sheet(sheet)?;
        if ranges.is_some() && self.is_chart_tab(sheet) {
            return Err(SessionError(
                "A chart sheet has no cells: print all of it.".into(),
            ));
        }
        let areas = match ranges {
            Some(ranges) => ranges
                .iter()
                .map(|r| self.area(sheet, r))
                .collect::<Result<Vec<_>, _>>()?,
            None => self.areas_of(sheet),
        };
        Ok(Printed {
            sheet,
            setup: self.doc.page_setup(sheet),
            whole: areas.is_empty(),
            areas,
            titles: self.titles_of(sheet),
            tracks: self.tracks_of(sheet),
            lying: self.lying_on(sheet),
        })
    }

    fn divide(&self, sheets: Vec<Printed>) -> Result<Run, SessionError> {
        let (mut pages, mut of) = (Vec::new(), Vec::new());
        let mut headings = Vec::new();
        let mut next = 1;
        for (i, p) in sheets.iter().enumerate() {
            let number = p.setup.first_page.unwrap_or(next);
            let room = MOST_PAGES - pages.len() as u64;
            let (own, heading) = self.pages_of(p, number, room)?;
            headings.push(heading);
            next = number.saturating_add(own.len() as u32);
            of.extend((0..own.len()).map(|k| (i, k == 0)));
            pages.extend(own);
        }
        Ok(Run {
            sheets,
            pages,
            of,
            headings,
        })
    }

    /// The pages of one sheet, at most `room`, and the size of its headings.
    fn pages_of(
        &self,
        p: &Printed,
        first: u32,
        room: u64,
    ) -> Result<(Vec<PrintPage>, (f64, f64)), SessionError> {
        if self.is_chart_tab(p.sheet) {
            let (width, height) = papers::turned(&p.setup);
            let page = PrintPage {
                sheet: p.sheet,
                number: first,
                chart: true,
                rows: (0, 0),
                cols: (0, 0),
                title_rows: None,
                title_cols: None,
                width,
                height,
                scale: 100,
            };
            return Ok((vec![page], (0.0, 0.0)));
        }
        // An area of whole rows or columns ends where the sheet does.
        let open = p.areas.iter().any(|a| a.is_open());
        let used = (p.whole || open).then(|| Used::of(self, p.sheet, &p.tracks, &p.lying));
        let end = used.as_ref().and_then(Used::end);
        let areas: Vec<Area> = match (p.whole, end) {
            (true, None) => return Ok((Vec::new(), (0.0, 0.0))),
            (true, Some(end)) => vec![Area::new((0, 0), end)],
            (false, end) => {
                let cut = p.areas.iter().filter_map(|a| a.within(end));
                cut.collect()
            }
        };
        let (width, height) = papers::turned(&p.setup);
        let room_pt = setup::room(&p.setup, (width, height));
        let heading = self.heading(p, &areas);
        let axes = |scale: u32| {
            let pt = |v: f64| v * 100.0 / f64::from(scale);
            let (wide, tall) = p.setup.fit.unwrap_or((0, 0));
            let fixed = |fitted: u32, breaks: &[u32]| match fitted {
                0 => breaks.to_vec(),
                // Excel leaves the breaks out where it makes the pages fit.
                _ => Vec::new(),
            };
            (
                Axis {
                    tracks: &p.tracks.rows,
                    titles: p.titles.0,
                    breaks: fixed(tall, &p.setup.row_breaks),
                    room: pt(room_pt.1) - heading.1,
                },
                Axis {
                    tracks: &p.tracks.cols,
                    titles: p.titles.1,
                    breaks: fixed(wide, &p.setup.col_breaks),
                    room: pt(room_pt.0) - heading.0,
                },
            )
        };
        let scale = match p.setup.fit {
            None => p.setup.scale,
            Some((wide, tall)) => pages::largest(|scale| {
                let (rows, cols) = axes(scale);
                areas.iter().all(|a| {
                    (wide == 0 || cols.fits(a.cols, wide)) && (tall == 0 || rows.fits(a.rows, tall))
                })
            }),
        };
        let (rows, cols) = axes(scale);
        let mut out = Vec::new();
        let mut count = 0;
        for area in &areas {
            let (rows, cols) = (rows.pages(area.rows), cols.pages(area.cols));
            count += rows.len() as u64 * cols.len() as u64;
            if count > room {
                return Err(SessionError(format!(
                    "This would print more than {MOST_PAGES} pages. Set a print area, or look for \
                     something far down or far to the right on the sheet."
                )));
            }
            let mut add = |r: &pages::Part, c: &pages::Part| {
                out.push(PrintPage {
                    sheet: p.sheet,
                    number: first.saturating_add(out.len() as u32),
                    chart: false,
                    rows: r.span,
                    cols: c.span,
                    title_rows: r.titles,
                    title_cols: c.titles,
                    width,
                    height,
                    scale,
                });
            };
            if p.setup.over_then_down {
                rows.iter()
                    .for_each(|r| cols.iter().for_each(|c| add(r, c)));
            } else {
                cols.iter()
                    .for_each(|c| rows.iter().for_each(|r| add(r, c)));
            }
        }
        if let Some(used) = used.filter(|_| p.whole) {
            while out
                .last()
                .is_some_and(|page| !used.any(page.rows, page.cols))
            {
                out.pop();
            }
        }
        Ok((out, heading))
    }

    /// The size of the printed headings on the sheet, none when it has none.
    fn heading(&self, p: &Printed, areas: &[Area]) -> (f64, f64) {
        if !p.setup.headings {
            return (0.0, 0.0);
        }
        let last = areas.iter().map(|a| a.rows.1 + 1).max().unwrap_or(1);
        let size = self.normal_size();
        // As wide as the longest number, and never narrower than one of
        // three digits.
        let digits = last.to_string().len().max(3) as f64;
        (
            digits * size * 0.507 + 6.25,
            sheet_lower::DEFAULT_ROW_PT.max(size * 1.36),
        )
    }

    fn normal_size(&self) -> f64 {
        let normal = self.doc.visual_styles.default_font();
        normal.size.unwrap_or(super::SIZE_PT)
    }
}
