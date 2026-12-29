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

//! The applied log: operations, undo and redo, amending and coalescing, and the history a
//! client lists and travels.

use super::*;

pub(super) fn story_id_of_text_op(op: &crate::mutate::TextOp) -> &str {
    match op {
        crate::mutate::TextOp::InsertText { story_id, .. } => story_id,
        crate::mutate::TextOp::DeleteRange { story_id, .. } => story_id,
        crate::mutate::TextOp::PutParagraphs { story_id, .. } => story_id,
    }
}

/// The story a logged mutation touched, when it touched one. A batch
/// reports the FIRST story any child edited — the reply carries a
/// single `affected_story_id`, and a mixed batch in practice pours into
/// one story (the caller batches to make one document edit atomic).
fn story_id_of_logged(entry: &LoggedMutation) -> Option<String> {
    match entry {
        LoggedMutation::Text { inverse, .. } => Some(story_id_of_text_op(inverse).to_string()),
        LoggedMutation::Frame(_) => None,
        LoggedMutation::Composite(children) => children.iter().find_map(story_id_of_logged),
        // App state, not story content.
        LoggedMutation::Defaults { .. } | LoggedMutation::AppState { .. } => None,
        LoggedMutation::Reverted(inner) => story_id_of_logged(inner),
    }
}

/// W1.24 (audit B19) — hard cap on the undo log's length.
///
/// `applied_log` is the **undo stack**: each entry pairs a forward op
/// with the pre-captured inverse that reverses it (see `undo` / `redo`).
/// It is NOT the save-back source (that is `source_idml` + the live
/// scene; `export_idml` re-serialises the current scene, never replays
/// the log) and NOT the determinism replay source (the determinism
/// tests build their own op list). So the only correctness contract the
/// log carries is: *the most recent N mutations can be undone.* Bounding
/// it to the N freshest entries therefore costs only the ability to undo
/// past the cap — a deliberate, documented trade most editors make
/// (InDesign itself bounds undo). We evict from the FRONT (oldest first)
/// so the freshest `CAP` mutations always stay undoable; the redo stack
/// is a transient of in-session undo and is not separately capped (it can
/// never exceed what was undone, which is bounded by the same cap).
///
/// 10_000 entries: at a generous ~1 KiB/entry (a `TextOp` inverse holds a
/// deleted-text `String`; a `Frame` inverse holds an `AppliedOperation`)
/// that is ~10 MiB worst case — well under the multi-MB `source_idml`
/// copy the model already holds, and far more undo depth than any human
/// session reaches. Pragmatic count cap over a byte-accounting scheme:
/// the per-entry size is bounded in practice and a count is O(1) to
/// enforce without walking the payloads.
///
/// The cap counts UNDO STEPS: a batch is one entry whatever its size and
/// whichever lane it takes (C-79 — the per-child lane used to apply the
/// cap to each child as it logged, mid-batch).
pub const MAX_APPLIED_LOG: usize = 10_000;

/// Every seq a step numbered `applied_seq` was known by, newest first
/// (see [`CanvasModel::amend_lineage`]).
fn lineage(origins: &[(u64, u64)], applied_seq: u64) -> Vec<u64> {
    let mut out = vec![applied_seq];
    let mut seq = applied_seq;
    // Newest first: an amend of an amended step was recorded later.
    for &(folded, amended) in origins.iter().rev() {
        if folded == seq {
            out.push(amended);
            seq = amended;
        }
    }
    out
}

/// How many amend renumberings the model remembers (engine ADR 1004
/// amendment): enough for every step a waiting script can have committed.
const AMEND_ORIGINS_CAP: usize = 256;

/// One entry in the applied / redo logs.
///
/// Phase B — generalized to hold both text edits (legacy `TextOp`
/// path) and frame mutations (canonical `paged_mutate::AppliedOperation`)
/// so a single Cmd-Z timeline covers both. The full convergence
/// (folding `TextOp` into `paged_mutate::Operation`) is tracked
/// separately and is **out of scope** for Phase B per the plan §3.5.
#[derive(Debug, Clone)]
pub struct AppliedRecord {
    pub applied_seq: u64,
    pub kind: LoggedMutation,
    /// Engine ADR 1030 — the step's name. Set by the entry point that
    /// logged it (the caller's explicit label, else the default of the
    /// wire mutation or gesture); `None` reads as the default of `kind`
    /// ([`crate::undo_label::for_logged`]).
    pub label: Option<crate::undo_label::UndoLabel>,
    /// Engine ADR 1394 — when the step was last written (milliseconds
    /// since the Unix epoch, the host's clock), stamped as it is logged;
    /// a step undone and redone keeps it. `None` until it is logged.
    pub at_ms: Option<f64>,
}

/// Engine ADR 1030 — one named step of the undo timeline.
#[derive(Debug, Clone, PartialEq)]
pub struct UndoLogEntry {
    /// The step's `applied_seq` — what `UndoTo` / `RedoTo` name.
    pub applied_seq: u64,
    pub label: crate::undo_label::UndoLabel,
    /// Engine ADR 1394 — the story the step edited, the page its text or
    /// item is on now, a snippet of the text it typed, deleted or
    /// formatted, and when it was written.
    pub story_id: Option<String>,
    pub page_id: Option<String>,
    pub snippet: Option<String>,
    pub at_ms: Option<f64>,
}

