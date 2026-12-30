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

//! The one writer of property bindings (data ADR 558; PM-0023 D9), and so
//! of visibility bindings, which are the `elementVisible` property: the
//! editor hands it what its data engine resolved (`doc.dataApply` with
//! `lowered: { kind: "properties" }`), `paged data apply` what it resolved
//! from the recipe.
//!
//! Every selector is resolved once, a colour becomes the swatch it names or
//! a swatch minted for a literal colour (once, in the same batch), and every
//! write is planned by the set planner ([`crate::set_plan`], what
//! `paged.set` plans). One batch, one undo step: a write the document
//! refuses is reported and the batch applied again without it; a refused
//! swatch takes the writes that need it.

use std::collections::BTreeMap;

use data_core::property::{ColorIntent, PropertyOutcome, TargetRef};
use data_lower::LoweredProperty;
use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
use paged_wire::Address;
use serde_json::{json, Map, Value};

/// One property binding's decision for an apply.
pub struct PropertyWrite<'a> {
    pub binding: &'a str,
    pub property: &'a LoweredProperty,
    /// The selector a `Host` target names, the element whose label carries
    /// the binding, when the caller knows it.
    pub host: Option<&'a str>,
}

/// What became of one binding.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Written,
    Kept,
    Failed,
}

/// One binding's row of the report.
#[derive(Debug, Clone)]
pub struct PropertyRow {
    pub binding: String,
    pub path: String,
    pub outcome: Outcome,
    /// Why nothing was written (kept or failed).
    pub reason: Option<String>,
    /// The value written (a colour as its swatch's self id).
    pub value: Option<Value>,
    /// The objects the target named.
    pub targets: Vec<String>,
    /// The document's typed refusal (its `WorkerError` as JSON, a template
    /// policy's `notPermitted` with its permission and target), when the
    /// document refused the write.
    pub error: Option<Value>,
}

/// What one apply wrote.
#[derive(Debug, Clone, Default)]
pub struct PropertyReport {
    pub rows: Vec<PropertyRow>,
    /// Objects written.
    pub applied: usize,
    /// Undo steps taken: 0 or 1.
    pub undo_steps: u32,
}

impl PropertyReport {
    /// The report as the editor reads it: `{ applied, undoSteps, written:
    /// { binding: objects }, skipped: { binding: reason }, rows }`; a
    /// refusal's reason ends with the document's typed error as JSON, which
    /// the editor reads a template policy's refusal from.
    pub fn to_json(&self) -> Value {
        let mut written = Map::new();
        let mut skipped = Map::new();
        let rows: Vec<Value> = self
            .rows
            .iter()
            .map(|r| {
                match r.outcome {
                    Outcome::Written => {
                        written.insert(r.binding.clone(), json!(r.targets.len()));
                    }
                    _ => {
                        let reason = r.reason.clone().unwrap_or_default();
                        let reason = match &r.error {
                            Some(error) => format!("{reason} {error}"),
                            None => reason,
                        };
                        skipped.insert(r.binding.clone(), json!(reason));
                    }
                }
                json!({
                    "binding": r.binding,
                    "path": r.path,
                    "outcome": match r.outcome {
                        Outcome::Written => "written",
                        Outcome::Kept => "kept",
                        Outcome::Failed => "failed",
                    },
                    "reason": r.reason,
                    "value": r.value,
                    "targets": r.targets,
                    "error": r.error,
                })
            })
            .collect();
        json!({
            "applied": self.applied,
            "undoSteps": self.undo_steps,
            "written": written,
            "skipped": skipped,
            "rows": rows,
        })
    }
}

/// The swatch a colour names in `model`, by self id, by name, or as
/// `Color/<name>`.
fn find_swatch(model: &CanvasModel, intent: &ColorIntent) -> Option<String> {
    let swatches = model.swatches();
    let named = format!("Color/{}", intent.name);
    swatches
        .iter()
        .find(|s| s.self_id == intent.name)
        .or_else(|| swatches.iter().find(|s| s.name == intent.name))
        .or_else(|| swatches.iter().find(|s| s.self_id == named))
        .map(|s| s.self_id.clone())
}

