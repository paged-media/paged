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

//! Writing the workbook's objects.
//!
//! A write is planned first, every operation against the workbook as it is,
//! and carried out in order afterwards. An operation that fails while it is
//! carried out leaves the workbook half written, and the refusal says so: the
//! host goes back to the bytes it held before.
//!
//! A sheet's number is its place among the tabs, so a step keeps the one its
//! sheet had when it was planned and looks up the one it has now.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sheet_core::{casefold, Locale};
use sheet_format::locale::locale_data;

use super::styles::{chart_roles, chart_style, palette, StyleRefs};
use super::{
    a1, chart, escape_id, failed, name, name_id, resolve, resolve_cell, sheet_id, sheet_name,
    split_sheet, style_key, text, text_of, unescape_id, unknown, Answer, Refusal, WORKBOOK,
};
use crate::session::tables::TableStyleArg;
use crate::session::ChartPatch;
use crate::session::{CellInput, SheetSession};
use crate::session::{ResolvedRange, StylePatchArg};

/// One write; an id is as its address carries it.
#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    Set {
        kind: String,
        id: String,
        path: String,
        value: Value,
    },
    Create {
        kind: String,
        #[serde(default)]
        props: Map<String, Value>,
    },
    Delete {
        kind: String,
        id: String,
    },
}

/// Cells a write changed.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Region {
    pub sheet: u16,
    pub first_row: u32,
    pub first_col: u32,
    pub last_row: u32,
    pub last_col: u32,
}

impl From<&ResolvedRange> for Region {
    fn from(r: &ResolvedRange) -> Self {
        Region {
            sheet: r.sheet,
            first_row: r.top,
            first_col: r.left,
            last_row: r.bottom,
            last_col: r.right,
        }
    }
}

/// A sheet a write gave another name.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Renamed {
    /// Its number before the write.
    pub sheet: u16,
    /// The name it had.
    pub was: String,
}

/// A change after which sheets have other numbers: a sheet's number is its
/// place among the tabs.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(tag = "change", rename_all = "camelCase")]
pub enum Renumbered {
    Deleted {
        sheet: u16,
    },
    /// A new sheet stands at `sheet`.
    Inserted {
        sheet: u16,
    },
    Moved {
        from: u16,
        to: u16,
    },
}

impl Renumbered {
    /// The number sheet `id` has afterwards; none when it is gone.
    fn now(self, id: u16) -> Option<u16> {
        Some(match self {
            Self::Deleted { sheet } if id == sheet => return None,
            Self::Deleted { sheet } => id - u16::from(id > sheet),
            Self::Inserted { sheet } => id + u16::from(id >= sheet),
            Self::Moved { from, to } if id == from => to,
            Self::Moved { from, to } if from < id && id <= to => id - 1,
            Self::Moved { from, to } if to <= id && id < from => id + 1,
            Self::Moved { .. } => id,
        })
    }
}

/// What a write did, for what the host keeps besides the workbook.
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    /// The cells it changed by name; a write with another reach (a row
    /// inserted, a sheet renamed) says nothing here.
    pub touched: Vec<Region>,
    pub renamed: Vec<Renamed>,
    /// The workbook's name, where the write gave it one.
    pub name: Option<String>,
    /// The charts that are gone: what is placed of them goes too.
    pub deleted_charts: Vec<u32>,
    /// What gave sheets other numbers, in its order.
    pub renumbered: Vec<Renumbered>,
    /// The id of what each `create` made, in their order.
    pub created: Vec<String>,
}

impl Written {
    /// The number the sheet `id` of the workbook before the write has after
    /// it; none when it is gone.
    pub fn sheet_now(&self, id: u16) -> Option<u16> {
        self.renumbered.iter().try_fold(id, |id, r| r.now(id))
    }
}