/// The wall clock, in milliseconds since the Unix epoch: the host's on
/// wasm, the system's natively.
#[cfg(target_arch = "wasm32")]
pub(super) fn now_ms() -> f64 {
    js_sys::Date::now()
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

/// The latest of the times `records` were written at.
fn latest(records: &[AppliedRecord]) -> Option<f64> {
    records.iter().filter_map(|r| r.at_ms).reduce(f64::max)
}

/// What a step says about itself in the history (engine ADR 1394).
#[derive(Default)]
struct StepFacts {
    story_id: Option<String>,
    /// The story and the paragraph the step's text stands in, for its page.
    paragraph: Option<(String, usize)>,
    /// An item the step changed, for its page when it has no text.
    item: Option<crate::element_selection::ElementId>,
    snippet: Option<String>,
}

/// At most this many characters of a step's text, whitespace collapsed.
const SNIPPET_CHARS: usize = 40;

fn snippet_of(text: &str) -> Option<String> {
    let collapsed: Vec<&str> = text.split_whitespace().collect();
    let joined = collapsed.join(" ");
    if joined.is_empty() {
        return None;
    }
    let mut out: String = joined.chars().take(SNIPPET_CHARS).collect();
    if joined.chars().count() > SNIPPET_CHARS {
        out.push('…');
    }
    Some(out)
}

/// Engine ADR 1030 — the named undo timeline ([`CanvasModel::undo_log`]).
#[derive(Debug, Clone, PartialEq)]
pub struct UndoLog {
    /// Oldest first; the last entry is the step an undo reverts.
    pub undo: Vec<UndoLogEntry>,
    /// Next redo first.
    pub redo: Vec<UndoLogEntry>,
    /// The whole log's length (`undo` may be cut to the limit).
    pub undo_len: usize,
    pub redo_len: usize,
    /// The history depth in force.
    pub depth: usize,
    /// Steps the depth evicted since the document opened (`0`: the oldest
    /// undo step is the document's first edit).
    pub evicted: usize,
}

// Boxing the large `Frame` payload would change this public, re-exported
// enum's variant signature and every construction/match site — out of
// scope for a lint pass. The undo log is short-lived, not bulk-allocated.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub enum LoggedMutation {
    /// Legacy text edit. `op` is the forward action; `inverse` is the
    /// pre-captured `TextOp` that reverses it. Both live in
    /// `crate::mutate`.
    Text {
        op: crate::mutate::TextOp,
        inverse: crate::mutate::TextOp,
    },
    /// Frame / structural mutation routed through `paged_mutate::apply`.
    /// The `AppliedOperation` already pairs op + inverse + invalidation.
    Frame(paged_mutate::AppliedOperation),
    /// One `Mutation::Batch` whose children did NOT all belong to the
    /// same lane — see `apply_mixed_batch`. Holds each child's own log
    /// entry in APPLIED order, so undo replays their inverses in
    /// reverse and redo replays their forward ops in order. Collapsing
    /// them into one record is what makes a batch ONE undo step for the
    /// user, which is the whole reason a plugin batches.
    Composite(Vec<LoggedMutation>),
    /// C-15 — a `SetDocumentDefaults` that ran as a batch CHILD. The
    /// defaults are app state with no `Operation` form, so they have
    /// their own tiny lane: `prev` is the triple the batch replaced and
    /// `next` the one it wrote. Only the composite reaches this — a
    /// standalone `setDocumentDefaults` stays what it always was
    /// (applied, not undoable, no log entry). Inside a batch it MUST be
    /// reversible, or a failing sibling would leave the defaults changed
    /// and the batch half-applied, which is exactly what C-14's
    /// all-or-nothing promise rules out.
    Defaults {
        prev: DocumentDefaults,
        next: DocumentDefaults,
    },
    /// v71 (ADR 132) — an application-state write that arrived as a
    /// `Mutation::Set`: colour settings, proof setup, an ink setting, the
    /// standard-Lab flag or the document defaults. Written by their own
    /// mutation these stay unlogged app state, but a `Set` promises its
    /// caller ONE undo step — and an undo that pops nothing of its own
    /// pops the PREVIOUS edit instead. `prev` is the same mutation built
    /// from the state the write replaced (whole-state, so replaying it
    /// is the exact inverse); `next` is what the `Set` resolved to.
    AppState {
        prev: Box<Mutation>,
        next: Box<Mutation>,
    },
    /// v77 (engine ADR 1030) — a step that REVERSES the steps it holds:
    /// applying it reverts `inner`, undoing it replays `inner`. A snapshot
    /// restore (`restore_to`) logs the steps it walked back as one of
    /// these, so going back to a snapshot is ONE new undo step instead of a
    /// move along the history (the steps it reverted stay recoverable).
    Reverted(Box<LoggedMutation>),
}

impl CanvasModel {
    /// Phase B — apply a canonical `paged_mutate::Operation` (frame
    /// mutation, fill, etc.), rebuild, push to the unified undo log.
    /// The bridge from `Mutation::MoveFrame` / `ResizeFrame` (channel
    /// envelope) lands here.
    ///
    /// Returns the dirty page set + the underlying `AppliedOperation`
    /// so the caller can also feed the LOD-cache invalidation hint.
    pub fn apply_operation(
        &mut self,
        op: paged_mutate::Operation,
    ) -> Result<FrameMutationOutcome, crate::channel::WorkerError> {
        self.apply_operation_with(op, &[])
    }

