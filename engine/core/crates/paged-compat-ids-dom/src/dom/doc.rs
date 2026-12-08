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

//! The members of document objects (engine ADR 1327): each binding mapped
//! onto paged's own object model through [`crate::model`] — a row read or
//! written by its path in the script's unit, a collection of the model, a
//! selector, a document operation — and InDesign's own semantics the
//! adapter keeps: numeric ids, specifiers, `parent` and `index`, the text
//! spelling, `app.open`'s window and its file rules.

use boa_engine::{js_string, Context, JsArgs, JsError, JsResult, JsString, JsValue};
use paged_host_api::VPath;
use serde_json::Value;

use super::coll::{self, Coll, Source};
use super::convert::{bounds_in, from_indesign, member_unit, ruler_units, text_value, to_indesign};
use super::{
    class_index, dom_object, dom_ref_of, enum_arg, enum_named, not_run, unsupported, DomRef, Target,
};
use crate::description::{Bind, ClassDef, MemberDef, Units};
use crate::error::throw;
use crate::generated::{CLASSES, ENUMS};
use crate::model::{self, State};
use crate::with_state;

/// The base of the ids the adapter gives objects whose `Self` is not a
/// number (paged's own names): above every id an InDesign-written `Self`
/// (`u1a2`) reads as.
const OWN_IDS: i64 = 1 << 40;

/// A document's specifier by its id, as every reference names it.
pub(crate) fn doc_spec(doc: u32) -> String {
    format!("/document[@id={doc}]")
}

/// The address paged's model gives InDesign's None swatch: what a fill or
/// a stroke of no colour reads as.
pub(crate) const NONE_SWATCH: &str = "swatch:Swatch/None";

/// The class of the objects a paged address names.
pub(crate) fn class_of_address(address: &str) -> Option<usize> {
    let (prefix, rest) = address.split_once(':').unwrap_or((address, ""));
    let name = match prefix {
        "doc" => "Document",
        "page" => "Page",
        "spread" => "Spread",
        "story" => "Story",
        "storyRange" => "Paragraph",
        "textFrame" => "TextFrame",
        "rectangle" => "Rectangle",
        "oval" => "Oval",
        "polygon" => "Polygon",
        "graphicLine" => "GraphicLine",
        "group" => "Group",
        "layer" => "Layer",
        "master" => "MasterSpread",
        "swatch" if address == NONE_SWATCH => "Swatch",
        "swatch" => "Color",
        "style" => match rest.split('/').next() {
            Some("object") => "ObjectStyle",
            Some("paragraph") => "ParagraphStyle",
            Some("character") => "CharacterStyle",
            _ => return None,
        },
        _ => return None,
    };
    Some(class_index(name))
}

/// The schema of paged's object model an address's object is of (`doc`,
/// `page`, `frame`, …): where its collections are described.
pub(crate) fn schema_of_address(address: &str) -> &'static str {
    let prefix = address.split(':').next().unwrap_or(address);
    match prefix {
        "doc" => "doc",
        "page" => "page",
        "spread" => "spread",
        "story" => "story",
        "layer" => "layer",
        "master" => "master",
        "swatch" => "swatch",
        "style" => "style",
        _ => "frame",
    }
}

/// The number InDesign scripts read as an object's `id`: a document's
/// handle; an IDML `Self` written as InDesign writes it (`u` and the id in
/// hex) read back; any other `Self` numbered for the session.
pub(crate) fn object_id(ctx: &mut Context, doc: u32, address: &str) -> i64 {
    if address == "doc" {
        return i64::from(doc);
    }
    let own = address.split_once(':').map_or(address, |(_, id)| id);
    if let Some(hex) = own.strip_prefix('u') {
        if !hex.is_empty() && hex.len() <= 10 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            if let Ok(n) = i64::from_str_radix(hex, 16) {
                return n;
            }
        }
    }
    with_state(ctx, |s| {
        let ids = &mut s.session.ids;
        let next = OWN_IDS + ids.len() as i64;
        *ids.entry((doc, own.to_string())).or_insert(next)
    })
}

