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

//! A delimited text file (CSV, TSV) as the file it is (sheet ADR 521): read
//! from its bytes, and written back in its own form. The workbook beside it
//! holds values; what the values do not say of the file is kept here: the
//! encoding, the separator, the line ends, the quotes, and the text of every
//! field that a cell would show otherwise (`00123`, `1.50`, a number of 20
//! digits). A field nobody changed is written with its own text. What was
//! entered over one is written as its cell shows it, but for a number with
//! more digits than a cell holds, which keeps the text it was entered with.

use std::borrow::Cow;
use std::collections::BTreeMap;

use paged_fmt::delimited::{self, unquoted, Line};
use paged_fmt::text_file::{self, Encoding, TextFile};
use serde::{Deserialize, Serialize};
use sheet_chart::native::{LossEntry, LossSeverity};
use sheet_core::{Cell, CellValue, Locale, SheetId, SheetModel};
use sheet_format::locale::locale_data;
use sheet_format::{format_general, FormatCache, FormatCtx};
use sheet_parser::{edit_is_rows, shift_index, Edit};

use super::csv::{csv_to_xlsx_at, same_text, type_field_at, Typed};
use super::csv_locale::{self, locale_from_tag, FieldLanguage};
use super::files::CsvExportOptions;
use super::{cell_display, value_input_text, SessionError, SheetSession};

/// How a delimited file is to be read.
#[derive(Debug, Clone, Copy, Default)]
pub struct CsvReadOptions<'a> {
    /// What separates its fields; `None` for what the text shows.
    pub separator: Option<char>,
    /// The language its numbers and dates are in (`"de-DE"`); `None` for the
    /// one the file shows.
    pub locale: Option<&'a str>,
    /// The language of who opens it, for what the file does not show.
    pub reader: Option<&'a str>,
    /// The sheet's name, the file's own without its ending.
    pub sheet_name: &'a str,
    pub now_serial: f64,
}

/// Characters the file's own encoding does not have, each an item of the
/// entry: the file is written in UTF-8.
pub const LOSS_ENCODING: &str = "csv.encoding";
/// Characters of the file that could not be read, counted.
pub const LOSS_UNREADABLE: &str = "csv.unreadable";

/// Texts that moved with their cells, line by line: line `first + order[i]`
/// went to line `first + i`, in the positions `from..=to` across.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextMoves {
    pub sheet: u16,
    /// The lines are columns.
    pub columns: bool,
    pub first: u32,
    pub from: u32,
    pub to: u32,
    pub order: Vec<u32>,
}

/// Which fields of a file are in quotes that need none.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Quotes {
    text: bool,
    numbers: bool,
    empty: bool,
}

/// The text of a field beside its cell.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct FieldText {
    /// What the file holds there, quotes and all.
    #[serde(skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    /// What was entered over it: the text of a number longer than its cell
    /// holds, else nothing, and the field is what the cell shows.
    #[serde(skip_serializing_if = "Option::is_none")]
    entered: Option<String>,
}

impl FieldText {
    fn of_file(field: &str) -> Self {
        FieldText {
            file: Some(field.into()),
            entered: None,
        }
    }

    /// The text to write, if the cell does not say it all.
    fn text(&self) -> Option<Cow<'_, str>> {
        match (&self.entered, &self.file) {
            (Some(text), _) => (!text.is_empty()).then_some(Cow::Borrowed(text)),
            (None, file) => file.as_deref().map(unquoted),
        }
    }
}

/// Whether `text`, which reads as `read`, is a number with digits its cell
/// does not hold: those after the fifteenth.
fn is_longer(text: &str, read: &Typed) -> bool {
    let digits = text.chars().take_while(|c| !matches!(c, 'e' | 'E'));
    let digits = digits
        .filter(char::is_ascii_digit)
        .skip_while(|c| *c == '0');
    matches!(read.value(), CellValue::Number(_))
        && !text.contains(':')
        && digits.skip(15).any(|c| c != '0')
}

/// What a line of the file has of its own.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Row {
    /// How many fields, when not as many as the file's other lines.
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<u32>,
    /// What ends it, when not what ends the others.
    #[serde(skip_serializing_if = "Option::is_none")]
    end: Option<String>,
    /// It is in the file with nothing in it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    empty: bool,
    /// The fields that the writer would write otherwise.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    texts: BTreeMap<u32, FieldText>,
}

