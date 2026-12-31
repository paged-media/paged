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

//! A template's fields: their values, and filling them as a filler (engine
//! ADR 1001) with the engine messages the editor's form sends. `paged
//! template` and a script's `paged.templateFields()` and
//! `doc.fillTemplate(values)` all come through here (engine ADR 1323). A
//! field of a module is read and written by that module (engine ADR 1548).

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::template::{
    FieldValue, TemplateFieldProblem, TemplateFieldSummary, TemplateFieldValue,
};
use paged_canvas::CanvasModel;
use paged_host_api::FieldFill;
use paged_template::{DeriveOptions, SkippedTag};
use serde_json::{json, Value};

use crate::error::{Error, Result};
use crate::modules::fields::{self, Field};
use crate::modules::registry;
use crate::session::DocSession;

/// The values a fill takes, as a script and `--values` give them
/// ([`paged_host_api::options::template_values`]).
pub fn values_from_json(parsed: Value) -> Result<Vec<FieldFill>> {
    paged_host_api::options::template_values(parsed).map_err(Error::invalid)
}

/// A row's field as its module takes it, with its kind; `None` for one of
/// the engine's own.
fn of_module(row: &TemplateFieldSummary) -> Option<(&str, Field<'_>)> {
    let module = row.field.module.as_ref()?;
    let field = Field {
        name: &row.field.name,
        target: &row.target_id,
        def: &module.def,
    };
    Some((&module.kind, field))
}

/// The document's fields as rows of the `templateFields` collection, a
/// module's field with the value its module reads; none where the module
/// finds none.
pub fn fields(session: &mut DocSession) -> Result<Vec<Value>> {
    let rows = session.model()?.template_fields();
    let rows = rows.iter().map(|row| {
        let mut json = serde_json::to_value(row).unwrap_or_default();
        if let Some((kind, field)) = of_module(row) {
            let value = fields::read(session, kind, &field);
            json["value"] = value.map_or(Value::Null, |v| json!({ "kind": "module", "value": v }));
        }
        json
    });
    Ok(rows.collect())
}

/// The values a filled document holds, as [`fill`] takes them.
fn values(session: &mut DocSession) -> Result<Vec<FieldFill>> {
    let rows = session.model()?.template_fields();
    let held = rows.iter().filter_map(|row| {
        let value = match of_module(row) {
            Some((kind, field)) => {
                let value = fields::kept(session, kind, &field)?;
                json!({ "kind": "module", "value": value })
            }
            None => serde_json::to_value(row.value.as_ref()?).ok()?,
        };
        Some(FieldFill {
            name: row.field.name.clone(),
            value,
        })
    });
    Ok(held.collect())
}

/// `value` as its field takes it: a text given to an alternates field names
/// the member to show (engine ADR 1017).
fn as_the_field_takes(
    value: FieldFill,
    rows: &[TemplateFieldSummary],
) -> Result<TemplateFieldValue> {
    let value = value.engine_value().map_err(Error::invalid)?;
    let alternates = |r: &TemplateFieldSummary| {
        r.field.name == value.name && r.field.kind == paged_template::TemplateFieldKind::Alternates
    };
    Ok(match value.value {
        FieldValue::Text { text } if rows.iter().any(alternates) => TemplateFieldValue {
            name: value.name,
            value: FieldValue::Alternate { member: text },
        },
        _ => value,
    })
}

/// Make the document a template: what its XML tags describe, written as the
/// template's fields in one step (engine ADR 1002). Answers the tags that
/// name no field. The session becomes an author's: only an author writes a
/// template.
pub fn ingest(session: &mut DocSession, options: DeriveOptions) -> Result<Vec<SkippedTag>> {
    let derived = session.model()?.derived_template_fields(options);
    session.set_role(paged_template::Role::Author)?;
    let open = MainToWorkerKind::OpenAsTemplate {
        options,
        only: None,
    };
    match session.send(open)? {
        WorkerToMainKind::MutationApplied { .. } => Ok(derived.skipped),
        WorkerToMainKind::TemplateFieldsRefused { .. } => {
            let skipped = derived.skipped.iter();
            let skipped = skipped.map(|s| format!("; skipped {}: {}", s.tag, s.reason));
            Err(Error::invalid(format!(
                "nothing in the document is a field{}",
                skipped.collect::<String>()
            )))
        }
        WorkerToMainKind::MutationFailed { error } => Err(Error::engine(error.to_string())),
        other => Err(Error::engine(format!(
            "ingest: the engine answered {other:?}"
        ))),
    }
}

/// How a submission differs from the template with its fields filled the
/// same.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Differences {
    /// The pages that are drawn differently.
    pub pages: Vec<String>,
    /// Whether the documents differ as a whole.
    pub document: bool,
    /// The modules' objects that hold something else, by address.
    pub objects: Vec<String>,
}

impl Differences {
    pub fn is_none(&self) -> bool {
        *self == Self::default()
    }
}

/// `submission` against `filled`, the template with the submission's values.
fn differences(filled: &mut DocSession, submission: &mut DocSession) -> Result<Differences> {
    let mut found = Differences::default();
    {
        let (want, got) = (filled.model()?, submission.model()?);
        for page in want.page_ids().chain(got.page_ids()) {
            let drawn = |m: &CanvasModel| m.display_list_for_page(page).map(|d| d.digest());
            if drawn(want) != drawn(got) && !found.pages.contains(&page.0) {
                found.pages.push(page.0.clone());
            }
        }
        found.document = content_hash(want) != content_hash(got);
    }
    let want = registry::everything(filled);
    let mut got = registry::everything(submission);
    for (address, held) in want {
        if got.remove(&address) != Some(held) {
            found.objects.push(address);
        }
    }
    found.objects.extend(got.into_keys());
    found.objects.sort();
    Ok(found)
}

