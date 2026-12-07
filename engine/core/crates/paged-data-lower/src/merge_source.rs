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

//! # A Data Merge data source (engine ADR 1350)
//!
//! The text file a merge reads its records from, read by the rules InDesign's
//! Data Merge reads it by, so a data source made for InDesign merges the same
//! here:
//!
//! - **Delimiter.** A comma (`.csv`) or a tab (`.txt`, `.tab`, `.tsv`); the
//!   file's extension picks it unless the caller names one.
//! - **Quoting.** A field may be enclosed in double quotes; inside, the
//!   delimiter and line breaks are text and a doubled quote is one quote. A
//!   quote inside an unquoted field is text.
//! - **Line ends.** CR LF, LF and a lone CR (a classic Mac file) all end a
//!   record. A line that holds nothing is no record.
//! - **Encoding.** A byte-order mark says UTF-8, UTF-16 LE or UTF-16 BE;
//!   without one, text that is valid UTF-8 is UTF-8 and anything else is the
//!   platform's 8-bit encoding (Windows-1252 unless the caller names Mac
//!   Roman). The caller may name the encoding instead.
//! - **Header row.** The first record names the fields. A field whose name
//!   starts with `@` holds an image reference, with `#` a QR code's
//!   content; the name is kept as written (the planner reads `<<photo>>`
//!   and `<<@photo>>` from the column `@photo`).
//! - **Records.** Every field is text, verbatim: Data Merge does not
//!   reformat. A record with fewer fields than the header has the missing
//!   ones empty; fields beyond the header are dropped and said so.
//!
//! [`select_records`] reads InDesign's record selection (all, one record, a
//! range such as `1-3, 7`) into the records' indexes.

use serde::{Deserialize, Serialize};

use data_core::{FieldType, RecordSet, Schema, Value};

/// What separates the fields of a record.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Delimiter {
    Comma,
    Tab,
}

impl Delimiter {
    /// The delimiter a data source's file name asks for: a tab for `.txt`,
    /// `.tab` and `.tsv`, else a comma.
    pub fn for_file(name: &str) -> Delimiter {
        let ext = name
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default();
        match ext.as_str() {
            "txt" | "tab" | "tsv" => Delimiter::Tab,
            _ => Delimiter::Comma,
        }
    }

    fn char(self) -> char {
        match self {
            Delimiter::Comma => ',',
            Delimiter::Tab => '\t',
        }
    }
}

/// How a data source's bytes are text.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceEncoding {
    /// A byte-order mark, else UTF-8 when the bytes are valid UTF-8, else
    /// Windows-1252.
    #[default]
    Auto,
    Utf8,
    #[serde(rename = "utf16le")]
    Utf16Le,
    #[serde(rename = "utf16be")]
    Utf16Be,
    #[serde(rename = "windows1252")]
    Windows1252,
    MacRoman,
}

/// How to read a data source; every field has a default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceOptions {
    /// The delimiter; absent, the file's extension picks it.
    pub delimiter: Option<Delimiter>,
    pub encoding: SourceEncoding,
}

/// What a field of the header holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FieldKind {
    Text,
    /// `@name`: an image reference.
    Image,
    /// `#name`: a QR code's content.
    QrCode,
}

impl FieldKind {
    pub fn of(name: &str) -> FieldKind {
        if name.starts_with('@') {
            FieldKind::Image
        } else if name.starts_with('#') {
            FieldKind::QrCode
        } else {
            FieldKind::Text
        }
    }
}

/// A data source, read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeSource {
    /// The header's field names, as written.
    pub fields: Vec<String>,
    /// The records, each as many fields as the header.
    pub rows: Vec<Vec<String>>,
    pub delimiter: Delimiter,
    /// The encoding the bytes were read in (never `auto`).
    pub encoding: SourceEncoding,
    /// What was read differently from what the file says (a record with
    /// fields past the header, a repeated field name).
    pub diagnostics: Vec<String>,
}

impl MergeSource {
    /// The records as the planner reads them: every field text, an empty
    /// field null.
    pub fn record_set(&self) -> RecordSet {
        self.record_set_of(&(0..self.rows.len()).collect::<Vec<_>>())
    }

    /// The records at `indexes`, in that order.
    pub fn record_set_of(&self, indexes: &[usize]) -> RecordSet {
        let schema = Schema::from_fields(self.fields.iter().map(|f| (f.clone(), FieldType::Text)));
        let columns = (0..self.fields.len())
            .map(|c| {
                indexes
                    .iter()
                    .map(|&r| match self.rows.get(r).and_then(|row| row.get(c)) {
                        Some(v) if !v.is_empty() => Value::text(v.as_str()),
                        _ => Value::Null,
                    })
                    .collect()
            })
            .collect();
        RecordSet {
            schema,
            columns,
            row_count: indexes.len(),
        }
    }

