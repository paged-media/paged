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

//! Finding a table's cell by its place in the grid, and reading its text.

use crate::{Table, TableCell};

impl Table {
    /// The index in `cells` of the cell that starts at `(col, row)`. A table
    /// keeps its cells in grid order, by row or by column, nearly always: the
    /// cell is looked for where that order puts it, and only then among all of
    /// them. A spreadsheet's placement formats each of its cells by address.
    pub fn cell_index(&self, col: u32, row: u32) -> Option<usize> {
        let at = Some((col, row));
        let (c, r) = (col as usize, row as usize);
        let columns = self.columns.len().max(self.column_count as usize);
        let by_row = r.saturating_mul(columns).saturating_add(c);
        let by_column = c.saturating_mul(self.rows.len()).saturating_add(r);
        [by_row, by_column]
            .into_iter()
            .find(|&i| self.cells.get(i).is_some_and(|x| x.coords() == at))
            .or_else(|| self.cells.iter().position(|x| x.coords() == at))
    }

    /// The cell that starts at `(col, row)`.
    pub fn cell_at(&self, col: u32, row: u32) -> Option<&TableCell> {
        self.cells.get(self.cell_index(col, row)?)
    }

    /// The mutable [`Self::cell_at`].
    pub fn cell_at_mut(&mut self, col: u32, row: u32) -> Option<&mut TableCell> {
        let i = self.cell_index(col, row)?;
        self.cells.get_mut(i)
    }
}

impl TableCell {
    /// The cell's text, its paragraphs joined by a line feed.
    pub fn plain_text(&self) -> String {
        let mut out = String::new();
        for (i, p) in self.paragraphs.iter().enumerate() {
            if i > 0 {
                out.push('\n');
            }
            out.extend(p.runs.iter().map(|r| r.text.as_str()));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(names: &[&str]) -> Table {
        let cells = names.iter().map(|n| TableCell {
            name: Some((*n).to_string()),
            ..Default::default()
        });
        Table {
            column_count: 2,
            rows: vec![Default::default(); 3],
            cells: cells.collect(),
            ..Default::default()
        }
    }

    /// Every order finds the same cells, a gap in the grid included.
    #[test]
    fn a_cell_is_found_in_any_order() {
        for names in [
            &["0:0", "1:0", "0:1", "1:1", "0:2", "1:2"][..],
            &["0:0", "0:1", "0:2", "1:0", "1:1", "1:2"],
            &["1:2", "0:1", "1:0", "0:0", "1:1", "0:2"],
        ] {
            let t = table(names);
            for (i, n) in names.iter().enumerate() {
                let (c, r) = t.cells[i].coords().expect("coords");
                assert_eq!(t.cell_index(c, r), Some(i), "{n} in {names:?}");
            }
            assert_eq!(t.cell_index(2, 0), None);
        }
        let merged = table(&["0:0", "0:1", "1:1", "1:2"]);
        assert_eq!(merged.cell_index(1, 0), None);
        assert_eq!(merged.cell_index(1, 2), Some(3));
    }
}
