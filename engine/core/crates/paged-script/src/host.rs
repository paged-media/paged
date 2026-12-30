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

//! Scripts on a document host (engine ADRs 1319, 1323).
//!
//! A run on a [`DocumentHost`] reaches several documents. Every `paged.*`
//! call still acts on one model: the engine's single-model access is
//! selected per call through the host, by the document an object reference
//! names ([`select`]) or else the active document. Nothing holds a model
//! between two calls, so a document opened, closed or exported by the host
//! in between is seen as it is.
//!
//! The run is one undo step per document: every document a run wrote is
//! folded at its end, as a run on one model folds its own.

use std::cell::{Cell, RefCell};

use boa_engine::object::JsObject;
use boa_engine::{js_string, Context, JsNativeError, JsResult, JsValue, NativeFunction};
use paged_canvas::CanvasModel;
use paged_host_api::{DocHandle, DocumentHost};

use crate::budget::{self, Clock, ScriptBudget};
use crate::outcome::{self, Outcome};
use crate::ScriptResult;

type HostPtr = *mut (dyn DocumentHost + 'static);

thread_local! {
    /// The host of the run in flight. SAFETY contract as the model
    /// pointer's: set by [`run_on_host`] for the duration of the run, on
    /// this stack, and cleared by its guard however the run ends.
    static HOST: Cell<Option<HostPtr>> = const { Cell::new(None) };
    /// The document an object reference selected for the calls it makes.
    static SELECTED: Cell<Option<DocHandle>> = const { Cell::new(None) };
    /// The documents the run reached, with their history marks.
    static TOUCHED: RefCell<Vec<Touched>> = const { RefCell::new(Vec::new()) };
}

struct Touched {
    doc: DocHandle,
    undo_mark: u64,
}

/// What the script runtime keeps on a host for the host's session: the
/// active document, the one `paged.*` acts on when no reference names
/// another.
#[derive(Debug, Clone, Default)]
pub struct ScriptDocuments {
    pub active: Option<DocHandle>,
}

/// Make `doc` the document a run's `paged.*` calls act on.
pub fn set_active_document(host: &mut dyn DocumentHost, doc: Option<DocHandle>) {
    host.state().get_or_default::<ScriptDocuments>().active = doc;
}

/// The active document, while it is open.
pub fn active_document(host: &mut dyn DocumentHost) -> Option<DocHandle> {
    let active = host.state().get_or_default::<ScriptDocuments>().active?;
    host.documents().contains(&active).then_some(active)
}

/// Whether a run on a host is in flight.
pub(crate) fn armed() -> bool {
    HOST.with(Cell::get).is_some()
}

/// The host of the run in flight.
pub(crate) fn with_host<R>(f: impl FnOnce(&mut dyn DocumentHost) -> R) -> Option<R> {
    let ptr = HOST.with(Cell::get)?;
    // SAFETY: see `HOST`.
    Some(f(unsafe { &mut *ptr }))
}

/// The document the next call acts on: the selected one, else the active.
pub(crate) fn current() -> Option<DocHandle> {
    SELECTED
        .with(Cell::get)
        .or_else(|| with_host(active_document).flatten())
}

/// Select the document the following calls act on (`None`: the active
/// one); answers the previous selection.
pub(crate) fn select(doc: Option<DocHandle>) -> Option<DocHandle> {
    SELECTED.with(|s| s.replace(doc))
}

/// Remember the history mark of a document the run is about to change.
pub(crate) fn touch(doc: DocHandle, model: &mut CanvasModel) {
    TOUCHED.with(|t| {
        let mut t = t.borrow_mut();
        if !t.iter().any(|x| x.doc == doc) {
            model.begin_page_change_tracking();
            t.push(Touched {
                doc,
                undo_mark: model.last_applied_seq(),
            });
        }
    });
}

/// Mark `doc` touched before the host writes it (a template fill, a place).
pub(crate) fn touch_doc(doc: DocHandle) {
    with_host(|h| {
        if let Ok(model) = h.model(doc) {
            touch(doc, model);
        }
    });
}

/// Refuse a document call when a run on a host has no document to act on.
pub(crate) fn require_document() -> JsResult<()> {
    if !armed() {
        return Ok(());
    }
    let Some(doc) = current() else {
        return Err(JsNativeError::typ()
            .with_message(
                "no document is open: open or create one first (paged.open, paged.create)",
            )
            .into());
    };
    match with_host(|h| h.model(doc).map(|_| ())) {
        Some(Ok(())) => Ok(()),
        Some(Err(e)) => Err(JsNativeError::typ()
            .with_message(format!("{doc}: {}", e.message))
            .into()),
        None => Ok(()),
    }
}

/// The selected document's model, for one call. The guard that wraps every
/// document function ([`require_document`]) has made sure there is one.
pub(crate) fn with_model<R>(f: impl FnOnce(&mut CanvasModel) -> R) -> R {
    let doc = current().expect("paged-script: a document call ran with no document");
    with_host(|h| {
        let model = h
            .model(doc)
            .expect("paged-script: the selected document closed during a call");
        touch(doc, model);
        f(model)
    })
    .expect("paged-script: no host")
}

/// Disarms the host thread-locals when the run's frame ends, however it
/// ends.
pub(crate) struct HostGuard;

impl Drop for HostGuard {
    fn drop(&mut self) {
        crate::segment::set_run_caller(None);
        let _ = HOST.try_with(|h| h.set(None));
        let _ = SELECTED.try_with(|s| s.set(None));
        let _ = TOUCHED.try_with(|t| t.borrow_mut().clear());
        budget::disarm();
    }
}

/// Arm `paged.*` on `host` for one run: the host, no selection, nothing
/// touched yet, the output, the budget's deadline and the host-object
/// queue. The returned guard disarms them.
pub(crate) fn arm(
    host: &mut dyn DocumentHost,
    budget: &ScriptBudget,
    clock: &Clock<'_>,
) -> HostGuard {
    let has_objects = host.has_objects();
    // SAFETY: the pointer lives in `HOST` only while the guard does (it
    // clears it), and the caller keeps the host alive and leaves it to the
    // run until then.
    let ptr: HostPtr = unsafe {
        std::mem::transmute::<*mut (dyn DocumentHost + '_), HostPtr>(host as *mut dyn DocumentHost)
    };
    HOST.with(|h| h.set(Some(ptr)));
    SELECTED.with(|s| s.set(None));
    TOUCHED.with(|t| t.borrow_mut().clear());
    crate::begin_output();
    budget::arm(budget, clock);
    crate::host_bridge::open_queue(has_objects);
    HostGuard
}

/// One run, one undo step per document it wrote: the writes, and the pages
/// they changed in the active document.
pub(crate) fn fold() -> (u64, Option<Vec<paged_canvas::PageId>>) {
    let touched = TOUCHED.with(|t| std::mem::take(&mut *t.borrow_mut()));
    let active = with_host(active_document).flatten();
    let mut writes = 0u64;
    let mut page_ids = None;
    for t in touched {
        let Some(Ok(model)) = with_host(|h| h.model(t.doc).map(|m| m as *mut CanvasModel)) else {
            continue;
        };
        // SAFETY: the host lent the model for this block; nothing else
        // reaches it until the next call.
        let model = unsafe { &mut *model };
        writes += model.last_applied_seq().saturating_sub(t.undo_mark);
        model.group_undo_runs_since(t.undo_mark, |_| true);
        let pages = model.end_page_change_tracking();
        if Some(t.doc) == active {
            page_ids = Some(model.in_document_order(&pages));
        }
    }
    (writes, page_ids)
}

/// Run the script's jobs, and answer its calls on the modules' objects
/// whenever it has run as far as it can without them, until neither is left
/// (engine ADR 1539). Answers the promises that were rejected.
fn run_to_the_end(ctx: &mut Context, outcome: &mut Outcome) -> Vec<JsObject> {
    let mut rejected = Vec::new();
    for round in 0.. {
        if !matches!(outcome, Outcome::Failed(_)) {
            if let Err(e) = ctx.run_jobs() {
                *outcome = Outcome::Failed(crate::format_error(&e, ctx));
            }
        }
        // What a failed script still had to ask is not asked.
        let (queued, _) = crate::host_bridge::close_queue();
        if queued.is_empty() || matches!(outcome, Outcome::Failed(_)) {
            break;
        }
        if round >= crate::host_bridge::MAX_HOST_ROUNDS {
            *outcome = Outcome::Failed(format!(
                "runtime budget exceeded: more than {round} host round trips"
            ));
            break;
        }
        crate::host_bridge::open_queue(true);
        for q in queued {
            let answer = q.doc.and_then(|doc| {
                touch_doc(doc);
                with_host(|h| h.object_call(doc, &q.call))
            });
            crate::host_bridge::settle(q, answer.as_ref(), ctx, &mut rejected);
        }
    }
    rejected
}

/// Run `source` on `host` (engine ADR 1323): its documents, the active one
/// acted on by default, `paged.open` / `paged.create` and the documents'
/// save, export and close reaching the host. The same evaluation, budgets
/// and conclusion as a run on one model ([`crate::start_script`]); a plugin
/// address and a typed command reach the host's own registry
/// ([`DocumentHost::object_call`]).
pub fn run_on_host(
    host: &mut dyn DocumentHost,
    source: &str,
    budget: ScriptBudget,
    clock: &Clock<'_>,
) -> ScriptResult {
    run_on_host_in(host, None, source, budget, clock)
}

/// [`run_on_host`] in the persistent engine `engine` of the host (engine
/// ADR 1328; [`crate::engines`]): its globals are what the engine's earlier
/// runs left. `None` runs in a fresh context, as [`run_on_host`] does. An
/// engine whose run a budget stopped is not kept.
pub fn run_on_host_in(
    host: &mut dyn DocumentHost,
    engine: Option<&str>,
    source: &str,
    budget: ScriptBudget,
    clock: &Clock<'_>,
) -> ScriptResult {
    let kept =
        engine.and_then(|name| crate::engines::engines(host).take(crate::engines::PAGED, name));
    let _guard = arm(host, &budget, clock);

    let (mut ctx, runs, mut outcome) = match kept {
        Some(engine) => {
            let mut ctx = engine.context;
            budget::apply_limits(&mut ctx, &budget);
            let outcome = crate::evaluate_installed(&mut ctx, source, &budget);
            (ctx, engine.runs, outcome)
        }
        None => {
            let mut ctx = budget::budgeted_context(&budget);
            let outcome = crate::evaluate(&mut ctx, source, &budget);
            (ctx, 0, outcome)
        }
    };
    let rejected = run_to_the_end(&mut ctx, &mut outcome);
    let error = outcome::conclude(&outcome, &mut ctx, &rejected);
    let budget_kind = error.as_deref().and_then(crate::classify_budget_message);
    let (writes, page_ids) = fold();
    let output = crate::take_output();
    // A context a budget stopped is mid-script: never kept.
    if let (Some(name), None) = (engine, budget_kind) {
        let mut kept = crate::engines::Engine::new(ctx);
        kept.runs = runs + 1;
        with_host(|h| crate::engines::engines(h).keep(crate::engines::PAGED, name, kept));
    }
    ScriptResult {
        output,
        error,
        budget_kind,
        writes: Some(u32::try_from(writes).unwrap_or(u32::MAX)),
        page_ids,
        applied_seq: None,
        selection: None,
    }
}

/// Wrap a document function: the deadline checked at its entry, and on a
/// host a document to act on required (a run with none open throws).
pub(crate) fn guarded(
    f: fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>,
) -> NativeFunction {
    NativeFunction::from_copy_closure(move |this, args, ctx| {
        budget::check_deadline()?;
        require_document()?;
        f(this, args, ctx)
    })
}

/// `JsValue` for a handle.
pub(crate) fn handle_value(doc: DocHandle) -> JsValue {
    JsValue::from(doc.0)
}

/// The handle a script passed.
pub(crate) fn handle_of(v: &JsValue, ctx: &mut Context) -> JsResult<DocHandle> {
    let n = if let Some(obj) = v.as_object() {
        obj.get(js_string!("handle"), ctx)?.to_number(ctx)?
    } else {
        v.to_number(ctx)?
    };
    if !(n.is_finite() && n >= 0.0 && n.fract() == 0.0 && n <= f64::from(u32::MAX)) {
        return Err(JsNativeError::typ()
            .with_message("a document handle is a whole number")
            .into());
    }
    Ok(DocHandle(n as u32))
}