    /// [`Self::apply_operation`], then — engine ADR 200, amended
    /// 2026-11-18 — each of `stories` (what a `deleteFrame { withStory }`
    /// named) the op left held by nothing is removed in the same undo step.
    pub(super) fn apply_operation_with(
        &mut self,
        op: paged_mutate::Operation,
        stories: &[String],
    ) -> Result<FrameMutationOutcome, crate::channel::WorkerError> {
        // A gesture's own commit applies after it has let go of the
        // document (`commit_gesture` takes the session first).
        self.refuse_during_gesture()?;
        // Engine ADR 1399 — a picture field's zoom bounds hold what the
        // session asks for; the refit below is the author's own fit.
        self.refuse_zoom(&op)?;
        // W1.24 (audit B18) — time the scene edit; the rebuild folds it
        // into RebuildStats.op_apply_ms.
        let t_op = phase_now();
        // Engine ADR 1000 — every user edit that becomes an `Operation`
        // reaches here (a gesture's commit too) and is checked against the
        // session's policy as it was asked for; undo and redo apply their
        // inverses elsewhere, unchecked.
        paged_mutate::check(&self.scene, &op, &self.session_policy)
            .map_err(frame_mutation_error)?;
        // Engine ADR 1397 — an auto-fit frame's resize refits its picture
        // in the same step. That refit is the author's own fitting, so it
        // joins after the check and needs no grant of its own.
        let op = self.with_auto_fit(op);
        // Classified against the scene the op is about to change: a paint
        // property cannot move an item into or out of a story.
        let invalidation = if self.paints_a_plain_page_item(&op) {
            Invalidation::PageItemPaint
        } else {
            Invalidation::Everything
        };
        // The pages a paint write on plain page items can change, read
        // before the op runs (see `paint_pages`).
        let paint_pages = match invalidation {
            Invalidation::PageItemPaint => self.paint_pages(&op),
            _ => None,
        };
        let placed_before =
            (!stories.is_empty()).then(|| crate::unheld_stories::placed(&self.scene));
        let applied = paged_mutate::apply(&mut self.scene, &op).map_err(frame_mutation_error)?;
        let applied = match placed_before {
            Some(before) => {
                crate::unheld_stories::drop_unheld(&mut self.scene, &before, stories, applied)
            }
            None => applied,
        };
        self.stage_op_apply_ms(phase_elapsed_ms(t_op));
        // Perf-MasterText + Perf-BodyStory — committed mutations
        // can shift the per-page pool state (Alt-duplicate inserts
        // a new frame whose path the frame pass emits earlier,
        // path-topology mutations change anchor counts, etc.).
        // The cached relative-path-id rebase only stays valid
        // when those earlier passes produce the same pool state.
        // Clear both caches; the post-rebuild fresh capture
        // re-pins. Gesture-driven update_gesture mutates the
        // scene directly without going through apply_operation,
        // so the cache survives the whole drag.
        //
        // The exception is a write that only repaints one page item
        // carrying no text (`Invalidation::PageItemPaint`): clearing the
        // caches for it re-emitted EVERY story (52 on the annual-scale
        // workload, against 2 for a keystroke), and the pool-state risk
        // above is what the per-page print on each hit now checks.
        self.commit_and_rebuild(invalidation).map_err(|e| {
            crate::channel::WorkerError::NotImplemented {
                what: format!("rebuild after frame mutation: {e}"),
            }
        })?;
        let applied_seq = self.bump_applied_seq();
        // Every page, unless the write only repainted plain page items
        // whose spreads' pages are all known: then those pages. A narrowed
        // set that names no built page is not trusted.
        let narrowed: Vec<PageId> = paint_pages
            .map(|on| {
                self.built
                    .pages
                    .iter()
                    .filter(|p| on.contains(&p.id))
                    .map(|p| p.id.clone())
                    .collect()
            })
            .unwrap_or_default();
        let page_ids: Vec<PageId> = if narrowed.is_empty() {
            self.built.pages.iter().map(|p| p.id.clone()).collect()
        } else {
            narrowed
        };
        // W1.24 (B19) — capped push (oldest-evicted).
        self.push_applied(AppliedRecord {
            applied_seq,
            kind: LoggedMutation::Frame(applied.clone()),
            label: None,
            at_ms: None,
        });
        self.redo_log.clear();
        Ok(FrameMutationOutcome {
            applied_seq,
            page_ids,
            applied,
            reflow: None,
        })
    }

    /// Undo the most recent applied mutation. Phase 3 Item 7 —
    /// applies the cached inverse + rebuilds + pushes onto the redo
    /// stack. Phase B — handles both text and frame variants of the
    /// unified log.
    ///
    /// The record leaves the undo log only once its inverse has run: an
    /// inverse the scene refuses changes nothing, and the record stays
    /// where it was (popped first, it was lost from both logs).
    pub fn undo(&mut self) -> Option<UndoOutcome> {
        // Engine ADR 1300 — the history waits for an active gesture; a host
        // asks `refuse_during_gesture` first for the typed refusal.
        if self.active_gesture.is_some() {
            return None;
        }
        let rec = self.applied_log.pop()?;
        let mut invalidation = Invalidation::Everything;
        let reverted: Option<Option<String>> = match &rec.kind {
            LoggedMutation::Text { op: _, inverse } => {
                let edit = crate::mutate::edit_span(inverse, &self.scene);
                crate::mutate::apply(&mut self.scene, inverse)
                    .ok()
                    .map(|_| {
                        invalidation = Invalidation::Text {
                            story: story_id_of_text_op(inverse).to_string(),
                            edit,
                        };
                        Some(story_id_of_text_op(inverse).to_string())
                    })
            }
            LoggedMutation::Frame(applied) => {
                // Undoing a repaint is a repaint: see `apply_operation`.
                if self.paints_a_plain_page_item(&applied.inverse) {
                    invalidation = Invalidation::PageItemPaint;
                }
                paged_mutate::apply(&mut self.scene, &applied.inverse)
                    .ok()
                    .map(|_| None)
            }
            // One batch = one undo step: reverse its children newest
            // first, the same order `apply_mixed_batch` rolls back in.
            LoggedMutation::Composite(children) => {
                for child in children.iter().rev() {
                    self.revert_logged(child);
                }
                Some(children.iter().find_map(story_id_of_logged))
            }
            // C-15 — a top-level `Defaults` record cannot occur (only a
            // batch child logs one), but undo stays total rather than
            // silently skipping a record it cannot classify.
            LoggedMutation::Defaults { .. } | LoggedMutation::AppState { .. } => {
                self.revert_logged(&rec.kind);
                Some(None)
            }
            // ADR 1030 — undoing a restore replays what it reverted.
            LoggedMutation::Reverted(inner) => {
                self.revert_logged(&rec.kind);
                Some(story_id_of_logged(inner))
            }
        };
        let Some(affected_story_id) = reverted else {
            // The scene is as it was: so is the history.
            self.applied_log.push(rec);
            return None;
        };
        self.amend_anchor = None;
        self.history_moves += 1;
        // From here the scene holds the undone state, so the record is a
        // redo step whatever the rebuild says.
        let undone_seq = rec.applied_seq;
        let text_selection = super::text_history::undone_text(&rec.kind);
        self.redo_log.push(rec);
        // Perf-MasterText + Perf-BodyStory — undo replays an inverse
        // through the same scene paths as the forward commit, so the
        // same invariant applies: a content-only text inverse keeps the
        // body-story signature matching (the stale pre-undo emit would
        // splice back in), and a structural inverse (page remove, frame
        // re-insert) shifts page indices under the cached per-page
        // deltas. Mirror apply_mutation / apply_operation.
        self.commit_and_rebuild(invalidation).ok()?;
        let applied_seq = self.bump_applied_seq();
        let page_ids: Vec<PageId> = self.dirty_page_ids();
        Some(UndoOutcome {
            undone_seq,
            applied_seq,
            page_ids,
            affected_story_id,
            text_selection,
        })
    }

