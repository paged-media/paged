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

//! The typed commands that need nothing but the workbook, by their short
//! name. Those that open a file, place something on a page or act on what is
//! selected on screen are the host's.

use serde::Serialize;
use serde_json::{json, Map, Value};

use super::write::{Pending, Renumbered};
use super::{
    a1, cell_id, chart, count, drawn, escape_id, failed, flag, invalid, resolve, sheet_id,
    sheet_name, split_sheet, text_of, Answer, Written,
};
use crate::session::files::CsvExportOptions;
use crate::session::print::{PageSetupPatch, PrintPage, PrintScope};
use crate::session::ResolvedRange;
use crate::session::{FindOptions, SheetSession, StructuralEdit};

/// What a command answered and did.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Ran {
    pub value: Value,
    /// None for a command that only reads.
    pub written: Option<Written>,
}

type Args = Map<String, Value>;

/// The commands [`command`] runs.
const COMMANDS: &[&str] = &[
    "addChart",
    "addPicture",
    "addSheet",
    "clearCells",
    "clearPrintArea",
    "deleteChart",
    "deleteColumns",
    "deleteObject",
    "deleteRows",
    "duplicateSheet",
    "exportCsv",
    "fillDown",
    "fillRight",
    "findInSheet",
    "findReplace",
    "insertColumns",
    "insertRows",
    "listObjects",
    "mergeCells",
    "moveSheet",
    "orderObject",
    "pageSetup",
    "printPages",
    "setBorders",
    "setColumnWidth",
    "setObjectBox",
    "setPageSetup",
    "setPrintArea",
    "setRowHeight",
    "sortRange",
    "toggleR1C1",
    "unmergeCells",
];

/// Whether [`command`] runs the command with the short name `name`.
pub fn is_command(name: &str) -> bool {
    COMMANDS.contains(&name)
}

/// Run the command `name`; its arguments come checked against the manifest,
/// defaults filled in. The active sheet, where the host has one, is the one a
/// command without a sheet means.
///
/// `deleteChart` and `deleteObject` answer null: how many placed copies went
/// is the host's.
pub fn command(s: &mut SheetSession, name: &str, args: &Args, active: Option<u16>) -> Answer<Ran> {
    let mut p = Pending::default();
    let value = match name {
        "findInSheet" => return find(s, args).map(read),
        "exportCsv" => return csv(s, args, active).map(read),
        "pageSetup" => {
            let setup = s.page_setup(sheet_of(s, args)?)?;
            return Ok(read(json!(setup)));
        }
        "printPages" => return pages(s, args).map(read),
        "listObjects" => return drawn::list(s, sheet_of(s, args)?).map(read),
        "addSheet" => {
            let made = s.add_sheet(text_of(args, "name").unwrap_or_default())?;
            let id = escape_id(&sheet_name(s, made)?);
            p.done.created.push(id.clone());
            json!(id)
        }
        "duplicateSheet" => {
            let made = s.duplicate_sheet(sheet_of(s, args)?)?;
            p.renumber(Renumbered::Inserted { sheet: made });
            let id = escape_id(&sheet_name(s, made)?);
            p.done.created.push(id.clone());
            json!(id)
        }
        "moveSheet" => {
            let from = sheet_of(s, args)?;
            let to = tab(s, args)?;
            s.move_sheet(from, to)?;
            if from != to {
                p.renumber(Renumbered::Moved { from, to });
            }
            Value::Null
        }
        "setPrintArea" => {
            let sheet = sheet_of(s, args)?;
            s.set_print_areas(sheet, &areas(args)?)?;
            Value::Null
        }
        "clearPrintArea" => {
            s.set_print_areas(sheet_of(s, args)?, &[])?;
            Value::Null
        }
        "setPageSetup" => {
            let sheet = sheet_of(s, args)?;
            s.set_page_setup(sheet, setup(args)?)?;
            Value::Null
        }
        "insertRows" => edit(s, args, StructuralEdit::InsertRows)?,
        "deleteRows" => edit(s, args, StructuralEdit::DeleteRows)?,
        "insertColumns" => edit(s, args, StructuralEdit::InsertCols)?,
        "deleteColumns" => edit(s, args, StructuralEdit::DeleteCols)?,
        "fillDown" | "fillRight" => {
            let r = resolve(s, range(args)?)?;
            let last = match name {
                "fillDown" => a1(r.top, r.right),
                _ => a1(r.bottom, r.left),
            };
            let from = format!("{}:{last}", a1(r.top, r.left));
            s.fill_range(r.sheet, &from, &r.range, false)?;
            p.touch(&r);
            Value::Null
        }
        "clearCells" => {
            let r = resolve(s, range(args)?)?;
            p.clear(&r);
            Value::Null
        }
        "sortRange" => {
            let r = resolve(s, range(args)?)?;
            let key = count(args, "keyColumn")?.unwrap_or(0);
            let ascending = args.get("ascending").and_then(Value::as_bool);
            s.sort_range(
                r.sheet,
                &r.range,
                key,
                ascending.unwrap_or(true),
                flag(args, "hasHeader"),
            )?;
            p.touch(&r);
            Value::Null
        }
        "findReplace" => {
            let to = text_of(args, "replacement").unwrap_or_default();
            let done = s.replace_all(None, needle(args), to, options(args))?;
            json!(done.occurrences)
        }
        "mergeCells" => {
            let r = loose(s, range(args)?)?;
            s.merge(r.sheet, &r.range)?;
            p.touch(&r);
            Value::Null
        }
        "unmergeCells" => {
            let r = loose(s, range(args)?)?;
            let removed = s.unmerge(r.sheet, &r.range)?;
            p.touch(&r);
            json!(removed)
        }
        "setBorders" => {
            let r = loose(s, range(args)?)?;
            borders(s, &r, args)?;
            p.touch(&r);
            Value::Null
        }
        "setColumnWidth" | "setRowHeight" => {
            size(s, args, name == "setColumnWidth")?;
            Value::Null
        }
        "deleteChart" => {
            let index = chart(s, &count(args, "chart")?.unwrap_or(0).to_string())?.index;
            s.delete_chart(index)?;
            p.done.deleted_charts.push(index);
            Value::Null
        }
        "addChart" => drawn::add_chart(s, sheet_of(s, args)?, args)?,
        "addPicture" => drawn::add_picture(s, sheet_of(s, args)?, args)?,
        "setObjectBox" => drawn::set_box(s, sheet_of(s, args)?, args)?,
        "orderObject" => drawn::order(s, sheet_of(s, args)?, args)?,
        "deleteObject" => drawn::delete(s, sheet_of(s, args)?, args, &mut p)?,
        "toggleR1C1" => {
            let now = s.formula_display();
            let r1c1 = args.get("r1c1").and_then(Value::as_bool);
            let lang = text_of(args, "lang").unwrap_or(&now.lang);
            s.set_formula_display(r1c1.unwrap_or(!now.r1c1), lang)?;
            json!(s.formula_display())
        }
        _ => return Err(failed(format!("the workbook has no command \"{name}\""))),
    };
    p.flush(s)?;
    Ok(Ran {
        value,
        written: Some(p.done),
    })
}

