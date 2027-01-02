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

//! The wasm doors of files and dialect (sheet ADR 521): the package kind and
//! saving as another kind, the OpenDocument import, delimited text files as
//! the files they are, the CSV export and the formula display dialect. A forwarding shim like `lib.rs`'s.

use wasm_bindgen::prelude::*;

use crate::wasm::{map_err, to_js, SheetEngine};
use sheet_file::session::csv_file::CsvReadOptions;
use sheet_file::session::files::CsvExportOptions;
use sheet_file::session::SheetSession;

#[wasm_bindgen]
impl SheetEngine {
    /// `"xlsx"` or `"xlsm"`: the kind of the open workbook (a template
    /// opens as the workbook kind).
    pub fn workbook_kind(&self) -> String {
        self.session.workbook_kind()
    }

    /// Whether the workbook carries a VBA project (kept byte for byte,
    /// never run).
    pub fn has_macros(&self) -> bool {
        self.session.has_macros()
    }

    /// The workbook as the package kind `ext` names (`"xlsx"`, `"xlsm"`,
    /// `"xltx"`, `"xltm"`). As `.xlsx` a macro workbook leaves its VBA
    /// project out; the open workbook keeps it.
    pub fn save_as(&mut self, ext: &str) -> Result<Vec<u8>, JsValue> {
        self.session.save_as(ext).map_err(map_err)
    }

    /// `{macros, sheets, formulas, formatting, objects}`, and `text` with the
    /// loss entries of a CSV file's own encoding where there are any: what a
    /// file of the format `ext` (`"xlsx"`, `"csv"`, …) leaves out of the
    /// workbook, of `sheet` where the format holds one.
    pub fn losses_as(&self, ext: &str, sheet: u16) -> Result<JsValue, JsValue> {
        to_js(&self.session.losses_as(ext, sheet).map_err(map_err)?)
    }

    /// Import an OpenDocument spreadsheet (`.ods`, `.ots`) as a fresh
    /// workbook (replaces the current one).
    #[cfg(feature = "ods")]
    pub fn load_ods(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
        let now = self.session.now_serial();
        self.session = SheetSession::load_ods(bytes, now).map_err(map_err)?;
        Ok(())
    }

    /// Read the bytes of a CSV or TSV file as a fresh workbook of one sheet
    /// (replaces the current one). `separator` empty = the one its text
    /// shows; `locale_tag` (`"de-DE"`) is the language of its numbers and
    /// dates, empty = the one the file shows, and `reader_tag` the language
    /// of who opens it, for what the file does not show; `sheet_name` names
    /// the sheet.
    pub fn load_delimited(
        &mut self,
        bytes: &[u8],
        separator: &str,
        locale_tag: &str,
        sheet_name: &str,
        reader_tag: &str,
    ) -> Result<(), JsValue> {
        let opts = CsvReadOptions {
            separator: separator.chars().next(),
            locale: (!locale_tag.is_empty()).then_some(locale_tag),
            reader: (!reader_tag.is_empty()).then_some(reader_tag),
            sheet_name,
            now_serial: self.session.now_serial(),
        };
        self.session = SheetSession::load_delimited(bytes, &opts).map_err(map_err)?;
        Ok(())
    }

    /// `sheet` as a CSV or TSV file (`ext`): in the form of the one the
    /// workbook was read from, else as an export with `separator`.
    pub fn save_delimited(
        &self,
        ext: &str,
        sheet: u16,
        separator: &str,
    ) -> Result<Vec<u8>, JsValue> {
        self.session
            .save_delimited(ext, sheet, separator)
            .map_err(map_err)
    }

    /// The form of the CSV or TSV file the workbook was read from, as text
    /// for `set_delimited_source` once the workbook is read again.
    pub fn delimited_source(&self) -> Option<String> {
        self.session.delimited_source()
    }

    pub fn set_delimited_source(&mut self, source: &str) -> Result<(), JsValue> {
        self.session.set_delimited_source(source).map_err(map_err)
    }

    /// Carry the file's texts along with lines that moved (a sort's
    /// `texts`), `back` to undo it.
    pub fn move_texts(&mut self, moves: JsValue, back: bool) -> Result<(), JsValue> {
        let moves = serde_wasm_bindgen::from_value(moves);
        let moves = moves.map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.session.move_texts(&moves, back);
        Ok(())
    }

    /// The sheet (or `range`, empty = the used range) as CSV text: the
    /// delimiter (`","`, `";"`, a tab), the formatted or the raw values, a
    /// leading BOM.
    pub fn export_csv(
        &self,
        sheet: u16,
        delimiter: &str,
        formatted: bool,
        bom: bool,
        range: &str,
    ) -> Result<String, JsValue> {
        let opts = CsvExportOptions {
            delimiter: delimiter.to_string(),
            formatted,
            bom,
            range: range.to_string(),
        };
        self.session.export_csv(sheet, &opts).map_err(map_err)
    }

    /// `{r1c1, lang}`: how formulas are shown and typed.
    pub fn formula_display(&self) -> Result<JsValue, JsValue> {
        to_js(&self.session.formula_display())
    }

    /// Show formulas in R1C1 (kept in the workbook) and in the language of
    /// `lang_tag` (`"de-DE"`; no table → English). Storage is unchanged.
    pub fn set_formula_display(&mut self, r1c1: bool, lang_tag: &str) -> Result<(), JsValue> {
        self.session
            .set_formula_display(r1c1, lang_tag)
            .map_err(map_err)
    }

    /// Canonical input → the display dialect, for the cell at `(row, col)`.
    pub fn formula_to_display(&self, row: u32, col: u32, input: &str) -> String {
        self.session.formula_to_display(row, col, input)
    }

    /// Display-dialect input → canonical input, for the cell at `(row, col)`.
    pub fn formula_from_display(&self, row: u32, col: u32, input: &str) -> String {
        self.session.formula_from_display(row, col, input)
    }
}
