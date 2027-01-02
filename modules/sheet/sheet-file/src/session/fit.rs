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

//! What AutoFit measures (sheet ADR 544): every distinct text a column or a
//! row shows, in the font it shows it in. The host measures them with the
//! page engine's own text measurement and sets the width or the height.
//!
//! What counts follows Excel (checked against Excel for Mac 16). Cells in
//! hidden rows and columns count, and so do conditional formats; a merge over
//! several of the fitted tracks does not. A wrapped or justified text has the
//! lines the cell's present width gives it; any other text is one line, its
//! own line breaks left out.

use std::collections::{BTreeMap, HashSet};

use serde::Serialize;
use sheet_core::visual::FontSpec;
use sheet_core::{RangeRef, StyleId, MAX_COL, MAX_ROW};
use sheet_lower::{CellCfSource, CellStyler, LoweredRun, LoweredStyle, VisualStyleSource};

use super::outline::Axis;
use super::placed::TEXT_PAD_PT;
use super::{SessionError, SheetSession};

/// The texts one column or row answers at most: the longest.
pub const MAX_FIT_TEXTS: usize = 500;

/// The room a conditional format's icon takes beside the text: Excel's 14 px.
const ICON_PT: f64 = 10.5;

/// A piece of text in one font.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitRun {
    pub text: String,
    pub font_name: String,
    pub font_size_pt: f64,
    pub bold: bool,
    pub italic: bool,
}

/// A text a cell shows.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitText {
    #[serde(flatten)]
    pub run: FitRun,
    /// What stands beside the text: its indent and an icon.
    pub indent_pt: f64,
    /// The text breaks into lines this wide; absent for one line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wrap_pt: Option<f64>,
    /// `textRotation`: 1 to 90 degrees upwards, 91 to 180 downwards by 1 to
    /// 90, 255 for letters under each other.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<u32>,
    /// A text in several fonts; the runs spell it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<FitRun>>,
}

/// What a column or a row shows.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitTrack {
    /// The column or row, zero-based.
    pub index: u32,
    pub texts: Vec<FitText>,
    /// Whether it shows more than [`MAX_FIT_TEXTS`]; the shorter ones are
    /// left out.
    pub more: bool,
}

/// What a cell shows, its fonts still keys of the styles table.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Found {
    text: String,
    style: u32,
    runs: Option<Vec<LoweredRun>>,
    icon: bool,
    /// Merged over columns: one line, whatever its style says.
    one_line: bool,
    col: u32,
}

/// The merges of a sheet, asked for cells in row order.
struct Merges {
    /// The ones further down, the next one last.
    rest: Vec<RangeRef>,
    open: Vec<RangeRef>,
}

impl Merges {
    fn new(merges: &[RangeRef]) -> Merges {
        let mut rest: Vec<RangeRef> = merges.iter().map(RangeRef::normalized).collect();
        rest.sort_by_key(|m| std::cmp::Reverse(m.start.row));
        let open = Vec::new();
        Merges { rest, open }
    }

    fn at(&mut self, row: u32, col: u32) -> Option<&RangeRef> {
        while self.rest.last().is_some_and(|m| m.start.row <= row) {
            self.open.extend(self.rest.pop());
        }
        self.open.retain(|m| m.end.row >= row);
        let over = |m: &&RangeRef| (m.start.col..=m.end.col).contains(&col);
        self.open.iter().find(over)
    }
}

/// The fonts of the styles; what a style leaves out is the workbook's default.
struct Fonts<'a> {
    default: &'a FontSpec,
}

impl Fonts<'_> {
    fn run(&self, text: String, name: Option<&String>, size: Option<f64>) -> FitRun {
        let name = name.or(self.default.name.as_ref());
        FitRun {
            text,
            font_name: name.map_or("Calibri", String::as_str).into(),
            font_size_pt: size.or(self.default.size).unwrap_or(11.0),
            bold: false,
            italic: false,
        }
    }

    fn styled(&self, text: String, s: &LoweredStyle) -> FitRun {
        FitRun {
            bold: s.bold,
            italic: s.italic,
            ..self.run(text, s.font_name.as_ref(), s.font_size_pt)
        }
    }

    /// The font of the empty cells of a row with `style`, as a text.
    fn empty(&self, style: Option<sheet_lower::VisualAttrs>) -> FitText {
        let s = style.unwrap_or_default();
        FitText {
            run: FitRun {
                bold: s.bold,
                italic: s.italic,
                ..self.run(String::new(), s.font_name.as_ref(), s.font_size_pt)
            },
            indent_pt: 0.0,
            wrap_pt: None,
            rotation: None,
            runs: None,
        }
    }

    /// What `found` shows, in a column `width` pt wide.
    fn text(&self, found: Found, styles: &[LoweredStyle], width: f64) -> FitText {
        let style_of = |key: u32| styles.get(key as usize).unwrap_or(&styles[0]);
        let s = style_of(found.style);
        let justified = matches!(s.h_align.as_deref(), Some("justify" | "distributed"));
        let wraps = (s.wrap || justified) && !found.one_line;
        let line = |text: String| match wraps {
            true => text,
            false => text.replace(['\r', '\n'], ""),
        };
        let icon = if found.icon { ICON_PT } else { 0.0 };
        let indent_pt = s.indent_pt.unwrap_or(0.0) + icon;
        let runs = found.runs.map(|runs| {
            let runs = runs.into_iter();
            runs.map(|r| self.styled(line(r.text), style_of(r.style_key)))
                .collect()
        });
        FitText {
            run: self.styled(line(found.text), s),
            indent_pt,
            wrap_pt: wraps.then(|| (width - 2.0 * TEXT_PAD_PT - indent_pt).max(1.0)),
            rotation: s.rotation,
            runs,
        }
    }
}