fn read(value: Value) -> Ran {
    Ran {
        value,
        written: None,
    }
}

fn range(args: &Args) -> Answer<&str> {
    text_of(args, "range").ok_or_else(|| invalid("range is missing"))
}

/// A range that may leave its sheet out: the first one is meant.
pub(super) fn loose(s: &SheetSession, id: &str) -> Answer<ResolvedRange> {
    let (sheet, rest) = match split_sheet(id) {
        Some((name, rest)) => (
            sheet_id(s, &name).map_err(|_| invalid(format!("no sheet in \"{id}\"")))?,
            rest,
        ),
        None => (s.list_sheets().first().map_or(0, |x| x.id), id),
    };
    s.resolve_range_a1(sheet, rest)
        .map_err(|e| invalid(format!("\"{id}\": {e}")))
}

/// The sheet an argument names.
pub(super) fn named(s: &SheetSession, name: &str) -> Answer<u16> {
    sheet_id(s, name).map_err(|e| invalid(e.reason))
}

/// The sheet the argument `sheet` names.
fn sheet_of(s: &SheetSession, args: &Args) -> Answer<u16> {
    named(s, text_of(args, "sheet").unwrap_or_default())
}

/// The place among the tabs the argument `to` names, the first one 0.
fn tab(s: &SheetSession, args: &Args) -> Answer<u16> {
    let to = count(args, "to")?.ok_or_else(|| invalid("to is missing"))?;
    let sheets = s.list_sheets().len();
    u16::try_from(to)
        .ok()
        .filter(|&to| usize::from(to) < sheets)
        .ok_or_else(|| {
            invalid(format!(
                "to {to}: the last of {sheets} sheets is {}",
                sheets - 1
            ))
        })
}

/// The ranges the argument `ranges` lists; none when it is not there.
fn ranges(args: &Args) -> Answer<Option<Vec<String>>> {
    let range = |r: &Value| match r {
        Value::String(r) => Ok(r.clone()),
        r => Err(invalid(format!("ranges: {r} is not a range"))),
    };
    let ranges = args.get("ranges").and_then(Value::as_array);
    ranges.map(|r| r.iter().map(range).collect()).transpose()
}

/// The ranges a print area is set to.
fn areas(args: &Args) -> Answer<Vec<String>> {
    ranges(args)?
        .filter(|ranges| !ranges.is_empty())
        .ok_or_else(|| invalid("ranges names no range; clearPrintArea clears one"))
}

/// What the argument `setup` changes of a page setup.
fn setup(args: &Args) -> Answer<PageSetupPatch> {
    let setup = args
        .get("setup")
        .ok_or_else(|| invalid("setup is missing"))?;
    serde_json::from_value(setup.clone()).map_err(|e| invalid(format!("setup: {e}")))
}