    /// The fields of a kind, in header order.
    pub fn fields_of(&self, kind: FieldKind) -> Vec<&str> {
        self.fields
            .iter()
            .filter(|f| FieldKind::of(f) == kind)
            .map(String::as_str)
            .collect()
    }
}

/// Why a data source could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceError {
    /// No header row: the file holds no record at all.
    Empty,
    /// The bytes are not text in the encoding the caller named.
    Encoding(String),
    /// A quoted field that never closes.
    UnclosedQuote { record: usize },
}

impl std::fmt::Display for SourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SourceError::Empty => f.write_str("the data source holds no header row"),
            SourceError::Encoding(e) => write!(f, "the data source is not {e}"),
            SourceError::UnclosedQuote { record } => write!(
                f,
                "record {record} of the data source opens a quoted field that never closes"
            ),
        }
    }
}

impl std::error::Error for SourceError {}

/// Read a data source: `name` is its file name (the extension picks the
/// delimiter unless `options` names one).
pub fn read_source(
    bytes: &[u8],
    name: &str,
    options: &SourceOptions,
) -> Result<MergeSource, SourceError> {
    let (text, encoding) = decode(bytes, options.encoding)?;
    let delimiter = options
        .delimiter
        .unwrap_or_else(|| Delimiter::for_file(name));
    let mut records = parse(&text, delimiter)?.into_iter();
    let fields: Vec<String> = records.next().ok_or(SourceError::Empty)?;
    let mut diagnostics = Vec::new();
    for (i, f) in fields.iter().enumerate() {
        if fields[..i].contains(f) {
            diagnostics.push(format!(
                "the field name {f:?} is repeated; a placeholder reads its first column"
            ));
        }
    }
    let width = fields.len();
    let mut rows = Vec::new();
    for (n, mut row) in records.enumerate() {
        if row.len() > width {
            diagnostics.push(format!(
                "record {} has {} fields, the header {width}; the rest are dropped",
                n + 1,
                row.len()
            ));
            row.truncate(width);
        }
        row.resize(width, String::new());
        rows.push(row);
    }
    Ok(MergeSource {
        fields,
        rows,
        delimiter,
        encoding,
        diagnostics,
    })
}

/// The bytes as text, and the encoding they were read in.
fn decode(bytes: &[u8], encoding: SourceEncoding) -> Result<(String, SourceEncoding), SourceError> {
    use SourceEncoding as E;
    let (encoding, body) = match encoding {
        E::Auto => match bytes {
            [0xEF, 0xBB, 0xBF, rest @ ..] => (E::Utf8, rest),
            [0xFF, 0xFE, rest @ ..] => (E::Utf16Le, rest),
            [0xFE, 0xFF, rest @ ..] => (E::Utf16Be, rest),
            _ if std::str::from_utf8(bytes).is_ok() => (E::Utf8, bytes),
            _ => (E::Windows1252, bytes),
        },
        E::Utf8 => (
            E::Utf8,
            bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes),
        ),
        E::Utf16Le => (
            E::Utf16Le,
            bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(bytes),
        ),
        E::Utf16Be => (
            E::Utf16Be,
            bytes.strip_prefix(&[0xFE, 0xFF]).unwrap_or(bytes),
        ),
        other => (other, bytes),
    };
    let text = match encoding {
        E::Utf8 => String::from_utf8(body.to_vec())
            .map_err(|e| SourceError::Encoding(format!("UTF-8: {e}")))?,
        E::Utf16Le | E::Utf16Be => {
            if body.len() % 2 != 0 {
                return Err(SourceError::Encoding(
                    "UTF-16: an odd number of bytes".into(),
                ));
            }
            let le = encoding == E::Utf16Le;
            let units = body.chunks_exact(2).map(|c| {
                if le {
                    u16::from_le_bytes([c[0], c[1]])
                } else {
                    u16::from_be_bytes([c[0], c[1]])
                }
            });
            char::decode_utf16(units)
                .collect::<Result<String, _>>()
                .map_err(|e| SourceError::Encoding(format!("UTF-16: {e}")))?
        }
        E::Windows1252 => body.iter().map(|&b| windows_1252(b)).collect(),
        E::MacRoman => body.iter().map(|&b| mac_roman(b)).collect(),
        E::Auto => unreachable!("auto is resolved above"),
    };
    // A mark the caller's named encoding left in place is no field text.
    let text = match text.strip_prefix('\u{FEFF}') {
        Some(rest) => rest.to_string(),
        None => text,
    };
    Ok((text, encoding))
}

/// Windows-1252: Latin-1 but for 0x80–0x9F.
fn windows_1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž',
        '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}',
        'ž', 'Ÿ',
    ];
    match b {
        0x80..=0x9F => HIGH[(b - 0x80) as usize],
        _ => b as char,
    }
}

