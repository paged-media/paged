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

//! What the document changed in a placed table since the workbook last wrote
//! it (sheet ADR 542).
//!
//! A table on the page is the document's: anyone may type into it. The
//! binding records the content the workbook wrote (its hash; the content
//! itself is kept, sheet ADR 537), so a cell that says something else was
//! changed on the page. Its text stays for as long as the workbook's own
//! value there stays, wherever its row moves to, and gives way when that
//! value changes or its row goes.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sheet_core::Align;
use sheet_lower::LoweredCell;

use super::content::PageContent;
use super::place::ShownTable;
use super::refresh::{align_rows, row_key};
use super::table::header_rows;

/// A table as the document has it.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableNow {
    pub rows: usize,
    pub columns: usize,
    /// The rows of the header band and the footer band.
    #[serde(default)]
    pub header_rows: usize,
    #[serde(default)]
    pub footer_rows: usize,
    /// Its cells' text, paragraphs joined by a line feed.
    pub cells: Vec<CellNow>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct CellNow {
    pub row: usize,
    pub column: usize,
    pub text: String,
}

/// A cell whose text the document changed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Edit {
    /// Its place among the workbook's own rows and columns.
    #[serde(skip)]
    pub at: (usize, usize),
    /// What the workbook wrote, empty for an empty cell.
    pub was: String,
    /// What the page says.
    pub text: String,
}

/// A placed table: what the workbook wrote, and what the document made of it.
#[derive(Clone, Debug, Default)]
pub struct Standing {
    /// The content last written, and its columns' widths. None when nobody
    /// knows it, or the document reshaped the table: only a new one can show
    /// the workbook then.
    pub wrote: Option<ShownTable>,
    /// The rows of a header band the document added above the workbook's.
    pub header_rows: usize,
    pub edits: Vec<Edit>,
    /// Whether the document has other rows or columns than were written.
    pub reshaped: bool,
}

impl Standing {
    /// The table the workbook last wrote `wrote` into, as the document has it
    /// now. A header or a footer band the document added is told from the
    /// workbook's rows; what it put among them is not.
    pub fn new(wrote: Option<ShownTable>, now: &TableNow) -> Self {
        let Some((content, _)) = &wrote else {
            return Standing::default();
        };
        let own = content.cells.rows.len();
        let above = now.header_rows.checked_sub(header_rows(content));
        let above = above.filter(|above| {
            now.columns == content.cells.cols.len() && now.rows == above + own + now.footer_rows
        });
        let Some(above) = above else {
            return Standing {
                reshaped: true,
                ..Standing::default()
            };
        };
        let texts = content.texts();
        let texts: HashMap<_, _> = texts.map(|(r, c, cell)| ((r, c), &*cell.text)).collect();
        let edits = now.cells.iter().filter_map(|cell| {
            let row = cell.row.checked_sub(above).filter(|r| *r < own)?;
            let at = (row, cell.column);
            let was = texts.get(&at).copied().unwrap_or_default();
            (was != cell.text).then(|| Edit {
                at,
                was: was.into(),
                text: cell.text.clone(),
            })
        });
        Standing {
            edits: edits.collect(),
            header_rows: above,
            wrote,
            reshaped: false,
        }
    }
}

/// What became of the page's own texts.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Outcome {
    /// Still on the page: the workbook's value there is what it was.
    pub kept: Vec<Edit>,
    /// Gone: the workbook's value there changed, or its row went.
    pub replaced: Vec<Edit>,
    /// A new table took the place of one the document had reshaped.
    pub reshaped: bool,
}

/// Contents with the page's own texts in them: what the tables say now, and
/// what they are to say.
pub(super) struct Carried<'a> {
    pub before: Vec<Cow<'a, PageContent>>,
    pub after: Vec<Cow<'a, PageContent>>,
    pub outcome: Outcome,
}