/// The object at `address` of document `doc` as a reference names it
/// (`/document[@id=1]//story[@id=261]`).
pub(crate) fn reference(ctx: &mut Context, doc: u32, address: &str) -> JsResult<JsValue> {
    let Some(class) = class_of_address(address) else {
        return Ok(JsString::from(address).into());
    };
    let specifier = if address == "doc" {
        doc_spec(doc)
    } else {
        let id = object_id(ctx, doc, address);
        format!("{}//{}[@id={id}]", doc_spec(doc), CLASSES[class].specifier)
    };
    Ok(dom_object(
        ctx,
        DomRef {
            class,
            specifier,
            target: Target::Doc {
                doc,
                address: address.to_string(),
            },
        },
    )?
    .into())
}

/// The document object `doc` by its id.
pub(crate) fn document(ctx: &mut Context, doc: u32) -> JsResult<JsValue> {
    reference(ctx, doc, "doc")
}

/// The document and address of a live paged object, or InDesign's error:
/// 45 for nothing or a closed document, 30476 for a removed item.
pub(crate) fn live(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<(u32, String)> {
    let class = CLASSES[r.class].name;
    let Target::Doc { doc, address } = &r.target else {
        return Err(throw(ctx, "invalidObject", class, member, ""));
    };
    match model::state(ctx, *doc, address)? {
        State::Valid => Ok((*doc, address.clone())),
        State::Closed => Err(throw(ctx, "invalidObject", class, member, "")),
        State::Gone => Err(throw(ctx, "removedObject", class, member, "")),
    }
}

/// `isValid`: the object is there.
pub(crate) fn is_valid(ctx: &mut Context, r: &DomRef) -> JsResult<bool> {
    Ok(match &r.target {
        Target::Own | Target::Every(_) => true,
        Target::Preset(i) => *i < super::presets::count(ctx),
        Target::DocPreset(id) => super::setup::exists(ctx, *id),
        Target::Profile(_) => true,
        Target::Process(i) => super::jobs::live_processes(ctx).contains(i),
        Target::ListError(i) => *i < super::server::entries(ctx).len(),
        Target::Link { .. } | Target::Font { .. } => super::links::is_valid(ctx, &r.target)?,
        Target::Xml(t) => super::xml::is_valid(ctx, t)?,
        Target::Nothing => false,
        Target::Doc { doc, address } => model::state(ctx, *doc, address)? == State::Valid,
    })
}

/// A host call's failure, as the error a script catches.
pub(crate) fn host_error(ctx: &mut Context, e: &JsError, class: &str, member: &str) -> JsError {
    let message = model::message(e, ctx);
    throw(ctx, "host", class, member, &message)
}

/// Whether a member reads or writes a story's text (InDesign's spelling).
fn text_row(member: &MemberDef) -> bool {
    matches!(
        member.bind,
        Bind::Object {
            member: "content",
            ..
        }
    )
}

/// A value of paged's object model as the script reads it.
fn to_js(ctx: &mut Context, doc: u32, member: &MemberDef, v: Value) -> JsResult<JsValue> {
    match v {
        Value::Null => {
            if member.ty.split('|').any(|t| t == "null") {
                return Ok(JsValue::null());
            }
            if member.ty.split('|').any(|t| t == "enum:NothingEnum") {
                if let Some(nothing) = enum_named(ctx, "NothingEnum", "NOTHING") {
                    return Ok(nothing.into());
                }
            }
            Ok(JsValue::null())
        }
        Value::Object(ref o) if o.contains_key("address") => {
            let address = model::address_of(&v).unwrap_or_default();
            reference(ctx, doc, &address)
        }
        Value::Array(items) if items.iter().any(|i| i.get("address").is_some()) => {
            let mut out = Vec::with_capacity(items.len());
            for item in &items {
                let address = model::address_of(item).unwrap_or_default();
                out.push(reference(ctx, doc, &address)?);
            }
            Ok(boa_engine::object::builtins::JsArray::from_iter(out, ctx).into())
        }
        Value::String(s) if text_row(member) => Ok(JsString::from(to_indesign(&s)).into()),
        // A colour row holds the swatch's id.
        Value::String(s) if typed_by(member, "Swatch") => {
            reference(ctx, doc, &format!("swatch:{s}"))
        }
        // An enumeration row holds IDML's spelling; an unset one reads as
        // the enumeration's first value (the stroke's centre alignment).
        Value::String(s) => match idml_enum(member) {
            Some(e) => {
                let v = ENUMS[e]
                    .values
                    .iter()
                    .position(|v| v.idml == Some(s.as_str()))
                    .or_else(|| s.is_empty().then_some(0));
                match v {
                    Some(v) => Ok(super::enum_object(ctx, e, v).into()),
                    None => Ok(JsString::from(s).into()),
                }
            }
            None => Ok(JsString::from(s).into()),
        },
        other => JsValue::from_json(&other, ctx),
    }
}

/// Whether a member's type names the class `class`.
fn typed_by(member: &MemberDef, class: &str) -> bool {
    member.ty.split('|').any(|t| t == class)
}

/// The enumeration whose IDML spellings a member's row holds: its type's
/// one enumeration other than NothingEnum, when its values spell IDML.
fn idml_enum(member: &MemberDef) -> Option<usize> {
    member.ty.split('|').find_map(|t| {
        let name = t.strip_prefix("enum:").filter(|n| *n != "NothingEnum")?;
        let e = ENUMS.iter().position(|x| x.name == name)?;
        ENUMS[e]
            .values
            .iter()
            .any(|v| v.idml.is_some())
            .then_some(e)
    })
}

/// The paged path and the unit of an `object:` or `path:` member.
fn row_of(member: &MemberDef) -> Option<(&'static str, bool)> {
    match member.bind {
        Bind::Object { member: path, .. } | Bind::Path { path } => Some((path, false)),
        Bind::PathOnDoc { path } => Some((path, true)),
        _ => None,
    }
}

/// The collection a member answers: its item class and the specifier's
/// element.
fn collection_class(member: &MemberDef) -> Option<usize> {
    member.ty.split('|').find_map(|t| {
        crate::generated::CLASSES
            .iter()
            .position(|c| c.collection == Some(t))
    })
}

/// A property of a paged object bound to paged's object model, a catalog
/// path or a selector.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    // A collection of paged's model (`doc.pages`) or a selector's matches.
    let model_coll = match member.bind {
        Bind::Object { kind, member: name } => {
            crate::model::model_collection(kind, name).map(|_| name)
        }
        _ => None,
    };
    if let Some(name) = model_coll {
        if let Some(item) = collection_class(member) {
            return coll::collection(
                ctx,
                Coll {
                    class: item,
                    specifier: format!("{}/{}", r.specifier, CLASSES[item].specifier),
                    source: Source::Model {
                        doc,
                        address: address.clone(),
                        name,
                    },
                },
            );
        }
        // An array (`textContainers`): the items as references.
        let mut items = model::items(ctx, doc, &address, name)
            .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
        if member.name == "allPageItems" {
            items = coll::front_first_tree(ctx, doc, items)?;
        }
        let mut out = Vec::with_capacity(items.len());
        for a in &items {
            out.push(reference(ctx, doc, a)?);
        }
        return Ok(boa_engine::object::builtins::JsArray::from_iter(out, ctx).into());
    }
    if let Bind::Collection { selector } = member.bind {
        let item =
            collection_class(member).ok_or_else(|| not_run(ctx, class, member, member.bind))?;
        return coll::collection(
            ctx,
            Coll {
                class: item,
                specifier: format!("{}/{}", r.specifier, CLASSES[item].specifier),
                source: Source::Query {
                    doc,
                    selector: selector.replace("{self}", &address),
                },
            },
        );
    }
    let Some((path, on_doc)) = row_of(member) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    // InDesign's None swatch is no swatch of paged's.
    if address == NONE_SWATCH {
        return Ok(match member.name {
            "name" => JsString::from("None").into(),
            _ => JsValue::null(),
        });
    }
    let unit = member_unit(ctx, member)?;
    let at = if on_doc { "doc" } else { address.as_str() };
    let v = model::get(ctx, doc, at, path, unit)
        .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    if v.is_null() && typed_by(member, "Swatch") {
        return reference(ctx, doc, NONE_SWATCH);
    }
    to_js(ctx, doc, member, v)
}

