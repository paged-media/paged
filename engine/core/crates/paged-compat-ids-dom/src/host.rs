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

//! The host while a script runs: native functions and the run's deadline
//! reach the [`DocumentHost`] the run was given.
//!
//! Boa keeps a context's data as `'static` values, and the host is borrowed
//! for the run only, so the context holds a pointer to it whose lifetime is
//! erased. [`crate::run`] makes the [`HostLink`] from its `&mut` borrow,
//! uses the host only through it while the script runs, and drops every
//! copy of it (the context's and the deadline's) before it touches the
//! host again. Every use goes through [`HostLink::with`], which hands out
//! one `&mut` at a time and refuses a nested one: a native function that
//! holds the host must not call into JavaScript.

use std::cell::Cell;
use std::rc::Rc;

use boa_engine::Context;
use paged_host_api::DocumentHost;

/// The running script's host, shared by the context and the deadline.
pub(crate) struct HostLink {
    ptr: *mut (dyn DocumentHost + 'static),
    busy: Cell<bool>,
    /// What `$.sleep` added to the run's clock, in milliseconds.
    slept_ms: Cell<f64>,
}

/// The context's handle on the link.
pub(crate) struct HostData(pub Rc<HostLink>);

impl HostLink {
    /// A link to `host`. The caller must not use `host` until every clone
    /// of the returned `Rc` is dropped.
    pub fn new(host: &mut dyn DocumentHost) -> Rc<HostLink> {
        let ptr: *mut (dyn DocumentHost + '_) = host;
        // SAFETY: only the trait object's lifetime bound changes. The
        // pointer is dereferenced only through `with`, while `crate::run`
        // holds `host` mutably and leaves it alone (see the module
        // documentation), and `busy` keeps a second reference from being
        // made while one lives.
        let ptr: *mut (dyn DocumentHost + 'static) = unsafe { std::mem::transmute(ptr) };
        Rc::new(HostLink {
            ptr,
            busy: Cell::new(false),
            slept_ms: Cell::new(0.0),
        })
    }

    /// Run `f` with the host.
    ///
    /// # Panics
    ///
    /// When called from inside another `with` (a re-entrant use would
    /// alias the host).
    pub fn with<R>(&self, f: impl FnOnce(&mut dyn DocumentHost) -> R) -> R {
        assert!(!self.busy.replace(true), "the host is in use already");
        struct Release<'a>(&'a Cell<bool>);
        impl Drop for Release<'_> {
            fn drop(&mut self) {
                self.0.set(false);
            }
        }
        let _release = Release(&self.busy);
        // SAFETY: see `new`; `busy` makes this the only reference made
        // from the pointer at a time.
        let host = unsafe { &mut *self.ptr };
        f(host)
    }

    /// The run's clock: the host's, plus what the script slept.
    pub fn now_ms(&self) -> f64 {
        self.with(|h| h.now_ms()) + self.slept_ms.get()
    }

    /// `$.sleep`: the run's clock moves on without holding the thread.
    pub fn sleep(&self, ms: f64) {
        if ms.is_finite() && ms > 0.0 {
            self.slept_ms.set(self.slept_ms.get() + ms);
        }
    }
}

/// The link of the running script.
///
/// # Panics
///
/// Outside a run.
pub(crate) fn link(ctx: &Context) -> Rc<HostLink> {
    ctx.get_data::<HostData>()
        .expect("a running script's context holds its host")
        .0
        .clone()
}

/// Run `f` with the host of the running script.
pub(crate) fn with_host<R>(ctx: &Context, f: impl FnOnce(&mut dyn DocumentHost) -> R) -> R {
    link(ctx).with(f)
}
