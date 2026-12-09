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

//! A document's XML structure (engine ADR 1358): paged's elements, tags and
//! attributes (`paged.xmlElement`, `paged.xmlTags`, the element edits,
//! `paged.importXml`, `paged.placeXml`, `paged.evaluateXPath`) under
//! InDesign's names. Nothing here reads or writes XML: the adapter keeps
//! InDesign's spellings (`XMLElement`, `markupTag`, `UIColors`), its order
//! of tags, its preferences and its error numbers.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::{json, Value};

use super::coll::{Coll, Source};
use super::{class_index, dom_object, dom_ref_of, own_object, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// An object of the structure: an element by paged's id, a tag by its
/// name, an attribute by its element and name.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum XmlTarget {
    Element {
        doc: u32,
        id: String,
    },
    Tag {
        doc: u32,
        name: String,
    },
    Attribute {
        doc: u32,
        element: String,
        name: String,
    },
}

impl XmlTarget {
    pub(crate) fn key(&self) -> String {
        match self {
            XmlTarget::Element { doc, id } => format!("xml:{doc}:{id}"),
            XmlTarget::Tag { doc, name } => format!("xml-tag:{doc}:{name}"),
            XmlTarget::Attribute { doc, element, name } => {
                format!("xml-attribute:{doc}:{element}:{name}")
            }
        }
    }
}

/// A collection of the structure: a document's root (`parent: None`) or
/// an element's children, a document's tags, an element's attributes.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum XmlSource {
    Elements { doc: u32, parent: Option<String> },
    Tags(u32),
    Attributes { doc: u32, element: String },
}

/// The interface colours InDesign gives tags in the order they are made.
const TAG_COLORS: &[&str] = &[
    "LIGHT_BLUE",
    "RED",
    "GREEN",
    "BLUE",
    "YELLOW",
    "MAGENTA",
    "CYAN",
    "GRAY",
    "BLACK",
    "ORANGE",
    "DARK_GREEN",
    "TEAL",
    "TAN",
    "BROWN",
    "VIOLET",
    "GOLD",
    "DARK_BLUE",
    "PINK",
    "LAVENDER",
    "BRICK_RED",
    "OLIVE_GREEN",
    "PEACH",
    "BURGUNDY",
    "GRASS_GREEN",
    "OCHRE",
    "PURPLE",
    "LIGHT_GRAY",
];

/// InDesign's `UIColors` name for paged's tag colour (IDML's `TagColor`:
/// `LightBlue` is `LIGHT_BLUE`).
pub fn ui_color(color: &str) -> String {
    let mut out = String::new();
    for (i, c) in color.chars().enumerate() {
        if c.is_ascii_uppercase() && i > 0 {
            out.push('_');
        }
        out.push(c.to_ascii_uppercase());
    }
    out
}

/// Paged's tag colour for InDesign's `UIColors` name.
pub fn tag_color(ui: &str) -> String {
    ui.split('_')
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                Some(f) => f.to_string() + &c.as_str().to_ascii_lowercase(),
                None => String::new(),
            }
        })
        .collect()
}

fn text(s: &str) -> JsValue {
    JsString::from(s).into()
}

/// One of paged's XML functions run on document `doc`.
fn run(ctx: &mut Context, doc: u32, name: &str, args: Vec<JsValue>) -> JsResult<Value> {
    let args = JsArray::from_iter(args, ctx);
    model::call_json(ctx, "xml", &[JsValue::from(doc), text(name), args.into()])
}

/// [`run`], its failure as the error a script catches.
fn edit(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    name: &str,
    args: Vec<JsValue>,
) -> JsResult<Value> {
    run(ctx, doc, name, args).map_err(|e| super::doc::host_error(ctx, &e, class.name, member.name))
}

/// The root's tag: an InDesign document always has a root tagged `Root`.
const ROOT: &str = "Root";

/// The element `id` of document `doc` (the root for `None`), or `None`.
/// The id `""` is the root, as InDesign has one in every document: paged
/// makes it when something is added under it, and until then it is an
/// empty element tagged `Root`.
fn row(ctx: &mut Context, doc: u32, id: Option<&str>) -> JsResult<Option<Value>> {
    if !model::documents(ctx)?.contains(&doc) {
        return Ok(None);
    }
    let id = id.filter(|i| !i.is_empty());
    let args = id.map(text).into_iter().collect();
    let found = Some(run(ctx, doc, "xmlElement", args)?).filter(|v| !v.is_null());
    Ok(match (found, id) {
        (None, None) => Some(json!({
            "id": "",
            "tag": ROOT,
            "attributes": [],
            "placed": { "kind": "none" },
            "text": "",
            "children": [],
            "parent": null,
            "index": 0,
        })),
        (found, _) => found,
    })
}

