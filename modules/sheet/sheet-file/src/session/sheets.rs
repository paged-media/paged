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

//! The workbook's sheets renamed, moved, copied and deleted (sheet ADR 544).
//!
//! A sheet's number is its tab, and everything in a session is kept by that
//! number: cells, formulas, names, tables, filters, charts, comments. A file
//! refers to sheets by name. So a move, a copy and a delete are made on the
//! workbook as its file (`sheet_xlsx::sheet_package`), and the session reads
//! itself again from it, keeping what a file does not hold: the clock, the
//! formula language, which of the document's workbooks this is, the document
//! styles there are, the named filter views, the selection and the charts'
//! numbers.

use std::collections::{BTreeMap, BTreeSet};

use sheet_core::{CellValue, SheetId, SheetModel};
use sheet_xlsx::sheet_package::SheetPackage;
use sheet_xlsx::sheet_refs::moved_index;
use sheet_xlsx::{XlsxDocument, XlsxError};

use super::objects::tombstone_chart;
use super::{SessionError, SetCellResult, SheetSession};

fn failed(e: XlsxError) -> SessionError {
    SessionError(match e {
        XlsxError::Structure(m) => m,
        e => e.to_string(),
    })
}

/// The cells of `new` that show something else than they did in `old`, where
/// sheet `s` of `new` was sheet `was[s]`.
fn differing(
    old: &SheetModel,
    new: &SheetModel,
    was: &[Option<SheetId>],
) -> BTreeSet<(u16, u32, u32)> {
    let mut out = BTreeSet::new();
    for (s, before) in was.iter().enumerate() {
        let (Some(before), Some(now)) = (before.and_then(|b| old.sheet(b)), new.sheets.get(s))
        else {
            continue;
        };
        let s = s as SheetId;
        for (&(r, c), cell) in &now.cells {
            let value = before
                .cells
                .get(&(r, c))
                .map_or(&CellValue::Empty, |b| &b.value);
            if *value != cell.value {
                out.insert((s, r, c));
            }
        }
        for (&(r, c), cell) in &before.cells {
            if cell.value != CellValue::Empty && !now.cells.contains_key(&(r, c)) {
                out.insert((s, r, c));
            }
        }
    }
    out
}

impl SheetSession {
    /// The workbook as its file, for an edit of its sheets. What waits for a
    /// save still waits: the edit can be refused.
    fn package(&mut self) -> Result<SheetPackage, SessionError> {
        let waiting = (
            self.edited.clone(),
            self.extra_dirty.clone(),
            self.structure_changed,
        );
        let bytes = self.save_xlsx()?;
        (self.edited, self.extra_dirty, self.structure_changed) = waiting;
        SheetPackage::read(&bytes).map_err(failed)
    }

    /// Become the workbook `doc`, the same one with its sheets edited: sheet
    /// `s` of it was sheet `was[s]` (`None`: a new one). Returns the cells
    /// that show something else.
    fn read_again(&mut self, doc: XlsxDocument, was: &[Option<SheetId>]) -> SetCellResult {
        let name = self.engine().model().document_name.clone();
        let (mut next, result) = Self::over(doc, self.config, name.as_deref());
        let now: BTreeMap<SheetId, SheetId> = was
            .iter()
            .enumerate()
            .filter_map(|(s, b)| Some(((*b)?, s as SheetId)))
            .collect();

        next.salt_counter = self.salt_counter;
        next.formula_lang = self.formula_lang;
        next.workbook = self.workbook;
        next.structure_changed = true;
        next.selection = self
            .selection
            .take()
            .and_then(|(s, g)| Some((*now.get(&s)?, g)));
        next.filter_views = std::mem::take(&mut self.filter_views)
            .into_iter()
            .filter_map(|mut v| {
                v.sheet = *now.get(&v.sheet)?;
                Some(v)
            })
            .collect();
        next.csv = self.csv.take();
        if let Some(source) = &mut next.csv {
            source.follow(&now);
        }
        next.keep_chart_numbers(self);
        // The mapping's table is the file's; only which of its styles the
        // document has is not.
        let styles = self.doc.visual_styles.doc_available().cloned();
        if let Some(ids) = styles {
            let ids = Some(ids.into_iter().collect());
            if let Err(e) = next.set_document_styles_available(ids) {
                debug_assert!(false, "the styles were read already: {e}");
            }
        }

        let cells = differing(self.engine().model(), next.engine().model(), was);
        let circular = result
            .circular
            .iter()
            .map(|c| (c.sheet, c.row, c.col))
            .collect();
        *self = next;
        let (changed, circular) = self.collect_changes(&cells, &circular);
        SetCellResult {
            changed,
            circular,
            restyled: Vec::new(),
        }
    }

