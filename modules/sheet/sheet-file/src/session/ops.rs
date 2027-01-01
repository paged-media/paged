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

//! Wave 4 session operations: the page-lowering door (styles + conditional
//! formatting), the host clock, iterative calculation, worksheet
//! add/rename/delete and the row/column insert/delete door.
//!
//! Each operation keeps the ENGINE (model + dependency graph) and the
//! CONTAINER (`XlsxDocument` — parts, bindings, formula texts) in step, the
//! same coherence dance `save_xlsx` documents: model surgery happens on the
//! model taken out of the engine, which is then rebuilt.

use std::collections::BTreeSet;

use sheet_calc::Engine;
use sheet_core::ast::{Expr, LitValue};
use sheet_core::names::{NameDef, NameScope, NameTable, NameTarget};
use sheet_core::{CellError, DateSystem, SheetId, SheetModel};
use sheet_format::{FormatCache, FormatCtx};
use sheet_lower::ViewOptions;
use sheet_parser::{print, Edit};
use sheet_xlsx::structure::{quote_sheet, rewrite_sheet_refs};

use crate::page::binding::{chart_index, Binding, Former};

use super::{
    cell_display, CellChange, CircularRef, FreezeInfo, LowerOptions, ModelSheetNames, SessionError,
    SetCellResult, SheetSession, T0_LOWER_CELL_CAP,
};

/// The tracks [`SheetSession::get_tracks_page`] lowers (TS `TracksSpec`):
/// sheet row / column indices in display order, the frozen counts and what
/// is printed besides the cells.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TracksSpec {
    pub rows: Vec<u32>,
    pub cols: Vec<u32>,
    /// Leading entries of `rows` that are frozen (the table's header rows).
    pub header_rows: u32,
    /// Leading entries of `cols` that are frozen.
    pub frozen_cols: u32,
    pub print_headings: bool,
    pub print_gridlines: bool,
}

/// A frame's page request for [`SheetSession::get_frame_page`] (TS
/// `FramePageSpec`): the frame window spec plus what is printed. An absent
/// frozen split means the workbook's stored one.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FramePageSpec {
    pub top_row: u32,
    pub left_col: u32,
    pub width_pt: f64,
    pub height_pt: f64,
    pub freeze_rows: Option<u32>,
    pub freeze_cols: Option<u32>,
    pub print_headings: bool,
    pub print_gridlines: bool,
}

/// The T0 lowering cap on a track product.
fn check_area(rows: usize, cols: usize) -> Result<(), SessionError> {
    if (rows as u64 + 1) * (cols as u64 + 1) > T0_LOWER_CELL_CAP {
        return Err(SessionError(format!(
            "range exceeds the T0 lowering cap ({T0_LOWER_CELL_CAP} cells)"
        )));
    }
    Ok(())
}

/// Days from the 1900-system epoch to 1970-01-01 (Excel serial of the Unix
/// epoch; the 1900 leap-bug day is already inside it).
const UNIX_EPOCH_SERIAL_1900: f64 = 25569.0;
/// The same for the 1904 system.
const UNIX_EPOCH_SERIAL_1904: f64 = 24107.0;
const MS_PER_DAY: f64 = 86_400_000.0;

/// Which axis a structural edit shifts, and whether it inserts or deletes.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum StructuralEdit {
    InsertRows,
    DeleteRows,
    InsertCols,
    DeleteCols,
}

/// The calc settings the panel shows (`<calcPr>`): the iteration knobs and
/// (sheet ADR 513) the calculation mode, precision as displayed, full calc on
/// load, and whether edits wait for a calculation.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalcSettingsInfo {
    pub iterative: bool,
    pub max_iter: u32,
    pub max_change: f64,
    /// `auto` | `autoNoTable` | `manual`.
    pub calc_mode: String,
    pub full_precision: bool,
    pub full_calc_on_load: bool,
    pub calc_pending: bool,
}

/// Excel's sheet-name rules: 1–31 chars, none of `: \ / ? * [ ]`, not
/// starting or ending with `'`, and not the reserved `History`.
fn validate_sheet_name(name: &str) -> Result<(), SessionError> {
    let n = name.chars().count();
    if n == 0 || n > 31 {
        return Err(SessionError(format!(
            "sheet name must be 1–31 characters (got {n})"
        )));
    }
    if let Some(c) = name
        .chars()
        .find(|c| matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
    {
        return Err(SessionError(format!("sheet name may not contain {c:?}")));
    }
    if name.starts_with('\'') || name.ends_with('\'') {
        return Err(SessionError(
            "sheet name may not start or end with an apostrophe".into(),
        ));
    }
    if name.eq_ignore_ascii_case("History") {
        return Err(SessionError("\"History\" is a reserved sheet name".into()));
    }
    Ok(())
}

/// [`drop_sheet_refs`] over every expression. Each one must be rewritten, so this does not
/// stop at the first that reports a replaced reference.
fn drop_sheet_refs_all<'a>(exprs: impl Iterator<Item = &'a mut Expr>, gone: SheetId) -> bool {
    let mut replaced = false;
    for e in exprs {
        replaced |= drop_sheet_refs(e, gone);
    }
    replaced
}

