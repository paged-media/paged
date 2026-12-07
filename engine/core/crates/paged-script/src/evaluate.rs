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

//! A run's evaluation: the bridge installed once per context, then the
//! script, sliced under its budget (engine ADRs 1323, 1328).

use boa_engine::{Context, Script, Source};

use crate::{budget, format_error, host_bridge, install_bridge, object_model, outcome_of};
use crate::{Outcome, ScriptBudget};

/// Install the bridge and evaluate `source`. A source that parses only
/// with top-level `await` runs as the body of an async function (its
/// `return` value is what prints), so `await paged.get(plugin, …)` works
/// at the top level; every other source runs exactly as before.
pub(crate) fn evaluate(ctx: &mut Context, source: &str, budget: &ScriptBudget) -> Outcome {
    if let Err(e) = install(ctx) {
        return Outcome::Failed(e);
    }
    evaluate_installed(ctx, source, budget)
}

/// Install the bridge, the frame proxy and the object model into a fresh
/// context: once per context (a persistent engine keeps them).
pub(crate) fn install(ctx: &mut Context) -> Result<(), String> {
    if let Err(e) = install_bridge(ctx) {
        return Err(format!("bridge install: {}", format_error(&e, ctx)));
    }
    for code in [
        include_str!("frame.js"),
        host_bridge::TRACK_BOOTSTRAP,
        object_model::bootstrap(),
    ] {
        if let Err(e) = ctx.eval(Source::from_bytes(code.as_bytes())) {
            return Err(format!("bootstrap: {}", format_error(&e, ctx)));
        }
    }
    Ok(())
}

/// [`evaluate`] in a context [`install`] has set up.
pub(crate) fn evaluate_installed(
    ctx: &mut Context,
    source: &str,
    budget: &ScriptBudget,
) -> Outcome {
    // The run itself evaluates sliced, under the whole-run work budget and
    // the wall clock (engine ADR 1323): the one mechanism.
    let script = match Script::parse(Source::from_bytes(source.as_bytes()), None, ctx) {
        Ok(script) => script,
        Err(e) if source.contains("await") => {
            let wrapped = format!("(async () => {{\n{source}\n}})()");
            match Script::parse(Source::from_bytes(wrapped.as_bytes()), None, ctx) {
                Ok(script) => script,
                // Report the ORIGINAL parse error: the wrapper is ours.
                Err(_) => return Outcome::Failed(format_error(&e, ctx)),
            }
        }
        Err(e) => return Outcome::Failed(format_error(&e, ctx)),
    };
    match budget::evaluate(ctx, &script, budget) {
        Ok(v) => outcome_of(v),
        Err(e) => Outcome::Failed(e),
    }
}