/// The document's tags, `Root` first (InDesign's first tag, there before
/// paged makes it), then in paged's order, each with its colour as InDesign
/// shows it: its own, else the one InDesign gives the tag of its position
/// among the tags made after `Root` (the first of them is light blue too).
fn tag_rows(ctx: &mut Context, doc: u32) -> JsResult<Vec<(String, String)>> {
    let rows = run(ctx, doc, "xmlTags", Vec::new())?;
    let rows = rows.as_array().cloned().unwrap_or_default();
    let named = |t: &Value| t["name"].as_str().unwrap_or_default().to_string();
    let root = rows.iter().find(|t| t["name"] == ROOT).cloned();
    let ordered = std::iter::once(root.unwrap_or_else(|| json!({ "name": ROOT })))
        .chain(rows.into_iter().filter(|t| t["name"] != ROOT));
    Ok(ordered
        .enumerate()
        .map(|(i, t)| {
            let color = match t["color"].as_str() {
                Some(c) => ui_color(c),
                None => TAG_COLORS[i.saturating_sub(1) % TAG_COLORS.len()].to_string(),
            };
            (named(&t), color)
        })
        .collect())
}

/// The items of a collection of the structure. A document's tags come in
/// InDesign's order: by name, case ignored.
pub(crate) fn targets(ctx: &mut Context, s: &XmlSource) -> JsResult<Vec<Target>> {
    Ok(match s {
        XmlSource::Elements { doc, parent } => {
            let Some(r) = row(ctx, *doc, parent.as_deref())? else {
                return Ok(Vec::new());
            };
            let ids: Vec<String> = match parent {
                None => vec![r["id"].as_str().unwrap_or_default().to_string()],
                Some(_) => strings(&r["children"]),
            };
            ids.into_iter()
                .map(|id| Target::Xml(XmlTarget::Element { doc: *doc, id }))
                .collect()
        }
        XmlSource::Tags(doc) => {
            if !model::documents(ctx)?.contains(doc) {
                return Ok(Vec::new());
            }
            let mut names: Vec<String> = tag_rows(ctx, *doc)?.into_iter().map(|t| t.0).collect();
            names.sort_by_key(|n| n.to_lowercase());
            names
                .into_iter()
                .map(|name| Target::Xml(XmlTarget::Tag { doc: *doc, name }))
                .collect()
        }
        XmlSource::Attributes { doc, element } => match row(ctx, *doc, Some(element))? {
            Some(r) => r["attributes"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|a| a["name"].as_str())
                .map(|name| {
                    Target::Xml(XmlTarget::Attribute {
                        doc: *doc,
                        element: element.clone(),
                        name: name.to_string(),
                    })
                })
                .collect(),
            None => Vec::new(),
        },
    })
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| s.as_str().map(str::to_string))
        .collect()
}

/// The name `itemByName` matches: an element's tag, a tag's or an
/// attribute's name.
pub(crate) fn name_of(ctx: &mut Context, t: &XmlTarget) -> JsResult<Option<String>> {
    Ok(match t {
        XmlTarget::Element { doc, id } => {
            row(ctx, *doc, Some(id))?.and_then(|r| r["tag"].as_str().map(str::to_string))
        }
        XmlTarget::Tag { name, .. } | XmlTarget::Attribute { name, .. } => Some(name.clone()),
    })
}

/// Whether an object of the structure is there.
pub(crate) fn is_valid(ctx: &mut Context, t: &XmlTarget) -> JsResult<bool> {
    Ok(match t {
        XmlTarget::Element { doc, id } => row(ctx, *doc, Some(id))?.is_some(),
        XmlTarget::Tag { doc, name } => {
            model::documents(ctx)?.contains(doc)
                && tag_rows(ctx, *doc)?.iter().any(|t| &t.0 == name)
        }
        XmlTarget::Attribute { doc, element, name } => {
            row(ctx, *doc, Some(element))?.is_some_and(|r| attribute(&r, name).is_some())
        }
    })
}

