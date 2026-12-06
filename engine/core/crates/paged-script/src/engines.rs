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

//! Persistent named engines (engine ADR 1328): a script context kept alive
//! on a document host by name, so what one run leaves in its globals (its
//! variables, its functions) the next run of the same name finds. Kept in
//! the host's state ([`DocumentHost::state`]), an engine lives as long as
//! its host: an instance of a server keeps them from call to call. A run
//! that names no engine runs in a fresh context, as before.
//!
//! paged's own `paged.*` scripts name one through
//! [`crate::run_on_host_in`] (kind [`PAGED`]); an adapter keeps its own
//! contexts here under a kind of its own (InDesign's `#targetengine`). A
//! context whose run a budget stopped is left mid-script, so it is never
//! kept: the next run of that name starts fresh.

use std::any::Any;
use std::collections::BTreeMap;

use boa_engine::Context;
use paged_host_api::DocumentHost;

/// The kind of paged's own `paged.*` engines.
pub const PAGED: &str = "paged";

/// A context kept by name, with what its runtime keeps beside it.
pub struct Engine {
    pub context: Context,
    /// How many runs it has served.
    pub runs: u64,
    /// The runtime's own state of the engine (an adapter's).
    pub data: Option<Box<dyn Any>>,
}

impl Engine {
    pub fn new(context: Context) -> Engine {
        Engine {
            context,
            runs: 0,
            data: None,
        }
    }
}

/// The engines of a host, by kind and name.
#[derive(Default)]
pub struct Engines {
    map: BTreeMap<(String, String), Engine>,
}

impl Engines {
    /// Take engine `name` of `kind` out for a run (put it back with
    /// [`Engines::keep`]).
    pub fn take(&mut self, kind: &str, name: &str) -> Option<Engine> {
        self.map.remove(&(kind.to_string(), name.to_string()))
    }

    /// Keep `engine` as `name` of `kind`.
    pub fn keep(&mut self, kind: &str, name: &str, engine: Engine) {
        self.map
            .insert((kind.to_string(), name.to_string()), engine);
    }

    /// The names of `kind`'s engines, in order.
    pub fn names(&self, kind: &str) -> Vec<String> {
        self.map
            .keys()
            .filter(|(k, _)| k == kind)
            .map(|(_, n)| n.clone())
            .collect()
    }

    /// Drop engine `name` of `kind`; whether there was one.
    pub fn remove(&mut self, kind: &str, name: &str) -> bool {
        self.take(kind, name).is_some()
    }
}

/// The engines kept on `host`.
pub fn engines(host: &mut dyn DocumentHost) -> &mut Engines {
    host.state().get_or_default::<Engines>()
}
