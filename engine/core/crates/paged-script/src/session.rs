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

//! One run of a script: from its start, over the calls it waits on, to its
//! result.

use boa_engine::{object::JsObject, Context};
use paged_canvas::channel::{HostObjectAnswer, HostObjectCall};
use paged_canvas::CanvasModel;

use crate::budget::{budgeted_context, classify_budget_message, format_error, Clock, ScriptBudget};
use crate::evaluate::evaluate;
use crate::host_bridge;
use crate::outcome::{self, Outcome, ScriptResult};
use crate::segment::{self, enter_segment, leave_segment};

/// v71 — what one segment of a script run ended in.
#[derive(Debug)]
pub enum ScriptStep {
    /// The script finished (or failed).
    Done(ScriptResult),
    /// The script waits on the host's object registry: answer every call,
    /// in order, then [`ScriptSession::resume`].
    Suspended {
        calls: Vec<HostObjectCall>,
        /// The items selected, when the script moved the selection since it
        /// last ran: a call can act on it.
        selection: Option<Vec<paged_canvas::ElementId>>,
    },
}

/// v71 — a script suspended on the host bridge (see `host_bridge`): its
/// Boa context, the calls in flight, and what it printed so far. Owned by
/// the worker between `RequestHostObjects` and `HostObjectsResult`.
pub struct ScriptSession {
    id: u32,
    pending: Vec<host_bridge::Queued>,
    outcome: Outcome,
    output: Vec<String>,
    budget: ScriptBudget,
    /// Bridge promises the host's answers rejected, in rejection order.
    rejected: Vec<JsObject>,
    undo_mark: u64,
    /// `CanvasModel::history_moves` when the run began: a run that moved
    /// the history reports no step to amend.
    history_mark: u64,
    /// The `applied_seq`s that are this script's own: every record logged
    /// while one of its segments ran (`(after, upto]` ranges — the worker
    /// is single-threaded, so nothing else writes then), plus the host
    /// commits a `HostObjectsResult` reported. Everything else logged
    /// while the script waited is a foreign edit the fold must not take.
    own_segments: Vec<(u64, u64)>,
    host_commits: Vec<u64>,
    /// `applied_seq` when the running segment began.
    segment_start: u64,
    /// v0.71.13 — the writes this script's own segments committed, and the
    /// pages their builds changed (collected per segment, so an edit made
    /// while the script waited on the host is never counted as its own).
    writes: u64,
    changed_pages: std::collections::BTreeSet<paged_canvas::PageId>,
    rounds: u32,
    /// The items selected when the script last began to run.
    selected: Vec<paged_canvas::ElementId>,
    /// The plug-in the run acts for (`paged.runAs`), kept while it waits.
    caller: Option<paged_canvas::ScriptCaller>,
    // Last: everything above may hold GC handles of this context.
    ctx: Context,
}

impl std::fmt::Debug for ScriptSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ScriptSession")
            .field("id", &self.id)
            .field("pending", &self.pending.len())
            .field("rounds", &self.rounds)
            .finish_non_exhaustive()
    }
}

/// v71 — start a script. `host_objects`: the caller answers
/// `ScriptStep::Suspended` (it has an ADR 323 object registry); without
/// one a `plugin:` address throws `noHost`. `session_id` names the
/// session in the `RequestHostObjects` the caller sends. Returns the
/// session to keep when the step is `Suspended`.
pub fn start_script(
    model: &mut CanvasModel,
    source: &str,
    budget: ScriptBudget,
    clock: &Clock<'_>,
    host_objects: bool,
    session_id: u32,
) -> (ScriptStep, Option<ScriptSession>) {
    let undo_mark = model.last_applied_seq();
    let history_mark = model.history_moves();
    let selected = model.element_selection.ids.clone();
    model.begin_page_change_tracking();
    let _segment = enter_segment(model, &budget, clock);
    host_bridge::open_queue(host_objects);
    let mut ctx = budgeted_context(&budget);
    let outcome = evaluate(&mut ctx, source, &budget);
    let session = ScriptSession {
        id: session_id,
        pending: Vec::new(),
        outcome,
        output: Vec::new(),
        budget,
        rejected: Vec::new(),
        undo_mark,
        history_mark,
        own_segments: Vec::new(),
        host_commits: Vec::new(),
        segment_start: undo_mark,
        writes: 0,
        changed_pages: std::collections::BTreeSet::new(),
        rounds: 0,
        selected,
        caller: None,
        ctx,
    };
    session.drive(model)
}