/// Mac OS Roman.
fn mac_roman(b: u8) -> char {
    const HIGH: [char; 128] = [
        'Ä', 'Å', 'Ç', 'É', 'Ñ', 'Ö', 'Ü', 'á', 'à', 'â', 'ä', 'ã', 'å', 'ç', 'é', 'è', //
        'ê', 'ë', 'í', 'ì', 'î', 'ï', 'ñ', 'ó', 'ò', 'ô', 'ö', 'õ', 'ú', 'ù', 'û', 'ü', //
        '†', '°', '¢', '£', '§', '•', '¶', 'ß', '®', '©', '™', '´', '¨', '≠', 'Æ', 'Ø', //
        '∞', '±', '≤', '≥', '¥', 'µ', '∂', '∑', '∏', 'π', '∫', 'ª', 'º', 'Ω', 'æ', 'ø', //
        '¿', '¡', '¬', '√', 'ƒ', '≈', '∆', '«', '»', '…', '\u{A0}', 'À', 'Ã', 'Õ', 'Œ',
        'œ', //
        '–', '—', '“', '”', '‘', '’', '÷', '◊', 'ÿ', 'Ÿ', '⁄', '€', '‹', '›', 'ﬁ', 'ﬂ', //
        '‡', '·', '‚', '„', '‰', 'Â', 'Ê', 'Á', 'Ë', 'È', 'Í', 'Î', 'Ï', 'Ì', 'Ó', 'Ô', //
        '\u{F8FF}', 'Ò', 'Ú', 'Û', 'Ù', 'ı', 'ˆ', '˜', '¯', '˘', '˙', '˚', '¸', '˝', '˛', 'ˇ',
    ];
    if b < 0x80 {
        b as char
    } else {
        HIGH[(b - 0x80) as usize]
    }
}

/// Split text into records of fields. A record that holds nothing (an
/// empty line) is dropped.
fn parse(text: &str, delimiter: Delimiter) -> Result<Vec<Vec<String>>, SourceError> {
    let sep = delimiter.char();
    let mut records: Vec<Vec<String>> = Vec::new();
    let mut record: Vec<String> = Vec::new();
    let mut field = String::new();
    // Whether the current field opened with a quote, and whether that
    // quote is still open.
    let mut quoted = false;
    let mut open = false;
    // Whether anything of the current record was read: a lone line end
    // ends no record.
    let mut started = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if open {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    open = false;
                }
            } else {
                field.push(c);
            }
            continue;
        }
        match c {
            '"' if field.is_empty() && !quoted => {
                quoted = true;
                open = true;
                started = true;
            }
            c if c == sep => {
                record.push(std::mem::take(&mut field));
                quoted = false;
                started = true;
            }
            '\r' | '\n' => {
                if c == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                if started {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                quoted = false;
                started = false;
            }
            other => {
                field.push(other);
                started = true;
            }
        }
    }
    if open {
        return Err(SourceError::UnclosedQuote {
            record: records.len(),
        });
    }
    if started {
        record.push(field);
        records.push(record);
    }
    Ok(records)
}

