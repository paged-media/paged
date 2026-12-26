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

//! A path fed to a hasher bit for bit.

use crate::display_list::{FillRule, PathData, PathSegment};

impl PathSegment {
    /// Feed the segment to `h`: its kind and its coordinates' bits.
    fn hash_bits(&self, h: &mut impl std::hash::Hasher) {
        let (kind, points): (u8, &[f32]) = match self {
            PathSegment::MoveTo { x, y } => (0, &[*x, *y]),
            PathSegment::LineTo { x, y } => (1, &[*x, *y]),
            PathSegment::QuadTo { cx, cy, x, y } => (2, &[*cx, *cy, *x, *y]),
            PathSegment::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => (3, &[*cx1, *cy1, *cx2, *cy2, *x, *y]),
            PathSegment::Close => (4, &[]),
        };
        h.write_u8(kind);
        for p in points {
            h.write_u32(p.to_bits());
        }
    }
}

impl PathData {
    /// Feed the path to `h`, bit for bit: equal prints are equal paths.
    pub fn hash_bits(&self, h: &mut impl std::hash::Hasher) {
        h.write_usize(self.segments.len());
        h.write_u8((self.fill_rule == FillRule::EvenOdd).into());
        for s in &self.segments {
            s.hash_bits(h);
        }
    }
}
