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

//! The parts of the workbook a template opens (extensions ADR 335): a cell's
//! constant, a range's values as rows, and which of the author's series a
//! chart draws. A cell or range is named `Sheet!A1` or by a defined name.
//!
//! The pages follow the workbook: what shows a written cell is set again, a
//! placed chart is drawn again. A field whose page a filler could not have
//! follow is refused before anything changes, naming what is in the way.

use paged_template::{Permission, PolicyIndex};
use serde_json::{json, Value};
use sheet_file::session::ResolvedRange;

use crate::modules::fields::{
    address, apply, number_of, say, set, text_of, text_or_none, value, Field, FieldKind, Filled,
    Problem,
};
use crate::modules::{failed, HostObjectError};
use crate::workbook::{self, Shown};
use crate::DocSession;

/// What setting a placed table again takes: its text and its cell styles.
const TABLE: &[Permission] = &[Permission::TextEdit, Permission::TextStyle];

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "cell",
        control: "text",
        grants: &["text.edit", "text.style"],
        read: read_cell,
        // An empty cell takes an empty text, where its field takes any.
        kept: Some(|doc, field| {
            let held = read_cell(doc, field)?;
            let any = !is_number(field) && choices(field).is_empty();
            Ok(if held.is_null() && any {
                json!("")
            } else {
                held
            })
        }),
        write: write_cell,
    },
    FieldKind {
        name: "range",
        control: "table",
        grants: &["text.edit", "text.style"],
        read: read_range,
        kept: None,
        write: write_range,
    },
    FieldKind {
        name: "chartSource",
        control: "choice",
        grants: &[],
        read: read_chart,
        kept: None,
        write: write_chart,
    },
];

const NO_FORMULA: &str = "A formula cannot be entered into a template field.";

/// The entry `needs` of the definition, which the kind cannot do without.
fn need<'a>(field: &Field<'a>, needs: &str) -> Filled<&'a Value> {
    field.def.get(needs).ok_or_else(|| {
        let words = "The field “{name}” has no {needs} in its definition.";
        Problem(say(words, &[("name", field.name), ("needs", needs)]))
    })
}

/// `Sheet!A1` in its parts, the sheet out of its quotes.
fn split_sheet(id: &str) -> Option<(String, &str)> {
    let (sheet, rest) = id.rsplit_once('!').filter(|(sheet, _)| !sheet.is_empty())?;
    let quoted = sheet.strip_prefix('\'').and_then(|s| s.strip_suffix('\''));
    let sheet = quoted.map_or_else(|| sheet.to_string(), |s| s.replace("''", "'"));
    Some((sheet, rest))
}

fn object(kind: &str, id: &str) -> String {
    let id = id.replace('%', "%25").replace(' ', "%20");
    format!("plugin:media.paged.sheet/{kind}/{id}")
}

/// Cells of the workbook, with the id their objects have.
struct Cells {
    id: String,
    range: ResolvedRange,
}

impl Cells {
    fn height(&self) -> usize {
        (self.range.bottom - self.range.top + 1) as usize
    }

    fn width(&self) -> usize {
        (self.range.right - self.range.left + 1) as usize
    }

    fn meets(&self, shown: &ResolvedRange) -> bool {
        let r = &self.range;
        shown.sheet == r.sheet
            && shown.top <= r.bottom
            && r.top <= shown.bottom
            && shown.left <= r.right
            && r.left <= shown.right
    }
}

