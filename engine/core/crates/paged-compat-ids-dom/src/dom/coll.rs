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

//! InDesign's collections (engine ADR 1327): `length`, an index (also
//! from the end), `item`, `itemByName`, `itemByID`, `firstItem`,
//! `lastItem`, `middleItem`, `count`, `everyItem`, `toSpecifier`. The items
//! are listed afresh on every access from paged: the open documents, a
//! collection of paged's object model, a selector's matches (page items in
//! InDesign's stacking order: each spread's front first), or the PDF
//! presets. An index past the end, or a name or id no item has, answers an
//! invalid object (reading it is InDesign's error 45), as InDesign does.
//!
//! `everyItem()` answers an object whose property reads are arrays of every
//! item's value, whose writes set every item (one undo step: the run's),
//! and whose methods run on every item.

use boa_engine::gc::{empty_trace, Finalize, Trace};
use boa_engine::object::builtins::{JsArray, JsProxyBuilder};
use boa_engine::object::{FunctionObjectBuilder, JsData};
use boa_engine::{Context, JsArgs, JsObject, JsResult, JsString, JsValue, NativeFunction};

use super::{dom_object, text_function, DomRef, Target, Unwrapped};
use crate::description::{Bind, MemberDef, MemberKind};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::model;
use crate::with_state;

/// A collection: the class of its items, its specifier, where its items
/// come from.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Coll {
    pub class: usize,
    pub specifier: String,
    pub source: Source,
}

impl Finalize for Coll {}
// SAFETY: indices and strings, no garbage-collected references.
unsafe impl Trace for Coll {
    empty_trace!();
}
impl JsData for Coll {}

/// Where a collection's items come from.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Source {
    /// The open documents.
    Documents,
    /// The collection `name` of paged's object model on an object.
    Model {
        doc: u32,
        address: String,
        name: &'static str,
    },
    /// What a selector matches in a document; page items in stacking order.
    Query {
        doc: u32,
        selector: String,
    },
    /// InDesign's PDF presets paged maps.
    Presets,
    /// The document presets (engine ADR 1359).
    DocPresets,
    /// The instance's error list.
    ErrorList,
    /// InDesign's preflight profiles paged maps (engine ADR 1354).
    PreflightProfiles,
    /// The run's preflight processes.
    PreflightProcesses,
    /// A document's links and fonts (engine ADR 1333).
    Links(u32),
    Fonts(u32),
    /// A collection of a document's XML structure (engine ADR 1358).
    Xml(super::xml::XmlSource),
    /// Objects of a document chosen once: a range (`itemByRange`), or the
    /// items of a collection of every item (`everyItem().pageItems`).
    Fixed {
        doc: u32,
        items: Vec<String>,
    },
    /// The text units of a story, a text frame or a text (engine ADR
    /// 1349), listed afresh each time.
    Text {
        doc: u32,
        owner: super::text::Owner,
        unit: super::text::Unit,
    },
    /// Objects chosen once (a range of text, a document's style groups).
    Targets(Vec<Target>),
    /// A page item's paths, or the points of its path `path` (engine ADR
    /// 1372).
    Paths {
        doc: u32,
        item: String,
        path: Option<usize>,
    },
    /// The graphic a frame shows, or none (engine ADR 1373).
    Graphics {
        doc: u32,
        item: String,
    },
}

/// Whether a class is a page item's (its own or a base's name is
/// `PageItem`).
pub(crate) fn is_page_item(class: usize) -> bool {
    let mut at = Some(&CLASSES[class]);
    while let Some(c) = at {
        if c.name == "PageItem" {
            return true;
        }
        at = c
            .extends
            .and_then(|base| CLASSES.iter().find(|x| x.name == base));
    }
    false
}

/// Page items in InDesign's order: spread by spread, each spread's front
/// first (paged lists them back to front, as IDML stores them).
fn front_first(ctx: &mut Context, doc: u32, found: Vec<String>) -> JsResult<Vec<String>> {
    if found.len() < 2 {
        return Ok(found);
    }
    let spreads = model::items(ctx, doc, "doc", "spreads")?;
    let mut on = Vec::with_capacity(spreads.len());
    for s in &spreads {
        on.push(model::query(ctx, doc, &format!("{s} frame"))?);
    }
    let mut keyed: Vec<(usize, std::cmp::Reverse<usize>, String)> = found
        .into_iter()
        .enumerate()
        .map(|(i, a)| {
            let spread = on
                .iter()
                .position(|items| items.contains(&a))
                .unwrap_or(usize::MAX);
            (spread, std::cmp::Reverse(i), a)
        })
        .collect();
    keyed.sort();
    Ok(keyed.into_iter().map(|(_, _, a)| a).collect())
}

