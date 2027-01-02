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

//! CSV / TSV import (Wave 4). The delimited text becomes an ordinary XLSX
//! package — one sheet, a `styles.xml` carrying the date and percent formats
//! the typed cells need — which then loads through the normal
//! [`SheetSession::load_xlsx`] path. So an imported CSV saves, edits, lowers
//! and round-trips exactly like a workbook, and nothing downstream needs a
//! CSV special case.
//!
//! Typing is the typed-entry parser every cell entry uses
//! (`sheet_format::entry`, ruling `sheet.edit.typed-entry`), in the language
//! the file shows (`csv_locale`) or the one that was asked for: numbers with
//! the locale's decimal/group separators, percent, currency, fractions,
//! times, dates in ISO `yyyy-mm-dd` or the locale's short date order (en
//! `m/d/yyyy`, de `dd.mm.yyyy`, fr/es/it `dd/mm/yyyy`). A full numeric date
//! renders in that pattern and an ISO date as one, every other implied format
//! is the one typing gives; `TRUE`/`FALSE` booleans; error literals;
//! everything else text. A leading `=` or `'` is part of the text: a CSV is
//! data, without formulas and without the signs typing knows.

use paged_fmt::delimited;
use paged_fmt::text_file::TextFile;
use paged_ooxml::xml::escape_attr as esc;
use sheet_core::{Cell, CellError, CellValue, DateSystem, Locale, SheetModel};
use sheet_format::entry::{parse_entry, EntryCtx, FormatHint};
use sheet_format::locale::locale_data;

use sheet_xlsx::minimal;

use super::csv_file::CsvReadOptions;
use super::csv_locale::FieldLanguage;
use super::{SessionError, SheetSession};

/// The style index of each typed cell kind in the generated `cellXfs`.
const XF_DATE: u32 = 1;
const XF_PERCENT: u32 = 2;
const XF_PERCENT_2: u32 = 3;
/// The first xf of the implied formats a CSV needs beyond the fixed ones,
/// appended only when used, so a CSV without them keeps its exact styles part.
const XF_FIRST_EXTRA: u32 = 4;

/// One typed field.
#[derive(Debug, Clone, PartialEq)]
pub enum Typed {
    Empty,
    Number(f64),
    /// A full numeric date: rendered in the import locale's short date.
    Date(f64),
    Percent(f64, bool),
    /// Any other number the text implies a format for (`$5`, `9:30`,
    /// `15-Jan`, `1 1/4`, `1e3`).
    Formatted(f64, &'static str),
    Bool(bool),
    Error(CellError),
    Text(String),
}

/// Type one field for `locale`: the typed-entry parser every cell entry
/// uses (`sheet_format::entry`, ruling `sheet.edit.typed-entry` — Excel types
/// an opened CSV the way it types a cell), over the field trimmed of
/// surrounding whitespace. A leading `=` or `'` is TEXT (a CSV is data), and
/// an ISO date is shown as one. A date typed without a year lands in the year
/// of `now_serial`.
pub fn type_field(s: &str, language: impl Into<FieldLanguage>, sys: DateSystem) -> Typed {
    type_field_at(s, language.into(), sys, 0.0)
}

/// [`type_field`] with the session clock.
pub fn type_field_at(s: &str, language: FieldLanguage, sys: DateSystem, now_serial: f64) -> Typed {
    let t = s.trim();
    if t.is_empty() {
        return Typed::Empty;
    }
    if t.starts_with(['=', '\'']) {
        return Typed::Text(s.to_string());
    }
    let locale = language.of_field(t);
    let e = parse_entry(t, &EntryCtx::new(locale, sys, now_serial));
    if let (CellValue::Number(n), Some(code)) = (&e.value, iso_format(t)) {
        return Typed::Formatted(*n, code);
    }
    match (e.value, e.hint) {
        (CellValue::Empty, _) => Typed::Empty,
        (CellValue::Bool(b), _) => Typed::Bool(b),
        (CellValue::Error(err), _) => Typed::Error(err),
        (CellValue::Text(_), _) => Typed::Text(s.to_string()),
        // A group-separated number imports in General, as the CSV import
        // always has (a data column keeps its plain numbers); typing it into
        // a cell gives `#,##0`.
        (CellValue::Number(n), None | Some(FormatHint::Thousands { .. })) => Typed::Number(n),
        (CellValue::Number(n), Some(FormatHint::Date)) => Typed::Date(n),
        (CellValue::Number(n), Some(FormatHint::Percent { decimals })) => {
            Typed::Percent(n, decimals)
        }
        (CellValue::Number(n), Some(h)) => Typed::Formatted(n, h.code(locale)),
    }
}

/// The format an ISO date, with or without a time, is written in.
fn iso_format(t: &str) -> Option<&'static str> {
    let shaped = |shape: &str| {
        t.len() == shape.len()
            && t.bytes().zip(shape.bytes()).all(|(c, s)| match s {
                b'0' => c.is_ascii_digit(),
                s => c == s,
            })
    };
    if shaped("0000-00-00") {
        Some("yyyy-mm-dd")
    } else if shaped("0000-00-00 00:00") {
        Some("yyyy-mm-dd hh:mm")
    } else if shaped("0000-00-00 00:00:00") {
        Some("yyyy-mm-dd hh:mm:ss")
    } else {
        None
    }
}

