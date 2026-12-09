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

//! `document.links` and `document.fonts` (engine ADR 1333): paged's link and
//! font reports (engine ADRs 1330, 1331), read through paged's object model
//! (`doc.links`, `doc.fonts`), under InDesign's names and numbers. Nothing
//! here finds a file or a face: the adapter maps a status to InDesign's
//! enumeration, a kind of file to its `linkType`, and its methods to
//! `relink`, `update` and `embed`.

use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::Value;

use super::coll::{Coll, Source};
use super::{class_index, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// InDesign's `LinkStatus` for paged's link status.
pub fn link_status(status: &str) -> &'static str {
    match status {
        "normal" => "NORMAL",
        "outOfDate" => "LINK_OUT_OF_DATE",
        "embedded" => "LINK_EMBEDDED",
        _ => "LINK_MISSING",
    }
}

/// InDesign's `linkType` for paged's kind of file, as InDesign names the
/// kinds it was seen to (an Illustrator file places through its PDF).
pub fn link_type(format: &str) -> String {
    match format {
        "PDF" | "Illustrator" => "Adobe Portable Document Format (PDF)".into(),
        "PNG" => "Portable Network Graphics (PNG)".into(),
        other => other.to_string(),
    }
}

/// InDesign's `FontStatus` for paged's font status: a font no face of its
/// own sets is not available to the document, whatever stands in for it.
pub fn font_status(status: &str) -> &'static str {
    match status {
        "installed" => "INSTALLED",
        _ => "NOT_AVAILABLE",
    }
}

/// `document.links`.
pub(crate) fn links(doc: u32) -> Coll {
    Coll {
        class: class_index("Link"),
        specifier: format!("/document[@id={doc}]/link"),
        source: Source::Links(doc),
    }
}

/// `document.fonts`.
pub(crate) fn fonts(doc: u32) -> Coll {
    Coll {
        class: class_index("Font"),
        specifier: format!("/document[@id={doc}]/font"),
        source: Source::Fonts(doc),
    }
}

/// The document's link report now.
pub(crate) fn link_rows(ctx: &mut Context, doc: u32) -> JsResult<Vec<Value>> {
    let v = model::call_json(ctx, "links", &[JsValue::from(doc)])?;
    Ok(v.as_array().cloned().unwrap_or_default())
}

/// The document's font report now.
pub(crate) fn font_rows(ctx: &mut Context, doc: u32) -> JsResult<Vec<Value>> {
    let v = model::call_json(ctx, "fonts", &[JsValue::from(doc)])?;
    Ok(v.as_array().cloned().unwrap_or_default())
}

/// The items of `document.links`.
pub(crate) fn link_targets(ctx: &mut Context, doc: u32) -> JsResult<Vec<Target>> {
    Ok(link_rows(ctx, doc)?
        .into_iter()
        .filter_map(|r| r["id"].as_str().map(str::to_string))
        .map(|id| Target::Link { doc, id })
        .collect())
}

/// The items of `document.fonts`.
pub(crate) fn font_targets(ctx: &mut Context, doc: u32) -> JsResult<Vec<Target>> {
    Ok((0..font_rows(ctx, doc)?.len())
        .map(|index| Target::Font { doc, index })
        .collect())
}

/// Whether a link or a font of a document is there.
pub(crate) fn is_valid(ctx: &mut Context, target: &Target) -> JsResult<bool> {
    Ok(match target {
        Target::Link { doc, id } => link_row(ctx, *doc, id)?.is_some(),
        Target::Font { doc, index } => *index < font_rows(ctx, *doc).unwrap_or_default().len(),
        _ => false,
    })
}

fn link_row(ctx: &mut Context, doc: u32, id: &str) -> JsResult<Option<Value>> {
    if !model::documents(ctx)?.contains(&doc) {
        return Ok(None);
    }
    Ok(link_rows(ctx, doc)?.into_iter().find(|r| r["id"] == id))
}

fn invalid(ctx: &mut Context, class: &ClassDef, member: &MemberDef) -> boa_engine::JsError {
    throw(ctx, "invalidObject", class.name, member.name, "")
}

fn text(s: &str) -> JsValue {
    JsString::from(s).into()
}

fn status_object(ctx: &mut Context, e: &str, v: &str) -> JsValue {
    super::enum_named(ctx, e, v).map_or_else(JsValue::undefined, Into::into)
}