/// `app.documents`.
pub(crate) fn documents() -> Coll {
    Coll {
        class: super::class_index("Document"),
        specifier: "/document".into(),
        source: Source::Documents,
    }
}

/// The open documents as InDesign lists those it opened without a window:
/// in the order they were opened.
/// `app.documents` in InDesign's order (InDesign 20.0.1): a document
/// opened or made with a window lists every open document newest first;
/// one opened without a window joins the end of the list.
pub(crate) fn document_order(ctx: &mut Context) -> JsResult<Vec<u32>> {
    let open = model::documents(ctx)?;
    let order = crate::with_state(ctx, |s| s.session.order.clone());
    let mut listed: Vec<u32> = order.into_iter().filter(|d| open.contains(d)).collect();
    listed.extend(
        open.into_iter()
            .filter(|d| !listed.contains(d))
            .collect::<Vec<_>>(),
    );
    Ok(listed)
}

/// Document `doc` opened or made with a window: it is active, and the
/// documents list newest first.
pub(crate) fn windowed(ctx: &mut Context, doc: u32) -> JsResult<()> {
    let mut open = model::documents(ctx)?;
    open.sort_unstable_by(|a, b| b.cmp(a));
    crate::with_state(ctx, |s| {
        s.session.active = Some(doc);
        s.session.order = open;
    });
    Ok(())
}

/// What `selector` matches in document `doc`, page items in InDesign's
/// order: spread by spread, each spread's front first (paged lists a
/// spread's items back to front, as IDML stores them).
pub(crate) fn stacked(ctx: &mut Context, doc: u32, selector: &str) -> JsResult<Vec<String>> {
    let mut found = model::query(ctx, doc, selector)?;
    if found.len() < 2 {
        return Ok(found);
    }
    if selector.starts_with("spread:") || selector.starts_with("page:") {
        found.reverse();
        return Ok(found);
    }
    front_first(ctx, doc, found)
}

/// The items of `c`, now.
pub(crate) fn list(ctx: &mut Context, c: &Coll) -> JsResult<Vec<Target>> {
    Ok(match &c.source {
        Source::Documents => document_order(ctx)?
            .into_iter()
            .map(|doc| Target::Doc {
                doc,
                address: "doc".into(),
            })
            .collect(),
        Source::Model { doc, address, name } => {
            let mut found = model::items(ctx, *doc, address, name)?;
            // A model collection of page items, in InDesign's order.
            if is_page_item(c.class) {
                found = if address.starts_with("page:") || address.starts_with("group:") {
                    found.into_iter().rev().collect()
                } else {
                    front_first(ctx, *doc, found)?
                };
                if CLASSES[c.class].name == "PageItem" {
                    found.sort_by_key(|a| kind_rank(a));
                }
            }
            found
                .into_iter()
                .map(|address| Target::Doc { doc: *doc, address })
                .collect()
        }
        Source::Fixed { doc, items } => items
            .iter()
            .map(|address| Target::Doc {
                doc: *doc,
                address: address.clone(),
            })
            .collect(),
        Source::Query { doc, selector } => {
            let mut found = stacked(ctx, *doc, selector)?;
            if CLASSES[c.class].name == "PageItem" {
                found.sort_by_key(|a| kind_rank(a));
            }
            found
                .into_iter()
                .map(|address| Target::Doc { doc: *doc, address })
                .collect()
        }
        Source::Text { doc, owner, unit } => super::text::list(ctx, *doc, owner, *unit)?,
        Source::Targets(items) => items.clone(),
        Source::Presets => (0..super::presets::count(ctx))
            .map(Target::Preset)
            .collect(),
        Source::DocPresets => super::setup::targets(ctx),
        Source::ErrorList => (0..super::server::entries(ctx).len())
            .map(Target::ListError)
            .collect(),
        Source::PreflightProfiles | Source::PreflightProcesses => {
            super::jobs::list(ctx, &c.source).unwrap_or_default()
        }
        Source::Links(doc) => super::links::link_targets(ctx, *doc)?,
        Source::Fonts(doc) => super::links::font_targets(ctx, *doc)?,
        Source::Xml(s) => super::xml::targets(ctx, s)?,
        Source::Paths { doc, item, path } => super::paths::targets(ctx, *doc, item, *path)?,
        Source::Graphics { doc, item } => super::graphics::targets(ctx, *doc, item)?,
    })
}

