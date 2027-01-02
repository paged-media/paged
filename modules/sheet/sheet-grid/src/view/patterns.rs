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

//! The fill patterns of a workbook, each 8 by 4 pixels of a screen with 96 to
//! the inch.

use paged_view_scene::{PathSeg, Pattern, Rgba};

/// A pattern's pixel.
const PIXEL: f32 = 0.75;

/// The rows of a pattern, leftmost pixel first; `None` for a name that is not
/// one of them.
fn rows(name: &str) -> Option<[u8; 4]> {
    Some(match name {
        "darkGray" => [0b1110_1110, 0b1011_1011, 0b1110_1110, 0b1011_1011],
        "mediumGray" => [0b1010_1010, 0b0101_0101, 0b1010_1010, 0b0101_0101],
        "lightGray" => [0b1000_1000, 0b0010_0010, 0b1000_1000, 0b0010_0010],
        "gray125" => [0b1000_1000, 0, 0b0010_0010, 0],
        "gray0625" => [0b1000_0000, 0, 0b0000_1000, 0],
        "darkHorizontal" => [0xFF, 0xFF, 0, 0],
        "darkVertical" => [0b1100_1100; 4],
        "darkDown" => [0b1100_1100, 0b0110_0110, 0b0011_0011, 0b1001_1001],
        "darkUp" => [0b0011_0011, 0b0110_0110, 0b1100_1100, 0b1001_1001],
        "darkGrid" => [0b1100_1100, 0b1100_1100, 0b0011_0011, 0b0011_0011],
        "darkTrellis" => [0xFF, 0b0110_0110, 0xFF, 0b1001_1001],
        "lightHorizontal" => [0xFF, 0, 0, 0],
        "lightVertical" => [0b1000_1000; 4],
        "lightDown" => [0b1000_1000, 0b0100_0100, 0b0010_0010, 0b0001_0001],
        "lightUp" => [0b0001_0001, 0b0010_0010, 0b0100_0100, 0b1000_1000],
        "lightGrid" => [0xFF, 0b1000_1000, 0b1000_1000, 0b1000_1000],
        "lightTrellis" => [0b1000_1000, 0b0101_0101, 0b0010_0010, 0b0101_0101],
        _ => return None,
    })
}

/// The pattern `name` in `color`, its tiles counted from `origin`.
pub(super) fn pattern(name: &str, color: Rgba, origin: (f32, f32)) -> Option<Pattern> {
    let size = (8.0 * PIXEL, 4.0 * PIXEL);
    let mut marks = Vec::new();
    for (y, row) in rows(name)?.into_iter().enumerate() {
        let mut x = 0;
        while x < 8 {
            let run = (row << x).leading_ones();
            if run > 0 {
                let (x0, x1) = (x as f32 * PIXEL, (x + run) as f32 * PIXEL);
                let (y0, y1) = (y as f32 * PIXEL, (y + 1) as f32 * PIXEL);
                marks.extend([
                    PathSeg::Move(x0, y0),
                    PathSeg::Line(x1, y0),
                    PathSeg::Line(x1, y1),
                    PathSeg::Line(x0, y1),
                    PathSeg::Close,
                ]);
            }
            x += run + 1;
        }
    }
    Some(Pattern {
        size,
        // The same tiles, counted from near the surface's corner.
        origin: (origin.0.rem_euclid(size.0), origin.1.rem_euclid(size.1)),
        marks,
        color,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::visual::{PatternKind, PATTERNS};

    #[test]
    fn every_pattern_of_a_workbook_has_its_marks() {
        for (kind, name) in PATTERNS {
            if matches!(kind, PatternKind::None | PatternKind::Solid) {
                assert!(pattern(name, Rgba::BLACK, (0.0, 0.0)).is_none());
                continue;
            }
            let p = pattern(name, Rgba::BLACK, (-1.0, 7.0)).expect(name);
            assert_eq!(p.origin, (5.0, 1.0));
            let inside = p.marks.iter().all(|s| match *s {
                PathSeg::Move(x, y) | PathSeg::Line(x, y) => {
                    (0.0..=6.0).contains(&x) && (0.0..=3.0).contains(&y)
                }
                _ => true,
            });
            assert!(inside && !p.marks.is_empty(), "{name}");
        }
        // Three of a row's four pixels are two runs, "XXX.XXX.".
        let gray = pattern("darkGray", Rgba::BLACK, (0.0, 0.0)).unwrap();
        assert_eq!(gray.marks.len(), 5 * (2 + 3 + 2 + 3));
    }
}