/// The cells written since the last operation that reads them: a grid of
/// values goes in as one change.
#[derive(Default)]
pub(super) struct Pending {
    cells: Vec<CellInput>,
    /// The sheets by the number the steps were planned with.
    names: Vec<String>,
    pub done: Written,
}

impl Pending {
    /// For steps planned for the workbook as it is.
    pub fn over(s: &SheetSession) -> Pending {
        Pending {
            names: s.list_sheets().into_iter().map(|x| x.name).collect(),
            ..Pending::default()
        }
    }

    pub fn flush(&mut self, s: &mut SheetSession) -> Answer<()> {
        let cells = std::mem::take(&mut self.cells);
        if !cells.is_empty() {
            s.set_cells(&cells)?;
        }
        Ok(())
    }

    /// The number the sheet planned as `id` has now.
    fn now(&self, id: u16) -> Answer<u16> {
        self.done.sheet_now(id).ok_or_else(|| {
            let name = self.names.get(usize::from(id)).map_or("", String::as_str);
            failed(format!(
                "the sheet \"{name}\" is deleted earlier in the same write"
            ))
        })
    }

    /// Where a name lives that is one sheet's own, or the workbook's.
    fn scope(&self, scope: Option<u16>) -> Answer<Option<u16>> {
        scope.map(|id| self.now(id)).transpose()
    }

    /// The cells planned as `r`, on the sheet where they are now.
    fn here(&self, r: ResolvedRange) -> Answer<ResolvedRange> {
        let sheet = self.now(r.sheet)?;
        Ok(ResolvedRange { sheet, ..r })
    }

    /// Sheets have other numbers from here on.
    pub fn renumber(&mut self, by: Renumbered) {
        self.done.touched.retain_mut(|r| {
            let now = by.now(r.sheet);
            r.sheet = now.unwrap_or(r.sheet);
            now.is_some()
        });
        self.done.renumbered.push(by);
    }

    pub fn touch(&mut self, r: &ResolvedRange) {
        self.done.touched.push(r.into());
    }

    fn cell(&mut self, sheet: u16, row: u32, col: u32, input: String) {
        self.cells.push(CellInput {
            sheet,
            row,
            col,
            input,
        });
    }

    /// Empty the cells of `r`.
    pub fn clear(&mut self, r: &ResolvedRange) {
        for row in r.top..=r.bottom {
            for col in r.left..=r.right {
                self.cell(r.sheet, row, col, String::new());
            }
        }
        self.touch(r);
    }
}

pub(super) type Step<'a> = Box<dyn FnOnce(&mut SheetSession, &mut Pending) -> Answer<()> + 'a>;

/// Carry out `ops` in order.
pub fn write(s: &mut SheetSession, ops: &[Op], refs: &StyleRefs) -> Answer<Written> {
    let steps = plan(s, ops, refs)?;
    carry_out(s, steps, Pending::over(s))
}

pub(super) fn plan<'a>(s: &SheetSession, ops: &'a [Op], refs: &StyleRefs) -> Answer<Vec<Step<'a>>> {
    ops.iter()
        .map(|op| match op {
            Op::Set {
                kind,
                id,
                path,
                value,
            } => set(s, kind, &unescape_id(id), path, value, refs),
            Op::Create { kind, props } => create(s, kind, props, refs),
            Op::Delete { kind, id } => delete(s, kind, &unescape_id(id)),
        })
        .collect()
}

pub(super) fn carry_out(
    s: &mut SheetSession,
    steps: Vec<Step<'_>>,
    mut p: Pending,
) -> Answer<Written> {
    let run = || {
        steps.into_iter().try_for_each(|step| step(s, &mut p))?;
        p.flush(s)
    };
    run().map_err(Refusal::halfway)?;
    Ok(p.done)
}

/// The input of what is written to a cell's input: a text as it is typed in
/// the workbook's language, a number as that number.
fn input(v: &Value, locale: Locale) -> String {
    match v {
        Value::Number(_) => text(v).replace('.', locale_data(locale).decimal),
        _ => text(v),
    }
}

