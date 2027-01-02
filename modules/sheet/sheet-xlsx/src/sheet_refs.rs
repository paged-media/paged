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

//! References to sheets by name, followed when a sheet is renamed, moved,
//! copied or deleted (sheet ADR 544).
//!
//! A workbook's files name sheets and tables in formula text: cells, defined
//! names, conditional formats, validations, chart series, table columns,
//! form controls. [`edit_refs`] rewrites one such text, [`edit_xml`] every one
//! of them in an XML part. Only the bytes of a changed text are replaced.
//!
//! The rules are Excel's (checked against Excel for Mac 16): a deleted
//! sheet's references become `#REF!` whole, a reference over a span of sheets
//! (`Jan:Mar!A1`) shrinks when its first or last sheet goes, and when a move
//! takes one of them past the other.

use quick_xml::events::{BytesStart, Event};

use crate::error::XlsxError;
use crate::splice::escape_attr;
use crate::structure::quote_sheet;
use paged_ooxml::xml::escape_text;
use sheet_core::casefold::eq;

/// What happens to the sheets, as the references to them see it.
#[derive(Clone, Copy, Debug)]
pub enum SheetEdit<'a> {
    Rename {
        old: &'a str,
        new: &'a str,
    },
    /// Sheet `at` of `tabs` (the tab names before the edit) goes, with its
    /// `tables`.
    Delete {
        tabs: &'a [String],
        at: usize,
        tables: &'a [String],
    },
    /// Sheet `from` of `tabs` (before the edit) goes to position `to`.
    Move {
        tabs: &'a [String],
        from: usize,
        to: usize,
    },
    /// The content of a copied sheet: what names the sheet itself or one of
    /// its tables names the copy's.
    Copy {
        old: &'a str,
        new: &'a str,
        tables: &'a [(String, String)],
    },
}

/// What a reference becomes.
enum To {
    Keep,
    /// The sheet names of the prefix (one, or first and last of a span).
    Sheets(String, Option<String>),
    Table(String),
    /// The whole reference is `#REF!`.
    Gone,
}

impl SheetEdit<'_> {
    fn sheet(&self, name: &str) -> To {
        match *self {
            SheetEdit::Rename { old, new } | SheetEdit::Copy { old, new, .. } if eq(name, old) => {
                To::Sheets(new.to_string(), None)
            }
            SheetEdit::Delete { tabs, at, .. } if tabs.get(at).is_some_and(|t| eq(name, t)) => {
                To::Gone
            }
            _ => To::Keep,
        }
    }

    fn span(&self, first: &str, last: &str) -> To {
        let place = |tabs: &[String], n: &str| tabs.iter().position(|t| eq(t, n));
        let named = |a: &str, b: &str| {
            if eq(a, b) {
                To::Sheets(a.to_string(), None)
            } else {
                To::Sheets(a.to_string(), Some(b.to_string()))
            }
        };
        match *self {
            SheetEdit::Rename { old, new } => {
                let swap = |n: &str| if eq(n, old) { new } else { n }.to_string();
                if eq(first, old) || eq(last, old) {
                    To::Sheets(swap(first), Some(swap(last)))
                } else {
                    To::Keep
                }
            }
            SheetEdit::Copy { .. } => To::Keep,
            SheetEdit::Delete { tabs, at, .. } => {
                let (Some(a), Some(b)) = (place(tabs, first), place(tabs, last)) else {
                    return To::Keep;
                };
                if a == b {
                    return if a == at { To::Gone } else { To::Keep };
                }
                let inward = |end: usize, other: usize| match end == at {
                    true if other > end => end + 1,
                    true => end - 1,
                    false => end,
                };
                if a != at && b != at {
                    return To::Keep;
                }
                named(&tabs[inward(a, b)], &tabs[inward(b, a)])
            }
            SheetEdit::Move { tabs, from, to } => {
                let (Some(a), Some(b)) = (place(tabs, first), place(tabs, last)) else {
                    return To::Keep;
                };
                let after = |i: usize| moved_index(i, from, to);
                if a == b || (a != from && b != from) || (a < b) == (after(a) < after(b)) {
                    return To::Keep;
                }
                // The end that passed the other one steps back inside.
                let inward = |end: usize, other: usize| match end == from {
                    true if other > end => end + 1,
                    true => end - 1,
                    false => end,
                };
                named(&tabs[inward(a, b)], &tabs[inward(b, a)])
            }
        }
    }

    fn table(&self, name: &str) -> To {
        match *self {
            SheetEdit::Delete { tables, .. } if tables.iter().any(|t| eq(t, name)) => To::Gone,
            SheetEdit::Copy { tables, .. } => tables
                .iter()
                .find(|(old, _)| eq(old, name))
                .map_or(To::Keep, |(_, new)| To::Table(new.clone())),
            _ => To::Keep,
        }
    }
}