/// Carry what the document typed into the tables of `before` over to `after`,
/// the contents these tables, or their chain's, are to show.
pub(super) fn carry<'a>(
    before: &[(&'a PageContent, &[Edit])],
    after: &[&'a PageContent],
) -> Carried<'a> {
    let mut outcome = Outcome::default();
    let mut next: Vec<Vec<(usize, usize, &str)>> = vec![Vec::new(); after.len()];
    if before.iter().any(|(_, edits)| !edits.is_empty()) {
        let rows = moved_rows(before, after);
        let texts: Vec<HashMap<_, _>> = after
            .iter()
            .map(|c| c.texts().map(|(r, c, x)| ((r, c), &*x.text)).collect())
            .collect();
        let cols: Vec<_> = after.iter().map(|c| c.col_pos()).collect();
        for (i, (was, edits)) in before.iter().enumerate() {
            for edit in *edits {
                let (row, col) = edit.at;
                let to = rows.get(&(i, row)).and_then(|&(j, r)| {
                    let c = *cols[j].get(&was.cells.cols.get(col)?.index)?;
                    let there = texts[j].get(&(r, c)).copied().unwrap_or_default();
                    (there == edit.was).then_some((j, r, c))
                });
                match to {
                    Some((j, r, c)) => {
                        next[j].push((r, c, &edit.text));
                        outcome.kept.push(edit.clone());
                    }
                    None => outcome.replaced.push(edit.clone()),
                }
            }
        }
    }
    let now = |(content, edits): &(&'a PageContent, &[Edit])| {
        let edits = edits.iter().map(|e| (e.at.0, e.at.1, &*e.text));
        with_texts(content, edits.collect())
    };
    Carried {
        before: before.iter().map(now).collect(),
        after: after
            .iter()
            .zip(next)
            .map(|(c, t)| with_texts(c, t))
            .collect(),
        outcome,
    }
}

/// Where each row of `before` stands in `after`, as `(table, row)`: a
/// repeated header row at its place in the same table, a body row wherever
/// the workbook's rows took it.
fn moved_rows(
    before: &[(&PageContent, &[Edit])],
    after: &[&PageContent],
) -> HashMap<(usize, usize), (usize, usize)> {
    let was: Vec<&PageContent> = before.iter().map(|(c, _)| *c).collect();
    let columns = |tables: &[&PageContent]| -> HashSet<u32> {
        let cols = tables.iter().flat_map(|c| &c.cells.cols);
        cols.map(|c| c.index).collect()
    };
    let (old, new) = (columns(&was), columns(after));
    let keep = |c: u32| (old.contains(&c) && new.contains(&c)).then_some(c);
    let body = |tables: &[&PageContent]| -> Vec<(usize, usize)> {
        let tables = tables.iter().enumerate();
        let rows = |(i, c): (usize, &&PageContent)| {
            (header_rows(c)..c.cells.rows.len()).map(move |r| (i, r))
        };
        tables.flat_map(rows).collect()
    };
    let (from, to) = (body(&was), body(after));
    let was_keys: Vec<_> = from
        .iter()
        .map(|&(i, r)| row_key(&was[i].cells.rows[r], keep))
        .collect();
    let now_keys: Vec<_> = to
        .iter()
        .map(|&(i, r)| row_key(&after[i].cells.rows[r], keep))
        .collect();
    let matched = align_rows(&was_keys, &now_keys).into_iter().zip(&to);
    let mut out: HashMap<_, _> = matched.filter_map(|(p, &j)| Some((from[p?], j))).collect();
    for (i, (was, now)) in was.iter().zip(after).enumerate() {
        let (h0, h1) = (header_rows(was), header_rows(now));
        out.extend((0..h0).filter_map(|r| Some(((i, r), (i, (r + h1).checked_sub(h0)?)))));
    }
    out
}

/// `content` saying `texts` at these places, `(row, column, text)`.
fn with_texts<'a>(
    content: &'a PageContent,
    texts: Vec<(usize, usize, &str)>,
) -> Cow<'a, PageContent> {
    if texts.is_empty() {
        return Cow::Borrowed(content);
    }
    let mut out = content.clone();
    for (row, col, text) in texts {
        let col = out.cells.cols[col].index;
        let cells = &mut out.cells.rows[row].cells;
        match cells.iter_mut().find(|c| c.col == col) {
            Some(cell) => {
                cell.text = text.into();
                cell.runs = None;
            }
            None => cells.push(LoweredCell {
                col,
                text: text.into(),
                align: Align::General,
                style_key: 0,
                fill: None,
                runs: None,
            }),
        }
    }
    Cow::Owned(out)
}