/// The input of a constant: text that reads as a formula is not one. A number
/// is that number in every language, written as JSON or as the text it is
/// read as (`"1.5"`).
fn constant(v: &Value, what: &str, locale: Locale) -> Answer<String> {
    let t = text(v);
    if t.starts_with('=') {
        return Err(failed(format!(
            "{what}: \"{t}\" starts with \"=\" — write the formula path"
        )));
    }
    let number = serde_json::from_str::<serde_json::Number>(&t).is_ok();
    Ok(match number {
        true => t.replace('.', locale_data(locale).decimal),
        false => t,
    })
}

/// A formula's input; null empties the cell.
fn formula(v: &Value) -> Answer<String> {
    let t = text(v);
    if !v.is_null() && !t.starts_with('=') {
        return Err(failed(format!("formula \"{t}\" must start with \"=\"")));
    }
    Ok(t)
}

fn truth(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}

fn read_only(kind: &str, path: &str) -> Refusal {
    failed(format!("{kind} has no writable path \"{path}\""))
}

/// The document's text of a style value: what a chart or a cell is given.
fn argument<T: serde::de::DeserializeOwned>(what: &str, v: Value) -> Answer<T> {
    serde_json::from_value(v).map_err(|e| failed(format!("{what}: {e}")))
}

fn set_style<'a>(r: ResolvedRange, key: &str, path: &str, v: &Value) -> Answer<Step<'a>> {
    let patch: StylePatchArg = argument(path, json!({ key: v }))?;
    Ok(Box::new(move |s, p| {
        p.flush(s)?;
        let r = p.here(r)?;
        s.set_style(r.sheet, &r.range, patch)?;
        p.touch(&r);
        Ok(())
    }))
}

fn set<'a>(
    s: &SheetSession,
    kind: &str,
    id: &str,
    path: &'a str,
    v: &'a Value,
    refs: &StyleRefs,
) -> Answer<Step<'a>> {
    match kind {
        "workbook" if id != WORKBOOK => Err(unknown(format!("no workbook \"{id}\""))),
        "workbook" => set_workbook(path, v, refs),
        "sheet" => set_sheet(sheet_id(s, id)?, id, path, v),
        "cell" => {
            let r = resolve_cell(s, id)?;
            if let Some(key) = style_key(path) {
                return set_style(r, key, path, v);
            }
            let locale = s.model().calc.locale;
            let input = match path {
                "value" => constant(v, "value", locale)?,
                "input" => input(v, locale),
                "formula" => formula(v)?,
                _ => return Err(read_only(kind, path)),
            };
            Ok(Box::new(move |_, p| {
                let r = p.here(r)?;
                p.cell(r.sheet, r.top, r.left, input);
                p.touch(&r);
                Ok(())
            }))
        }
        "range" => set_range(resolve(s, id)?, id, path, v, s.model().calc.locale),
        "namedRange" => set_name(s, id, path, v),
        "table" => set_table(s, id, path, v),
        "chart" => set_chart(s, id, path, v, refs),
        _ => Err(unknown(format!("the workbook has no {kind} objects"))),
    }
}

fn set_workbook<'a>(path: &str, v: &Value, refs: &StyleRefs) -> Answer<Step<'a>> {
    match path {
        "name" => {
            let name = text(v);
            Ok(Box::new(move |_, p| {
                p.done.name = Some(name);
                Ok(())
            }))
        }
        "chartStyle" => {
            let style = chart_style(v, refs)?;
            Ok(Box::new(move |s, _| Ok(s.set_chart_style(style)?)))
        }
        "iterative" => {
            let on = truth(v);
            Ok(Box::new(move |s, p| {
                p.flush(s)?;
                let now = s.calc_settings();
                s.set_iterative(on, now.max_iter, now.max_change);
                Ok(())
            }))
        }
        _ => Err(read_only("workbook", path)),
    }
}