/// About how much of the fitted direction a text takes: which ones to keep.
fn extent(t: &FitText, axis: Axis) -> f64 {
    let sizes = t.runs.iter().flatten().map(|r| r.font_size_pt);
    let size = sizes.fold(t.run.font_size_pt, f64::max);
    let (mut wide, mut lines) = (0.0f64, 0.0);
    for line in t.run.text.split('\n') {
        let width = line.chars().count() as f64 * size * 0.5;
        let room = t.wrap_pt.unwrap_or(f64::INFINITY);
        lines += (width / room).ceil().max(1.0);
        wide = wide.max(width.min(room));
    }
    if (axis == Axis::Cols) == t.rotation.is_none() {
        wide + t.indent_pt
    } else {
        lines * size
    }
}

impl SheetSession {
    /// What the columns or rows `first..=last` show, for AutoFit. A column
    /// without text is left out, and a row without cells and without a font
    /// of its own. The first text of a row is the font of its empty cells,
    /// which make it as high as any other.
    pub fn fit_texts(
        &self,
        sheet: u16,
        axis: Axis,
        first: u32,
        last: u32,
    ) -> Result<Vec<FitTrack>, SessionError> {
        self.validate_sheet(sheet)?;
        let (first, last) = (first.min(last), first.max(last));
        let (rows, cols) = match axis {
            Axis::Rows => (first..=last, 0..=MAX_COL),
            Axis::Cols => (0..=MAX_ROW, first..=last),
        };
        if *rows.end() > MAX_ROW || *cols.end() > MAX_COL {
            return Err(SessionError("there is no such row or column".into()));
        }
        let model = self.engine().model();
        let Some(ws) = model.sheet(sheet) else {
            return Ok(Vec::new());
        };
        let visual = &self.doc.visual_styles;
        let cf = self.doc.lowered_conditional_formats(sheet);
        let eval = self.eval_cf(sheet);
        let mut styler = CellStyler::new(visual, &cf, Some(ws))
            .with_cf_source(eval.as_ref().map(|e| e as &dyn CellCfSource));
        let (mut cache, ctx) = self.filter_ctx();
        let mut merges = Merges::new(&ws.merges);
        let mut seen = HashSet::new();
        let mut tracks: BTreeMap<u32, Vec<Found>> = BTreeMap::new();
        let cells = ws.cells.range((*rows.start(), 0)..=(*rows.end(), MAX_COL));
        for (&(row, col), cell) in cells.filter(|((_, col), _)| cols.contains(col)) {
            let mut one_line = false;
            if let Some(m) = merges.at(row, col) {
                let (high, wide) = (m.end.row > m.start.row, m.end.col > m.start.col);
                let over = match axis {
                    Axis::Rows => high,
                    Axis::Cols => wide,
                };
                if over || (m.start.row, m.start.col) != (row, col) {
                    continue;
                }
                one_line = wide;
            }
            let shown =
                sheet_lower::lower_cell_cf(&mut styler, model, row, col, cell, &mut cache, &ctx);
            let icon = styler.icon(row, col, cell).is_some();
            if axis == Axis::Cols && shown.text.is_empty() && !icon {
                continue;
            }
            let found = Found {
                style: styler.key_for_display(row, col, cell, shown.color),
                runs: styler.runs(sheet, (row, col), cell, &shown.text),
                // A number format's repeat fill needs no room of its own.
                text: match shown.fill {
                    Some(_) => shown.text.replace('\t', ""),
                    None => shown.text,
                },
                icon,
                one_line,
                col,
            };
            let index = match axis {
                Axis::Rows => row,
                Axis::Cols => col,
            };
            if seen.insert((index, found.clone())) {
                tracks.entry(index).or_default().push(found);
            }
        }
        let own_style = |row: u32| {
            let meta = ws.row_meta.get(&row).filter(|m| m.custom_format)?;
            Some(StyleId(meta.style))
        };
        if axis == Axis::Rows {
            let styled = ws.row_meta.range(rows).map(|(&row, _)| row);
            for row in styled.filter(|&row| own_style(row).is_some()) {
                tracks.entry(row).or_default();
            }
        }
        let styles = styler.into_styles();
        let fonts = Fonts {
            default: visual.default_font(),
        };
        let tracks = tracks.into_iter().map(|(index, found)| {
            let empty = (axis == Axis::Rows)
                .then(|| fonts.empty(own_style(index).and_then(|id| visual.visual(id))));
            // Cells that differ in a colour, or only in their column, show
            // the same.
            let mut looks = HashSet::new();
            let found = found.into_iter().map(|f| {
                let width = model.col_width_pt(sheet, f.col);
                fonts.text(f, &styles, width)
            });
            let mut texts: Vec<FitText> = (empty.into_iter().chain(found))
                .filter(|t| looks.insert(format!("{t:?}")))
                .collect();
            let more = texts.len() > MAX_FIT_TEXTS;
            if more {
                texts.sort_by(|a, b| extent(b, axis).total_cmp(&extent(a, axis)));
                texts.truncate(MAX_FIT_TEXTS);
            }
            FitTrack { index, texts, more }
        });
        Ok(tracks.collect())
    }

    /// The width to store for a column that fits a text `text_pt` wide.
    pub fn fit_col_width(&self, text_pt: f64) -> f64 {
        self.engine().model().fit_col_width(text_pt)
    }

    /// The width to store for a column `pt` wide.
    pub fn col_width_of_pt(&self, pt: f64) -> f64 {
        self.engine().model().col_width_of_pt(pt)
    }
}
