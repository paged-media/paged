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

//! Where the copies of a repeat and of a pattern go.

use paged_geom::affine64::{multiply, Affine64, IDENTITY};

use crate::along::{reflect, rotate, translate};
use crate::path::{box_through, Box4, P};

/// One copy: its place in the plan, and how the source moves there. The
/// first is the source itself.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Placement {
    pub index: usize,
    pub column: usize,
    pub row: usize,
    pub matrix: Affine64,
}

const SOURCE: Placement = Placement {
    index: 0,
    column: 0,
    row: 0,
    matrix: IDENTITY,
};

pub fn center([top, left, bottom, right]: Box4) -> P {
    [(left + right) / 2.0, (top + bottom) / 2.0]
}

/// The point `radius` from `center` at `degrees`.
pub fn on_circle([x, y]: P, radius: f64, degrees: f64) -> P {
    let (sin, cos) = degrees.to_radians().sin_cos();
    [x + radius * cos, y + radius * sin]
}

/// Copies round a circle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Radial {
    pub count: usize,
    pub radius: f64,
    /// Where on the circle the source stands, in degrees.
    pub start: f64,
    pub sweep: f64,
    /// Whether the copies turn with the circle.
    pub turn: bool,
    pub center: P,
}

impl Radial {
    /// The angle between two copies: a full circle does not meet its start
    /// again, an arc reaches both its ends.
    pub fn step(&self) -> f64 {
        match self.count {
            0 | 1 => 0.0,
            n if self.sweep.abs() >= 360.0 => self.sweep / n as f64,
            n => self.sweep / (n - 1) as f64,
        }
    }

    pub fn placements(&self) -> Vec<Placement> {
        let step = self.step();
        let from = on_circle(self.center, self.radius, self.start);
        let copy = |k: usize| {
            let by = k as f64 * step;
            let matrix = if self.turn {
                rotate(by, self.center)
            } else {
                let to = on_circle(self.center, self.radius, self.start + by);
                translate([to[0] - from[0], to[1] - from[1]])
            };
            Placement {
                index: k,
                column: k,
                row: 0,
                matrix,
            }
        };
        let copies = (1..self.count).map(copy);
        std::iter::once(SOURCE).chain(copies).collect()
    }
}

/// Copies in columns and rows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Grid {
    pub columns: usize,
    pub rows: usize,
    pub step: P,
    /// Mirror every other column.
    pub flip_columns: bool,
    /// Mirror every other row.
    pub flip_rows: bool,
    pub cell_center: P,
}

impl Grid {
    pub fn placements(&self) -> Vec<Placement> {
        let columns = self.columns.max(1);
        let copy = |index: usize| {
            let (row, column) = (index / columns, index % columns);
            let by = [column as f64 * self.step[0], row as f64 * self.step[1]];
            let cell = [self.cell_center[0] + by[0], self.cell_center[1] + by[1]];
            let mut matrix = translate(by);
            if self.flip_columns && column % 2 == 1 {
                matrix = multiply(&reflect(90.0, cell), &matrix);
            }
            if self.flip_rows && row % 2 == 1 {
                matrix = multiply(&reflect(0.0, cell), &matrix);
            }
            Placement {
                index,
                column,
                row,
                matrix,
            }
        };
        (0..columns * self.rows.max(1)).map(copy).collect()
    }
}

/// The source and its mirror image in the line at `degrees`, `offset` from
/// `center`.
pub fn mirrored(center: P, degrees: f64, offset: f64) -> Vec<Placement> {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let origin = [center[0] + sin * offset, center[1] - cos * offset];
    let image = Placement {
        index: 1,
        column: 1,
        row: 0,
        matrix: reflect(degrees, origin),
    };
    vec![SOURCE, image]
}

/// How the cells of a pattern lie.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Layout {
    #[default]
    Grid,
    Brick,
    Hex,
}

/// The rows of a hexagonal field stand closer.
const HEX_ROWS: f64 = 0.866_025_403_784_438_6;