impl ScriptSession {
    /// The id the `RequestHostObjects` carried.
    pub fn id(&self) -> u32 {
        self.id
    }

    /// Settle the in-flight calls from the host's `answers` (call order)
    /// and run the script on until it suspends again or finishes.
    /// `committed`: the `applied_seq`s of the engine writes the host made
    /// answering (see `HostObjectsResult.committed`) — the script's own.
    pub fn resume(
        mut self,
        model: &mut CanvasModel,
        answers: &[HostObjectAnswer],
        committed: &[u64],
        clock: &Clock<'_>,
    ) -> (ScriptStep, Option<ScriptSession>) {
        self.host_commits
            .extend(committed.iter().copied().filter(|&s| s > self.undo_mark));
        self.segment_start = model.last_applied_seq();
        self.selected.clone_from(&model.element_selection.ids);
        model.begin_page_change_tracking();
        let _segment = enter_segment(model, &self.budget, clock);
        segment::set_run_caller(self.caller.take());
        host_bridge::open_queue(true);
        for (i, queued) in std::mem::take(&mut self.pending).into_iter().enumerate() {
            host_bridge::settle(queued, answers.get(i), &mut self.ctx, &mut self.rejected);
        }
        self.drive(model)
    }

    /// Run every runnable job; then suspend on what was queued, or finish.
    fn drive(mut self, model: &mut CanvasModel) -> (ScriptStep, Option<ScriptSession>) {
        if !matches!(self.outcome, Outcome::Failed(_)) {
            if let Err(e) = self.ctx.run_jobs() {
                self.outcome = Outcome::Failed(format_error(&e, &mut self.ctx));
            }
        }
        // Whether the queue writes no longer matters: every run folds.
        let (queued, _writes) = host_bridge::close_queue();
        // The segment ends here (a suspended script runs nothing more until
        // resumed; `finish` writes nothing): what it logged is its own.
        self.own_segments
            .push((self.segment_start, model.last_applied_seq()));
        self.writes += model.last_applied_seq().saturating_sub(self.segment_start);
        self.changed_pages.extend(model.end_page_change_tracking());
        // A script that threw does not flush what it queued: its host
        // writes never leave, as a synchronous script's later writes
        // never run.
        if !queued.is_empty() && !matches!(self.outcome, Outcome::Failed(_)) {
            if self.rounds >= host_bridge::MAX_HOST_ROUNDS {
                self.outcome = Outcome::Failed(format!(
                    "runtime budget exceeded: more than {} host round trips",
                    host_bridge::MAX_HOST_ROUNDS
                ));
            } else {
                self.rounds += 1;
                let calls = host_bridge::calls_of(&queued);
                self.pending = queued;
                self.caller = segment::run_caller();
                self.output.extend(leave_segment());
                let selection = self.moved_selection(model);
                return (ScriptStep::Suspended { calls, selection }, Some(self));
            }
        }
        let result = self.finish(model);
        (ScriptStep::Done(result), None)
    }

    fn finish(mut self, model: &mut CanvasModel) -> ScriptResult {
        let error = outcome::conclude(&self.outcome, &mut self.ctx, &self.rejected);
        let budget_kind = error.as_deref().and_then(classify_budget_message);
        // One script run is one undo step (engine ADR 1004 amendment): its
        // own records fold, whether it wrote through the host or only
        // here. A foreign edit made while it waited is never taken.
        let (segments, commits) = (&self.own_segments, &self.host_commits);
        let is_own =
            |seq: u64| commits.contains(&seq) || segments.iter().any(|&(a, b)| seq > a && seq <= b);
        model.group_undo_runs_since(self.undo_mark, is_own);
        let applied_seq = (model.history_moves() == self.history_mark)
            .then(|| model.sole_step_since(self.undo_mark))
            .flatten()
            .filter(|&seq| model.amend_lineage(seq).into_iter().any(is_own));
        let mut output = std::mem::take(&mut self.output);
        output.extend(leave_segment());
        ScriptResult {
            output,
            error,
            budget_kind,
            writes: Some(u32::try_from(self.writes).unwrap_or(u32::MAX)),
            page_ids: Some(model.in_document_order(&self.changed_pages)),
            applied_seq,
            selection: self.moved_selection(model),
        }
    }

    /// The items selected, when they are others than when it began to run.
    fn moved_selection(&self, model: &CanvasModel) -> Option<Vec<paged_canvas::ElementId>> {
        let now = &model.element_selection.ids;
        (*now != self.selected).then(|| now.clone())
    }
}
