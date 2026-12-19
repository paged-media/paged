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

//! # sheet-js — the wasm-bindgen surface (spec §4, the final Rust join)
//!
//! ALL spreadsheet semantics live in the Rust `sheet-*` crates (constitution
//! hard rule). This crate is the THIN boundary that exposes one wasm class —
//! `SheetEngine` — over the plain-Rust [`core::SheetSession`]. Every method
//! forwards to the session and serialises its serde structs across the wasm
//! door with `serde-wasm-bindgen`; nothing computes here.
//!
//! ## Two layers, one logic
//!
//! - [`core::SheetSession`] — plain Rust, native-typed. The full engine
//!   (load → recalc → set → save → lower) lives here, so `sheet-conformance`
//!   exercises it WITHOUT a wasm runtime (`tests/js_surface.rs`).
//! - `SheetEngine` (below) — `#[cfg(target_arch = "wasm32")]` only, because
//!   `JsValue`-returning `#[wasm_bindgen]` methods compile only for wasm32.
//!   It is a forwarding shim with NO logic of its own.
//!
//! ## The TS consumer contract (`sheet-bundle/src/engine.ts`)
//!
//! The facade boots `new mod.SheetEngine()` (an empty workbook), then calls the
//! snake_case instance methods `load_xlsx` / `save_xlsx` / `set_cell` /
//! `get_cell_display` / `get_range_lowered` / `paginate` / `get_grid_scene` /
//! `set_grid_selection` / `list_sheets` / `free`. The names and JSON shapes
//! below match that contract exactly; `metadata` / `set_now` are additive (the
//! panel uses them).

pub mod core;
pub mod snapshot;