fn attribute<'a>(row: &'a Value, name: &str) -> Option<&'a str> {
    row["attributes"]
        .as_array()?
        .iter()
        .find(|a| a["name"] == name)
        .and_then(|a| a["value"].as_str())
}

fn invalid(ctx: &mut Context, class: &ClassDef, member: &MemberDef) -> boa_engine::JsError {
    throw(ctx, "invalidObject", class.name, member.name, "")
}

fn object(ctx: &mut Context, class: &str, specifier: String, t: XmlTarget) -> JsResult<JsValue> {
    Ok(dom_object(
        ctx,
        DomRef {
            class: class_index(class),
            specifier,
            target: Target::Xml(t),
        },
    )?
    .into())
}

/// The element `id` as an object: the root at `XML-element[0]`, any other
/// by its id, as InDesign writes them.
fn element(ctx: &mut Context, doc: u32, id: &str, root: bool) -> JsResult<JsValue> {
    let spec = super::doc::doc_spec(doc);
    let specifier = if root {
        format!("{spec}/XML-element[0]")
    } else {
        let n = super::doc::object_id(ctx, doc, id);
        format!("{spec}//XML-element[@id={n}]")
    };
    let t = XmlTarget::Element {
        doc,
        id: id.to_string(),
    };
    object(ctx, "XMLElement", specifier, t)
}

fn tag(ctx: &mut Context, doc: u32, name: &str) -> JsResult<JsValue> {
    let specifier = format!("{}/XML-tag[@name=\"{name}\"]", super::doc::doc_spec(doc));
    let t = XmlTarget::Tag {
        doc,
        name: name.to_string(),
    };
    object(ctx, "XMLTag", specifier, t)
}

fn collection(
    ctx: &mut Context,
    class: &str,
    specifier: String,
    s: XmlSource,
) -> JsResult<JsValue> {
    super::coll::collection(
        ctx,
        Coll {
            class: class_index(class),
            specifier,
            source: Source::Xml(s),
        },
    )
}

/// A member of a document, a page item or an object of the structure.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    match &r.target {
        Target::Doc { doc, address } if address == "doc" => {
            let spec = super::doc::doc_spec(*doc);
            match member.name {
                "xmlElements" => collection(
                    ctx,
                    "XMLElement",
                    format!("{spec}/XML-element"),
                    XmlSource::Elements {
                        doc: *doc,
                        parent: None,
                    },
                ),
                "xmlTags" => collection(
                    ctx,
                    "XMLTag",
                    format!("{spec}/XML-tag"),
                    XmlSource::Tags(*doc),
                ),
                "xmlImportPreferences" => own_object(ctx, "XMLImportPreference"),
                "xmlExportPreferences" => own_object(ctx, "XMLExportPreference"),
                _ => Err(invalid(ctx, class, member)),
            }
        }
        Target::Doc { doc, address } => {
            let (doc, address) = (*doc, address.clone());
            associated(ctx, doc, &address)
        }
        Target::Xml(t) => {
            let t = t.clone();
            xml_member(ctx, r, &t, class, member)
        }
        _ => Err(invalid(ctx, class, member)),
    }
}

/// The element tagging the page item at `address` (its story's, for a text
/// frame), or `null`.
fn associated(ctx: &mut Context, doc: u32, address: &str) -> JsResult<JsValue> {
    let raw = address
        .split_once(':')
        .map_or(address, |(_, id)| id)
        .to_string();
    let Some(root) = row(ctx, doc, None)? else {
        return Ok(JsValue::null());
    };
    let mut todo = vec![root];
    while let Some(r) = todo.pop() {
        let p = &r["placed"];
        if p["item"] == raw.as_str() || p["frame"] == raw.as_str() {
            let id = r["id"].as_str().unwrap_or_default().to_string();
            let root = r["parent"].is_null();
            return element(ctx, doc, &id, root);
        }
        for child in strings(&r["children"]) {
            if let Some(c) = row(ctx, doc, Some(&child))? {
                todo.push(c);
            }
        }
    }
    Ok(JsValue::null())
}

