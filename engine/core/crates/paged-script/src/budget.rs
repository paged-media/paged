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

//! A run's budgets, on the engine's one mechanism (engine ADRs 1319, 1323).
//!
//! A script evaluates in the one sandbox through
//! [`paged_action::js::evaluate_sliced`]: in slices of Boa's instruction
//! budget, the whole run held to the work its loop budget buys, and the
//! host's wall clock read between two slices, so a busy loop that never
//! calls the host is stopped by the clock too. The same [`Deadline`] is
//! asked at the entry of every host function, for the code that runs inside
//! one instruction and so meets no slice boundary: a callback a built-in
//! calls (`forEach`, a `sort` comparator) and a promise job.

use std::cell::{Cell, RefCell};

use boa_engine::{Context, JsResult, JsValue, NativeFunction, Script};
use paged_action::js::{Deadline, JsBudget, Stopped};
use paged_canvas::channel::ScriptBudgetWire;
use serde::{Deserialize, Serialize};

/// Which runtime budget a script exhausted. Surfaced as the typed
/// half of a `ScriptResult` so the host (editor REPL, plugin runner,
/// headless conformance) can distinguish a *budget* abort from an
/// ordinary script exception and react accordingly (e.g. show a
/// "script hit its time/iteration limit" banner instead of a generic
/// error). B-09 / W-08: this is the typed-exhaustion contract the
/// plugin repos asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScriptBudgetKind {
    /// The loop budget tripped: Boa's per-frame `loop_iteration_limit`, or
    /// the whole run's work budget (`loop_iterations` ×
    /// [`paged_action::js::WORK_PER_ITERATION`] cost units, however the
    /// work nests or recurses).
    Iterations,
    /// `recursion_limit` tripped — unbounded / too-deep recursion.
    Recursion,
    /// `stack_size_limit` tripped — VM value-stack overflow guard.
    StackSize,
    /// The wall-clock deadline passed: seen at a slice boundary of the
    /// sliced evaluation, or at the entry of a host call.
    WallClock,
}

impl ScriptBudgetKind {
    /// Stable lower-case tag for log lines and message matching.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            ScriptBudgetKind::Iterations => "iterations",
            ScriptBudgetKind::Recursion => "recursion",
            ScriptBudgetKind::StackSize => "stackSize",
            ScriptBudgetKind::WallClock => "wallClock",
        }
    }
}

/// Per-execution runtime budget. Hosts tighten or loosen this through
/// `execute_script_with`; `execute_script` uses `Default`. Every field
/// maps onto a concrete guard:
///
/// - `loop_iterations` → Boa's per-frame `set_loop_iteration_limit`, and
///   the whole run's work budget the sliced evaluation counts (kills
///   `while (true) {}`, and nested loops or recursion that each stay under
///   the per-frame limit).
/// - `recursion_depth` → `RuntimeLimits::set_recursion_limit`.
/// - `stack_size`      → `RuntimeLimits::set_stack_size_limit`.
/// - `wall_clock_ms`   → a [`Deadline`] on the host's clock, read between
///   two slices of the evaluation and at every host-function entry.
///
/// ## Wall-clock guarantee
///
/// The run is sliced (`paged_action::js::evaluate_sliced`): Boa hands the
/// budget back every `SLICE` cost units, and the clock is read there. A
/// script, busy in pure JavaScript or calling the host, stops within one
/// slice of the deadline with a typed `WallClock` exhaustion. What runs
/// inside one instruction (a host function; a callback a built-in calls; a
/// promise job, run after the script's synchronous body) meets no slice
/// boundary: the host-function entry check covers the first and every
/// host call the others make, and Boa's per-frame loop and recursion
/// limits bound them. A breach is not catchable: user `try/catch` cannot
/// swallow it.
#[derive(Debug, Clone, Copy)]
pub struct ScriptBudget {
    pub loop_iterations: u64,
    pub recursion_depth: usize,
    pub stack_size: usize,
    /// Wall-clock ceiling in milliseconds. `None` disables the deadline
    /// (loop/recursion/stack guards still apply).
    pub wall_clock_ms: Option<u64>,
}

/// Default budget. Preserves the values that shipped with the PARTIAL
/// B-09 landing (10M loop iterations, Boa's default 512 recursion) and
/// adds the previously-absent wall-clock ceiling + an explicit stack
/// guard.
impl Default for ScriptBudget {
    fn default() -> Self {
        Self {
            loop_iterations: 10_000_000,
            recursion_depth: 512,
            // Boa's own default stack size limit; made explicit so the
            // guard classifies as a typed `StackSize` exhaustion.
            stack_size: boa_engine::vm::RuntimeLimits::default().stack_size_limit(),
            // 2 s: long enough for a heavy document sweep that calls
            // through the bridge, short enough that a stuck native
            // chain in the editor REPL doesn't feel like a hang.
            wall_clock_ms: Some(2_000),
        }
    }
}

