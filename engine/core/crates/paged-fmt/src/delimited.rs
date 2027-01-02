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

//! Delimited text (CSV, TSV, a spreadsheet's clipboard) as records of
//! fields, RFC 4180: a field in quotes holds separators and line ends, two
//! quotes in it are one, and a record ends at CRLF, LF or CR. What a reader
//! makes of a record is its own business: a sheet types it into cells, a
//! data source into columns, a data merge refuses what the others mend.
//!
//! The TypeScript side is `delimitedRows` of `platform/shared/helpers`; both
//! read the cases of its `test/delimited.json`.

use std::borrow::Cow;

/// One record. A line with nothing on it is a record without fields.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Record {
    text: String,
    ends: Vec<usize>,
}

impl Record {
    pub fn len(&self) -> usize {
        self.ends.len()
    }

    /// Whether the line held nothing at all.
    pub fn is_empty(&self) -> bool {
        self.ends.is_empty()
    }

    pub fn get(&self, field: usize) -> Option<&str> {
        let end = *self.ends.get(field)?;
        let start = field.checked_sub(1).map_or(0, |i| self.ends[i]);
        Some(&self.text[start..end])
    }

    pub fn iter(&self) -> impl Iterator<Item = &str> + '_ {
        (0..self.len()).filter_map(|i| self.get(i))
    }
}

/// One line of a text as the text has it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line<'a> {
    /// Its fields, quotes and all; none for a line with nothing on it.
    pub fields: Vec<&'a str>,
    /// What ends it: `"\r\n"`, `"\n"`, `"\r"`, or nothing at the text's end.
    pub end: &'a str,
}

/// The lines of a text, in order.
#[derive(Debug, Clone)]
pub struct Lines<'a> {
    rest: &'a str,
    separator: char,
    unclosed: bool,
}

/// The lines of `text`, whose fields `separator` parts. A byte-order mark at
/// its start is no part of the first field.
pub fn lines(text: &str, separator: char) -> Lines<'_> {
    Lines {
        rest: text.strip_prefix('\u{feff}').unwrap_or(text),
        separator,
        unclosed: false,
    }
}

/// Where the quote that closes a field stands in `inner`, what follows its
/// opening quote. Two quotes are one of the text.
fn closing(inner: &str) -> Option<usize> {
    let mut at = 0;
    loop {
        at += inner[at..].find('"')?;
        if !inner[at + 1..].starts_with('"') {
            return Some(at);
        }
        at += 2;
    }
}

/// What a field holds: [`Line::fields`] without its quotes.
pub fn unquoted(field: &str) -> Cow<'_, str> {
    let Some(inner) = field.strip_prefix('"') else {
        return field.into();
    };
    let (quoted, after) = match closing(inner) {
        Some(end) => (&inner[..end], &inner[end + 1..]),
        None => (inner, ""),
    };
    if after.is_empty() && !quoted.contains('"') {
        return quoted.into();
    }
    (quoted.replace("\"\"", "\"") + after).into()
}

impl<'a> Lines<'a> {
    /// Whether the last line read opened a quoted field that never closes:
    /// the field is then the rest of the text.
    pub fn unclosed(&self) -> bool {
        self.unclosed
    }

    /// Read the next line's fields and answer its end.
    fn read(&mut self, fields: &mut Vec<&'a str>) -> Option<&'a str> {
        fields.clear();
        if self.rest.is_empty() {
            return None;
        }
        let ends = |c: char| c == '\r' || c == '\n';
        if !self.rest.starts_with(ends) {
            loop {
                let quoted = match self.rest.strip_prefix('"').map(closing) {
                    None => 0,
                    Some(Some(end)) => end + 2,
                    Some(None) => {
                        self.unclosed = true;
                        self.rest.len()
                    }
                };
                let stop = |c: char| c == self.separator || ends(c);
                let end = self.rest[quoted..].find(stop);
                let (field, rest) = self
                    .rest
                    .split_at(end.map_or(self.rest.len(), |i| quoted + i));
                fields.push(field);
                self.rest = rest;
                match rest.strip_prefix(self.separator) {
                    Some(rest) => self.rest = rest,
                    None => break,
                }
            }
        }
        let end = if self.rest.starts_with("\r\n") {
            2
        } else {
            usize::from(self.rest.starts_with(ends))
        };
        let (end, rest) = self.rest.split_at(end);
        self.rest = rest;
        Some(end)
    }
}

impl<'a> Iterator for Lines<'a> {
    type Item = Line<'a>;

    fn next(&mut self) -> Option<Line<'a>> {
        let mut fields = Vec::new();
        let end = self.read(&mut fields)?;
        Some(Line { fields, end })
    }
}

/// The records of a text, in order.
#[derive(Debug, Clone)]
pub struct Records<'a> {
    lines: Lines<'a>,
    fields: Vec<&'a str>,
}

/// The records of `text`, whose fields `separator` parts. A byte-order mark
/// at its start is no part of the first field.
pub fn records(text: &str, separator: char) -> Records<'_> {
    Records {
        lines: lines(text, separator),
        fields: Vec::new(),
    }
}

impl Records<'_> {
    /// [`Lines::unclosed`], of the last record read.
    pub fn unclosed(&self) -> bool {
        self.lines.unclosed
    }
}

impl Iterator for Records<'_> {
    type Item = Record;

    fn next(&mut self) -> Option<Record> {
        self.lines.read(&mut self.fields)?;
        let mut record = Record::default();
        for field in &self.fields {
            record.text.push_str(&unquoted(field));
            record.ends.push(record.text.len());
        }
        Some(record)
    }
}

/// The separator of a text that does not say: of `,`, `;`, tab and `|`, the
/// one that parts its first lines into the same number of fields, the most
/// fields winning; commas that all stand between digits are decimal ones
/// where another sign parts the lines. Where the lines differ in length (a
/// title stands above the table), the one the first line has most of, or the
/// longest line, among those that half of the lines have; else the comma.
pub fn separator(text: &str) -> char {
    let decimal = text.lines().take(20).all(|line| {
        let signs = line.as_bytes();
        let digit = |i: usize| signs.get(i).is_some_and(u8::is_ascii_digit);
        let mut commas = (0..signs.len()).filter(|&i| signs[i] == b',');
        commas.all(|i| i > 0 && digit(i - 1) && digit(i + 1))
    });
    let sample = |separator| {
        let lines = records(text, separator).filter(|r| !r.is_empty());
        lines.take(20).map(|r| r.len()).collect::<Vec<_>>()
    };
    let (mut even, mut most) = ((',', 1), (',', (1, 1)));
    for candidate in [',', ';', '\t', '|'] {
        let fields = sample(candidate);
        let Some(&first) = fields.first() else {
            continue;
        };
        // At least 4 of 5 lines have the first one's fields (a short last
        // line or a stray one does not decide against it; in a sample of a
        // few lines, all but one).
        let agree = fields.iter().filter(|&&n| n == first).count();
        let agrees = agree * 5 >= fields.len() * 4 || agree + 1 >= fields.len();
        let better = first > even.1 || (first > 1 && even.0 == ',' && decimal);
        if better && agrees {
            even = (candidate, first);
        }
        let parted = fields.iter().filter(|&&n| n > 1).count();
        let wide = (first, fields.iter().copied().max().unwrap_or(first));
        if wide > most.1 && parted * 2 >= fields.len() {
            most = (candidate, wide);
        }
    }
    if even.1 > 1 {
        even.0
    } else {
        most.0
    }
}
