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

//! A table's cells by the row they start or end in, read once per layout: a
//! spreadsheet's table has thousands of rows, and looking through every cell
//! for each of them takes the square of its length.

use std::collections::HashSet;

use super::{is_none_swatch_id, DEFAULT_CELL_EDGE_WEIGHT};

type Coords = (u32, u32);

fn coords_and_span(table: &paged_model::Table) -> impl Iterator<Item = (Coords, usize)> + '_ {
    table
        .cells
        .iter()
        .filter_map(|c| Some((c.coords()?, c.row_span.max(1) as usize)))
}

/// Per row, the drawn cells that start in it, in the table's order.
pub(super) fn starting(
    table: &paged_model::Table,
    rows: usize,
    covered: &HashSet<Coords>,
) -> Vec<Vec<Coords>> {
    let mut out = vec![Vec::new(); rows];
    for (at, _) in coords_and_span(table) {
        if let Some(row) = out.get_mut(at.1 as usize) {
            if !covered.contains(&at) {
                row.push(at);
            }
        }
    }
    out
}

/// Per row, the cells whose last spanned row it is, in the table's order.
pub(super) fn ending(table: &paged_model::Table, rows: usize) -> Vec<Vec<Coords>> {
    let mut out = vec![Vec::new(); rows];
    for (at, span) in coords_and_span(table) {
        if let Some(row) = out.get_mut((at.1 as usize).saturating_add(span - 1)) {
            row.push(at);
        }
    }
    out
}

/// Per row, whether a cell that spans rows reaches it.
pub(super) fn spanned(table: &paged_model::Table, rows: usize) -> Vec<bool> {
    let mut out = vec![false; rows];
    for ((_, r), span) in coords_and_span(table).filter(|&(_, span)| span > 1) {
        let first = (r as usize).min(rows);
        out[first..first.saturating_add(span).min(rows)].fill(true);
    }
    out
}

/// Per row, half the weight of the stroke under it: the widest bottom edge of
/// the cells that end in it (a cell's default edge is 1 pt), none when those
/// edges are `Swatch/None`.
pub(super) fn bottom_halves(table: &paged_model::Table, rows: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; rows];
    for cell in &table.cells {
        let Some((_, r)) = cell.coords() else {
            continue;
        };
        let none = cell
            .bottom_edge_stroke_color
            .as_deref()
            .is_some_and(is_none_swatch_id);
        let last = (r as usize).saturating_add(cell.row_span.max(1) as usize - 1);
        if let Some(half) = out.get_mut(last).filter(|_| !none) {
            let weight = cell
                .bottom_edge_stroke_weight
                .unwrap_or(DEFAULT_CELL_EDGE_WEIGHT);
            *half = half.max(weight.max(0.0) * 0.5);
        }
    }
    out
}
