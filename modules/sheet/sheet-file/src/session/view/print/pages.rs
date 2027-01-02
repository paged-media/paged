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

//! Which rows and columns are on a page.

use sheet_grid::Tracks;

/// The smallest scale a sheet is made to fit its pages with, in percent.
const SMALLEST: u32 = 10;

/// The first and the last track of a part of a sheet.
pub type Span = (u32, u32);

/// The rows, or the columns, of a page.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Part {
    pub span: Span,
    /// The titles that are not on it by themselves.
    pub titles: Option<Span>,
}

/// One way through a sheet.
pub(super) struct Axis<'a> {
    pub tracks: &'a Tracks,
    /// The tracks that are on every page after the one they are on.
    pub titles: Option<Span>,
    /// The tracks a page starts at whatever is before them.
    pub breaks: Vec<u32>,
    /// What a page holds, in points of the sheet.
    pub room: f64,
}

/// The size of a part of the tracks.
pub(super) fn size(tracks: &Tracks, (first, last): Span) -> f64 {
    tracks.start(last + 1) - tracks.start(first)
}

impl Axis<'_> {
    /// The titles a page that starts at track `at` repeats.
    fn repeated(&self, at: u32) -> Option<Span> {
        let (first, last) = self.titles?;
        let last = last.min(at.checked_sub(1)?);
        let shown = first <= last && size(self.tracks, (first, last)) > 0.0;
        shown.then_some((first, last))
    }

    /// The page that starts at track `at`, which is shown, and where the next
    /// one does.
    fn page(&self, at: u32, end: u32) -> (Part, Option<u32>) {
        let titles = self.repeated(at);
        let taken = titles.map_or(0.0, |t| size(self.tracks, t));
        let (next, rest) = self.tracks.at(self.tracks.start(at) + self.room - taken);
        // The sheet may end on the page; a track that is larger than the
        // paper has one to itself.
        let whole = rest >= self.tracks.size(next);
        let last = if whole { next } else { next.saturating_sub(1) };
        let mut last = last.clamp(at, end);
        let after = self.breaks.partition_point(|b| *b <= at);
        if let Some(b) = self.breaks.get(after) {
            last = last.min(b - 1);
        }
        let next = self.tracks.shown_from(last + 1).filter(|n| *n <= end);
        let part = Part {
            span: (at, last),
            titles,
        };
        (part, next)
    }

    /// The pages of the tracks `first` to `last`.
    pub fn pages(&self, (first, last): Span) -> Vec<Part> {
        let mut out = Vec::new();
        let mut at = self.tracks.shown_from(first).filter(|i| *i <= last);
        while let Some(i) = at {
            let (part, next) = self.page(i, last);
            out.push(part);
            at = next;
        }
        out
    }

    /// Whether the tracks are on `most` pages or fewer.
    pub fn fits(&self, (first, last): Span, most: u32) -> bool {
        if self.room <= 0.0 {
            return false;
        }
        let mut at = self.tracks.shown_from(first).filter(|i| *i <= last);
        for _ in 0..most {
            let Some(i) = at else { return true };
            let (part, next) = self.page(i, last);
            let titles = part.titles.map_or(0.0, |t| size(self.tracks, t));
            if size(self.tracks, part.span) + titles > self.room + 1e-6 {
                return false;
            }
            at = next;
        }
        at.is_none()
    }
}

/// The largest scale of at most 100 percent that fits, or the smallest there
/// is.
pub(super) fn largest(fits: impl Fn(u32) -> bool) -> u32 {
    let (mut yes, mut no) = (SMALLEST, 101);
    while no - yes > 1 {
        let middle = (yes + no) / 2;
        match fits(middle) {
            true => yes = middle,
            false => no = middle,
        }
    }
    yes
}