fn xml_member(
    ctx: &mut Context,
    r: &DomRef,
    t: &XmlTarget,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    match t {
        XmlTarget::Element { doc, id } => {
            let (doc, id) = (*doc, id.as_str());
            let Some(row) = row(ctx, doc, Some(id))? else {
                return Err(invalid(ctx, class, member));
            };
            Ok(match member.name {
                "markupTag" => tag(ctx, doc, row["tag"].as_str().unwrap_or_default())?,
                "xmlElements" => collection(
                    ctx,
                    "XMLElement",
                    format!("{}/XML-element", r.specifier),
                    XmlSource::Elements {
                        doc,
                        parent: Some(id.to_string()),
                    },
                )?,
                "xmlAttributes" => collection(
                    ctx,
                    "XMLAttribute",
                    format!("{}/XML-attribute", r.specifier),
                    XmlSource::Attributes {
                        doc,
                        element: id.to_string(),
                    },
                )?,
                "contents" => text(row["text"].as_str().unwrap_or_default()),
                "xmlContent" => content(ctx, doc, &row, class, member)?,
                "parent" => match row["parent"].as_str() {
                    Some(p) => {
                        let root = row_is_root(ctx, doc, p)?;
                        element(ctx, doc, p, root)?
                    }
                    None => super::doc::document(ctx, doc)?,
                },
                "index" => JsValue::from(row["index"].as_u64().unwrap_or(0) as u32),
                "id" => JsValue::from(super::doc::object_id(ctx, doc, id) as f64),
                _ => JsValue::undefined(),
            })
        }
        XmlTarget::Tag { doc, name } => {
            let (doc, name) = (*doc, name.clone());
            let rows = if model::documents(ctx)?.contains(&doc) {
                tag_rows(ctx, doc)?
            } else {
                Vec::new()
            };
            let Some((_, color)) = rows.into_iter().find(|t| t.0 == name) else {
                return Err(invalid(ctx, class, member));
            };
            Ok(match member.name {
                "name" => text(&name),
                "tagColor" => super::enum_named(ctx, "UIColors", &color)
                    .map_or_else(|| text(&color), Into::into),
                "id" => {
                    JsValue::from(super::doc::object_id(ctx, doc, &format!("tag:{name}")) as f64)
                }
                _ => JsValue::undefined(),
            })
        }
        XmlTarget::Attribute { doc, element, name } => {
            let value = row(ctx, *doc, Some(element))?
                .and_then(|r| attribute(&r, name).map(str::to_string));
            let Some(value) = value else {
                return Err(invalid(ctx, class, member));
            };
            Ok(match member.name {
                "name" => text(name),
                "value" => text(&value),
                _ => JsValue::undefined(),
            })
        }
    }
}

fn row_is_root(ctx: &mut Context, doc: u32, id: &str) -> JsResult<bool> {
    Ok(row(ctx, doc, Some(id))?.is_some_and(|r| r["parent"].is_null()))
}

/// What an element tags: its story or its page item. Text (a range of a
/// story, an element of no story) is InDesign's `Text`, which paged does
/// not answer as an object.
fn content(
    ctx: &mut Context,
    doc: u32,
    row: &Value,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let p = &row["placed"];
    match p["kind"].as_str() {
        Some("story") => {
            let story = p["story"].as_str().unwrap_or_default();
            super::doc::reference(ctx, doc, &format!("story:{story}"))
        }
        Some("item") => {
            let address = format!(
                "{}:{}",
                p["itemKind"].as_str().unwrap_or_default(),
                p["item"].as_str().unwrap_or_default()
            );
            super::doc::reference(ctx, doc, &address)
        }
        _ => Err(super::unsupported(
            ctx,
            class.name,
            member.name,
            "xml-text-content",
            "the element tags text, and paged has no Text object for a range of characters",
        )),
    }
}

/// A write to a member of the structure.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let Target::Xml(t) = &r.target else {
        return Err(invalid(ctx, class, member));
    };
    if !is_valid(ctx, t)? {
        return Err(invalid(ctx, class, member));
    }
    match (t, member.name) {
        (XmlTarget::Element { doc, id }, "contents") => {
            let s = value.to_string(ctx)?.to_std_string_escaped();
            edit(
                ctx,
                *doc,
                class,
                member,
                "setXmlText",
                vec![text(id), text(&s)],
            )?;
        }
        (XmlTarget::Element { doc, id }, "markupTag") => {
            let name = tag_name(ctx, value)?;
            edit(
                ctx,
                *doc,
                class,
                member,
                "retagXmlElement",
                vec![text(id), text(&name)],
            )?;
        }
        (XmlTarget::Attribute { doc, element, name }, "value") => {
            let s = value.to_string(ctx)?.to_std_string_escaped();
            let args = vec![text(element), text(name), text(&s)];
            edit(ctx, *doc, class, member, "setXmlAttribute", args)?;
        }
        _ => return Err(throw(ctx, "readOnly", class.name, member.name, "")),
    }
    Ok(())
}