/// The item object of `c` named `how` (`[2]`, `[@id=5]`), of the
/// collection's class (a page item of `pageItems` is a `PageItem`, as
/// InDesign answers it; `getElements` gives its own class).
fn item_object(ctx: &mut Context, c: &Coll, how: &str, target: Target) -> JsResult<JsValue> {
    Ok(dom_object(
        ctx,
        DomRef {
            class: c.class,
            specifier: format!("{}[{how}]", c.specifier),
            target,
        },
    )?
    .into())
}

/// The rank of a page item's kind in InDesign's `pageItems`: groups, ovals,
/// rectangles, graphic lines, polygons, text frames (observed, InDesign
/// 20.0.1), each kind front first.
fn kind_rank(address: &str) -> usize {
    match address.split(':').next().unwrap_or("") {
        "group" => 0,
        "oval" => 1,
        "rectangle" => 2,
        "graphicLine" => 3,
        "polygon" => 4,
        "textFrame" => 5,
        _ => 6,
    }
}

/// Every page item of a page, a spread, a group, a layer or a master as
/// InDesign's `allPageItems` lists them: front first, each group followed
/// by its members (front first).
pub(crate) fn front_first_tree(
    ctx: &mut Context,
    doc: u32,
    items: Vec<String>,
) -> JsResult<Vec<String>> {
    let ordered = front_first(ctx, doc, items)?;
    let mut parent = std::collections::BTreeMap::new();
    for a in &ordered {
        let g = model::get(ctx, doc, a, "group", None)
            .ok()
            .and_then(|v| model::address_of(&v))
            .filter(|g| ordered.contains(g));
        parent.insert(a.clone(), g);
    }
    fn walk(
        at: Option<&String>,
        ordered: &[String],
        parent: &std::collections::BTreeMap<String, Option<String>>,
        out: &mut Vec<String>,
    ) {
        for a in ordered {
            if parent.get(a).and_then(Option::as_ref) == at {
                out.push(a.clone());
                walk(Some(a), ordered, parent, out);
            }
        }
    }
    let mut out = Vec::with_capacity(ordered.len());
    walk(None, &ordered, &parent, &mut out);
    Ok(out)
}

/// The item at `i` (from the end when negative), or an invalid object.
fn by_index(ctx: &mut Context, c: &Coll, i: i64) -> JsResult<JsValue> {
    let items = list(ctx, c)?;
    let at = if i < 0 { items.len() as i64 + i } else { i };
    let target = usize::try_from(at)
        .ok()
        .and_then(|at| items.get(at).cloned())
        .unwrap_or(Target::Nothing);
    item_object(ctx, c, &i.to_string(), target)
}

/// The name of an item, where its class has one.
pub(crate) fn name_of(ctx: &mut Context, t: &Target, class: &str) -> JsResult<Option<String>> {
    Ok(match t {
        Target::Doc { doc, .. } if class == "Document" => {
            model::info(ctx, *doc)?["name"].as_str().map(str::to_string)
        }
        Target::Doc { doc, address } => {
            let path = match class {
                "Page" | "MasterSpread" | "Swatch" | "Color" | "ObjectStyle" | "ParagraphStyle"
                | "CharacterStyle" => "name",
                "TextFrame" | "Rectangle" | "Oval" | "Polygon" | "GraphicLine" | "Group"
                | "PageItem" => "itemName",
                "Layer" => "layerName",
                _ => return Ok(None),
            };
            model::get(ctx, *doc, address, path, None)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
        }
        Target::Preset(i) => super::presets::name(ctx, *i),
        Target::DocPreset(id) => super::setup::name(ctx, *id),
        Target::Xml(x) => super::xml::name_of(ctx, x)?,
        Target::Profile(i) => Some(super::jobs::PROFILES[*i].0.to_string()),
        _ => None,
    })
}