/// Rewrite the sheet ids an expression references after sheet `gone` is
/// deleted: references INTO it become `#REF!`, later sheets shift down.
/// Returns whether a reference to the deleted sheet was replaced.
fn drop_sheet_refs(e: &mut Expr, gone: SheetId) -> bool {
    match e {
        Expr::Ref(r) => {
            if r.sheet == gone {
                *e = Expr::Lit(LitValue::Error(CellError::Ref));
                return true;
            }
            if r.sheet > gone {
                r.sheet -= 1;
            }
            false
        }
        Expr::Range(r) => {
            if r.start.sheet == gone || r.end.sheet == gone {
                *e = Expr::Lit(LitValue::Error(CellError::Ref));
                return true;
            }
            if r.start.sheet > gone {
                r.start.sheet -= 1;
            }
            if r.end.sheet > gone {
                r.end.sheet -= 1;
            }
            false
        }
        Expr::Unary(_, a) | Expr::SpillRef(a) => drop_sheet_refs(a, gone),
        Expr::Binary(_, a, b) => {
            let x = drop_sheet_refs(a, gone);
            drop_sheet_refs(b, gone) || x
        }
        Expr::Func(_, args) => drop_sheet_refs_all(args.iter_mut(), gone),
        Expr::Array(rows) => drop_sheet_refs_all(rows.iter_mut().flatten(), gone),
        Expr::Call(callee, args) => {
            let x = drop_sheet_refs(callee, gone);
            drop_sheet_refs_all(args.iter_mut(), gone) || x
        }
        // A 3D span loses the deleted sheet: an end moves inward, an empty
        // span is `#REF!` (Excel's rule for deleting a sheet of a 3D reference).
        Expr::Ref3D(r) => match shrink_span(r.sheets, gone) {
            Some(sheets) => {
                r.sheets = sheets;
                r.cell.sheet = sheets.first;
                false
            }
            None => {
                *e = Expr::Lit(LitValue::Error(CellError::Ref));
                true
            }
        },
        Expr::Range3D(r) => match shrink_span(r.sheets, gone) {
            Some(sheets) => {
                r.sheets = sheets;
                r.range.start.sheet = sheets.first;
                r.range.end.sheet = sheets.first;
                false
            }
            None => {
                *e = Expr::Lit(LitValue::Error(CellError::Ref));
                true
            }
        },
        Expr::UnknownFunc(_, args) => drop_sheet_refs_all(args.iter_mut(), gone),
        Expr::Lit(_)
        | Expr::Name(_)
        | Expr::StructuredRef(_)
        | Expr::Local(_)
        | Expr::Missing
        | Expr::UnknownName(_) => false,
    }
}

/// A 3D sheet span after sheet `gone` is deleted (later ids shift down one),
/// or `None` when it held only that sheet.
fn shrink_span(
    span: sheet_core::ast::SheetSpan,
    gone: SheetId,
) -> Option<sheet_core::ast::SheetSpan> {
    if span.first == gone && span.last == gone {
        return None;
    }
    let first = if span.first > gone {
        span.first - 1
    } else {
        span.first
    };
    let last = if span.last >= gone {
        span.last - 1
    } else {
        span.last
    };
    Some(sheet_core::ast::SheetSpan { first, last })
}

impl SheetSession {
    /// Run `f` on the model taken out of the engine, then rebuild the engine
    /// (the `save_xlsx` dance). `recalc` re-evaluates every formula after.
    pub(crate) fn with_model<R>(
        &mut self,
        recalc: bool,
        f: impl FnOnce(&mut SheetModel) -> R,
    ) -> R {
        let engine = self.engine.take().expect("engine present outside save");
        let mut model = engine.into_model();
        let out = f(&mut model);
        let mut engine = Engine::new(model, self.config);
        if recalc {
            engine.recalc_all();
        }
        self.engine = Some(engine);
        out
    }

    /// Map an engine recalc result to the wire shape (formatted displays).
    pub(crate) fn changes_of(&self, result: &sheet_calc::RecalcResult) -> SetCellResult {
        let model = self.engine().model();
        let mut cache = FormatCache::default();
        let ctx = FormatCtx::new(model.calc.date_system, model.calc.locale);
        SetCellResult {
            changed: result
                .changed
                .iter()
                .map(|c| CellChange {
                    sheet: c.sheet,
                    row: c.row,
                    col: c.col,
                    display: cell_display(model, c.sheet, c.row, c.col, &mut cache, &ctx),
                })
                .collect(),
            circular: result
                .circular
                .iter()
                .map(|c| CircularRef {
                    sheet: c.sheet,
                    row: c.row,
                    col: c.col,
                })
                .collect(),
            restyled: Vec::new(),
        }
    }

