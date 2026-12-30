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

//! Data ADR 560, engine ADR 1385 — a catalogue: the composition's second
//! kind, a template PAGE repeated once per record (or per group of
//! records), each copy's template fields filled with the values the data
//! engine decided for its instance (`plan_catalogue`; a field's
//! constraints refuse a value there, before anything is written). Every
//! host writes a catalogue through [`catalogue`]: the command line and the
//! job host plan it from the recipe's bound fields, a plug-in hands over
//! the plan its data engine made (`doc.dataCompose({ page, plan })`).
//!
//! The template page carries the label `{ catalogue: <page id> }` and every
//! copy inherits it (a copied page keeps its labels), so a second run finds
//! the copies the first one made, removes them and copies again. A copy's
//! fields are written the way the template form writes them
//! (`lower_template_fields`, engine ADR 1001): a text keeps the style of
//! the text it replaces, a picture takes the field's fitting, a visibility
//! field shows or hides its item. One undo step; an error takes everything
//! back.

use paged_canvas::channel::{Mutation, PageSummary};
use paged_canvas::template::{FieldValue, TemplateFieldSummary, TemplateFieldValue};
use paged_canvas::{CanvasModel, PageId};
use serde_json::{json, Value};

use crate::compose::envelope;
use crate::write::LABEL_KEY;

/// One copy of the template page: its instance's label (a record number or
/// a group's values) and the value each field takes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CatalogueCopy {
    pub label: String,
    pub values: Vec<TemplateFieldValue>,
}

/// The copies a data engine's catalogue plan (`{ instances: [{ label,
/// values: [{ field, outcome, … }] }], totalRecords, unknownColumns }`)
/// asks for. A value the plan refused, or a column it does not know, is an
/// error naming the first; a value it leaves is not written.
pub fn copies_from_plan(plan: &Value) -> Result<Vec<CatalogueCopy>, String> {
    if let Some(unknown) = plan["unknownColumns"].as_array().filter(|u| !u.is_empty()) {
        let names: Vec<&str> = unknown.iter().filter_map(Value::as_str).collect();
        return Err(format!("no column {}", names.join(", ")));
    }
    let instances = plan["instances"]
        .as_array()
        .ok_or("the plan lists no instances")?;
    instances
        .iter()
        .map(|inst| {
            let label = match &inst["label"] {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            let mut values = Vec::new();
            for v in inst["values"].as_array().into_iter().flatten() {
                let name = v["field"].as_str().ok_or("a value names no field")?;
                let value = match v["outcome"].as_str() {
                    Some("text") => FieldValue::Text {
                        text: v["text"].as_str().unwrap_or_default().to_string(),
                    },
                    Some("image") => FieldValue::Image {
                        uri: v["uri"].as_str().unwrap_or_default().to_string(),
                    },
                    Some("visible") => FieldValue::Visible {
                        visible: v["visible"].as_bool().unwrap_or(false),
                    },
                    Some("leave") => continue,
                    Some("refused") => {
                        let why = match v["code"].as_str() {
                            Some("required") => "a value is required".to_string(),
                            Some("tooLong") => format!(
                                "longer than the field allows ({} characters)",
                                v["detail"].as_str().unwrap_or("?")
                            ),
                            _ => v["detail"].as_str().unwrap_or("an error").to_string(),
                        };
                        return Err(format!("{label}, field {name}: {why}"));
                    }
                    other => return Err(format!("field {name}: no outcome {other:?}")),
                };
                values.push(TemplateFieldValue {
                    name: name.to_string(),
                    value,
                });
            }
            Ok(CatalogueCopy { label, values })
        })
        .collect()
}

/// The template page `page` belongs to as a catalogue's page, if it does.
pub fn catalogue_of(page: &PageSummary) -> Option<String> {
    let entry = page.plugin_metadata.iter().find(|e| e.key == LABEL_KEY)?;
    let label: Value = serde_json::from_str(&entry.value).ok()?;
    label["data"]["catalogue"].as_str().map(str::to_string)
}

/// The document's template fields, each with the page its item is on.
pub fn placed_fields(model: &CanvasModel) -> Vec<(Option<String>, TemplateFieldSummary)> {
    let rows = model.template_fields();
    let ids: Vec<_> = rows.iter().filter_map(|r| r.element_id.clone()).collect();
    let geometry = model.element_geometry(&ids);
    let page = |row: &TemplateFieldSummary| {
        let item = row.element_id.as_ref()?;
        let at = geometry.iter().find(|g| &g.id == item)?;
        at.page_id.as_ref().map(|p| p.0.clone())
    };
    rows.into_iter().map(|row| (page(&row), row)).collect()
}

/// The template fields on each page: per page id, each name's first row.
fn fields_by_page(model: &CanvasModel) -> Vec<(String, Vec<TemplateFieldSummary>)> {
    let mut out: Vec<(String, Vec<TemplateFieldSummary>)> = Vec::new();
    for (page, row) in placed_fields(model) {
        let Some(page) = page else {
            continue;
        };
        let at = match out.iter().position(|(p, _)| *p == page) {
            Some(i) => i,
            None => {
                out.push((page, Vec::new()));
                out.len() - 1
            }
        };
        let fields = &mut out[at].1;
        if !fields.iter().any(|f| f.field.name == row.field.name) {
            fields.push(row);
        }
    }
    out
}

/// The template fields on `page`, each name's first row there.
pub fn fields_on_page(model: &CanvasModel, page: &str) -> Vec<TemplateFieldSummary> {
    fields_by_page(model)
        .into_iter()
        .find(|(p, _)| p == page)
        .map(|(_, f)| f)
        .unwrap_or_default()
}

/// Make the catalogue of template page `page` hold `copies`, in order, the
/// template page itself the first: the report, as one undo step, or an
/// error and nothing written. A preview writes in a copy of the document
/// (engine ADR 1310) and leaves this one as it is.
pub fn catalogue(
    model: &mut CanvasModel,
    page: &str,
    copies: &[CatalogueCopy],
    preview: bool,
) -> Result<Value, String> {
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, page, copies)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    let mark = model.last_applied_seq();
    match write(model, page, copies) {
        Ok(report) => {
            model.group_undo_runs_since(mark, |_| true);
            Ok(report)
        }
        Err(e) => {
            model.group_undo_runs_since(mark, |_| true);
            if model.last_applied_seq() != mark {
                model.undo();
            }
            Err(e)
        }
    }
}