impl Row {
    fn is_like_the_others(&self) -> bool {
        self.fields.is_none() && self.end.is_none() && !self.empty && self.texts.is_empty()
    }
}

/// The form of the file a workbook was read from.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct CsvSource {
    /// The sheet that holds it; `None` once that one is deleted.
    sheet: Option<SheetId>,
    encoding: Encoding,
    mark: bool,
    /// How many of its characters could not be read.
    unreadable: u32,
    separator: char,
    /// Its name says the separator (the tab of a `.tsv`), not the text.
    named: bool,
    /// The line end of its lines, and whether the last one has one.
    end: String,
    ended: bool,
    quotes: Quotes,
    /// The language its numbers and its dates were read in, as tags, and the
    /// day it was read.
    numbers: String,
    dates: String,
    now: f64,
    /// How many fields its lines have.
    fields: u32,
    rows: BTreeMap<u32, Row>,
}

/// How many fields a line of `fields` has once columns came or went.
fn fields_after(fields: u32, edit: &Edit) -> u32 {
    match *edit {
        Edit::InsertCols { at, n, .. } if at < fields => fields.saturating_add(n),
        Edit::DeleteCols { at, n, .. } => fields - (fields.min(at + n) - fields.min(at)),
        _ => fields,
    }
}

/// The index of the most votes, the first of equals.
fn most<const N: usize>(votes: [u32; N]) -> usize {
    (0..N).rev().max_by_key(|&i| votes[i]).unwrap_or(0)
}

/// Whether a field needs quotes to be read as one.
fn needs_quotes(text: &str, separator: char) -> bool {
    text.contains([separator, '"', '\r', '\n'])
}

fn write_field(text: &str, quoted: bool, out: &mut String) {
    if quoted {
        out.push('"');
        out.push_str(&text.replace('"', "\"\""));
        out.push('"');
    } else {
        out.push_str(text);
    }
}

impl Quotes {
    /// Whether a field of this sort is in quotes without needing them.
    fn of(self, cell: Option<&Cell>) -> bool {
        match cell.map(|c| &c.value) {
            None | Some(CellValue::Empty) => self.empty,
            Some(CellValue::Text(_)) => self.text,
            Some(_) => self.numbers,
        }
    }
}

/// What the cells of a model show in the language of a file.
struct Shown<'a> {
    model: &'a SheetModel,
    sheet: SheetId,
    cache: FormatCache,
    ctx: FormatCtx,
}

impl<'a> Shown<'a> {
    fn new(model: &'a SheetModel, sheet: SheetId, locale: Locale) -> Self {
        Shown {
            model,
            sheet,
            cache: FormatCache::default(),
            ctx: FormatCtx::new(model.calc.date_system, locale),
        }
    }

    fn cell(&self, row: u32, col: u32) -> Option<&'a Cell> {
        self.model.sheet(self.sheet)?.cell(row, col)
    }

    fn text(&mut self, row: u32, col: u32) -> String {
        match self.cell(row, col) {
            // A cell shows eleven characters of a plain number, and a decimal
            // point in every language: the file gets every digit, and its sign.
            Some(cell)
                if matches!(cell.value, CellValue::Number(_))
                    && self.model.styles.num_fmt_of(cell.style) == "General" =>
            {
                format_general(&cell.value).replace('.', locale_data(self.ctx.locale).decimal)
            }
            _ => cell_display(self.model, self.sheet, row, col, &mut self.cache, &self.ctx),
        }
    }
}

