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

//! Finding a Word table again in a document edited since it was opened:
//! paragraphs and tables around it added, moved or deleted, its own cells
//! edited, rows added to it or taken away.

use std::collections::{BTreeMap, BTreeSet};

use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredTable};
use paged_model::Table;

/// A table of the document now.
pub struct Live<'a> {
    /// The index of its story among the document's.
    pub story: usize,
    /// Its place among the tables of that story.
    pub ordinal: usize,
    pub table: &'a Table,
    /// Its cells' text by (row, column).
    pub cells: BTreeMap<(u32, u32), String>,
}

impl<'a> Live<'a> {
    pub fn new(story: usize, ordinal: usize, table: &'a Table) -> Live<'a> {
        let cells = table.cells.iter().filter_map(|c| {
            let (col, row) = c.coords()?;
            Some(((row, col), paged_wire::content::cell_text(c)))
        });
        Live {
            story,
            ordinal,
            table,
            cells: cells.collect(),
        }
    }

    pub fn rows(&self) -> u32 {
        let t = self.table;
        t.header_row_count + t.body_row_count + t.footer_row_count
    }
}

/// A Word table as it was opened.
struct Opened<'a> {
    block: usize,
    story: usize,
    ordinal: usize,
    table: &'a LoweredTable,
    /// Its cells' text by (row, column).
    texts: BTreeMap<(u32, u32), String>,
}

/// Whether the block became a table (one with a `flow` became text).
pub fn is_native(block: &LoweredBlock) -> bool {
    matches!(block, LoweredBlock::Table(t) if t.flow.is_empty())
}

fn opened(ir: &LoweredDoc) -> Vec<Opened<'_>> {
    let starts = ir.story_starts();
    let mut ordinals = vec![0usize; starts.len()];
    let mut out = Vec::new();
    for (block, b) in ir.story.blocks.iter().enumerate() {
        let LoweredBlock::Table(table) = b else {
            continue;
        };
        if !is_native(b) {
            continue;
        }
        let story = starts.iter().rposition(|s| *s <= block).unwrap_or(0);
        let texts = table.cells.iter().map(|c| {
            let lines: Vec<String> = c
                .paragraphs
                .iter()
                .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
                .collect();
            ((c.row, c.col), lines.join("\n"))
        });
        out.push(Opened {
            block,
            story,
            ordinal: ordinals[story],
            table,
            texts: texts.collect(),
        });
        ordinals[story] += 1;
    }
    out
}

/// How many of the table's texts a live table still holds: cell by cell
/// when it has the same rows, anywhere (each live cell counted once) when
/// rows were added or removed.
fn score(p: &Opened<'_>, l: &Live<'_>) -> usize {
    let texts = p.texts.iter().filter(|(_, t)| !t.is_empty());
    if p.table.rows == l.rows() {
        return texts.filter(|(at, t)| l.cells.get(at) == Some(t)).count();
    }
    let mut left: BTreeMap<&str, usize> = BTreeMap::new();
    for t in l.cells.values() {
        *left.entry(t).or_default() += 1;
    }
    texts
        .filter(|(_, t)| match left.get_mut(t.as_str()) {
            Some(n) if *n > 0 => {
                *n -= 1;
                true
            }
            _ => false,
        })
        .count()
}

/// Which live table (an index into `live`) each Word table of `ir` is now,
/// by its block. A table and a live one can pair when they have the same
/// columns. Pairs are taken by how much of the text is still there, most
/// first; then the same story, then the nearest place in it: a table
/// survives being moved and its neighbours being deleted. A table every
/// cell of which was edited pairs by its place between the tables its
/// neighbours became, then the nearest row count. A table with no pair is
/// no longer in the document.
pub fn find(ir: &LoweredDoc, live: &[Live<'_>]) -> BTreeMap<usize, usize> {
    let opened = opened(ir);
    let fits = |p: &Opened<'_>, l: &Live<'_>| p.table.cols == l.table.column_count;

    let mut candidates: Vec<(usize, usize, usize)> = Vec::new();
    for (i, p) in opened.iter().enumerate() {
        for (j, l) in live.iter().enumerate() {
            let score = if fits(p, l) { score(p, l) } else { 0 };
            if score > 0 {
                candidates.push((i, j, score));
            }
        }
    }
    candidates.sort_by_key(|&(i, j, score)| {
        let (p, l) = (&opened[i], &live[j]);
        (
            std::cmp::Reverse(score),
            l.story != p.story,
            l.ordinal.abs_diff(p.ordinal),
            i,
        )
    });
    let mut pair: Vec<Option<usize>> = vec![None; opened.len()];
    let mut taken = BTreeSet::new();
    for (i, j, _) in candidates {
        if pair[i].is_none() && !taken.contains(&j) {
            pair[i] = Some(j);
            taken.insert(j);
        }
    }

    // By place: between the live tables of the matched neighbours.
    for i in 0..opened.len() {
        if pair[i].is_some() {
            continue;
        }
        let p = &opened[i];
        let (mut after, mut before) = (None, usize::MAX);
        for (q, j) in opened.iter().zip(&pair) {
            let Some(l) = j.map(|j| &live[j]) else {
                continue;
            };
            if q.story != p.story || l.story != p.story {
                continue;
            }
            if q.ordinal < p.ordinal {
                after = after.max(Some(l.ordinal));
            } else {
                before = before.min(l.ordinal);
            }
        }
        let between = live.iter().enumerate().filter(|(j, l)| {
            l.story == p.story
                && !taken.contains(j)
                && fits(p, l)
                && after.is_none_or(|a| l.ordinal > a)
                && l.ordinal < before
        });
        let nearest = between.min_by_key(|(_, l)| (l.rows().abs_diff(p.table.rows), l.ordinal));
        if let Some((j, _)) = nearest {
            pair[i] = Some(j);
            taken.insert(j);
        }
    }
    opened
        .iter()
        .zip(pair)
        .filter_map(|(p, j)| Some((p.block, j?)))
        .collect()
}
