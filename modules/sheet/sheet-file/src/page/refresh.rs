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

//! What makes a placed table show a changed workbook (sheet ADR 522): the
//! difference between the content it shows and the content it should show, on
//! the same table.
//!
//! The tracks are aligned before anything is poured again. Columns are kept
//! by their sheet index, so a horizontal scroll by three is three columns
//! gone and three new; the header band by its position; body rows by what
//! they hold, so an inserted row is one row. Then only the cells whose text
//! differs are poured, and every fill or edge the table had and the content
//! lacks is taken back.

use std::collections::{HashMap, HashSet};

use dml_native::ops::{color_ref, len, text, TableRef};
use paged_mutate::{PropertyPath, Value};
use paged_wire::Mutation;
use sheet_lower::{LoweredRow, RuleSet};

use super::content::PageContent;
use super::table::{decor, header_rows, Decor, Stated};

/// How many pairs of tracks are compared to align them; beyond it they pair
/// up by position.
const ALIGN_PAIRS: usize = 1_000_000;

/// A refresh, in the parts that can be applied one by one should the engine
/// refuse them together.
#[derive(Clone, Debug, Default)]
pub struct Refresh {
    pub structure: Vec<Mutation>,
    pub text: Vec<Mutation>,
    pub decor: Vec<Mutation>,
}

