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

//! Engine ADR 1385 — Repeat with data on the host: the records of the
//! document's own query, read from the run's sources by the recipe, handed
//! to the one composition (`paged_merge::compose`), with the key fields the
//! recipe gives the query.

use anyhow::{anyhow, Result};
use data_core::QueryId;
use paged_merge::ComposeSpec;
use serde_json::Value;

use super::apply::{load, ApplyRun};
use super::Session;

/// The key fields the recipe gives `query`, if any.
fn key_fields(payload: &Value, query: &str) -> Vec<String> {
    payload["queries"]
        .as_array()
        .and_then(|qs| qs.iter().find(|q| q["id"] == query))
        .and_then(|q| q["key"].as_array())
        .map(|k| {
            k.iter()
                .filter_map(|f| f.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Compose `spec` over the run's records of its query: one undo step, or
/// nothing.
pub fn compose(session: &mut Session, run: &mut ApplyRun<'_>, spec: &ComposeSpec) -> Result<Value> {
    let loaded = load(session, run, false)?;
    let query = QueryId::from(spec.query.as_str());
    let records = loaded
        .data
        .merge_records(&query)
        .map_err(|e| anyhow!("the query {}: {e}", spec.query))?
        .clone();
    let keys = key_fields(&loaded.recipe.payload, &spec.query);
    paged_merge::compose(session.model_mut()?, &records, spec, &keys).map_err(|e| anyhow!(e))
}