/// The object of class `class` named `name` in document `doc`: its paged
/// address (a swatch, a layer, a style, a master by its name).
fn named(ctx: &mut Context, doc: u32, class: &str, name: &str) -> JsResult<Option<String>> {
    let kind = match class {
        "Swatch" | "Color" => "swatch",
        "Layer" => "layer",
        "MasterSpread" => "master",
        "ObjectStyle" | "ParagraphStyle" | "CharacterStyle" => "style",
        _ => return Ok(None),
    };
    let quoted = name.replace('\\', "\\\\").replace('"', "\\\"");
    let found = model::query(ctx, doc, &format!("{kind}[name=\"{quoted}\"]"))?;
    let family = match class {
        "ObjectStyle" => "style:object/",
        "ParagraphStyle" => "style:paragraph/",
        "CharacterStyle" => "style:character/",
        _ => "",
    };
    Ok(found.into_iter().find(|a| a.starts_with(family)))
}

/// A value a script writes, as paged's object model takes it.
fn from_js(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
    unit: Option<&str>,
) -> JsResult<Value> {
    if member.units == Units::Bounds || member.units == Units::Point {
        let unit = match unit.unwrap_or("pt") {
            "ruler" => ruler_units(ctx, doc)?,
            u => (u, u),
        };
        if member.units == Units::Point {
            // A point [x, y]: across, then down.
            let as_bounds = match value.as_object().filter(|o| o.is_array()) {
                Some(o) => {
                    let a = boa_engine::object::builtins::JsArray::from_object(o)?;
                    let (x, y) = (a.get(0, ctx)?, a.get(1, ctx)?);
                    boa_engine::object::builtins::JsArray::from_iter(
                        [y.clone(), x.clone(), y, x],
                        ctx,
                    )
                    .into()
                }
                None => value.clone(),
            };
            let b = bounds_in(ctx, class.name, member.name, &as_bounds, unit)?;
            return Ok(Value::Array(vec![b[1].clone(), b[0].clone()]));
        }
        return bounds_in(ctx, class.name, member.name, value, unit);
    }
    // A swatch, a layer, a style, a master: the object, or its name.
    if let Some(class_name) = member.ty.split('|').find(|t| {
        matches!(
            *t,
            "Swatch"
                | "Color"
                | "Layer"
                | "MasterSpread"
                | "ObjectStyle"
                | "ParagraphStyle"
                | "CharacterStyle"
        )
    }) {
        if let Some(DomRef {
            target: Target::Doc { address, .. },
            ..
        }) = dom_ref_of(value, ctx)
        {
            return Ok(if address == NONE_SWATCH {
                Value::Null
            } else {
                Value::String(address)
            });
        }
        if let Some(s) = value.as_string() {
            let s = s.to_std_string_escaped();
            if class_name == "Swatch" && s == "None" {
                return Ok(Value::Null);
            }
            if let Some(address) = named(ctx, doc, class_name, &s)? {
                return Ok(Value::String(address));
            }
        }
    }
    for alt in member.ty.split('|') {
        if let Some(e) = alt.strip_prefix("enum:") {
            if e == "NothingEnum" && enum_arg(value, e).is_some() {
                return Ok(Value::Null);
            }
            // An enumeration row takes IDML's spelling.
            if let Some(name) = enum_arg(value, e) {
                let idml = ENUMS
                    .iter()
                    .find(|x| x.name == e)
                    .and_then(|x| x.values.iter().find(|v| v.name == name))
                    .and_then(|v| v.idml);
                if let Some(idml) = idml {
                    return Ok(Value::String(idml.to_string()));
                }
            }
            continue;
        }
        if alt == "string" {
            if let Some(s) = value.as_string() {
                let s = s.to_std_string_escaped();
                return Ok(Value::String(if text_row(member) {
                    from_indesign(&s)
                } else {
                    s
                }));
            }
            continue;
        }
        if alt == "bool" && value.is_boolean()
            || alt == "number" && value.is_number()
            || alt == "array" && value.as_object().is_some_and(|o| o.is_array())
        {
            return Ok(value.to_json(ctx)?.unwrap_or(Value::Null));
        }
        if CLASSES.iter().any(|c| c.name == alt) {
            if let Some(DomRef {
                target: Target::Doc { address, .. },
                ..
            }) = dom_ref_of(value, ctx)
            {
                return Ok(Value::String(address));
            }
        }
    }
    let received = super::received(ctx, value)?;
    Err(throw(
        ctx,
        "invalidValue",
        class.name,
        member.name,
        &format!("{}, but received {received}.", super::expected(member)),
    ))
}