fn set_sheet<'a>(sheet: u16, id: &str, path: &str, v: &Value) -> Answer<Step<'a>> {
    if path == "name" {
        let (was, name) = (id.to_string(), text(v));
        return Ok(Box::new(move |s, p| {
            p.flush(s)?;
            s.rename_sheet(p.now(sheet)?, &name)?;
            p.done.renamed.push(Renamed { sheet, was });
            Ok(())
        }));
    }
    let rows = path == "freezeRows";
    if !rows && path != "freezeCols" {
        return Err(read_only("sheet", path));
    }
    let n = v
        .as_f64()
        .filter(|n| (0.0..=f64::from(sheet_core::MAX_ROW) + 1.0).contains(n))
        .ok_or_else(|| failed(format!("{path} must be a number of 0 or more, not {v}")))?
        as u32;
    Ok(Box::new(move |s, p| {
        let sheet = p.now(sheet)?;
        let now = s.get_layout(sheet)?;
        let (r, c) = if rows {
            (n, now.freeze_cols)
        } else {
            (now.freeze_rows, n)
        };
        Ok(s.set_freeze(sheet, r, c)?)
    }))
}

fn set_range<'a>(
    r: ResolvedRange,
    id: &str,
    path: &str,
    v: &Value,
    locale: Locale,
) -> Answer<Step<'a>> {
    if let Some(key) = style_key(path) {
        return set_style(r, key, path, v);
    }
    let (rows, cols) = (r.bottom - r.top + 1, r.right - r.left + 1);
    match path {
        "values" | "inputs" => {
            let shape = || failed(format!("{path} must be {rows}×{cols} for {id}"));
            let grid = v.as_array().ok_or_else(shape)?;
            if grid.len() != rows as usize {
                return Err(shape());
            }
            let mut inputs = Vec::with_capacity(grid.len());
            for row in grid {
                let row = row.as_array().filter(|row| row.len() == cols as usize);
                let row = row.ok_or_else(shape)?.iter();
                inputs.push(
                    row.map(|x| match path {
                        "values" => constant(x, path, locale),
                        _ => Ok(input(x, locale)),
                    })
                    .collect::<Answer<Vec<_>>>()?,
                );
            }
            Ok(Box::new(move |_, p| {
                let r = p.here(r)?;
                for (row, inputs) in (r.top..).zip(inputs) {
                    for (col, input) in (r.left..).zip(inputs) {
                        p.cell(r.sheet, row, col, input);
                    }
                }
                p.touch(&r);
                Ok(())
            }))
        }
        "formula" => {
            let f = formula(v)?;
            Ok(Box::new(move |s, p| {
                let r = p.here(r)?;
                if f.is_empty() {
                    p.clear(&r);
                    return Ok(());
                }
                // The top-left cell, filled right and then down: relative
                // references follow, as in a sheet.
                p.cell(r.sheet, r.top, r.left, f);
                p.flush(s)?;
                let at = a1(r.top, r.left);
                let top = format!("{at}:{}", a1(r.top, r.right));
                if cols > 1 {
                    s.fill_range(r.sheet, &at, &top, false)?;
                }
                if rows > 1 {
                    s.fill_range(r.sheet, &top, &r.range, false)?;
                }
                p.touch(&r);
                Ok(())
            }))
        }
        _ => Err(read_only("range", path)),
    }
}

fn set_name<'a>(s: &SheetSession, id: &str, path: &str, v: &Value) -> Answer<Step<'a>> {
    let n = name(s, id)?;
    let (was, scope) = (n.name.clone(), n.scope);
    let (mut to, mut refers_to, mut to_scope) = (n.name, n.refers_to, n.scope);
    let t = text(v);
    match path {
        "refersTo" => refers_to = t,
        "name" => to = t,
        "scope" if t.is_empty() => to_scope = None,
        "scope" => to_scope = Some(sheet_id(s, &t)?),
        _ => return Err(read_only("namedRange", path)),
    }
    let moved = !casefold::eq(&to, &was) || to_scope != scope;
    Ok(Box::new(move |s, p| {
        p.flush(s)?;
        let (scope, to_scope) = (p.scope(scope)?, p.scope(to_scope)?);
        s.define_name(to_scope.unwrap_or(0), &to, &refers_to, to_scope)?;
        if moved {
            s.delete_name(scope.unwrap_or(0), &was, scope)?;
        }
        Ok(())
    }))
}