    // ── 1. the page lowering ────────────────────────────────────────────

    /// Lower a range for the PAGE: the workbook's real per-cell styles (fill,
    /// borders, font facets) with CONDITIONAL FORMATTING folded on top
    /// (`lower_range_condfmt`; data bars ride the IR too), grid rules on by
    /// default. This is the door the placed table uses; `get_range_lowered`
    /// keeps its frozen key-0 contract for its other callers.
    pub fn get_range_page(
        &self,
        sheet: u16,
        range: &str,
        opts: LowerOptions,
    ) -> Result<sheet_lower::LoweredContent, SessionError> {
        let (sheet, cell_range) = self.resolve_range(sheet, range)?;
        let (top, left, bottom, right) = (
            cell_range.r0.min(cell_range.r1) as u64,
            cell_range.c0.min(cell_range.c1) as u64,
            cell_range.r0.max(cell_range.r1) as u64,
            cell_range.c0.max(cell_range.c1) as u64,
        );
        if (bottom - top + 1) * (right - left + 1) > T0_LOWER_CELL_CAP {
            return Err(SessionError(format!(
                "range exceeds the T0 lowering cap ({T0_LOWER_CELL_CAP} cells)"
            )));
        }
        let view = ViewOptions {
            include_grid_rules: opts.include_grid_rules.unwrap_or(true),
            header_rows: opts.header_rows.unwrap_or(0),
        };
        let cf = self.doc.lowered_conditional_formats(sheet);
        let eval = self.eval_cf(sheet);
        Ok(sheet_lower::lower_range_cf(
            self.engine().model(),
            sheet,
            cell_range,
            &view,
            &self.doc.visual_styles,
            &cf,
            eval.as_ref().map(|e| e as &dyn sheet_lower::CellCfSource),
        ))
    }

    /// Lower EXPLICIT tracks for the page (ADR 510, render on leave): the
    /// rows and columns `spec` names, in display order (frozen tracks first;
    /// gaps allowed), with the workbook's styles and conditional formats.
    /// Sizes are the sheet's own pt sizes; indices are sheet indices; see
    /// [`sheet_lower::lower_tracks_styled`]. An OOB sheet id and an area
    /// over the T0 lowering cap are boundary errors.
    pub fn get_tracks_page(
        &self,
        sheet: u16,
        spec: TracksSpec,
    ) -> Result<sheet_lower::LoweredContent, SessionError> {
        self.check_sheet(sheet)?;
        check_area(spec.rows.len(), spec.cols.len())?;
        let opts = sheet_lower::TrackOptions {
            print_headings: spec.print_headings,
            print_gridlines: spec.print_gridlines,
            header_rows: spec.header_rows,
            frozen_cols: spec.frozen_cols,
        };
        let cf = self.doc.lowered_conditional_formats(sheet);
        let eval = self.eval_cf(sheet);
        Ok(sheet_lower::lower_tracks_cf(
            self.engine().model(),
            sheet,
            &spec.rows,
            &spec.cols,
            &opts,
            &self.doc.visual_styles,
            &cf,
            eval.as_ref().map(|e| e as &dyn sheet_lower::CellCfSource),
        ))
    }

    /// The page table of a sheet frame (ADR 510): `sheet_grid::frame_window`
    /// for `spec` (the frozen split defaults to the workbook's stored one, as
    /// for `get_grid_scene`), lowered over its tracks. Without printed
    /// headings it shows exactly the window the live grid shows for the same
    /// spec; with them, the heading strips come off the box first. The
    /// frozen rows become the table's header rows (`headerRows`).
    pub fn get_frame_page(
        &self,
        sheet: u16,
        spec: FramePageSpec,
    ) -> Result<sheet_lower::LoweredContent, SessionError> {
        self.check_sheet(sheet)?;
        let stored = self.doc.freeze_panes_of(sheet);
        let window = sheet_grid::FrameWindowSpec {
            top_row: spec.top_row,
            left_col: spec.left_col,
            width_pt: spec.width_pt,
            height_pt: spec.height_pt,
            freeze_rows: spec.freeze_rows.unwrap_or(stored.rows),
            freeze_cols: spec.freeze_cols.unwrap_or(stored.cols),
        };
        let model = self.engine().model();
        let win = sheet_grid::frame_page_window(model, sheet, &window, spec.print_headings);
        check_area(win.rows.len(), win.cols.len())?;
        let cf = self.doc.lowered_conditional_formats(sheet);
        let eval = self.eval_cf(sheet);
        Ok(sheet_grid::frame_page_cf(
            model,
            sheet,
            &window,
            sheet_grid::PagePrint {
                headings: spec.print_headings,
                gridlines: spec.print_gridlines,
            },
            &cf,
            &self.doc.visual_styles,
            eval.as_ref().map(|e| e as &dyn sheet_lower::CellCfSource),
        ))
    }