    /// Redo the most-recently-undone mutation. Phase 3 Item 7. Phase B
    /// — handles both text and frame variants.
    ///
    /// Like [`Self::undo`], the record leaves the redo log only once it has
    /// replayed: a replay the scene refuses leaves scene and history as
    /// they were.
    pub fn redo(&mut self) -> Option<UndoOutcome> {
        if self.active_gesture.is_some() {
            return None;
        }
        let rec = self.redo_log.pop()?;
        let mut invalidation = Invalidation::Everything;
        let replayed: Option<(LoggedMutation, Option<String>)> = match &rec.kind {
            LoggedMutation::Text { op, inverse: _ } => {
                let edit = crate::mutate::edit_span(op, &self.scene);
                crate::mutate::apply(&mut self.scene, op)
                    .ok()
                    .map(|applied| {
                        invalidation = Invalidation::Text {
                            story: story_id_of_text_op(op).to_string(),
                            edit,
                        };
                        (
                            LoggedMutation::Text {
                                op: op.clone(),
                                inverse: applied.inverse,
                            },
                            Some(story_id_of_text_op(op).to_string()),
                        )
                    })
            }
            LoggedMutation::Frame(prev_applied) => {
                if self.paints_a_plain_page_item(&prev_applied.op) {
                    invalidation = Invalidation::PageItemPaint;
                }
                paged_mutate::apply(&mut self.scene, &prev_applied.op)
                    .ok()
                    .map(|applied| (LoggedMutation::Frame(applied), None))
            }
            // Redo replays the children FORWARD, in the order they were
            // originally applied, and re-captures their inverses (a
            // text op's inverse depends on the state it ran against).
            // `replay_logged` takes back the children already replayed
            // when a later one fails.
            LoggedMutation::Composite(children) => self.replay_logged(&rec.kind).map(|kind| {
                let sid = children.iter().find_map(story_id_of_logged);
                (kind, sid)
            }),
            // C-15 — see `undo`: unreachable as a top-level record, kept
            // total.
            LoggedMutation::Defaults { .. } | LoggedMutation::AppState { .. } => {
                self.replay_logged(&rec.kind).map(|kind| (kind, None))
            }
            LoggedMutation::Reverted(inner) => self
                .replay_logged(&rec.kind)
                .map(|kind| (kind, story_id_of_logged(inner))),
        };
        let Some((new_kind, affected_story_id)) = replayed else {
            // The scene is as it was: so is the history.
            self.redo_log.push(rec);
            return None;
        };
        self.history_moves += 1;
        let redone_seq = rec.applied_seq;
        let text_selection = super::text_history::redone_text(&new_kind);
        // From here the scene holds the redone state, so the record is an
        // undo step whatever the rebuild says.
        // W1.24 (B19) — capped push (oldest-evicted). A redo can only
        // re-grow the log up to the cap; the front-eviction here is the
        // same as the forward paths.
        self.push_applied(AppliedRecord {
            applied_seq: redone_seq,
            kind: new_kind,
            label: rec.label,
            at_ms: rec.at_ms,
        });
        // Engine ADR 1004 — history moved: the replayed entry is not one a
        // follow-up write may join.
        self.amend_anchor = None;
        // Perf-MasterText + Perf-BodyStory — same invariant as undo():
        // the replayed op mutates content/structure under the caches.
        self.commit_and_rebuild(invalidation).ok()?;
        let applied_seq = self.bump_applied_seq();
        let page_ids: Vec<PageId> = self.dirty_page_ids();
        Some(UndoOutcome {
            undone_seq: redone_seq,
            applied_seq,
            page_ids,
            affected_story_id,
            text_selection,
        })
    }

    /// Number of mutations in the undo log (read-only inspection
    /// for debug UI + tests).
    pub fn applied_log_len(&self) -> usize {
        self.applied_log.len()
    }

    pub fn redo_log_len(&self) -> usize {
        self.redo_log.len()
    }

    /// v71 (ADR 323 script bridge) — the fold a suspended script needs:
    /// of the records logged after `mark`, fold each contiguous run that
    /// `is_own` claims into ONE `Composite`, and leave every other record
    /// where it is. A foreign record (a UI edit made while the script
    /// waited on the host, a redo re-logging an older seq) therefore ends
    /// a run: it is never swallowed into the script's step, and the
    /// script's writes on either side of it stay separate steps, so undo
    /// still reverses edits in the order they were made. Returns how many
    /// records were folded away. A step a follow-up write amended (engine
    /// ADR 1004) is claimed by any seq it was known by.
    pub fn group_undo_runs_since(&mut self, mark: u64, is_own: impl Fn(u64) -> bool) -> usize {
        let start = self
            .applied_log
            .iter()
            .rposition(|r| r.applied_seq <= mark)
            .map_or(0, |i| i + 1);
        if self.applied_log.len() - start < 2 {
            return 0;
        }
        let tail: Vec<AppliedRecord> = self.applied_log.drain(start..).collect();
        let n = tail.len();
        let mut run: Vec<AppliedRecord> = Vec::new();
        let flush = |log: &mut Vec<AppliedRecord>, run: &mut Vec<AppliedRecord>| match run.len() {
            0 => {}
            1 => log.append(run),
            _ => {
                let applied_seq = run.last().map_or(mark, |r| r.applied_seq);
                let at_ms = latest(run);
                let children = run.drain(..).map(|r| r.kind).collect();
                log.push(AppliedRecord {
                    applied_seq,
                    kind: LoggedMutation::Composite(children),
                    label: Some(crate::undo_label::for_script()),
                    at_ms,
                });
            }
        };
        for rec in tail {
            // A step a follow-up write amended carries the amend's seq; it
            // is the script's own when any seq it was known by is.
            let own = lineage(&self.amend_origins, rec.applied_seq)
                .into_iter()
                .any(&is_own);
            if own {
                run.push(rec);
            } else {
                flush(&mut self.applied_log, &mut run);
                self.applied_log.push(rec);
            }
        }
        flush(&mut self.applied_log, &mut run);
        n - (self.applied_log.len() - start)
    }

    /// Engine ADR 1004 — may a write still join the undo entry
    /// `applied_seq`? Only while that entry is the top of the undo log, it
    /// was put there by a forward write (not by a redo), and no undo or redo
    /// has run since. Answers the log length the amending write starts from
    /// ([`Self::fold_amend`] takes it back).
    pub fn check_amend(&self, applied_seq: u64) -> Result<usize, crate::channel::WorkerError> {
        let refuse = |reason: &str| crate::channel::WorkerError::NotAmendable {
            applied_seq,
            reason: reason.to_string(),
        };
        let Some(top) = self.applied_log.last() else {
            return Err(refuse("the undo history is empty"));
        };
        if top.applied_seq != applied_seq {
            return Err(refuse(
                "it is no longer the last step in the undo history (a newer step, or an undo, came after it)",
            ));
        }
        if self.amend_anchor != Some(applied_seq) {
            return Err(refuse("an undo or a redo ran since it was committed"));
        }
        Ok(self.applied_log.len())
    }

