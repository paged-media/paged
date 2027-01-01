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

//! The placement's wasm surface (sheet ADR 537): what a placed table shows,
//! and the page modules' JSON doors (`sheet_file::page::doors`).

use serde::Deserialize;
use sheet_file::page::binding::{Binding, Print, Sizing};
use sheet_file::session::FrameBoxArg;
use wasm_bindgen::prelude::*;

use crate::wasm::{map_err, to_page_js, SheetEngine};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RangeArg {
    range: String,
    sizing: Option<Sizing>,
    print: Option<Print>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowArg {
    /// The first cell, zero-based.
    row: u32,
    col: u32,
    /// The frames it fills, in order.
    boxes: Vec<FrameBoxArg>,
    trim_pt: Option<f64>,
    print: Option<Print>,
}

fn arg<T: serde::de::DeserializeOwned>(v: JsValue) -> Result<T, JsValue> {
    serde_wasm_bindgen::from_value(v).map_err(|e| JsValue::from_str(&e.to_string()))
}

fn json_error(e: serde_json::Error) -> JsValue {
    JsValue::from_str(&e.to_string())
}

#[wasm_bindgen]
impl SheetEngine {
    /// Answer a request of the page modules, JSON both ways.
    pub fn page(&self, request: &str) -> Result<String, JsValue> {
        let of = self.session.workbook();
        sheet_file::page::doors::answer(request, of).map_err(|e| JsValue::from_str(&e))
    }

    /// Which of the document's workbooks this is; undefined for its first.
    pub fn workbook(&self) -> Option<u32> {
        self.session.workbook()
    }

    pub fn set_workbook(&mut self, number: Option<u32>) {
        self.session.set_workbook(number);
    }

    /// What the placement with the metadata `value` would show of this
    /// workbook, as JSON; undefined where it shows it already, or nothing of
    /// a workbook.
    pub fn former(&self, value: &str) -> Result<Option<String>, JsValue> {
        let binding = Binding::parse(value);
        let former = binding.and_then(|b| self.session.former(&b));
        former
            .map(|f| serde_json::to_string(&f).map_err(json_error))
            .transpose()
    }

    /// Bring the workbook's threaded comments and the document's together:
    /// `{rows, agreed, frames, now, seed}` in, `{ops, changed, refused}` out,
    /// JSON both ways.
    pub fn settle_threads(&mut self, with: &str) -> Result<String, JsValue> {
        let with = serde_json::from_str(with).map_err(json_error)?;
        serde_json::to_string(&self.session.settle_threads(&with)).map_err(json_error)
    }

    /// What the workbook and the document's comments (`rows`) both say, by
    /// comment; JSON both ways.
    pub fn agreed_threads(&self, rows: &str) -> Result<String, JsValue> {
        let rows: Vec<sheet_file::page::threads::Row> =
            serde_json::from_str(rows).map_err(json_error)?;
        serde_json::to_string(&self.session.agreed_threads(&rows)).map_err(json_error)
    }

    /// The address of a cell as a comment on it names it: `Sheet1!B3`.
    pub fn cell_address(&self, sheet: u16, row: u32, col: u32) -> Option<String> {
        let sheets = self.session.list_sheets();
        let sheet = sheets.iter().find(|s| s.id == sheet)?;
        Some(sheet_file::page::threads::address(&sheet.name, row, col))
    }

    /// `{range, shown, total}` of a range longer than one placement takes;
    /// null for one that fits.
    pub fn first_rows(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
        to_page_js(&self.session.first_rows(sheet, range).map_err(map_err)?)
    }

    /// What a table bound to `{range, sizing?, print?}` shows.
    pub fn placed_range(&self, sheet: u16, shown: JsValue) -> Result<JsValue, JsValue> {
        let a: RangeArg = arg(shown)?;
        let content = self
            .session
            .placed_range(
                sheet,
                &a.range,
                a.sizing.unwrap_or_default(),
                a.print.unwrap_or_default(),
            )
            .map_err(map_err)?;
        to_page_js(&content)
    }

    /// What the window `{row, col, boxes, trimPt?, print?}` shows:
    /// `{content, range, starts}`.
    pub fn placed_window(&self, sheet: u16, window: JsValue) -> Result<JsValue, JsValue> {
        let a: WindowArg = arg(window)?;
        let w = self
            .session
            .placed_window(
                sheet,
                (a.row, a.col),
                &a.boxes,
                a.trim_pt.unwrap_or_default(),
                a.print.unwrap_or_default(),
            )
            .map_err(map_err)?;
        to_page_js(&w)
    }
}
