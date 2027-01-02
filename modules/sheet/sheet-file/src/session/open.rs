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

//! A session over a package just read: its formulas parsed, its names
//! resolved, the whole workbook calculated.

use std::collections::BTreeSet;

use sheet_calc::{Engine, EngineConfig, RecalcResult};
use sheet_core::{CellValue, SheetId};
use sheet_parser::{parse, strip_storage_prefixes};
use sheet_xlsx::XlsxDocument;

use super::{
    cf, external_sheets, format, live_dynamic_arrays, read_unmarked_spill_caches, ModelParseCtx,
    SheetSession,
};

impl SheetSession {
    /// The session over `doc`, calculated, with what the calculation found.
    /// `document_name` is what `CELL("filename")` reads.
    pub(super) fn over(
        mut doc: XlsxDocument,
        config: EngineConfig,
        document_name: Option<&str>,
    ) -> (SheetSession, RecalcResult) {
        let mut model = std::mem::take(&mut doc.model);
        model.external_sheets = external_sheets(&doc.external_links);
        model.document_name = document_name.map(Into::into);

        // Parse each captured formula text into an interned FormulaId on the
        // cell. xlsx formula text has NO leading '=' — parse it directly.
        let mut unparsed_formulas = 0u32;
        // Collect first (the parser borrows the model immutably via ctx).
        let entries: Vec<((SheetId, u32, u32), String)> = doc
            .formula_texts
            .iter()
            .map(|(k, v)| (*k, v.clone()))
            .collect();
        for ((sheet, row, col), text) in entries {
            let parsed = {
                let ctx = ModelParseCtx {
                    model: &model,
                    current: sheet,
                };
                // The `<f>` text is the OOXML STORAGE dialect: future
                // functions carry `_xlfn.` (`_xlfn._xlws.`), LET/LAMBDA
                // names `_xlpm.`, and `A1#` is `ANCHORARRAY(A1)`. Strip to
                // the display dialect the parser reads.
                parse(&strip_storage_prefixes(&text), &ctx)
            };
            match parsed {
                Ok(mut formula) => {
                    // A plain `<f>` (no array area, no dynamic-array mark) is
                    // a legacy formula: Excel 365 reads it with `@` wherever
                    // it intersected (sheet ADR 513).
                    let legacy = model
                        .sheet(sheet)
                        .is_some_and(|ws| !ws.array_formulas.contains_key(&(row, col)));
                    if legacy {
                        sheet_calc::legacy::mark_implicit_intersections(&model, &mut formula.root);
                    }
                    let fid = model.intern_formula(formula);
                    if let Some(ws) = model.sheet_mut(sheet) {
                        if let Some(cell) = ws.cells.get_mut(&(row, col)) {
                            cell.formula = Some(fid);
                        }
                    }
                }
                Err(_) => {
                    // Unparseable (T1 feature / unknown function): keep the raw
                    // text + cached value — the cell stays a value cell with no
                    // FormulaId (preservation invariant, spec §10.2).
                    unparsed_formulas += 1;
                }
            }
        }

        // A legacy array formula fills its area: the other cells of the area
        // carry the file's cached values, which would block the fill — they
        // become blank (style kept) and the engine writes them. The same goes
        // for Excel's dynamic arrays (the cached spill of `t="array"` + `cm`).
        for ws in &mut model.sheets {
            let areas: Vec<((u32, u32), (u32, u32))> =
                ws.array_formulas.iter().map(|(k, v)| (*k, *v)).collect();
            for ((r0, c0), (rows, cols)) in areas {
                for r in r0..r0.saturating_add(rows) {
                    for c in c0..c0.saturating_add(cols) {
                        if (r, c) == (r0, c0) {
                            continue;
                        }
                        let keep = ws.cells.get(&(r, c)).map(|cell| cell.style);
                        if let Some(style) = keep {
                            if style.0 == 0 {
                                ws.cells.remove(&(r, c));
                            } else if let Some(cell) = ws.cells.get_mut(&(r, c)) {
                                cell.value = CellValue::Empty;
                            }
                        }
                    }
                }
            }
        }

        // Excel's dynamic arrays are live spills, not fixed areas: their size
        // follows their inputs and a blocker makes them `#SPILL!`.
        let file_spills = live_dynamic_arrays(&mut model);

        // Workbook names whose target is a plain reference become RANGE
        // names (Wave 6) — they loaded as raw text and every formula using
        // one read `#NAME?`.
        format::resolve_name_targets(&mut model);

        // A load always calculates, whatever the calculation mode: the
        // cached values of a manual workbook are not trusted (sheet ADR 513).
        // The mode applies to the edits that follow.
        let mode = std::mem::take(&mut model.calc.calc_mode);
        let mut engine = Engine::new(model, config);
        let result = engine.recalc_all();
        read_unmarked_spill_caches(&mut engine, &file_spills, config.now_serial);
        engine.set_calc_mode(mode);

        let mut session = SheetSession {
            engine: Some(engine),
            config,
            doc,
            edited: BTreeSet::new(),
            unparsed_formulas,
            selection: None,
            extra_dirty: BTreeSet::new(),
            structure_changed: false,
            salt_counter: 0,
            removed_charts: BTreeSet::new(),
            filter_views: Vec::new(),
            cf_caches: cf::CfCaches::default(),
            view: Default::default(),
            formula_lang: Default::default(),
            workbook: None,
            csv: None,
        };
        // A chart slot a save left empty (a deleted chart) stays deleted, so
        // every other chart keeps its index (ADR 519).
        session.removed_charts = session
            .doc
            .charts
            .iter()
            .enumerate()
            .filter(|(_, c)| c.removed)
            .map(|(i, _)| i as u32)
            .collect();
        // Which saved-hidden rows the file's AutoFilters hid (ADR 517).
        session.init_file_filters();
        // Data tables keep the values the file cached until the first write
        // (ADR 517): a zero-edit save stays byte-identical.
        (session, result)
    }
}