    /// Give every chart the number it had in `old`; the chart of a deleted
    /// sheet leaves its number empty, and a copied chart gets the next one.
    /// Where the file's own order says otherwise the charts record theirs.
    fn keep_chart_numbers(&mut self, old: &SheetSession) {
        let place = |c: &sheet_xlsx::XlsxChart| (c.part.clone(), c.drawing.clone());
        let mut read: Vec<Option<sheet_xlsx::XlsxChart>> = std::mem::take(&mut self.doc.charts)
            .into_iter()
            .map(|c| (!c.removed).then_some(c))
            .collect();
        let order: Vec<_> = read.iter().map(|c| c.as_ref().map(place)).collect();
        let mut charts = Vec::with_capacity(read.len());
        for (i, was) in old.doc.charts.iter().enumerate() {
            let live = !old.removed_charts.contains(&(i as u32)) && was.part.is_some();
            let at = live
                .then(|| place(was))
                .and_then(|p| order.iter().position(|o| o.as_ref() == Some(&p)));
            charts.push(at.and_then(|at| read[at].take()));
        }
        charts.extend(read.into_iter().flatten().map(Some));
        while charts.last().is_some_and(Option::is_none) {
            charts.pop();
        }
        self.removed_charts = charts
            .iter()
            .enumerate()
            .filter(|(_, c)| c.is_none())
            .map(|(i, _)| i as u32)
            .collect();
        let numbered = charts.iter().map(|c| c.as_ref().map(place)).ne(order);
        self.doc.charts = charts
            .into_iter()
            .map(|c| c.unwrap_or_else(tombstone_chart))
            .collect();
        if numbered {
            self.doc.record_chart_indexes(&self.removed_charts);
        }
    }

    /// Put the sheet at `from` at position `to` of the tabs. Formulas, names,
    /// tables, filters and charts follow; a reference over a span of sheets
    /// (`Jan:Mar!A1`) means the sheets that stand between its two, and when
    /// one of the two moves past the other it is the next one inside that
    /// takes its place, as in Excel. Returns the cells that changed.
    pub fn move_sheet(&mut self, from: u16, to: u16) -> Result<SetCellResult, SessionError> {
        self.guard_structure()?;
        self.validate_sheet(from)?;
        self.validate_sheet(to)?;
        if from == to {
            return Ok(SetCellResult::default());
        }
        let n = self.engine().model().sheets.len();
        let (from, to) = (from as usize, to as usize);
        let mut package = self.package()?;
        package.move_sheet(from, to).map_err(failed)?;
        let doc = package.open().map_err(failed)?;
        let mut was = vec![None; n];
        for i in 0..n {
            was[moved_index(i, from, to)] = Some(i as SheetId);
        }
        Ok(self.read_again(doc, &was))
    }

    /// Copy a sheet and put the copy right after it, named `Name (2)`, with
    /// everything on it; its tables get names of their own, and references
    /// on the copy to the sheet itself mean the copy, as in Excel. Returns
    /// the copy's number. Refused when the sheet holds what Paged cannot
    /// copy (a slicer, a data connection, the code of a macro workbook).
    pub fn duplicate_sheet(&mut self, sheet: u16) -> Result<u16, SessionError> {
        self.guard_structure()?;
        self.validate_sheet(sheet)?;
        let n = self.engine().model().sheets.len() as SheetId;
        let mut package = self.package()?;
        let copy = package.duplicate_sheet(sheet as usize).map_err(failed)? as SheetId;
        let doc = package.open().map_err(failed)?;
        let mut was: Vec<Option<SheetId>> = (0..n).map(Some).collect();
        was.insert(copy as usize, None);
        self.read_again(doc, &was);
        Ok(copy)
    }

    /// DELETE a worksheet with everything on it, its charts included.
    /// References to it elsewhere (formulas, names, chart series, rules)
    /// become `#REF!`, as in Excel; a chart keeps the last values it read.
    /// Later sheets move down one number. Refused for the last sheet.
    pub fn delete_sheet(&mut self, sheet: u16) -> Result<SetCellResult, SessionError> {
        self.guard_structure()?;
        self.validate_sheet(sheet)?;
        let n = self.engine().model().sheets.len();
        if n <= 1 {
            return Err(SessionError(
                "a workbook must keep at least one sheet".into(),
            ));
        }
        let mut package = self.package()?;
        package.delete_sheet(sheet as usize).map_err(failed)?;
        let doc = package.open().map_err(failed)?;
        let was: Vec<Option<SheetId>> = (0..n as SheetId)
            .filter(|s| *s != sheet)
            .map(Some)
            .collect();
        Ok(self.read_again(doc, &was))
    }
}
