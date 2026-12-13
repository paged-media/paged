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

//! A candidate (engine ADR 1382): what a data apply would make, made on a
//! copy of the document. The copy is the model's sandbox (engine ADR 1310):
//! the scene cloned and built cold with the same fonts, profiles and
//! settings, so the apply runs the writers it always runs and touches
//! nothing of the open document: not its content, its undo history, its
//! revision nor its labels. The candidate answers the apply's report and
//! what a production check reads: its pages, the stories it leaves overset,
//! the publication check (preflight) and the digest a later run is compared
//! with (`digest_report`).

use anyhow::Result;
use serde_json::{json, Value};

use super::{apply, ApplyRun};
use crate::session::DocSession as Session;

/// The candidate of `run` on `session`'s document, and the copy it was made
/// on, for a caller that renders it.
pub fn candidate(session: &Session, run: &mut ApplyRun<'_>) -> Result<(Value, Session)> {
    let revision = session.model()?.document_revision();
    let mut copy = session.sandbox()?;
    let report = apply(&mut copy, run)?;
    let model = copy.model()?;
    let mut preflight = paged_preflight::preflight(
        model,
        &paged_host_api::PreflightOptions::default(),
        &paged_preflight::Reports::of_model(model),
    )
    .map_err(anyhow::Error::msg)?;
    // The run's own findings beside the copy's (engine ADR 1384).
    paged_preflight::data::add_data(&mut preflight, &report);
    let overset: Vec<&str> = preflight
        .findings
        .iter()
        .filter(|f| f.rule == "text.overset")
        .filter_map(|f| f.story.as_deref())
        .collect();
    let out = json!({
        "revision": revision,
        "apply": report,
        "pages": model.page_count(),
        "overset": overset,
        "preflight": preflight,
        "digest": model.digest_report(),
    });
    Ok((out, copy))
}
