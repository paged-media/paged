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

//! `Document.exportFile` (engine ADR 1327): InDesign's export formats onto
//! paged's exports, a PDF preset or `app.pdfExportPreferences` onto paged's
//! PDF export options (`presets`, engine ADR 1359), and
//! `app.pdfExportPreferences.pageRange` onto a span of pages.
//! The export itself is the document's `export` in paged's object model.

use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::{json, Map, Value};

use super::coll::{Coll, Source};
use super::doc::path_or_error;
use super::presets;
use super::{class_index, dom_ref_of, enum_arg, preference_of, unsupported, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// `app.pdfExportPresets`.
pub(crate) fn presets() -> Coll {
    Coll {
        class: class_index("PDFExportPreset"),
        specifier: "/pdf-export-preset".into(),
        source: Source::Presets,
    }
}

/// `PDFExportPreset.name`.
pub(crate) fn preset_name(ctx: &mut Context, r: &DomRef) -> JsResult<JsValue> {
    match r.target {
        Target::Preset(i) => match presets::name(ctx, i) {
            Some(n) => Ok(JsString::from(n).into()),
            None => Err(throw(ctx, "invalidObject", "PDFExportPreset", "name", "")),
        },
        _ => Err(throw(ctx, "invalidObject", "PDFExportPreset", "name", "")),
    }
}

/// `PDFExportPreset.<setting>` (engine ADR 1359).
pub(crate) fn preset_value(
    ctx: &mut Context,
    r: &DomRef,
    member: &crate::description::MemberDef,
) -> JsResult<JsValue> {
    match r.target {
        Target::Preset(i) if i < presets::count(ctx) => presets::preset_value(ctx, i, member),
        _ => Err(throw(
            ctx,
            "invalidObject",
            "PDFExportPreset",
            member.name,
            "",
        )),
    }
}

/// The span of pages (0-based, inclusive) the page range names: `None` for
/// every page.
fn page_span(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<Option<(u32, u32)>> {
    let range = preference_of(ctx, "PDFExportPreference", "pageRange")?;
    if enum_arg(&range, "PageRange") == Some("ALL_PAGES") {
        return Ok(None);
    }
    let text = range.to_string(ctx)?.to_std_string_escaped();
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let pages = model::items(ctx, doc, "doc", "pages")?;
    let mut names = Vec::with_capacity(pages.len());
    for p in &pages {
        let name = model::get(ctx, doc, p, "name", None)?;
        names.push(name.as_str().unwrap_or("").to_string());
    }
    let find = |ctx: &mut Context, name: &str| -> JsResult<u32> {
        let name = name.trim();
        // `+3`: the third page of the document, whatever its name.
        if let Some(abs) = name.strip_prefix('+').and_then(|n| n.parse::<u32>().ok()) {
            if abs >= 1 && (abs as usize) <= names.len() {
                return Ok(abs - 1);
            }
        }
        match names.iter().position(|n| n == name) {
            Some(i) => Ok(i as u32),
            None => Err(throw(
                ctx,
                "outOfRange",
                class.name,
                member.name,
                &format!(" No page is named {name:?} (pageRange {text:?})."),
            )),
        }
    };
    if text.contains(',') {
        return Err(unsupported(
            ctx,
            "PDFExportPreference",
            "pageRange",
            "pdf-page-list",
            "a list of page ranges: paged's PDF export writes one span of pages",
        ));
    }
    let (first, last) = match text.split_once('-') {
        Some((a, b)) => (find(ctx, a)?, find(ctx, b)?),
        None => {
            let i = find(ctx, text)?;
            (i, i)
        }
    };
    Ok(Some((first.min(last), first.max(last))))
}

/// The options a preset argument exports with (engine ADR 1359): a preset
/// object or a name; `undefined`, `app.pdfExportPreferences`.
pub(crate) fn options_of(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    using: &JsValue,
) -> JsResult<Map<String, Value>> {
    let chosen = if using.is_undefined() || using.is_null() {
        None
    } else if let Some(r) = dom_ref_of(using, ctx) {
        match r.target {
            Target::Preset(i) if i < presets::count(ctx) => Some(i),
            _ => return Err(throw(ctx, "invalidObject", class.name, member.name, "")),
        }
    } else if let Some(name) = using.as_string().map(|s| s.to_std_string_escaped()) {
        match presets::named(ctx, &name) {
            Some(i) => Some(i),
            None => {
                return Err(throw(
                    ctx,
                    "invalidParameter",
                    class.name,
                    member.name,
                    &format!(" No PDF export preset is named {name:?}."),
                ))
            }
        }
    } else {
        let received = super::received(ctx, using)?;
        return Err(throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            &format!("PDFExportPreset or String, but received {received}."),
        ));
    };
    let mapped = match chosen {
        Some(i) => {
            let mapped = presets::preset_options(ctx, i);
            if mapped.is_ok() {
                presets::adopt(ctx, i)?;
            }
            mapped
        }
        None => presets::preference_options(ctx)?,
    };
    mapped.map_err(|r| {
        let class = if chosen.is_some() {
            "PDFExportPreset"
        } else {
            "PDFExportPreference"
        };
        unsupported(ctx, class, r.member, r.code, &r.reason)
    })
}

/// `exportFile(format, to, showingOptions, using, versionComments,
/// forceSave)`.
pub(crate) fn export_file(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let format = enum_arg(args.get_or_undefined(0), "ExportFormat");
    let to = path_or_error(ctx, class, member, args.get_or_undefined(1))?;
    let ext = to
        .extension()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let (wanted, options) = match format {
        Some("PDF_TYPE") => {
            let mut options = options_of(ctx, class, member, args.get_or_undefined(3))?;
            if let Some((first, last)) = page_span(ctx, doc, class, member)? {
                options.insert("pageFrom".into(), json!(first));
                options.insert("pageTo".into(), json!(last));
            }
            ("pdf", Value::Object(options))
        }
        Some("INDESIGN_MARKUP") => ("idml", Value::Null),
        Some(f @ ("JPG" | "PNG_FORMAT")) => {
            return super::images::export_file(ctx, doc, class, member, f, &to)
        }
        // Engine ADR 1358 — the document's XML structure.
        Some("XML") if ext == "xml" => {
            return super::xml::export_file(ctx, doc, class, member, &to)
        }
        Some("XML") => ("xml", Value::Null),
        Some(other) => {
            return Err(unsupported(
                ctx,
                class.name,
                member.name,
                "export-format",
                &format!("ExportFormat.{other}: paged exports PDF, IDML, XML, JPEG and PNG here"),
            ))
        }
        None => {
            let received = super::received(ctx, args.get_or_undefined(0))?;
            return Err(throw(
                ctx,
                "invalidParameter",
                class.name,
                member.name,
                &format!("ExportFormat enumerator or String, but received {received}."),
            ));
        }
    };
    if ext != wanted {
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "export-extension",
            &format!(
                "{to}: paged's export names its format by the file's extension; name it .{wanted}"
            ),
        ));
    }
    let options = model::json(ctx, &options);
    model::call(
        ctx,
        "exportFile",
        &[
            JsValue::from(doc),
            JsString::from(to.as_str()).into(),
            options,
        ],
    )
    .map_err(|e| {
        let message = model::message(&e, ctx);
        throw(ctx, "host", class.name, member.name, &message)
    })?;
    Ok(JsValue::undefined())
}