/// The swatch minted for a literal colour no swatch has.
fn mint(intent: &ColorIntent) -> Option<(String, Mutation)> {
    let spec = intent.spec.as_ref()?;
    let named = format!("Color/{}", intent.name);
    let create = Mutation::CreateSwatch {
        spec: paged_mutate::SwatchSpec {
            self_id: Some(named.clone()),
            name: Some(intent.name.clone()),
            space: spec.space.clone(),
            value: spec.value.iter().map(|v| *v as f32).collect(),
            model: Some("Process".into()),
            alternate_space: None,
            alternate_value: Vec::new(),
            tint: None,
            alpha: None,
            pattern: None,
            theme_ref: None,
        },
    };
    Some((named, create))
}

/// A write another writer planned, sent in the same batch as the property
/// writes (a data set's text, picture and visibility rows), and reported
/// as their rows are: written, kept with why, or failed when the document
/// refuses it.
pub struct Alongside {
    pub binding: String,
    /// What it writes (`textVariableContents`, `elementVisible`, …).
    pub path: String,
    pub value: Option<Value>,
    pub targets: Vec<String>,
    /// The ops, or why nothing is written.
    pub ops: Result<Vec<Mutation>, String>,
}

/// Write every property binding of one apply: one batch, one undo step.
pub fn write(model: &mut CanvasModel, writes: &[PropertyWrite]) -> PropertyReport {
    write_with(model, writes, Vec::new())
}

/// [`write`], with `alongside` in the same batch.
pub fn write_with(
    model: &mut CanvasModel,
    writes: &[PropertyWrite],
    alongside: Vec<Alongside>,
) -> PropertyReport {
    let mut report = PropertyReport::default();
    let mut resolved: BTreeMap<String, Result<Vec<Address>, String>> = BTreeMap::new();
    // The swatches minted for the batch, by self id.
    let mut creates: Vec<(String, Mutation)> = Vec::new();
    // Each planned write: its row, and the swatch it needs minted.
    let mut ops: Vec<(usize, Option<String>, Mutation)> = Vec::new();
    for w in writes {
        let path = w.property.path.clone();
        let row = report.rows.len();
        let mut entry = PropertyRow {
            binding: w.binding.to_string(),
            path: path.clone(),
            outcome: Outcome::Failed,
            reason: None,
            value: None,
            targets: Vec::new(),
            error: None,
        };
        let (value, color) = match &w.property.outcome {
            PropertyOutcome::Keep { reason } => {
                entry.outcome = Outcome::Kept;
                entry.reason = Some(reason.clone());
                report.rows.push(entry);
                continue;
            }
            PropertyOutcome::Fail { message } => {
                entry.reason = Some(message.clone());
                report.rows.push(entry);
                continue;
            }
            PropertyOutcome::Write { value, color } => (value, color),
        };
        let selector = match &w.property.target {
            TargetRef::Selector(s) => Some(s.as_str()),
            TargetRef::Host => w.host,
        };
        let Some(selector) = selector else {
            entry.reason = Some("a host target outside a label".into());
            report.rows.push(entry);
            continue;
        };
        let targets = resolved
            .entry(selector.to_string())
            .or_insert_with(|| model.query(selector).map_err(|e| e.to_string()))
            .clone();
        let targets = match targets {
            Ok(t) if !t.is_empty() => t,
            Ok(_) => {
                entry.reason = Some(format!("{selector} names nothing"));
                report.rows.push(entry);
                continue;
            }
            Err(e) => {
                entry.reason = Some(format!("the target {selector} could not be resolved: {e}"));
                report.rows.push(entry);
                continue;
            }
        };
        entry.targets = targets.iter().map(Address::to_string).collect();
        let mut needs = None;
        let value = match color {
            Some(intent) => match find_swatch(model, intent) {
                Some(self_id) => json!(self_id),
                None if creates
                    .iter()
                    .any(|(id, _)| *id == format!("Color/{}", intent.name)) =>
                {
                    needs = Some(format!("Color/{}", intent.name));
                    json!(format!("Color/{}", intent.name))
                }
                None => match mint(intent) {
                    Some((self_id, create)) => {
                        creates.push((self_id.clone(), create));
                        needs = Some(self_id.clone());
                        json!(self_id)
                    }
                    None => {
                        entry.reason = Some(format!(
                            "no swatch named \"{}\" in this document",
                            intent.name
                        ));
                        report.rows.push(entry);
                        continue;
                    }
                },
            },
            None => serde_json::to_value(value).unwrap_or(Value::Null),
        };
        entry.value = Some(value.clone());
        let mut planned = Vec::with_capacity(targets.len());
        let mut refused = None;
        for t in &targets {
            match crate::set_plan::set(model, t, &path, value.clone()) {
                Ok(m) => planned.push(m),
                Err(e) => {
                    refused = Some(format!("{t}: {e}"));
                    break;
                }
            }
        }
        if let Some(why) = refused {
            entry.reason = Some(why);
            report.rows.push(entry);
            continue;
        }
        entry.outcome = Outcome::Written;
        report.rows.push(entry);
        ops.extend(planned.into_iter().map(|m| (row, needs.clone(), m)));
    }
    for a in alongside {
        let row = report.rows.len();
        let mut entry = PropertyRow {
            binding: a.binding,
            path: a.path,
            outcome: Outcome::Kept,
            reason: None,
            value: a.value,
            targets: a.targets,
            error: None,
        };
        match a.ops {
            Ok(list) if !list.is_empty() => {
                entry.outcome = Outcome::Written;
                ops.extend(list.into_iter().map(|m| (row, None, m)));
            }
            Ok(_) => entry.reason = Some("nothing to write".into()),
            Err(why) => entry.reason = Some(why),
        }
        report.rows.push(entry);
    }
    apply(model, &mut report, creates, ops);
    report
}

