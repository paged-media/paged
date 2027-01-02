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

//! The workbook's objects and commands (sheet ADR 539): what a property
//! holds, what a write does, and the commands that need nothing but the
//! workbook.
//!
//! Seven kinds, addressed `plugin:media.paged.sheet/<kind>/<id>`:
//!
//! - `workbook`: `main`, the one workbook of the document
//! - `sheet`: the sheet's name
//! - `cell`: `<sheet>!<A1>`
//! - `range`: `<sheet>!<A1>:<B2>`
//! - `namedRange`: the name, or `<sheet>!<name>` for one of a sheet
//! - `table`: the table's name
//! - `chart`: the chart's index
//!
//! Every host asks here: the editor's object registry through `sheet-js`, the
//! command line, scripts and jobs through `paged-host`. The host keeps what
//! belongs to it: the stored versions, the document's undo step and the
//! refresh of what is placed on the pages.

mod commands;
mod drawn;
mod place;
mod styles;
#[cfg(test)]
mod tests;
pub mod version;
mod write;

use serde::Serialize;
use serde_json::{json, Map, Value};
use sheet_core::casefold;

use crate::session::ResolvedRange;
use crate::session::{ChartSpec, RawValue};
use crate::session::{SessionError, SheetSession};

pub use commands::{command, is_command, print_scope, Ran};
pub use place::{place, Ask, Place, Sizing, View};
pub use styles::{needs, Needs, StyleRefs};
pub use write::{write, Op, Region, Renumbered, Written};

/// The id of the document's one workbook.
pub const WORKBOOK: &str = "main";

/// Why something was not answered or done.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// `unknownAddress`, `unknownPath`, `invalidValue` or `failed`.
    pub code: &'static str,
    pub reason: String,
    /// The refusal came while a write was carried out: the workbook is half
    /// written, and the host goes back to the bytes it held before.
    #[serde(rename = "halfDone")]
    pub half_done: bool,
}

impl Refusal {
    fn new(code: &'static str, reason: impl Into<String>) -> Refusal {
        Refusal {
            code,
            reason: reason.into(),
            half_done: false,
        }
    }

    fn halfway(self) -> Refusal {
        Refusal {
            half_done: true,
            ..self
        }
    }
}

impl std::fmt::Display for Refusal {
    /// The code is said unless the reason alone says it all.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.code {
            "invalidValue" => write!(f, "{}: {}", self.code, self.reason),
            _ => f.write_str(&self.reason),
        }
    }
}

impl From<SessionError> for Refusal {
    fn from(e: SessionError) -> Self {
        failed(e.0)
    }
}

pub(crate) type Answer<T> = Result<T, Refusal>;

fn unknown(reason: impl Into<String>) -> Refusal {
    Refusal::new("unknownAddress", reason)
}

fn no_path(kind: &str, path: &str) -> Refusal {
    Refusal::new("unknownPath", format!("{kind} has no path \"{path}\""))
}

fn failed(reason: impl Into<String>) -> Refusal {
    Refusal::new("failed", reason)
}

fn invalid(reason: impl Into<String>) -> Refusal {
    Refusal::new("invalidValue", reason)
}

/// What a property holds.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Held {
    Value(Value),
    /// The cells of the range differ.
    Mixed,
}

/// What the host knows of the workbook and the workbook does not.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub name: String,
    /// The stored version the document names.
    pub version: Option<String>,
    /// The dataset the workbook was made from.
    pub data_source: Option<String>,
}

// ── ids ────────────────────────────────────────────────────────────────

/// An id as an address carries it: a space would end a selector.
pub fn escape_id(id: &str) -> String {
    id.replace('%', "%25").replace(' ', "%20")
}

pub fn unescape_id(id: &str) -> String {
    id.replace("%20", " ").replace("%25", "%")
}

/// `<sheet>!<rest>`, the sheet's quotes taken off.
fn split_sheet(id: &str) -> Option<(String, &str)> {
    let bang = id.rfind('!').filter(|at| *at > 0)?;
    let sheet = &id[..bang];
    let sheet = match sheet.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        Some(quoted) => quoted.replace("''", "'"),
        None => sheet.to_string(),
    };
    Some((sheet, &id[bang + 1..]))
}