/// Write a property of a paged object.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, address) = live(ctx, r, member.name)?;
    match member.bind {
        Bind::Native {
            resolver: "frame-contents",
        } => return set_frame_contents(ctx, doc, &address, class, member, value),
        Bind::Native {
            resolver: "paragraph-contents",
        } => {
            let text = text_value(ctx, class.name, member.name, value)?;
            let text = text.strip_suffix('\r').unwrap_or(&text);
            let v = Value::String(from_indesign(text));
            return model::set(ctx, doc, &address, "content", &v, None)
                .map_err(|e| invalid(ctx, &e, class, member));
        }
        _ => {}
    }
    let Some((path, on_doc)) = row_of(member) else {
        return Err(not_run(ctx, class, member, member.bind));
    };
    let unit = member_unit(ctx, member)?;
    let v = from_js(ctx, doc, class, member, value, unit)?;
    let at = if on_doc { "doc" } else { address.as_str() };
    model::set(ctx, doc, at, path, &v, unit).map_err(|e| invalid(ctx, &e, class, member))
}

/// A write paged's model refused, as InDesign's 30477.
pub(crate) fn invalid(
    ctx: &mut Context,
    e: &JsError,
    class: &ClassDef,
    member: &MemberDef,
) -> JsError {
    let message = model::message(e, ctx);
    throw(ctx, "invalidValue", class.name, member.name, &message)
}

