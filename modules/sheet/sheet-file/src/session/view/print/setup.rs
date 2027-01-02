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

//! How a sheet is printed, as a host reads and sets it: in points, with the
//! header and footer in their three sections, and with the print area and the
//! titles, which the workbook keeps as names.

use paged_fmt::units::PT_PER_MM;
use sheet_core::{col_to_a1, CellRef, RangeRef, MAX_COL, MAX_ROW};
use sheet_xlsx::parts::page_setup::{ErrorsAs, HeadFoot, Margins, PageSetup, SCALE};

use super::pages::Span;
use super::{papers, text, SessionError, SheetSession};
use crate::session::format::{PRINT_AREA, PRINT_TITLES};
use crate::session::parse_range;

const PT_PER_INCH: f64 = 72.0;

/// The longest text Excel takes for a header or a footer.
const LONGEST_TEXT: usize = 255;

/// The most pages a sheet can be made to fit, across or down.
const MOST_FIT: u32 = 32_767;

/// A paper, upright, in points.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct Paper {
    /// Excel's number for it; `null` for a size of its own.
    pub id: Option<u32>,
    pub name: Option<String>,
    pub width: Option<f64>,
    pub height: Option<f64>,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Orientation {
    Portrait,
    Landscape,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PageOrder {
    DownThenOver,
    OverThenDown,
}

/// The margins in points; the header and the footer are inside the top and
/// the bottom one.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct MarginsPt {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
    pub header: f64,
    pub footer: f64,
}

/// The most pages across and down; 0 is any number.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Fit {
    pub wide: u32,
    pub tall: u32,
}

/// What every page repeats: rows as `1:2`, columns as `A:B`.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Titles {
    pub rows: Option<String>,
    pub cols: Option<String>,
}

/// In the middle between the margins, across and down.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Centered {
    pub h: bool,
    pub v: bool,
}

/// The sections of a header or footer, in Excel's codes.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Sections {
    pub left: String,
    pub center: String,
    pub right: String,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct HeadFootText {
    pub header: Sections,
    pub footer: Sections,
}

/// The rows and columns that start a page, zero-based.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Breaks {
    pub rows: Vec<u32>,
    pub cols: Vec<u32>,
}

/// How a sheet is printed.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageSetupInfo {
    pub paper: Paper,
    pub orientation: Orientation,
    pub margins: MarginsPt,
    /// In percent; not used while `fit` is set.
    pub scale: u32,
    pub fit: Option<Fit>,
    pub titles: Titles,
    /// What is printed, in A1; none is the whole sheet.
    pub areas: Vec<String>,
    pub gridlines: bool,
    pub headings: bool,
    pub centered: Centered,
    pub order: PageOrder,
    /// The first page's number, when it is not the one that follows.
    pub first_page: Option<u32>,
    /// What a page shows for an error: `displayed`, `blank`, `dash`, `NA`.
    pub errors: String,
    pub header: Sections,
    pub footer: Sections,
    /// The header and footer of the even pages, when they have their own.
    pub even_pages: Option<HeadFootText>,
    /// Those of the sheet's first page, when it has its own.
    pub first_page_text: Option<HeadFootText>,
    /// The header and footer grow and shrink with the scale.
    pub scale_with_sheet: bool,
    /// They begin and end at the left and right margins.
    pub align_with_margins: bool,
    pub breaks: Breaks,
}

/// `null` is a value of its own here: it takes the setting away.
fn given<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: serde::Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    <Option<T> as serde::Deserialize>::deserialize(d).map(Some)
}

/// What is to change; the rest stays. A whole [`PageSetupInfo`] is one that
/// sets everything.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PageSetupPatch {
    pub paper: Option<Paper>,
    pub orientation: Option<Orientation>,
    pub margins: Option<MarginsPt>,
    pub scale: Option<u32>,
    #[serde(deserialize_with = "given")]
    pub fit: Option<Option<Fit>>,
    pub titles: Option<Titles>,
    pub areas: Option<Vec<String>>,
    pub gridlines: Option<bool>,
    pub headings: Option<bool>,
    pub centered: Option<Centered>,
    pub order: Option<PageOrder>,
    #[serde(deserialize_with = "given")]
    pub first_page: Option<Option<u32>>,
    pub errors: Option<String>,
    pub header: Option<Sections>,
    pub footer: Option<Sections>,
    #[serde(deserialize_with = "given")]
    pub even_pages: Option<Option<HeadFootText>>,
    #[serde(deserialize_with = "given")]
    pub first_page_text: Option<Option<HeadFootText>>,
    pub scale_with_sheet: Option<bool>,
    pub align_with_margins: Option<bool>,
    pub breaks: Option<Breaks>,
}

