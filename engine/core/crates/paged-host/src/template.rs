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

//! Filling a template's fields as a filler (engine ADR 1001), with the
//! engine messages the editor's form sends: `paged template fill` and a
//! script's `doc.fillTemplate(values)` both fill through [`fill`]
//! (engine ADR 1323).

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::template::{FieldValue, TemplateFieldValue};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::session::DocSession;

/// The values a fill takes, as a script and `--values` give them
/// ([`paged_host_api::options::template_values`]).
pub fn values_from_json(parsed: Value) -> Result<Vec<TemplateFieldValue>> {
    paged_host_api::options::template_values(parsed).map_err(Error::invalid)
}

/// `values` as their fields take them: a text given to an alternates field
/// names the member to show (engine ADR 1017).
fn as_fields_take(
    session: &DocSession,
    values: Vec<TemplateFieldValue>,
) -> Result<Vec<TemplateFieldValue>> {
    let rows = session.model()?.template_fields();
    Ok(values
        .into_iter()
        .map(|v| {
            let alternates = rows.iter().any(|r| {
                r.field.name == v.name
                    && r.field.kind == paged_template::TemplateFieldKind::Alternates
            });
            match v.value {
                FieldValue::Text { text } if alternates => TemplateFieldValue {
                    name: v.name,
                    value: FieldValue::Alternate { member: text },
                },
                _ => v,
            }
        })
        .collect())
}

/// What a fill came to.
pub enum Filled {
    /// The fields are set, as one step.
    Applied,
    /// The values do not fit their fields: the engine's problems, nothing
    /// set.
    Refused(Vec<paged_canvas::template::TemplateFieldProblem>),
    /// The engine refused the step (the role may not, say).
    Failed(paged_canvas::channel::WorkerError),
}

/// Fill `values` in a session of `role`: the session takes the role, then
/// sets the fields as one step. `paged serve`'s template fills through it
/// with the role its call names; [`fill`] as a filler.
pub fn fill_as(
    session: &mut DocSession,
    values: Vec<TemplateFieldValue>,
    role: paged_template::Role,
) -> Result<Filled> {
    let values = as_fields_take(session, values)?;
    let policy = paged_template::SessionPolicy {
        role,
        overrides: vec![],
    };
    match session.send(MainToWorkerKind::SetSessionPolicy { policy })? {
        WorkerToMainKind::SessionPolicyApplied { .. } => {}
        other => {
            return Err(Error::engine(format!(
                "the engine did not take the role: {other:?}"
            )))
        }
    }
    match session.send(MainToWorkerKind::SetTemplateFields { values })? {
        WorkerToMainKind::MutationApplied { .. } => Ok(Filled::Applied),
        WorkerToMainKind::TemplateFieldsRefused { problems } => Ok(Filled::Refused(problems)),
        WorkerToMainKind::MutationFailed { error } => Ok(Filled::Failed(error)),
        other => Err(Error::engine(format!(
            "fill: the engine answered {other:?}"
        ))),
    }
}

/// Fill `values` in a filler session ([`fill_as`]). An error names what was
/// refused.
pub fn fill(session: &mut DocSession, values: Vec<TemplateFieldValue>) -> Result<()> {
    match fill_as(session, values, paged_template::Role::Filler)? {
        Filled::Applied => Ok(()),
        Filled::Refused(problems) => Err(Error::invalid(format!(
            "values do not fit their fields: {}",
            serde_json::to_string(&problems).unwrap_or_default()
        ))),
        Filled::Failed(error) => Err(Error::engine(format!(
            "fill refused: {}",
            serde_json::to_string(&error).unwrap_or_default()
        ))),
    }
}