/// Where the sheet at `i` stands after the sheet at `from` moved to `to`.
pub fn moved_index(i: usize, from: usize, to: usize) -> usize {
    if i == from {
        to
    } else if from < i && i <= to {
        i - 1
    } else if to <= i && i < from {
        i + 1
    } else {
        i
    }
}

/// A prefix of one sheet, or of a span of them, without the `!`.
fn prefix(first: &str, last: Option<&str>) -> String {
    let a = quote_sheet(first);
    let Some(last) = last else {
        return a;
    };
    let b = quote_sheet(last);
    if a.starts_with('\'') || b.starts_with('\'') {
        let inner = |n: &str| n.replace('\'', "''");
        format!("'{}:{}'", inner(first), inner(last))
    } else {
        format!("{a}:{b}")
    }
}

fn name_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '\\')
}

/// The end of the run of name characters (and `$`) that starts at `at`.
fn word_end(text: &str, at: usize) -> usize {
    text[at..]
        .char_indices()
        .find(|(_, c)| !name_char(*c) && *c != '$')
        .map_or(text.len(), |(i, _)| at + i)
}

/// The end of a quoted run that starts with its quote at `at`; the quote
/// doubled is part of it. The end of the text when it is not closed.
fn quoted_end(text: &str, at: usize, quote: u8) -> usize {
    let b = text.as_bytes();
    let mut j = at + 1;
    while j < b.len() {
        if b[j] == quote {
            if b.get(j + 1) != Some(&quote) {
                return j + 1;
            }
            j += 1;
        }
        j += 1;
    }
    b.len()
}

/// The end of the bracketed part that starts at `at` (`[[#Headers],[a]]`);
/// `'` escapes the character after it, as in a column name.
fn bracket_end(text: &str, at: usize) -> usize {
    let b = text.as_bytes();
    let (mut depth, mut j) = (0usize, at);
    while j < b.len() {
        match b[j] {
            b'\'' => j += 1,
            b'[' => depth += 1,
            b']' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return j + 1;
                }
            }
            _ => {}
        }
        j += 1;
    }
    b.len()
}

/// The end of an error literal (`#REF!`, `#N/A`) at `at`, or of the `#`.
fn error_end(text: &str, at: usize) -> usize {
    let rest = &text[at..];
    let name = rest[1..]
        .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '/' | '_')))
        .map_or(rest.len(), |i| i + 1);
    if name == 1 {
        return at + 1;
    }
    match rest.as_bytes().get(name) {
        Some(b'!' | b'?') => at + name + 1,
        _ => at + name,
    }
}

/// Whether `w` reads as a cell, a column or a row (`$A$1`, `A`, `$3`).
fn reference_word(w: &str) -> bool {
    let bare: String = w.chars().filter(|c| *c != '$').collect();
    let letters = bare.chars().take_while(char::is_ascii_alphabetic).count();
    !bare.is_empty() && letters <= 3 && bare[letters..].bytes().all(|c| c.is_ascii_digit())
}

fn cell_word(w: &str) -> bool {
    sheet_core::parse_a1(w).is_some()
}

/// The end of what a sheet prefix ending at `at` qualifies: a cell, an area
/// (its second end may repeat a prefix), whole columns or rows, a name, an
/// error, each with the spill mark `#`.
fn reference_end(text: &str, at: usize) -> usize {
    let b = text.as_bytes();
    if b.get(at) == Some(&b'#') {
        return error_end(text, at);
    }
    let mut end = word_end(text, at);
    if reference_word(&text[at..end]) && b.get(end) == Some(&b':') {
        let mut k = end + 1;
        let after_prefix = match b.get(k) {
            Some(b'\'') => quoted_end(text, k, b'\''),
            _ => word_end(text, k),
        };
        if b.get(after_prefix) == Some(&b'!') {
            k = after_prefix + 1;
        }
        let second = word_end(text, k);
        if reference_word(&text[k..second]) && b.get(second) != Some(&b'(') {
            end = second;
        }
    }
    if b.get(end) == Some(&b'#') {
        end += 1;
    }
    end
}