/// A part of a sheet that is printed. Whole rows or columns go to the sheet's
/// last one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Area {
    pub rows: Span,
    pub cols: Span,
}

impl Area {
    pub fn new(from: (u32, u32), to: (u32, u32)) -> Self {
        Area {
            rows: (from.0.min(to.0), from.0.max(to.0)),
            cols: (from.1.min(to.1), from.1.max(to.1)),
        }
    }

    fn of(r: &RangeRef) -> Self {
        Area::new((r.start.row, r.start.col), (r.end.row, r.end.col))
    }

    fn all_rows(&self) -> bool {
        self.rows == (0, MAX_ROW)
    }

    fn all_cols(&self) -> bool {
        self.cols == (0, MAX_COL)
    }

    /// Whether it is of whole rows or columns.
    pub fn is_open(&self) -> bool {
        self.all_rows() || self.all_cols()
    }

    /// The area with whole rows and columns cut to what the sheet uses;
    /// `None` when nothing of them is used.
    pub fn within(&self, end: Option<(u32, u32)>) -> Option<Area> {
        if !self.is_open() {
            return Some(*self);
        }
        let end = end?;
        let mut out = *self;
        if self.all_rows() {
            out.rows.1 = end.0;
        }
        if self.all_cols() {
            out.cols.1 = end.1;
        }
        Some(out)
    }

    fn range(&self, sheet: u16) -> RangeRef {
        let cell = |row, col| CellRef {
            sheet,
            row,
            col,
            row_abs: true,
            col_abs: true,
        };
        RangeRef {
            start: cell(self.rows.0, self.cols.0),
            end: cell(self.rows.1, self.cols.1),
        }
    }

    /// In A1, whole rows as `1:2` and whole columns as `A:B`.
    fn text(&self) -> String {
        let ((r0, r1), (c0, c1)) = (self.rows, self.cols);
        let cell = |r: u32, c: u32| format!("{}{}", col_to_a1(c), r + 1);
        if self.all_rows() {
            return format!("{}:{}", col_to_a1(c0), col_to_a1(c1));
        }
        if self.all_cols() {
            return format!("{}:{}", r0 + 1, r1 + 1);
        }
        match (r0, c0) == (r1, c1) {
            true => cell(r0, c0),
            false => format!("{}:{}", cell(r0, c0), cell(r1, c1)),
        }
    }
}

/// `A:C` or `2:4`, with `$` or without.
fn band(text: &str) -> Option<Area> {
    let text = text.replace('$', "");
    let (from, to) = text.trim().split_once(':')?;
    let (from, to) = (from.trim(), to.trim());
    let row = |t: &str| -> Option<u32> {
        let digits = !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
        let n: u32 = t.parse().ok().filter(|_| digits)?;
        (1..=MAX_ROW + 1).contains(&n).then(|| n - 1)
    };
    let col = |t: &str| {
        let letters = (1..=3).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphabetic());
        let c = sheet_core::a1_to_col(&t.to_ascii_uppercase()).filter(|_| letters);
        c.filter(|c| *c <= MAX_COL)
    };
    if let (Some(a), Some(b)) = (row(from), row(to)) {
        return Some(Area::new((a, 0), (b, MAX_COL)));
    }
    Some(Area::new((0, col(from)?), (MAX_ROW, col(to)?)))
}

/// What the margins leave of a page, in points.
pub(in crate::session::view) fn room(setup: &PageSetup, (width, height): (f64, f64)) -> (f64, f64) {
    let m = &setup.margins;
    (
        width - (m.left + m.right) * PT_PER_INCH,
        height - (m.top + m.bottom) * PT_PER_INCH,
    )
}