    /// Engine ADR 1004 — fold what an amending write logged into the entry
    /// it amends: the entry below `base` and every record from `base` on
    /// become ONE `Composite`, numbered `applied_seq` (the amending write's
    /// own), which stays amendable. A write that logged nothing only
    /// renumbers the entry, so the seq its reply carries always names the
    /// top of the log.
    pub fn fold_amend(&mut self, base: usize, applied_seq: u64) {
        if base == 0 || base > self.applied_log.len() {
            return;
        }
        let records: Vec<AppliedRecord> = self.applied_log.drain(base - 1..).collect();
        // Engine ADR 1030 — the amended step keeps its name: the write that
        // joined it is a consequence of the edit, not a new edit.
        let label = records.first().map(|first| {
            first
                .label
                .clone()
                .unwrap_or_else(|| crate::undo_label::for_logged(&first.kind))
        });
        if let Some(first) = records.first() {
            if first.applied_seq != applied_seq {
                self.amend_origins.push((applied_seq, first.applied_seq));
                if self.amend_origins.len() > AMEND_ORIGINS_CAP {
                    let excess = self.amend_origins.len() - AMEND_ORIGINS_CAP;
                    self.amend_origins.drain(..excess);
                }
            }
        }
        let at_ms = latest(&records);
        let mut children = Vec::new();
        for rec in records {
            match rec.kind {
                LoggedMutation::Composite(inner) => children.extend(inner),
                other => children.push(other),
            }
        }
        // Engine ADR 1517 — letters typed one after the other are one
        // insertion: the run of a word is that word.
        let mut children = super::text_history::join_typed(children);
        let kind = if children.len() == 1 {
            children.pop().expect("one child")
        } else {
            LoggedMutation::Composite(children)
        };
        self.applied_log.push(AppliedRecord {
            applied_seq,
            kind,
            label,
            at_ms,
        });
        self.redo_log.clear();
        self.amend_anchor = Some(applied_seq);
    }

    /// v80 (engine ADR 1304) — the step a write keyed `key` joins: the
    /// open run's, when the run has that key and its step is still the
    /// amendable top of the history (no step, undo or redo came after it).
    /// `None` ⇒ the write starts a step (and a run).
    pub fn coalesce_base(&self, key: &str) -> Option<usize> {
        let (run, applied_seq) = self.coalesce.as_ref()?;
        if run != key {
            return None;
        }
        self.check_amend(*applied_seq).ok()
    }

    /// v80 (engine ADR 1304) — the run keyed `key` now ends in the step
    /// `applied_seq`.
    pub fn note_coalesced(&mut self, key: &str, applied_seq: u64) {
        self.coalesce = Some((key.to_string(), applied_seq));
    }

    /// v80 (engine ADR 1304) — the open run of coalescing writes: its key
    /// and the step it ends in.
    pub fn coalesce_run(&self) -> Option<(String, u64)> {
        self.coalesce.clone()
    }

    /// v80 (engine ADR 1304) — put back a run a write took down: a keyed
    /// write that was refused leaves the run as it found it.
    pub fn restore_coalesce_run(&mut self, run: Option<(String, u64)>) {
        self.coalesce = run;
    }

    /// v80 (engine ADR 1304) — end the open run of coalescing writes (only
    /// the run keyed `key`, when given). Returns the step it ended in.
    pub fn end_coalesce(&mut self, key: Option<&str>) -> Option<u64> {
        match (&self.coalesce, key) {
            (Some((run, _)), Some(key)) if run != key => None,
            _ => self.coalesce.take().map(|(_, seq)| seq),
        }
    }

    /// How many undos and redos have run on this model (engine ADR 1004
    /// amendment): a script compares it before and after, and a run that
    /// moved the history reports no step to amend.
    pub fn history_moves(&self) -> u64 {
        self.history_moves
    }

    /// Engine ADR 1004 (amendment 2026-10-23) — every seq the step now
    /// numbered `applied_seq` was known by: itself, then the seq it had
    /// before each amend, oldest last. A step never amended answers itself.
    pub fn amend_lineage(&self, applied_seq: u64) -> Vec<u64> {
        lineage(&self.amend_origins, applied_seq)
    }

    /// Engine ADR 1004 (amendment 2026-10-23) — the step a run of writes
    /// that began after `mark` ended in, when it is ONE step a follow-up
    /// write may still join: the only undo entry logged after `mark`, at
    /// the top of the log, put there by a forward write with no undo or
    /// redo since. `None` otherwise (nothing logged, several steps, a
    /// history move). A script reply reports it, so the change it made can
    /// be amended as an edit's can.
    pub fn sole_step_since(&self, mark: u64) -> Option<u64> {
        let top = self.applied_log.last()?;
        if self.amend_anchor != Some(top.applied_seq) || top.applied_seq <= mark {
            return None;
        }
        let below = self.applied_log.len().checked_sub(2);
        if below.is_some_and(|i| self.applied_log[i].applied_seq > mark) {
            return None;
        }
        Some(top.applied_seq)
    }

    /// Engine ADR 1004 — apply `mutation` as part of the undo entry
    /// `applied_seq` instead of as a step of its own: one undo reverts
    /// both, one redo replays both. Refused (`NotAmendable`, nothing
    /// applied) when [`Self::check_amend`] refuses. The outcome's
    /// `applied_seq` names the amended entry from then on, so a further
    /// write can amend it again.
    pub fn apply_mutation_amending(
        &mut self,
        mutation: &Mutation,
        applied_seq: u64,
    ) -> Result<MutationOutcome, crate::channel::WorkerError> {
        let base = self.check_amend(applied_seq)?;
        let outcome = self.apply_mutation(mutation)?;
        self.fold_amend(base, outcome.applied_seq);
        Ok(outcome)
    }

    /// Engine ADR 1300 — a gesture holds the document: while one is active
    /// every write, undo, redo and script is refused whole, so nothing
    /// lands between its preview and its commit (`UXI-INV-008`,
    /// `UXI-GST-012`, `UXI-MUT-012`). The gesture's own updates, commit and
    /// cancel are the only doors in until it settles.
    pub fn refuse_during_gesture(&self) -> Result<(), crate::channel::WorkerError> {
        match self.active_gesture.as_ref() {
            Some(session) => Err(crate::channel::WorkerError::GestureInProgress {
                handle: session.handle,
            }),
            None => Ok(()),
        }
    }

