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

use super::{dom_object, text_function, unsupported, DomRef, Target};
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
    Query { doc: u32, selector: String },
    /// InDesign's PDF presets paged maps.
    Presets,
    /// The instance's error list.
    ErrorList,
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
pub(crate) fn document_order(ctx: &mut Context) -> JsResult<Vec<u32>> {
    model::documents(ctx)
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

/// The items of `c`, now.
fn list(ctx: &mut Context, c: &Coll) -> JsResult<Vec<Target>> {
    Ok(match &c.source {
        Source::Documents => document_order(ctx)?
            .into_iter()
            .map(|doc| Target::Doc {
                doc,
                address: "doc".into(),
            })
            .collect(),
        Source::Model { doc, address, name } => model::items(ctx, *doc, address, name)?
            .into_iter()
            .map(|address| Target::Doc { doc: *doc, address })
            .collect(),
        Source::Query { doc, selector } => stacked(ctx, *doc, selector)?
            .into_iter()
            .map(|address| Target::Doc { doc: *doc, address })
            .collect(),
        Source::Presets => (0..super::export::PRESETS.len())
            .map(Target::Preset)
            .collect(),
        Source::ErrorList => (0..super::server::entries(ctx).len())
            .map(Target::ListError)
            .collect(),
    })
}

/// The item object of `c` named `how` (`[2]`, `[@id=5]`).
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
fn name_of(ctx: &mut Context, t: &Target, class: &str) -> JsResult<Option<String>> {
    Ok(match t {
        Target::Doc { doc, .. } if class == "Document" => {
            model::info(ctx, *doc)?["name"].as_str().map(str::to_string)
        }
        Target::Doc { doc, address } => {
            let path = match class {
                "Page" => "name",
                "TextFrame" => "itemName",
                _ => return Ok(None),
            };
            model::get(ctx, *doc, address, path, None)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
        }
        Target::Preset(i) => Some(super::export::PRESETS[*i].name.to_string()),
        _ => None,
    })
}

fn by_name(ctx: &mut Context, c: &Coll, name: &str) -> JsResult<JsValue> {
    let class = CLASSES[c.class].name;
    let how = format!("@name=\"{name}\"");
    if let Source::Presets = c.source {
        let target = super::export::preset_named(name).map_or(Target::Nothing, Target::Preset);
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
fn every(ctx: &mut Context, c: &Coll) -> JsResult<JsValue> {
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
const MEMBERS: &[&str] = &[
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
        // Adding items is Phase 2B's (page items, their kinds and units).
        "add" => {
            return Err(unsupported(
                ctx,
                class,
                "add",
                "collection-add",
                "adding items to a collection comes with Phase 2B",
            ))
        }
        _ => return Err(throw(ctx, "unknownMember", class, &name, "")),
    })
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
        _ => {}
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