/// A member of a link.
pub(crate) fn link_member(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let Target::Link { doc, id } = &r.target else {
        return Err(invalid(ctx, class, member));
    };
    let (doc, id) = (*doc, id.clone());
    let Some(row) = link_row(ctx, doc, &id)? else {
        return Err(invalid(ctx, class, member));
    };
    let status = row["status"].as_str().unwrap_or_default();
    Ok(match member.name {
        "name" => text(row["name"].as_str().unwrap_or_default()),
        "filePath" => {
            let path = row["path"].as_str().map(str::to_string).unwrap_or_else(|| {
                let uri = row["uri"].as_str().unwrap_or_default();
                uri.strip_prefix("file:")
                    .map(|p| p.strip_prefix("//").unwrap_or(p))
                    .unwrap_or(uri)
                    .to_string()
            });
            text(&path)
        }
        "status" => status_object(ctx, "LinkStatus", link_status(status)),
        "linkType" => text(&link_type(row["format"].as_str().unwrap_or_default())),
        "size" => JsValue::from(row["size"].as_f64().unwrap_or(0.0)),
        "id" => JsValue::from(super::doc::object_id(ctx, doc, &id) as f64),
        // The graphic it places: its frame's (engine ADR 1373).
        "parent" => super::graphics::object(ctx, doc, &id)?,
        _ => JsValue::undefined(),
    })
}

/// A method of a link: `relink(File)`, `update()`, `unlink()` (embeds).
pub(crate) fn link_call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let Target::Link { doc, id } = &r.target else {
        return Err(invalid(ctx, class, member));
    };
    let (doc, id) = (*doc, id.clone());
    if link_row(ctx, doc, &id)?.is_none() {
        return Err(invalid(ctx, class, member));
    }
    let done = match member.name {
        "relink" => {
            let path = super::doc::path_or_error(ctx, class, member, args.get_or_undefined(0))?;
            model::call(
                ctx,
                "relink",
                &[JsValue::from(doc), text(&id), text(path.as_str())],
            )
        }
        "update" => model::call(ctx, "updateLink", &[JsValue::from(doc), text(&id)]),
        _ => model::call(ctx, "embedLink", &[JsValue::from(doc), text(&id)]),
    };
    done.map_err(|e| super::doc::host_error(ctx, &e, class.name, member.name))?;
    Ok(match member.name {
        "update" => super::dom_object(ctx, r.clone())?.into(),
        _ => JsValue::undefined(),
    })
}

/// A member of a font.
pub(crate) fn font_member(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let Target::Font { doc, index } = &r.target else {
        return Err(invalid(ctx, class, member));
    };
    let (doc, index) = (*doc, *index);
    let rows = if model::documents(ctx)?.contains(&doc) {
        font_rows(ctx, doc)?
    } else {
        Vec::new()
    };
    let Some(row) = rows.get(index) else {
        return Err(invalid(ctx, class, member));
    };
    let family = row["family"].as_str().unwrap_or_default();
    let style = row["style"].as_str().unwrap_or_default();
    Ok(match member.name {
        "name" => text(&format!("{family}\t{style}")),
        "fontFamily" => text(family),
        "fontStyleName" => text(style),
        "postscriptName" => text(row["postscriptName"].as_str().unwrap_or_default()),
        "status" => status_object(
            ctx,
            "FontStatus",
            font_status(row["status"].as_str().unwrap_or_default()),
        ),
        "location" => text(row["path"].as_str().unwrap_or_default()),
        _ => JsValue::undefined(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paged_statuses_take_indesign_names() {
        assert_eq!(link_status("normal"), "NORMAL");
        assert_eq!(link_status("missing"), "LINK_MISSING");
        assert_eq!(link_status("outOfDate"), "LINK_OUT_OF_DATE");
        assert_eq!(link_status("embedded"), "LINK_EMBEDDED");
        assert_eq!(font_status("installed"), "INSTALLED");
        assert_eq!(font_status("substituted"), "NOT_AVAILABLE");
        assert_eq!(font_status("missing"), "NOT_AVAILABLE");
        assert_eq!(link_type("PDF"), "Adobe Portable Document Format (PDF)");
        assert_eq!(link_type("PNG"), "Portable Network Graphics (PNG)");
        assert_eq!(link_type("JPEG"), "JPEG");
    }
}
