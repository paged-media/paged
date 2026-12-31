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
//! form sends (engine ADR 1001). `paged-node template` runs this one, and adds
//! the fields of the plug-ins it loads.
//!
//! `fill` takes the filler role, so a value the template does not permit is
//! refused here as in the browser. A field of a module (a sheet's cell, a
//! Word paragraph) is read and written by the module's own code in the host
//! (engine ADR 1548). `check` refills the template with the submission's own
//! values and compares the two documents page by page (the display lists), as
//! a whole (the model's state hash) and by the modules' objects: any other
//! difference is a change the template did not allow. `ingest` makes a
//! document tagged for XML a template (engine ADR 1002).

use std::path::Path;

use anyhow::{Context as _, Result};
use paged_host::template as host;
use paged_host_api::{FieldFill, OpenAsTemplateOptions};
use serde_json::{json, Value};

use crate::engine::Session;
use crate::export::{export_bytes, format_for, PdfOptions};
use crate::options::DocumentOptions;

fn open(doc: &Path, opts: &DocumentOptions) -> Result<Session> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    Ok(session)
}

fn print(json: &Value) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(json)?);
    Ok(())
}

/// `paged template fields <doc>`.
pub fn fields(doc: &Path, opts: &DocumentOptions, json_out: bool) -> Result<()> {
    let mut session = open(doc, opts)?;
    let rows = host::fields(&mut session)?;
    if json_out {
        return print(&json!({ "fields": rows }));
    }
    if rows.is_empty() {
        println!("no fields");
    }
    for row in &rows {
        println!("{}", line(row)?);
    }
    Ok(())
}

/// A field on one line: its name, its kind (a module's own for a module's
/// field), its value and what it takes beyond its kind.
fn line(row: &Value) -> Result<String> {
    let field: paged_template::FieldDef = serde_json::from_value(row["field"].clone())?;
    let (kind, value) = match &field.module {
        Some(module) => (module.kind.clone(), &row["value"]["value"]),
        None => (
            row["field"]["kind"].as_str().unwrap_or_default().into(),
            &row["value"],
        ),
    };
    let detail = describe(&field);
    let detail = if detail.is_empty() {
        detail
    } else {
        format!("\t{detail}")
    };
    Ok(format!("{}\t{kind}\t{value}{detail}", field.name))
}

/// `paged template kinds`.
pub fn kinds(json_out: bool) -> Result<()> {
    let kinds = paged_host::modules::fields::kinds();
    if json_out {
        return print(&json!({ "kinds": kinds }));
    }
    for kind in &kinds {
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let (id, title) = (text(&kind["kind"]), text(&kind["title"]));
        println!("{id}\t{}\t{title}", text(&kind["control"]["kind"]));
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
/// ([`host::values_from_json`]). A picture may be named by its file,
/// `{"$file": path}`.
pub fn read_values(arg: &str) -> Result<Vec<FieldFill>> {
    let text = if arg.trim_start().starts_with(['[', '{']) {
        arg.to_string()
    } else {
        std::fs::read_to_string(arg).with_context(|| format!("read {arg}"))?
    };
    let parsed: Value = serde_json::from_str(&text).context("--values is not JSON")?;
    let mut values = host::values_from_json(parsed)?;
    for value in &mut values {
        if let Some(path) = value.value.get("$file").and_then(Value::as_str) {
            value.value = picture(Path::new(path))?;
        }
    }
    Ok(values)
}

/// A picture file as a field takes it.
fn picture(path: &Path) -> Result<Value> {
    let bytes = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let bytes = base64::Engine::encode(&base64::prelude::BASE64_STANDARD, bytes);
    Ok(json!({ "name": name, "bytes": bytes }))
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
    host::fill(&mut session, read_values(values)?)?;
    let bytes = export_bytes(&mut session, format, pdf)?;
    paged_host::write_whole(out, &bytes)?;
    println!("{} — {format}, {} bytes", out.display(), bytes.len());
    Ok(())
}

/// `paged template ingest <doc> -o <out>`.
pub fn ingest(
    doc: &Path,
    opts: &DocumentOptions,
    options: OpenAsTemplateOptions,
    out: &Path,
    pdf: &PdfOptions,
    json_out: bool,
) -> Result<()> {
    let format = format_for(out)?;
    let mut session = open(doc, opts)?;
    let skipped = host::ingest(&mut session, options.into())?;
    let fields = host::fields(&mut session)?;
    let bytes = export_bytes(&mut session, format, pdf)?;
    paged_host::write_whole(out, &bytes)?;
    if json_out {
        return print(&json!({
            "path": out,
            "bytes": bytes.len(),
            "fields": fields,
            "skipped": skipped,
        }));
    }
    println!("{} — {format}, {} bytes", out.display(), bytes.len());
    for row in &fields {
        println!("{}", line(row)?);
    }
    for tag in &skipped {
        println!("skipped {}: {}", tag.tag, tag.reason);
    }
    Ok(())
}

/// `paged template check <template> <filled>`: true when only the fields
/// differ.
pub fn check(
    template: &Path,
    filled: &Path,
    opts: &DocumentOptions,
    json_out: bool,
) -> Result<bool> {
    let mut submitted = open(filled, opts)?;
    let mut template = open(template, opts)?;
    let host::Checked { values, found } = host::check(&mut template, &mut submitted)?;
    let ok = found.is_none();
    if json_out {
        print(&json!({
            "ok": ok,
            "values": values,
            "pagesThatDiffer": found.pages,
            "documentDiffers": found.document,
            "differences": found.objects,
        }))?;
        return Ok(ok);
    }
    let mut lines = Vec::new();
    match found.pages.as_slice() {
        [] if ok => lines.push("ok: only the template's fields differ".to_string()),
        [] if found.objects.is_empty() => lines.push(
            "changed outside the template's fields, in nothing a page draws (an empty frame, a \
             style, a label or a setting)"
                .to_string(),
        ),
        [] => lines.push("changed outside the template's fields".to_string()),
        pages => lines.push(format!(
            "changed outside the template's fields on page(s): {}",
            pages.join(", ")
        )),
    }
    lines.extend(found.objects);
    println!("{}", lines.join("\n"));
    Ok(ok)
}