/// A field of tiles.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Field {
    pub layout: Layout,
    pub columns: usize,
    pub rows: usize,
    pub step: P,
    /// How far every other row moves, in steps.
    pub shift: f64,
}

impl Field {
    pub fn step(&self) -> P {
        match self.layout {
            Layout::Hex => [self.step[0], self.step[1] * HEX_ROWS],
            _ => self.step,
        }
    }

    pub fn placements(&self) -> Vec<Placement> {
        let columns = self.columns.max(1);
        let [dx, dy] = self.step();
        let shifted = self.layout != Layout::Grid;
        let copy = |index: usize| {
            let (row, column) = (index / columns, index % columns);
            let shift = match shifted && row % 2 == 1 {
                true => self.shift * dx,
                false => 0.0,
            };
            Placement {
                index,
                column,
                row,
                matrix: translate([column as f64 * dx + shift, row as f64 * dy]),
            }
        };
        (0..columns * self.rows.max(1)).map(copy).collect()
    }
}

/// `placements` without the copies that leave `page`; the source always
/// stays.
pub fn on_page(placements: Vec<Placement>, source: Box4, page: Box4) -> Vec<Placement> {
    let fits = |p: &Placement| {
        let there = box_through(source, &p.matrix);
        p.index == 0
            || (there[0] >= page[0]
                && there[1] >= page[1]
                && there[2] <= page[2]
                && there[3] <= page[3])
    };
    placements.into_iter().filter(fits).collect()
}

/// The box round every copy.
pub fn extent(placements: &[Placement], source: Box4) -> Box4 {
    let boxes = placements.iter().map(|p| box_through(source, &p.matrix));
    boxes.fold(source, |a, b| {
        [
            a[0].min(b[0]),
            a[1].min(b[1]),
            a[2].max(b[2]),
            a[3].max(b[3]),
        ]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::{dist, map};

    const SQUARE: Box4 = [0.0, 0.0, 10.0, 10.0];

    #[test]
    fn a_full_circle_ends_before_its_start_and_an_arc_reaches_its_end() {
        let round = Radial {
            count: 4,
            radius: 50.0,
            start: -90.0,
            sweep: 360.0,
            turn: true,
            center: [5.0, 55.0],
        };
        assert_eq!(round.step(), 90.0);
        let placed = round.placements();
        let last = map(&placed[3].matrix, [5.0, 5.0]);
        assert!(dist(last, [-45.0, 55.0]) < 1e-9);
        let arc = Radial {
            sweep: 90.0,
            turn: false,
            ..round
        };
        assert_eq!(arc.step(), 30.0);
        let end = map(&arc.placements()[3].matrix, [5.0, 5.0]);
        assert!(dist(end, [55.0, 55.0]) < 1e-9);
    }

    #[test]
    fn a_flipped_column_is_mirrored_in_its_own_cell() {
        let grid = Grid {
            columns: 2,
            rows: 1,
            step: [20.0, 20.0],
            flip_columns: true,
            flip_rows: false,
            cell_center: [5.0, 5.0],
        };
        let there = map(&grid.placements()[1].matrix, [0.0, 0.0]);
        assert!(dist(there, [30.0, 0.0]) < 1e-9);
    }

    #[test]
    fn a_mirror_line_stands_its_offset_from_the_centre() {
        let image = mirrored([5.0, 5.0], 90.0, 5.0)[1].matrix;
        assert!(dist(map(&image, [0.0, 3.0]), [20.0, 3.0]) < 1e-9);
    }

    #[test]
    fn a_brick_field_shifts_every_other_row() {
        let field = Field {
            layout: Layout::Brick,
            columns: 2,
            rows: 2,
            step: [12.0, 12.0],
            shift: 0.5,
        };
        let placed = field.placements();
        assert_eq!(placed[2].matrix, translate([6.0, 12.0]));
        assert_eq!(
            on_page(placed.clone(), SQUARE, [0.0, 0.0, 22.0, 22.0]).len(),
            3
        );
        assert_eq!(extent(&placed, SQUARE), [0.0, 0.0, 22.0, 28.0]);
    }
}