/// The A1 text of the cell at (`row`, `col`).
fn a1(row: u32, col: u32) -> String {
    format!("{}{}", sheet_core::col_to_a1(col), row + 1)
}

fn sheet_id(s: &SheetSession, name: &str) -> Answer<u16> {
    s.list_sheets()
        .iter()
        .find(|x| casefold::eq(&x.name, name))
        .map(|x| x.id)
        .ok_or_else(|| unknown(format!("no sheet named \"{name}\"")))
}

fn sheet_name(s: &SheetSession, id: u16) -> Answer<String> {
    s.list_sheets()
        .into_iter()
        .find(|x| x.id == id)
        .map(|x| x.name)
        .ok_or_else(|| unknown(format!("no sheet {id}")))
}

/// `Sheet!A1[:B2]`: the sheet must be named.
fn resolve(s: &SheetSession, id: &str) -> Answer<ResolvedRange> {
    let (sheet, rest) = split_sheet(id)
        .ok_or_else(|| unknown(format!("\"{id}\" must name its sheet (Sheet1!B4)")))?;
    s.resolve_range_a1(sheet_id(s, &sheet)?, rest)
        .map_err(|e| unknown(format!("\"{id}\": {e}")))
}

fn resolve_cell(s: &SheetSession, id: &str) -> Answer<ResolvedRange> {
    let r = resolve(s, id)?;
    if r.top != r.bottom || r.left != r.right {
        return Err(unknown(format!("\"{id}\" is not one cell")));
    }
    Ok(r)
}

/// The id of the cell at (`row`, `col`), as an address carries it.
fn cell_id(s: &SheetSession, sheet: u16, row: u32, col: u32) -> Answer<String> {
    Ok(escape_id(&format!(
        "{}!{}",
        sheet_name(s, sheet)?,
        a1(row, col)
    )))
}

fn chart(s: &SheetSession, id: &str) -> Answer<ChartSpec> {
    id.parse::<u32>()
        .ok()
        .and_then(|i| s.chart_specs().into_iter().find(|c| c.index == i))
        .ok_or_else(|| unknown(format!("no chart {id}")))
}

/// A defined name: its name, what it refers to and the sheet it is of.
struct Name {
    name: String,
    refers_to: String,
    scope: Option<u16>,
}

fn name(s: &SheetSession, id: &str) -> Answer<Name> {
    let (scope, name) = match split_sheet(id) {
        Some((sheet, rest)) => (Some(sheet_id(s, &sheet)?), rest),
        None => (None, id),
    };
    s.list_names()
        .into_iter()
        .find(|n| n.scope == scope && casefold::eq(&n.name, name))
        .map(|n| Name {
            name: n.name,
            refers_to: n.refers_to,
            scope: n.scope,
        })
        .ok_or_else(|| unknown(format!("no defined name \"{id}\"")))
}

fn name_id(s: &SheetSession, name: &str, scope: Option<u16>) -> Answer<String> {
    Ok(escape_id(&match scope {
        None => name.to_string(),
        Some(sheet) => format!("{}!{name}", sheet_name(s, sheet)?),
    }))
}

// ── reading ────────────────────────────────────────────────────────────

/// The style rows a cell and a range share, as the engine's style patch
/// names them.
const STYLE_PATHS: &[(&str, &str)] = &[
    ("numberFormat", "numFmt"),
    ("fontName", "fontName"),
    ("fontSize", "fontSize"),
    ("bold", "bold"),
    ("italic", "italic"),
    ("underline", "underline"),
    ("fontColor", "fontColor"),
    ("fill", "fill"),
    ("hAlign", "hAlign"),
    ("vAlign", "vAlign"),
    ("wrap", "wrap"),
];

fn style_key(path: &str) -> Option<&'static str> {
    STYLE_PATHS
        .iter()
        .find(|(p, _)| *p == path)
        .map(|(_, key)| *key)
}

/// How many cells are compared before a range is said to have one style.
const COMPARED: u64 = 256;