    /// Reject an out-of-range sheet id (finding-2 discipline).
    fn check_sheet(&self, sheet: u16) -> Result<(), SessionError> {
        let sheet_count = self.engine().model().sheets.len();
        if (sheet as usize) >= sheet_count {
            return Err(SessionError(format!(
                "sheet id {sheet} out of range ({sheet_count} sheets)"
            )));
        }
        Ok(())
    }

    // ── 4. the host clock ────────────────────────────────────────────────

    /// `unix_ms` since the Unix epoch as a serial of the 1900 date system.
    pub fn serial_at(unix_ms: f64) -> f64 {
        UNIX_EPOCH_SERIAL_1900 + unix_ms / MS_PER_DAY
    }

    /// Set `NOW`/`TODAY` from the host clock: `unix_ms` since the Unix epoch
    /// (UTC) and the host's `Date#getTimezoneOffset()` (minutes, UTC − local),
    /// converted to a LOCAL serial in the workbook's date system. Returns the
    /// serial. Does not recalc — see [`SheetSession::recalc_volatile`].
    pub fn set_clock(&mut self, unix_ms: f64, tz_offset_min: f64) -> f64 {
        let epoch = match self.engine().model().calc.date_system {
            DateSystem::Date1900 => UNIX_EPOCH_SERIAL_1900,
            DateSystem::Date1904 => UNIX_EPOCH_SERIAL_1904,
        };
        let local_ms = unix_ms - tz_offset_min * 60_000.0;
        let serial = epoch + local_ms / MS_PER_DAY;
        self.set_now(serial);
        serial
    }

    /// The current `NOW`/`TODAY` serial.
    pub fn now_serial(&self) -> f64 {
        self.config.now_serial
    }

    /// Recalculate the volatile cells (`NOW`, `TODAY`, `RAND`, …) against the
    /// current clock — the recalc the host runs at boot and before showing
    /// time-dependent values. Returns the changed displays.
    pub fn recalc_volatile(&mut self) -> SetCellResult {
        let result = self.engine_mut().recalc_dirty();
        self.changes_of(&result)
    }

    // ── 7. iterative calculation ─────────────────────────────────────────

    /// The `<calcPr>` iteration knobs in effect (loaded from the file).
    pub fn calc_settings(&self) -> CalcSettingsInfo {
        let c = &self.engine().model().calc;
        CalcSettingsInfo {
            iterative: c.iterative,
            max_iter: c.max_iter,
            max_change: c.max_change,
            calc_mode: c.calc_mode.as_str().to_string(),
            full_precision: c.full_precision,
            full_calc_on_load: c.full_calc_on_load,
            calc_pending: self.engine().is_calc_pending(),
        }
    }

    /// Set the calculation mode (`auto` | `autoNoTable` | `manual`), written
    /// back to `<calcPr calcMode>` on save. Leaving manual calculates what is
    /// pending.
    pub fn set_calc_mode(&mut self, mode: &str) -> Result<SetCellResult, SessionError> {
        let m = sheet_core::CalcMode::parse(mode)
            .ok_or_else(|| SessionError(format!("unknown calculation mode {mode:?}")))?;
        let result = self.engine_mut().set_calc_mode(m);
        self.structure_changed = true;
        Ok(self.changes_of(&result))
    }

    /// Calculate Now (F9): every pending cell, and the volatile ones.
    pub fn calculate_now(&mut self) -> SetCellResult {
        let result = self.engine_mut().calculate_now();
        self.changes_of(&result)
    }

    /// Calculate Sheet (Shift+F9): the pending cells of one sheet.
    pub fn calculate_sheet(&mut self, sheet: u16) -> Result<SetCellResult, SessionError> {
        self.validate_sheet(sheet)?;
        let result = self.engine_mut().calculate_sheet(sheet);
        Ok(self.changes_of(&result))
    }

    /// Whether edits are waiting for a calculation (manual mode).
    pub fn is_calc_pending(&self) -> bool {
        self.engine().is_calc_pending()
    }

    /// Precision as displayed (`<calcPr fullPrecision>`): with `false`, a
    /// number entered from now on is stored rounded to its cell's format.
    /// Written back on save.
    pub fn set_full_precision(&mut self, full: bool) {
        self.engine_mut().set_full_precision(full);
        self.structure_changed = true;
    }