/// The document's hash without what the modules count their writes with: a
/// field filled twice holds what one filled once does.
fn content_hash(model: &CanvasModel) -> [u8; 32] {
    let mut scene = model.scene().clone();
    let spreads = scene.spreads.iter_mut().map(|s| &mut s.spread);
    for (key, label) in spreads.flat_map(|s| s.labels.values_mut()).flatten() {
        if let Some(held) = registry::uncounted(key, label) {
            *label = held;
        }
    }
    scene.canonical_hash()
}

/// A submission against its template.
pub struct Checked {
    /// The values the submission holds.
    pub values: Vec<FieldFill>,
    /// What else differs: changes the template did not allow.
    pub found: Differences,
}

/// Check `submission`: `template` takes the values it holds, as a filler, and
/// the two documents are compared.
pub fn check(template: &mut DocSession, submission: &mut DocSession) -> Result<Checked> {
    let own = values(template)?;
    let held = values(submission)?;
    let mark = template.model()?.last_applied_seq();
    let changed = held.iter().filter(|v| !own.contains(v)).cloned();
    refill(template, changed.collect(), &own)?;
    let mut found = differences(template, submission)?;
    if !found.is_none() && held.iter().any(|v| own.contains(v)) {
        // Filled with what the template says itself, perhaps: that can write
        // a text anew.
        template.take_back(mark);
        refill(template, held.clone(), &own)?;
        found = differences(template, submission)?;
    }
    Ok(Checked {
        values: held,
        found,
    })
}

/// Fill `given` in as a filler; `own` are the values the template holds.
fn refill(template: &mut DocSession, mut given: Vec<FieldFill>, own: &[FieldFill]) -> Result<()> {
    while !given.is_empty() {
        let role = paged_template::Role::Filler;
        let problems = match fill_as(template, given.clone(), role)? {
            Filled::Applied => return Ok(()),
            Filled::Refused(problems) => problems,
            failed => return done(failed),
        };
        // A value the template has itself was not filled in: it need not take
        // it.
        let all = given.len();
        given.retain(|v| {
            let refused = problems.iter().any(|p| p.name == v.name);
            !refused || !own.contains(v)
        });
        if given.len() == all {
            return done(Filled::Refused(problems));
        }
    }
    Ok(())
}

/// What a fill came to.
pub enum Filled {
    /// The fields are set, as one step.
    Applied,
    /// The values do not fit their fields: the problems, nothing set.
    Refused(Vec<TemplateFieldProblem>),
    /// The engine refused the step (the role may not, say).
    Failed(paged_canvas::channel::WorkerError),
}

/// Fill `values` in a session of `role`: the session takes the role, then
/// sets the fields as one step. `paged serve`'s template fills through it
/// with the role its call names; [`fill`] as a filler.
pub fn fill_as(
    session: &mut DocSession,
    values: Vec<FieldFill>,
    role: paged_template::Role,
) -> Result<Filled> {
    let rows = session.model()?.template_fields();
    let is_module = |v: &FieldFill| {
        let named = rows.iter().find(|r| r.field.name == v.name);
        named.is_some_and(|r| r.field.module.is_some())
    };
    let (of_modules, of_engine): (Vec<_>, Vec<_>) = values.into_iter().partition(is_module);
    let of_engine = of_engine.into_iter().map(|v| as_the_field_takes(v, &rows));
    let of_engine = of_engine.collect::<Result<Vec<_>>>()?;
    session.set_role(role)?;
    let mark = session.model()?.last_applied_seq();
    if of_modules.is_empty() || !of_engine.is_empty() {
        let values = MainToWorkerKind::SetTemplateFields { values: of_engine };
        match session.send(values)? {
            WorkerToMainKind::MutationApplied { .. } => {}
            WorkerToMainKind::TemplateFieldsRefused { problems } => {
                return Ok(Filled::Refused(problems))
            }
            WorkerToMainKind::MutationFailed { error } => return Ok(Filled::Failed(error)),
            other => {
                return Err(Error::engine(format!(
                    "fill: the engine answered {other:?}"
                )))
            }
        }
    }
    // In the order of the template's fields, whatever order the values came
    // in: what one module's write leaves may be what the next reads.
    let mut problems = Vec::new();
    for row in &rows {
        let given = of_modules.iter().find(|v| v.name == row.field.name);
        let (Some(given), Some((kind, field))) = (given, of_module(row)) else {
            continue;
        };
        if let Err(problem) = fields::write(session, kind, &field, given.module_value()) {
            problems.push(TemplateFieldProblem {
                name: given.name.clone(),
                problem,
            });
        }
    }
    if problems.is_empty() {
        session.group_since(mark)?;
        return Ok(Filled::Applied);
    }
    session.take_back(mark);
    Ok(Filled::Refused(problems))
}

/// Fill `values` in a filler session ([`fill_as`]), or in a viewer's, which
/// the engine refuses: a fill raises no session's role. An error names what
/// was refused.
pub fn fill(session: &mut DocSession, values: Vec<FieldFill>) -> Result<()> {
    let own = session.model()?.session_policy().role;
    let role = own.at_most(paged_template::Role::Filler);
    done(fill_as(session, values, role)?)
}

fn done(filled: Filled) -> Result<()> {
    match filled {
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