/// `a` and `b` aligned: which element of `a` each of `b` is, by the longest
/// common subsequence.
fn align<T: std::hash::Hash + Eq>(a: &[T], b: &[T]) -> Vec<Option<usize>> {
    let (n, m) = (a.len(), b.len());
    let mut out = vec![None; m];
    if n == 0 || m == 0 {
        return out;
    }
    if n.saturating_mul(m) > ALIGN_PAIRS {
        for (j, slot) in out.iter_mut().enumerate().take(n) {
            *slot = Some(j);
        }
        return out;
    }
    let mut ids = HashMap::new();
    let mut id = |t| {
        let next = ids.len();
        *ids.entry(t).or_insert(next)
    };
    let a: Vec<usize> = a.iter().map(&mut id).collect();
    let b: Vec<usize> = b.iter().map(&mut id).collect();
    // len[i][j]: the longest common subsequence of a[i..] and b[j..].
    let w = m + 1;
    let mut lengths = vec![0u32; (n + 1) * w];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lengths[i * w + j] = if a[i] == b[j] {
                lengths[(i + 1) * w + j + 1] + 1
            } else {
                lengths[(i + 1) * w + j].max(lengths[i * w + j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a[i] == b[j] {
            out[j] = Some(i);
            i += 1;
            j += 1;
        } else if lengths[(i + 1) * w + j] >= lengths[i * w + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// What a row is told by: its height and, in the columns both tables have,
/// its cells' text and format.
pub(super) type RowKey<'a> = (u64, Vec<(u32, u32, &'a str)>);

pub(super) fn row_key<'a>(row: &'a LoweredRow, col: impl Fn(u32) -> Option<u32>) -> RowKey<'a> {
    let cells = row
        .cells
        .iter()
        .filter(|c| !c.text.is_empty() || c.style_key != 0)
        .filter_map(|c| Some((col(c.col)?, c.style_key, c.text.as_str())))
        .collect();
    (row.height_pt.to_bits(), cells)
}

/// Which body row of the table each body row of the content is. Rows that
/// match nowhere but stand between the same neighbours pair up, so a changed
/// cell pours that cell, not its row.
pub(super) fn align_rows(was: &[RowKey], now: &[RowKey]) -> Vec<Option<usize>> {
    let mut out = align(was, now);
    let used: HashSet<usize> = out.iter().flatten().copied().collect();
    let mut free = (0..was.len()).filter(|k| !used.contains(k)).peekable();
    // The next row below that found its match.
    let mut below = vec![was.len(); out.len()];
    for j in (0..out.len().saturating_sub(1)).rev() {
        below[j] = out[j + 1].unwrap_or(below[j + 1]);
    }
    let mut above: Option<usize> = None;
    for (slot, below) in out.iter_mut().zip(below) {
        if slot.is_none() {
            while free.next_if(|k| above.is_some_and(|a| *k <= a)).is_some() {}
            *slot = free.next_if(|k| *k < below);
        }
        above = slot.or(above);
    }
    out
}

/// The refresh of the table that shows `prev`, its columns `prev_widths`
/// wide, into one that shows `next`.
pub fn refresh(
    prev: &PageContent,
    next: &PageContent,
    table: &TableRef,
    prev_widths: &[f64],
    next_widths: &[f64],
) -> Refresh {
    let (was, now) = (&prev.cells, &next.cells);
    let (story_id, table_id) = (|| table.story.to_string(), || table.table.to_string());
    let mut out = Refresh::default();

    let index = |c: &sheet_lower::LoweredCol| c.index;
    let was_cols: Vec<u32> = was.cols.iter().map(index).collect();
    let now_cols: Vec<u32> = now.cols.iter().map(index).collect();
    let col_match = align(&was_cols, &now_cols);
    let shared: HashSet<u32> = col_match.iter().flatten().map(|&p| was_cols[p]).collect();
    let keep = |c: u32| shared.contains(&c).then_some(c);

    let (h0, h1) = (header_rows(prev), header_rows(next));
    let mut row_match: Vec<Option<usize>> = (0..h1)
        .map(|j| (j + h0).checked_sub(h1).filter(|&p| p < h0))
        .collect();
    fn keys(rows: &[LoweredRow], keep: impl Fn(u32) -> Option<u32>) -> Vec<RowKey<'_>> {
        rows.iter().map(|r| row_key(r, &keep)).collect()
    }
    row_match.extend(
        align_rows(&keys(&was.rows[h0..], keep), &keys(&now.rows[h1..], keep))
            .into_iter()
            .map(|p| p.map(|p| p + h0)),
    );
    let inverse = |m: &[Option<usize>]| -> HashMap<usize, usize> {
        m.iter()
            .enumerate()
            .filter_map(|(j, p)| Some(((*p)?, j)))
            .collect()
    };
    let (row_to, col_to) = (inverse(&row_match), inverse(&col_match));

    // The table once its rows and columns are moved, as content: kept rows
    // with their old cells, new ones empty.
    let moved = PageContent {
        cells: sheet_lower::LoweredContent {
            cols: now.cols.clone(),
            rows: now
                .rows
                .iter()
                .zip(&row_match)
                .map(|(row, p)| match p {
                    Some(p) => LoweredRow {
                        index: row.index,
                        height_pt: was.rows[*p].height_pt,
                        cells: was.rows[*p]
                            .cells
                            .iter()
                            .filter(|c| shared.contains(&c.col))
                            .cloned()
                            .collect(),
                    },
                    None => LoweredRow {
                        index: row.index,
                        height_pt: row.height_pt,
                        cells: Vec::new(),
                    },
                })
                .collect(),
            merges: Vec::new(),
            rules: RuleSet {
                h: Vec::new(),
                v: Vec::new(),
            },
            ..was.clone()
        },
        ..prev.clone()
    };

    // Merged areas that go away, while their first cells still stand.
    let was_decor = decor(prev);
    let now_decor = decor(next);
    let stated: HashSet<_> = now_decor.iter().map(Decor::key).collect();
    for d in &was_decor {
        if !matches!(d.what, Stated::Span(..)) {
            continue;
        }
        let stays = match (row_to.get(&d.row), col_to.get(&d.col)) {
            (Some(&r), Some(&c)) => stated.contains(&(r, c, None)),
            _ => false,
        };
        if !stays {
            out.structure.push(table.span(d.row, d.col, 1, 1));
        }
    }

    let s = &mut out.structure;
    for _ in h1..h0 {
        s.push(Mutation::RemoveHeaderRow {
            story_id: story_id(),
            table_id: table_id(),
        });
    }
    for _ in h0..h1 {
        s.push(Mutation::InsertHeaderRow {
            story_id: story_id(),
            table_id: table_id(),
        });
    }
    // Rows nothing keeps go from the bottom up, new ones come from the top
    // down, so every index is right when it is used; columns the same.
    for i in (h0..was.rows.len()).rev() {
        if !row_to.contains_key(&i) {
            s.push(Mutation::DeleteTableRow {
                story_id: story_id(),
                table_id: table_id(),
                at: table.row(i - h0 + h1),
            });
        }
    }
    for (j, p) in row_match.iter().enumerate().skip(h1) {
        if p.is_none() {
            s.push(Mutation::InsertTableRow {
                story_id: story_id(),
                table_id: table_id(),
                at: table.row(j),
            });
        }
    }
    for p in (0..was.cols.len()).rev() {
        if !col_to.contains_key(&p) {
            s.push(Mutation::DeleteTableColumn {
                story_id: story_id(),
                table_id: table_id(),
                at: p as u32,
            });
        }
    }
    for (j, p) in col_match.iter().enumerate() {
        if p.is_none() {
            s.push(Mutation::InsertTableColumn {
                story_id: story_id(),
                table_id: table_id(),
                at: j as u32,
            });
        }
    }
    for (j, (row, p)) in now.rows.iter().zip(&row_match).enumerate() {
        if p.map(|p| was.rows[p].height_pt) != Some(row.height_pt) {
            s.push(Mutation::SetRowHeight {
                story_id: story_id(),
                table_id: table_id(),
                row: table.row(j),
                height: Some(row.height_pt as f32),
                auto_grow: None,
            });
        }
    }
    for (c, (&w, p)) in next_widths.iter().zip(&col_match).enumerate() {
        if p.and_then(|p| prev_widths.get(p)) != Some(&w) {
            s.push(Mutation::SetColumnWidth {
                story_id: story_id(),
                table_id: table_id(),
                col: c as u32,
                width: Some(w as f32),
            });
        }
    }

    let texts = |c: &PageContent| -> HashMap<(usize, usize), String> {
        c.texts()
            .map(|(r, c, cell)| ((r, c), cell.text.clone()))
            .collect()
    };
    let (before, after) = (texts(&moved), texts(next));
    for r in 0..now.rows.len() {
        for c in 0..now.cols.len() {
            let (old, new) = (before.get(&(r, c)), after.get(&(r, c)));
            if old == new {
                continue;
            }
            if let Some(old) = old {
                out.text.push(Mutation::DeleteRange {
                    story_id: story_id(),
                    start: 0,
                    // A story's offsets are bytes.
                    end: old.len() as u32,
                    cell: Some(table.addr(r, c)),
                });
            }
            if let Some(new) = new {
                out.text.push(table.insert_text(r, c, new));
            }
        }
    }

    // What the moved table states and the content does not: its cells' own
    // look, then the rules that moved with their rows and columns.
    let ruled = was_decor.into_iter().filter_map(|d| {
        Some(Decor {
            row: *row_to.get(&d.row)?,
            col: *col_to.get(&d.col)?,
            what: d.what,
        })
    });
    let ruled = ruled.filter(|d| d.key().2 != Some(PropertyPath::CellFillColor));
    let mut taken_back = HashSet::new();
    for d in decor(&moved).into_iter().chain(ruled) {
        let (row, col, Some(path)) = d.key() else {
            continue;
        };
        if !stated.contains(&d.key()) && taken_back.insert(d.key()) {
            out.decor.push(table.set(row, col, path, unset(path)));
        }
    }
    out.decor.extend(now_decor.iter().map(|d| d.op(table)));
    out
}

/// The value that takes a cell's property back.
fn unset(path: PropertyPath) -> Value {
    use PropertyPath as P;
    match path {
        P::CellFillColor => color_ref("Swatch/None"),
        P::CellTopEdgeStrokeColor
        | P::CellBottomEdgeStrokeColor
        | P::CellLeftEdgeStrokeColor
        | P::CellRightEdgeStrokeColor => Value::ColorRef(None),
        P::CellVerticalJustification | P::AppliedCellStyle => text(""),
        _ => len(0.0),
    }
}
