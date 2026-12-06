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

//! paged's object model inside another runtime's context (engine ADR 1327).
//!
//! A compatibility adapter runs scripts of another product's language in a
//! context of its own, and maps that product's object model onto paged's
//! (PM-0022 §2). [`embed_on_host`] arms `paged.*` on a document host for the
//! adapter's run, as [`crate::run_on_host`] arms it for a paged script;
//! [`Embedded::install`] puts the bridge and the object model into the
//! adapter's context and hands back the `paged` object without leaving a
//! global behind, so the adapter's scripts see only their own globals; and
//! [`Embedded::finish`] concludes the run as a paged run concludes (one
//! undo step per document it wrote). Every member the adapter maps reaches
//! the same functions a paged script's does.

use std::marker::PhantomData;

use boa_engine::{js_string, Context, JsNativeError, JsObject, JsResult, JsString, Source};
use paged_host_api::DocumentHost;

use crate::budget::{format_error, Clock, ScriptBudget};
use crate::host::{self, HostGuard};

/// `paged.*`, `console` and the bootstraps (`paged.frame`, the promise
/// tracking, the object model) in `ctx`.
pub(crate) fn install_runtime(ctx: &mut Context) -> Result<(), String> {
    crate::install_bridge(ctx).map_err(|e| format!("bridge install: {}", format_error(&e, ctx)))?;
    for code in [
        include_str!("frame.js"),
        crate::host_bridge::TRACK_BOOTSTRAP,
        crate::object_model::bootstrap(),
    ] {
        ctx.eval(Source::from_bytes(code.as_bytes()))
            .map_err(|e| format!("bootstrap: {}", format_error(&e, ctx)))?;
    }
    Ok(())
}

/// A run of another runtime with `paged.*` armed on its host. The clock
/// the budget's deadline reads must outlive it.
pub struct Embedded<'c> {
    _guard: HostGuard,
    _clock: PhantomData<&'c Clock<'c>>,
}

/// What an embedded run did through `paged.*`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EmbeddedOutcome {
    /// The writes it made to documents (each document's folded into one
    /// undo step).
    pub writes: u32,
    /// What `paged.*` printed (the bridge's own lines; the adapter's
    /// console is its own).
    pub output: Vec<String>,
}

/// Arm `paged.*` on `host` for a run in another runtime's context, under
/// `budget`'s deadline on `clock`. While the returned [`Embedded`] lives,
/// `paged.*` calls reach `host`; the caller uses the host only between
/// those calls (a native function of its own that holds the host must not
/// call into `paged.*`). One run at a time on a thread.
pub fn embed_on_host<'c>(
    host: &mut dyn DocumentHost,
    budget: &ScriptBudget,
    clock: &'c Clock<'c>,
) -> Embedded<'c> {
    debug_assert!(
        !host::armed(),
        "a run on a host is in flight on this thread"
    );
    Embedded {
        _guard: host::arm(host, budget, clock),
        _clock: PhantomData,
    }
}

impl Embedded<'_> {
    /// Install the bridge and the object model in `ctx` and answer the
    /// `paged` object; the globals `paged` and `console` are removed again
    /// (call it before the context's own globals are installed). The
    /// object model holds the bridge itself, so it keeps working.
    pub fn install(&self, ctx: &mut Context) -> JsResult<JsObject> {
        install_runtime(ctx).map_err(|e| JsNativeError::error().with_message(e))?;
        let global = ctx.global_object();
        let paged = global.get(js_string!("paged"), ctx)?;
        for name in ["paged", "console"] {
            global.delete_property_or_throw(JsString::from(name), ctx)?;
        }
        paged.as_object().ok_or_else(|| {
            JsNativeError::typ()
                .with_message("the bridge installs a paged object")
                .into()
        })
    }

    /// End the run: every document it wrote is one undo step.
    pub fn finish(self) -> EmbeddedOutcome {
        let _ = crate::host_bridge::close_queue();
        let (writes, _) = host::fold();
        EmbeddedOutcome {
            writes: u32::try_from(writes).unwrap_or(u32::MAX),
            output: crate::take_output(),
        }
    }
}