/// The cells `field` names.
fn cells(doc: &mut DocSession, field: &Field<'_>) -> Filled<Cells> {
    let named = text_or_none(need(field, "ref")?);
    if workbook::read_live(doc, |_, _| Ok(()))?.is_none() {
        return Err("No workbook is open in this document.".into());
    }
    let about = [("ref", named.as_str())];
    let mut id = named.trim().to_string();
    if split_sheet(&id).is_none() {
        let refers_to = value(doc, &object("namedRange", &id), "refersTo");
        let refers_to = refers_to.ok().filter(Value::is_string);
        let refers_to =
            refers_to.ok_or_else(|| say("The workbook has no range named “{ref}”.", &about))?;
        let refers_to = text_of(&refers_to);
        id = refers_to
            .strip_prefix('=')
            .unwrap_or(&refers_to)
            .replace('$', "");
    }
    let Some((sheet, rest)) = split_sheet(&id) else {
        return Err(say("“{ref}” does not name a sheet's cells.", &about).into());
    };
    let found = workbook::read_live(doc, |_, live| {
        let session = live.session();
        let sheets = session.list_sheets();
        let named = |name: &str| name.to_lowercase() == sheet.to_lowercase();
        let on = sheets.iter().find(|s| named(&s.name));
        Ok(on.map(|s| session.resolve_range_a1(s.id, rest).ok()))
    })?;
    match found.flatten() {
        None => {
            let words = "The workbook has no sheet named “{sheet}”.";
            Err(say(words, &[("sheet", &sheet)]).into())
        }
        Some(None) => Err(say("“{ref}” is not a range of the workbook.", &about).into()),
        Some(Some(range)) => Ok(Cells { id, range }),
    }
}

/// [`cells`] of a field of one cell.
fn cell(doc: &mut DocSession, field: &Field<'_>) -> Filled<Cells> {
    let cells = cells(doc, field)?;
    if (cells.height(), cells.width()) != (1, 1) {
        let named = text_or_none(&field.def["ref"]);
        return Err(say("“{ref}” is not one cell.", &[("ref", &named)]).into());
    }
    Ok(cells)
}

/// The first of `needs` the session may not do on `item`, or on the document.
fn lacks(doc: &DocSession, item: Option<&str>, needs: &[Permission]) -> Filled<Option<Permission>> {
    let model = doc.model().map_err(failed)?;
    let (policy, _) = PolicyIndex::build(model.scene());
    let has = policy.effective(model.session_policy(), item);
    Ok(needs.iter().copied().find(|p| !has.has(*p)))
}

/// Refuse when what shows `cells` on a page could not follow them.
fn page_follows(doc: &mut DocSession, cells: &Cells) -> Filled<()> {
    for Shown { item, sheet, what } in workbook::shown(doc)? {
        let here = workbook::read_live(doc, |_, live| {
            let session = live.session();
            let on = session.list_sheets().into_iter().find(|s| s.name == sheet);
            let range = on.and_then(|s| session.resolve_range_a1(s.id, &what).ok());
            Ok(range.is_some_and(|shown| cells.meets(&shown)))
        })?;
        if here != Some(true) {
            continue;
        }
        if let Some(lacks) = lacks(doc, Some(item.raw_id()), TABLE)? {
            let words = "{ref} is also shown in a table this template does not open ({address} \
                         needs {lacks}); make that frame a sheet field too.";
            let about = [
                ("ref", cells.id.as_str()),
                ("address", &address(&item)),
                ("lacks", lacks.name()),
            ];
            return Err(say(words, &about).into());
        }
    }
    Ok(())
}

fn refused(e: HostObjectError) -> Problem {
    if e.reason.contains("document.metadata") {
        return "This template does not let a filler change the workbook: its document policy \
                must grant document.metadata (the workbook's version is the document's label)."
            .into();
    }
    let words = "The workbook could not be changed: {reason}";
    Problem(say(words, &[("reason", &e.reason)]))
}

fn not_a_choice(value: &str, choices: &[String]) -> Problem {
    let words = say("“{value}” is not one of the choices", &[("value", value)]);
    Problem(format!("{words} ({}).", choices.join(", ")))
}

// ----------------------------------------------------------------- a cell

fn choices(field: &Field<'_>) -> Vec<String> {
    let all = field.def["allowed"].as_array().into_iter().flatten();
    all.map(text_of).collect()
}

fn is_number(field: &Field<'_>) -> bool {
    field.def["type"] == "number"
}

fn read_cell(doc: &mut DocSession, field: &Field<'_>) -> Filled<Value> {
    let cell = cell(doc, field)?;
    let held = value(doc, &object("cell", &cell.id), "value")?;
    let text = text_or_none(&held);
    if text.is_empty() {
        return Ok(Value::Null);
    }
    if is_number(field) && field.def["allowed"].is_null() {
        return Ok(number_of(&held).map_or(Value::Null, number));
    }
    Ok(json!(text))
}