/// A tag given as an `XMLTag` or as its name.
fn tag_name(ctx: &mut Context, value: &JsValue) -> JsResult<String> {
    if let Some(DomRef {
        target: Target::Xml(XmlTarget::Tag { name, .. }),
        ..
    }) = dom_ref_of(value, ctx)
    {
        return Ok(name);
    }
    Ok(value.to_string(ctx)?.to_std_string_escaped())
}

/// The element a value names (an `XMLElement`), or `None`.
fn element_of(ctx: &mut Context, value: &JsValue) -> Option<(u32, String)> {
    match dom_ref_of(value, ctx)?.target {
        Target::Xml(XmlTarget::Element { doc, id }) => Some((doc, id)),
        _ => None,
    }
}

/// The page item a value names, by its address.
fn item_of(ctx: &mut Context, value: &JsValue) -> Option<String> {
    match dom_ref_of(value, ctx)?.target {
        Target::Doc { address, .. } if address != "doc" => Some(address),
        _ => None,
    }
}

fn wrong_parameter(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
    wanted: &str,
) -> boa_engine::JsError {
    let received = super::received(ctx, value).unwrap_or_default();
    throw(
        ctx,
        "invalidParameter",
        class.name,
        member.name,
        &format!("{wanted}, but received {received}."),
    )
}

/// A method of the structure, of a document or of a page item.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let arg = args.get_or_undefined(0).clone();
    match (&r.target, resolver) {
        (Target::Doc { doc, address }, "xml-import") if address == "doc" => {
            import(ctx, *doc, None, class, member, &arg)
        }
        (Target::Doc { doc, address }, "xml-markup" | "xml-place") => {
            let (doc, address) = (*doc, address.clone());
            let Some((_, id)) = element_of(ctx, &arg) else {
                return Err(wrong_parameter(ctx, class, member, &arg, "XMLElement"));
            };
            let name = if resolver == "xml-markup" {
                "markupItem"
            } else {
                "placeXml"
            };
            let args = if resolver == "xml-markup" {
                vec![text(&address), text(&id)]
            } else {
                vec![text(&id), text(&address)]
            };
            place_error(ctx, doc, class, member, name, args)?;
            Ok(JsValue::undefined())
        }
        (Target::Xml(XmlTarget::Element { doc, id }), _) => {
            let (doc, id) = (*doc, id.clone());
            if row(ctx, doc, Some(&id))?.is_none() {
                return Err(invalid(ctx, class, member));
            }
            match resolver {
                "xml-place" => {
                    let Some(address) = item_of(ctx, &arg) else {
                        return Err(wrong_parameter(ctx, class, member, &arg, "PageItem"));
                    };
                    place_error(
                        ctx,
                        doc,
                        class,
                        member,
                        "placeXml",
                        vec![text(&id), text(&address)],
                    )?;
                    Ok(JsValue::undefined())
                }
                "xml-xpath" => xpath(ctx, doc, &id, class, member, &arg),
                "xml-import" => import(ctx, doc, Some(&id), class, member, &arg),
                "xml-untag" => {
                    edit(ctx, doc, class, member, "untagXmlElement", vec![text(&id)])?;
                    Ok(JsValue::undefined())
                }
                _ => {
                    edit(ctx, doc, class, member, "removeXmlElement", vec![text(&id)])?;
                    Ok(JsValue::undefined())
                }
            }
        }
        (Target::Xml(XmlTarget::Tag { doc, name }), _) => {
            let (doc, name) = (*doc, name.clone());
            edit(ctx, doc, class, member, "deleteXmlTag", vec![text(&name)])?;
            Ok(JsValue::undefined())
        }
        (Target::Xml(XmlTarget::Attribute { doc, element, name }), _) => {
            let (doc, args) = (*doc, vec![text(element), text(name), JsValue::null()]);
            edit(ctx, doc, class, member, "setXmlAttribute", args)?;
            Ok(JsValue::undefined())
        }
        _ => Err(invalid(ctx, class, member)),
    }
}

