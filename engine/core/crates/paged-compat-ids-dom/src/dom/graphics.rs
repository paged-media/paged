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

//! Placed graphics (engine ADR 1373): the picture a graphic frame shows, as
//! InDesign's `Image`, `PDF` or `EPS`. paged keeps the picture on its frame
//! and its link under the frame's address (engine ADR 1330), so a graphic is
//! its frame's link: there is one when the document's link report has a row
//! for the frame, and its class is that row's kind.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsResult, JsValue};
use serde_json::{json, Value};

use super::coll::{self, Coll, Source};
use super::doc::{doc_spec, host_error, object_id, reference};
use super::{class_index, dom_object, find_member, DomRef, Target, CLASSES};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model::{self, State};

/// The class of a graphic whose file is of paged's kind `format`: an
/// Illustrator file places through its PDF, as in InDesign.
fn class_of(format: &str, uri: &str) -> usize {
    let ext = uri
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match (format, ext.as_str()) {
        ("PDF" | "Illustrator", _) | (_, "pdf" | "ai") => class_index("PDF"),
        ("EPS", _) | (_, "eps") => class_index("EPS"),
        _ => class_index("Image"),
    }
}

/// The document's link rows by frame address.
fn rows(ctx: &mut Context, doc: u32) -> JsResult<Vec<Value>> {
    super::links::link_rows(ctx, doc)
}

fn row_of(ctx: &mut Context, doc: u32, item: &str) -> JsResult<Option<Value>> {
    if !model::documents(ctx)?.contains(&doc) {
        return Ok(None);
    }
    Ok(rows(ctx, doc)?.into_iter().find(|r| r["id"] == item))
}

/// The graphic of frame `item`, as one object whoever reaches it (its link,
/// its frame, a collection): InDesign's specifier by its own id.
fn object_with(ctx: &mut Context, doc: u32, item: &str, row: &Value) -> JsResult<JsValue> {
    let class = class_of(
        row["format"].as_str().unwrap_or_default(),
        row["uri"].as_str().unwrap_or_default(),
    );
    let id = object_id(ctx, doc, &format!("graphic:{item}"));
    let specifier = format!("{}//{}[@id={id}]", doc_spec(doc), CLASSES[class].specifier);
    Ok(dom_object(
        ctx,
        DomRef {
            class,
            specifier,
            target: Target::Graphic {
                doc,
                item: item.to_string(),
            },
        },
    )?
    .into())
}

/// The graphic frame `item` shows, or null.
pub(crate) fn object(ctx: &mut Context, doc: u32, item: &str) -> JsResult<JsValue> {
    match row_of(ctx, doc, item)? {
        Some(row) => object_with(ctx, doc, item, &row),
        None => Ok(JsValue::null()),
    }
}

/// `frame.graphics`: the one graphic the frame shows, or none.
pub(crate) fn graphics(ctx: &mut Context, r: &DomRef) -> JsResult<JsValue> {
    let Target::Doc { doc, address } = &r.target else {
        return Ok(JsValue::undefined());
    };
    coll::collection(
        ctx,
        Coll {
            class: class_index("Graphic"),
            specifier: format!("{}/graphic", r.specifier),
            source: Source::Graphics {
                doc: *doc,
                item: address.clone(),
            },
        },
    )
}

/// The items of `frame.graphics`.
pub(crate) fn targets(ctx: &mut Context, doc: u32, item: &str) -> JsResult<Vec<Target>> {
    Ok(match row_of(ctx, doc, item)? {
        Some(_) => vec![Target::Graphic {
            doc,
            item: item.to_string(),
        }],
        None => Vec::new(),
    })
}

/// An item of `frame.graphics` as its own class.
pub(crate) fn item_object(ctx: &mut Context, t: &Target) -> JsResult<JsValue> {
    match t {
        Target::Graphic { doc, item } => object(ctx, *doc, item),
        _ => Ok(JsValue::undefined()),
    }
}

/// Whether a graphic is still placed.
pub(crate) fn is_valid(ctx: &mut Context, t: &Target) -> JsResult<bool> {
    let Target::Graphic { doc, item } = t else {
        return Ok(false);
    };
    Ok(row_of(ctx, *doc, item)?.is_some())
}