#[cfg(target_arch = "wasm32")]
mod wasm_files;
#[cfg(target_arch = "wasm32")]
mod wasm_snapshot;
#[cfg(target_arch = "wasm32")]
mod wasm_w2;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use crate::core::{
        CellInput, FindOptions, FrameBoxArg, GridSceneOptions, LowerOptions, PaginateOptionsArg,
        SheetSession, StructuralEdit,
    };
    use wasm_bindgen::prelude::*;

    /// The wasm class the bundle consumes (`sheet-bundle/src/engine.ts`'s
    /// `SheetWasmEngine`). A thin shim over [`SheetSession`] — every method
    /// forwards; nothing computes here (semantics live in the Rust crates).
    #[wasm_bindgen]
    pub struct SheetEngine {
        pub(crate) session: SheetSession,
    }

    #[wasm_bindgen]
    impl SheetEngine {
        /// Construct an empty workbook (one sheet "Sheet1") — lets the panel
        /// start without a file. The facade calls `new mod.SheetEngine()`.
        #[wasm_bindgen(constructor)]
        pub fn new() -> SheetEngine {
            SheetEngine {
                session: SheetSession::new(),
            }
        }

        /// Parse + load an xlsx into this engine (replaces the current
        /// workbook). Recalc runs as part of the load.
        pub fn load_xlsx(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
            // Carry the host clock across the load so its recalc sees it.
            let now = self.session.now_serial();
            self.session = SheetSession::load_xlsx_at(bytes, now).map_err(map_err)?;
            Ok(())
        }

        /// Import delimited text (CSV/TSV) as a fresh one-sheet workbook
        /// (replaces the current one). `delimiter` empty = sniff; the
        /// `locale_tag` (host language, `"de-DE"`) reads numbers and dates;
        /// `sheet_name` names the sheet. Typing is Rust's (`core::csv`).
        pub fn load_csv(
            &mut self,
            text: &str,
            delimiter: &str,
            locale_tag: &str,
            sheet_name: &str,
        ) -> Result<(), JsValue> {
            let now = self.session.now_serial();
            let delim = delimiter.chars().next();
            self.session = SheetSession::load_csv(text, delim, locale_tag, sheet_name, now)
                .map_err(map_err)?;
            Ok(())
        }

        /// Re-emit the workbook as XLSX bytes (lazy-verbatim preservation).
        pub fn save_xlsx(&mut self) -> Result<Vec<u8>, JsValue> {
            self.session.save_xlsx().map_err(map_err)
        }

        /// Engine ADR 1096 — write the page's preset of drawing shape `id`
        /// (`name`, `adjusts` as `[["adj", "val 16667"]]`) into the workbook.
        pub fn set_shape_preset(
            &mut self,
            id: &str,
            name: &str,
            adjusts: JsValue,
        ) -> Result<bool, JsValue> {
            let adjusts: Vec<(String, String)> = serde_wasm_bindgen::from_value(adjusts)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session
                .set_shape_preset(id, name, &adjusts)
                .map_err(map_err)
        }

        /// Commit one cell input (value or formula). Returns
        /// `{changed:[{sheet,row,col,display}], circular:[{sheet,row,col}]}`.
        pub fn set_cell(
            &mut self,
            sheet: u16,
            row: u32,
            col: u32,
            input: &str,
        ) -> Result<JsValue, JsValue> {
            let result = self
                .session
                .set_cell(sheet, row, col, input)
                .map_err(map_err)?;
            to_js(&result)
        }

        /// Commit a batch of inputs `[{sheet,row,col,input}]` with ONE
        /// recalc. Every input is validated and parsed first: a bad sheet id
        /// or a parse error rejects the whole batch (boundary error), the
        /// workbook untouched. Returns the slim `{changedCount, circular}`.
        pub fn set_cells(&mut self, inputs: JsValue) -> Result<JsValue, JsValue> {
            let inputs: Vec<CellInput> = serde_wasm_bindgen::from_value(inputs)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let result = self.session.set_cells(&inputs).map_err(map_err)?;
            to_js(&result)
        }

        /// The current formatted display of one cell (`""` for empty/OOB).
        pub fn get_cell_display(&self, sheet: u16, row: u32, col: u32) -> String {
            self.session.get_cell_display(sheet, row, col)
        }

        /// The cell's re-enterable INPUT text (`"=…"` for a formula cell;
        /// `""` for empty/OOB) — the ADR-012 undo journal's faithful inverse.
        pub fn get_cell_input(&self, sheet: u16, row: u32, col: u32) -> String {
            self.session.get_cell_input(sheet, row, col)
        }

        /// Stable publishing-grade sort of a range's rows by `key_col`
        /// (0-based, RELATIVE to the range). Formula cells move with their
        /// row (relative references re-addressed, Excel's rule); a range
        /// holding spilled array output REFUSES with a boundary error
        /// (semantics documented on the session method). Returns
        /// `{changed,circular,edits}` — `edits` carries the per-cell
        /// prev/next inputs for the bundle's ADR-012 journal.
        pub fn sort_range(
            &mut self,
            sheet: u16,
            range: &str,
            key_col: u32,
            ascending: bool,
            has_header: bool,
        ) -> Result<JsValue, JsValue> {
            let result = self
                .session
                .sort_range(sheet, range, key_col, ascending, has_header)
                .map_err(map_err)?;
            to_js(&result)
        }

        /// Set one column criterion of the sheet's filter VIEW over `range`
        /// (header row first): `kind` is `"equals"`, `"contains"`, `"top"`
        /// or `"bottom"`, `col` 0-based within the range. The page lowering
        /// skips the hidden rows; nothing is written into the xlsx. Returns
        /// `{hiddenRows}` (0-based sheet rows).
        pub fn set_filter(
            &mut self,
            sheet: u16,
            range: &str,
            col: u32,
            kind: &str,
            value: &str,
        ) -> Result<JsValue, JsValue> {
            let result = self
                .session
                .set_filter(sheet, range, col, kind, value)
                .map_err(map_err)?;
            to_js(&result)
        }

        /// Remove the sheet's filter view; returns `{hiddenRows}` (the rows
        /// still hidden by it — always empty).
        pub fn clear_filter(&mut self, sheet: u16) -> Result<JsValue, JsValue> {
            let result = self.session.clear_filter(sheet).map_err(map_err)?;
            to_js(&result)
        }

        /// Find every populated cell matching `needle`. `sheet` scopes to
        /// one sheet; `undefined` scans the whole workbook. `opts` is
        /// `{matchCase?, entireCell?, inFormulas?}` (undefined/partial
        /// accepted). Returns `[{sheet,row,col,excerpt}]` in row-major
        /// order. An empty needle is a boundary error.
        pub fn find_all(
            &self,
            sheet: Option<u16>,
            needle: &str,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let opts: FindOptions = if opts.is_undefined() || opts.is_null() {
                FindOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let hits = self
                .session
                .find_all(sheet, needle, opts)
                .map_err(map_err)?;
            to_js(&hits)
        }

        /// Replace every occurrence of `needle` with `replacement` over the
        /// scope, operating on cell INPUT texts re-entered through the
        /// normal `set_cell` lane (a replacement that fails to parse SKIPS
        /// that cell — reported, never half-applied). Returns
        /// `{occurrences,changed,circular,edits,skipped}`.
        pub fn replace_all(
            &mut self,
            sheet: Option<u16>,
            needle: &str,
            replacement: &str,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let opts: FindOptions = if opts.is_undefined() || opts.is_null() {
                FindOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let result = self
                .session
                .replace_all(sheet, needle, replacement, opts)
                .map_err(map_err)?;
            to_js(&result)
        }

        /// The workbook's theme part (`xl/theme/theme1.xml`) as the argument
        /// of the engine's `setTheme` (engine ADR 1056; the one shared
        /// reader), or `null` when the workbook has none. The part rides
        /// along as `source`, so the document re-emits it untouched.
        pub fn get_theme(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.theme_wire())
        }

        /// Lower a range (`"A1:D9"` or `"A1"`) to the `LoweredContent` IR.
        pub fn get_range_lowered(
            &self,
            sheet: u16,
            range: &str,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            // Accept undefined/null/partial — serde defaults fill the rest.
            let opts: LowerOptions = if opts.is_undefined() || opts.is_null() {
                LowerOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let lowered = self
                .session
                .get_range_lowered(sheet, range, opts)
                .map_err(map_err)?;
            to_js(&lowered)
        }

        /// Lower a range to the `LoweredContent` IR with the workbook's REAL
        /// per-cell visual styles resolved (the M1 style-map track), rather
        /// than the frozen key-0-only table `get_range_lowered` emits.
        ///
        /// ADR-023: the host's Character/Paragraph panels read cell text
        /// formatting through this door while paged.sheet's edit context is
        /// active. Base styles only — see `SheetSession::get_range_styled`.
        pub fn get_range_styled(
            &self,
            sheet: u16,
            range: &str,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let opts: LowerOptions = if opts.is_undefined() || opts.is_null() {
                LowerOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let lowered = self
                .session
                .get_range_styled(sheet, range, opts)
                .map_err(map_err)?;
            to_js(&lowered)
        }

        /// Lower a range for the PAGE (Wave 4): real per-cell styles with
        /// conditional formatting folded on top, grid rules on by default.
        /// The placed table's door; `get_range_lowered` keeps its key-0
        /// contract.
        pub fn get_range_page(
            &self,
            sheet: u16,
            range: &str,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let opts: LowerOptions = if opts.is_undefined() || opts.is_null() {
                LowerOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let lowered = self
                .session
                .get_range_page(sheet, range, opts)
                .map_err(map_err)?;
            to_js(&lowered)
        }

        /// Lower explicit tracks for the page (ADR 510):
        /// `{rows, cols, headerRows?, frozenCols?, printHeadings?,
        /// printGridlines?}` → `LoweredContent` with sheet indices.
        pub fn get_tracks_page(&self, sheet: u16, spec: JsValue) -> Result<JsValue, JsValue> {
            let spec: crate::core::TracksSpec = serde_wasm_bindgen::from_value(spec)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let lowered = self.session.get_tracks_page(sheet, spec).map_err(map_err)?;
            page_to_js(&self.session, sheet, &lowered)
        }

        /// The page table of a frame (ADR 510): `{topRow, leftCol, widthPt,
        /// heightPt, freezeRows?, freezeCols?, printHeadings?,
        /// printGridlines?}` → `LoweredContent` (frame window + tracks).
        pub fn get_frame_page(&self, sheet: u16, spec: JsValue) -> Result<JsValue, JsValue> {
            let spec: crate::core::FramePageSpec = serde_wasm_bindgen::from_value(spec)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let lowered = self.session.get_frame_page(sheet, spec).map_err(map_err)?;
            page_to_js(&self.session, sheet, &lowered)
        }

        /// Wave 5 — the re-enterable INPUT text of every cell in `range`
        /// (row-major `string[][]`; formulas with `=`): a copy's snapshot.
        pub fn get_range_inputs(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
            let rows = self
                .session
                .get_range_inputs(sheet, range)
                .map_err(map_err)?;
            to_js(&rows)
        }

        /// Wave 5 — re-address copied inputs (`string[][]`) for a paste
        /// `drow` rows down / `dcol` columns right on `sheet` (the copy
        /// rule: `$` honoured, off-grid → `#REF!`). Pure — writes nothing.
        pub fn shift_formulas(
            &self,
            sheet: u16,
            inputs: JsValue,
            drow: i32,
            dcol: i32,
        ) -> Result<JsValue, JsValue> {
            let inputs: Vec<Vec<String>> = serde_wasm_bindgen::from_value(inputs)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let out = self
                .session
                .shift_formulas(sheet, &inputs, drow as i64, dcol as i64)
                .map_err(map_err)?;
            to_js(&out)
        }

        /// Wave 5 — fill `dst` from `src` (the fill handle with
        /// `series = true`; fill down/right with `false`). Returns
        /// `{changed, circular, edits}` — `edits` journal as one undo step.
        pub fn fill_range(
            &mut self,
            sheet: u16,
            src: &str,
            dst: &str,
            series: bool,
        ) -> Result<JsValue, JsValue> {
            let result = self
                .session
                .fill_range(sheet, src, dst, series)
                .map_err(map_err)?;
            to_js(&result)
        }

        /// Read a range (`"A1:D9"` or `"A1"`) as a rectangular grid of
        /// formatted DISPLAY strings (K-6 / S-14 — the clipboard copy
        /// interchange). Returns `string[][]` (row-major, `""` for empty
        /// cells). Junk endpoints / an OOB sheet are boundary errors.
        pub fn get_range_values(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
            let rows = self
                .session
                .get_range_values(sheet, range)
                .map_err(map_err)?;
            to_js(&rows)
        }

        /// Paginate a range across the host frame chain's content boxes (Wave
        /// 2D, S-05). `frames` is the chain's content boxes
        /// (`[{widthPt,heightPt}]`); returns the serialized `Vec<Page>` (each
        /// `{frameIndex, content, continued, oversize}`). Reuses
        /// `sheet_lower::paginate`. Accepts undefined/null/partial `opts`.
        pub fn paginate(
            &self,
            sheet: u16,
            range: &str,
            frames: JsValue,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let frames: Vec<FrameBoxArg> = if frames.is_undefined() || frames.is_null() {
                Vec::new()
            } else {
                serde_wasm_bindgen::from_value(frames)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let opts: PaginateOptionsArg = if opts.is_undefined() || opts.is_null() {
                PaginateOptionsArg::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let pages = self
                .session
                .paginate(sheet, range, frames, opts)
                .map_err(map_err)?;
            to_js(&pages)
        }

        /// Paginate several ranges of `sheet` in sequence across the chain's
        /// content boxes (a print area of several ranges): the pages of each
        /// range in turn, each `{frameIndex, content, continued, oversize,
        /// area}`; a range starts in the room the one before it left.
        pub fn paginate_areas(
            &self,
            sheet: u16,
            ranges: Vec<String>,
            frames: JsValue,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            let frames: Vec<FrameBoxArg> = if frames.is_undefined() || frames.is_null() {
                Vec::new()
            } else {
                serde_wasm_bindgen::from_value(frames)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let opts: PaginateOptionsArg = if opts.is_undefined() || opts.is_null() {
                PaginateOptionsArg::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let pages = self
                .session
                .paginate_areas(sheet, &ranges, frames, opts)
                .map_err(map_err)?;
            to_js(&pages)
        }

        /// Window a sheet into a `GridScene` for the sheets-mode grid surface
        /// (`{viewport,cells,styles,gridlines,selection}`; spec §8.1). Folds in
        /// any selection recorded by `set_grid_selection` for the same sheet.
        pub fn get_grid_scene(
            &self,
            sheet: u16,
            first_row: u32,
            first_col: u32,
            w_pt: f64,
            h_pt: f64,
            opts: JsValue,
        ) -> Result<JsValue, JsValue> {
            // Accept undefined/null/partial — serde defaults fill the rest.
            let opts: GridSceneOptions = if opts.is_undefined() || opts.is_null() {
                GridSceneOptions::default()
            } else {
                serde_wasm_bindgen::from_value(opts)
                    .map_err(|e| JsValue::from_str(&e.to_string()))?
            };
            let scene = self
                .session
                .get_grid_scene(sheet, first_row, first_col, w_pt, h_pt, opts)
                .map_err(map_err)?;
            to_js(&scene)
        }

        /// The tracks a sheet frame shows (ADR 510) for
        /// `{topRow, leftCol, widthPt, heightPt, freezeRows?, freezeCols?}`:
        /// `{rows, cols, rowHeightsPt, colWidthsPt, frozenRows, frozenCols,
        /// widthPt, heightPt, partialRow, partialCol}`.
        pub fn get_frame_window(&self, sheet: u16, spec: JsValue) -> Result<JsValue, JsValue> {
            let spec: sheet_grid::FrameWindowSpec = serde_wasm_bindgen::from_value(spec)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let window = self
                .session
                .get_frame_window(sheet, spec)
                .map_err(map_err)?;
            to_js(&window)
        }

        /// Where Ctrl+arrow lands: `[row, col]`.
        pub fn data_edge(
            &self,
            sheet: u16,
            row: u32,
            col: u32,
            d_row: i32,
            d_col: i32,
        ) -> Result<Vec<u32>, JsValue> {
            let (r, c) = self
                .session
                .data_edge(sheet, row, col, d_row, d_col)
                .map_err(map_err)?;
            Ok(vec![r, c])
        }

        /// Status-bar statistics of a range: `{count, numbers, sum, average,
        /// min, max, sumDisplay, averageDisplay}` (sheet ADR 510).
        pub fn range_stats(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
            let stats = self.session.range_stats(sheet, range).map_err(map_err)?;
            to_js(&stats)
        }

        /// Record the sheets-mode selection rectangle (consumed by the next
        /// `get_grid_scene` for the same sheet).
        pub fn set_grid_selection(
            &mut self,
            sheet: u16,
            anchor_row: u32,
            anchor_col: u32,
            rows: u32,
            cols: u32,
        ) -> Result<(), JsValue> {
            self.session
                .set_grid_selection(sheet, anchor_row, anchor_col, rows, cols)
                .map_err(map_err)
        }

        /// Enumerate the workbook's sheets (`[{id,name,rows,cols}]`).
        pub fn list_sheets(&self) -> JsValue {
            to_js(&self.session.list_sheets()).unwrap_or(JsValue::NULL)
        }

        /// Enumerate the workbook's charts (spec §8.4, W4):
        /// `[{index,hostSheet,kind,title,seriesCount,flattened3d,source,
        /// chartsheet,combo}]`.
        pub fn list_charts(&self) -> JsValue {
            to_js(&self.session.list_charts()).unwrap_or(JsValue::NULL)
        }

        /// The chart-kind tags `add_chart` accepts, in panel order (one per
        /// kind and grouping: `column`, `stackedColumn`,
        /// `percentStackedColumn`, … `boxWhisker`). The panel READS the
        /// set rather than hard-coding it, so a kind can never be offered
        /// that the engine refuses (all chart semantics stay in Rust).
        pub fn chart_kinds(&self) -> JsValue {
            to_js(&crate::core::CHART_KIND_TAGS.to_vec()).unwrap_or(JsValue::NULL)
        }

        /// AUTHOR a chart over live data (empty `categories` = none; kind
        /// ∈ `chart_kinds()`; empty title = none). `series_in` is the
        /// transpose control: `"columns"` (or empty) reads one series per
        /// values COLUMN, `"rows"` one per ROW — the same cells read the
        /// other way round, never a rewrite of the user's data. Returns
        /// the new chart index — the same handle the geometry/lowering
        /// lanes take. The chart is written into the xlsx on save.
        pub fn add_chart(
            &mut self,
            sheet: u16,
            values: &str,
            categories: &str,
            kind: &str,
            title: &str,
            series_in: &str,
        ) -> Result<u32, JsValue> {
            self.session
                .add_chart(sheet, values, categories, kind, title, series_in)
                .map_err(map_err)
        }

        /// The chartsheets (a tab that is one chart): `[{sheet,name,chart}]`.
        pub fn list_chartsheets(&self) -> JsValue {
            to_js(&self.session.list_chartsheets()).unwrap_or(JsValue::NULL)
        }

        /// The sparklines of `sheet`: `[{sheet,row,col,kind,data}]`.
        pub fn list_sparklines(&self, sheet: u16) -> JsValue {
            to_js(&self.session.list_sparklines(sheet)).unwrap_or(JsValue::NULL)
        }

        /// The primitives of the sparkline in a cell, drawn in a
        /// `w_pt × h_pt` box (null when the cell has none).
        pub fn sparkline_geometry(
            &self,
            sheet: u16,
            row: u32,
            col: u32,
            w_pt: f64,
            h_pt: f64,
        ) -> JsValue {
            match self.session.sparkline_geometry(sheet, row, col, w_pt, h_pt) {
                Some(p) => to_js(&p).unwrap_or(JsValue::NULL),
                None => JsValue::NULL,
            }
        }

        /// Enumerate the worksheets with a FROZEN PANE (spec §8.1):
        /// `[{sheet,rows,cols}]`. The split also folds into `get_grid_scene`.
        pub fn list_freeze_panes(&self) -> JsValue {
            to_js(&self.session.list_freeze_panes()).unwrap_or(JsValue::NULL)
        }

        /// Enumerate the worksheets carrying DATA VALIDATIONS (spec §1.1/§11 —
        /// PRESERVE-ONLY, never enforced/rendered): `[{sheet,count,kinds}]`. A
        /// read-only inventory for preservation transparency (the panel shows
        /// that the workbook carries validations Paged preserves but does not
        /// enforce); the rules round-trip byte-identical regardless.
        pub fn list_data_validations(&self) -> JsValue {
            to_js(&self.session.list_data_validations()).unwrap_or(JsValue::NULL)
        }

        /// Enumerate the workbook's cell comments / notes (preserve-first, spec
        /// §10.2): `[{sheet,row,col,author,text}]`. The grid shows an indicator
        /// (folded into `get_grid_scene`); this carries the text for the
        /// panel/hover. The comments parts round-trip byte-identical (opaque).
        pub fn list_comments(&self) -> JsValue {
            to_js(&self.session.list_comments()).unwrap_or(JsValue::NULL)
        }

        /// Enumerate the engine's registered IMPLEMENTED functions for the
        /// formula-bar autocomplete (S-04). The name table is codegen'd from
        /// the function registry (`registry/functions/*.yaml`) — the bundle's
        /// completion list is the engine's truth (constitution §7), never a
        /// hand-kept TS list. Returns `[{name,family,minArgs,maxArgs}]`
        /// (`maxArgs` null = variadic).
        pub fn list_functions(&self) -> JsValue {
            to_js(&self.session.list_functions()).unwrap_or(JsValue::NULL)
        }

        /// Resolve chart `chart_index`'s series ranges against the live model
        /// and generate its geometry IR for a `w_pt × h_pt` content box (the
        /// same IR the page paged.draw lowering AND the grid view consume).
        /// Returns `{widthPt,heightPt,prims:[...]}`. An OOB index errors.
        pub fn get_chart_geometry(
            &self,
            chart_index: u32,
            w_pt: f64,
            h_pt: f64,
        ) -> Result<JsValue, JsValue> {
            let geom = self
                .session
                .get_chart_geometry(chart_index, w_pt, h_pt)
                .map_err(map_err)?;
            to_js(&geom)
        }

        /// Workbook metadata (`{dateSystem,unparsedFormulas,dirty}`).
        pub fn metadata(&self) -> JsValue {
            to_js(&self.session.metadata()).unwrap_or(JsValue::NULL)
        }

        /// Update the `NOW`/`TODAY` serial.
        pub fn set_now(&mut self, serial: f64) {
            self.session.set_now(serial);
        }

        /// Set `NOW`/`TODAY` from the host clock (`Date.now()` + the host's
        /// `getTimezoneOffset()`); the serial conversion (date system,
        /// local time) is Rust's. Returns the serial. No recalc.
        pub fn set_clock(&mut self, unix_ms: f64, tz_offset_min: f64) -> f64 {
            self.session.set_clock(unix_ms, tz_offset_min)
        }

        /// Recalculate volatile cells against the current clock:
        /// `{changed,circular}`.
        pub fn recalc_volatile(&mut self) -> Result<JsValue, JsValue> {
            to_js(&self.session.recalc_volatile())
        }

        /// The `<calcPr>` iteration knobs in effect:
        /// `{iterative,maxIter,maxChange}`.
        pub fn calc_settings(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.calc_settings())
        }

        /// Toggle iterative calculation (written back to `<calcPr>` on save).
        pub fn set_iterative(
            &mut self,
            on: bool,
            max_iter: u32,
            max_change: f64,
        ) -> Result<JsValue, JsValue> {
            to_js(&self.session.set_iterative(on, max_iter, max_change))
        }

        /// Set the calculation mode (`auto` | `autoNoTable` | `manual`;
        /// written back to `<calcPr calcMode>`): `{changed,circular}`.
        pub fn set_calc_mode(&mut self, mode: &str) -> Result<JsValue, JsValue> {
            let r = self.session.set_calc_mode(mode).map_err(map_err)?;
            to_js(&r)
        }

        /// Calculate Now (F9): every pending cell and the volatile ones.
        pub fn calculate_now(&mut self) -> Result<JsValue, JsValue> {
            to_js(&self.session.calculate_now())
        }

        /// Calculate Sheet (Shift+F9): the pending cells of one sheet.
        pub fn calculate_sheet(&mut self, sheet: u16) -> Result<JsValue, JsValue> {
            let r = self.session.calculate_sheet(sheet).map_err(map_err)?;
            to_js(&r)
        }

        /// Whether edits wait for a calculation (manual mode).
        pub fn is_calc_pending(&self) -> bool {
            self.session.is_calc_pending()
        }

        /// Precision as displayed (`<calcPr fullPrecision>`).
        pub fn set_full_precision(&mut self, full: bool) {
            self.session.set_full_precision(full);
        }

        /// Name the document for `CELL("filename")` (empty: unsaved).
        pub fn set_document_name(&mut self, name: &str) -> Result<JsValue, JsValue> {
            let r = self.session.set_document_name(name);
            to_js(&r)
        }

        /// Add a worksheet at the end (empty name = next free `SheetN`);
        /// returns its id.
        pub fn add_sheet(&mut self, name: &str) -> Result<u16, JsValue> {
            self.session.add_sheet(name).map_err(map_err)
        }

        /// Rename a worksheet (Excel's name rules; unique).
        pub fn rename_sheet(&mut self, sheet: u16, name: &str) -> Result<(), JsValue> {
            self.session.rename_sheet(sheet, name).map_err(map_err)
        }

        /// Delete a worksheet (references to it become `#REF!`); returns
        /// `{changed,circular}`.
        pub fn delete_sheet(&mut self, sheet: u16) -> Result<JsValue, JsValue> {
            let r = self.session.delete_sheet(sheet).map_err(map_err)?;
            to_js(&r)
        }

        /// Insert/delete rows or columns: `kind` is `"insertRows"`,
        /// `"deleteRows"`, `"insertCols"` or `"deleteCols"`; `at` is
        /// 0-based. References are rewritten; refused (model untouched)
        /// when preserved content would be left addressing the wrong cells.
        /// Returns `{changed,circular}`.
        pub fn structural_edit(
            &mut self,
            sheet: u16,
            kind: &str,
            at: u32,
            n: u32,
        ) -> Result<JsValue, JsValue> {
            let kind = match kind {
                "insertRows" => StructuralEdit::InsertRows,
                "deleteRows" => StructuralEdit::DeleteRows,
                "insertCols" => StructuralEdit::InsertCols,
                "deleteCols" => StructuralEdit::DeleteCols,
                other => {
                    return Err(JsValue::from_str(&format!(
                        "unknown structural edit {other:?}"
                    )))
                }
            };
            let r = self
                .session
                .structural_edit(sheet, kind, at, n)
                .map_err(map_err)?;
            to_js(&r)
        }
    }

    #[wasm_bindgen]
    impl SheetEngine {
        // ── Wave 6: formatting & layout ──────────────────────────────

        /// Apply a partial cell style to a range (or a defined name / table
        /// name): `patch` is `{numFmt?, fontName?, fontSize?, bold?,
        /// italic?, underline?, fontColor?, fill?, borderTop?/Right?/
        /// Bottom?/Left?: {style, color?}, hAlign?, vAlign?, wrap?}`.
        /// Returns `{cells, styles}`.
        pub fn set_style(
            &mut self,
            sheet: u16,
            range: &str,
            patch: JsValue,
        ) -> Result<JsValue, JsValue> {
            let patch: crate::core::StylePatchArg = serde_wasm_bindgen::from_value(patch)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let r = self
                .session
                .set_style(sheet, range, patch)
                .map_err(map_err)?;
            to_js(&r)
        }

        /// The full style of one cell (the `set_style` patch shape, every
        /// field present).
        pub fn get_style(&self, sheet: u16, row: u32, col: u32) -> Result<JsValue, JsValue> {
            let r = self.session.get_style(sheet, row, col).map_err(map_err)?;
            to_js(&r)
        }

        // ── W2.3: hyperlinks, notes, pictures (sheet ADR 526) ───────────

        /// The sheet's hyperlinks: `[{sheet, range, url?, location?,
        /// display?, tooltip?}]`.
        pub fn list_hyperlinks(&self, sheet: u16) -> Result<JsValue, JsValue> {
            to_js(&self.session.list_hyperlinks(sheet).map_err(map_err)?)
        }

        /// Link `range` to `{url?, location?, display?, tooltip?}`.
        pub fn set_hyperlink(
            &mut self,
            sheet: u16,
            range: &str,
            link: JsValue,
        ) -> Result<(), JsValue> {
            let link = serde_wasm_bindgen::from_value(link)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session
                .set_hyperlink(sheet, range, link)
                .map_err(map_err)
        }

        /// Remove every link touching `range`; returns how many.
        pub fn remove_hyperlinks(&mut self, sheet: u16, range: &str) -> Result<u32, JsValue> {
            self.session
                .remove_hyperlinks(sheet, range)
                .map_err(map_err)
        }

        /// Make the sheet's links exactly `links` (a `list_hyperlinks`
        /// result; undo).
        pub fn restore_hyperlinks(&mut self, sheet: u16, links: JsValue) -> Result<(), JsValue> {
            let links = serde_wasm_bindgen::from_value(links)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session
                .restore_hyperlinks(sheet, links)
                .map_err(map_err)
        }

        /// Set (add or replace) the note of a cell.
        pub fn set_note(
            &mut self,
            sheet: u16,
            row: u32,
            col: u32,
            author: &str,
            text: &str,
        ) -> Result<(), JsValue> {
            self.session
                .set_note(sheet, row, col, author, text)
                .map_err(map_err)
        }

        /// Delete the note of a cell; `false` when it has none.
        pub fn delete_note(&mut self, sheet: u16, row: u32, col: u32) -> Result<bool, JsValue> {
            self.session.delete_note(sheet, row, col).map_err(map_err)
        }

        /// The threaded comments of a sheet: `[{sheet, row, col, resolved,
        /// comments: [{id, parentId?, personId, displayName?, userId?,
        /// providerId?, timestamp, text, done}]}]`.
        pub fn list_threads(&self, sheet: u16) -> Result<JsValue, JsValue> {
            let t = self.session.list_threads(sheet).map_err(map_err)?;
            to_js(&t)
        }

        /// Start a thread on a cell; returns the root comment's id. `seed`
        /// feeds the ids, `timestamp` is the comment's `dT` text.
        pub fn add_thread(
            &mut self,
            sheet: u16,
            row: u32,
            col: u32,
            display_name: &str,
            user_id: &str,
            provider_id: &str,
            timestamp: &str,
            text: &str,
            seed: u32,
        ) -> Result<String, JsValue> {
            let author = sheet_xlsx::threaded::Author {
                display_name,
                user_id,
                provider_id,
            };
            self.session
                .add_thread(sheet, row, col, &author, timestamp, text, seed)
                .map_err(map_err)
        }

        /// Reply to the thread on a cell; returns the reply's id.
        pub fn reply_thread(
            &mut self,
            sheet: u16,
            row: u32,
            col: u32,
            display_name: &str,
            user_id: &str,
            provider_id: &str,
            timestamp: &str,
            text: &str,
            seed: u32,
        ) -> Result<String, JsValue> {
            let author = sheet_xlsx::threaded::Author {
                display_name,
                user_id,
                provider_id,
            };
            self.session
                .reply_thread(sheet, row, col, &author, timestamp, text, seed)
                .map_err(map_err)
        }

        /// Replace the text of a comment; `false` when `id` is unknown.
        pub fn edit_thread_comment(
            &mut self,
            sheet: u16,
            id: &str,
            text: &str,
        ) -> Result<bool, JsValue> {
            self.session
                .edit_thread_comment(sheet, id, text)
                .map_err(map_err)
        }

        /// Delete a comment (a root takes its thread); `false` when unknown.
        pub fn delete_thread_comment(&mut self, sheet: u16, id: &str) -> Result<bool, JsValue> {
            self.session
                .delete_thread_comment(sheet, id)
                .map_err(map_err)
        }

        /// Resolve (`done`) or reopen the thread on a cell.
        pub fn set_thread_done(
            &mut self,
            sheet: u16,
            row: u32,
            col: u32,
            done: bool,
        ) -> Result<bool, JsValue> {
            self.session
                .set_thread_done(sheet, row, col, done)
                .map_err(map_err)
        }

        /// The sheet's pictures in sheet points: `[{id, sheet, name, descr?,
        /// media, contentType, x, y, w, h, inCell, row, col}]`.
        pub fn list_pictures(&self, sheet: u16) -> Result<JsValue, JsValue> {
            to_js(&self.session.list_pictures(sheet).map_err(map_err)?)
        }

        /// The bytes of a picture's media part.
        pub fn picture_bytes(&self, media: &str) -> Result<Vec<u8>, JsValue> {
            self.session.picture_bytes(media).map_err(map_err)
        }

        /// Engine ADR 1037 — straight RGBA pixels (`width` × `height`)
        /// through a picture's filter stack (`ops`, the JSON list of
        /// `RasterOp`), evaluated by the engine's one evaluator
        /// (`paged-image-adjust`): the grid draws a corrected picture as
        /// the page does.
        pub fn adjust_picture_rgba(
            &self,
            rgba: &[u8],
            width: u32,
            height: u32,
            ops: &str,
        ) -> Result<Vec<u8>, JsValue> {
            let ops = paged_model::image_adjust::adjustments_from_json(ops)
                .ok_or_else(|| JsValue::from_str("not a filter stack"))?;
            if rgba.len() != (width as usize) * (height as usize) * 4 {
                return Err(JsValue::from_str("the pixels are not width × height RGBA"));
            }
            Ok(paged_image_adjust::apply_rgba8(
                rgba, width, height, &ops, 1.0,
            ))
        }

        // ── W2.5: conditional-format authoring (sheet ADR 523) ──────────

        /// The sheet's conditional-format rules, highest priority first:
        /// `[{index, ranges, rule}]` (the rule in the model's JSON shape).
        pub fn cf_rules(&self, sheet: u16) -> Result<JsValue, JsValue> {
            to_js(&self.session.cf_rules(sheet).map_err(map_err)?)
        }

        /// Add a rule at the top: `spec` is `{ranges, kind, stopIfTrue?,
        /// dxf?}`. Returns its index (0).
        pub fn add_cf_rule(&mut self, sheet: u16, spec: JsValue) -> Result<u32, JsValue> {
            let spec = serde_wasm_bindgen::from_value(spec)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session.add_cf_rule(sheet, spec).map_err(map_err)
        }

        /// Replace rule `index` (`spec` as for `add_cf_rule`).
        pub fn update_cf_rule(
            &mut self,
            sheet: u16,
            index: u32,
            spec: JsValue,
        ) -> Result<(), JsValue> {
            let spec = serde_wasm_bindgen::from_value(spec)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session
                .update_cf_rule(sheet, index, spec)
                .map_err(map_err)
        }

        /// Delete rule `index`.
        pub fn delete_cf_rule(&mut self, sheet: u16, index: u32) -> Result<(), JsValue> {
            self.session.delete_cf_rule(sheet, index).map_err(map_err)
        }

        /// New priority order: the current indices, highest first.
        pub fn reorder_cf_rules(&mut self, sheet: u16, order: Vec<u32>) -> Result<(), JsValue> {
            self.session.reorder_cf_rules(sheet, order).map_err(map_err)
        }

        /// Set rule `index`'s stop-if-true.
        pub fn set_cf_stop_if_true(
            &mut self,
            sheet: u16,
            index: u32,
            stop: bool,
        ) -> Result<(), JsValue> {
            self.session
                .set_cf_stop_if_true(sheet, index, stop)
                .map_err(map_err)
        }

        /// The whole model (an undo snapshot).
        pub fn cf_snapshot(&self, sheet: u16) -> Result<JsValue, JsValue> {
            to_js(&self.session.cf_snapshot(sheet).map_err(map_err)?)
        }

        /// Restore a `cf_snapshot`.
        pub fn cf_restore(&mut self, sheet: u16, snapshot: JsValue) -> Result<(), JsValue> {
            let cf = serde_wasm_bindgen::from_value(snapshot)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session.cf_restore(sheet, cf).map_err(map_err)
        }

        /// The cell visual model of one cell (W2.2): every colour a
        /// `ColorRef` (`concrete` + optional document swatch).
        pub fn get_cell_visual(&self, sheet: u16, row: u32, col: u32) -> Result<JsValue, JsValue> {
            let r = self
                .session
                .get_cell_visual(sheet, row, col)
                .map_err(map_err)?;
            to_js(&r)
        }

        /// The workbook's Excel named cell styles and the built-ins it can
        /// add: `[{name, builtinId?, present}]`.
        pub fn named_styles(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.named_styles())
        }

        /// The workbook's document-style mapping (sheet ADR 524):
        /// `{enabled, entries: {styleName: {para?, char?, cell?}}}`.
        pub fn doc_style_map(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.doc_style_map())
        }

        /// Replace the whole document-style mapping (the undo of a change):
        /// the switch and one row per entry across the parallel lists (an
        /// empty id = none).
        pub fn set_doc_style_map(
            &mut self,
            enabled: bool,
            styles: Vec<String>,
            para: Vec<String>,
            chars: Vec<String>,
            cell: Vec<String>,
        ) -> Result<(), JsValue> {
            let mut map = sheet_lower::DocStyleMap {
                enabled,
                ..Default::default()
            };
            let id = |v: &[String], i: usize| v.get(i).filter(|s| !s.is_empty()).cloned();
            for (i, name) in styles.iter().enumerate() {
                map.set(
                    name,
                    sheet_lower::DocStyleTarget {
                        para: id(&para, i),
                        char: id(&chars, i),
                        cell: id(&cell, i),
                    },
                );
            }
            self.session.set_doc_style_map(map).map_err(map_err)
        }

        /// Turn "Use document styles" on or off (the table is kept).
        pub fn set_doc_styles_enabled(&mut self, on: bool) -> Result<(), JsValue> {
            self.session.set_doc_styles_enabled(on).map_err(map_err)
        }

        /// Map one Excel named style to document styles (no id at all
        /// clears the entry).
        pub fn set_doc_style_mapping(
            &mut self,
            style: &str,
            para: Option<String>,
            chars: Option<String>,
            cell: Option<String>,
        ) -> Result<(), JsValue> {
            let target = sheet_lower::DocStyleTarget {
                para: para.filter(|s| !s.is_empty()),
                char: chars.filter(|s| !s.is_empty()),
                cell: cell.filter(|s| !s.is_empty()),
            };
            self.session
                .set_doc_style_mapping(style, target)
                .map_err(map_err)
        }

        /// The workbook's named styles with how many cells use each and
        /// their fonts: `[{name, builtinId?, cells, fontName?, fontSize?,
        /// bold, italic, color?}]`, Normal first.
        pub fn named_style_usage(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.named_style_usage())
        }

        /// Which document style ids exist (`undefined` = unknown): a mapped
        /// id the document lacks falls back to the workbook's look. Whether
        /// what the cells resolve to changed.
        pub fn set_document_styles_available(
            &mut self,
            ids: Option<Vec<String>>,
        ) -> Result<bool, JsValue> {
            self.session
                .set_document_styles_available(ids)
                .map_err(map_err)
        }

        /// Every document style and swatch the workbook names, with how
        /// many cells name each: `{paraStyles, charStyles, cellStyles,
        /// swatches}` (id → cells).
        pub fn doc_references(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.doc_references())
        }

        /// Point every reference to document style or swatch `from` at
        /// `to` (`model`: the new swatch's colour model). How many changed.
        pub fn remap_doc_reference(
            &mut self,
            from: &str,
            to: &str,
            model: Option<String>,
        ) -> Result<u32, JsValue> {
            self.session
                .remap_doc_reference(from, to, model.as_deref())
                .map_err(map_err)
        }

        /// The style ids of every cell of `range`, row-major — a snapshot
        /// for `set_style_ids` (the in-session undo of a format change).
        pub fn get_style_ids(&self, sheet: u16, range: &str) -> Result<Vec<u32>, JsValue> {
            self.session.get_style_ids(sheet, range).map_err(map_err)
        }

        /// Restore a `get_style_ids` snapshot over `range` (refused whole on
        /// a count mismatch or an unknown id).
        pub fn set_style_ids(
            &mut self,
            sheet: u16,
            range: &str,
            ids: Vec<u32>,
        ) -> Result<(), JsValue> {
            self.session
                .set_style_ids(sheet, range, &ids)
                .map_err(map_err)
        }

        /// Merge a range (top-left keeps its content; other cells are
        /// cleared). Returns `{changed, circular, edits}`.
        pub fn merge(&mut self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
            let r = self.session.merge(sheet, range).map_err(map_err)?;
            to_js(&r)
        }

        /// Remove every merge intersecting a range; returns how many.
        pub fn unmerge(&mut self, sheet: u16, range: &str) -> Result<u32, JsValue> {
            self.session.unmerge(sheet, range).map_err(map_err)
        }

        /// Set (`undefined` clears) the width of columns `first..=last`, in
        /// characters.
        pub fn set_col_width(
            &mut self,
            sheet: u16,
            first: u32,
            last: u32,
            width: Option<f64>,
        ) -> Result<(), JsValue> {
            self.session
                .set_col_width(sheet, first, last, width)
                .map_err(map_err)
        }

        /// Set (`undefined` clears) the height of rows `first..=last`, in
        /// points.
        pub fn set_row_height(
            &mut self,
            sheet: u16,
            first: u32,
            last: u32,
            height: Option<f64>,
        ) -> Result<(), JsValue> {
            self.session
                .set_row_height(sheet, first, last, height)
                .map_err(map_err)
        }

        /// Freeze the first `rows` rows and `cols` columns (`0, 0` clears).
        pub fn set_freeze(&mut self, sheet: u16, rows: u32, cols: u32) -> Result<(), JsValue> {
            self.session.set_freeze(sheet, rows, cols).map_err(map_err)
        }

        /// `{colWidths, rowHeights, merges, freezeRows, freezeCols}` of a
        /// sheet.
        pub fn get_layout(&self, sheet: u16) -> Result<JsValue, JsValue> {
            let r = self.session.get_layout(sheet).map_err(map_err)?;
            to_js(&r)
        }

        /// Define (or redefine) a name → a range (`refers_to` as seen from
        /// `sheet`); `scope` = a sheet id for a sheet-local name, `undefined`
        /// for workbook scope.
        pub fn define_name(
            &mut self,
            sheet: u16,
            name: &str,
            refers_to: &str,
            scope: Option<u16>,
        ) -> Result<(), JsValue> {
            self.session
                .define_name(sheet, name, refers_to, scope)
                .map_err(map_err)
        }

        /// Delete a defined name (formulas using it read `#NAME?`).
        pub fn delete_name(
            &mut self,
            sheet: u16,
            name: &str,
            scope: Option<u16>,
        ) -> Result<(), JsValue> {
            self.session
                .delete_name(sheet, name, scope)
                .map_err(map_err)
        }

        /// `[{name, scope?, refersTo}]` — the workbook's defined names.
        pub fn list_names(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.list_names())
        }

        // ── the object-model doors (ADR 323) ─────────────────────────

        /// `[{name, sheet, range, columns, headerRow, totalsRow, styleName?}]`
        /// — every structured table (read-only: the table parts re-emit
        /// verbatim).
        /// The computed values of `range`, typed and unformatted: numbers,
        /// strings, booleans, `null` (empty), `{error}` — row-major.
        pub fn get_range_raw(&self, sheet: u16, range: &str) -> Result<JsValue, JsValue> {
            to_js(&self.session.get_range_raw(sheet, range).map_err(map_err)?)
        }

        pub fn list_tables(&self) -> Result<JsValue, JsValue> {
            to_js(&self.session.list_tables())
        }

        /// Every chart with its series ranges and options:
        /// `[{index, hostSheet, kind, title?, legend, series:[{name?, values,
        /// categories?, color?, colorSwatch?, kind, secondary, xValues?,
        /// sizes?}], categoryAxisTitle?, valueAxisTitle?, valueAxisMin?,
        /// valueAxisMax?, valueAxisLogBase?, valueAxisFormat?,
        /// legendPosition?, dataLabels, style?, flattened3d,
        /// titleParagraphStyle?, roles, seriesPalette?}]`.
        pub fn chart_specs(&self) -> Result<JsValue, JsValue> {
            to_js_obj(&self.session.chart_specs())
        }

        /// Patch chart `index` (`{kind?, title?, legend?, series?,
        /// categoryAxisTitle?, valueAxisTitle?, valueAxisMin?, valueAxisMax?,
        /// roles?, resetRoles?, seriesPalette?}`; `null` clears a nullable
        /// field). Validated whole first.
        /// Written into the chart part on save.
        pub fn update_chart(&mut self, index: u32, patch: JsValue) -> Result<(), JsValue> {
            let patch: crate::core::ChartPatch = serde_wasm_bindgen::from_value(patch)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session.update_chart(index, patch).map_err(map_err)
        }

        /// Sheet ADR 525 — the workbook's document chart style: `{roles:
        /// {[role]: {swatch?: {id, model, fallbackRgb}, paragraphStyle?,
        /// characterStyle?}}, palette?: {group, swatches}}`.
        pub fn chart_style(&self) -> Result<JsValue, JsValue> {
            to_js_obj(&self.session.chart_style())
        }

        /// Sheet ADR 525 — replace the workbook's document chart style (the
        /// shape `chart_style` reads; an empty object clears it). Validated
        /// whole first; spliced into `workbook.xml`.
        pub fn set_chart_style(&mut self, style: JsValue) -> Result<(), JsValue> {
            let style: crate::core::ChartStyleIn = serde_wasm_bindgen::from_value(style)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            self.session.set_chart_style(style).map_err(map_err)
        }

        /// Sheet ADR 525 — chart `index`'s overrides become the workbook
        /// default; the chart then follows it.
        pub fn use_chart_style_as_default(&mut self, index: u32) -> Result<(), JsValue> {
            self.session
                .use_chart_style_as_default(index)
                .map_err(map_err)
        }

        /// Delete chart `index` (its slot stays, so other charts keep their
        /// indices). A save removes it from the xlsx.
        pub fn delete_chart(&mut self, index: u32) -> Result<(), JsValue> {
            self.session.delete_chart(index).map_err(map_err)
        }

        /// Resolve a range argument (A1, `Sheet!A1:B2`, a defined name or a
        /// table name) as seen from `sheet`: `{sheet, range}` (range in A1).
        pub fn resolve_range(&self, sheet: u16, text: &str) -> Result<JsValue, JsValue> {
            let r = self
                .session
                .resolve_range_a1(sheet, text)
                .map_err(map_err)?;
            to_js(&r)
        }

        /// The print area of `sheet`, one `{sheet, range, top, left,
        /// bottom, right}` per area in definition order (a print area of
        /// several ranges is stored as one formula).
        pub fn print_areas(&self, sheet: u16) -> Result<JsValue, JsValue> {
            let r = self.session.print_areas(sheet).map_err(map_err)?;
            to_js(&r)
        }

        /// The chart slots this workbook's saved bytes no longer carry: the
        /// charts read from the file and deleted since. A caller that
        /// stores the bytes stores these with them and hands them to
        /// [`restore_chart_slots`](Self::restore_chart_slots) after the
        /// next load, so every other chart keeps its index.
        pub fn chart_tombstones(&self) -> Vec<u32> {
            self.session.chart_tombstones()
        }

        /// Re-open the deleted chart slots `slots` (from
        /// [`chart_tombstones`](Self::chart_tombstones)) right after a load,
        /// before any chart op replays.
        pub fn restore_chart_slots(&mut self, slots: Vec<u32>) -> Result<(), JsValue> {
            self.session.restore_chart_slots(&slots).map_err(map_err)
        }
    }

    impl Default for SheetEngine {
        fn default() -> Self {
            Self::new()
        }
    }

    /// Map a session error to a JS string error. Calc errors (`#DIV/0!`) are
    /// NOT boundary errors — they are display strings, never reach here.
    pub(crate) fn map_err(e: crate::core::SessionError) -> JsValue {
        JsValue::from_str(&e.to_string())
    }

    /// Serialise a serde value to a `JsValue` (camelCase shapes are decided in
    /// the serde derives, matching the TS contract).
    /// A page lowering with the pictures in its cells (W2.3): the content's
    /// fields plus `pictures` (omitted when none).
    fn page_to_js(
        session: &crate::core::SheetSession,
        sheet: u16,
        content: &sheet_lower::LoweredContent,
    ) -> Result<JsValue, JsValue> {
        let pictures = session.page_pictures(sheet, content);
        let shapes = session.page_shapes(sheet, content);
        if pictures.is_empty() && shapes.is_empty() {
            return to_js(content);
        }
        use serde::Serialize;
        let ser = serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true);
        crate::core::annotations::PageContent {
            content,
            pictures,
            shapes,
        }
        .serialize(&ser)
        .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub(crate) fn to_js<T: serde::Serialize>(value: &T) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(value).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// [`to_js`] with maps as plain objects (keyed records such as the
    /// chart style roles), not JS `Map`s.
    pub(crate) fn to_js_obj<T: serde::Serialize>(value: &T) -> Result<JsValue, JsValue> {
        serde::Serialize::serialize(
            value,
            &serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true),
        )
        .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// The hash of the sources this wasm was built from
    /// (`tooling/js/source-hash.mjs`, stamped by `scripts/build-wasm.sh`;
    /// "unstamped" for any other build). `packages/sheet-bundle/test/
    /// wasm-fresh.spec.ts` compares it with the checkout, so a stale wasm
    /// fails the suite instead of being tested in place of the code.
    #[wasm_bindgen]
    pub fn engine_source_hash() -> String {
        option_env!("SHEET_JS_SOURCE_HASH")
            .unwrap_or("unstamped")
            .to_string()
    }

    /// The engine's work counters (`sheet_calc::perf`) as a plain object —
    /// ONLY in a wasm built with the `perf-counters` feature
    /// (`scripts/build-wasm-perf.sh`); the shipped wasm has no such export.
    /// The TS perf harness reads it beside its own door counts.
    #[cfg(feature = "perf-counters")]
    #[wasm_bindgen(js_name = perfCounters)]
    pub fn perf_counters() -> JsValue {
        // f64, not u64: serde-wasm-bindgen turns u64 into a BigInt, and the
        // harness wants plain numbers (a count never nears 2^53).
        #[derive(serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Out {
            range_probes: f64,
            range_keys_scanned: f64,
            precedent_candidates_scanned: f64,
            ranges_materialized: f64,
            cells_read: f64,
            evaluations: f64,
            recalcs: f64,
            recalc_passes: f64,
            cells_marked_dirty: f64,
        }
        let c = sheet_calc::perf::snapshot();
        to_js(&Out {
            range_probes: c.range_probes as f64,
            range_keys_scanned: c.range_keys_scanned as f64,
            precedent_candidates_scanned: c.precedent_candidates_scanned as f64,
            ranges_materialized: c.ranges_materialized as f64,
            cells_read: c.cells_read as f64,
            evaluations: c.evaluations as f64,
            recalcs: c.recalcs as f64,
            recalc_passes: c.recalc_passes as f64,
            cells_marked_dirty: c.cells_marked_dirty as f64,
        })
        .unwrap_or(JsValue::NULL)
    }

    /// Zero the engine's work counters (`perf-counters` builds only).
    #[cfg(feature = "perf-counters")]
    #[wasm_bindgen(js_name = resetPerfCounters)]
    pub fn reset_perf_counters() {
        sheet_calc::perf::reset();
    }

    /// Install the panic hook once (readable wasm panics in the console).
    #[wasm_bindgen(start)]
    fn start() {
        console_error_panic_hook::set_once();
    }
}
