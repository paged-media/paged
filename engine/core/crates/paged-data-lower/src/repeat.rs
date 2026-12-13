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

//! Engine ADR 1385 — a repeat group's arrangement: copies of a group, one
//! per record, each as tall as the composer measured it, set in columns
//! across the page and rows down it, onto as many pages as they take.
//!
//! - **Rows.** Copies fill a row left to right, `columns` to a row; a row
//!   is as tall as its tallest copy and the next starts `row_gap` below it,
//!   so the cards of a row stay aligned.
//! - **Pages.** The first page's rows start at the template's top and end
//!   at the area's bottom; a row that does not fit starts the next page at
//!   that page's area top. A copy is never split.
//! - **Too tall.** A copy taller than an empty page's area cannot be set:
//!   the plan refuses with the copy and its height rather than adding pages
//!   it could never fill.
//! - **Inside a copy** ([`settle_copy`]). A text frame the composer fitted
//!   to its record keeps its authored top (it grew about its reference
//!   point; it is moved back), what sits below it moves by the change in
//!   its height, and a member that encloses others (a card's background)
//!   stretches to keep them inside. The copy is as tall as its members
//!   then reach.

use serde::{Deserialize, Serialize};

/// Where the copies go on a page: the template's left and the room below.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatArea {
    /// The first row's top.
    pub top: f64,
    /// The last row's bottom limit.
    pub bottom: f64,
}

/// How copies are set.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatSpec {
    /// Copies in a row (at least one).
    pub columns: u32,
    /// A copy's width: the template group's.
    pub width: f64,
    /// Between the copies of a row.
    pub column_gap: f64,
    /// Between rows.
    pub row_gap: f64,
    /// The template's page: rows from the template's top.
    pub first: RepeatArea,
    /// Every page after it: rows from the area's top.
    pub next: RepeatArea,
}

/// One copy's place: its page (0 = the template's) and its top-left as an
/// offset from the template's top-left.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatPlace {
    pub page: usize,
    pub dx: f64,
    pub dy: f64,
}

/// The copies' places, in record order, and the pages they take.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatPlan {
    pub places: Vec<RepeatPlace>,
    pub pages: usize,
}

/// Why a plan cannot be made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "code",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RepeatError {
    /// Copy `copy` is `height` pt tall; an empty page holds `room` pt.
    TooTall { copy: usize, height: f64, room: f64 },
}

impl std::fmt::Display for RepeatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RepeatError::TooTall { copy, height, room } => write!(
                f,
                "copy {} is {height:.1} pt tall; a page holds {room:.1} pt",
                copy + 1
            ),
        }
    }
}

/// One member of a copy: its authored box and the box the composer laid it
/// out at (the same for anything but a fitted text frame), spread space.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberBox {
    pub top: f64,
    pub left: f64,
    pub bottom: f64,
    pub right: f64,
    pub laid_out_top: f64,
    pub laid_out_bottom: f64,
}

/// How one member settles: moved down by `dy`, its bottom stretched by
/// `stretch` (an enclosing member).
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberMove {
    pub dy: f64,
    pub stretch: f64,
}

/// A settled copy: each member's move, and the copy's height from the
/// template's top (`top`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettledCopy {
    pub moves: Vec<MemberMove>,
    pub height: f64,
}

const EPS: f64 = 0.5;

fn overlaps_across(a: &MemberBox, b: &MemberBox) -> bool {
    a.left < b.right - EPS && b.left < a.right - EPS
}

fn encloses(outer: &MemberBox, inner: &MemberBox) -> bool {
    outer.top <= inner.top + EPS
        && outer.bottom >= inner.bottom - EPS
        && outer.left <= inner.left + EPS
        && outer.right >= inner.right - EPS
        && (outer.bottom - outer.top) > (inner.bottom - inner.top) + EPS
}

/// Settle a copy's members (see the module notes); `top` is the copy's
/// authored top.
pub fn settle_copy(members: &[MemberBox], top: f64) -> SettledCopy {
    let n = members.len();
    let mut moves = vec![MemberMove::default(); n];
    // Each member's change in height, and where its bottom ends up.
    let grow: Vec<f64> = members
        .iter()
        .map(|m| (m.laid_out_bottom - m.laid_out_top) - (m.bottom - m.top))
        .collect();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| members[a].top.total_cmp(&members[b].top));
    let encloser = |i: usize| (0..n).any(|j| j != i && encloses(&members[i], &members[j]));
    // Moved by the members above it, across from it: the most any of them
    // grew (or, when all shrank, the least they shrank).
    let mut push = vec![0.0f64; n];
    for (k, &i) in order.iter().enumerate() {
        if encloser(i) {
            continue;
        }
        let mut above: Option<f64> = None;
        for &j in &order[..k] {
            if encloser(j) || members[j].bottom > members[i].top + EPS {
                continue;
            }
            if overlaps_across(&members[i], &members[j]) {
                let by = push[j] + grow[j];
                above = Some(above.map_or(by, |a: f64| a.max(by)));
            }
        }
        push[i] = above.unwrap_or(0.0);
        // A fitted frame grew about its reference point: back to its
        // authored top, then pushed.
        moves[i].dy = (members[i].top - members[i].laid_out_top) + push[i];
    }
    let new_bottom = |i: usize, moves: &[MemberMove]| {
        members[i].laid_out_bottom + moves[i].dy + moves[i].stretch
    };
    // An encloser keeps what it held inside: stretched to its lowest member.
    for i in (0..n).filter(|&i| encloser(i)) {
        let reach = (0..n)
            .filter(|&j| j != i && !encloser(j) && encloses(&members[i], &members[j]))
            .map(|j| new_bottom(j, &moves) - members[j].bottom)
            .fold(0.0f64, f64::max);
        moves[i].stretch = reach;
    }
    let height = (0..n).map(|i| new_bottom(i, &moves)).fold(top, f64::max) - top;
    SettledCopy { moves, height }
}