impl ScriptBudget {
    /// The budget a wire `ExecuteScript` (v63) asks for: the engine's own
    /// ceilings, each field the message names replacing its default; a
    /// `wall_clock_ms` of 0 means no deadline (the other guards stand).
    pub fn from_wire(wire: Option<&ScriptBudgetWire>) -> ScriptBudget {
        let mut budget = ScriptBudget::default();
        if let Some(b) = wire {
            if let Some(v) = b.loop_iterations {
                budget.loop_iterations = v;
            }
            if let Some(v) = b.recursion_depth {
                budget.recursion_depth = v;
            }
            if let Some(v) = b.stack_size {
                budget.stack_size = v;
            }
            if let Some(v) = b.wall_clock_ms {
                budget.wall_clock_ms = (v > 0).then_some(v);
            }
        }
        budget
    }

    fn work(&self) -> JsBudget {
        JsBudget {
            loop_iterations: self.loop_iterations,
            recursion_depth: self.recursion_depth,
        }
    }
}

/// Wall-clock source, in milliseconds (same unit + shape as the canvas
/// worker's `Clock`: `js_sys::Date::now` on wasm, a monotonic-ish
/// native clock in tests). Injected by the host so this crate stays
/// wasm-clean — it never touches `std::time` on its own.
pub type Clock<'a> = dyn Fn() -> f64 + 'a;

thread_local! {
    /// The deadline of the segment in flight: the host's clock and the
    /// absolute "now" past which the run stops. Cleared on exit so a
    /// deadline can never leak across calls; single-threaded by
    /// construction, like the model pointer.
    static DEADLINE: RefCell<Option<DeadlineState>> = const { RefCell::new(None) };
    /// Set once when the deadline first trips at a host call, so every
    /// later host call in the same execution short-circuits to the same
    /// typed abort.
    static DEADLINE_TRIPPED: Cell<bool> = const { Cell::new(false) };
}

struct DeadlineState {
    /// Borrowed clock reference, lifetime-erased to `'static`. SAFETY
    /// contract (same as the model pointer): only dereferenced while the
    /// segment that armed it is on the stack; [`disarm`] clears the slot
    /// before that segment's caller returns, so the reference is never
    /// read after the real clock is gone. Single-threaded by construction.
    clock: &'static Clock<'static>,
    deadline_ms: f64,
}

/// Sentinel embedded in the wall-clock abort message so `classify_*`
/// can tell a deadline breach apart from Boa's own loop/recursion
/// runtime limits.
const WALL_CLOCK_SENTINEL: &str = "paged:wall-clock-deadline";

/// Arm the deadline of one segment: `clock() + wall_clock_ms`, or none.
pub(crate) fn arm(budget: &ScriptBudget, clock: &Clock<'_>) {
    DEADLINE_TRIPPED.with(|c| c.set(false));
    // Clear any stale deadline up front too, so a `wall_clock_ms: None`
    // run never inherits a previous call's clock reference.
    DEADLINE.with(|d| *d.borrow_mut() = None);
    if let Some(ms) = budget.wall_clock_ms {
        let deadline_ms = clock() + ms as f64;
        // SAFETY: the slot is cleared by `disarm` before the segment's
        // caller returns, and the readers (`deadline`, `check_deadline`)
        // only run synchronously inside the segment on this same stack.
        let clock_static: &'static Clock<'static> =
            unsafe { std::mem::transmute::<&Clock<'_>, &'static Clock<'static>>(clock) };
        DEADLINE.with(|d| {
            *d.borrow_mut() = Some(DeadlineState {
                clock: clock_static,
                deadline_ms,
            });
        });
    }
}

/// Clear the deadline (`try_with`: a thread that is ending may already
/// have dropped the slots).
pub(crate) fn disarm() {
    let _ = DEADLINE.try_with(|d| *d.borrow_mut() = None);
    let _ = DEADLINE_TRIPPED.try_with(|c| c.set(false));
}

/// Whether a deadline is armed.
pub(crate) fn armed() -> bool {
    DEADLINE.with(|d| d.borrow().is_some())
}

/// The segment's deadline, as the sliced evaluation reads it.
fn deadline() -> Option<Deadline<'static>> {
    DEADLINE.with(|d| {
        d.borrow().as_ref().map(|s| Deadline {
            clock: s.clock,
            at_ms: s.deadline_ms,
        })
    })
}