fn set_table<'a>(s: &SheetSession, id: &str, path: &str, v: &'a Value) -> Answer<Step<'a>> {
    let known = s.list_tables();
    let t = known.into_iter().find(|t| casefold::eq(&t.name, id));
    let was = t.ok_or_else(|| unknown(format!("no table \"{id}\"")))?.name;
    let style = match path {
        "name" | "range" | "totalsRow" => None,
        "style" => Some(TableStyleArg {
            style: Some(text(v)),
            ..TableStyleArg::default()
        }),
        "bandedRows" | "bandedColumns" | "firstColumn" | "lastColumn" => {
            Some(argument(path, json!({ path: v }))?)
        }
        _ => return Err(read_only("table", path)),
    };
    let path = path.to_string();
    Ok(Box::new(move |s, p| {
        p.flush(s)?;
        let t = match (style, path.as_str()) {
            (Some(style), _) => s.set_table_style(&was, style)?,
            (None, "name") => s.rename_table(&was, &text(v))?,
            (None, "range") => s.resize_table(&was, &text(v))?,
            (None, _) => s.set_table_totals(&was, truth(v))?,
        };
        let r = s.resolve_range_a1(t.sheet, &t.range)?;
        p.touch(&r);
        Ok(())
    }))
}

/// What a chart is given at `path`.
fn chart_patch(path: &str, v: &Value, refs: &StyleRefs) -> Answer<ChartPatch> {
    match path {
        "kind" | "title" | "legend" | "series" | "categoryAxisTitle" | "valueAxisTitle"
        | "valueAxisMin" | "valueAxisMax" => argument(path, json!({ path: v })),
        "roles" => Ok(ChartPatch {
            roles: Some(chart_roles(v, refs)?),
            ..ChartPatch::default()
        }),
        "seriesColorGroup" => Ok(ChartPatch {
            series_palette: Some(palette(v, refs)?),
            ..ChartPatch::default()
        }),
        _ => Err(read_only("chart", path)),
    }
}

fn set_chart<'a>(
    s: &SheetSession,
    id: &str,
    path: &str,
    v: &Value,
    refs: &StyleRefs,
) -> Answer<Step<'a>> {
    let index = chart(s, id)?.index;
    let patch = chart_patch(path, v, refs)?;
    Ok(Box::new(move |s, _| Ok(s.update_chart(index, patch)?)))
}

fn create<'a>(
    s: &SheetSession,
    kind: &str,
    props: &'a Map<String, Value>,
    refs: &StyleRefs,
) -> Answer<Step<'a>> {
    let given = |key: &str| text_of(props, key).filter(|t| !t.is_empty());
    match kind {
        "sheet" => {
            let name = given("name").unwrap_or_default();
            Ok(Box::new(move |s, p| {
                p.flush(s)?;
                let made = s.add_sheet(name)?;
                p.done.created.push(escape_id(&sheet_name(s, made)?));
                Ok(())
            }))
        }
        "namedRange" => {
            let (Some(name), Some(refers_to)) = (given("name"), given("refersTo")) else {
                return Err(failed("a named range needs name and refersTo"));
            };
            let scope = given("scope").map(|n| sheet_id(s, n)).transpose()?;
            Ok(Box::new(move |s, p| {
                p.flush(s)?;
                let scope = p.scope(scope)?;
                s.define_name(scope.unwrap_or(0), name, refers_to, scope)?;
                p.done.created.push(name_id(s, name, scope)?);
                Ok(())
            }))
        }
        "chart" => create_chart(s, props, refs),
        "table" => {
            let range = given("range").ok_or_else(|| failed("a table needs a range"))?;
            let sheet = given("sheet").map(|n| sheet_id(s, n)).transpose()?;
            let headers = props.get("headerRow") != Some(&Value::Bool(false));
            let (style, name) = (given("style"), given("name"));
            Ok(Box::new(move |s, p| {
                p.flush(s)?;
                let sheet = p.scope(sheet)?;
                let t = s.create_table(sheet.unwrap_or(0), range, headers, style, name)?;
                let r = s.resolve_range_a1(t.sheet, &t.range)?;
                p.touch(&r);
                p.done.created.push(escape_id(&t.name));
                Ok(())
            }))
        }
        _ => Err(failed(format!(
            "{kind} objects are not created through the object model"
        ))),
    }
}