impl CsvSource {
    /// The form of `file`, whose text was read into the first sheet of
    /// `model`.
    fn of(
        model: &SheetModel,
        file: &TextFile,
        separator: char,
        language: FieldLanguage,
        opts: &CsvReadOptions,
    ) -> Self {
        let mut shown = Shown::new(model, 0, language.numbers);
        let lines = || delimited::lines(&file.text, separator);

        const ENDS: [&str; 3] = ["\r\n", "\n", "\r"];
        let mut ends = [0; 3];
        let mut widths: BTreeMap<u32, u32> = BTreeMap::new();
        // Of text, of numbers, of nothing: without quotes and with.
        let mut quoted = [[0; 2]; 3];
        let mut ended = true;
        for (row, line) in lines().enumerate() {
            match ENDS.iter().position(|e| *e == line.end) {
                Some(i) => ends[i] += 1,
                None => ended = false,
            }
            *widths.entry(line.fields.len() as u32).or_default() += 1;
            for (col, field) in line.fields.iter().enumerate() {
                let text = unquoted(field);
                if needs_quotes(&text, separator) {
                    continue;
                }
                let sort = match shown.cell(row as u32, col as u32).map(|c| &c.value) {
                    None | Some(CellValue::Empty) => 2,
                    Some(CellValue::Text(_)) => 0,
                    Some(_) => 1,
                };
                quoted[sort][usize::from(field.starts_with('"'))] += 1;
            }
        }
        let [text, numbers, empty] = quoted.map(|votes| most(votes) == 1);
        let mut source = CsvSource {
            sheet: Some(0),
            encoding: file.encoding,
            mark: file.mark,
            unreadable: file.unreadable,
            separator,
            named: opts.separator.is_some(),
            end: ENDS[most(ends)].into(),
            ended,
            quotes: Quotes {
                text,
                numbers,
                empty,
            },
            numbers: tag_of(language.numbers).into(),
            dates: tag_of(language.dates).into(),
            now: opts.now_serial,
            fields: widths
                .iter()
                .max_by_key(|(_, lines)| **lines)
                .map_or(0, |(fields, _)| *fields),
            rows: BTreeMap::new(),
        };
        let mut lines = lines();
        let mut r = 0;
        while let Some(line) = lines.next() {
            let mut row = source.row(r, &line, &mut shown);
            if let (true, Some(open)) = (lines.unclosed(), line.fields.last()) {
                // Its quote is closed, or a later line would be read into it.
                let mut closed = String::new();
                write_field(&unquoted(open), true, &mut closed);
                let last = line.fields.len() as u32 - 1;
                row.texts.insert(last, FieldText::of_file(&closed));
            }
            if !row.is_like_the_others() {
                source.rows.insert(r, row);
            }
            r += 1;
        }
        source
    }

    /// What line `r` has of its own.
    fn row(&self, r: u32, line: &Line, shown: &mut Shown) -> Row {
        let fields = line.fields.len() as u32;
        let mut texts = BTreeMap::new();
        let mut empty = true;
        for (c, field) in line.fields.iter().enumerate() {
            let c = c as u32;
            let cell = shown.cell(r, c);
            let filled = cell.is_some_and(|c| c.value != CellValue::Empty);
            empty &= !filled;
            let mut own = String::new();
            let text = if filled {
                shown.text(r, c)
            } else {
                String::new()
            };
            let quoted = needs_quotes(&text, self.separator) || self.quotes.of(cell);
            write_field(&text, quoted, &mut own);
            if own != *field {
                texts.insert(c, FieldText::of_file(field));
            }
        }
        Row {
            fields: (fields != self.fields).then_some(fields),
            end: (!line.end.is_empty() && line.end != self.end).then(|| line.end.into()),
            empty,
            texts,
        }
    }

    fn language(&self) -> FieldLanguage {
        FieldLanguage {
            numbers: locale_from_tag(&self.numbers),
            dates: locale_from_tag(&self.dates),
        }
    }

    fn read(&self, text: &str, model: &SheetModel) -> Typed {
        type_field_at(text, self.language(), model.calc.date_system, self.now)
    }

