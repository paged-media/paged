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

//! Where a new chart lies on its sheet when nobody says where.

use sheet_grid::{SheetObject, SheetRect};

use super::super::drawn::chart_id;
use super::*;

/// A new chart's size in points: Excel's five inches by three.
const SIZE: (f64, f64) = (360.0, 216.0);

impl SheetSession {
    /// The place of a new chart of `cells`, its values with their labels and
    /// names: level with their top, an empty column to the right of them, and
    /// an empty row under what lies there already. `chart` is no such thing.
    pub(super) fn beside(
        &self,
        sheet: SheetId,
        cells: impl IntoIterator<Item = RangeRef>,
        chart: Option<u32>,
    ) -> SheetRect {
        let here = cells.into_iter().filter(|r| r.start.sheet == sheet);
        let corners = here.map(|r| {
            let r = r.normalized();
            (r.start.row, r.end.col)
        });
        let corner = corners.reduce(|a, b| (a.0.min(b.0), a.1.max(b.1)));
        let tracks = self.tracks_of(sheet);
        let (w, h) = SIZE;
        let (x, mut y) = corner.map_or((0.0, 0.0), |(top, right)| {
            (tracks.cols.after_one(right), tracks.rows.start(top))
        });
        let lying = self.lying_on(sheet);
        let own = chart.map(chart_id);
        let others: Vec<_> = lying.over_cells(own.as_deref()).collect();
        // What it is put under may leave it over something else.
        loop {
            let meets =
                |o: &&&SheetObject| o.x < x + w && x < o.x + o.w && o.y < y + h && y < o.y + o.h;
            let ends = others.iter().filter(meets).map(|o| o.y + o.h);
            let Some(end) = ends.reduce(f64::max) else {
                break;
            };
            let (row, into) = tracks.rows.at(end);
            let last = if into > 0.0 {
                row
            } else {
                row.saturating_sub(1)
            };
            let under = tracks.rows.after_one(last);
            if under <= y {
                break;
            }
            y = under;
        }
        SheetRect { x, y, w, h }
    }

    /// Put a chart that was made and then given other series beside what it
    /// shows now.
    pub(crate) fn put_beside_data(&mut self, index: u32) -> Result<(), SessionError> {
        let Some(chart) = self.doc.charts.get(index as usize) else {
            return Ok(());
        };
        let (sheet, part) = (chart.host_sheet, chart.part.clone());
        let mut cells = Vec::new();
        for s in chart.model.series() {
            s.clone().map_ranges(|r| {
                cells.push(r);
                Some(r)
            });
        }
        let to = self.beside(sheet, cells, Some(index));
        self.put_chart(sheet, part.as_deref(), &to)
    }
}