fn by_name(ctx: &mut Context, c: &Coll, name: &str) -> JsResult<JsValue> {
    let class = CLASSES[c.class].name;
    let how = format!("@name=\"{name}\"");
    if let Source::Presets = c.source {
        let target = super::presets::named(ctx, name).map_or(Target::Nothing, Target::Preset);
        return item_object(ctx, c, &how, target);
    }
    if let Source::DocPresets = c.source {
        let target = super::setup::named(ctx, name).map_or(Target::Nothing, Target::DocPreset);
        return item_object(ctx, c, &how, target);
    }
    if let Source::PreflightProfiles = c.source {
        let target = super::jobs::profile_named(name).map_or(Target::Nothing, Target::Profile);
        return item_object(ctx, c, &how, target);
    }
    for t in list(ctx, c)? {
        if name_of(ctx, &t, class)?.as_deref() == Some(name) {
            return item_object(ctx, c, &how, t);
        }
    }
    item_object(ctx, c, &how, Target::Nothing)
}

fn by_id(ctx: &mut Context, c: &Coll, id: f64) -> JsResult<JsValue> {
    let how = format!("@id={id}");
    for t in list(ctx, c)? {
        if let Target::Doc { doc, address } = &t {
            if super::doc::object_id(ctx, *doc, address) as f64 == id {
                return item_object(ctx, c, &how, t);
            }
        }
    }
    item_object(ctx, c, &how, Target::Nothing)
}

fn by_location(ctx: &mut Context, c: &Coll, location: &str) -> JsResult<JsValue> {
    let items = list(ctx, c)?;
    let at = match location {
        "first" => Some(0),
        "last" => items.len().checked_sub(1),
        _ => (!items.is_empty()).then(|| (items.len() - 1) / 2),
    };
    let target = at
        .and_then(|i| items.get(i).cloned())
        .unwrap_or(Target::Nothing);
    item_object(ctx, c, &format!("@location={location}"), target)
}

/// `everyItem()`.
pub(crate) fn every(ctx: &mut Context, c: &Coll) -> JsResult<JsValue> {
    Ok(dom_object(
        ctx,
        DomRef {
            class: c.class,
            specifier: c.specifier.clone(),
            target: Target::Every(Box::new(c.clone())),
        },
    )?
    .into())
}

/// The collection object `c`, one per specifier and source.
pub(crate) fn collection(ctx: &mut Context, c: Coll) -> JsResult<JsValue> {
    super::ensure_symbol(ctx);
    let key = format!("coll\u{1}{}\u{1}{:?}", c.specifier, c.source);
    if let Some(obj) = with_state(ctx, |s| s.dom.objects.get(&key).cloned()) {
        return Ok(obj.into());
    }
    let target = JsObject::from_proto_and_data(None, c);
    let proxy: JsObject = JsProxyBuilder::new(target)
        .get(coll_get)
        .set(coll_set)
        .has(coll_has)
        .build(ctx)?
        .into();
    with_state(ctx, |s| s.dom.objects.insert(key, proxy.clone()));
    Ok(proxy.into())
}

fn coll_of(args: &[JsValue]) -> Option<Coll> {
    let target = args.get_or_undefined(0).as_object()?;
    let c = target.downcast_ref::<Coll>()?.clone();
    Some(c)
}

/// The collection protocol's members.
pub const MEMBERS: &[&str] = &[
    "length",
    "count",
    "item",
    "itemByName",
    "itemByID",
    "firstItem",
    "lastItem",
    "middleItem",
    "everyItem",
    "toSpecifier",
    "isValid",
    "add",
    "itemByRange",
    "getElements",
];

fn index_key(name: &str) -> Option<i64> {
    let digits = name.strip_prefix('-').unwrap_or(name);
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    name.parse().ok()
}