    /// Engine ADR 1030 — is the step `applied_seq` the top of the undo log?
    pub(super) fn top_step_is(&self, applied_seq: u64) -> bool {
        self.applied_log
            .last()
            .is_some_and(|r| r.applied_seq == applied_seq)
    }

    /// Engine ADR 1030 — name the undo step `applied_seq`, when it is the
    /// top of the undo log (the step a write just made). Returns whether it
    /// was named; a write that logged no step names nothing.
    pub fn set_step_label(
        &mut self,
        applied_seq: u64,
        label: crate::undo_label::UndoLabel,
    ) -> bool {
        match self.applied_log.last_mut() {
            Some(top) if top.applied_seq == applied_seq => {
                top.label = Some(label);
                true
            }
            _ => false,
        }
    }

    /// Engine ADR 1030 — the history depth: how many undo steps the log
    /// keeps (oldest evicted first). [`MAX_APPLIED_LOG`] unless a host set
    /// less with [`Self::set_history_depth`].
    pub fn history_depth(&self) -> usize {
        self.history_depth
    }

    /// Engine ADR 1030 — keep at most `depth` undo steps (clamped to
    /// `1..=MAX_APPLIED_LOG`); a shallower depth evicts the oldest steps
    /// now. Returns the depth in force.
    pub fn set_history_depth(&mut self, depth: usize) -> usize {
        self.history_depth = depth.clamp(1, MAX_APPLIED_LOG);
        self.enforce_applied_log_cap();
        self.history_depth
    }

    /// Engine ADR 1030 — the named undo timeline: the newest `limit` undo
    /// steps, OLDEST FIRST (the last one is the step an undo reverts), and
    /// the newest `limit` redo steps in the order redo replays them (the
    /// first is the next redo).
    pub fn undo_log(&self, limit: usize) -> UndoLog {
        let paragraph_pages = std::cell::OnceCell::new();
        let entry = |r: &AppliedRecord| {
            let facts = self.step_facts(&r.kind);
            let page_id = match (&facts.paragraph, &facts.item) {
                (Some((story, pi)), _) => paragraph_pages
                    .get_or_init(|| self.built.paragraph_pages())
                    .get(story.as_str())
                    .and_then(|m| {
                        // The paragraph's page, else the nearest laid-out
                        // one before it (an empty paragraph sets no line).
                        (0..=*pi).rev().find_map(|i| m.get(&i).copied())
                    })
                    .and_then(|i| self.built.pages.get(i))
                    .map(|p| p.id.as_str().to_string()),
                (None, Some(item)) => self.item_page_id(item),
                (None, None) => None,
            };
            UndoLogEntry {
                applied_seq: r.applied_seq,
                label: r
                    .label
                    .clone()
                    .unwrap_or_else(|| crate::undo_label::for_logged(&r.kind)),
                story_id: facts.story_id,
                page_id,
                snippet: facts.snippet,
                at_ms: r.at_ms,
            }
        };
        let start = self.applied_log.len().saturating_sub(limit);
        UndoLog {
            undo: self.applied_log[start..].iter().map(entry).collect(),
            redo: self.redo_log.iter().rev().take(limit).map(entry).collect(),
            undo_len: self.applied_log.len(),
            redo_len: self.redo_log.len(),
            depth: self.history_depth,
            evicted: self.evicted_steps,
        }
    }