    /// Name the document for `CELL("filename")` (an empty name: unsaved).
    /// Not written to the file; the volatile `CELL` cells see it on their
    /// next recalculation, which this triggers.
    pub fn set_document_name(&mut self, name: &str) -> SetCellResult {
        let name = (!name.is_empty()).then_some(name);
        self.engine_mut().set_document_name(name);
        self.recalc_volatile()
    }

    /// Which of the document's workbooks this is: none for its first, a number
    /// for one that took the place of another (sheet ADR 543). What is placed
    /// of it carries the number, and so does a stored version; the file does
    /// not.
    pub fn workbook(&self) -> Option<u32> {
        self.workbook
    }

    pub fn set_workbook(&mut self, number: Option<u32>) {
        self.workbook = number.filter(|n| *n > 1);
    }

    /// Whether what carries `binding` shows this workbook, not one that was
    /// in its place before.
    pub fn is_shown_by(&self, binding: &Binding) -> bool {
        binding.workbook == self.workbook
    }

    /// What `binding`, which shows another of the document's workbooks, would
    /// show of this one: its sheet by name, and on it the chart with its
    /// number. None for what shows this workbook already.
    pub fn former(&self, binding: &Binding) -> Option<Former> {
        if self.is_shown_by(binding) {
            return None;
        }
        let chart = chart_index(binding);
        let sheets = self.list_sheets();
        let sheet = sheets.iter().find(|s| s.name == binding.sheet);
        let there = sheet.is_some_and(|sheet| {
            chart.is_none_or(|n| {
                let charts = self.list_charts();
                let mut on = charts.iter().filter(|c| c.host_sheet == sheet.id);
                on.any(|c| c.index == n)
            })
        });
        Some(Former {
            sheet: binding.sheet.clone(),
            chart,
            there,
        })
    }

    /// Toggle iterative calculation; written back to `<calcPr>` on save.
    pub fn set_iterative(&mut self, on: bool, max_iter: u32, max_change: f64) -> SetCellResult {
        let result = self.engine_mut().set_iterative(on, max_iter, max_change);
        self.structure_changed = true;
        self.changes_of(&result)
    }

    // ── 5. worksheets ────────────────────────────────────────────────────

    /// Enumerate the worksheets that carry a FROZEN PANE (spec §8.1), as
    /// `[{sheet,rows,cols}]` in sheet order. Read-only derived state parsed
    /// from each worksheet's `<sheetViews><pane>` on load (the view still
    /// round-trips byte-identical — preservation invariant, spec §10.2). Empty
    /// for a workbook with no frozen panes (the common case). The grid surface
    /// also folds the split into the scene (`get_grid_scene`); this list lets
    /// the panel show which sheets have one.
    pub fn list_freeze_panes(&self) -> Vec<FreezeInfo> {
        // The model lives in the engine after load (the doc model is a
        // placeholder); use the engine's sheet count, then read the doc's
        // freeze map (keyed by SheetId regardless of where the model sits).
        let sheet_count = self.engine().model().sheets.len();
        let mut out = Vec::new();
        for sid in 0..sheet_count as SheetId {
            let fp = self.doc.freeze_panes_of(sid);
            if !fp.is_none() {
                out.push(FreezeInfo {
                    sheet: sid,
                    rows: fp.rows,
                    cols: fp.cols,
                });
            }
        }
        out
    }

    /// The first free default name `SheetN`.
    fn default_sheet_name(&self) -> String {
        let model = self.engine().model();
        (1..)
            .map(|n| format!("Sheet{n}"))
            .find(|cand| model.sheet_id(cand).is_none())
            .expect("an unbounded range finds a free name")
    }

    /// ADD a worksheet at the end (empty `name` = the next free `SheetN`).
    /// Returns its id. The new sheet is written as its own worksheet part.
    pub fn add_sheet(&mut self, name: &str) -> Result<u16, SessionError> {
        self.guard_structure()?;
        let name = if name.trim().is_empty() {
            self.default_sheet_name()
        } else {
            name.to_string()
        };
        validate_sheet_name(&name)?;
        if self.engine().model().sheet_id(&name).is_some() {
            return Err(SessionError(format!("a sheet named {name:?} exists")));
        }
        let id = self.engine().model().sheets.len() as SheetId;
        self.doc
            .add_sheet_part(id, &name)
            .map_err(|e| SessionError(e.to_string()))?;
        self.with_model(false, |m| m.add_sheet(name.as_str()));
        self.structure_changed = true;
        Ok(id)
    }

