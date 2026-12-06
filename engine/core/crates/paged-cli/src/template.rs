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

//! `paged template` (editor plan F6): a template's fields, filling them as a
//! filler, and checking a submission, with the engine messages the editor's
//! form sends (engine ADR 1001). The Node CLI's `paged-node template` is the
//! same over its own session; this one needs no Node.
//!
//! `fill` takes the filler role, so a value the template does not permit is
//! refused here as in the browser. `check` refills the template with the
//! submission's own values and compares the two documents page by page (the
//! display lists) and as a whole (the model's state hash): any other
//! difference is a change the template did not allow.

use std::path::Path;

use anyhow::{Context as _, Result};
use paged_canvas::template::{TemplateFieldSummary, TemplateFieldValue};
use serde_json::{json, Value};

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

fn open(doc: &Path, opts: &DocumentOptions) -> Result<Session> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    Ok(session)
}

fn fields_of(session: &Session) -> Result<Vec<TemplateFieldSummary>> {
    Ok(session.model()?.template_fields())
}

/// `paged template fields <doc>`.
pub fn fields(doc: &Path, opts: &DocumentOptions, json_out: bool) -> Result<()> {
    let session = open(doc, opts)?;
    let rows = fields_of(&session)?;
    if json_out {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({ "fields": rows }))?
        );
    } else if rows.is_empty() {
        println!("no fields");
    } else {
        for r in &rows {
            let detail = describe(&r.field);
            println!(
                "{}\t{}\t{}{}",
                r.field.name,
                serde_json::to_value(r.field.kind)?
                    .as_str()
                    .unwrap_or_default(),
                serde_json::to_string(&r.value)?,
                if detail.is_empty() {
                    String::new()
                } else {
                    format!("\t{detail}")
                }
            );
        }
    }
    Ok(())
}

/// What a field takes beyond its kind (engine ADR 1017): a text field's
/// allowed styles and breaks, an alternates field's members.
fn describe(field: &paged_template::FieldDef) -> String {
    let c = &field.constraints;
    let mut parts = Vec::new();
    if !c.allowed_styles.is_empty() {
        parts.push(format!("styles: {}", c.allowed_styles.join(", ")));
    }
    if let Some(b) = c.breaks {
        let b = serde_json::to_value(b).unwrap_or_default();
        parts.push(format!("breaks: {}", b.as_str().unwrap_or_default()));
    }
    if !field.members.is_empty() {
        parts.push(format!("alternates: {}", field.members.join(" | ")));
    }
    parts.join("; ")
}

/// The values a `--values` argument names, inline or in a file: the JSON a
/// script's `doc.fillTemplate(values)` takes too
/// ([`paged_host::template::values_from_json`]).
pub fn read_values(arg: &str) -> Result<Vec<TemplateFieldValue>> {
    let text = if arg.trim_start().starts_with(['[', '{']) {
        arg.to_string()
    } else {
        std::fs::read_to_string(arg).with_context(|| format!("read {arg}"))?
    };
    let parsed: Value = serde_json::from_str(&text).context("--values is not JSON")?;
    Ok(paged_host::template::values_from_json(parsed)?)
}

/// Fills `values` in a filler session: the host's fill, which `paged.*`
/// scripts reach as `doc.fillTemplate(values)` (engine ADR 1323).
fn fill_session(session: &mut Session, values: Vec<TemplateFieldValue>) -> Result<()> {
    Ok(paged_host::template::fill(session, values)?)
}

/// `paged template fill <template> --values … -o <out>`.
pub fn fill(
    template: &Path,
    opts: &DocumentOptions,
    values: &str,
    out: &Path,
    pdf: &PdfOptions,
) -> Result<()> {
    let format = format_for(out)?;
    let mut session = open(template, opts)?;
    fill_session(&mut session, read_values(values)?)?;
    let bytes = export_bytes(&mut session, format, pdf)?;
    std::fs::write(out, &bytes).with_context(|| format!("write {}", out.display()))?;
    println!("{} — {format}, {} bytes", out.display(), bytes.len());
    Ok(())
}

/// The values a filled document holds, as `fill` takes them.
fn values_of(rows: &[TemplateFieldSummary]) -> Vec<TemplateFieldValue> {
    rows.iter()
        .filter_map(|r| {
            r.value.clone().map(|value| TemplateFieldValue {
                name: r.field.name.clone(),
                value,
            })
        })
        .collect()
}

/// `paged template check <template> <filled>`: true when only the fields
/// differ.
pub fn check(
    template: &Path,
    filled: &Path,
    opts: &DocumentOptions,
    json_out: bool,
) -> Result<bool> {
    let submitted = open(filled, opts)?;
    let values = values_of(&fields_of(&submitted)?);
    let mut expected = open(template, opts)?;
    fill_session(&mut expected, values.clone())?;
    let (want, got) = (expected.model()?, submitted.model()?);
    let mut pages = Vec::new();
    let ids: Vec<paged_canvas::PageId> = want.page_ids().chain(got.page_ids()).cloned().collect();
    for page in &ids {
        let a = want.display_list_for_page(page).map(|d| d.digest());
        let b = got.display_list_for_page(page).map(|d| d.digest());
        if a != b && !pages.contains(&page.0) {
            pages.push(page.0.clone());
        }
    }
    let state = want.current_state_hash() != got.current_state_hash();
    let ok = pages.is_empty() && !state;
    if json_out {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "ok": ok,
                "values": values,
                "pagesThatDiffer": pages,
                "documentDiffers": state,
            }))?
        );
    } else if ok {
        println!("ok: only the template's fields differ");
    } else if pages.is_empty() {
        println!(
            "changed outside the template's fields, in nothing a page draws (an empty frame, a style, a label or a setting)"
        );
    } else {
        println!(
            "changed outside the template's fields on page(s): {}",
            pages.join(", ")
        );
    }
    Ok(ok)
}
