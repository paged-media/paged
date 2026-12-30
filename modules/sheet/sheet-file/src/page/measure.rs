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

//! How wide a placed table's columns are, and how tall the table is.
//!
//! The page's own fonts decide both. Who drives the placement measures the
//! texts [`column_texts`] names, in the face and size they are poured in, and
//! [`Sizes::new`] turns the answers into the widths and the height. One set
//! of measurements serves both: a face's ascender is what the engine sets a
//! one-line cell's first baseline on, so a row is never shorter than it.

use std::collections::HashMap;

use sheet_lower::LoweredStyle;

use super::content::PageContent;

/// The size (pt) a cell without one is poured in.
const DEFAULT_SIZE_PT: f64 = 12.0;

/// The room (pt) a cell has beside its text.
const CELL_ROOM_PT: f64 = 4.0;

/// The engine sets lines on a 1/64 pt grid, so a frame cut exactly to its
/// table can miss the last row by a hundredth of a point.
const FIT_ALLOWANCE_PT: f64 = 0.5;

/// A text to measure: an empty family is the engine's default face.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextToMeasure {
    pub family: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<&'static str>,
    pub text: String,
    pub size_pt: f64,
}

/// A measured text, pt.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
pub struct TextMetrics {
    pub advance: f64,
    pub ascender: f64,
    /// Negative: below the baseline.
    pub descender: f64,
}

/// The face a cell is measured in. Bold stands for italic too: it is the
/// wider of a family's faces.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Face {
    family: String,
    bold: bool,
    size: u64,
}

impl Face {
    fn of(style: Option<&LoweredStyle>) -> Self {
        Face {
            family: style.and_then(|s| s.font_name.clone()).unwrap_or_default(),
            bold: style.is_some_and(|s| s.bold || s.italic),
            size: style
                .and_then(|s| s.font_size_pt)
                .unwrap_or(DEFAULT_SIZE_PT)
                .to_bits(),
        }
    }

    fn size(&self) -> f64 {
        f64::from_bits(self.size)
    }
}

/// The longest text of each column, with its style; the first of several.
fn longest(content: &PageContent) -> Vec<Option<(&str, u32)>> {
    let mut out: Vec<Option<(usize, &str, u32)>> = vec![None; content.cells.cols.len()];
    for (_, c, cell) in content.texts() {
        let n = cell.text.encode_utf16().count();
        if out[c].is_none_or(|(most, ..)| n > most) {
            out[c] = Some((n, &cell.text, cell.style_key));
        }
    }
    out.into_iter()
        .map(|t| t.map(|(_, text, key)| (text, key)))
        .collect()
}

/// What to measure, one text per column; none for a column without text.
pub fn column_texts(content: &PageContent) -> Vec<Option<TextToMeasure>> {
    let styles = content.styles();
    longest(content)
        .into_iter()
        .map(|t| {
            let (text, key) = t?;
            let face = Face::of(styles.get(&key).copied());
            Some(TextToMeasure {
                size_pt: face.size(),
                family: face.family,
                style: face.bold.then_some("Bold"),
                text: text.into(),
            })
        })
        .collect()
}

/// The sizes of a placed table.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sizes {
    pub widths: Vec<f64>,
    /// How tall its frame must be to hold it.
    pub height: f64,
}

impl Sizes {
    /// From the metrics of [`column_texts`], one per column (none: it could
    /// not be measured, and keeps the workbook's width). `sheet_sized` keeps
    /// the sheet's own widths, widened only where a text would wrap: a table
    /// cell wraps where Excel's text runs on into the next.
    pub fn new(content: &PageContent, metrics: &[Option<TextMetrics>], sheet_sized: bool) -> Self {
        let styles = content.styles();
        let room = CELL_ROOM_PT + 2.0 * content.text_inset_pt.unwrap_or(0.0);
        let mut ascenders: HashMap<Face, f64> = HashMap::new();
        let mut widths = Vec::with_capacity(content.cells.cols.len());
        let texts = longest(content);
        for (i, (col, text)) in content.cells.cols.iter().zip(texts).enumerate() {
            let m = metrics.get(i).copied().flatten();
            let (Some((_, key)), Some(m)) = (text, m) else {
                widths.push(col.width_pt);
                continue;
            };
            if m.ascender.is_finite() && m.ascender > 0.0 {
                ascenders.insert(Face::of(styles.get(&key).copied()), m.ascender);
            }
            let needed = m.advance + room;
            widths.push(if sheet_sized {
                col.width_pt.max(needed)
            } else if needed > 0.0 {
                needed
            } else {
                col.width_pt
            });
        }
        Sizes {
            widths,
            height: height(content, &ascenders),
        }
    }

    pub fn width(&self) -> f64 {
        self.widths.iter().sum()
    }
}

/// The height of the table: its rows, each at least as tall as its cells'
/// first baselines. A face nobody measured is taken as tall as the tallest
/// measured one, and with none measured as the engine's own guess, 0.8 em.
fn height(content: &PageContent, ascenders: &HashMap<Face, f64>) -> f64 {
    if content.cells.rows.is_empty() {
        return 0.0;
    }
    let per_pt = ascenders
        .iter()
        .filter(|(f, _)| f.size() > 0.0)
        .map(|(f, a)| a / f.size())
        .fold(0.0, f64::max);
    let per_pt = if per_pt == 0.0 { 0.8 } else { per_pt };
    let styles = content.styles();
    let mut by_style: HashMap<u32, f64> = HashMap::new();
    let mut ascender = |key: u32| {
        *by_style.entry(key).or_insert_with(|| {
            let face = Face::of(styles.get(&key).copied());
            ascenders
                .get(&face)
                .copied()
                .unwrap_or(per_pt * face.size())
        })
    };
    let cols = content.col_pos();
    let rows = content.cells.rows.iter().map(|r| {
        r.cells
            .iter()
            .filter(|c| !c.text.is_empty() && cols.contains_key(&c.col))
            .map(|c| ascender(c.style_key))
            .fold(r.height_pt, f64::max)
    });
    rows.sum::<f64>() + FIT_ALLOWANCE_PT
}