fn refused<T>(why: impl Into<String>) -> Result<T, SessionError> {
    Err(SessionError(why.into()))
}

/// A length in points a page can have.
fn is_length(v: f64) -> bool {
    v.is_finite() && (0.0..=20_000.0).contains(&v)
}

fn sections(of: &HeadFoot) -> HeadFootText {
    HeadFootText {
        header: text::split(&of.header),
        footer: text::split(&of.footer),
    }
}

/// Put `new` in place of a text, which stays as it is written when it says
/// the same.
fn set_text(old: &mut String, new: &Sections) -> Result<(), SessionError> {
    if text::split(old) == *new {
        return Ok(());
    }
    let text = text::join(new);
    if text.encode_utf16().count() > LONGEST_TEXT {
        return refused(format!(
            "A header or footer has {LONGEST_TEXT} characters at most, its codes included."
        ));
    }
    *old = text;
    Ok(())
}

fn set_texts(old: &mut Option<HeadFoot>, new: &Option<HeadFootText>) -> Result<(), SessionError> {
    let Some(new) = new else {
        *old = None;
        return Ok(());
    };
    let of = old.get_or_insert_with(HeadFoot::default);
    set_text(&mut of.header, &new.header)?;
    set_text(&mut of.footer, &new.footer)
}

fn set_paper(setup: &mut PageSetup, paper: &Paper) -> Result<(), SessionError> {
    let size = paper.width.zip(paper.height);
    // A tenth of a millimetre is finer than any paper is cut.
    let tenths = |pt: f64| (pt / PT_PER_MM * 10.0).round() / 10.0;
    let mm = size.map(|(w, h)| (tenths(w), tenths(h)));
    let known = match (&paper.id, &paper.name) {
        (Some(id), _) => Some(*id),
        (None, Some(name)) => match papers::named(name) {
            Some(id) => Some(id),
            None if mm.is_some() => None,
            None => return refused(format!("There is no paper called {name:?}.")),
        },
        (None, None) => None,
    };
    let known = known.or_else(|| papers::sized(mm?));
    if known.is_some() {
        // A sheet that names no paper is on the one it would be on anyway.
        if papers::number(setup) != known {
            (setup.paper, setup.paper_mm) = (known, None);
        }
        return Ok(());
    }
    match (mm, size) {
        (Some(mm), Some((w, h))) if is_length(w) && is_length(h) && w >= 36.0 && h >= 36.0 => {
            let same = papers::upright(setup) == (w, h) && papers::number(setup).is_none();
            if !same {
                (setup.paper, setup.paper_mm) = (None, Some(mm));
            }
            Ok(())
        }
        _ => refused("A paper needs a number, a name, or a width and a height."),
    }
}

/// Breaks in order, each once.
fn breaks(mut at: Vec<u32>, last: u32) -> Result<Vec<u32>, SessionError> {
    at.sort_unstable();
    at.dedup();
    match at.iter().all(|i| (1..=last).contains(i)) {
        true => Ok(at),
        false => refused("A page break is before a row or column of the sheet, not the first."),
    }
}

impl SheetSession {
    /// The areas a sheet prints, in order; none when it prints all of it.
    pub(super) fn areas_of(&self, sheet: u16) -> Vec<Area> {
        let ranges = self.ranges_of(sheet, PRINT_AREA).unwrap_or_default();
        ranges.iter().map(Area::of).collect()
    }

    /// The rows and columns every page of a sheet repeats.
    pub(super) fn titles_of(&self, sheet: u16) -> (Option<Span>, Option<Span>) {
        let ranges = self.ranges_of(sheet, PRINT_TITLES).unwrap_or_default();
        let (mut rows, mut cols) = (None, None);
        for area in ranges.iter().map(Area::of) {
            if area.all_cols() {
                rows = Some(area.rows);
            } else if area.all_rows() {
                cols = Some(area.cols);
            }
        }
        (rows, cols)
    }