/// Returns `Err(non-catchable engine error)` when the wall-clock deadline
/// has passed; `Ok(())` otherwise (or when no deadline is set). Called at
/// the top of every host function. Once tripped it stays tripped for the
/// rest of the execution.
pub(crate) fn check_deadline() -> JsResult<()> {
    if DEADLINE_TRIPPED.with(Cell::get) {
        return Err(deadline_error());
    }
    if deadline().is_some_and(|d| d.passed()) {
        DEADLINE_TRIPPED.with(|c| c.set(true));
        return Err(deadline_error());
    }
    Ok(())
}

fn deadline_message() -> String {
    format!("{WALL_CLOCK_SENTINEL}: script exceeded its time budget")
}

fn deadline_error() -> boa_engine::JsError {
    // Boa's engine errors are NON-catchable, so a user `try { ... }
    // catch {}` cannot swallow the abort — it unwinds straight back to
    // the embedder, exactly like the native loop/recursion limits
    // (`EngineError::RuntimeLimit`). Their kinds are a closed set with
    // no wall clock, so the deadline travels as the engine error that
    // carries a message; the sentinel lets the classifier recover the
    // `WallClock` kind.
    boa_engine::error::PanicError::new(deadline_message()).into()
}

/// The budget's per-frame limits on a context built earlier (a persistent
/// engine's), as [`budgeted_context`] sets them on a new one.
pub(crate) fn apply_limits(ctx: &mut Context, budget: &ScriptBudget) {
    let work = budget.work();
    let limits = ctx.runtime_limits_mut();
    limits.set_loop_iteration_limit(work.loop_iterations);
    limits.set_recursion_limit(work.recursion_depth);
    limits.set_stack_size_limit(budget.stack_size);
}

/// B-09 (plugin platform) / W-08 (plugin-web transforms) — the context a
/// run evaluates in: the engine's one sandbox with the budget's per-frame
/// limits.
pub(crate) fn budgeted_context(budget: &ScriptBudget) -> Context {
    // The engine's one sandbox (core ADR 1015, ADR 1059). On wasm the clock
    // is fixed (v71: the bridge runs promise jobs, and Boa's job loop reads
    // the context clock; its default panics on wasm32-unknown-unknown); no
    // timer jobs are ever queued (scripts have no setTimeout), and the
    // wall-clock budget has its own host-injected clock. Native keeps Boa's.
    paged_action::js::sandbox_context(paged_action::js::Sandbox {
        budget: budget.work(),
        stack_size: Some(budget.stack_size),
        fixed_clock: cfg!(target_arch = "wasm32"),
    })
    .expect("a Boa context builds")
}

/// Evaluate a parsed script under the run's budget: the one mechanism.
/// A stop answers the line [`format_error`] writes for a tripped budget.
pub(crate) fn evaluate(
    ctx: &mut Context,
    script: &Script,
    budget: &ScriptBudget,
) -> Result<JsValue, String> {
    match paged_action::js::evaluate_sliced(ctx, script, budget.work(), deadline()) {
        Ok(value) => Ok(value),
        Err(Stopped::Js(e)) => Err(format_error(&e, ctx)),
        Err(Stopped::OverBudget) => Err(format!(
            "runtime budget exceeded: RuntimeLimit: Maximum loop iteration limit {} exceeded \
             for the whole run",
            budget.loop_iterations
        )),
        Err(Stopped::OverTime) => {
            DEADLINE_TRIPPED.with(|c| c.set(true));
            Err(format!(
                "runtime budget exceeded: RuntimeLimit: {}",
                deadline_message()
            ))
        }
    }
}

/// Native millisecond clock used by `execute_script`. Monotonic enough
/// for a deadline: `Instant` since a process-lifetime anchor. Kept
/// behind a `cfg` so the crate never references `std::time` on wasm32,
/// where the host injects `js_sys::Date::now` instead.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn native_clock() -> f64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static ANCHOR: OnceLock<Instant> = OnceLock::new();
    let anchor = ANCHOR.get_or_init(Instant::now);
    anchor.elapsed().as_secs_f64() * 1000.0
}