/// `TextFrame.contents =`: the frame's share of its story replaced, as
/// InDesign replaces it — an overset frame's hidden text and the other
/// frames' of a thread stay. The share is located from paged's reads (the
/// story's text, each frame's text, the paragraphs' ranges) and written as
/// the story range's `content`: the adapter maps InDesign's offsets, the
/// write is paged's.
fn set_frame_contents(
    ctx: &mut Context,
    doc: u32,
    frame: &str,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let text = text_value(ctx, class.name, member.name, value)?;
    let story = model::get(ctx, doc, frame, "story", None)
        .ok()
        .and_then(|v| model::address_of(&v));
    let Some(story) = story else {
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "frame-contents-kind",
            "only a text frame holds text",
        ));
    };
    let range = frame_range(ctx, doc, &story, frame)
        .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    let v = Value::String(from_indesign(&text));
    model::set(ctx, doc, &range, "content", &v, None).map_err(|e| invalid(ctx, &e, class, member))
}

/// The story range (`storyRange:<id>@a..b`) a text frame's text is: where
/// its text starts in the story's (after the frames before it in the
/// thread, a paragraph break between two frames skipped), in the range
/// offsets paged counts (no mark between two of its paragraphs that are
/// one style range's; one between two that are not).
fn frame_range(ctx: &mut Context, doc: u32, story: &str, frame: &str) -> JsResult<String> {
    let text_of = |ctx: &mut Context, at: &str, path: &str| -> JsResult<Vec<char>> {
        let v = model::get(ctx, doc, at, path, None)?;
        Ok(v.as_str().unwrap_or("").chars().collect())
    };
    let all = text_of(ctx, story, "content")?;
    let thread = model::strings(&model::get(ctx, doc, story, "frames", None)?);
    let mut at = 0usize;
    let mut span = (0usize, 0usize);
    for f in &thread {
        let own = text_of(ctx, f, "frameText")?;
        let starts = |p: usize| all.get(p..p + own.len()) == Some(own.as_slice());
        if !starts(at) && all.get(at) == Some(&'\n') && starts(at + 1) {
            at += 1;
        }
        span = (at, at + own.len());
        if f == frame {
            break;
        }
        at = span.1;
    }
    // The story's text is its paragraphs joined by "\n"; a range counts
    // each paragraph's characters, and the "\n" between two paragraphs of
    // one style range, not the one between two style ranges.
    let mut offsets = Vec::new();
    for p in model::items(ctx, doc, story, "paragraphs")? {
        let (_, bounds) = p.rsplit_once('@').unwrap_or(("", "0..0"));
        let (a, b) = bounds.split_once("..").unwrap_or(("0", "0"));
        offsets.push((
            a.parse::<usize>().unwrap_or(0),
            b.parse::<usize>().unwrap_or(0),
        ));
    }
    let to_offset = |pos: usize| -> usize {
        let mut cursor = 0usize;
        for (a, b) in &offsets {
            let len = b - a;
            if pos <= cursor + len {
                return a + (pos - cursor);
            }
            cursor += len + 1;
        }
        offsets.last().map_or(0, |(_, b)| *b)
    };
    let id = story.strip_prefix("story:").unwrap_or(story);
    Ok(format!(
        "storyRange:{id}@{}..{}",
        to_offset(span.0),
        to_offset(span.1)
    ))
}

/// The position of `address` in `list`.
fn position(list: &[String], address: &str) -> JsValue {
    list.iter()
        .position(|a| a == address)
        .map_or(JsValue::from(-1), |i| JsValue::from(i as u32))
}

