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

//! A catalogue (data ADR 560): the template fields of the document, what of
//! the data fills them, and the template page repeated over the records.

use data_bind::catalogue::CatalogueValue;
use data_core::QueryId;
use data_session::core::layouts::{CatalogueMode, CatalogueRun, TemplateFieldBinding};
use paged_canvas::template::TemplateFieldSummary;
use paged_merge::{catalogue_of, placed_fields};
use paged_template::TemplateFieldKind;
use serde_json::{json, Map, Value};

use super::{given, run, text_of};
use crate::data::live::{self, Live, Need};
use crate::data::{self, Compose};
use crate::modules::{failed, Answer};
use crate::DocSession;

/// What a catalogue can fill of a template.
fn fillable(row: &TemplateFieldSummary) -> bool {
    use TemplateFieldKind::{Image, Text, Visibility};
    matches!(row.field.kind, Text | Image | Visibility)
}

/// `templateFieldTargets`: the fields the data can fill, one row per name.
pub(super) fn targets(doc: &mut DocSession) -> Answer<Value> {
    live::read(doc, Need::Recipe, |doc, live| {
        let bound = &live.open.held.data.catalogue().fields;
        let mut out: Vec<Value> = Vec::new();
        for (page, row) in placed_fields(doc.model().map_err(failed)?) {
            let field = &row.field;
            if !fillable(&row) || out.iter().any(|r| r["name"] == field.name) {
                continue;
            }
            out.push(json!({
                "name": field.name,
                "kind": field.kind,
                "required": field.required,
                "maxLength": field.constraints.max_length,
                "page": page,
                "binding": bound.iter().find(|b| b.field == field.name),
            }));
        }
        Ok(json!(out))
    })
}

/// `bindTemplateField`: a field filled by an expression over a query.
pub(super) fn bind(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let (field, query, expr) = (
        text_of(args, "field"),
        text_of(args, "query"),
        text_of(args, "expr"),
    );
    live::write(doc, Need::Records, |doc, live| {
        let why = why_not(doc, live, field, query, expr)?;
        if let Some(reason) = why {
            return Ok(json!({ "ok": false, "reason": reason }));
        }
        live.open
            .held
            .data
            .catalogue_mut()
            .bind(TemplateFieldBinding {
                field: field.into(),
                query: query.into(),
                expr: expr.into(),
                invert: args.get("invert") == Some(&json!(true)),
            });
        Ok(json!({ "ok": true }))
    })
}

fn why_not(
    doc: &DocSession,
    live: &Live,
    field: &str,
    query: &str,
    expr: &str,
) -> Answer<Option<String>> {
    let rows = placed_fields(doc.model().map_err(failed)?);
    let Some((_, row)) = rows.iter().find(|(_, r)| r.field.name == field) else {
        return Ok(Some(format!("The template has no field \"{field}\".")));
    };
    if !fillable(row) {
        let kind = json!(row.field.kind);
        let kind = kind.as_str().unwrap_or_default();
        return Ok(Some(format!(
            "The field \"{field}\" is a {kind} field: a catalog fills text, picture and \
             visibility fields."
        )));
    }
    let data = &live.open.held.data;
    let id = QueryId::from(query);
    if data.query_sql(&id).is_none() {
        return Ok(Some(format!("The query \"{query}\" is not defined.")));
    }
    let check = data.check_expression(expr, Some(&id));
    if !check.unknown_fields.is_empty() {
        return Ok(Some(no_column(&check.unknown_fields)));
    }
    if !check.ok {
        let error = check.error.unwrap_or_default();
        return Ok(Some(format!("The expression does not work: {error}")));
    }
    Ok(None)
}

fn no_column(names: &[String]) -> String {
    format!("The query has no column {}.", names.join(", "))
}

const NOTHING_BOUND: &str = "No template field is bound to the data yet.";