/// On wasm32 the host MUST supply a clock via `execute_script_with`;
/// the default `execute_script` falls back to a zero clock, which
/// disables only the wall-clock deadline (loop / recursion / stack
/// guards still apply). The wasm worker always uses
/// `execute_script_with(js_sys::Date::now)`, so this fallback is never
/// the live path — it exists so the crate compiles wasm-clean without
/// `std::time`.
#[cfg(target_arch = "wasm32")]
pub(crate) fn native_clock() -> f64 {
    0.0
}

/// Recover the typed `ScriptBudgetKind` from a budget-abort message.
/// The error crosses to the hosts as a string, so we match on the
/// (stable) message text `budget_abort_message` writes + our own
/// wall-clock sentinel. Returns `None` for ordinary script errors.
pub fn classify_budget_message(msg: &str) -> Option<ScriptBudgetKind> {
    // Only "runtime budget exceeded: ..." lines are budget aborts;
    // `format_error` prefixes exactly that for Boa's runtime limits.
    if !msg.contains("runtime budget exceeded") {
        return None;
    }
    // NB: match on the sentinel only — the generic prefix
    // "runtime budget exceeded" itself contains the substring
    // "time budget", so we must not key WallClock off that.
    if msg.contains(WALL_CLOCK_SENTINEL) {
        Some(ScriptBudgetKind::WallClock)
    } else if msg.contains("loop iteration") {
        Some(ScriptBudgetKind::Iterations)
    } else if msg.contains("recursive calls") {
        Some(ScriptBudgetKind::Recursion)
    } else if msg.contains("call stack") {
        Some(ScriptBudgetKind::StackSize)
    } else {
        // Unknown RuntimeLimit message — still a budget abort; default
        // to Iterations rather than mislabel it as an ordinary error.
        Some(ScriptBudgetKind::Iterations)
    }
}

/// Wrap a host function pointer so the wall-clock deadline is checked
/// before it runs: the entry check that covers the code a slice boundary
/// never meets (see the module documentation). A fn pointer is `Copy`, so
/// the `move` closure satisfies `from_copy_closure`'s `Copy` bound.
pub(crate) fn guarded(
    f: fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>,
) -> NativeFunction {
    NativeFunction::from_copy_closure(move |this, args, ctx| {
        check_deadline()?;
        f(this, args, ctx)
    })
}

/// A thrown error as one line of text: `Name: message` for an Error object
/// (with a `stack` the script set itself), the value for any other throw,
/// and `runtime budget exceeded: RuntimeLimit: …` for a tripped budget,
/// which [`classify_budget_message`] reads back. Every runtime on the one
/// sandbox reports errors through it (engine ADR 1319).
pub fn format_error(err: &boa_engine::JsError, ctx: &mut Context) -> String {
    // B-09 — a tripped runtime limit is an ENGINE error, which Boa
    // refuses to convert to a JS value. Surface it as a plain string
    // before touching the value path.
    if let Some(engine) = err.as_engine() {
        let loop_limit = ctx.runtime_limits().loop_iteration_limit();
        return match budget_abort_message(engine, loop_limit) {
            Some(message) => format!("runtime budget exceeded: {message}"),
            None => format!("engine error: {engine}"),
        };
    }
    // Boa exposes the thrown value via `into_opaque(ctx)`; reuse the
    // value formatter so Error objects come out as "Name: message".
    match err.clone().into_opaque(ctx) {
        Ok(opaque) => crate::format_value(&opaque, ctx),
        Err(e) => format!("engine error: {e}"),
    }
}

/// What a budget abort reports: the text Boa 0.21's `RuntimeLimit`
/// native error displayed (`RuntimeLimit: <message>`, its messages word
/// for word), which `classify_budget_message`, the hosts and the CLI's
/// output read, and the wall-clock deadline's message in the same form.
/// `None` for an engine error that is not a budget (an internal Boa
/// panic).
fn budget_abort_message(engine: &boa_engine::EngineError, loop_limit: u64) -> Option<String> {
    use boa_engine::{EngineError, RuntimeLimitError};
    let message = match engine {
        EngineError::RuntimeLimit(RuntimeLimitError::LoopIteration) => {
            format!("Maximum loop iteration limit {loop_limit} exceeded")
        }
        EngineError::RuntimeLimit(RuntimeLimitError::Recursion) => {
            "exceeded maximum number of recursive calls".to_string()
        }
        EngineError::RuntimeLimit(RuntimeLimitError::StackSize) => {
            "exceeded maximum call stack length".to_string()
        }
        EngineError::Panic(panic) if panic.message().starts_with(WALL_CLOCK_SENTINEL) => {
            panic.message().to_string()
        }
        _ => return None,
    };
    Some(format!("RuntimeLimit: {message}"))
}
