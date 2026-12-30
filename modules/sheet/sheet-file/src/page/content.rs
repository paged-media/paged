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

//! What a placed table shows: a range or a window of a sheet lowered for the
//! page, with the pictures, shapes and sparklines in its cells.

use std::collections::HashMap;

use sheet_chart::Primitive;
use sheet_lower::{LoweredCell, LoweredContent, LoweredStyle};

use super::json::{content_hash, js_json, text_hash};
use crate::session::annotations::PagePicture;
use crate::session::shapes::PageShape;

/// A sparkline in its cell (sheet indices), drawn in its cell's box.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageSparkline {
    pub row: u32,
    pub col: u32,
    pub w_pt: f64,
    pub h_pt: f64,
    pub prims: Vec<Primitive>,
}

/// The lowered cells and what sits over them. The order of the fields is the
/// order documents recorded their hash in ([`content_hash`]).
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageContent {
    #[serde(flatten)]
    pub cells: LoweredContent,
    /// The pictures anchored in these cells, each over the table.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<PagePicture>,
    /// The drawing shapes and connectors anchored in these cells.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shapes: Vec<PageShape>,
    /// A frame page's left and right text inset of every cell with text, pt:
    /// the grid's own padding (sheet ADR 510).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_inset_pt: Option<f64>,
    /// A frame page printed without gridlines: every cell edge is written as
    /// no line instead of taking the document's default stroke. Absent, the
    /// missing rules mean "unspecified".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_gridlines: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sparklines: Vec<PageSparkline>,
}

impl From<LoweredContent> for PageContent {
    fn from(cells: LoweredContent) -> Self {
        PageContent {
            cells,
            pictures: Vec::new(),
            shapes: Vec::new(),
            text_inset_pt: None,
            no_gridlines: false,
            sparklines: Vec::new(),
        }
    }
}

impl PageContent {
    /// The JSON a document keeps this content as.
    pub fn json(&self) -> String {
        js_json(self)
    }

    /// The hash a binding records it by.
    pub fn hash(&self) -> String {
        content_hash(self)
    }

    /// The content `bytes` keep, when they are the ones `hash` names.
    pub fn recall(bytes: &[u8], hash: &str) -> Option<PageContent> {
        let json = std::str::from_utf8(bytes).ok()?;
        (text_hash(json) == hash).then(|| serde_json::from_str(json).ok())?
    }

    /// The table position of each sheet column.
    pub fn col_pos(&self) -> HashMap<u32, usize> {
        let cols = self.cells.cols.iter();
        cols.enumerate().map(|(i, c)| (c.index, i)).collect()
    }

    /// The table position of each sheet row (the last one a row stands at).
    pub fn row_pos(&self) -> HashMap<u32, usize> {
        let rows = self.cells.rows.iter();
        rows.enumerate().map(|(i, r)| (r.index, i)).collect()
    }

    /// The workbook's column widths by sheet column.
    pub fn col_widths(&self) -> HashMap<u32, f64> {
        let cols = self.cells.cols.iter();
        cols.map(|c| (c.index, c.width_pt)).collect()
    }

    /// The styles other than the default, by their key.
    pub fn styles(&self) -> HashMap<u32, &LoweredStyle> {
        self.overrides().map(|s| (s.key, s)).collect()
    }

    /// The styles other than the default, in table order.
    pub fn overrides(&self) -> impl Iterator<Item = &LoweredStyle> {
        self.cells.styles.iter().filter(|s| s.key != 0)
    }

    /// The cells with text, at their table positions.
    pub fn texts(&self) -> impl Iterator<Item = (usize, usize, &LoweredCell)> {
        let pos = self.col_pos();
        self.cells
            .rows
            .iter()
            .enumerate()
            .flat_map(|(r, row)| row.cells.iter().map(move |c| (r, c)))
            .filter_map(move |(r, cell)| {
                let c = *pos.get(&cell.col)?;
                (!cell.text.is_empty()).then_some((r, c, cell))
            })
    }

    /// Where a table column as wide as `widths` says starts, and the width it
    /// has against the workbook's: `(x, scale)`. A column without a measured
    /// width keeps the workbook's.
    pub fn columns_on_page(&self, widths: &[f64]) -> Vec<ColumnOnPage> {
        let (mut sheet_x, mut x) = (0.0, 0.0);
        let mut out = Vec::with_capacity(self.cells.cols.len());
        for (i, col) in self.cells.cols.iter().enumerate() {
            let w = widths.get(i).copied().unwrap_or(col.width_pt);
            out.push(ColumnOnPage {
                sheet_x,
                x,
                width: w,
                scale: if col.width_pt > 0.0 {
                    w / col.width_pt
                } else {
                    1.0
                },
            });
            sheet_x += col.width_pt;
            x += w;
        }
        out
    }

    /// The first column of the sheet, by its letters, that does not end
    /// within `room` of the table's left edge.
    pub fn column_past(&self, widths: &[f64], room: f64) -> Option<String> {
        let on = self.columns_on_page(widths).into_iter();
        let on = on.take_while(|c| c.x + c.width <= room).count();
        let col = self.cells.cols.get(on)?;
        (col.index != sheet_lower::HEADING_INDEX)
            .then(|| sheet_core::col_to_a1(col.index).to_string())
    }

    /// The top of each row, pt from the table's top, and its bottom at last.
    pub fn row_tops(&self) -> Vec<f64> {
        boundaries(self.cells.rows.iter().map(|r| r.height_pt))
    }

    pub fn total_width_pt(&self) -> f64 {
        self.cells.cols.iter().map(|c| c.width_pt).sum()
    }

    pub fn total_height_pt(&self) -> f64 {
        self.cells.rows.iter().map(|r| r.height_pt).sum()
    }
}

/// A table column as the page has it: its left edge in the workbook's widths
/// and in the table's, its width, and the ratio of the two.
#[derive(Clone, Copy, Debug)]
pub struct ColumnOnPage {
    pub sheet_x: f64,
    pub x: f64,
    pub width: f64,
    pub scale: f64,
}

/// `[0, a, a+b, …]`.
pub(crate) fn boundaries(sizes: impl IntoIterator<Item = f64>) -> Vec<f64> {
    let mut out = vec![0.0];
    let mut at = 0.0;
    for s in sizes {
        at += s;
        out.push(at);
    }
    out
}