/// The short-date pattern of the dates, its `.` separators escaped as
/// literals, tagged with the LCID of the numbers' language so the workbook's
/// display locale follows the import (sheet-xlsx reads `[$-LCID]`, ruling
/// `sheet.format.locale.locale-from-workbook`).
fn date_code(language: FieldLanguage) -> String {
    let lcid = match language.numbers {
        Locale::EnUs => "",
        Locale::DeDe => "[$-407]",
        Locale::FrFr => "[$-40C]",
        Locale::EsEs => "[$-C0A]",
        Locale::ItIt => "[$-410]",
    };
    let pattern = locale_data(language.dates).short_date.replace('.', "\\.");
    format!("{lcid}{pattern}")
}

impl Typed {
    /// What the cell holds.
    pub(super) fn value(&self) -> CellValue {
        match self {
            Typed::Empty => CellValue::Empty,
            Typed::Number(n) | Typed::Date(n) | Typed::Percent(n, _) | Typed::Formatted(n, _) => {
                CellValue::Number(*n)
            }
            Typed::Bool(b) => CellValue::Bool(*b),
            Typed::Error(e) => CellValue::Error(*e),
            Typed::Text(t) => CellValue::Text(t.as_str().into()),
        }
    }

    /// Whether `cell` holds this, in the number format it gets on import.
    pub(super) fn is_in(&self, cell: &Cell, language: FieldLanguage, model: &SheetModel) -> bool {
        let number = |n: f64, code: &str| {
            cell.value == CellValue::Number(n) && model.styles.num_fmt_of(cell.style) == code
        };
        match self {
            Typed::Empty => cell.value == CellValue::Empty,
            Typed::Number(n) => number(*n, "General"),
            Typed::Date(n) => number(*n, &date_code(language)),
            Typed::Percent(n, false) => number(*n, "0%"),
            Typed::Percent(n, true) => number(*n, "0.00%"),
            Typed::Formatted(n, code) => number(*n, code),
            Typed::Bool(b) => cell.value == CellValue::Bool(*b),
            Typed::Error(e) => cell.value == CellValue::Error(*e),
            Typed::Text(t) => {
                matches!(&cell.value, CellValue::Text(held) if same_text(held, t))
            }
        }
    }
}

/// Whether a cell holds a field's text: XML, which the text went through, has
/// one line end and no control characters.
pub(super) fn same_text(held: &str, field: &str) -> bool {
    fn plain(s: &str) -> impl Iterator<Item = char> + '_ {
        let mut after_cr = false;
        s.chars().filter_map(move |c| {
            let cr = std::mem::replace(&mut after_cr, c == '\r');
            match c {
                '\n' if cr => None,
                '\r' => Some('\n'),
                c => (c >= ' ' || matches!(c, '\t' | '\n')).then_some(c),
            }
        })
    }
    held == field || plain(held).eq(plain(field))
}

/// Build the XLSX package for delimited `text`.
pub fn csv_to_xlsx(text: &str, delim: Option<char>, locale: Locale, sheet_name: &str) -> Vec<u8> {
    csv_to_xlsx_at(text, delim, locale.into(), sheet_name, 0.0)
}