    /// The text of a field, when its cell still holds what was read from it:
    /// the value, with the number format it got. A number longer than its
    /// cell holds keeps its text in every format.
    fn own<'t>(
        &self,
        field: &'t FieldText,
        cell: Option<&Cell>,
        model: &SheetModel,
    ) -> Option<Cow<'t, str>> {
        let text = field.text()?;
        let read = self.read(&text, model);
        let same = match cell {
            None => read == Typed::Empty,
            Some(cell) => {
                cell.formula.is_none()
                    && (read.is_in(cell, self.language(), model)
                        || is_longer(&text, &read) && cell.value == read.value())
            }
        };
        same.then_some(text)
    }

    /// The input of a cell that holds a number longer than it can show.
    pub(super) fn long_input(
        &self,
        (sheet, row, col): (SheetId, u32, u32),
        model: &SheetModel,
    ) -> Option<String> {
        if self.sheet != Some(sheet) {
            return None;
        }
        let cell = model.sheet(sheet)?.cell(row, col);
        let text = self.own(self.rows.get(&row)?.texts.get(&col)?, cell, model)?;
        is_longer(&text, &self.read(&text, model)).then(|| text.trim().to_string())
    }

    /// `input` was entered in a cell. Its field is then what the cell shows,
    /// unless a cell cannot hold the number; the input the cell was read with
    /// (undo enters it) gives the field its own text again.
    pub(super) fn entered(
        &mut self,
        (sheet, row, col): (SheetId, u32, u32),
        input: &str,
        model: &SheetModel,
    ) {
        if self.sheet != Some(sheet) {
            return;
        }
        let field = self.rows.get(&row).and_then(|r| r.texts.get(&col));
        let file = field.and_then(|field| field.file.clone());
        let read_with = file.as_deref().map(|field| {
            let text = unquoted(field);
            let read = self.read(&text, model);
            match is_longer(&text, &read) {
                true => text.trim().to_string(),
                false => value_input_text(&read.value(), model),
            }
        });
        let long = is_longer(input, &self.read(input, model)).then(|| input.trim().to_string());
        let entered = match read_with {
            Some(was) if same_text(input, &was) => None,
            Some(_) => Some(long.unwrap_or_default()),
            None => long,
        };
        if file.is_some() || entered.is_some() {
            let row = self.rows.entry(row).or_default();
            row.texts.insert(col, FieldText { file, entered });
        } else if let Some(row) = self.rows.get_mut(&row) {
            row.texts.remove(&col);
        }
    }

    /// Follow rows and columns that were inserted or deleted on its sheet.
    pub(super) fn shift(&mut self, sheet: SheetId, edit: &Edit) {
        if self.sheet != Some(sheet) {
            return;
        }
        if edit_is_rows(edit) {
            self.rows = std::mem::take(&mut self.rows)
                .into_iter()
                .filter_map(|(r, row)| Some((shift_index(edit, r)?, row)))
                .collect();
            return;
        }
        self.fields = fields_after(self.fields, edit);
        for row in self.rows.values_mut() {
            row.fields = row.fields.map(|fields| fields_after(fields, edit));
            row.texts = std::mem::take(&mut row.texts)
                .into_iter()
                .filter_map(|(c, text)| Some((shift_index(edit, c)?, text)))
                .collect();
        }
    }

    /// Follow the sheets: `now` says which one a sheet has become.
    pub(super) fn follow(&mut self, now: &BTreeMap<SheetId, SheetId>) {
        self.sheet = self.sheet.and_then(|s| now.get(&s).copied());
    }

    /// Move the texts as `moves` says, or `back` again.
    fn carry(&mut self, moves: &TextMoves, back: bool) {
        let places = moves.order.iter().enumerate().map(|(to, &from)| {
            let (to, from) = (moves.first + to as u32, moves.first + from);
            if back {
                (to, from)
            } else {
                (from, to)
            }
        });
        let places: BTreeMap<u32, u32> = places.collect();
        let across = moves.from..=moves.to;
        if moves.columns {
            for (_, row) in self.rows.range_mut(across) {
                row.texts = std::mem::take(&mut row.texts)
                    .into_iter()
                    .map(|(c, text)| (places.get(&c).copied().unwrap_or(c), text))
                    .collect();
            }
            return;
        }
        let mut carried = Vec::new();
        for (&from, &to) in &places {
            let Some(row) = self.rows.get_mut(&from) else {
                continue;
            };
            let (moving, staying) = std::mem::take(&mut row.texts)
                .into_iter()
                .partition(|(c, _)| across.contains(c));
            row.texts = staying;
            let moving: BTreeMap<u32, FieldText> = moving;
            if !moving.is_empty() {
                carried.push((to, moving));
            }
        }
        for (to, texts) in carried {
            self.rows.entry(to).or_default().texts.extend(texts);
        }
    }

    /// The sheet as the text of such a file, its fields parted by
    /// `separator`.
    fn text(&self, model: &SheetModel, sheet: SheetId, separator: char) -> String {
        let mut shown = Shown::new(model, sheet, self.language().numbers);
        let none = BTreeMap::new();
        let its_own = self.sheet == Some(sheet);
        let rows = if its_own { &self.rows } else { &none };

        // How many fields each row fills.
        let mut filled: BTreeMap<u32, u32> = BTreeMap::new();
        for (&(r, c), cell) in model.sheet(sheet).iter().flat_map(|ws| ws.iter_cells()) {
            if cell.value != CellValue::Empty {
                let fields = filled.entry(r).or_default();
                *fields = (*fields).max(c + 1);
            }
        }
        // The lines that had as many fields as the others still do.
        let alike = |r: &u32| rows.get(r).is_none_or(|row| row.fields.is_none());
        let wide = filled.iter().filter(|(r, _)| alike(r)).map(|(_, n)| *n);
        let fields = wide.max().unwrap_or(0);
        let fields = if its_own {
            fields.max(self.fields)
        } else {
            fields
        };
        let empty = rows.iter().rev().find(|(_, row)| row.empty);
        let last = filled.keys().next_back().max(empty.map(|(r, _)| r));

        let mut out = String::new();
        for r in 0..last.map_or(0, |r| r + 1) {
            let row = rows.get(&r);
            let own = row.and_then(|row| row.fields).unwrap_or(fields);
            for c in 0..own.max(filled.get(&r).copied().unwrap_or(0)) {
                if c > 0 {
                    out.push(separator);
                }
                let cell = shown.cell(r, c);
                let field = row.and_then(|row| row.texts.get(&c));
                let own = field.and_then(|field| Some((field, self.own(field, cell, model)?)));
                let text = match own {
                    Some((FieldText { entered, file }, text)) => {
                        let file = file.as_ref().filter(|_| separator == self.separator);
                        if let (None, Some(field)) = (entered, file) {
                            out.push_str(field);
                            continue;
                        }
                        text
                    }
                    None => shown.text(r, c).into(),
                };
                let quoted = needs_quotes(&text, separator) || self.quotes.of(cell);
                write_field(&text, quoted, &mut out);
            }
            if Some(&r) != last || self.ended {
                out.push_str(row.and_then(|row| row.end.as_ref()).unwrap_or(&self.end));
            }
        }
        if out.is_empty() {
            // A sheet without anything is a line without anything: no file
            // is written empty.
            out.push_str(&self.end);
        }
        out
    }

    /// What separates the fields of such a file as `ext`: its own separator,
    /// but for the tab a `.tsv` has and a `.csv` made of one has not.
    fn separator_as(&self, ext: &str) -> char {
        match (ext, self.separator) {
            ("tsv", _) => '\t',
            (_, '\t') if self.named => match self.language().numbers {
                Locale::EnUs => ',',
                _ => ';',
            },
            (_, own) => own,
        }
    }

    /// The sheet as the bytes of such a file, in UTF-8 where its own
    /// encoding does not have every character.
    fn bytes(&self, model: &SheetModel, sheet: SheetId, ext: &str) -> Written {
        let text = self.text(model, sheet, self.separator_as(ext));
        let mut losses = Vec::new();
        let bytes = text_file::encode(&text, self.encoding, self.mark).unwrap_or_else(|missing| {
            let name = self.encoding.name();
            let all = missing.chars().map(String::from).collect::<Vec<_>>();
            losses.push(LossEntry {
                count: all.len(),
                items: all,
                ..LossEntry::new(
                    LOSS_ENCODING,
                    LossSeverity::Approximated,
                    format!("{name} does not have them: the file is written in UTF-8"),
                )
            });
            // With the mark: who read the file as it was reads it again.
            [text_file::UTF8_MARK, text.as_bytes()].concat()
        });
        let unreadable = match self.unreadable {
            0 => 0,
            _ => text.matches(char::REPLACEMENT_CHARACTER).count(),
        };
        if unreadable > 0 {
            losses.push(LossEntry::counted(LOSS_UNREADABLE, unreadable));
        }
        Written { bytes, losses }
    }
}

