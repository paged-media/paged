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

//! ADR 028, amendment of 2026-12-28 — a keep break is settled where it is
//! found, not one whole pass per break.
//!
//! The keeps fixpoint decides a break from real placement and lays the story
//! out again with it. Everything after a break moves, so a pass over a long
//! story used to settle about one page, and a 250-page Word document (widow
//! control on every paragraph) was laid out some two hundred times.
//!
//! While a pass runs, [`Settler`] keeps the emitter's state at the start of
//! the latest paragraphs. Once a paragraph and the one after it are placed,
//! its keep options are judged ([`super::keeps::paragraph_break`], the same
//! decision the whole-pass check makes). A break it needs is forced at once:
//! the output goes back to where the paragraph began and the pass continues
//! from there. A break only moves text after it, so each decision is taken on
//! the layout the finished pass has.
//!
//! The whole-pass check stays the judge: a pass that ends with a broken keep
//! option (one this module could not go back for, or that kept moving) is
//! laid out again as before.

use std::collections::VecDeque;

use super::footnotes::{rollback_page, snapshot_page, BodyStoryPageReset};
use super::keeps::paragraph_break;
use super::{anchored, BuiltPage, PipelineStats, StoryEmitter};

/// How many paragraph starts are kept. A break can make the paragraph before
/// it break a rule in turn (a run of headings), so the pass may go back more
/// than one paragraph; past this many the whole-pass check takes over.
const KEPT_STARTS: usize = 24;

