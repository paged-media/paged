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

//! `#targetengine "name"` (engine ADR 1329): ExtendScript's persistent
//! engines mapped onto paged's ([`paged_script::engines`], engine ADR
//! 1328). A script naming an engine other than `main` runs in the host's
//! engine of that name, kind [`KIND`]: its globals and functions, and the
//! ExtendScript state beside them (the evaluated units, `$`'s kept members,
//! the object registry, the door to paged's object model), are what the
//! engine's earlier runs left. `main`,
//! and no directive, run in a fresh engine each time, as InDesign does.

use boa_engine::Context;
use paged_host_api::DocumentHost;
use paged_script::engines::{engines, Engine};

use crate::es::{Directive, EsState, Unit};

/// The kind the adapter's engines are kept under.
pub const KIND: &str = "ids";

/// The engine that runs every script anew.
pub const MAIN: &str = "main";

/// What the adapter keeps beside an engine's context.
pub(crate) struct Kept {
    pub es: EsState,
    pub dom: crate::dom::Registry,
    /// The door to paged's object model the engine's first run installed
    /// (engine ADR 1327).
    pub model: Option<boa_engine::JsObject>,
}

/// The persistent engine `unit` names, if any: its `#targetengine`, unless
/// that is `main` or empty.
pub(crate) fn named(unit: &Unit) -> Option<String> {
    unit.directives.iter().find_map(|d| match d {
        Directive::TargetEngine(name) if !name.is_empty() && name != MAIN => Some(name.clone()),
        _ => None,
    })
}

/// Engine `name` of `host`, taken out for a run: its context and what the
/// adapter kept beside it; `None` when the host has none of that name yet.
pub(crate) fn take(host: &mut dyn DocumentHost, name: &str) -> Option<(Context, Kept)> {
    let engine = engines(host).take(KIND, name)?;
    let kept = engine.data?.downcast::<Kept>().ok()?;
    Some((engine.context, *kept))
}

/// Keep engine `name` on `host` for the next run that names it.
pub(crate) fn keep(host: &mut dyn DocumentHost, name: &str, context: Context, kept: Kept) {
    let mut engine = Engine::new(context);
    engine.data = Some(Box::new(kept));
    engines(host).keep(KIND, name, engine);
}

/// The names of the persistent engines `host` keeps.
pub fn names(host: &mut dyn DocumentHost) -> Vec<String> {
    engines(host).names(KIND)
}
