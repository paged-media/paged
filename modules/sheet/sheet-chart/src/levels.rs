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

//! The category labels of an axis whose categories have several levels (a
//! year over its quarters), as Excel sets them: beside the labels each outer
//! level has a row of its own, its groups' texts centred on their slots and
//! lines between the groups; or, when the axis says `noMultiLvlLbl`, the
//! first point of a group names it on a further line of its own label.
//!
//! A blank cell continues the group above it. A group also ends where one
//! of a level further out does.

use std::borrow::Cow;

use crate::colors::Paint;
use crate::geometry::{Pen, TextAnchor, TextSpec};

/// The height of an outer level's row, in text sizes.
const ROW: f64 = 1.6;
/// The part of a chart the outer levels may take up.
const SHARE: f64 = 0.4;
/// A further line of a label, in text sizes.
pub(crate) const LINE: f64 = 1.2;

/// The points `from..to`, which share a text of an outer level.
#[derive(Clone, Debug, PartialEq)]
struct Group {
    text: String,
    from: usize,
    to: usize,
}

/// The outer levels of a category axis.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Levels {
    /// The groups of each, the level next to the labels first.
    rows: Vec<Vec<Group>>,
}

/// Where the outer levels are set.
pub(crate) struct Side<'a> {
    /// Down the left of a bar chart, and not along the bottom.
    pub upright: bool,
    /// The edge of the plot, and where the labels beside it end.
    pub axis: f64,
    pub labels_end: f64,
    /// Where the boundary before a point lies on the axis.
    pub edge: &'a dyn Fn(usize) -> f64,
}

impl Levels {
    /// The outer levels of `levels` (the outermost first) over `n` points.
    pub fn of(levels: &[Vec<String>], n: usize) -> Levels {
        let Some((_, outer)) = levels.split_last().filter(|_| n > 0) else {
            return Levels::default();
        };
        let mut starts = vec![false; n];
        let mut rows: Vec<Vec<Group>> = Vec::new();
        for level in outer {
            let text = |i: usize| level.get(i).map_or("", |t| t.trim());
            let mut groups: Vec<Group> = Vec::new();
            for (i, start) in starts.iter_mut().enumerate() {
                *start |= i == 0 || !text(i).is_empty();
                match groups.last_mut().filter(|_| !*start) {
                    Some(g) => g.to = i + 1,
                    None => groups.push(Group {
                        text: text(i).to_string(),
                        from: i,
                        to: i + 1,
                    }),
                }
            }
            rows.push(groups);
        }
        rows.reverse();
        Levels { rows }
    }

    /// Leave out the outermost levels a chart so long has no room for.
    pub fn fit(&mut self, length: f64, size: f64) {
        self.rows.truncate((length * SHARE / (size * ROW)) as usize);
    }

    /// What the rows take up beside the labels.
    pub fn depth(&self, size: f64) -> f64 {
        self.rows.len() as f64 * size * ROW
    }

    /// The further lines of a point's own label.
    pub fn lines(&self, i: usize) -> Vec<Cow<'_, str>> {
        let groups = self.rows.iter().flatten();
        groups
            .filter(|g| g.from == i && !g.text.is_empty())
            .map(|g| Cow::Borrowed(g.text.as_str()))
            .collect()
    }

    /// The most further lines a label has.
    pub fn most_lines(&self, n: usize) -> usize {
        (0..n).map(|i| self.lines(i).len()).max().unwrap_or(0)
    }

    /// Draw the rows and the lines between their groups.
    pub fn draw(&self, pen: &Pen, side: &Side, text: &TextSpec, line: Option<&(Paint, f64)>) {
        let text = text.anchored(TextAnchor::Middle);
        let (row, out) = (text.size * ROW, if side.upright { -1.0 } else { 1.0 });
        let Some(last) = self.rows.first().and_then(|r| r.last()) else {
            return;
        };
        for (k, groups) in self.rows.iter().enumerate() {
            let middle = side.labels_end + out * row * (k as f64 + 0.5);
            // A text that would lie over the one before it is left out.
            let mut taken: Option<(f64, f64)> = None;
            for g in groups.iter().filter(|g| !g.text.is_empty()) {
                let (a, b) = ((side.edge)(g.from), (side.edge)(g.to));
                let (at, half) = ((a + b) / 2.0, text.width(&g.text) / 2.0);
                if taken.is_some_and(|(lo, hi)| at - half < hi && at + half > lo) {
                    continue;
                }
                taken = Some((at - half, at + half));
                let base = middle + text.size * 0.35;
                match side.upright {
                    true => pen.text_upward(base, at, &g.text, &text),
                    false => pen.text(at, base, &g.text, &text),
                }
            }
        }
        let Some((paint, width)) = line else { return };
        for i in 0..=last.to {
            let bounds = |r: &Vec<Group>| r.iter().any(|g| g.from == i) || i == last.to;
            let Some(k) = self.rows.iter().rposition(bounds) else {
                continue;
            };
            let (at, end) = ((side.edge)(i), side.labels_end + out * row * (k + 1) as f64);
            let pts = match side.upright {
                true => vec![(side.axis, at), (end, at)],
                false => vec![(at, side.axis), (at, end)],
            };
            pen.line(pts, paint, *width, None);
        }
    }
}