/// A number as JSON writes it: a whole one without a fraction.
fn number(n: f64) -> Value {
    serde_json::from_str(&paged_fmt::json::js_number(n)).unwrap_or_default()
}

/// The text of `given` as the cell takes it.
fn cell_text(field: &Field<'_>, given: &Value) -> Filled<String> {
    let choices = choices(field);
    if !choices.is_empty() {
        let text = text_of(given);
        return match choices.contains(&text) {
            true => Ok(text),
            false => Err(not_a_choice(&text, &choices)),
        };
    }
    if !is_number(field) {
        return Ok(text_or_none(given));
    }
    let Some(n) = number_of(given) else {
        let words = "“{value}” is not a number.";
        return Err(say(words, &[("value", &text_of(given))]).into());
    };
    let text = text_of(&number(n));
    let limit = |key: &str| field.def[key].as_f64();
    if let Some(min) = limit("min").filter(|min| n < *min) {
        let about = [("value", text.as_str()), ("min", &text_of(&number(min)))];
        return Err(say("{value} is less than {min}.", &about).into());
    }
    if let Some(max) = limit("max").filter(|max| n > *max) {
        let about = [("value", text.as_str()), ("max", &text_of(&number(max)))];
        return Err(say("{value} is more than {max}.", &about).into());
    }
    Ok(text)
}

fn write_cell(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    need(field, "ref")?;
    let text = cell_text(field, given)?;
    if text.starts_with('=') {
        return Err(NO_FORMULA.into());
    }
    let cell = cell(doc, field)?;
    let at = object("cell", &cell.id);
    if !value(doc, &at, "formula")?.is_null() {
        let words = "{id} holds a formula; a template opens constant cells only.";
        return Err(say(words, &[("id", &cell.id)]).into());
    }
    if text_or_none(&value(doc, &at, "value")?) == text {
        return Ok(());
    }
    page_follows(doc, &cell)?;
    apply(doc, &[set(&at, "value", text)]).map_err(refused)
}

// ---------------------------------------------------------------- a range

/// Whether the range takes fewer rows than it has.
fn grows(field: &Field<'_>) -> bool {
    field.def["rows"].is_object()
}

fn read_range(doc: &mut DocSession, field: &Field<'_>) -> Filled<Value> {
    let cells = cells(doc, field)?;
    let mut rows = value(doc, &object("range", &cells.id), "values")?;
    if let Some(rows) = rows.as_array_mut().filter(|_| grows(field)) {
        // Its blank rows at the end are rows not filled in.
        let blank = |row: &Value| {
            row.as_array()
                .is_none_or(|cells| cells.iter().all(|c| c == ""))
        };
        while rows.pop_if(|row| blank(row)).is_some() {}
    }
    Ok(rows)
}

/// The rows of `given`, each as wide as the range.
fn rows_of(given: &Value, width: usize) -> Filled<Vec<Vec<String>>> {
    let rows = given.as_array().map(|rows| {
        let rows = rows.iter().map(|row| {
            let row = row.as_array()?;
            Some(row.iter().map(text_or_none).collect::<Vec<_>>())
        });
        rows.collect::<Option<Vec<_>>>()
    });
    let rows = rows.flatten().ok_or("The value is not a table of rows.")?;
    if let Some(i) = rows.iter().position(|row| row.len() != width) {
        let words = "Row {row} has {count} values; the table has {width} columns.";
        let about = [
            ("row", (i + 1).to_string()),
            ("count", rows[i].len().to_string()),
            ("width", width.to_string()),
        ];
        let about: Vec<(&str, &str)> = about.iter().map(|(k, v)| (*k, v.as_str())).collect();
        return Err(say(words, &about).into());
    }
    if rows.iter().flatten().any(|c| c.starts_with('=')) {
        return Err(NO_FORMULA.into());
    }
    Ok(rows)
}