fn apply(model: &mut CanvasModel, m: Mutation, what: &str) -> Result<(), String> {
    model
        .apply_mutation(&m)
        .map(|_| ())
        .map_err(|e| format!("{what}: {e}"))
}

fn write(model: &mut CanvasModel, page: &str, copies: &[CatalogueCopy]) -> Result<Value, String> {
    let before = model.pages();
    let template = before
        .iter()
        .find(|p| p.self_id == page)
        .ok_or_else(|| format!("no page {page} in the document"))?;
    let marked = catalogue_of(template).as_deref() == Some(page);
    let removed: Vec<String> = before
        .iter()
        .filter(|p| p.self_id != page && catalogue_of(p).as_deref() == Some(page))
        .map(|p| p.self_id.clone())
        .collect();
    // 1. The pages: mark the template page, remove the last run's copies,
    //    copy the template once per further instance.
    if !marked {
        apply(
            model,
            Mutation::SetPageMetadata {
                page: PageId(page.to_string()),
                key: LABEL_KEY.to_string(),
                value: Some(envelope(json!({ "catalogue": page }))),
                caller: None,
            },
            "mark the template page",
        )?;
    }
    for p in &removed {
        apply(
            model,
            Mutation::DeletePage {
                page_id: PageId(p.clone()),
            },
            "remove the last run's copy",
        )?;
    }
    for _ in 1..copies.len() {
        apply(
            model,
            Mutation::DuplicatePage {
                page: PageId(page.to_string()),
            },
            "copy the template page",
        )?;
    }
    // 2. The fields: every copy, in document order, from its instance.
    let pages: Vec<String> = model
        .pages()
        .iter()
        .filter(|p| p.self_id == page || catalogue_of(p).as_deref() == Some(page))
        .map(|p| p.self_id.clone())
        .collect();
    let fields = fields_by_page(model);
    let mut missing = Vec::new();
    for (copy, at) in copies.iter().zip(&pages) {
        let on: &[TemplateFieldSummary] = fields
            .iter()
            .find(|(p, _)| p == at)
            .map_or(&[], |(_, f)| f.as_slice());
        let (present, absent): (Vec<_>, Vec<_>) = copy
            .values
            .iter()
            .cloned()
            .partition(|v| on.iter().any(|f| f.field.name == v.name));
        if !absent.is_empty() {
            missing.push(json!({
                "copy": copy.label,
                "fields": absent.iter().map(|v| v.name.clone()).collect::<Vec<_>>(),
            }));
        }
        let batch = model
            .lower_template_fields_in(on, &present)
            .map_err(|problems| {
                let first = &problems[0];
                format!("{}, field {}: {}", copy.label, first.name, first.problem)
            })?;
        if matches!(&batch, Mutation::Batch { ops, .. } if !ops.is_empty()) {
            apply(model, batch, "fill a copy's fields")?;
        }
    }
    Ok(json!({
        "page": page,
        "pages": pages,
        "copies": copies.len(),
        "removed": removed.len(),
        "missing": missing,
    }))
}