/// `text` (a formula without its `=`, a defined name, a chart series' range)
/// as it reads after `edit`; `None` when nothing in it changes. Strings and
/// references into other workbooks (`[1]Data!A1`) are left alone.
pub fn edit_refs(text: &str, edit: &SheetEdit<'_>) -> Option<String> {
    let b = text.as_bytes();
    let mut out = String::new();
    // Everything before `done` is in `out`.
    let mut done = 0usize;
    let mut i = 0usize;
    while i < b.len() {
        // A prefix found at `i`, whose reference starts at `after`.
        let (first, last, after): (String, Option<String>, usize) = match b[i] {
            b'"' => {
                i = quoted_end(text, i, b'"');
                continue;
            }
            b'#' => {
                i = error_end(text, i);
                continue;
            }
            b'[' => {
                // A workbook index, or a column of the formula's own table.
                i = bracket_end(text, i);
                let word = word_end(text, i);
                if word > i && b.get(word) == Some(&b'!') {
                    i = reference_end(text, word + 1);
                }
                continue;
            }
            b'\'' => {
                let end = quoted_end(text, i, b'\'');
                if b.get(end) != Some(&b'!') {
                    i = end;
                    continue;
                }
                let name = text[i + 1..end - 1].replace("''", "'");
                if name.contains('[') {
                    i = reference_end(text, end + 1);
                    continue;
                }
                match name.split_once(':') {
                    Some((a, z)) => (a.to_string(), Some(z.to_string()), end + 1),
                    None => (name, None, end + 1),
                }
            }
            _ => {
                let end = word_end(text, i);
                if end == i {
                    i += text[i..].chars().next().map_or(1, char::len_utf8);
                    continue;
                }
                let word = &text[i..end];
                match b.get(end) {
                    Some(b'!') => (word.to_string(), None, end + 1),
                    Some(b'(') => {
                        i = end;
                        continue;
                    }
                    Some(b':') if !cell_word(word) => {
                        let second = word_end(text, end + 1);
                        if second == end + 1 || b.get(second) != Some(&b'!') {
                            i = end;
                            continue;
                        }
                        let last = text[end + 1..second].to_string();
                        (word.to_string(), Some(last), second + 1)
                    }
                    next => {
                        let whole = match next {
                            Some(b'[') => bracket_end(text, end),
                            _ => end,
                        };
                        match edit.table(word) {
                            To::Table(new) => {
                                out.push_str(&text[done..i]);
                                out.push_str(&new);
                                done = end;
                            }
                            To::Gone => {
                                out.push_str(&text[done..i]);
                                out.push_str("#REF!");
                                done = whole;
                            }
                            _ => {}
                        }
                        i = whole;
                        continue;
                    }
                }
            }
        };
        let to = match &last {
            None => edit.sheet(&first),
            Some(last) => edit.span(&first, last),
        };
        let end = reference_end(text, after);
        match to {
            To::Sheets(a, z) => {
                out.push_str(&text[done..i]);
                out.push_str(&prefix(&a, z.as_deref()));
                done = after - 1;
                // An area's second end may repeat the prefix.
                let rest = &text[after..end];
                if let Some(at) = rest.find(':').filter(|_| rest.contains('!')) {
                    out.push_str(&text[done..after + at + 1]);
                    if let Some(new) = edit_refs(&rest[at + 1..], edit) {
                        out.push_str(&new);
                    } else {
                        out.push_str(&rest[at + 1..]);
                    }
                    done = end;
                }
            }
            To::Gone => {
                out.push_str(&text[done..i]);
                out.push_str("#REF!");
                done = end;
            }
            To::Table(_) | To::Keep => {}
        }
        i = end.max(after);
    }
    if done == 0 {
        return None;
    }
    out.push_str(&text[done..]);
    (out != text).then_some(out)
}

/// Elements whose text is a formula or a reference with a sheet name.
fn formula_element(local: &[u8]) -> bool {
    matches!(
        local,
        b"f" | b"formula"
            | b"formula1"
            | b"formula2"
            | b"calculatedColumnFormula"
            | b"totalsRowFormula"
            | b"sqref"
            | b"FmlaLink"
            | b"FmlaRange"
            | b"FmlaGroup"
            | b"FmlaTxbx"
            | b"FmlaPict"
    )
}

/// What attribute `key` of element `local` holds: formula text, or the bare
/// name of a sheet.
enum AttrText {
    Formula,
    SheetName,
}

