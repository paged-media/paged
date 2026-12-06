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
//! paged's exports, InDesign's built-in PDF presets onto paged's own export
//! profiles, and `app.pdfExportPreferences.pageRange` onto a span of pages.
//! The export itself is the document's `export` in paged's object model.

use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::{json, Map, Value};

use super::coll::{Coll, Source};
use super::doc::path_or_error;
use super::{class_index, dom_ref_of, enum_arg, preference_of, unsupported, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// A built-in PDF preset of InDesign and the profile of paged's it maps
/// onto. InDesign gives its built-in presets' names in the language it is
/// installed in, and scripts name them so; each preset lists the spellings
/// recorded. Phase 4 extends the table (the other presets, `.joboptions`).
pub(crate) struct Preset {
    /// The English name.
    pub name: &'static str,
    /// The same preset as other installs name it.
    pub spellings: &'static [&'static str],
    /// paged's export profile (`paged_host_api::profiles`).
    pub profile: &'static str,
}

pub(crate) const PRESETS: &[Preset] = &[
    // PDF 1.4 for high-quality print without PDF/X or marks: paged's
    // standard profile (the Export dialog's defaults).
    Preset {
        name: "[High Quality Print]",
        spellings: &["[Qualitativ hochwertiger Druck]"],
        profile: "standard",
    },
    // PDF/X-4 with the working CMYK space as the output intent.
    Preset {
        name: "[PDF/X-4:2008]",
        spellings: &[],
        profile: "print",
    },
];

/// The preset a name names, in any recorded spelling.
pub(crate) fn preset_named(name: &str) -> Option<usize> {
    PRESETS
        .iter()
        .position(|p| p.name == name || p.spellings.contains(&name))
}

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
        Target::Preset(i) => Ok(JsString::from(PRESETS[i].name).into()),
        _ => Err(throw(ctx, "invalidObject", "PDFExportPreset", "name", "")),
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

/// The profile a preset argument names: a preset object or a name;
/// `undefined` is paged's standard profile.
fn profile_of(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    using: &JsValue,
) -> JsResult<&'static str> {
    if using.is_undefined() || using.is_null() {
        return Ok("standard");
    }
    if let Some(r) = dom_ref_of(using, ctx) {
        return match r.target {
            Target::Preset(i) => Ok(PRESETS[i].profile),
            _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
        };
    }
    if let Some(name) = using.as_string().map(|s| s.to_std_string_escaped()) {
        if let Some(i) = preset_named(&name) {
            return Ok(PRESETS[i].profile);
        }
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "pdf-preset",
            &format!(
                "the PDF preset {name:?}: paged maps {} onto its profiles (Phase 4 maps the rest)",
                PRESETS
                    .iter()
                    .map(|p| p.name)
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    let received = super::received(ctx, using)?;
    Err(throw(
        ctx,
        "invalidParameter",
        class.name,
        member.name,
        &format!("PDFExportPreset or String, but received {received}."),
    ))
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
    let (wanted, options) =
        match format {
            Some("PDF_TYPE") => {
                let profile = profile_of(ctx, class, member, args.get_or_undefined(3))?;
                let mut options = Map::new();
                options.insert("profile".into(), json!(profile));
                if let Some((first, last)) = page_span(ctx, doc, class, member)? {
                    options.insert("pageFrom".into(), json!(first));
                    options.insert("pageTo".into(), json!(last));
                }
                ("pdf", Value::Object(options))
            }
            Some("INDESIGN_MARKUP") => ("idml", Value::Null),
            Some(other) => return Err(unsupported(
                ctx,
                class.name,
                member.name,
                "export-format",
                &format!(
                    "ExportFormat.{other}: paged exports PDF and IDML here (Phase 4 adds images)"
                ),
            )),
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