/// Arrange copies of the given `heights` (pt, in record order).
pub fn plan_repeat(heights: &[f64], spec: &RepeatSpec) -> Result<RepeatPlan, RepeatError> {
    let columns = spec.columns.max(1) as usize;
    let room = spec.next.bottom - spec.next.top;
    if let Some((copy, &height)) = heights.iter().enumerate().find(|(_, h)| **h > room + 1e-6) {
        return Err(RepeatError::TooTall { copy, height, room });
    }
    let mut places = Vec::with_capacity(heights.len());
    let (mut page, mut top) = (0usize, spec.first.top);
    let bottom = |page: usize| {
        if page == 0 {
            spec.first.bottom
        } else {
            spec.next.bottom
        }
    };
    for (row, chunk) in heights.chunks(columns).enumerate() {
        let tall = chunk.iter().copied().fold(0.0, f64::max);
        if row > 0 {
            top += spec.row_gap;
        }
        // A row that does not fit starts the next page (a first row that
        // does not fit the template's page moves on as well).
        if top + tall > bottom(page) + 1e-6 {
            page += 1;
            top = spec.next.top;
        }
        for (col, _) in chunk.iter().enumerate() {
            places.push(RepeatPlace {
                page,
                dx: col as f64 * (spec.width + spec.column_gap),
                dy: top - spec.first.top,
            });
        }
        top += tall;
    }
    Ok(RepeatPlan {
        places,
        pages: if heights.is_empty() { 1 } else { page + 1 },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(columns: u32) -> RepeatSpec {
        RepeatSpec {
            columns,
            width: 100.0,
            column_gap: 10.0,
            row_gap: 5.0,
            first: RepeatArea {
                top: 200.0,
                bottom: 500.0,
            },
            next: RepeatArea {
                top: 50.0,
                bottom: 500.0,
            },
        }
    }

    #[test]
    fn rows_are_as_tall_as_their_tallest_copy() {
        let plan = plan_repeat(&[40.0, 90.0, 40.0, 40.0], &spec(2)).unwrap();
        let at: Vec<(usize, f64, f64)> = plan.places.iter().map(|p| (p.page, p.dx, p.dy)).collect();
        assert_eq!(
            at,
            vec![
                (0, 0.0, 0.0),
                (0, 110.0, 0.0),
                (0, 0.0, 95.0),
                (0, 110.0, 95.0)
            ]
        );
        assert_eq!(plan.pages, 1);
    }

    #[test]
    fn a_row_that_does_not_fit_starts_the_next_page_at_its_top() {
        // The template's page holds two rows (200–300, 305–405); a third
        // would end at 510, past 500.
        let plan = plan_repeat(&[100.0; 6], &spec(1)).unwrap();
        let pages: Vec<usize> = plan.places.iter().map(|p| p.page).collect();
        assert_eq!(pages, vec![0, 0, 1, 1, 1, 1]);
        // On the next page the first row sits at the area's top: 50 - 200.
        assert_eq!(plan.places[2].dy, -150.0);
        assert_eq!(plan.places[3].dy, -150.0 + 105.0);
        assert_eq!(plan.pages, 2);
    }

    fn member(top: f64, bottom: f64, left: f64, right: f64) -> MemberBox {
        MemberBox {
            top,
            left,
            bottom,
            right,
            laid_out_top: top,
            laid_out_bottom: bottom,
        }
    }

    #[test]
    fn a_grown_title_pushes_the_price_down_and_stretches_the_card() {
        // A card at top 100: background 100–200, title 110–130 grown about
        // its centre to 40 pt (100–140), price 140–160, a side note 110–130
        // to the right of the title.
        let mut title = member(110.0, 130.0, 10.0, 90.0);
        (title.laid_out_top, title.laid_out_bottom) = (100.0, 140.0);
        let members = [
            member(100.0, 200.0, 0.0, 200.0),
            title,
            member(140.0, 160.0, 10.0, 90.0),
            member(110.0, 130.0, 110.0, 190.0),
        ];
        let settled = settle_copy(&members, 100.0);
        let dy: Vec<f64> = settled.moves.iter().map(|m| m.dy).collect();
        // The title back at its top; the price down by the 20 pt it grew;
        // the side note and the background stay; the background stretches
        // by the 20 pt its lowest member moved.
        assert_eq!(dy, vec![0.0, 10.0, 20.0, 0.0]);
        assert_eq!(settled.moves[0].stretch, 20.0);
        assert_eq!(settled.height, 120.0);
    }

    #[test]
    fn a_shorter_text_pulls_what_is_below_up() {
        let mut title = member(0.0, 40.0, 0.0, 100.0);
        (title.laid_out_top, title.laid_out_bottom) = (10.0, 30.0);
        let settled = settle_copy(&[title, member(50.0, 60.0, 0.0, 100.0)], 0.0);
        assert_eq!(settled.moves[1].dy, -20.0);
        assert_eq!(settled.height, 40.0);
    }

    #[test]
    fn a_copy_taller_than_a_page_is_refused_by_name() {
        let err = plan_repeat(&[40.0, 451.0], &spec(2)).unwrap_err();
        assert_eq!(
            err,
            RepeatError::TooTall {
                copy: 1,
                height: 451.0,
                room: 450.0
            }
        );
        assert_eq!(
            err.to_string(),
            "copy 2 is 451.0 pt tall; a page holds 450.0 pt"
        );
        assert_eq!(plan_repeat(&[], &spec(2)).unwrap().pages, 1);
    }
}