/// A placement's failure: a relative `href` has no folder to be read from
/// (InDesign's 49099); anything else as the host says it.
fn place_error(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    name: &str,
    args: Vec<JsValue>,
) -> JsResult<Value> {
    run(ctx, doc, name, args).map_err(|e| {
        let message = model::message(&e, ctx);
        let code = if message.contains("relative href") {
            "xmlHref"
        } else {
            "host"
        };
        throw(ctx, code, class.name, member.name, &message)
    })
}

/// The elements an XPath expression selects: InDesign answers elements
/// only (a text selects its element, an attribute nothing).
fn xpath(
    ctx: &mut Context,
    doc: u32,
    context: &str,
    class: &ClassDef,
    member: &MemberDef,
    expression: &JsValue,
) -> JsResult<JsValue> {
    let expr = expression.to_string(ctx)?.to_std_string_escaped();
    let hits = run(ctx, doc, "evaluateXPath", vec![text(&expr), text(context)]).map_err(|e| {
        let message = model::message(&e, ctx);
        if message.contains("is not supported") {
            super::unsupported(ctx, class.name, member.name, "xpath-subset", &message)
        } else {
            throw(ctx, "xpathExpression", class.name, member.name, "")
        }
    })?;
    let root = row(ctx, doc, None)?
        .and_then(|r| r["id"].as_str().map(str::to_string))
        .unwrap_or_default();
    let mut seen = Vec::new();
    for h in hits.as_array().into_iter().flatten() {
        if h.get("attribute").is_some() {
            continue;
        }
        if let Some(id) = h["element"].as_str() {
            if !seen.iter().any(|s: &String| s == id) {
                seen.push(id.to_string());
            }
        }
    }
    let mut out = Vec::with_capacity(seen.len());
    for id in seen {
        out.push(element(ctx, doc, &id, id == root)?);
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// `importXML(File)` on a document (into its root) or an element, as the
/// import preferences say.
fn import(
    ctx: &mut Context,
    doc: u32,
    under: Option<&str>,
    class: &ClassDef,
    member: &MemberDef,
    file: &JsValue,
) -> JsResult<JsValue> {
    let path = super::doc::path_or_error(ctx, class, member, file)?;
    for refused in [
        "createLinkToXML",
        "removeUnmatchedExisting",
        "allowTransform",
    ] {
        if super::preference_of(ctx, "XMLImportPreference", refused)?.to_boolean() {
            return Err(super::unsupported(
                ctx,
                "XMLImportPreference",
                refused,
                "xml-import-preference",
                "paged imports a file's content once, untransformed, and keeps what it does not name",
            ));
        }
    }
    let style = super::preference_of(ctx, "XMLImportPreference", "importStyle")?;
    let mode = match super::enum_arg(&style, "XMLImportStyles") {
        Some("APPEND_IMPORT") => "append",
        _ => "merge",
    };
    let repeat = super::preference_of(ctx, "XMLImportPreference", "repeatTextElements")?;
    let whitespace = super::preference_of(ctx, "XMLImportPreference", "ignoreWhitespace")?;
    let mut options = json!({
        "mode": mode,
        "cloneRepeats": repeat.to_boolean(),
        "ignoreWhitespace": whitespace.to_boolean(),
    });
    if let Some(id) = under {
        options["under"] = json!(id);
    }
    let options = model::json(ctx, &options);
    run(ctx, doc, "importXml", vec![text(path.as_str()), options]).map_err(|e| {
        let message = model::message(&e, ctx);
        let code = if message.contains("not well-formed") {
            "xmlMalformed"
        } else if message.contains("relative href") {
            "xmlHref"
        } else {
            "host"
        };
        throw(ctx, code, class.name, member.name, &message)
    })?;
    Ok(JsValue::undefined())
}

/// `add` on a collection of the structure: `xmlElements.add(tag,
/// contents)` (or `{markupTag, contents}`), `xmlTags.add(name, color)`,
/// `xmlAttributes.add(name, value)`.
pub(crate) fn add(ctx: &mut Context, c: &Coll, args: &[JsValue]) -> JsResult<JsValue> {
    let Source::Xml(s) = &c.source else {
        return Ok(JsValue::undefined());
    };
    let class = &crate::generated::CLASSES[c.class];
    let member = class
        .members
        .iter()
        .find(|m| m.name == "isValid")
        .expect("every class of the structure has isValid");
    let (a0, a1) = (
        args.get_or_undefined(0).clone(),
        args.get_or_undefined(1).clone(),
    );
    match s {
        XmlSource::Elements { doc, parent } => {
            let (tag_v, contents) = match a0.as_object() {
                Some(o) if dom_ref_of(&a0, ctx).is_none() => (
                    o.get(JsString::from("markupTag"), ctx)?,
                    o.get(JsString::from("contents"), ctx)?,
                ),
                // The second argument is `xmlContent`, the text or item to
                // tag: InDesign 20.0.1 gives a string there no contents.
                _ => (a0.clone(), JsValue::undefined()),
            };
            let name = tag_name(ctx, &tag_v)?;
            let parent_v = parent
                .as_deref()
                .filter(|p| !p.is_empty())
                .map_or_else(JsValue::null, text);
            let contents = if contents.is_undefined() {
                JsValue::undefined()
            } else {
                text(&contents.to_string(ctx)?.to_std_string_escaped())
            };
            let id = edit(
                ctx,
                *doc,
                class,
                member,
                "insertXmlElement",
                vec![parent_v, text(&name), contents],
            )?;
            let id = id.as_str().unwrap_or_default().to_string();
            let root = row_is_root(ctx, *doc, &id)?;
            element(ctx, *doc, &id, root)
        }
        XmlSource::Tags(doc) => {
            let name = a0.to_string(ctx)?.to_std_string_escaped();
            if tag_rows(ctx, *doc)?.iter().any(|t| t.0 == name) {
                return Err(throw(ctx, "xmlTagExists", class.name, "add", ""));
            }
            let color = match super::enum_arg(&a1, "UIColors") {
                Some(ui) => text(&tag_color(ui)),
                None => JsValue::undefined(),
            };
            let made = run(ctx, *doc, "createXmlTag", vec![text(&name), color])?;
            if made != Value::Bool(true) {
                return Err(throw(ctx, "xmlTagName", class.name, "add", ""));
            }
            tag(ctx, *doc, &name)
        }
        XmlSource::Attributes { doc, element } => {
            let name = a0.to_string(ctx)?.to_std_string_escaped();
            let value = a1.to_string(ctx)?.to_std_string_escaped();
            let args = vec![text(element), text(&name), text(&value)];
            edit(ctx, *doc, class, member, "setXmlAttribute", args)?;
            let t = XmlTarget::Attribute {
                doc: *doc,
                element: element.clone(),
                name: name.clone(),
            };
            object(
                ctx,
                "XMLAttribute",
                format!("{}[@name=\"{name}\"]", c.specifier),
                t,
            )
        }
    }
}

/// `exportFile(ExportFormat.XML, file)`: the structure from its root, as
/// the export preferences say.
pub(crate) fn export_file(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    to: &paged_host_api::VPath,
) -> JsResult<JsValue> {
    for refused in [
        "ruby",
        "allowTransform",
        "copyOriginalImages",
        "copyOptimizedImages",
        "copyFormattedImages",
    ] {
        if super::preference_of(ctx, "XMLExportPreference", refused)?.to_boolean() {
            return Err(super::unsupported(
                ctx,
                "XMLExportPreference",
                refused,
                "xml-export-preference",
                "paged writes the structure untransformed, its pictures as links",
            ));
        }
    }
    let encoding = super::preference_of(ctx, "XMLExportPreference", "fileEncoding")?;
    if super::enum_arg(&encoding, "XMLFileEncoding").is_some_and(|e| e != "UTF8") {
        return Err(super::unsupported(
            ctx,
            "XMLExportPreference",
            "fileEncoding",
            "xml-export-preference",
            "paged writes XML as UTF-8",
        ));
    }
    let refs = super::preference_of(ctx, "XMLExportPreference", "characterReferences")?;
    let options = model::json(ctx, &json!({ "characterReferences": refs.to_boolean() }));
    edit(
        ctx,
        doc,
        class,
        member,
        "exportXml",
        vec![text(to.as_str()), options],
    )?;
    Ok(JsValue::undefined())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_colours_take_indesign_names_and_back() {
        assert_eq!(ui_color("LightBlue"), "LIGHT_BLUE");
        assert_eq!(ui_color("Red"), "RED");
        assert_eq!(tag_color("LIGHT_BLUE"), "LightBlue");
        assert_eq!(tag_color("BRICK_RED"), "BrickRed");
    }
}