    /// RENAME a worksheet. Formulas reference sheets by id, so their values
    /// are unaffected; their stored TEXT (and defined names) is re-printed
    /// with the new name on save.
    pub fn rename_sheet(&mut self, sheet: u16, name: &str) -> Result<(), SessionError> {
        self.guard_structure()?;
        self.validate_sheet(sheet)?;
        validate_sheet_name(name)?;
        let old = self.engine().model().sheets[sheet as usize]
            .name
            .to_string();
        if old == name {
            return Ok(());
        }
        if let Some(other) = self.engine().model().sheet_id(name) {
            if other != sheet {
                return Err(SessionError(format!("a sheet named {name:?} exists")));
            }
        }
        self.doc
            .rename_sheet_part(sheet, &old, name)
            .map_err(|e| SessionError(e.to_string()))?;
        let quoted = quote_sheet(name);
        self.with_model(false, |m| {
            m.sheets[sheet as usize].name = name.into();
            m.names = rebuild_names(&m.names, |scope, target| match target {
                NameTarget::Formula(text) => (
                    Some(scope),
                    NameTarget::Formula(rewrite_sheet_refs(text, &old, &quoted).0.into()),
                ),
                other => (Some(scope), other.clone()),
            });
        });
        // Every formula whose stored text names the sheet is re-printed.
        let touched: Vec<((SheetId, u32, u32), String)> = self
            .doc
            .formula_texts
            .iter()
            .filter_map(|(k, t)| {
                let (new, changed) = rewrite_sheet_refs(t, &old, &quoted);
                changed.then_some((*k, new))
            })
            .collect();
        for (key, text) in touched {
            self.retext_formula(key, text);
        }
        self.structure_changed = true;
        Ok(())
    }

    /// A formula cell's stored text changed without an edit: a parsed formula
    /// is re-printed from its AST on save; an UNPARSED one (kept verbatim) is
    /// rewritten in place and its sheet re-encoded.
    fn retext_formula(&mut self, key: (SheetId, u32, u32), text: String) {
        let (s, r, c) = key;
        let parsed = self
            .engine()
            .model()
            .sheet(s)
            .and_then(|ws| ws.cell(r, c))
            .and_then(|cell| cell.formula)
            .is_some();
        if parsed {
            self.edited.insert(key);
        } else {
            self.doc.formula_texts.insert(key, text);
            self.extra_dirty.insert(s);
        }
    }

    /// DELETE a worksheet. References to it in other sheets' formulas and in
    /// defined names become `#REF!` (Excel's behaviour); later sheets shift
    /// down one id. Refused when it is the last sheet, or when the workbook
    /// carries charts (their series ranges are not re-pointed yet).
    pub fn delete_sheet(&mut self, sheet: u16) -> Result<SetCellResult, SessionError> {
        self.guard_structure()?;
        self.validate_sheet(sheet)?;
        if self.engine().model().sheets.len() <= 1 {
            return Err(SessionError(
                "a workbook must keep at least one sheet".into(),
            ));
        }
        if self.live_chart_count() > 0 {
            return Err(SessionError(
                "this workbook has charts; deleting a sheet would leave their ranges \
                 pointing at the wrong sheet (not supported yet)"
                    .into(),
            ));
        }
        let name = self.engine().model().sheets[sheet as usize]
            .name
            .to_string();
        self.doc
            .remove_sheet_part(sheet, &name)
            .map_err(|e| SessionError(e.to_string()))?;

        let gone = sheet;
        let refd: Vec<(SheetId, u32, u32)> = self.with_model(false, |m| {
            // Formulas: #REF! into the deleted sheet, shift later ids.
            let mut cells: Vec<((SheetId, u32, u32), sheet_core::ast::Formula)> = Vec::new();
            for (si, ws) in m.sheets.iter().enumerate() {
                if si as SheetId == gone {
                    continue;
                }
                for (&(r, c), cell) in ws.iter_cells() {
                    if let Some(f) = cell.formula.and_then(|fid| m.formula(fid)) {
                        cells.push(((si as SheetId, r, c), f.clone()));
                    }
                }
            }
            let mut refd = Vec::new();
            let mut rewritten = Vec::new();
            for ((s, r, c), mut f) in cells {
                let hit = drop_sheet_refs(&mut f.root, gone);
                let s2 = if s > gone { s - 1 } else { s };
                if hit {
                    refd.push((s2, r, c));
                }
                rewritten.push(((s, r, c), f));
            }
            for ((s, r, c), f) in rewritten {
                let fid = m.intern_formula(f);
                if let Some(cell) = m.sheet_mut(s).and_then(|ws| ws.cells.get_mut(&(r, c))) {
                    cell.formula = Some(fid);
                }
            }
            m.sheets.remove(gone as usize);
            for ws in &mut m.sheets {
                for t in &mut ws.tables {
                    if t.range.start.sheet > gone {
                        t.range.start.sheet -= 1;
                    }
                    if t.range.end.sheet > gone {
                        t.range.end.sheet -= 1;
                    }
                }
            }
            m.names = rebuild_names(&m.names, |scope, target| {
                let scope = match scope {
                    NameScope::Sheet(k) if k == gone => None,
                    NameScope::Sheet(k) if k > gone => Some(NameScope::Sheet(k - 1)),
                    other => Some(other),
                };
                let target = match target {
                    NameTarget::Formula(text) => {
                        NameTarget::Formula(rewrite_sheet_refs(text, &name, "#REF").0.into())
                    }
                    NameTarget::Range(r) => {
                        let mut r = *r;
                        if r.start.sheet > gone {
                            r.start.sheet -= 1;
                        }
                        if r.end.sheet > gone {
                            r.end.sheet -= 1;
                        }
                        NameTarget::Range(r)
                    }
                };
                (scope, target)
            });
            refd
        });
        // Re-key the pending edit set; formulas that now hold #REF! re-print.
        let edited = std::mem::take(&mut self.edited);
        for (s, r, c) in edited {
            if s < gone {
                self.edited.insert((s, r, c));
            } else if s > gone {
                self.edited.insert((s - 1, r, c));
            }
        }
        let extra = std::mem::take(&mut self.extra_dirty);
        self.extra_dirty = extra
            .into_iter()
            .filter(|&s| s != gone)
            .map(|s| if s > gone { s - 1 } else { s })
            .collect();
        for key in refd {
            self.edited.insert(key);
        }
        // Unparsed formula texts naming the deleted sheet.
        let touched: Vec<((SheetId, u32, u32), String)> = self
            .doc
            .formula_texts
            .iter()
            .filter_map(|(k, t)| {
                let (new, changed) = rewrite_sheet_refs(t, &name, "#REF");
                changed.then_some((*k, new))
            })
            .collect();
        for (key, text) in touched {
            self.retext_formula(key, text);
        }
        match self.selection.take() {
            Some((s, _)) if s == gone => {}
            Some((s, g)) if s > gone => self.selection = Some((s - 1, g)),
            other => self.selection = other,
        }
        self.structure_changed = true;
        let result = self.engine_mut().recalc_all();
        Ok(self.changes_of(&result))
    }

