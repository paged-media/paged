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

//! The wasm doors of a workbook's sheets as a whole (sheet ADR 544): moved
//! and copied, what of them is printed, and how wide their columns are. A
//! forwarding shim like `lib.rs`'s: nothing computes here.

use sheet_core::width::WidthRule;
use sheet_file::session::outline::Axis;
use wasm_bindgen::prelude::*;

use crate::wasm::{map_err, to_js, to_js_obj, SheetEngine};

#[wasm_bindgen]
impl SheetEngine {
    /// Put the sheet at `from` at position `to` of the tabs; every sheet
    /// between the two gets another number. Returns `{changed, circular}`.
    pub fn move_sheet(&mut self, from: u16, to: u16) -> Result<JsValue, JsValue> {
        let r = self.session.move_sheet(from, to).map_err(map_err)?;
        to_js(&r)
    }

    /// Copy a sheet; the copy stands right after it. Returns the copy's
    /// number.
    pub fn duplicate_sheet(&mut self, sheet: u16) -> Result<u16, JsValue> {
        self.session.duplicate_sheet(sheet).map_err(map_err)
    }

    /// Set what of `sheet` is printed: areas on it in printing order; none
    /// prints the whole sheet again.
    pub fn set_print_areas(&mut self, sheet: u16, ranges: Vec<String>) -> Result<(), JsValue> {
        self.session
            .set_print_areas(sheet, &ranges)
            .map_err(map_err)
    }

    /// What the columns `first..=last` show, for AutoFit: `[{index, texts,
    /// more}]`, a column without text left out.
    pub fn column_texts(&self, sheet: u16, first: u32, last: u32) -> Result<JsValue, JsValue> {
        let tracks = self.session.fit_texts(sheet, Axis::Cols, first, last);
        to_js_obj(&tracks.map_err(map_err)?)
    }

    /// The same for the rows `first..=last`; the first text of each is the
    /// font of its empty cells.
    pub fn row_texts(&self, sheet: u16, first: u32, last: u32) -> Result<JsValue, JsValue> {
        let tracks = self.session.fit_texts(sheet, Axis::Rows, first, last);
        to_js_obj(&tracks.map_err(map_err)?)
    }

    /// The width to store (`set_col_width`) for a column that fits a text
    /// `text_pt` wide.
    pub fn fit_col_width(&self, text_pt: f64) -> f64 {
        self.session.fit_col_width(text_pt)
    }

    /// The width to store (`set_col_width`) for a column `pt` wide.
    pub fn col_width_of_pt(&self, pt: f64) -> f64 {
        self.session.col_width_of_pt(pt)
    }

    /// Answer with the column widths pages were written with before sheet ADR
    /// 544 while `on`: to recognise what a document recorded of a placed
    /// table, and for nothing else.
    pub fn earlier_widths(&mut self, on: bool) {
        self.session.set_width_rule(if on {
            WidthRule::Earlier
        } else {
            WidthRule::Excel
        });
    }
}