#[cfg(test)]
thread_local! {
    /// Settle every break by whole passes, as before: the layout to compare
    /// this module's with.
    pub(super) static WHOLE_PASSES: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The emitter and the pages where one paragraph began.
struct Start {
    paragraph: usize,
    frame_idx: usize,
    y_cursor: i32,
    prev_line_height_64: Option<i32>,
    y_cursor_exact: Option<f64>,
    prev_line_height_exact: Option<f64>,
    numbered_counter: u32,
    prev_was_numbered: bool,
    list_levels: super::numbering::ListLevels,
    frame_first_line: Option<(u32, u32)>,
    last_placed_frame: Option<usize>,
    overset_reported: bool,
    force_overset: bool,
    overset_height_64: i64,
    footnote_counter: u32,
    footnote_scope: Option<usize>,
    struct_sub: u32,
    anchored_images: usize,
    breaks: usize,
    diagnostics: usize,
    floats: anchored::FloatState,
    /// The current frame's entries of the emitter's per-frame lists.
    cmd_range: Option<(usize, usize)>,
    max_baseline_64: i32,
    max_descent_64: i32,
    max_em_bottom_64: i32,
    paragraph_ranges: usize,
    placed_height_64: Option<i64>,
    /// The page of the current frame, or every page for a story whose
    /// anchored objects may land on another one.
    pages: Vec<(usize, BodyStoryPageReset)>,
    stats: PipelineStats,
}

pub(super) struct Settler {
    starts: VecDeque<Start>,
    /// Snapshot every page, not only the current one.
    all_pages: bool,
    /// Times the pass may still go back. A layout that keeps moving is left
    /// to the whole-pass check and its cap.
    left: usize,
}

impl Settler {
    /// `None` when the story's flow cannot be taken back to a paragraph's
    /// start: numbering shared with other stories, regions laid out by a
    /// span plan, or a chain that returns to an earlier page.
    pub(super) fn new(em: &StoryEmitter, story: &paged_model::Story) -> Option<Self> {
        #[cfg(test)]
        if WHOLE_PASSES.get() {
            return None;
        }
        let forward = em.chain_pages.windows(2).all(|w| w[0] <= w[1]);
        if !forward || em.cross_story_numbering.is_some() || !em.span_starts.is_empty() {
            return None;
        }
        Some(Self {
            starts: VecDeque::with_capacity(KEPT_STARTS),
            all_pages: story
                .paragraphs
                .iter()
                .any(|p| !p.anchored_frames.is_empty() || p.table.is_some()),
            left: 4 * em.chain.len() + 64,
        })
    }

    /// Keep the state paragraph `paragraph` begins in.
    pub(super) fn begin(
        &mut self,
        em: &StoryEmitter,
        pages: &[BuiltPage],
        paragraph: usize,
        stats: &PipelineStats,
    ) {
        if self.starts.len() == KEPT_STARTS {
            self.starts.pop_front();
        }
        let f = em.frame_idx.min(em.chain.len().saturating_sub(1));
        let page = em.chain_pages[f];
        self.starts.push_back(Start {
            paragraph,
            frame_idx: em.frame_idx,
            y_cursor: em.y_cursor,
            prev_line_height_64: em.prev_line_height_64,
            y_cursor_exact: em.y_cursor_exact,
            prev_line_height_exact: em.prev_line_height_exact,
            numbered_counter: em.numbered_counter,
            prev_was_numbered: em.prev_was_numbered,
            list_levels: em.list_levels.clone(),
            frame_first_line: em.frame_first_line,
            last_placed_frame: em.last_placed_frame,
            overset_reported: em.overset_reported,
            force_overset: em.force_overset,
            overset_height_64: em.overset_height_64,
            footnote_counter: em.footnote_counter,
            footnote_scope: em.footnote_scope,
            struct_sub: em.struct_sub,
            anchored_images: em.anchored_image_queue.len(),
            breaks: em.breaks.len(),
            diagnostics: em.diagnostics.len(),
            floats: em.floats.clone(),
            cmd_range: em.frame_cmd_ranges[f],
            max_baseline_64: em.frame_max_baseline_64[f],
            max_descent_64: em.frame_max_descent_64[f],
            max_em_bottom_64: em.frame_max_em_bottom_64[f],
            paragraph_ranges: em.paragraph_cmd_ranges[f].len(),
            placed_height_64: em.placed_height_64.get(&f).copied(),
            pages: if self.all_pages {
                pages.iter().map(snapshot_page).enumerate().collect()
            } else {
                vec![(page, snapshot_page(&pages[page]))]
            },
            stats: *stats,
        });
    }

    /// Judge paragraph `p`, placed together with the paragraph after it (if
    /// there is one). When a keep option needs a break this pass did not
    /// force, force it, take the output back to where `p` began and return
    /// `p`: the pass continues from there.
    pub(super) fn settle(
        &mut self,
        em: &mut StoryEmitter,
        pages: &mut [BuiltPage],
        story_start: &[BodyStoryPageReset],
        p: usize,
        stats: &mut PipelineStats,
    ) -> Option<usize> {
        let fresh = paragraph_break(&em.placements, &em.keep_specs, p, &em.reserved_footnote_64)?;
        let key = p as u32;
        if let Some(have) = em.forced_breaks.get(&key) {
            // The same break again: the pass forced it and it could not
            // help. An earlier line than an applied one wins, as in the
            // whole-pass check.
            if *have == fresh || (em.applied_breaks.contains(&key) && have.line <= fresh.line) {
                return None;
            }
        }
        let at = self.starts.iter().position(|s| s.paragraph == p)?;
        self.left = self.left.checked_sub(1)?;
        em.forced_breaks.insert(key, fresh);
        let start = self.starts.drain(at..).next()?;
        *stats = start.stats;
        start.restore(em, pages, story_start);
        Some(p)
    }
}

impl Start {
    fn restore(
        self,
        em: &mut StoryEmitter,
        pages: &mut [BuiltPage],
        story_start: &[BodyStoryPageReset],
    ) {
        let f = self.frame_idx.min(em.chain.len().saturating_sub(1));
        for (page, snap) in &self.pages {
            rollback_page(&mut pages[*page], snap);
        }
        if self.pages.len() == 1 {
            // Pages the chain reached since hold nothing of the story yet.
            let own = em.chain_pages[f];
            let mut last = own;
            for &page in &em.chain_pages[f + 1..] {
                if page != last && page != own {
                    rollback_page(&mut pages[page], &story_start[page]);
                    last = page;
                }
            }
        }
        for i in f + 1..em.chain.len() {
            em.frame_cmd_ranges[i] = None;
            em.frame_max_baseline_64[i] = 0;
            em.frame_max_descent_64[i] = 0;
            em.frame_max_em_bottom_64[i] = 0;
            em.paragraph_cmd_ranges[i].clear();
        }
        em.frame_cmd_ranges[f] = self.cmd_range;
        em.frame_max_baseline_64[f] = self.max_baseline_64;
        em.frame_max_descent_64[f] = self.max_descent_64;
        em.frame_max_em_bottom_64[f] = self.max_em_bottom_64;
        em.paragraph_cmd_ranges[f].truncate(self.paragraph_ranges);
        em.placed_height_64.retain(|&i, _| i < f);
        if let Some(h) = self.placed_height_64 {
            em.placed_height_64.insert(f, h);
        }
        em.frame_idx = self.frame_idx;
        em.y_cursor = self.y_cursor;
        em.prev_line_height_64 = self.prev_line_height_64;
        em.y_cursor_exact = self.y_cursor_exact;
        em.prev_line_height_exact = self.prev_line_height_exact;
        em.numbered_counter = self.numbered_counter;
        em.prev_was_numbered = self.prev_was_numbered;
        em.list_levels = self.list_levels;
        em.frame_first_line = self.frame_first_line;
        em.last_placed_frame = self.last_placed_frame;
        em.overset_reported = self.overset_reported;
        em.force_overset = self.force_overset;
        em.overset_height_64 = self.overset_height_64;
        em.footnote_counter = self.footnote_counter;
        em.footnote_scope = self.footnote_scope;
        em.struct_sub = self.struct_sub;
        em.anchored_image_queue.truncate(self.anchored_images);
        em.breaks.truncate(self.breaks);
        em.diagnostics.truncate(self.diagnostics);
        em.floats = self.floats;
        em.pending_footnotes.clear();
        em.inline_objects = None;
        em.paragraph_idx = self.paragraph as u32;
        em.placements.truncate(self.paragraph);
        em.keep_specs.truncate(self.paragraph);
        em.applied_breaks.retain(|&q| (q as usize) < self.paragraph);
    }
}