    /// An area of `sheet` a host names: a range, whole rows or columns, or a
    /// name.
    pub(super) fn area(&self, sheet: u16, text: &str) -> Result<Area, SessionError> {
        if let Some(area) = band(text) {
            return Ok(area);
        }
        if let Ok(r) = parse_range(text.replace('$', "").trim()) {
            return Ok(Area::new((r.r0, r.c0), (r.r1, r.c1)));
        }
        let (on, r) = self.resolve_range(sheet, text)?;
        if on != sheet {
            return refused(format!(
                "A sheet prints areas of its own only: {text:?} is on another sheet."
            ));
        }
        Ok(Area::new((r.r0, r.c0), (r.r1, r.c1)))
    }

    /// How a sheet is printed, with Excel's defaults for what the workbook
    /// does not say.
    pub fn page_setup(&self, sheet: u16) -> Result<PageSetupInfo, SessionError> {
        self.check_sheet(sheet)?;
        let s = self.doc.page_setup(sheet);
        let (width, height) = papers::upright(&s);
        let id = papers::number(&s);
        let titles = self.titles_of(sheet);
        let (rows, cols) = ((0, MAX_ROW), (0, MAX_COL));
        let text = |rows, cols| Area { rows, cols }.text();
        let all = sections(&s.all);
        let m = &s.margins;
        // As many digits as a length in the file has.
        let pt = |inches: f64| (inches * PT_PER_INCH * 1e4).round() / 1e4;
        Ok(PageSetupInfo {
            paper: Paper {
                id,
                name: id.and_then(papers::name).map(str::to_string),
                width: Some(width),
                height: Some(height),
            },
            orientation: match s.landscape {
                true => Orientation::Landscape,
                false => Orientation::Portrait,
            },
            margins: MarginsPt {
                left: pt(m.left),
                right: pt(m.right),
                top: pt(m.top),
                bottom: pt(m.bottom),
                header: pt(m.header),
                footer: pt(m.footer),
            },
            scale: s.scale,
            fit: s.fit.map(|(wide, tall)| Fit { wide, tall }),
            titles: Titles {
                rows: titles.0.map(|r| text(r, cols)),
                cols: titles.1.map(|c| text(rows, c)),
            },
            areas: self.areas_of(sheet).iter().map(Area::text).collect(),
            gridlines: s.gridlines,
            headings: s.headings,
            centered: Centered {
                h: s.centered.0,
                v: s.centered.1,
            },
            order: match s.over_then_down {
                true => PageOrder::OverThenDown,
                false => PageOrder::DownThenOver,
            },
            first_page: s.first_page,
            errors: s.errors.name().to_string(),
            header: all.header,
            footer: all.footer,
            even_pages: s.even.as_ref().map(sections),
            first_page_text: s.first.as_ref().map(sections),
            scale_with_sheet: s.scale_with_sheet,
            align_with_margins: s.align_with_margins,
            breaks: Breaks {
                rows: s.row_breaks,
                cols: s.col_breaks,
            },
        })
    }