/// The most cells whose contents one read answers: a whole column is over a
/// million, and nobody who selects one asks for a list of them.
const READ_AT_ONCE: u64 = 250_000;

fn cells_of(r: &ResolvedRange) -> u64 {
    u64::from(r.bottom - r.top + 1) * u64::from(r.right - r.left + 1)
}

fn style(s: &SheetSession, r: &ResolvedRange, key: &str) -> Answer<Held> {
    let of = |row, col| -> Answer<Value> {
        let style = serde_json::to_value(s.get_style(r.sheet, row, col)?)
            .map_err(|e| failed(e.to_string()))?;
        Ok(number(style.get(key).cloned().unwrap_or(Value::Null)))
    };
    let first = of(r.top, r.left)?;
    if cells_of(r) <= COMPARED {
        for row in r.top..=r.bottom {
            for col in r.left..=r.right {
                if of(row, col)? != first {
                    return Ok(Held::Mixed);
                }
            }
        }
    }
    Ok(Held::Value(first))
}

/// A whole number is written as one (`12`, not `12.0`), as JavaScript has it.
fn number(v: Value) -> Value {
    match v.as_f64() {
        Some(n) if n.fract() == 0.0 && n.abs() < 9.0e15 => json!(n as i64),
        _ => v,
    }
}

fn raw_text(v: &RawValue) -> String {
    match v {
        RawValue::Empty(()) => String::new(),
        RawValue::Bool(true) => "TRUE".to_string(),
        RawValue::Bool(false) => "FALSE".to_string(),
        RawValue::Number(n) => paged_fmt::json::js_number(*n),
        RawValue::Text(t) => t.clone(),
        RawValue::Error { error } => error.clone(),
    }
}

fn first<T: Clone>(rows: &[Vec<T>]) -> Option<T> {
    rows.first().and_then(|r| r.first()).cloned()
}

/// The formula of an input, null for a constant.
fn formula(input: String) -> Value {
    if input.starts_with('=') {
        Value::String(input)
    } else {
        Value::Null
    }
}

fn read_cells(s: &SheetSession, kind: &str, id: &str, path: &str) -> Answer<Held> {
    let r = match kind {
        "cell" => resolve_cell(s, id)?,
        _ => resolve(s, id)?,
    };
    if let Some(key) = style_key(path) {
        return style(s, &r, key);
    }
    if matches!(path, "values" | "inputs" | "display") && cells_of(&r) > READ_AT_ONCE {
        return Err(failed(format!(
            "\"{id}\" has {} cells; the {path} of at most {READ_AT_ONCE} are read at once",
            cells_of(&r)
        )));
    }
    let at = a1(r.top, r.left);
    let value = match (kind, path) {
        ("cell", "value") => json!(first(&s.get_range_raw(r.sheet, &r.range)?)
            .as_ref()
            .map(raw_text)
            .unwrap_or_default()),
        ("cell", "input") => {
            json!(first(&s.get_range_inputs(r.sheet, &at)?).unwrap_or_default())
        }
        ("cell" | "range", "formula") => {
            formula(first(&s.get_range_inputs(r.sheet, &at)?).unwrap_or_default())
        }
        ("cell", "display") => {
            json!(first(&s.get_range_values(r.sheet, &r.range)?).unwrap_or_default())
        }
        ("range", "values") => json!(s
            .get_range_raw(r.sheet, &r.range)?
            .iter()
            .map(|row| row.iter().map(raw_text).collect::<Vec<_>>())
            .collect::<Vec<_>>()),
        ("range", "inputs") => json!(s.get_range_inputs(r.sheet, &r.range)?),
        ("range", "display") => json!(s.get_range_values(r.sheet, &r.range)?),
        ("range", "rows") => json!(r.bottom - r.top + 1),
        ("range", "cols") => json!(r.right - r.left + 1),
        _ => return Err(no_path(kind, path)),
    };
    Ok(Held::Value(value))
}