/// The records a selection names, as 0-based indexes into `count` records,
/// in source order: `all` (or empty), one record number, or a range list in
/// InDesign's spelling (`1-3, 7`, `5-`): 1-based, inclusive. A number past
/// the last record is refused.
pub fn select_records(selection: &str, count: usize) -> Result<Vec<usize>, String> {
    let s = selection.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("all") {
        return Ok((0..count).collect());
    }
    let number = |t: &str| -> Result<usize, String> {
        let n: usize = t
            .trim()
            .parse()
            .map_err(|_| format!("record selection {selection:?}: {t:?} is not a record number"))?;
        if n == 0 || n > count {
            return Err(format!(
                "record selection {selection:?}: there is no record {n} (the data source has {count})"
            ));
        }
        Ok(n - 1)
    };
    let mut picked = vec![false; count];
    for part in s.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        match part.split_once('-') {
            Some((from, to)) => {
                let from = if from.trim().is_empty() {
                    0
                } else {
                    number(from)?
                };
                let to = if to.trim().is_empty() {
                    count.saturating_sub(1)
                } else {
                    number(to)?
                };
                if from > to {
                    return Err(format!(
                        "record selection {selection:?}: the range {part:?} runs backwards"
                    ));
                }
                for p in &mut picked[from..=to] {
                    *p = true;
                }
            }
            None => picked[number(part)?] = true,
        }
    }
    Ok(picked
        .iter()
        .enumerate()
        .filter(|(_, p)| **p)
        .map(|(i, _)| i)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(bytes: &[u8], name: &str) -> MergeSource {
        read_source(bytes, name, &SourceOptions::default()).expect("reads")
    }

    #[test]
    fn a_csv_quotes_its_delimiters_breaks_and_quotes() {
        let s = read(
            b"name,description\r\nShort,Fits.\r\n\"Long, quoted\",\"line one\nline two, \"\"said\"\"\"\r\n",
            "data.csv",
        );
        assert_eq!(s.fields, ["name", "description"]);
        assert_eq!(
            s.rows,
            [
                vec!["Short".to_string(), "Fits.".to_string()],
                vec![
                    "Long, quoted".to_string(),
                    "line one\nline two, \"said\"".to_string()
                ],
            ]
        );
        assert_eq!(s.delimiter, Delimiter::Comma);
        assert_eq!(s.encoding, SourceEncoding::Utf8);
    }

    #[test]
    fn a_txt_is_tab_delimited_and_a_lone_cr_ends_a_record() {
        let s = read(b"a\tb\rx, y\tz\r\r", "data.TXT");
        assert_eq!(s.delimiter, Delimiter::Tab);
        assert_eq!(s.rows, [vec!["x, y".to_string(), "z".to_string()]]);
    }

    #[test]
    fn short_records_fill_with_empty_fields_and_long_ones_are_cut() {
        let s = read(b"a,b,c\n1\n1,2,3,4\n", "d.csv");
        assert_eq!(s.rows[0], ["1", "", ""]);
        assert_eq!(s.rows[1], ["1", "2", "3"]);
        assert_eq!(s.diagnostics.len(), 1, "{:?}", s.diagnostics);
        let rs = s.record_set();
        assert_eq!(rs.row_count, 2);
        assert_eq!(rs.value(0, 1), Some(&Value::Null));
        assert_eq!(rs.value(1, 2), Some(&Value::text("3")));
    }

    #[test]
    fn byte_order_marks_and_eight_bit_encodings() {
        let mut le = vec![0xFF, 0xFE];
        for u in "n,@photo\nÄpfel,a.png\n".encode_utf16() {
            le.extend(u.to_le_bytes());
        }
        let s = read(&le, "d.csv");
        assert_eq!(s.encoding, SourceEncoding::Utf16Le);
        assert_eq!(s.rows[0][0], "Äpfel");
        assert_eq!(s.fields_of(FieldKind::Image), ["@photo"]);

        let mut be = vec![0xFE, 0xFF];
        for u in "n\nü\n".encode_utf16() {
            be.extend(u.to_be_bytes());
        }
        assert_eq!(read(&be, "d.csv").rows[0][0], "ü");

        let bom8 = read(b"\xEF\xBB\xBFn\n\xC3\xA9\n", "d.csv");
        assert_eq!(bom8.fields, ["n"], "the mark is no part of the first name");
        assert_eq!(bom8.rows[0][0], "é");

        // Not UTF-8: Windows-1252 (0x80 is the euro sign, 0xE9 é).
        let cp = read(b"n\n\x80 \xE9\n", "d.csv");
        assert_eq!(cp.encoding, SourceEncoding::Windows1252);
        assert_eq!(cp.rows[0][0], "€ é");

        let mac = read_source(
            b"n\n\x8E\xA5\n",
            "d.csv",
            &SourceOptions {
                encoding: SourceEncoding::MacRoman,
                ..Default::default()
            },
        )
        .expect("reads");
        assert_eq!(mac.rows[0][0], "é•");
    }

    #[test]
    fn field_kinds_by_their_first_character() {
        assert_eq!(FieldKind::of("@photo"), FieldKind::Image);
        assert_eq!(FieldKind::of("#qr"), FieldKind::QrCode);
        assert_eq!(FieldKind::of("name"), FieldKind::Text);
    }

    #[test]
    fn an_empty_source_and_an_open_quote_are_refused() {
        assert_eq!(
            read_source(b"\n\n", "d.csv", &SourceOptions::default()),
            Err(SourceError::Empty)
        );
        assert!(matches!(
            read_source(b"a\n\"open\n", "d.csv", &SourceOptions::default()),
            Err(SourceError::UnclosedQuote { record: 1 })
        ));
    }

    #[test]
    fn record_selections_in_indesigns_spelling() {
        assert_eq!(select_records("", 3).unwrap(), [0, 1, 2]);
        assert_eq!(select_records("All", 2).unwrap(), [0, 1]);
        assert_eq!(select_records("2", 3).unwrap(), [1]);
        assert_eq!(select_records("1-2, 5, 4", 6).unwrap(), [0, 1, 3, 4]);
        assert_eq!(select_records("4-", 5).unwrap(), [3, 4]);
        assert!(select_records("7", 3).is_err());
        assert!(select_records("3-1", 3).is_err());
        assert!(select_records("x", 3).is_err());
    }
}
