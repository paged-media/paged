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

//! Where a frame's text stands in its height: vertical justification moves
//! the glyphs, and the lines' records with them, so that the caret, the
//! selection and a hit are where the text is (engine ADR 1588).

use paged_model::TextFrame;

use super::build_engine::{inset_bottom, StoryEmitter};
use super::text_frame::frame_spread_top_left;
use super::BuiltPage;

impl StoryEmitter<'_> {
    /// The line about to be pushed onto `page` is the current frame's.
    /// A blank one has no glyphs: it stays with the paragraph before it.
    pub(super) fn note_line(&mut self, pages: &[BuiltPage], page: usize, blank: bool) {
        let f = self.frame_idx;
        let paragraph = self.paragraph_cmd_ranges[f]
            .len()
            .saturating_sub(usize::from(blank));
        self.frame_lines[f].push((pages[page].story_layout.len(), paragraph));
    }

    /// The last baseline (1/64 pt) of frame `i` when all its lines are
    /// blank; `None` with a table, which vertical justification leaves.
    fn blank_baseline_64(&self, i: usize, page: &BuiltPage) -> Option<i32> {
        let frame = self.chain[i];
        let (_, sy) = frame_spread_top_left(frame.bounds, frame.item_transform);
        let top = sy - page.spread_origin.1;
        let has_table = page.story_layout.iter().any(|l| {
            l.cell.is_some() && l.story_id == self.current_story_id && l.frame_id == frame.self_id
        });
        if has_table {
            return None;
        }
        self.frame_lines[i]
            .iter()
            .filter_map(|&(at, _)| page.story_layout.get(at))
            .map(|l| {
                ((l.baseline_y_pt - top) * paged_text::shape::ADVANCE_PRECISION).round() as i32
            })
            .max()
    }

    pub(super) fn apply_vertical_justification(&self, pages: &mut [BuiltPage]) {
        for (i, frame) in self.chain.iter().enumerate() {
            let Some(vj) = frame.vertical_justification else {
                continue;
            };
            if vj == paged_model::VerticalJustification::Top {
                continue;
            }
            let page = self.chain_pages[i];
            let (start, end, last_baseline_64) = match self.frame_cmd_ranges[i] {
                Some((start, end)) => (start, end, self.frame_max_baseline_64[i]),
                None => match self.blank_baseline_64(i, &pages[page]) {
                    Some(baseline) => (0, 0, baseline),
                    None => continue,
                },
            };
            // The text area ends the bottom inset above the frame's edge
            // (a stroke's share included, see `text_area_frame`).
            let frame_height_64 = ((frame.bounds.height() - inset_bottom(frame))
                * paged_text::shape::ADVANCE_PRECISION)
                .round() as i32;
            let used_64 = last_baseline_64 + self.frame_max_em_bottom_64[i];
            // W1.7 — the footnote pool reserves the bottom of the
            // frame, so vertical justification must distribute slack
            // against the reduced text area. Without this, Center /
            // Bottom / Justify would shove the body text back down into
            // the reserved band and the pool would overlap it again.
            let reserved_64 = self.reserved_footnote_64.get(i).copied().unwrap_or(0);
            let usable_64 = (frame_height_64 - reserved_64).max(0);
            let slack_64 = (usable_64 - used_64).max(0);
            if vj == paged_model::VerticalJustification::Justify {
                // JustifyAlign distributes the frame's slack as extra
                // space between paragraphs (NOT inside a paragraph —
                // that would distort leading). With < 2 paragraphs in
                // the frame or non-positive slack (overflow), the
                // result is identical to Top: nothing to shift.
                let segments = &self.paragraph_cmd_ranges[i];
                if slack_64 <= 0 || segments.len() < 2 {
                    continue;
                }
                let gaps = (segments.len() as i32 - 1).max(1);
                let gap_64 = slack_64 / gaps;
                if gap_64 == 0 {
                    continue;
                }
                for &(at, paragraph) in &self.frame_lines[i] {
                    if let Some(line) = pages[page].story_layout.get_mut(at) {
                        line.baseline_y_pt += (gap_64 * paragraph as i32) as f32
                            / paged_text::shape::ADVANCE_PRECISION;
                    }
                }
                let list = &mut pages[page].list;
                for (idx, &(seg_start, seg_end)) in segments.iter().enumerate() {
                    let dy_64 = gap_64 * idx as i32;
                    if dy_64 == 0 {
                        continue;
                    }
                    let dy_pt = dy_64 as f32 / paged_text::shape::ADVANCE_PRECISION;
                    let (sx, sy) = frame_down(frame, dy_pt);
                    list.map_transforms(seg_start..seg_end, |t| {
                        t.0[4] += sx;
                        t.0[5] += sy;
                    });
                }
                continue;
            }
            let dy_64 = match vj {
                paged_model::VerticalJustification::Center => slack_64 / 2,
                paged_model::VerticalJustification::Bottom => slack_64,
                _ => 0,
            };
            if dy_64 == 0 {
                continue;
            }
            let dy_pt = dy_64 as f32 / paged_text::shape::ADVANCE_PRECISION;
            // A line's record is upright, before the frame's turn.
            for &(at, _) in &self.frame_lines[i] {
                if let Some(line) = pages[page].story_layout.get_mut(at) {
                    line.baseline_y_pt += dy_pt;
                }
            }
            let (sx, sy) = frame_down(frame, dy_pt);
            pages[page].list.map_transforms(start..end, |t| {
                t.0[4] += sx;
                t.0[5] += sy;
            });
        }
    }
}

/// `dy` pt down a frame's text column, on the page: along the frame's own
/// vertical axis, which its linear part turns (a frame's lines are turned
/// with it, so their vertical justification is too).
fn frame_down(frame: &TextFrame, dy: f32) -> (f32, f32) {
    match frame.item_transform {
        Some(m) => (m[2] * dy, m[3] * dy),
        None => (0.0, dy),
    }
}