/// The spread an item is on: its page's, or the spread whose items hold it
/// (on the pasteboard).
pub(crate) fn spread_of(ctx: &mut Context, doc: u32, item: &str) -> JsResult<Option<String>> {
    let page = model::get(ctx, doc, item, "page", None)
        .ok()
        .and_then(|v| model::address_of(&v));
    if let Some(page) = page {
        let spread = model::get(ctx, doc, &page, "spread", None)?;
        return Ok(model::address_of(&spread));
    }
    for spread in model::items(ctx, doc, "doc", "spreads")? {
        if model::query(ctx, doc, &format!("{spread} frame"))?
            .iter()
            .any(|a| a == item)
        {
            return Ok(Some(spread));
        }
    }
    Ok(None)
}

/// A native property of a paged object.
pub(crate) fn native(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    let (doc, address) = live(ctx, r, member.name)?;
    match resolver {
        "object-id" => Ok(JsValue::from(object_id(ctx, doc, &address) as f64)),
        "document-offset" => {
            let pages = model::items(ctx, doc, "doc", "pages")?;
            Ok(position(&pages, &address))
        }
        "object-index" => index(ctx, doc, &address),
        // A preferences object belongs to its page or document.
        "parent"
            if matches!(
                class.name,
                "MarginPreference" | "ViewPreference" | "DocumentPreference"
            ) =>
        {
            reference(ctx, doc, &address)
        }
        "parent" => parent(ctx, doc, &address),
        "frame-contents" => {
            let v = model::get(ctx, doc, &address, "frameText", None)
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            Ok(JsString::from(to_indesign(v.as_str().unwrap_or(""))).into())
        }
        "paragraph-contents" => {
            let v = model::get(ctx, doc, &address, "content", None)
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            let mut text = to_indesign(v.as_str().unwrap_or(""));
            let story = story_of_range(&address);
            let paragraphs = model::items(ctx, doc, &story, "paragraphs")?;
            if paragraphs.last().map(String::as_str) != Some(address.as_str()) {
                text.push('\r');
            }
            Ok(JsString::from(text).into())
        }
        _ => super::items::get(ctx, r, class, member, resolver, doc, &address),
    }
}

/// The story of a range address (`storyRange:u1@0..5` → `story:u1`).
fn story_of_range(address: &str) -> String {
    let rest = address.strip_prefix("storyRange:").unwrap_or(address);
    let id = rest.split('@').next().unwrap_or(rest);
    format!("story:{id}")
}

/// `index`: the object's position in its parent's collection.
fn index(ctx: &mut Context, doc: u32, address: &str) -> JsResult<JsValue> {
    let prefix = address.split(':').next().unwrap_or("");
    match prefix {
        "doc" => {
            let docs = coll::document_order(ctx)?;
            Ok(docs
                .iter()
                .position(|d| *d == doc)
                .map_or(JsValue::from(-1), |i| JsValue::from(i as u32)))
        }
        "page" => {
            let spread = model::get(ctx, doc, address, "spread", None)?;
            let spread = model::address_of(&spread).unwrap_or_default();
            let pages = model::items(ctx, doc, &spread, "pages")?;
            Ok(position(&pages, address))
        }
        "spread" => Ok(position(
            &model::items(ctx, doc, "doc", "spreads")?,
            address,
        )),
        "story" => Ok(position(
            &model::items(ctx, doc, "doc", "stories")?,
            address,
        )),
        // The document's resources: their place in its collection.
        "layer" | "master" | "swatch" | "style" => {
            let name = match prefix {
                "layer" => "layers",
                "master" => "masters",
                "swatch" => "swatches",
                _ if address.starts_with("style:paragraph/") => "paragraphStyles",
                _ if address.starts_with("style:character/") => "characterStyles",
                _ => "objectStyles",
            };
            Ok(position(&model::items(ctx, doc, "doc", name)?, address))
        }
        // A page item other than a text frame: its place among its group's
        // members or its spread's items, front first.
        _ if prefix != "textFrame" => {
            let group = model::get(ctx, doc, address, "group", None)
                .ok()
                .and_then(|v| model::address_of(&v));
            let siblings = match group {
                Some(g) => {
                    let mut members = model::query(ctx, doc, &format!("{g} > frame"))?;
                    members.reverse();
                    members
                }
                None => match spread_of(ctx, doc, address)? {
                    Some(spread) => coll::stacked(
                        ctx,
                        doc,
                        &format!("{spread} > page > frame, {spread} > frame"),
                    )?,
                    None => Vec::new(),
                },
            };
            Ok(position(&siblings, address))
        }
        _ => {
            let Some(spread) = spread_of(ctx, doc, address)? else {
                return Ok(JsValue::from(-1));
            };
            let frames = coll::stacked(
                ctx,
                doc,
                &format!("{spread} > page > textFrame, {spread} > textFrame"),
            )?;
            Ok(position(&frames, address))
        }
    }
}