/// The pages of a print, each with its sheet's name.
/// What the arguments of `printPages` and `exportPdf` print: the whole
/// workbook, its sheet `sheet`, or the `ranges` of it.
pub fn print_scope(s: &SheetSession, args: &Args) -> Answer<PrintScope> {
    let sheet = text_of(args, "sheet").map(|name| named(s, name));
    Ok(PrintScope {
        sheet: sheet.transpose()?,
        ranges: ranges(args)?,
    })
}

fn pages(s: &SheetSession, args: &Args) -> Answer<Value> {
    let scope = print_scope(s, args)?;
    let page = |p: &PrintPage| {
        let mut page = json!(p);
        page["sheet"] = json!(sheet_name(s, p.sheet)?);
        Ok(page)
    };
    s.print_pages(&scope)?.iter().map(page).collect()
}

fn edit(s: &mut SheetSession, args: &Args, kind: StructuralEdit) -> Answer<Value> {
    let sheet = sheet_of(s, args)?;
    let at = count(args, "at")?.unwrap_or(0);
    let n = count(args, "count")?.unwrap_or(1);
    s.structural_edit(sheet, kind, at, n)?;
    Ok(Value::Null)
}

fn needle(args: &Args) -> &str {
    text_of(args, "needle").unwrap_or_default()
}

fn options(args: &Args) -> FindOptions {
    FindOptions {
        match_case: flag(args, "matchCase"),
        entire_cell: flag(args, "entireCell"),
        in_formulas: flag(args, "inFormulas"),
    }
}

fn find(s: &SheetSession, args: &Args) -> Answer<Value> {
    s.find_all(None, needle(args), options(args))?
        .iter()
        .map(|m| Ok(json!(cell_id(s, m.sheet, m.row, m.col)?)))
        .collect()
}

fn csv(s: &SheetSession, args: &Args, active: Option<u16>) -> Answer<Value> {
    let sheet = match text_of(args, "sheet") {
        Some(name) => named(s, name)?,
        None => active
            .or_else(|| s.list_sheets().first().map(|x| x.id))
            .unwrap_or(0),
    };
    let delimiter = match text_of(args, "delimiter").unwrap_or(",") {
        "tab" => "\t",
        other => other,
    };
    let formatted = args.get("formatted").and_then(Value::as_bool);
    let csv = s.export_csv(
        sheet,
        &CsvExportOptions {
            delimiter: delimiter.to_string(),
            formatted: formatted.unwrap_or(true),
            bom: flag(args, "bom"),
            range: text_of(args, "range").unwrap_or_default().to_string(),
        },
    )?;
    Ok(json!(csv))
}

fn borders(s: &mut SheetSession, r: &ResolvedRange, args: &Args) -> Answer<()> {
    let mut edge = Map::new();
    edge.insert(
        "style".to_string(),
        json!(text_of(args, "style").unwrap_or("thin")),
    );
    if let Some(color) = text_of(args, "color").filter(|c| !c.is_empty()) {
        edge.insert("color".to_string(), json!(color));
    }
    let edge = Value::Object(edge);
    let mut set = |range: &str, sides: &[&str]| -> Answer<()> {
        let patch: Map<String, Value> = sides
            .iter()
            .map(|side| (format!("border{side}"), edge.clone()))
            .collect();
        let patch = serde_json::from_value(Value::Object(patch))
            .map_err(|e| invalid(format!("the border: {e}")))?;
        s.set_style(r.sheet, range, patch)?;
        Ok(())
    };
    let row = |i: u32| format!("{}:{}", a1(i, r.left), a1(i, r.right));
    let col = |j: u32| format!("{}:{}", a1(r.top, j), a1(r.bottom, j));
    match text_of(args, "edges").unwrap_or("all") {
        "all" => set(&r.range, &["Top", "Right", "Bottom", "Left"]),
        "outline" => {
            set(&row(r.top), &["Top"])?;
            set(&row(r.bottom), &["Bottom"])?;
            set(&col(r.left), &["Left"])?;
            set(&col(r.right), &["Right"])
        }
        "top" => set(&r.range, &["Top"]),
        "right" => set(&r.range, &["Right"]),
        "bottom" => set(&r.range, &["Bottom"]),
        "left" => set(&r.range, &["Left"]),
        other => Err(invalid(format!("a border has no edges \"{other}\""))),
    }
}

/// The width of columns or the height of rows; without a size, the sheet's
/// own again.
fn size(s: &mut SheetSession, args: &Args, columns: bool) -> Answer<()> {
    let what = if columns { "column" } else { "row" };
    let first = count(args, "first")?.unwrap_or(0);
    let last = count(args, "last")?.unwrap_or(first);
    if last < first {
        return Err(invalid(format!("{what}s {first}..{last}")));
    }
    let size = args.get("size").and_then(Value::as_f64);
    if size.is_some_and(|size| size <= 0.0) {
        return Err(invalid(format!("a {what} size must be above 0")));
    }
    let sheet = sheet_of(s, args)?;
    if columns {
        s.set_col_width(sheet, first, last, size)?;
    } else {
        s.set_row_height(sheet, first, last, size)?;
    }
    Ok(())
}