fn attribute(local: &[u8], key: &[u8], edit: &SheetEdit<'_>) -> Option<AttrText> {
    let deleting = matches!(edit, SheetEdit::Delete { .. });
    match (local, key) {
        // A link keeps its address when its sheet goes, as in Excel.
        (b"hyperlink", b"location") => (!deleting).then_some(AttrText::Formula),
        (b"cfvo", b"val") | (b"sp" | b"cxnSp", b"textlink") => Some(AttrText::Formula),
        (b"formControlPr", b"fmlaLink" | b"fmlaRange" | b"fmlaGroup" | b"fmlaTxbx")
        | (b"controlPr", b"linkedCell" | b"listFillRange") => Some(AttrText::Formula),
        // A pivot cache and a consolidation name the sheet they read.
        (b"worksheetSource" | b"dataRef" | b"rangeSet", b"sheet") => {
            matches!(edit, SheetEdit::Rename { .. }).then_some(AttrText::SheetName)
        }
        _ => None,
    }
}

/// The start tag `e` (the bytes `raw`) with its formula attributes edited.
fn edit_tag(
    raw: &[u8],
    e: &BytesStart<'_>,
    edit: &SheetEdit<'_>,
) -> Result<Option<Vec<u8>>, XlsxError> {
    let local = e.local_name();
    let mut out: Option<String> = None;
    for a in e.attributes() {
        let a = a.map_err(|e| XlsxError::Structure(format!("an attribute: {e}")))?;
        let Some(kind) = attribute(local.as_ref(), a.key.local_name().as_ref(), edit) else {
            continue;
        };
        let written = String::from_utf8_lossy(&a.value).into_owned();
        let value = quick_xml::escape::unescape(&written)
            .map_or_else(|_| written.clone(), |v| v.into_owned());
        let new = match kind {
            AttrText::Formula => edit_refs(&value, edit),
            AttrText::SheetName => match edit.sheet(&value) {
                To::Sheets(new, None) => Some(new),
                _ => None,
            },
        };
        let Some(new) = new else { continue };
        let key = String::from_utf8_lossy(a.key.as_ref()).into_owned();
        let tag = out.unwrap_or_else(|| String::from_utf8_lossy(raw).into_owned());
        // The attribute as written, in either kind of quotes.
        let found = ['"', '\''].into_iter().find_map(|q| {
            let old = format!("{key}={q}{written}{q}");
            tag.find(&old).map(|at| (at, old.len()))
        });
        out = Some(match found {
            Some((at, len)) => format!(
                "{}{key}=\"{}\"{}",
                &tag[..at],
                escape_attr(&new),
                &tag[at + len..]
            ),
            None => tag,
        });
    }
    Ok(out.map(String::into_bytes))
}

/// `xml` with every formula text in it edited; `None` when nothing changes.
pub fn edit_xml(xml: &[u8], edit: &SheetEdit<'_>) -> Result<Option<Vec<u8>>, XlsxError> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    // Legacy VML is not always well formed.
    reader.config_mut().check_end_names = false;
    let mut buf = Vec::new();
    let mut out: Vec<u8> = Vec::new();
    let mut done = 0usize;
    // The formula element that is open: where its text starts.
    let mut open: Option<usize> = None;
    loop {
        let before = reader.buffer_position() as usize;
        let event = reader.read_event_into(&mut buf)?;
        let after = reader.buffer_position() as usize;
        match &event {
            Event::Start(e) | Event::Empty(e) => {
                if let Some(tag) = edit_tag(&xml[before..after], e, edit)? {
                    out.extend_from_slice(&xml[done..before]);
                    out.extend_from_slice(&tag);
                    done = after;
                }
                open = (matches!(event, Event::Start(_))
                    && formula_element(e.local_name().as_ref()))
                .then_some(after);
            }
            Event::End(_) => {
                if let Some(start) = open.take() {
                    let written = String::from_utf8_lossy(&xml[start..before]);
                    let text = quick_xml::escape::unescape(&written).ok();
                    if let Some(new) = text.and_then(|t| edit_refs(&t, edit)) {
                        out.extend_from_slice(&xml[done..start]);
                        out.extend_from_slice(escape_text(&new).as_bytes());
                        done = before;
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    if done == 0 {
        return Ok(None);
    }
    out.extend_from_slice(&xml[done..]);
    Ok(Some(out))
}

#[cfg(test)]
#[allow(non_snake_case)] // `__feat__<id>` test-name links
#[path = "sheet_refs_tests.rs"]
mod tests;