/// `allGraphics` of a document, a spread, a page, a master or a page item:
/// the graphics of the frames in it (an item's own with them), front first.
pub(crate) fn all_graphics(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (doc, address) = super::doc::live(ctx, r, member.name)?;
    let kind = address.split(':').next().unwrap_or_default();
    let name = match kind {
        "doc" | "spread" => "frames",
        _ => "allFrames",
    };
    let mut items = model::items(ctx, doc, &address, name)
        .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    items = coll::front_first_tree(ctx, doc, items)?;
    if !matches!(kind, "doc" | "spread" | "page" | "master") {
        items.insert(0, address.clone());
    }
    let rows = rows(ctx, doc)?;
    let mut out = Vec::new();
    for a in &items {
        if let Some(row) = rows.iter().find(|r| r["id"] == a.as_str()) {
            out.push(object_with(ctx, doc, a, row)?);
        }
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// The graphic's frame and link row, or InDesign's error for one removed.
pub(crate) fn live(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<(u32, String, Value)> {
    let class = CLASSES[r.class].name;
    let Target::Graphic { doc, item } = &r.target else {
        return Err(throw(ctx, "invalidObject", class, member, ""));
    };
    let (doc, item) = (*doc, item.clone());
    if model::state(ctx, doc, &item)? != State::Valid {
        return Err(throw(ctx, "invalidObject", class, member, ""));
    }
    match row_of(ctx, doc, &item)? {
        Some(row) => Ok((doc, item, row)),
        None => Err(throw(ctx, "removedObject", class, member, "")),
    }
}

/// A member of a graphic.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (doc, item, row) = live(ctx, r, member.name)?;
    match member.name {
        "itemLink" => {
            let id = object_id(ctx, doc, &item);
            Ok(dom_object(
                ctx,
                DomRef {
                    class: class_index("Link"),
                    specifier: format!("{}//link[@id={id}]", doc_spec(doc)),
                    target: Target::Link { doc, id: item },
                },
            )?
            .into())
        }
        "parent" => reference(ctx, doc, &item),
        "id" => Ok(JsValue::from(
            object_id(ctx, doc, &format!("graphic:{item}")) as f64,
        )),
        "index" => Ok(JsValue::from(0)),
        "imageTypeName" => Ok(model::text(&image_type_name(
            row["format"].as_str().unwrap_or_default(),
            row["uri"].as_str().unwrap_or_default(),
        ))),
        // The graphics in a graphic: none (InDesign 20.0.1).
        "allGraphics" => Ok(JsArray::new(ctx)?.into()),
        "pdfAttributes" => Ok(dom_object(
            ctx,
            DomRef {
                class: class_index("PDFAttribute"),
                specifier: format!("{}/pdf-attribute", r.specifier),
                target: r.target.clone(),
            },
        )?
        .into()),
        _ => Err(super::not_run(ctx, class, member, member.bind)),
    }
}

/// InDesign's `imageTypeName` for paged's kind of file (the names InDesign
/// 20.0.1 was seen to give: "JPEG", "PNG", "TIFF", "Photoshop", "EPS",
/// "Adobe PDF").
fn image_type_name(format: &str, uri: &str) -> String {
    match format {
        "PDF" | "Illustrator" => "Adobe PDF".into(),
        "" => uri
            .rsplit('.')
            .next()
            .map(str::to_ascii_uppercase)
            .unwrap_or_default(),
        other => other.to_string(),
    }
}

/// `graphic.fit(option)`: its frame's `fit`.
pub(crate) fn fit(
    ctx: &mut Context,
    r: &DomRef,
    member: &'static MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let (doc, item, _) = live(ctx, r, member.name)?;
    let Some(frame_class) = super::doc::class_of_address(&item) else {
        return Err(throw(
            ctx,
            "invalidObject",
            CLASSES[r.class].name,
            member.name,
            "",
        ));
    };
    let fit = find_member(frame_class, "fit").expect("a graphic frame fits");
    let frame = DomRef {
        class: frame_class,
        specifier: String::new(),
        target: Target::Doc { doc, address: item },
    };
    super::items::call(ctx, &frame, &CLASSES[frame_class], fit, "fit", args)
}

/// `pdfAttributes.pageNumber`: the page a placed PDF shows, from 1.
pub(crate) fn pdf_attribute_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (doc, item, _) = live(ctx, r, member.name)?;
    let v = model::get(ctx, doc, &item, "framePdfPage", None)
        .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    Ok(JsValue::from(v.as_f64().unwrap_or(1.0)))
}

/// After `place` of a PDF into frame `item`: the page
/// `app.pdfPlacePreferences.pageNumber` names, when it is not the first;
/// the preference is the first page again after (observed, InDesign
/// 20.0.1).
pub(crate) fn apply_place_preferences(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    doc: u32,
    item: &str,
) -> JsResult<()> {
    let Some(row) = row_of(ctx, doc, item)? else {
        return Ok(());
    };
    if CLASSES[class_of(
        row["format"].as_str().unwrap_or_default(),
        row["uri"].as_str().unwrap_or_default(),
    )]
    .name
        != "PDF"
    {
        return Ok(());
    }
    let page = super::preference_of(ctx, "PDFPlacePreference", "pageNumber")?
        .as_number()
        .unwrap_or(1.0);
    if page == 1.0 {
        return Ok(());
    }
    crate::with_state(ctx, |s| {
        s.session.prefs.remove("PDFPlacePreference.pageNumber")
    });
    model::set(ctx, doc, item, "framePdfPage", &json!(page), None)
        .map_err(|e| host_error(ctx, &e, class.name, member.name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_graphic_s_class_and_type_name_follow_its_file() {
        assert_eq!(CLASSES[class_of("PDF", "a.pdf")].name, "PDF");
        assert_eq!(CLASSES[class_of("Illustrator", "a.ai")].name, "PDF");
        assert_eq!(CLASSES[class_of("EPS", "a.eps")].name, "EPS");
        assert_eq!(CLASSES[class_of("JPEG", "a.jpg")].name, "Image");
        assert_eq!(CLASSES[class_of("", "inline:u1f")].name, "Image");
        assert_eq!(image_type_name("Illustrator", "a.ai"), "Adobe PDF");
        assert_eq!(image_type_name("Photoshop", "a.psd"), "Photoshop");
        assert_eq!(image_type_name("", "missing.png"), "PNG");
    }
}
