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

/// The records of a text, in order.
#[derive(Debug, Clone)]
pub struct Records<'a> {
    rest: &'a str,
    separator: char,
    unclosed: bool,
}

/// The records of `text`, whose fields `separator` parts. A byte-order mark
/// at its start is no part of the first field.
pub fn records(text: &str, separator: char) -> Records<'_> {
    Records {
        rest: text.strip_prefix('\u{feff}').unwrap_or(text),
        separator,
        unclosed: false,
    }
}

impl Records<'_> {
    /// Whether the last record read opened a quoted field that never closes:
    /// the field is then the rest of the text.
    pub fn unclosed(&self) -> bool {
        self.unclosed
    }

    /// The quoted part of a field whose opening quote was read.
    fn quoted(&mut self, into: &mut String) {
        loop {
            let Some(i) = self.rest.find('"') else {
                into.push_str(self.rest);
                self.rest = "";
                self.unclosed = true;
                return;
            };
            into.push_str(&self.rest[..i]);
            self.rest = &self.rest[i + 1..];
            match self.rest.strip_prefix('"') {
                Some(rest) => {
                    into.push('"');
                    self.rest = rest;
                }
                None => return,
            }
        }
    }
}

impl Iterator for Records<'_> {
    type Item = Record;

    fn next(&mut self) -> Option<Record> {
        if self.rest.is_empty() {
            return None;
        }
        let mut record = Record::default();
        let ends = |c: char| c == '\r' || c == '\n';
        if !self.rest.starts_with(ends) {
            loop {
                if let Some(rest) = self.rest.strip_prefix('"') {
                    self.rest = rest;
                    self.quoted(&mut record.text);
                }
                let stop = |c: char| c == self.separator || ends(c);
                let end = self.rest.find(stop).unwrap_or(self.rest.len());
                record.text.push_str(&self.rest[..end]);
                record.ends.push(record.text.len());
                self.rest = &self.rest[end..];
                match self.rest.strip_prefix(self.separator) {
                    Some(rest) => self.rest = rest,
                    None => break,
                }
            }
        }
        let ended = self.rest.strip_prefix("\r\n");
        let ended = ended.or_else(|| self.rest.strip_prefix(ends));
        self.rest = ended.unwrap_or(self.rest);
        Some(record)
    }
}

/// The separator of a text that does not say: of `,`, `;`, tab and `|`, the
/// one that parts its first lines into the same number of fields, the most
/// fields winning. Where the lines differ in length, the one the first line
/// has most of among those that half of the lines have; else the comma.
pub fn separator(text: &str) -> char {
    let sample = |separator| {
        let lines = records(text, separator).filter(|r| !r.is_empty());
        lines.take(20).map(|r| r.len()).collect::<Vec<_>>()
    };
    let (mut even, mut most) = ((',', 1), (',', 1));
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
        if first > even.1 && agrees {
            even = (candidate, first);
        }
        let parted = fields.iter().filter(|&&n| n > 1).count();
        if first > most.1 && parted * 2 >= fields.len() {
            most = (candidate, first);
        }
    }
    if even.1 > 1 {
        even.0
    } else {
        most.0
    }
}