fn write_range(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let cells = cells(doc, field)?;
    let (height, width) = (cells.height(), cells.width());
    let mut rows = rows_of(given, width)?;
    let count = rows.len().to_string();
    let limit = |key: &str| field.def["rows"][key].as_u64().map(|n| n as usize);
    if grows(field) {
        let max = limit("max").unwrap_or(height).min(height);
        if rows.len() > max {
            let words = "The table takes at most {max} rows; {count} were given.";
            return Err(say(words, &[("max", &max.to_string()), ("count", &count)]).into());
        }
        if let Some(min) = limit("min").filter(|min| rows.len() < *min) {
            let words = "The table needs at least {min} rows; {count} were given.";
            return Err(say(words, &[("min", &min.to_string()), ("count", &count)]).into());
        }
        rows.resize(height, vec![String::new(); width]);
    } else if rows.len() != height {
        let words = "The table has {height} rows; {count} were given.";
        let about = [("height", height.to_string()), ("count", count)];
        let about = about.each_ref().map(|(k, v)| (*k, v.as_str()));
        return Err(say(words, &about).into());
    }
    let at = object("range", &cells.id);
    let inputs = value(doc, &at, "inputs")?;
    let inputs = inputs.as_array().into_iter().flatten();
    let mut inputs = inputs.filter_map(Value::as_array).flatten();
    if inputs.any(|c| c.as_str().is_some_and(|c| c.starts_with('='))) {
        let words = "{id} holds formulas; a template opens constant cells only.";
        return Err(say(words, &[("id", &cells.id)]).into());
    }
    let rows = json!(rows);
    if value(doc, &at, "values")? == rows {
        return Ok(());
    }
    page_follows(doc, &cells)?;
    apply(doc, &[set(&at, "values", rows)]).map_err(refused)
}

// ---------------------------------------------------------------- a chart

/// What tells lists of series apart: the cells they draw.
fn series_key(list: &Value) -> Vec<[String; 2]> {
    let list = list.as_array().into_iter().flatten();
    let cells = |s: &Value, key: &str| text_or_none(&s[key]).replace('$', "");
    list.map(|s| [cells(s, "values"), cells(s, "categories")])
        .collect()
}

fn sources<'a>(field: &Field<'a>) -> Filled<&'a [Value]> {
    let all = need(field, "allowed")?.as_array();
    Ok(all.map_or(&[], Vec::as_slice))
}

fn chart(field: &Field<'_>) -> String {
    object("chart", &text_of(&field.def["chart"]))
}

fn read_chart(doc: &mut DocSession, field: &Field<'_>) -> Filled<Value> {
    let sources = sources(field)?;
    let drawn = value(doc, &chart(field), "series")?;
    if drawn.is_null() {
        return Ok(Value::Null);
    }
    let drawn = series_key(&drawn);
    let source = sources.iter().find(|s| series_key(&s["series"]) == drawn);
    Ok(source.map_or(Value::Null, |s| s["name"].clone()))
}

fn write_chart(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let sources = sources(field)?;
    let named = text_of(given);
    let Some(source) = sources.iter().find(|s| s["name"] == named.as_str()) else {
        let names: Vec<String> = sources.iter().map(|s| text_of(&s["name"])).collect();
        return Err(not_a_choice(&named, &names));
    };
    let at = chart(field);
    // The chart is there.
    value(doc, &at, "kind")?;
    let copy = format!("chart:{}", text_of(&field.def["chart"]));
    for Shown { item, .. } in workbook::shown(doc)?.into_iter().filter(|s| s.what == copy) {
        // Drawing it again replaces its artwork.
        let lacks = match lacks(doc, None, &[Permission::DocumentAddItem])? {
            None => lacks(doc, Some(item.raw_id()), &[Permission::ItemDelete])?,
            lacks => lacks,
        };
        if let Some(lacks) = lacks {
            return Err(format!(
                "The chart is placed on the page and redrawing it replaces its artwork, which \
                 this template does not allow ({}).",
                lacks.name()
            )
            .into());
        }
    }
    let series = source["series"].as_array().into_iter().flatten();
    let series = series.map(|s| {
        let of = |key: &str| text_or_none(&s[key]);
        json!({
            "values": of("values"),
            "categories": of("categories"),
            "name": of("name"),
            "color": of("color"),
        })
    });
    let series: Value = series.collect();
    apply(doc, &[set(&at, "series", series)]).map_err(refused)
}