/// A chart: made on the sheet its first series is on, then given the rest.
fn create_chart<'a>(
    s: &SheetSession,
    props: &'a Map<String, Value>,
    refs: &StyleRefs,
) -> Answer<Step<'a>> {
    let first = props.get("series").and_then(|v| v.get(0));
    let first = first.ok_or_else(|| failed("a chart needs at least one series"))?;
    let values = first["values"].as_str().unwrap_or_default();
    let sheet = match split_sheet(values) {
        Some((name, _)) => Some(sheet_id(s, &name)?),
        None => None,
    };
    // `add_chart` reads plain A1 on its sheet; the series as they are given
    // (on any sheet) follow with the other properties.
    let plain = |t: &'a str| split_sheet(t).map_or(t, |(_, rest)| rest);
    let categories = first["categories"].as_str().unwrap_or_default();
    let patches = props
        .iter()
        .filter(|(path, _)| !matches!(path.as_str(), "kind" | "title"))
        .map(|(path, v)| chart_patch(path, v, refs))
        .collect::<Answer<Vec<_>>>()?;
    let kind = text_of(props, "kind").unwrap_or("column");
    let title = text_of(props, "title").unwrap_or_default();
    Ok(Box::new(move |s, p| {
        p.flush(s)?;
        let sheet = p.scope(sheet)?.unwrap_or(0);
        let index = s.add_chart(sheet, plain(values), plain(categories), kind, title, "")?;
        for patch in patches {
            s.update_chart(index, patch)?;
        }
        s.put_beside_data(index)?;
        p.done.created.push(index.to_string());
        Ok(())
    }))
}

fn delete<'a>(s: &SheetSession, kind: &str, id: &str) -> Answer<Step<'a>> {
    match kind {
        "sheet" => {
            let sheet = sheet_id(s, id)?;
            Ok(Box::new(move |s, p| {
                p.flush(s)?;
                let sheet = p.now(sheet)?;
                s.delete_sheet(sheet)?;
                p.renumber(Renumbered::Deleted { sheet });
                Ok(())
            }))
        }
        "namedRange" => {
            let n = name(s, id)?;
            Ok(Box::new(move |s, p| {
                let scope = p.scope(n.scope)?;
                Ok(s.delete_name(scope.unwrap_or(0), &n.name, scope)?)
            }))
        }
        "chart" => {
            let index = chart(s, id)?.index;
            Ok(Box::new(move |s, p| {
                s.delete_chart(index)?;
                p.done.deleted_charts.push(index);
                Ok(())
            }))
        }
        "cell" | "range" => {
            let r = match kind {
                "cell" => resolve_cell(s, id)?,
                _ => resolve(s, id)?,
            };
            Ok(Box::new(move |_, p| {
                p.clear(&p.here(r)?);
                Ok(())
            }))
        }
        _ => Err(failed(format!(
            "{kind} objects are not deleted through the object model"
        ))),
    }
}