    // ── 6. rows and columns ──────────────────────────────────────────────

    /// Insert or delete `n` rows/columns at 0-based `at` on `sheet`: cells,
    /// merges, column widths and row heights shift; every formula's
    /// references are rewritten (`#REF!` for deleted spans) and the workbook
    /// recalculates. REFUSED (model untouched) when the sheet carries
    /// preserved content that addresses its cells and that the writer cannot
    /// shift (conditional formats, validations, hyperlinks, tables, drawings,
    /// comments, defined names, …) — "Paged never destroys a workbook".
    pub fn structural_edit(
        &mut self,
        sheet: u16,
        kind: StructuralEdit,
        at: u32,
        n: u32,
    ) -> Result<SetCellResult, SessionError> {
        self.validate_sheet(sheet)?;
        if n == 0 {
            return Err(SessionError("count must be at least 1".into()));
        }
        self.guard_allow(
            sheet,
            match kind {
                StructuralEdit::InsertRows => super::protect::Allow::InsertRows,
                StructuralEdit::DeleteRows => super::protect::Allow::DeleteRows,
                StructuralEdit::InsertCols => super::protect::Allow::InsertColumns,
                StructuralEdit::DeleteCols => super::protect::Allow::DeleteColumns,
            },
        )?;
        let (limit, axis) = match kind {
            StructuralEdit::InsertRows | StructuralEdit::DeleteRows => (1_048_576u32, "row"),
            StructuralEdit::InsertCols | StructuralEdit::DeleteCols => (16_384u32, "column"),
        };
        if at.checked_add(n).is_none_or(|end| end > limit) {
            return Err(SessionError(format!(
                "{axis} span {at}+{n} is past the sheet edge"
            )));
        }
        let edit = match kind {
            StructuralEdit::InsertRows => Edit::InsertRows { sheet, at, n },
            StructuralEdit::DeleteRows => Edit::DeleteRows { sheet, at, n },
            StructuralEdit::InsertCols => Edit::InsertCols { sheet, at, n },
            StructuralEdit::DeleteCols => Edit::DeleteCols { sheet, at, n },
        };
        let sheet_names: Vec<String> = self
            .engine()
            .model()
            .sheets
            .iter()
            .map(|w| w.name.to_string())
            .collect();
        let sheet_name = sheet_names[sheet as usize].clone();
        let shift = |text: &str, host: bool| {
            sheet_parser::shift_ref_text(
                text,
                &sheet_parser::TextShift {
                    edit,
                    sheet_name: &sheet_name,
                    host_is_target: host,
                    sheets: &sheet_names,
                },
            )
        };

        // Plan everything before anything changes: a formula kept verbatim
        // (unparsed) is shifted as text; defined names are shifted; the
        // package's preserved content is shifted by the document. Anything
        // that cannot be shifted refuses the edit, the model untouched.
        let mut blockers: Vec<String> = Vec::new();
        let mut unparsed: Vec<((SheetId, u32, u32), String)> = Vec::new();
        {
            let model = self.engine().model();
            for (&(s, r, c), t) in &self.doc.formula_texts {
                let parsed = model
                    .sheet(s)
                    .and_then(|ws| ws.cell(r, c))
                    .is_some_and(|cell| cell.formula.is_some());
                if parsed {
                    continue;
                }
                match shift(t, s == sheet) {
                    Ok(new) => unparsed.push(((s, r, c), new)),
                    Err(e) => blockers.push(format!(
                        "a formula Paged keeps verbatim ({}!{}{}: {e})",
                        sheet_names.get(s as usize).map_or("?", String::as_str),
                        sheet_core::col_to_a1(c),
                        r + 1
                    )),
                }
            }
        }
        let mut names_err = Vec::new();
        let new_names = rebuild_names(&self.engine().model().names, |scope, target| {
            let host = scope == NameScope::Sheet(sheet);
            let target = match target {
                NameTarget::Formula(text) => match shift(text, host) {
                    Ok(t) => NameTarget::Formula(t.into()),
                    Err(e) => {
                        names_err.push(format!("a defined name ({e})"));
                        target.clone()
                    }
                },
                NameTarget::Range(r) => {
                    NameTarget::Range(sheet_parser::shift_range_ref(*r, &edit).unwrap_or(*r))
                }
            };
            (Some(scope), target)
        });
        blockers.extend(names_err);
        if !blockers.is_empty() {
            return Err(SessionError(format!(
                "cannot insert/delete {axis}s here without breaking preserved content: {}",
                blockers.join(", ")
            )));
        }
        let dirty = self.doc.shift_for_edit(&sheet_names, edit).map_err(|b| {
            SessionError(format!(
                "cannot insert/delete {axis}s here without breaking preserved content: {}",
                b.join(", ")
            ))
        })?;

        self.with_model(false, |m| m.names = new_names);
        let result = self.engine_mut().apply_edit(&edit);
        self.extra_dirty.extend(dirty);

        // The edited sheet's stored formula texts are positional: drop them
        // all and re-print every formula cell there (and re-encode the sheet,
        // whose cells moved even when it holds no formulas).
        self.doc.formula_texts.retain(|&(s, _, _), _| s != sheet);
        self.edited.retain(|&(s, _, _)| s != sheet);
        self.extra_dirty.insert(sheet);
        // The verbatim formulas, shifted: those on the edited sheet at their
        // new cells (a deleted cell takes its formula with it), the others
        // in place.
        for ((s, r, c), text) in unparsed {
            if s == sheet {
                let rows = sheet_parser::edit_is_rows(&edit);
                let moved = if rows {
                    sheet_parser::shift_index(&edit, r).map(|r| (r, c))
                } else {
                    sheet_parser::shift_index(&edit, c).map(|c| (r, c))
                };
                if let Some((r, c)) = moved {
                    self.doc.formula_texts.insert((s, r, c), text);
                }
            } else if self.doc.formula_texts.get(&(s, r, c)) != Some(&text) {
                self.doc.formula_texts.insert((s, r, c), text);
                self.extra_dirty.insert(s);
            }
        }
        let mut reprint: BTreeSet<(SheetId, u32, u32)> = BTreeSet::new();
        {
            let model = self.engine().model();
            let names = ModelSheetNames { model };
            for (si, ws) in model.sheets.iter().enumerate() {
                let si = si as SheetId;
                for (&(r, c), cell) in ws.iter_cells() {
                    let Some(f) = cell.formula.and_then(|fid| model.formula(fid)) else {
                        continue;
                    };
                    if si == sheet {
                        reprint.insert((si, r, c));
                        continue;
                    }
                    // Another sheet: re-print only when a reference moved.
                    let text = print(f, si, &names);
                    if self.doc.formula_texts.get(&(si, r, c)) != Some(&text) {
                        reprint.insert((si, r, c));
                    }
                }
            }
        }
        self.edited.extend(reprint);
        Ok(self.changes_of(&result))
    }
}

/// Rebuild a name table, keeping every name's position (so `NameId`s held by
/// formulas stay valid). `f(scope, target)` returns the new scope (`None`
/// orphans a name whose sheet is gone — it stays in the table, unreachable)
/// and the new target.
fn rebuild_names(
    names: &NameTable,
    mut f: impl FnMut(NameScope, &NameTarget) -> (Option<NameScope>, NameTarget),
) -> NameTable {
    let mut out = NameTable::default();
    for (_, def) in names.iter() {
        let (scope, target) = f(def.scope, &def.target);
        out.define(NameDef {
            name: def.name.clone(),
            scope: scope.unwrap_or(NameScope::Sheet(SheetId::MAX)),
            target,
        });
    }
    out
}