fn read_table(s: &SheetSession, id: &str, path: &str) -> Answer<Value> {
    let t = s
        .list_tables()
        .into_iter()
        .find(|t| casefold::eq(&t.name, id))
        .ok_or_else(|| unknown(format!("no table \"{id}\"")))?;
    Ok(match path {
        "name" => json!(t.name),
        "sheet" => json!(sheet_name(s, t.sheet)?),
        "range" => json!(t.range),
        "columns" => json!(t.columns),
        "headerRow" => json!(t.header_row),
        "totalsRow" => json!(t.totals_row),
        "style" => json!(t.style_name),
        "bandedRows" => json!(s.table_detail(&t.name)?.banded_rows),
        "bandedColumns" => json!(s.table_detail(&t.name)?.banded_columns),
        "firstColumn" => json!(s.table_detail(&t.name)?.first_column),
        "lastColumn" => json!(s.table_detail(&t.name)?.last_column),
        "rowCount" => {
            let r = s.resolve_range_a1(t.sheet, &t.range)?;
            let own = u32::from(t.header_row) + u32::from(t.totals_row);
            json!((r.bottom - r.top + 1).saturating_sub(own))
        }
        "totals" if !t.totals_row => json!([]),
        "totals" => {
            let r = s.resolve_range_a1(t.sheet, &t.range)?;
            let last = format!("{}:{}", a1(r.bottom, r.left), a1(r.bottom, r.right));
            let rows = s.get_range_values(t.sheet, &last)?;
            json!(rows.into_iter().next().unwrap_or_default())
        }
        _ => return Err(no_path("table", path)),
    })
}

fn read_chart(s: &SheetSession, id: &str, path: &str) -> Answer<Value> {
    let c = chart(s, id)?;
    let bound = |v: Option<f64>| v.map_or(Value::Null, |v| number(json!(v)));
    Ok(match path {
        "kind" => json!(c.kind),
        "title" => json!(c.title),
        "legend" => json!(c.legend),
        "series" => c
            .series
            .iter()
            .map(|x| {
                json!({
                    "values": x.values,
                    "categories": x.categories.as_deref().unwrap_or_default(),
                    "name": x.name.as_deref().unwrap_or_default(),
                    "color": x.color.as_deref().unwrap_or_default(),
                })
            })
            .collect(),
        "categoryAxisTitle" => json!(c.category_axis_title),
        "valueAxisTitle" => json!(c.value_axis_title),
        "valueAxisMin" => bound(c.value_axis_min),
        "valueAxisMax" => bound(c.value_axis_max),
        "roles" => styles::role_ids(&c.roles),
        "seriesColorGroup" => json!(c.series_palette.map(|p| p.group)),
        "sheet" => json!(sheet_name(s, c.host_sheet)?),
        _ => return Err(no_path("chart", path)),
    })
}

fn read_sheet(s: &SheetSession, id: &str, path: &str) -> Answer<Value> {
    let sid = sheet_id(s, id)?;
    let sheets = s.list_sheets();
    let index = sheets.iter().position(|x| x.id == sid).unwrap_or_default();
    let info = &sheets[index];
    Ok(match path {
        "name" => json!(info.name),
        "index" => json!(index),
        "usedRange" if info.rows == 0 || info.cols == 0 => Value::Null,
        "usedRange" => json!(format!("A1:{}", a1(info.rows - 1, info.cols - 1))),
        "freezeRows" => json!(s.get_layout(sid)?.freeze_rows),
        "freezeCols" => json!(s.get_layout(sid)?.freeze_cols),
        _ => return Err(no_path("sheet", path)),
    })
}