/// `parent`: a frame's spread, a page's spread, a story's or a spread's
/// document, a document's application, a paragraph's story.
fn parent(ctx: &mut Context, doc: u32, address: &str) -> JsResult<JsValue> {
    let prefix = address.split(':').next().unwrap_or("");
    match prefix {
        "doc" => super::app(ctx),
        "spread" | "story" | "layer" | "master" | "swatch" | "style" => document(ctx, doc),
        "storyRange" => reference(ctx, doc, &story_of_range(address)),
        "page" => {
            let spread = model::get(ctx, doc, address, "spread", None)?;
            reference(ctx, doc, &model::address_of(&spread).unwrap_or_default())
        }
        // A group's member's parent is the group.
        _ => match model::get(ctx, doc, address, "group", None)
            .ok()
            .and_then(|v| model::address_of(&v))
        {
            Some(group) => reference(ctx, doc, &group),
            None => match spread_of(ctx, doc, address)? {
                Some(spread) => reference(ctx, doc, &spread),
                None => document(ctx, doc),
            },
        },
    }
}

/// The sandbox path a script's `File` or path names.
pub(crate) fn path_of(ctx: &mut Context, value: &JsValue) -> JsResult<Option<VPath>> {
    if let Some(o) = value.as_object() {
        let p = o.get(js_string!("_p"), ctx)?;
        if let Some(p) = p.as_string() {
            return Ok(VPath::parse(&p.to_std_string_escaped()).ok());
        }
        return Ok(None);
    }
    let Some(s) = value.as_string() else {
        return Ok(None);
    };
    let s = s.to_std_string_escaped();
    let resolved = with_state(ctx, |st| {
        crate::es::path::resolve(&s, &st.es.current, &st.es.folders)
    });
    Ok(resolved.ok())
}

/// A `File` of the sandbox path `p`, as ExtendScript makes it.
pub(crate) fn file_object(ctx: &mut Context, p: &VPath) -> JsResult<JsValue> {
    let file = ctx.global_object().get(js_string!("File"), ctx)?;
    let f = file
        .as_callable()
        .ok_or_else(|| boa_engine::JsNativeError::typ().with_message("File is a class"))?;
    f.call(
        &JsValue::undefined(),
        &[JsString::from(p.as_str()).into()],
        ctx,
    )
}

/// A document session property.
pub(crate) fn session_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    op: &str,
) -> JsResult<JsValue> {
    match op {
        "documents" => coll::collection(ctx, coll::documents()),
        "active-document" => {
            let open = model::documents(ctx)?;
            match with_state(ctx, |s| s.session.active).filter(|d| open.contains(d)) {
                Some(doc) => document(ctx, doc),
                None => Err(throw(ctx, "noDocuments", class.name, member.name, "")),
            }
        }
        _ => {
            let (doc, _) = live(ctx, r, member.name)?;
            let info = model::info(ctx, doc)?;
            match op {
                "document-name" => JsValue::from_json(&info["name"], ctx),
                "document-saved" => Ok(JsValue::from(!info["path"].is_null())),
                "document-modified" => {
                    Ok(JsValue::from(info["modified"].as_bool().unwrap_or(false)))
                }
                "document-path" => match info["path"].as_str().and_then(|p| VPath::parse(p).ok()) {
                    Some(p) => file_object(ctx, &p),
                    None => Err(throw(ctx, "unsavedFullName", class.name, member.name, "")),
                },
                _ => Err(not_run(ctx, class, member, member.bind)),
            }
        }
    }
}