/// [`csv_to_xlsx`] with the session clock (a date without a year).
pub fn csv_to_xlsx_at(
    text: &str,
    delim: Option<char>,
    language: FieldLanguage,
    sheet_name: &str,
    now_serial: f64,
) -> Vec<u8> {
    let delim = delim.unwrap_or_else(|| delimited::separator(text));
    let sys = DateSystem::Date1900;

    // Implied formats beyond the fixed date/percent ones: each distinct code
    // gets a custom numFmt and an xf, appended after the fixed four.
    let mut extra: Vec<&'static str> = Vec::new();
    let mut xf_of = |code: &'static str| -> u32 {
        let i = match extra.iter().position(|e| *e == code) {
            Some(i) => i,
            None => {
                extra.push(code);
                extra.len() - 1
            }
        };
        XF_FIRST_EXTRA + i as u32
    };
    let mut sheet = String::new();
    for (r, rec) in delimited::records(text, delim).enumerate() {
        let mut cells = String::new();
        for (c, field) in rec.iter().enumerate() {
            let a1 = minimal::a1(r as u32, c as u32);
            match type_field_at(field, language, sys, now_serial) {
                Typed::Empty => {}
                Typed::Number(n) => cells.push_str(&format!(r#"<c r="{a1}"><v>{n}</v></c>"#)),
                Typed::Date(n) => {
                    cells.push_str(&format!(r#"<c r="{a1}" s="{XF_DATE}"><v>{n}</v></c>"#))
                }
                Typed::Percent(n, decimals) => {
                    let xf = if decimals { XF_PERCENT_2 } else { XF_PERCENT };
                    cells.push_str(&format!(r#"<c r="{a1}" s="{xf}"><v>{n}</v></c>"#));
                }
                Typed::Formatted(n, code) => {
                    let xf = xf_of(code);
                    cells.push_str(&format!(r#"<c r="{a1}" s="{xf}"><v>{n}</v></c>"#));
                }
                Typed::Bool(b) => {
                    cells.push_str(&format!(r#"<c r="{a1}" t="b"><v>{}</v></c>"#, u8::from(b)))
                }
                Typed::Error(e) => cells.push_str(&format!(
                    r#"<c r="{a1}" t="e"><v>{}</v></c>"#,
                    esc(e.as_str())
                )),
                Typed::Text(t) => cells.push_str(&minimal::inline_str_cell(&a1, None, &t)),
            }
        }
        if !cells.is_empty() {
            sheet.push_str(&format!(r#"<row r="{}">{cells}</row>"#, r + 1));
        }
    }

    let date_code = esc(&date_code(language));
    let mut num_fmts = format!(r#"<numFmt numFmtId="164" formatCode="{date_code}"/>"#);
    let mut extra_xfs = String::new();
    let num_fmt_count = 1 + extra.len();
    for (id, code) in (165..).zip(&extra) {
        let code = esc(code);
        num_fmts.push_str(&format!(r#"<numFmt numFmtId="{id}" formatCode="{code}"/>"#));
        extra_xfs.push_str(&format!(
            r#"<xf numFmtId="{id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>"#
        ));
    }
    let xf_count = XF_FIRST_EXTRA as usize + extra.len();
    let styles = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="{num_fmt_count}">{num_fmts}</numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="{xf_count}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>{extra_xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>"#
    );
    let app = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>paged.sheet</Application></Properties>"#;
    minimal::package(
        sheet_name,
        &styles,
        &format!("<sheetData>{sheet}</sheetData>"),
        Some(app),
    )
}

impl SheetSession {
    /// Import delimited text as a fresh one-sheet workbook. `delimiter` is
    /// `None` to sniff (`,` / `;` / tab / `|`); `locale_tag` is the language
    /// (`"de-DE"`) the numbers and dates are read in, empty for the one the
    /// text shows; `sheet_name` names the sheet (the file's base name; empty
    /// → `Sheet1`).
    pub fn load_csv(
        text: &str,
        delimiter: Option<char>,
        locale_tag: &str,
        sheet_name: &str,
        now_serial: f64,
    ) -> Result<SheetSession, SessionError> {
        let file = TextFile {
            text: text.to_string(),
            ..TextFile::default()
        };
        Self::load_text_file(
            file,
            &CsvReadOptions {
                separator: delimiter,
                locale: (!locale_tag.is_empty()).then_some(locale_tag),
                sheet_name,
                now_serial,
                ..CsvReadOptions::default()
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn types_by_locale() {
        let de = Locale::DeDe;
        let sys = DateSystem::Date1900;
        assert_eq!(type_field("1.234,5", de, sys), Typed::Number(1234.5));
        assert_eq!(
            type_field("1,234.5", Locale::EnUs, sys),
            Typed::Number(1234.5)
        );
        assert_eq!(type_field("04.10.2026", de, sys), Typed::Date(46299.0));
        assert_eq!(
            type_field("10/4/2026", Locale::EnUs, sys),
            Typed::Date(46299.0)
        );
        let iso = Typed::Formatted(46299.0, "yyyy-mm-dd");
        assert_eq!(type_field("2026-10-04", de, sys), iso);
        assert_eq!(type_field("12,5%", de, sys), Typed::Percent(0.125, true));
        assert_eq!(type_field("=1+1", de, sys), Typed::Text("=1+1".into()));
        assert_eq!(type_field("'s", de, sys), Typed::Text("'s".into()));
        assert!(same_text("a\nb\nc", "a\r\nb\rc\u{1}") && !same_text("a b", "a\nb"));
        assert_eq!(type_field("true", de, sys), Typed::Bool(true));
        assert_eq!(
            type_field("Q1 2026", de, sys),
            Typed::Text("Q1 2026".into())
        );
    }
}