    /// Engine ADR 1030 — undo every step down to and including
    /// `applied_seq`, in one call. Refused (nothing undone) when that seq is
    /// not on the undo log. Answers each step's outcome, newest first; an
    /// undo that fails mid-way stops there and answers the steps it made.
    pub fn undo_to(
        &mut self,
        applied_seq: u64,
    ) -> Result<Vec<UndoOutcome>, crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        if !self
            .applied_log
            .iter()
            .any(|r| r.applied_seq == applied_seq)
        {
            return Err(crate::channel::WorkerError::NotImplemented {
                what: format!("undoTo: step {applied_seq} is not on the undo log"),
            });
        }
        self.walk_history(applied_seq, Self::undo)
    }

    /// v93 (engine ADR 1030, amendment) — take back the step `applied_seq`
    /// and forget it: undone, and not on the redo log. For a caller whose
    /// action failed part-way, so Redo never brings back a half of it.
    /// What joined the step since (a rebuild that amended it) goes with it.
    /// Refused (`NotAmendable`, nothing undone) unless the step is the last
    /// one and no undo or redo has run since, as an amend is.
    pub fn withdraw_step(
        &mut self,
        applied_seq: u64,
    ) -> Result<Vec<UndoOutcome>, crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        // The number the step has now, if amends renumbered it.
        let applied_seq = self
            .applied_log
            .last()
            .map(|top| top.applied_seq)
            .filter(|top| self.amend_lineage(*top).contains(&applied_seq))
            .unwrap_or(applied_seq);
        self.check_amend(applied_seq)?;
        let undone = self.walk_history(applied_seq, Self::undo)?;
        // The step cleared the redo log when it was made: what is there now
        // is the step itself.
        if self
            .redo_log
            .last()
            .is_some_and(|r| r.applied_seq == applied_seq)
        {
            self.redo_log.pop();
        }
        Ok(undone)
    }

    /// v93 (engine ADR 1030, amendment) — the document as it is now is how
    /// it was made: its history begins here. Every step is dropped, undo
    /// and redo, and none can be amended; the document is not changed.
    pub fn start_history(&mut self) -> Result<(), crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        self.applied_log.clear();
        self.redo_log.clear();
        self.amend_anchor = None;
        self.amend_origins.clear();
        self.coalesce = None;
        self.evicted_steps = 0;
        Ok(())
    }

    /// Engine ADR 1030 — redo every step up to and including
    /// `applied_seq`, in one call. Refused (nothing redone) when that seq
    /// is not on the redo log.
    pub fn redo_to(
        &mut self,
        applied_seq: u64,
    ) -> Result<Vec<UndoOutcome>, crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        if !self.redo_log.iter().any(|r| r.applied_seq == applied_seq) {
            return Err(crate::channel::WorkerError::NotImplemented {
                what: format!("redoTo: step {applied_seq} is not on the redo log"),
            });
        }
        self.walk_history(applied_seq, Self::redo)
    }

    /// Take history steps one way (`step` is [`Self::undo`] or
    /// [`Self::redo`]) until `applied_seq` has moved, on one build: the
    /// steps change the scene, and the layout is built once for where they
    /// end. Every outcome names the pages that build changed.
    fn walk_history(
        &mut self,
        applied_seq: u64,
        step: fn(&mut Self) -> Option<UndoOutcome>,
    ) -> Result<Vec<UndoOutcome>, crate::channel::WorkerError> {
        let outer = std::mem::replace(&mut self.rebuild_deferred, true);
        let mut out = Vec::new();
        while let Some(outcome) = step(self) {
            let done = outcome.undone_seq == applied_seq;
            out.push(outcome);
            if done {
                break;
            }
        }
        self.rebuild_deferred = outer;
        if !outer {
            self.settle_owed_build("history")?;
            let page_ids = self.dirty_page_ids();
            for outcome in &mut out {
                outcome.page_ids.clone_from(&page_ids);
            }
        }
        Ok(out)
    }

    /// Engine ADR 1030 — make the document what it was right after the step
    /// `applied_seq` (`0`: before the oldest step on the undo log — the
    /// opened document while nothing was evicted), as ONE new undo step
    /// named `label` (default "Restore"). A step on the undo log is reached
    /// by reverting the newer steps: they stay on the undo log, and the
    /// restore is one [`LoggedMutation::Reverted`] step on top of them, so
    /// undoing it brings them back and the history stays whole. A step on
    /// the redo log is reached by replaying the steps up to it (logged as
    /// one step). Either
    /// way the redo log is cleared, as by any new step. Refused (nothing
    /// moves) when `applied_seq` is on neither log or is the current step.
    pub fn restore_to(
        &mut self,
        applied_seq: u64,
        label: Option<&str>,
    ) -> Result<Vec<UndoOutcome>, crate::channel::WorkerError> {
        self.refuse_during_gesture()?;
        let refuse = |what: &str| crate::channel::WorkerError::NotImplemented {
            what: format!("restoreTo: {what}"),
        };
        let current = self.applied_log.last().map_or(0, |r| r.applied_seq);
        if applied_seq == current {
            return Err(refuse("the document is already at that step"));
        }
        let on_undo = applied_seq == 0
            || self
                .applied_log
                .iter()
                .any(|r| r.applied_seq == applied_seq);
        let (outcomes, kind) = if on_undo {
            // The first step newer than the target is the last to revert.
            let first_newer = self
                .applied_log
                .iter()
                .find(|r| r.applied_seq > applied_seq)
                .map(|r| r.applied_seq)
                .ok_or_else(|| refuse("no step is newer than that one"))?;
            let outcomes = self.undo_to(first_newer)?;
            let n = outcomes.len().min(self.redo_log.len());
            // The redo log's tail holds them newest-undone LAST, i.e. the
            // oldest step last: reversed, they are in apply order.
            let walked: Vec<AppliedRecord> = self
                .redo_log
                .split_off(self.redo_log.len() - n)
                .into_iter()
                .rev()
                .collect();
            // They go back on the undo log as they were — the restore is a
            // step ON TOP of the history, which therefore stays whole: the
            // step below the restore is the one the user went back from.
            // The scene is the snapshot's meanwhile; the `Reverted` step
            // pushed next is what makes the log and the scene agree.
            let mut steps: Vec<LoggedMutation> = walked.iter().map(|r| r.kind.clone()).collect();
            for rec in walked {
                self.applied_log.push(rec);
            }
            let inner = if steps.len() == 1 {
                steps.pop().expect("one")
            } else {
                LoggedMutation::Composite(steps)
            };
            (outcomes, LoggedMutation::Reverted(Box::new(inner)))
        } else if self.redo_log.iter().any(|r| r.applied_seq == applied_seq) {
            let outcomes = self.redo_to(applied_seq)?;
            let n = outcomes.len().min(self.applied_log.len());
            let mut steps: Vec<LoggedMutation> = self
                .applied_log
                .split_off(self.applied_log.len() - n)
                .into_iter()
                .map(|r| r.kind)
                .collect();
            let kind = if steps.len() == 1 {
                steps.pop().expect("one")
            } else {
                LoggedMutation::Composite(steps)
            };
            (outcomes, kind)
        } else {
            return Err(refuse(&format!(
                "step {applied_seq} is on neither the undo nor the redo log"
            )));
        };
        if outcomes.is_empty() {
            return Err(refuse("no step could be moved"));
        }
        self.redo_log.clear();
        let applied_seq = self.bump_applied_seq();
        let label = label
            .and_then(crate::undo_label::UndoLabel::explicit)
            .unwrap_or_else(crate::undo_label::for_restore);
        self.push_applied(AppliedRecord {
            applied_seq,
            kind,
            label: Some(label),
            at_ms: None,
        });
        // A restore is not a step a follow-up write may join.
        self.amend_anchor = None;
        Ok(outcomes)
    }

    /// Read-only inspection of the most recently logged mutation.
    /// Used by Phase B integration tests to confirm the bridge routed
    /// a frame mutation onto the canonical `LoggedMutation::Frame`
    /// variant rather than the legacy text path.
    pub fn applied_log_back(&self) -> Option<&AppliedRecord> {
        self.applied_log.last()
    }

    /// W1.24 (audit B19) — push an `AppliedRecord` onto the undo log,
    /// enforcing the `MAX_APPLIED_LOG` cap. Evicts from the FRONT
    /// (oldest first) so the freshest `MAX_APPLIED_LOG` mutations stay
    /// undoable. Every forward-mutation path (`apply_mutation` /
    /// `apply_operation` / `redo`) routes its push here so the cap is
    /// enforced in exactly one place. `undo` does NOT use this — it
    /// `pop`s (shrinks) the log — and the redo stack is a transient of
    /// in-session undo, bounded by the same cap, so it needs no
    /// separate cap.
    /// Engine ADR 1394 — the story, place and text a logged step names:
    /// a text edit's story, paragraph and the characters it typed or
    /// deleted; a range write's story and the characters it formatted; an
    /// item edit's item (a text frame's story too). A batch says what its
    /// first child that says anything says.
    fn step_facts(&self, kind: &LoggedMutation) -> StepFacts {
        match kind {
            // The formatting of a paste says nothing its insert does not.
            LoggedMutation::Text {
                op: crate::mutate::TextOp::PutParagraphs { story_id, at, .. },
                ..
            } => StepFacts {
                paragraph: Some((story_id.clone(), *at as usize)),
                story_id: Some(story_id.clone()),
                item: None,
                snippet: None,
            },
            LoggedMutation::Text { op, inverse } => {
                let story = story_id_of_text_op(op).to_string();
                let (offset, cell, text) = match (op, inverse) {
                    (
                        crate::mutate::TextOp::InsertText {
                            offset, cell, text, ..
                        },
                        _,
                    ) => (*offset, cell.is_some(), text.as_str()),
                    (
                        crate::mutate::TextOp::DeleteRange { start, cell, .. },
                        crate::mutate::TextOp::InsertText { text, .. },
                    ) => (*start, cell.is_some(), text.as_str()),
                    (crate::mutate::TextOp::DeleteRange { start, cell, .. }, _) => {
                        (*start, cell.is_some(), "")
                    }
                    (crate::mutate::TextOp::PutParagraphs { .. }, _) => (0, true, ""),
                };
                let paragraph = self
                    .scene
                    .stories
                    .iter()
                    .find(|s| s.self_id == story)
                    .map(|s| {
                        // A cell's text: its table's paragraph is not known
                        // here; the story's first is the place.
                        let paras = &s.story.paragraphs;
                        if cell || paras.is_empty() {
                            0
                        } else {
                            crate::mutate::locate_para_local(paras, offset)
                                .0
                                .min(paras.len() - 1)
                        }
                    });
                StepFacts {
                    paragraph: paragraph.map(|pi| (story.clone(), pi)),
                    story_id: Some(story),
                    item: None,
                    snippet: snippet_of(text),
                }
            }
            LoggedMutation::Frame(applied) => {
                self.operation_facts(&applied.op, &applied.invalidation)
            }
            LoggedMutation::Composite(children) => {
                let mut out = StepFacts::default();
                for child in children {
                    let f = self.step_facts(child);
                    if out.story_id.is_none() && out.item.is_none() {
                        out.story_id = f.story_id;
                        out.paragraph = f.paragraph;
                        out.item = f.item;
                    }
                    if out.snippet.is_none() {
                        out.snippet = f.snippet;
                    }
                }
                out
            }
            LoggedMutation::Reverted(inner) => self.step_facts(inner),
            LoggedMutation::Defaults { .. } | LoggedMutation::AppState { .. } => {
                StepFacts::default()
            }
        }
    }

    /// [`Self::step_facts`] of one `paged_mutate` operation.
    fn operation_facts(
        &self,
        op: &paged_mutate::Operation,
        invalidation: &paged_mutate::InvalidationHint,
    ) -> StepFacts {
        use crate::element_selection::ElementId;
        use paged_mutate::{NodeId, Operation};
        match op {
            Operation::SetProperty {
                node:
                    NodeId::StoryRange {
                        story_id,
                        start,
                        end,
                        cell,
                        ..
                    },
                ..
            } if cell.is_none() => {
                let story = self.scene.stories.iter().find(|s| &s.self_id == story_id);
                let (paragraph, text) = story
                    .map(|s| {
                        let mut at = 0u32;
                        let mut pi_at = 0usize;
                        let mut text = String::new();
                        for (pi, p) in s.story.paragraphs.iter().enumerate() {
                            for r in &p.runs {
                                for c in r.text.chars() {
                                    if at == *start {
                                        pi_at = pi;
                                    }
                                    if at >= *start && at < *end {
                                        text.push(c);
                                    }
                                    at += 1;
                                }
                            }
                            if at <= *start {
                                pi_at = pi;
                            }
                            text.push(' ');
                        }
                        (pi_at, text)
                    })
                    .unwrap_or_default();
                return StepFacts {
                    story_id: Some(story_id.clone()),
                    paragraph: story.map(|_| (story_id.clone(), paragraph)),
                    item: None,
                    snippet: snippet_of(&text),
                };
            }
            Operation::Batch { ops } => {
                let mut out = StepFacts::default();
                for child in ops {
                    let f = self.operation_facts(child, invalidation);
                    if out.story_id.is_none() && out.item.is_none() {
                        out.story_id = f.story_id;
                        out.paragraph = f.paragraph;
                        out.item = f.item;
                    }
                    if out.snippet.is_none() {
                        out.snippet = f.snippet;
                    }
                }
                if out.story_id.is_some() || out.item.is_some() {
                    return out;
                }
            }
            _ => {}
        }
        // Otherwise the items the step invalidated: a text frame's story
        // reflowed, or an item moved or repainted.
        let item = invalidation
            .text_reflow
            .iter()
            .chain(&invalidation.frame_geometry)
            .chain(&invalidation.frame_style)
            .find_map(|node| match node {
                NodeId::TextFrame(id) => Some(ElementId::TextFrame(id.clone())),
                NodeId::Rectangle(id) => Some(ElementId::Rectangle(id.clone())),
                NodeId::Oval(id) => Some(ElementId::Oval(id.clone())),
                NodeId::Polygon(id) => Some(ElementId::Polygon(id.clone())),
                NodeId::GraphicLine(id) => Some(ElementId::GraphicLine(id.clone())),
                NodeId::Group(id) => Some(ElementId::Group(id.clone())),
                _ => None,
            });
        StepFacts {
            story_id: item.as_ref().and_then(|i| self.frame_story_id(i)),
            paragraph: None,
            item,
            snippet: None,
        }
    }

    pub(super) fn push_applied(&mut self, mut rec: AppliedRecord) {
        // Engine ADR 1394 — a step is stamped as it is logged; a redo
        // pushes the step back with the time it was written.
        rec.at_ms.get_or_insert_with(now_ms);
        // Engine ADR 1004 — a forward push is the entry a follow-up write
        // may join; `redo` clears this again after its own push.
        self.amend_anchor = Some(rec.applied_seq);
        self.applied_log.push(rec);
        // C-79 — a batch collecting its children holds the cap; it is
        // applied to the collapsed entry when the batch is done.
        if !self.applied_log_cap_held {
            self.enforce_applied_log_cap();
        }
    }

    /// The `MAX_APPLIED_LOG` eviction itself (oldest first). Separate
    /// from [`Self::push_applied`] so the mixed-batch executor can run it
    /// once over its collapsed entry (C-79).
    pub(super) fn enforce_applied_log_cap(&mut self) {
        if self.applied_log.len() > self.history_depth {
            // O(n) on the eviction only; eviction happens at most once
            // per push past the cap, so amortised O(1). A VecDeque would
            // make the front-pop O(1) but `applied_log` is read as a
            // slice elsewhere (`applied_log_back`); keep the Vec and pay
            // the rare shift.
            let overflow = self.applied_log.len() - self.history_depth;
            self.evicted_steps += overflow;
            self.applied_log.drain(0..overflow);
        }
    }
}
