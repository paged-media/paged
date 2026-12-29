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

//! The undo history over the wire (engine ADR 1030): several steps in one
//! round trip, a step withdrawn, a history that starts.

use super::*;

/// The timeline as the wire says it.
pub(super) fn undo_log_reply(log: paged_canvas::model::UndoLog) -> WorkerToMainKind {
    WorkerToMainKind::UndoLog {
        undo: log.undo.into_iter().map(Into::into).collect(),
        redo: log.redo.into_iter().map(Into::into).collect(),
        undo_len: log.undo_len as u32,
        redo_len: log.redo_len as u32,
        depth: log.depth as u32,
        evicted: log.evicted.min(u32::MAX as usize) as u32,
    }
}

/// The way a `history_jump` goes.
#[derive(Clone, Copy)]
pub(super) enum HistoryJump {
    Undo,
    Redo,
    Withdraw,
}

impl WorkerCore {
    /// v77 (engine ADR 1030) — `UndoTo` / `RedoTo`: several steps in one
    /// round trip, answered as one `UndoApplied` / `RedoApplied` over the
    /// union of the pages they touched. `WithdrawStep` is an undo that
    /// leaves no redo.
    pub(super) fn history_jump(
        &mut self,
        applied_seq: u64,
        jump: HistoryJump,
        clock: &Clock<'_>,
    ) -> (WorkerToMainKind, CacheEffect) {
        let Some(model) = self.model.as_mut() else {
            return (
                WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                },
                CacheEffect::None,
            );
        };
        let t0 = clock();
        let pages_before = page_table(model);
        let stepped = match jump {
            HistoryJump::Undo => model.undo_to(applied_seq),
            HistoryJump::Redo => model.redo_to(applied_seq),
            HistoryJump::Withdraw => model.withdraw_step(applied_seq),
        };
        match stepped {
            Ok(outcomes) if !outcomes.is_empty() => {
                // Several steps may touch several stories: repaint
                // everything rather than one story's pages.
                let effect = if outcomes.len() == 1 {
                    cache_effect_for_story(model, outcomes[0].affected_story_id.as_deref())
                } else {
                    CacheEffect::ClearAll
                };
                let mut page_ids: Vec<PageId> = Vec::new();
                for o in &outcomes {
                    for p in &o.page_ids {
                        if !page_ids.contains(p) {
                            page_ids.push(p.clone());
                        }
                    }
                }
                let last = outcomes.last().expect("not empty");
                let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                stats.rebuild_ms = (clock() - t0) as f32;
                stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                let pages_after = page_table(model);
                let page_structure_changed = pages_before != pages_after;
                let (page_sizes_pt, page_origins_pt) = if page_structure_changed {
                    let (sizes, origins) = page_grid(pages_after);
                    (Some(sizes), Some(origins))
                } else {
                    (None, None)
                };
                let steps = Some(outcomes.len() as u32);
                let kind = if matches!(jump, HistoryJump::Redo) {
                    WorkerToMainKind::RedoApplied {
                        redone_seq: last.undone_seq,
                        applied_seq: last.applied_seq,
                        text_selection: last.text_selection.clone(),
                        page_ids,
                        cache_stats: stats,
                        // Engine ADR 1389 — filled by `stamp_revision`.
                        doc_id: String::new(),
                        revision: 0,
                        steps,
                        page_structure_changed,
                        page_sizes_pt,
                        page_origins_pt,
                    }
                } else {
                    WorkerToMainKind::UndoApplied {
                        undone_seq: last.undone_seq,
                        applied_seq: last.applied_seq,
                        text_selection: last.text_selection.clone(),
                        page_ids,
                        cache_stats: stats,
                        // Engine ADR 1389 — filled by `stamp_revision`.
                        doc_id: String::new(),
                        revision: 0,
                        steps,
                        page_structure_changed,
                        page_sizes_pt,
                        page_origins_pt,
                    }
                };
                (kind, effect)
            }
            Ok(_) => (
                WorkerToMainKind::MutationFailed {
                    error: WorkerError::NotImplemented {
                        what: match jump {
                            HistoryJump::Undo => "undoTo: no step could be undone",
                            HistoryJump::Redo => "redoTo: no step could be redone",
                            HistoryJump::Withdraw => "withdrawStep: no step could be undone",
                        }
                        .to_string(),
                    },
                },
                CacheEffect::None,
            ),
            Err(error) => (
                WorkerToMainKind::MutationFailed { error },
                CacheEffect::None,
            ),
        }
    }

    /// v93 — every undo and redo step is dropped; the document stays.
    pub(super) fn start_history(&mut self) -> WorkerToMainKind {
        let Some(model) = self.model.as_mut() else {
            return WorkerToMainKind::MutationFailed {
                error: WorkerError::NoDocument,
            };
        };
        match model.start_history() {
            Ok(()) => undo_log_reply(model.undo_log(usize::MAX)),
            Err(error) => WorkerToMainKind::MutationFailed { error },
        }
    }
}