fn coll_has(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let key = args.get_or_undefined(1);
    if key.is_symbol() || coll_of(args).is_none() {
        return Ok(false.into());
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    Ok((MEMBERS.contains(&name.as_str()) || index_key(&name).is_some()).into())
}

fn coll_set(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(c) = coll_of(args) else {
        return Ok(false.into());
    };
    let name = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let class = CLASSES[c.class].collection.unwrap_or("");
    Err(throw(ctx, "readOnlyProperty", class, &name, ""))
}

/// A method of the collection protocol.
fn coll_method(
    ctx: &mut Context,
    c: Coll,
    name: &'static str,
    f: fn(&mut Context, &Coll, &[JsValue]) -> JsResult<JsValue>,
) -> JsValue {
    let native = NativeFunction::from_copy_closure_with_captures(
        move |_, args, c: &Coll, ctx| f(ctx, c, args),
        c,
    );
    FunctionObjectBuilder::new(ctx.realm(), native)
        .name(JsString::from(name))
        .length(1)
        .build()
        .into()
}

fn coll_get(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(c) = coll_of(args) else {
        return Ok(JsValue::undefined());
    };
    let key = args.get_or_undefined(1);
    if let Some(symbol) = key.as_symbol() {
        let private = with_state(ctx, |s| s.dom.symbol.clone());
        return Ok(if private.as_ref() == Some(&symbol) {
            args.get_or_undefined(0).clone()
        } else {
            JsValue::undefined()
        });
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    if let Some(i) = index_key(&name) {
        return by_index(ctx, &c, i);
    }
    let class = CLASSES[c.class].collection.unwrap_or("");
    Ok(match name.as_str() {
        "length" => JsValue::from(list(ctx, &c)?.len() as u32),
        "isValid" => JsValue::from(true),
        "toString" => text_function(ctx, "toString", class),
        "toSource" => text_function(ctx, "toSource", class),
        "valueOf" => JsValue::undefined(),
        "count" => coll_method(ctx, c, "count", |ctx, c, _| {
            Ok(JsValue::from(list(ctx, c)?.len() as u32))
        }),
        "item" => coll_method(ctx, c, "item", |ctx, c, args| {
            let key = args.get_or_undefined(0);
            match key.as_number() {
                Some(n) => by_index(ctx, c, n as i64),
                None => {
                    let name = key.to_string(ctx)?.to_std_string_escaped();
                    by_name(ctx, c, &name)
                }
            }
        }),
        "itemByName" => coll_method(ctx, c, "itemByName", |ctx, c, args| {
            let name = args
                .get_or_undefined(0)
                .to_string(ctx)?
                .to_std_string_escaped();
            by_name(ctx, c, &name)
        }),
        "itemByID" => coll_method(ctx, c, "itemByID", |ctx, c, args| {
            let id = args.get_or_undefined(0).to_number(ctx)?;
            by_id(ctx, c, id)
        }),
        "firstItem" => coll_method(ctx, c, "firstItem", |ctx, c, _| {
            by_location(ctx, c, "first")
        }),
        "lastItem" => coll_method(ctx, c, "lastItem", |ctx, c, _| by_location(ctx, c, "last")),
        "middleItem" => coll_method(ctx, c, "middleItem", |ctx, c, _| {
            by_location(ctx, c, "middle")
        }),
        "everyItem" => coll_method(ctx, c, "everyItem", |ctx, c, _| every(ctx, c)),
        "toSpecifier" => coll_method(ctx, c, "toSpecifier", |_, c, _| {
            Ok(JsString::from(c.specifier.as_str()).into())
        }),
        // A new item, made by paged's model (engine ADR 1340).
        "add" => coll_method(ctx, c, "add", |ctx, c, args| match c.source {
            // Engine ADR 1358 — an element, a tag, an attribute.
            Source::Xml(_) => super::xml::add(ctx, c, args),
            // Engine ADR 1372 — a contour or a point.
            Source::Paths { .. } => super::paths::add(ctx, c, args),
            // A graphic is placed, not added (engine ADR 1373).
            Source::Graphics { .. } => Err(throw(ctx, "unknownMember", "Graphics", "add", "")),
            _ => super::items::collection_add(ctx, c, args),
        }),
        "itemByRange" => coll_method(ctx, c, "itemByRange", |ctx, c, args| {
            if let Source::Text { .. } = c.source {
                return super::text::item_by_range(ctx, c, args);
            }
            super::items::range(ctx, c, args)
        }),
        // The items, each by its id.
        "getElements" => coll_method(ctx, c, "getElements", |ctx, c, _| elements(ctx, c)),
        _ => return Err(throw(ctx, "unknownMember", class, &name, "")),
    })
}

/// The items of `c`, each as the object its id names (InDesign's
/// `getElements`).
fn elements(ctx: &mut Context, c: &Coll) -> JsResult<JsValue> {
    let mut out = Vec::new();
    let range = matches!(c.source, Source::Targets(_));
    for t in list(ctx, c)? {
        match t {
            Target::Doc { doc, address } => out.push(super::doc::reference(ctx, doc, &address)?),
            // A range of text is one text.
            Target::Text {
                doc,
                story,
                start,
                end,
            } if range => {
                let at = super::text::story_specifier(ctx, doc, &story);
                let spec = format!("{at}/text[{start}]");
                out.push(super::text::object(
                    ctx,
                    doc,
                    &story,
                    (start, end),
                    "Text",
                    spec,
                )?);
            }
            other => {
                let i = out.len();
                out.push(item_object(ctx, c, &i.to_string(), other)?);
            }
        }
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// Every item of `c` as an object.
fn item_objects(ctx: &mut Context, c: &Coll) -> JsResult<Vec<JsObject>> {
    let items = list(ctx, c)?;
    let mut out = Vec::with_capacity(items.len());
    for (i, t) in items.into_iter().enumerate() {
        let obj = item_object(ctx, c, &i.to_string(), t)?;
        out.push(obj.as_object().expect("an item object"));
    }
    Ok(out)
}

/// A member of `everyItem()`: a property as the array of every item's
/// value, a method as a function that calls it on every item.
pub(crate) fn every_get(
    ctx: &mut Context,
    c: &Coll,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    match member.bind {
        Bind::Native {
            resolver: "to-specifier",
        } => {
            return Ok(coll_method(ctx, c.clone(), "toSpecifier", |_, c, _| {
                Ok(JsString::from(c.specifier.as_str()).into())
            }))
        }
        Bind::Native {
            resolver: "is-valid",
        } => return Ok(JsValue::from(true)),
        Bind::Native {
            resolver: "get-elements",
        } => {
            return Ok(coll_method(ctx, c.clone(), "getElements", |ctx, c, _| {
                elements(ctx, c)
            }))
        }
        _ => {}
    }
    // A collection of every item: one collection of all their items
    // (`everyItem().pageItems.everyItem().id` is one flat array).
    if let Some(item) = crate::generated::CLASSES
        .iter()
        .position(|k| k.collection == Some(member.ty))
    {
        let mut doc = 0;
        let mut all = Vec::new();
        for obj in item_objects(ctx, c)? {
            let v = obj.get(JsString::from(member.name), ctx)?;
            let Some(o) = v.as_object() else { continue };
            let Some(Unwrapped::Collection(inner)) = super::unwrap(&o, ctx) else {
                continue;
            };
            for t in list(ctx, &inner)? {
                if let Target::Doc { doc: d, address } = t {
                    doc = d;
                    all.push(address);
                }
            }
        }
        return collection(
            ctx,
            Coll {
                class: item,
                specifier: format!("{}/{}", c.specifier, CLASSES[item].specifier),
                source: Source::Fixed { doc, items: all },
            },
        );
    }
    if member.kind == MemberKind::Method {
        let native = NativeFunction::from_copy_closure_with_captures(
            move |_, args, c: &Coll, ctx| {
                let mut out = Vec::new();
                for obj in item_objects(ctx, c)? {
                    let f = obj.get(JsString::from(member.name), ctx)?;
                    let f = f.as_callable().ok_or_else(|| {
                        boa_engine::JsNativeError::typ().with_message("not a method")
                    })?;
                    out.push(f.call(&obj.clone().into(), args, ctx)?);
                }
                Ok(JsArray::from_iter(out, ctx).into())
            },
            c.clone(),
        );
        return Ok(FunctionObjectBuilder::new(ctx.realm(), native)
            .name(JsString::from(member.name))
            .build()
            .into());
    }
    let mut out = Vec::new();
    for obj in item_objects(ctx, c)? {
        out.push(obj.get(JsString::from(member.name), ctx)?);
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// A write to `everyItem()`: every item's.
pub(crate) fn every_set(
    ctx: &mut Context,
    c: &Coll,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    for obj in item_objects(ctx, c)? {
        obj.set(JsString::from(member.name), value.clone(), true, ctx)?;
    }
    Ok(())
}