/// What `path` of the object `kind`/`id` holds.
pub fn read(s: &SheetSession, book: &Book, kind: &str, id: &str, path: &str) -> Answer<Held> {
    let id = &unescape_id(id);
    let value = match kind {
        "cell" | "range" => return read_cells(s, kind, id, path),
        "workbook" if id != WORKBOOK => return Err(unknown(format!("no workbook \"{id}\""))),
        "workbook" => match path {
            "name" => json!(book.name),
            "sheets" => s.list_sheets().iter().map(|x| x.name.as_str()).collect(),
            "iterative" => json!(s.calc_settings().iterative),
            "version" => json!(book.version),
            "dataSource" => json!(book.data_source),
            "chartStyle" => styles::style_ids(&s.chart_style()),
            _ => return Err(no_path(kind, path)),
        },
        "sheet" => read_sheet(s, id, path)?,
        "namedRange" => {
            let n = name(s, id)?;
            match path {
                "name" => json!(n.name),
                "refersTo" => json!(n.refers_to),
                "scope" => json!(match n.scope {
                    None => String::new(),
                    Some(sheet) => sheet_name(s, sheet)?,
                }),
                _ => return Err(no_path(kind, path)),
            }
        }
        "table" => read_table(s, id, path)?,
        "chart" => read_chart(s, id, path)?,
        _ => return Err(unknown(format!("the workbook has no {kind} objects"))),
    };
    Ok(Held::Value(value))
}

/// The ids of the workbook's objects of a kind, those of the sheet `within`
/// (its id) when one is given, `limit` at most.
pub fn list(
    s: &SheetSession,
    kind: &str,
    within: Option<&str>,
    limit: Option<usize>,
) -> Answer<Vec<String>> {
    let within = within.map(unescape_id);
    let cap = limit.unwrap_or(usize::MAX);
    let here = |id: u16| -> Answer<bool> {
        Ok(match &within {
            None => true,
            Some(w) => &sheet_name(s, id)? == w,
        })
    };
    let mut sheets = s.list_sheets();
    sheets.retain(|x| within.as_ref().is_none_or(|w| &x.name == w));
    let used = |rows: u32, cols: u32| format!("A1:{}", a1(rows - 1, cols - 1));
    let mut out = Vec::new();
    match kind {
        "workbook" => out.push(WORKBOOK.to_string()),
        "sheet" => out.extend(sheets.iter().map(|x| escape_id(&x.name))),
        "range" => out.extend(
            sheets
                .iter()
                .filter(|x| x.rows > 0 && x.cols > 0)
                .map(|x| escape_id(&format!("{}!{}", x.name, used(x.rows, x.cols)))),
        ),
        // The cells that hold something, sheet by sheet.
        "cell" => {
            for x in sheets.iter().filter(|x| x.rows > 0 && x.cols > 0) {
                let inputs = s.get_range_inputs(x.id, &used(x.rows, x.cols))?;
                let held = inputs.iter().enumerate().flat_map(|(r, row)| {
                    row.iter()
                        .enumerate()
                        .filter(|(_, input)| !input.is_empty())
                        .map(move |(c, _)| (r as u32, c as u32))
                });
                let left = cap.saturating_sub(out.len());
                out.extend(
                    held.take(left)
                        .map(|(r, c)| escape_id(&format!("{}!{}", x.name, a1(r, c)))),
                );
            }
        }
        "namedRange" => {
            for n in s.list_names() {
                out.push(name_id(s, &n.name, n.scope)?);
            }
        }
        "table" => {
            for t in s.list_tables() {
                if here(t.sheet)? {
                    out.push(escape_id(&t.name));
                }
            }
        }
        "chart" => {
            for c in s.chart_specs() {
                if here(c.host_sheet)? {
                    out.push(c.index.to_string());
                }
            }
        }
        _ => return Err(unknown(format!("the workbook has no {kind} objects"))),
    }
    out.truncate(cap);
    Ok(out)
}

/// The text of a value that stands for one: a text as it is, a number or a
/// truth as it is written.
fn text(v: &Value) -> String {
    match v {
        Value::String(t) => t.clone(),
        Value::Null => String::new(),
        Value::Number(n) => n
            .as_f64()
            .map_or_else(|| n.to_string(), paged_fmt::json::js_number),
        other => other.to_string(),
    }
}

fn text_of<'a>(args: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

fn flag(args: &Map<String, Value>, key: &str) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// A whole number of 0 or more.
fn count(args: &Map<String, Value>, key: &str) -> Answer<Option<u32>> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_f64()
            .filter(|n| n.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(n))
            .map(|n| Some(n as u32))
            .ok_or_else(|| {
                invalid(format!(
                    "{key} must be a whole number of 0 or more, not {v}"
                ))
            }),
    }
}
