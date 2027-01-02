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

//! Lines text goes over, such as the grid lines of a worksheet: none is drawn
//! through a text that goes on over the cells beside its own.

use paged_compose::{DisplayCommand, DisplayList};
use paged_view_scene::{PathSeg, ViewRect};

use super::path_data;

/// Lines whose texts are not all set yet.
pub(super) struct Rules<'s> {
    path: &'s [PathSeg],
    /// The command that draws them.
    at: usize,
    /// Where a text leaves its box, as high as it may show.
    over: Vec<ViewRect>,
    /// A text came after them.
    pub texts: bool,
}

impl<'s> Rules<'s> {
    /// `path`, which the last command of a list draws.
    pub fn of(path: &'s [PathSeg], list: &DisplayList) -> Self {
        Rules {
            path,
            at: list.commands.len().saturating_sub(1),
            over: Vec::new(),
            texts: false,
        }
    }

    pub fn add(&mut self, text: Option<ViewRect>) {
        self.texts = true;
        self.over.extend(text);
    }

    /// Draw what is left of the lines.
    pub fn finish(self, list: &mut DisplayList) {
        if self.over.is_empty() {
            return;
        }
        let left = list.paths.push_anon(path_data(&self.left()));
        if let Some(DisplayCommand::StrokePath { path_id, .. }) = list.commands.get_mut(self.at) {
            *path_id = left;
        }
    }

    fn left(&self) -> Vec<PathSeg> {
        /// A text that ends on a line is not over it.
        const NEAR: f32 = 0.05;
        let mut out = Vec::with_capacity(self.path.len());
        let mut gaps: Vec<(f32, f32)> = Vec::new();
        let mut rest = self.path;
        while let [first, after @ ..] = rest {
            rest = after;
            let (&PathSeg::Move(x, from), Some(&PathSeg::Line(to_x, to))) = (first, after.first())
            else {
                out.push(*first);
                continue;
            };
            let over = |r: &&ViewRect| r.x + NEAR < x && x < r.right() - NEAR;
            gaps.clear();
            if x == to_x {
                let over = self.over.iter().filter(over);
                gaps.extend(over.map(|r| (r.y, r.bottom())));
            }
            if gaps.is_empty() {
                out.push(*first);
                continue;
            }
            rest = &after[1..];
            gaps.sort_by(|a, b| a.0.total_cmp(&b.0));
            let mut at = from;
            for &(start, end) in &gaps {
                if start > at {
                    out.extend([PathSeg::Move(x, at), PathSeg::Line(x, start.min(to))]);
                }
                at = at.max(end);
                if at >= to {
                    break;
                }
            }
            if at < to {
                out.extend([PathSeg::Move(x, at), PathSeg::Line(x, to)]);
            }
        }
        out
    }
}