/// A document session method: `app.open`, `Document.save`, `close`,
/// `exportFile`.
pub(crate) fn session_call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    op: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    match op {
        "open" => open(ctx, class, member, args),
        "save" => {
            let (doc, _) = live(ctx, r, member.name)?;
            let to = match args.get_or_undefined(0) {
                v if v.is_undefined() || v.is_null() => None,
                v => Some(path_or_error(ctx, class, member, v)?),
            };
            let to = to.map_or(JsValue::null(), |p| JsString::from(p.as_str()).into());
            model::call(ctx, "save", &[JsValue::from(doc), to])
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            document(ctx, doc)
        }
        "close" => {
            let (doc, _) = live(ctx, r, member.name)?;
            let saving = enum_arg(args.get_or_undefined(0), "SaveOptions");
            let into = args.get_or_undefined(1);
            // A server asks no one: ASK closes as NO does.
            let save = saving == Some("YES");
            if save && !into.is_undefined() && !into.is_null() {
                let p = path_or_error(ctx, class, member, into)?;
                model::call(
                    ctx,
                    "save",
                    &[JsValue::from(doc), JsString::from(p.as_str()).into()],
                )
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            }
            let then_save = save && (into.is_undefined() || into.is_null());
            model::call(
                ctx,
                "close",
                &[JsValue::from(doc), JsValue::from(then_save)],
            )
            .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            with_state(ctx, |s| {
                if s.session.active == Some(doc) {
                    s.session.active = None;
                }
            });
            Ok(JsValue::undefined())
        }
        "export" => {
            let (doc, _) = live(ctx, r, member.name)?;
            super::export::export_file(ctx, doc, class, member, args)
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// The path a `File` or text names, or InDesign's 30477.
pub(crate) fn path_or_error(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<VPath> {
    match path_of(ctx, value)? {
        Some(p) => Ok(p),
        None => {
            let received = super::received(ctx, value)?;
            Err(throw(
                ctx,
                "invalidParameter",
                class.name,
                member.name,
                &format!("File or String, but received {received}."),
            ))
        }
    }
}

/// `app.open(from, showingWindow, openOption)`: an IDML opens as an untitled
/// document, as InDesign converts it; paged's own document (also saved
/// under an `.indd` name, PM-0022 §3) opens as itself; an InDesign
/// document opens the IDML the converter wrote beside it under its own
/// name, or is refused with the converter's name (engine ADR 1332). A
/// document opened with a window (the default) becomes the active one.
fn open(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let from = args.get_or_undefined(0);
    if let Some(list) = from.as_object().filter(|o| o.is_array()) {
        let list = boa_engine::object::builtins::JsArray::from_object(list)?;
        let n = list.length(ctx)?;
        let mut out = Vec::new();
        for i in 0..n {
            let item = list.get(i, ctx)?;
            let mut each = args.to_vec();
            each[0] = item;
            out.push(open(ctx, class, member, &each)?);
        }
        return Ok(boa_engine::object::builtins::JsArray::from_iter(out, ctx).into());
    }
    let path = path_or_error(ctx, class, member, from)?;
    // An InDesign document opens the IDML the converter wrote beside it,
    // under the document's name (engine ADR 1332); one paged saved under
    // that name opens as itself.
    let (source, save_to) = if crate::converter::is_indesign_document(&path) {
        match crate::host::with_host(ctx, |h| crate::converter::redirect(h.fs(), &path)) {
            Ok(crate::converter::Redirect::Own) => (path.clone(), None),
            Ok(crate::converter::Redirect::Sibling(idml)) => (idml, Some(path.clone())),
            Err(message) => {
                return Err(unsupported(ctx, class.name, member.name, "indd", &message))
            }
        }
    } else {
        (path.clone(), None)
    };
    let exists = crate::host::with_host(ctx, |h| h.fs().stat(&source).is_ok());
    if !exists {
        return Err(throw(
            ctx,
            "missingFile",
            class.name,
            member.name,
            path.as_str(),
        ));
    }
    let ext = source
        .extension()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    // An IDML opens as an untitled copy, as InDesign converts it; the IDML
    // of an InDesign document opens as that document.
    let copy = ext == "idml" && save_to.is_none();
    let save_to: JsValue = match &save_to {
        Some(p) => JsString::from(p.as_str()).into(),
        None => JsValue::null(),
    };
    let doc = model::call(
        ctx,
        "open",
        &[
            JsString::from(source.as_str()).into(),
            JsValue::from(copy),
            save_to,
        ],
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    let doc = doc.as_number().unwrap_or(0.0) as u32;
    with_state(ctx, |s| {
        s.session.opened_from.insert(doc, path.as_str().to_string())
    });
    if args.get_or_undefined(1).as_boolean() != Some(false) {
        coll::windowed(ctx, doc)?;
    }
    document(ctx, doc)
}