/// Apply the planned writes as one batch, dropping a refused write (or a
/// refused swatch with the writes that need it) and applying the rest.
fn apply(
    model: &mut CanvasModel,
    report: &mut PropertyReport,
    mut creates: Vec<(String, Mutation)>,
    mut ops: Vec<(usize, Option<String>, Mutation)>,
) {
    let fail = |report: &mut PropertyReport, row: usize, why: String, error: &Option<Value>| {
        let r = &mut report.rows[row];
        r.outcome = Outcome::Failed;
        r.reason = Some(why);
        r.error = error.clone();
    };
    while !ops.is_empty() {
        // A swatch no write needs any longer is not minted.
        creates.retain(|(id, _)| ops.iter().any(|(_, n, _)| n.as_deref() == Some(id)));
        let batch: Vec<Mutation> = creates
            .iter()
            .map(|(_, m)| m.clone())
            .chain(ops.iter().map(|(_, _, m)| m.clone()))
            .collect();
        let (error, typed) = match model.apply_mutation(&Mutation::Batch {
            ops: batch,
            label: None,
        }) {
            Ok(_) => {
                report.applied = ops.len();
                report.undo_steps = 1;
                return;
            }
            Err(e) => (e.to_string(), serde_json::to_value(&e).ok()),
        };
        match crate::variable::failed_child(&error) {
            Some(i) if i < creates.len() => {
                let (id, _) = creates.remove(i);
                let rows: Vec<usize> = ops
                    .iter()
                    .filter(|(_, n, _)| n.as_deref() == Some(id.as_str()))
                    .map(|(r, _, _)| *r)
                    .collect();
                for row in rows {
                    fail(
                        report,
                        row,
                        format!("mint the swatch {id}: {error}"),
                        &typed,
                    );
                    ops.retain(|(r, _, _)| *r != row);
                }
            }
            Some(i) => {
                let row = ops[i - creates.len()].0;
                let path = report.rows[row].path.clone();
                fail(
                    report,
                    row,
                    format!("the document refused {path}: {error}"),
                    &typed,
                );
                ops.retain(|(r, _, _)| *r != row);
            }
            None => {
                let rows: Vec<usize> = ops.iter().map(|(r, _, _)| *r).collect();
                for row in rows {
                    fail(
                        report,
                        row,
                        format!("the document refused the apply: {error}"),
                        &typed,
                    );
                }
                return;
            }
        }
    }
}
