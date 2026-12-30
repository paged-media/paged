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

//! Compound paths: several contours in one path, a hole where a contour is
//! walked against the one around it (the fill is non-zero).

use crate::path::{flatten, in_polygon, reversed_run, signed_area, Table, SAMPLES};

/// The contours of `tables` as one path, each with its own open flag.
pub fn merged<'a>(tables: impl IntoIterator<Item = &'a Table>) -> Table {
    let mut out = Table::default();
    for table in tables {
        for c in table.contours() {
            out.starts.push(out.nodes.len());
            out.open.push(c.open);
            out.nodes.extend_from_slice(&table.nodes[c.from..c.to]);
        }
    }
    out
}

/// `table` with every contour closed.
pub fn closed(table: &Table) -> Table {
    Table {
        open: vec![false; table.contours().len()],
        ..table.clone()
    }
}

/// Every contour of `table` as a path of its own.
pub fn parts(table: &Table) -> Vec<Table> {
    table
        .contours()
        .iter()
        .map(|c| Table::of_run(table.nodes[c.from..c.to].to_vec(), c.open))
        .collect()
}

/// `table` with contour `i` walked the way `wants(i)` says (its area's sign);
/// one without an area stays as it is.
fn oriented(table: &Table, wants: impl Fn(usize) -> f64) -> Table {
    let mut out = Table::default();
    for (i, c) in table.contours().iter().enumerate() {
        let run = &table.nodes[c.from..c.to];
        let area = signed_area(run);
        out.starts.push(out.nodes.len());
        out.open.push(c.open);
        if area != 0.0 && area.signum() != wants(i) {
            out.nodes.extend(reversed_run(run, !c.open));
        } else {
            out.nodes.extend_from_slice(run);
        }
    }
    out
}

fn way(area: f64) -> f64 {
    if area < 0.0 {
        -1.0
    } else {
        1.0
    }
}

/// `table` with every contour inside an odd number of others a hole.
pub fn oriented_for_holes(table: &Table) -> Table {
    let contours = table.contours();
    if contours.len() < 2 {
        return table.clone();
    }
    let rings: Vec<_> = contours
        .iter()
        .map(|c| flatten(&table.nodes[c.from..c.to], true, SAMPLES))
        .collect();
    let even: Vec<bool> = contours
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let p = table.nodes[c.from].anchor;
            let around = |(j, ring): (usize, &Vec<_>)| j != i && in_polygon(p, ring);
            rings.iter().enumerate().filter(|r| around(*r)).count() % 2 == 0
        })
        .collect();
    let first = way(signed_area(&table.nodes[contours[0].from..contours[0].to]));
    let base = if even[0] { first } else { -first };
    oriented(table, |i| if even[i] { base } else { -base })
}

/// The contours of `tables` as one path that keeps what `tables[backmost]`
/// covers and cuts every other contour out of it: its largest contour keeps
/// its direction and the rest are walked against it.
pub fn made(tables: &[Table], backmost: usize) -> Table {
    let before: usize = tables[..backmost].iter().map(|t| t.contours().len()).sum();
    let back = &tables[backmost];
    let areas: Vec<f64> = back
        .contours()
        .iter()
        .map(|c| signed_area(&back.nodes[c.from..c.to]))
        .collect();
    let mut largest = 0;
    for (i, area) in areas.iter().enumerate() {
        if area.abs() > areas[largest].abs() {
            largest = i;
        }
    }
    let table = merged(tables);
    if table.contours().len() < 2 {
        return table;
    }
    let keep = way(areas.get(largest).copied().unwrap_or(0.0));
    let at = before + largest;
    oriented(&table, |i| if i == at { keep } else { -keep })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area_signs(t: &Table) -> Vec<f64> {
        t.contours()
            .iter()
            .map(|c| signed_area(&t.nodes[c.from..c.to]).signum())
            .collect()
    }

    #[test]
    fn a_contour_in_a_hole_is_filled_again() {
        let boxes = [
            [0.0, 0.0, 30.0, 30.0],
            [5.0, 5.0, 25.0, 25.0],
            [10.0, 10.0, 20.0, 20.0],
        ];
        let t = merged(&boxes.map(Table::of_box));
        assert_eq!(area_signs(&oriented_for_holes(&t)), [1.0, -1.0, 1.0]);
    }

    #[test]
    fn the_backmost_path_is_the_one_cut_into() {
        let small = Table::of_box([5.0, 5.0, 10.0, 10.0]);
        let large = Table::of_box([0.0, 0.0, 30.0, 30.0]);
        let t = made(&[small, large], 1);
        assert_eq!(area_signs(&t), [-1.0, 1.0]);
        assert_eq!(parts(&t).len(), 2);
    }
}