/// A delimited file to write, and what it loses.
struct Written {
    bytes: Vec<u8>,
    losses: Vec<LossEntry>,
}

impl SheetSession {
    /// Read a delimited text file as a fresh workbook of one sheet. Its
    /// encoding is found in its bytes, the separator and the language of its
    /// numbers in its text, where `opts` does not say them.
    pub fn load_delimited(
        bytes: &[u8],
        opts: &CsvReadOptions,
    ) -> Result<SheetSession, SessionError> {
        Self::load_text_file(text_file::decode(bytes), opts)
    }

    pub(super) fn load_text_file(
        mut file: TextFile,
        opts: &CsvReadOptions,
    ) -> Result<SheetSession, SessionError> {
        if let Some(text) = file.text.strip_prefix('\u{feff}') {
            file.text = text.to_string();
            file.mark = true;
        }
        let separator = opts
            .separator
            .unwrap_or_else(|| delimited::separator(&file.text));
        let language = match opts.locale {
            Some(tag) => FieldLanguage::of_tag(tag),
            None => csv_locale::of_text(&file.text, separator, opts.reader),
        };
        let name: String = opts
            .sheet_name
            .chars()
            .filter(|c| !matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
            .take(31)
            .collect();
        let name = name.trim_matches('\'');
        let name = if name.is_empty() { "Sheet1" } else { name };
        let bytes = csv_to_xlsx_at(&file.text, Some(separator), language, name, opts.now_serial);
        let mut s = SheetSession::load_xlsx_at(&bytes, opts.now_serial)?;
        // The typed values are the user's import: the workbook is unsaved.
        s.structure_changed = true;
        let source = CsvSource::of(s.engine().model(), &file, separator, language, opts);
        s.csv = Some(Box::new(source));
        Ok(s)
    }

    /// `sheet` as a delimited text file, `"csv"` or `"tsv"`: in the form of
    /// the file the workbook was read from, with the text of every field
    /// nobody changed; of another workbook as [`Self::export_csv`] writes it,
    /// with a byte-order mark and `separator` in a `.csv`.
    pub fn save_delimited(
        &self,
        ext: &str,
        sheet: u16,
        separator: &str,
    ) -> Result<Vec<u8>, SessionError> {
        if !matches!(ext, "csv" | "tsv") {
            return Err(SessionError(format!("unknown file format {ext:?}")));
        }
        self.validate_sheet(sheet)?;
        if let Some(source) = &self.csv {
            return Ok(source.bytes(self.engine().model(), sheet, ext).bytes);
        }
        let separator = if ext == "tsv" { "\t" } else { separator };
        let text = self.export_csv(
            sheet,
            &CsvExportOptions {
                delimiter: separator.into(),
                bom: true,
                ..CsvExportOptions::default()
            },
        )?;
        Ok(text.into_bytes())
    }

    /// What the file's own encoding costs a save as `ext`: the characters it
    /// has not, and how many could not be read and are written as U+FFFD.
    pub(super) fn text_losses(&self, ext: &str, sheet: SheetId) -> Vec<LossEntry> {
        let whole = |s: &CsvSource| s.encoding != Encoding::Windows1252 && s.unreadable == 0;
        match &self.csv {
            Some(source) if !whole(source) => {
                source.bytes(self.engine().model(), sheet, ext).losses
            }
            _ => Vec::new(),
        }
    }

    /// Inputs were entered: what that says of the fields of a CSV file.
    pub(super) fn csv_entered<'i>(
        &mut self,
        inputs: impl IntoIterator<Item = ((SheetId, u32, u32), &'i str)>,
    ) {
        let Some(mut source) = self.csv.take() else {
            return;
        };
        for (at, input) in inputs {
            source.entered(at, input, self.engine().model());
        }
        self.csv = Some(source);
    }

    /// The form of the delimited file the workbook was read from, as JSON
    /// text, for a step that puts the whole workbook back; `None` for a
    /// workbook of another origin.
    pub fn delimited_source(&self) -> Option<String> {
        serde_json::to_string(self.csv.as_ref()?).ok()
    }

    /// Put back what [`Self::delimited_source`] gave, after the workbook it
    /// belongs to was read again.
    pub fn set_delimited_source(&mut self, source: &str) -> Result<(), SessionError> {
        let source = serde_json::from_str(source);
        self.csv = Some(source.map_err(|e| SessionError(format!("the file's form: {e}")))?);
        Ok(())
    }

    /// Carry the file's texts along with lines that moved, `back` to undo it.
    pub fn move_texts(&mut self, moves: &TextMoves, back: bool) {
        if let Some(source) = &mut self.csv {
            if source.sheet == Some(moves.sheet) {
                source.carry(moves, back);
            }
        }
    }
}

/// The tag [`locale_from_tag`] reads as `locale`.
fn tag_of(locale: Locale) -> &'static str {
    match locale {
        Locale::EnUs => "en-US",
        Locale::DeDe => "de-DE",
        Locale::FrFr => "fr-FR",
        Locale::EsEs => "es-ES",
        Locale::ItIt => "it-IT",
    }
}
