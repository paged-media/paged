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

//! One synchronous stretch of a script on one model: the model pointer, the
//! output and the deadline armed for it, and disarmed however it ends.

use std::cell::RefCell;

use paged_canvas::{CanvasModel, ScriptCaller};

use crate::budget::{self, Clock, ScriptBudget};
use crate::{host, MODEL_PTR, OUTPUT};

thread_local! {
    /// Engine ADR 1343, amendment 1 — the plug-in the running script acts
    /// for (`paged.runAs`), until the run ends.
    static RUN_CALLER: RefCell<Option<ScriptCaller>> = const { RefCell::new(None) };
}

/// The plug-in the running script acts for.
pub(crate) fn run_caller() -> Option<ScriptCaller> {
    RUN_CALLER.with(|c| c.borrow().clone())
}

/// Act for `caller` from here on; a session restores what it saved.
pub(crate) fn set_run_caller(caller: Option<ScriptCaller>) {
    let _ = RUN_CALLER.try_with(|c| *c.borrow_mut() = caller);
}

/// Disarms the per-segment thread-locals when it goes out of scope, so a
/// panic or an early return inside a segment cannot leave the model
/// pointer or the clock reference behind for a later host call to read
/// after the borrow they were made from has ended.
#[must_use = "the segment is disarmed when the guard is dropped"]
pub(crate) struct SegmentGuard;

impl Drop for SegmentGuard {
    fn drop(&mut self) {
        // `try_with`: a thread that is ending may already have dropped them.
        let _ = MODEL_PTR.try_with(|p| *p.borrow_mut() = None);
        set_run_caller(None);
        budget::disarm();
    }
}

/// Whether a segment's model pointer or clock is armed. Outside a running
/// script this is `false`, also after one that panicked.
#[doc(hidden)]
pub fn segment_armed() -> bool {
    MODEL_PTR.with(|p| p.borrow().is_some()) || budget::armed() || host::armed()
}

/// Arm the per-segment thread-locals (model, deadline) for one synchronous
/// stretch of a script. The returned guard disarms them when the caller's
/// frame ends, however it ends ([`leave_segment`] does so earlier, on the
/// ordinary path); both run on the same stack, which is what keeps the
/// lifetime-erased pointers sound.
pub(crate) fn enter_segment(
    model: &mut CanvasModel,
    budget: &ScriptBudget,
    clock: &Clock<'_>,
) -> SegmentGuard {
    let ptr = model as *mut CanvasModel;
    MODEL_PTR.with(|p| *p.borrow_mut() = Some(ptr));
    set_run_caller(None);
    // From here on: the host's clock below may panic.
    let guard = SegmentGuard;
    OUTPUT.with(|o| o.borrow_mut().clear());
    budget::arm(budget, clock);
    guard
}

pub(crate) fn leave_segment() -> Vec<String> {
    let output = OUTPUT.with(|o| std::mem::take(&mut *o.borrow_mut()));
    MODEL_PTR.with(|p| *p.borrow_mut() = None);
    set_run_caller(None);
    budget::disarm();
    output
}