/// The catalogue `args` ask for, completed from the last one made and the
/// fields that are bound; or why there is none.
fn asked(
    doc: &DocSession,
    live: &Live,
    args: &Map<String, Value>,
) -> Answer<Result<CatalogueRun, String>> {
    let kept = live.open.held.data.catalogue();
    let query = given(args, "query");
    let last = match given(args, "template") {
        Some(page) => kept.runs.get(page),
        None => {
            let mut runs = kept.runs.values();
            let same = runs.clone().find(|r| Some(r.query.as_str()) == query);
            let only = runs
                .next()
                .filter(|_| query.is_none() && kept.runs.len() == 1);
            same.or(only)
        }
    };
    let bound = kept.fields.first();
    let query = query
        .or(last.map(|r| r.query.as_str()))
        .or(bound.map(|b| b.query.as_str()));
    let query = query.unwrap_or_default();
    let binds = |name: &str| {
        let mut fields = kept.fields.iter();
        fields.any(|b| b.query == query && b.field == name)
    };
    if !kept.fields.iter().any(|b| b.query == query) {
        return Ok(Err(NOTHING_BOUND.into()));
    }
    let model = doc.model().map_err(failed)?;
    let pages = model.pages();
    // The page a bound field is on that is no copy of another.
    let fields = placed_fields(model);
    let on_page = fields.iter().find_map(|(page, row)| {
        let page = pages.iter().find(|p| Some(&p.self_id) == page.as_ref())?;
        let copy = catalogue_of(page).is_some_and(|of| of != page.self_id);
        (!copy && binds(&row.field.name)).then_some(page.self_id.as_str())
    });
    let page = given(args, "template").or(last.map(|r| r.page.as_str()));
    let Some(page) = page.or(on_page) else {
        return Ok(Err(NOTHING_BOUND.into()));
    };
    if !pages.iter().any(|p| p.self_id == page) {
        return Ok(Err(format!(
            "The template page {page} is not in the document."
        )));
    }
    let bound_there = fields
        .iter()
        .any(|(at, row)| at.as_deref() == Some(page) && fillable(row) && binds(&row.field.name));
    if !bound_there {
        return Ok(Err(format!(
            "None of the bound fields is on the template page {page}."
        )));
    }
    let earlier = kept.runs.get(page);
    let mode = match args.get("mode").and_then(Value::as_str) {
        Some("perGroup") => CatalogueMode::PerGroup,
        Some(_) => CatalogueMode::PerRecord,
        None => earlier.map(|r| r.mode).unwrap_or_default(),
    };
    let by = args
        .get("by")
        .and_then(|b| serde_json::from_value(b.clone()).ok());
    let by = by.or_else(|| {
        let earlier = earlier.filter(|_| mode == CatalogueMode::PerGroup);
        earlier.map(|r| r.by.clone())
    });
    Ok(Ok(CatalogueRun {
        page: page.into(),
        query: query.into(),
        mode,
        by: by.unwrap_or_default(),
    }))
}

/// `runCatalogue`: the template page once per record or group.
pub(super) fn make(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let failure = |message: String, problems: Vec<Value>| {
        json!({
            "ok": false, "pages": [], "instances": 0, "records": 0, "undoSteps": 0,
            "problems": problems, "message": message,
        })
    };
    let planned = live::read(doc, Need::Records, |doc, live| {
        let asked = match asked(doc, live, args)? {
            Ok(asked) => asked,
            Err(why) => return Ok(Err((why, Vec::new()))),
        };
        let plan = match data::plan_run(doc, &live.open.held.data, &asked) {
            Ok(plan) => plan,
            Err(e) => return Ok(Err((not_made(&format!("{e:#}")), Vec::new()))),
        };
        if !plan.unknown_columns.is_empty() {
            return Ok(Err((no_column(&plan.unknown_columns), Vec::new())));
        }
        let mut problems = Vec::new();
        for instance in &plan.instances {
            for value in &instance.values {
                if let CatalogueValue::Refused { code, detail } = &value.value {
                    problems.push(json!({
                        "instance": instance.label,
                        "field": value.field,
                        "problem": problem(code, detail),
                    }));
                }
            }
        }
        if let Some(first) = problems.first() {
            let text = |key: &str| first[key].as_str().unwrap_or_default();
            let why = format!(
                "{}, field \"{}\": {}",
                text("instance"),
                text("field"),
                text("problem")
            );
            return Ok(Err((not_made(&why), problems)));
        }
        Ok(Ok(asked))
    })?;
    let asked = match planned {
        Ok(asked) => asked,
        Err((why, problems)) => return Ok(failure(why, problems)),
    };
    let what = Compose::Page {
        page: asked.page,
        query: asked.query,
        fields: Default::default(),
        by: asked.by,
        preview: false,
    };
    let made = match run(doc, None, |doc, run| data::compose(doc, run, &what)) {
        Ok(made) => made,
        Err(e) => return Ok(failure(not_made(&format!("{e:#}")), Vec::new())),
    };
    let copies = made["copies"].as_u64().unwrap_or(0);
    let mut message = match copies {
        0 => "Catalog: the query has no records; its copies were removed.".to_string(),
        n => format!("Catalog: {n} page(s) from {} record(s).", made["records"]),
    };
    let missing = made["missing"].as_array().into_iter().flatten();
    let missing: usize = missing
        .map(|m| m["fields"].as_array().map_or(0, Vec::len))
        .sum();
    if copies > 0 && missing > 0 {
        message += &format!(" {missing} field(s) were not on a copy and stay as they are.");
    }
    Ok(json!({
        "ok": true,
        "pages": made["pages"],
        "instances": copies,
        "records": made["records"],
        "undoSteps": 1,
        "problems": [],
        "message": message,
    }))
}

fn not_made(why: &str) -> String {
    format!("The catalog was not made: {why}.")
}

/// Why the template refuses a value.
fn problem(code: &str, detail: &str) -> String {
    match code {
        "required" => "a value is required".into(),
        "tooLong" => format!("longer than {detail} characters"),
        _ => format!("the expression gives {detail}"),
    }
}