    /// Change how a sheet is printed. Answers how it was: setting that again
    /// takes the change back. Nothing changes when something is refused.
    pub fn set_page_setup(
        &mut self,
        sheet: u16,
        patch: PageSetupPatch,
    ) -> Result<PageSetupInfo, SessionError> {
        let was = self.page_setup(sheet)?;
        let now = self.doc.page_setup(sheet);
        let mut s = now.clone();
        if let Some(paper) = &patch.paper {
            set_paper(&mut s, paper)?;
        }
        if let Some(o) = patch.orientation {
            s.landscape = o == Orientation::Landscape;
        }
        if let Some(m) = patch.margins.filter(|m| *m != was.margins) {
            let all = [m.left, m.right, m.top, m.bottom, m.header, m.footer];
            if !all.into_iter().all(is_length) {
                return refused("A margin is a length from 0 on.");
            }
            let inches = |pt: f64| pt / PT_PER_INCH;
            s.margins = Margins {
                left: inches(m.left),
                right: inches(m.right),
                top: inches(m.top),
                bottom: inches(m.bottom),
                header: inches(m.header),
                footer: inches(m.footer),
            };
        }
        if let Some(scale) = patch.scale {
            if !SCALE.contains(&scale) {
                return refused("The scale is from 10 to 400 percent.");
            }
            s.scale = scale;
        }
        if let Some(fit) = patch.fit {
            if fit.is_some_and(|f| f.wide.max(f.tall) > MOST_FIT) {
                return refused(format!(
                    "A sheet can be made to fit {MOST_FIT} pages at most."
                ));
            }
            s.fit = fit.map(|f| (f.wide, f.tall));
        }
        s.gridlines = patch.gridlines.unwrap_or(s.gridlines);
        s.headings = patch.headings.unwrap_or(s.headings);
        s.centered = patch.centered.map_or(s.centered, |c| (c.h, c.v));
        if let Some(order) = patch.order {
            s.over_then_down = order == PageOrder::OverThenDown;
        }
        s.first_page = patch.first_page.unwrap_or(s.first_page);
        if let Some(errors) = &patch.errors {
            let Some(errors) = ErrorsAs::of(errors) else {
                return refused("An error is printed as displayed, blank, dash or NA.");
            };
            s.errors = errors;
        }
        if let Some(header) = &patch.header {
            set_text(&mut s.all.header, header)?;
        }
        if let Some(footer) = &patch.footer {
            set_text(&mut s.all.footer, footer)?;
        }
        if let Some(even) = &patch.even_pages {
            set_texts(&mut s.even, even)?;
        }
        if let Some(first) = &patch.first_page_text {
            set_texts(&mut s.first, first)?;
        }
        s.scale_with_sheet = patch.scale_with_sheet.unwrap_or(s.scale_with_sheet);
        s.align_with_margins = patch.align_with_margins.unwrap_or(s.align_with_margins);
        if let Some(b) = patch.breaks {
            s.row_breaks = breaks(b.rows, MAX_ROW)?;
            s.col_breaks = breaks(b.cols, MAX_COL)?;
        }
        if self.is_chart_tab(sheet) {
            let cells = |s: &PageSetup| {
                let options = (s.gridlines, s.headings, s.centered, s.errors);
                let breaks = (s.row_breaks.clone(), s.col_breaks.clone());
                (s.scale, s.fit, s.over_then_down, options, breaks)
            };
            let areas = patch.areas.iter().any(|a| !a.is_empty());
            let titles = patch.titles.iter().any(|t| *t != Titles::default());
            if areas || titles || cells(&s) != cells(&now) {
                return refused(
                    "A chart sheet is one page as large as its paper. It has a paper, an \
                     orientation, margins, a header and a footer, and nothing of cells.",
                );
            }
        }
        let space = room(&s, papers::turned(&s));
        if s != now && space.0.min(space.1) < 1.0 {
            return refused("The margins leave no room on the paper.");
        }
        let areas = match patch.areas.filter(|a| *a != was.areas) {
            Some(areas) => Some(
                areas
                    .iter()
                    .map(|a| self.area(sheet, a))
                    .collect::<Result<Vec<_>, _>>()?,
            ),
            None => None,
        };
        let titles = match patch.titles.filter(|t| *t != was.titles) {
            Some(t) => Some(self.titles(&t)?),
            None => None,
        };

        if s != now {
            self.doc
                .set_page_setup(sheet, &s)
                .map_err(|e| SessionError(e.to_string()))?;
            self.extra_dirty.insert(sheet);
        }
        for (name, areas) in [(PRINT_AREA, areas), (PRINT_TITLES, titles)] {
            match areas.as_deref() {
                None => {}
                Some([]) => self.clear_name(sheet, name)?,
                Some(areas) => {
                    let ranges: Vec<_> = areas.iter().map(|a| a.range(sheet)).collect();
                    self.define_ranges(name, &ranges, Some(sheet))?;
                }
            }
        }
        Ok(was)
    }

    /// The bands titles name, the columns first as Excel writes them.
    fn titles(&self, titles: &Titles) -> Result<Vec<Area>, SessionError> {
        let mut out = Vec::new();
        if let Some(cols) = &titles.cols {
            let Some(area) = band(cols).filter(Area::all_rows) else {
                return refused(format!("{cols:?} is not columns as A:B."));
            };
            out.push(area);
        }
        if let Some(rows) = &titles.rows {
            let Some(area) = band(rows).filter(Area::all_cols) else {
                return refused(format!("{rows:?} is not rows as 1:2."));
            };
            out.push(area);
        }
        Ok(out)
    }
}