/// A label and its further lines, as many as `room` holds (the first in any
/// case); an ellipsis ends the last that stays when more do not.
pub(crate) fn cut<'a>(
    label: &'a str,
    mut further: Vec<Cow<'a, str>>,
    room: usize,
) -> (Cow<'a, str>, Vec<Cow<'a, str>>) {
    let (mut first, keep) = (Cow::Borrowed(label), room.max(1) - 1);
    if further.len() > keep {
        further.truncate(keep);
        further
            .last_mut()
            .unwrap_or(&mut first)
            .to_mut()
            .push('\u{2026}');
    }
    (first, further)
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    fn level(texts: &[&str]) -> Vec<String> {
        texts.iter().map(|t| t.to_string()).collect()
    }

    fn towns() -> Levels {
        let levels = [
            level(&["Austria", "", "", "Germany", "", ""]),
            level(&["Salzburg", "", "Linz", "", "", "Berlin"]),
            level(&["a", "b", "c", "d", "e", "f"]),
        ];
        Levels::of(&levels, 6)
    }

    #[test]
    fn a_group_ends_with_the_one_around_it__feat__sheet_chart_category_levels() {
        let spans = |r: &Vec<Group>| -> Vec<(String, usize, usize)> {
            r.iter().map(|g| (g.text.clone(), g.from, g.to)).collect()
        };
        let of = |t: &str, a, b| (t.to_string(), a, b);
        let l = towns();
        // Linz does not go on into Germany, whose first town is blank.
        assert_eq!(
            spans(&l.rows[0]),
            [
                of("Salzburg", 0, 2),
                of("Linz", 2, 3),
                of("", 3, 5),
                of("Berlin", 5, 6)
            ]
        );
        assert_eq!(
            spans(&l.rows[1]),
            [of("Austria", 0, 3), of("Germany", 3, 6)]
        );
        // One level has no outer ones, and a chart without points none.
        assert_eq!(Levels::of(&[level(&["a"])], 1), Levels::default());
        assert_eq!(Levels::of(&[level(&[]), level(&[])], 0), Levels::default());
    }

    #[test]
    fn the_first_of_a_group_names_it__feat__sheet_chart_category_levels() {
        let l = towns();
        assert_eq!(l.lines(0), ["Salzburg", "Austria"]);
        assert_eq!(l.lines(1), [""; 0]);
        assert_eq!(l.lines(3), ["Germany"]);
        assert_eq!(l.most_lines(6), 2);
    }

    #[test]
    fn what_has_no_room_is_cut_off__feat__sheet_chart_category_levels() {
        let mut few = towns();
        few.fit(50.0, 9.0);
        assert_eq!(few.rows, towns().rows[..1]);
        let l = towns();
        let cut = |room| {
            let (first, more) = cut("Old market", l.lines(0), room);
            (first.into_owned(), more.join("|"))
        };
        let of = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(cut(3), of("Old market", "Salzburg|Austria"));
        assert_eq!(cut(2), of("Old market", "Salzburg\u{2026}"));
        assert_eq!(cut(1), of("Old market\u{2026}", ""));
        assert_eq!(cut(0), cut(1));
    }
}
