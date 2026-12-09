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

//! The object model's objects in a run: a proxy per object whose traps
//! dispatch every member through the description's tables, the
//! collections, and the enumeration values. A member the description does
//! not know throws `unknownMember`; an unsupported one `unsupported`
//! (counted) — nothing is silent.
//!
//! An object names its target: one of the adapter's own objects (the
//! application, its preferences), a paged object (a document and an
//! address in it, engine ADR 1327), a preset, every item of a collection,
//! or nothing (an index past the end). Members of paged objects reach
//! paged's own object model through [`crate::model`] (`doc.rs`); a
//! collection lists its items afresh on every access (`coll.rs`).

mod coll;
mod convert;
mod doc;
pub(crate) mod export;
mod find;
mod footnotes;
mod graphics;
mod grep;
mod images;
mod items;
mod joboptions;
mod jobs;
mod layout;
mod links;
mod paths;
pub(crate) mod presets;
mod scales;
mod scripts;
mod server;
pub(crate) mod setup;
mod tables;
mod text;
mod transparency;
mod ucf;
mod xml;

pub(crate) use jobs::Preflight;

use std::collections::BTreeMap;

use boa_engine::gc::{empty_trace, Finalize, Trace};
use boa_engine::object::builtins::{JsArray, JsProxy, JsProxyBuilder};
use boa_engine::object::{FunctionObjectBuilder, JsData, ObjectInitializer};
use boa_engine::property::Attribute;
use boa_engine::{
    js_string, Context, JsArgs, JsError, JsObject, JsResult, JsString, JsSymbol, JsValue,
    NativeFunction,
};

use crate::description::{Access, Bind, ClassDef, EnumDef, MemberDef, MemberKind};
use crate::error::throw;
use crate::generated::{CLASSES, ENUMS};
use crate::with_state;

pub(crate) use coll::Coll;
/// The collection protocol's members (`length`, `item`, `everyItem`, …).
pub use coll::MEMBERS as COLLECTION_MEMBERS;

/// A value the adapter keeps for the session (a preference).
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Stored {
    Json(serde_json::Value),
    /// An enumeration value, by its indices in [`ENUMS`].
    Enum {
        e: usize,
        v: usize,
    },
    /// An object of the model (a style a find looks for).
    Object(DomRef),
}

/// The run's objects: the private key that unwraps a proxy, and one object
/// per enumeration value and per object reference, so `===` holds between
/// two reads of the same one.
#[derive(Default)]
pub(crate) struct Registry {
    symbol: Option<JsSymbol>,
    enum_proto: Option<JsObject>,
    enums: BTreeMap<(usize, usize), JsObject>,
    objects: BTreeMap<String, JsObject>,
}

/// The data of an enumeration value's object.
#[derive(Debug, Clone, Copy)]
struct EnumRef {
    e: usize,
    v: usize,
}

impl Finalize for EnumRef {}
// SAFETY: two indices, no garbage-collected references.
unsafe impl Trace for EnumRef {
    empty_trace!();
}
impl JsData for EnumRef {}

/// What an object of the model names.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Target {
    /// One of the adapter's own objects (the application, its
    /// preferences, its script arguments).
    Own,
    /// A paged object: document `doc` (its handle) and the address of the
    /// object in it (`doc` for the document itself).
    Doc { doc: u32, address: String },
    /// A PDF export preset, by its index in [`export::PRESETS`].
    Preset(usize),
    /// A text of a story (engine ADR 1349): InDesign's characters
    /// `[start, end)` of story `story` (its own id), every paragraph mark
    /// one character.
    Text {
        doc: u32,
        story: String,
        start: u32,
        end: u32,
    },
    /// Every item of a collection (`everyItem()`).
    Every(Box<Coll>),
    /// An error of the instance's error list, by its position.
    ListError(usize),
    /// A preflight profile, by its index in [`jobs::PROFILES`].
    Profile(usize),
    /// A preflight process of the run, by its index.
    Process(usize),
    /// A link of document `doc`, by paged's link id (its frame's address;
    /// engine ADR 1333).
    Link { doc: u32, id: String },
    /// A font of document `doc`, by its row in paged's font report.
    Font { doc: u32, index: usize },
    /// A document preset, by its id (engine ADR 1359).
    DocPreset(u32),
    /// An element, a tag or an attribute of a document's XML structure
    /// (engine ADR 1358).
    Xml(xml::XmlTarget),
    /// A contour of page item `item`'s path, or its point `point` (engine
    /// ADR 1372).
    Path {
        doc: u32,
        item: String,
        path: usize,
        point: Option<usize>,
    },
    /// The graphic frame `item` shows (engine ADR 1373): its picture, by
    /// paged's link of the frame.
    Graphic { doc: u32, item: String },
    /// Nothing: an index past a collection's end, a name no item has.
    Nothing,
}

impl Target {
    fn key(&self) -> String {
        match self {
            Target::Own => String::new(),
            Target::Doc { doc, address } => format!("{doc}:{address}"),
            Target::Text {
                doc,
                story,
                start,
                end,
            } => format!("text:{doc}:{story}@{start}..{end}"),
            Target::Preset(i) => format!("preset:{i}"),
            Target::Every(c) => format!("every:{}", c.specifier),
            Target::ListError(i) => format!("error:{i}"),
            Target::Profile(i) => format!("profile:{i}"),
            Target::Process(i) => format!("process:{i}"),
            Target::Link { doc, id } => format!("link:{doc}:{id}"),
            Target::Font { doc, index } => format!("font:{doc}:{index}"),
            Target::DocPreset(id) => format!("document-preset:{id}"),
            Target::Xml(t) => t.key(),
            Target::Path {
                doc,
                item,
                path,
                point,
            } => format!("path:{doc}:{item}:{path}:{point:?}"),
            Target::Graphic { doc, item } => format!("graphic:{doc}:{item}"),
            Target::Nothing => "nothing".into(),
        }
    }
}

/// The data behind an object's proxy.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DomRef {
    pub class: usize,
    /// The object's specifier as InDesign writes it for the way the object
    /// was reached (an index, an id, a name).
    pub specifier: String,
    pub target: Target,
}

impl Finalize for DomRef {}
// SAFETY: indices and strings, no garbage-collected references.
unsafe impl Trace for DomRef {
    empty_trace!();
}
impl JsData for DomRef {}

pub(crate) fn class_index(name: &str) -> usize {
    CLASSES
        .iter()
        .position(|c| c.name == name)
        .unwrap_or_else(|| panic!("the description has a class {name}"))
}

/// The member `name` of class `class`, inherited ones included.
pub(crate) fn find_member(class: usize, name: &str) -> Option<&'static MemberDef> {
    let mut at = Some(&CLASSES[class]);
    while let Some(c) = at {
        if let Some(m) = c.members.iter().find(|m| m.name == name) {
            return Some(m);
        }
        at = c
            .extends
            .and_then(|base| CLASSES.iter().find(|c| c.name == base));
    }
    None
}

fn enum_value_of(this: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    let e = this
        .as_object()
        .and_then(|o| o.downcast_ref::<EnumRef>().map(|r| *r));
    Ok(match e {
        Some(EnumRef { e, v }) => JsValue::from(ENUMS[e].values[v].value as f64),
        None => JsValue::undefined(),
    })
}

fn enum_to_string(this: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    let e = this
        .as_object()
        .and_then(|o| o.downcast_ref::<EnumRef>().map(|r| *r));
    Ok(match e {
        Some(EnumRef { e, v }) => JsString::from(ENUMS[e].values[v].name).into(),
        None => JsValue::undefined(),
    })
}

/// The object of enumeration value `(e, v)`.
pub(crate) fn enum_object(ctx: &mut Context, e: usize, v: usize) -> JsObject {
    if let Some(obj) = with_state(ctx, |s| s.dom.enums.get(&(e, v)).cloned()) {
        return obj;
    }
    let proto = with_state(ctx, |s| s.dom.enum_proto.clone()).unwrap_or_else(|| {
        let proto = ObjectInitializer::new(ctx)
            .function(
                NativeFunction::from_fn_ptr(enum_value_of),
                js_string!("valueOf"),
                0,
            )
            .function(
                NativeFunction::from_fn_ptr(enum_to_string),
                js_string!("toString"),
                0,
            )
            .build();
        with_state(ctx, |s| s.dom.enum_proto = Some(proto.clone()));
        proto
    });
    let obj = JsObject::from_proto_and_data(Some(proto), EnumRef { e, v });
    with_state(ctx, |s| s.dom.enums.insert((e, v), obj.clone()));
    obj
}

/// The enumeration value `Enum.NAME`.
pub(crate) fn enum_named(ctx: &mut Context, e: &str, v: &str) -> Option<JsObject> {
    let ei = ENUMS.iter().position(|x| x.name == e)?;
    let vi = ENUMS[ei].values.iter().position(|x| x.name == v)?;
    Some(enum_object(ctx, ei, vi))
}

/// The enumeration value an object is: its enumeration's name, its name,
/// its number.
pub(crate) fn enum_of(obj: &JsObject) -> Option<(&'static str, &'static str, i64)> {
    let r = *obj.downcast_ref::<EnumRef>()?;
    let e: &EnumDef = &ENUMS[r.e];
    let v = &e.values[r.v];
    Some((e.name, v.name, v.value))
}

/// The enumeration value a script passed: the object, or its number.
pub(crate) fn enum_arg(value: &JsValue, e: &str) -> Option<&'static str> {
    let def = ENUMS.iter().find(|x| x.name == e)?;
    if let Some(o) = value.as_object() {
        if let Some((name, v, _)) = enum_of(&o) {
            return (name == e).then_some(v);
        }
    }
    let n = value.as_number()?;
    def.values
        .iter()
        .find(|x| x.value as f64 == n)
        .map(|x| x.name)
}

/// The proxy behind a value: the object or the collection it is.
pub(crate) enum Unwrapped {
    Object(DomRef),
    Collection(Coll),
}

pub(crate) fn unwrap(obj: &JsObject, ctx: &mut Context) -> Option<Unwrapped> {
    JsProxy::from_object(obj.clone()).ok()?;
    let symbol = with_state(ctx, |s| s.dom.symbol.clone())?;
    let target = obj.get(symbol, ctx).ok()?;
    let target = target.as_object()?;
    if let Some(r) = target.downcast_ref::<DomRef>() {
        return Some(Unwrapped::Object(r.clone()));
    }
    target
        .downcast_ref::<Coll>()
        .map(|c| Unwrapped::Collection(c.clone()))
}

/// The object of the model a value is.
pub(crate) fn dom_ref_of(value: &JsValue, ctx: &mut Context) -> Option<DomRef> {
    match unwrap(&value.as_object()?, ctx)? {
        Unwrapped::Object(r) => Some(r),
        Unwrapped::Collection(_) => None,
    }
}

/// The class and specifier of an object or a collection of the model.
pub(crate) fn object_of(obj: &JsObject, ctx: &mut Context) -> Option<(String, String)> {
    Some(match unwrap(obj, ctx)? {
        Unwrapped::Object(r) => (CLASSES[r.class].name.to_string(), r.specifier),
        Unwrapped::Collection(c) => (
            CLASSES[c.class].collection.unwrap_or("").to_string(),
            c.specifier,
        ),
    })
}

/// The object `r` names, one per specifier and target.
pub(crate) fn dom_object(ctx: &mut Context, r: DomRef) -> JsResult<JsObject> {
    ensure_symbol(ctx);
    let key = format!("{}\u{1}{}", r.specifier, r.target.key());
    if let Some(obj) = with_state(ctx, |s| s.dom.objects.get(&key).cloned()) {
        return Ok(obj);
    }
    let target = JsObject::from_proto_and_data(None, r);
    let proxy: JsObject = JsProxyBuilder::new(target)
        .get(dom_get)
        .set(dom_set)
        .has(dom_has)
        .build(ctx)?
        .into();
    with_state(ctx, |s| s.dom.objects.insert(key, proxy.clone()));
    Ok(proxy)
}

/// The adapter's object of class `name` (it has one, at its specifier).
pub(crate) fn own_object(ctx: &mut Context, name: &str) -> JsResult<JsValue> {
    let class = class_index(name);
    Ok(dom_object(
        ctx,
        DomRef {
            class,
            specifier: CLASSES[class].specifier.to_string(),
            target: Target::Own,
        },
    )?
    .into())
}

/// The application object.
pub(crate) fn app(ctx: &mut Context) -> JsResult<JsValue> {
    own_object(ctx, "Application")
}

pub(crate) fn ensure_symbol(ctx: &mut Context) {
    with_state(ctx, |s| {
        if s.dom.symbol.is_none() {
            s.dom.symbol = JsSymbol::new(Some(js_string!("paged.ids.object")));
        }
    });
}

/// The object holding enumeration `e`'s values (`SaveOptions`): each
/// value under its name, enumerable, and under its script alias
/// (`SaveOptions.no`, engine ADR 1370), not enumerated, as InDesign's
/// `reflect.properties` leaves the aliases out.
pub(crate) fn enumeration(ctx: &mut Context, e: usize) -> JsObject {
    let values: Vec<(&'static str, &'static str, JsObject)> = (0..ENUMS[e].values.len())
        .map(|v| {
            let def = &ENUMS[e].values[v];
            (def.name, def.alias, enum_object(ctx, e, v))
        })
        .collect();
    let mut init = ObjectInitializer::new(ctx);
    for (name, alias, obj) in values {
        if alias != name {
            init.property(js_string!(alias), obj.clone(), Attribute::empty());
        }
        init.property(js_string!(name), obj, Attribute::ENUMERABLE);
    }
    init.build()
}

/// `app` and the enumerations as globals (ExtendScript).
pub(crate) fn install_globals(ctx: &mut Context) -> JsResult<()> {
    let app = app(ctx)?;
    ctx.register_global_property(js_string!("app"), app, Attribute::empty())?;
    for (e, def) in ENUMS.iter().enumerate() {
        let obj = enumeration(ctx, e);
        ctx.register_global_property(js_string!(def.name), obj, Attribute::empty())?;
    }
    Ok(())
}

fn target_ref(args: &[JsValue]) -> Option<DomRef> {
    let target = args.get_or_undefined(0).as_object()?;
    let r = target.downcast_ref::<DomRef>()?.clone();
    Some(r)
}

pub(crate) fn text_function(ctx: &mut Context, name: &'static str, text: &str) -> JsValue {
    let text = JsString::from(format!("[object {text}]"));
    let f = NativeFunction::from_copy_closure_with_captures(
        |_, _, text: &JsString, _| Ok(text.clone().into()),
        text,
    );
    FunctionObjectBuilder::new(ctx.realm(), f)
        .name(JsString::from(name))
        .length(0)
        .build()
        .into()
}

fn dom_has(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(r) = target_ref(args) else {
        return Ok(false.into());
    };
    let key = args.get_or_undefined(1);
    if key.is_symbol() {
        return Ok(false.into());
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    Ok((find_member(r.class, &name).is_some() || name == "toString").into())
}

fn dom_get(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(r) = target_ref(args) else {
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
    let def = &CLASSES[r.class];
    match name.as_str() {
        "toString" | "toSource" => {
            return Ok(text_function(
                ctx,
                if name == "toString" {
                    "toString"
                } else {
                    "toSource"
                },
                def.name,
            ))
        }
        // `valueOf` stays the object's own (ToPrimitive falls back to
        // `toString`).
        "valueOf" => return Ok(JsValue::undefined()),
        // `item.constructor.name` is the class's name, as scripts test it.
        "constructor" => return Ok(text_function(ctx, def.name, def.name)),
        "reflect" => return reflect(ctx, def),
        _ => {}
    }
    let Some(member) = find_member(r.class, &name) else {
        return Err(throw(ctx, "unknownMember", def.name, &name, ""));
    };
    if let Target::Every(coll) = &r.target {
        return coll::every_get(ctx, coll, member);
    }
    match member.kind {
        MemberKind::Method => Ok(method(ctx, r, member)),
        MemberKind::Property => get_property(ctx, &r, def, member),
    }
}

/// `object.reflect` (engine ADR 1371): the class's name and its members as
/// the description has them, built by the prelude's `Reflection`.
fn reflect(ctx: &mut Context, def: &ClassDef) -> JsResult<JsValue> {
    let data_type = |ty: &str| {
        let first = ty.split('|').next().unwrap_or_default();
        match first.strip_prefix("enum:") {
            Some(e) => e.to_string(),
            None if first == "bool" => "boolean".to_string(),
            None => first.to_string(),
        }
    };
    let mut properties = Vec::new();
    let mut methods = Vec::new();
    for m in def.members {
        let row = match m.kind {
            MemberKind::Method => {
                methods.push(serde_json::json!([m.name, "method", data_type(m.ty)]));
                continue;
            }
            MemberKind::Property if m.access == Access::R => "readonly",
            MemberKind::Property => "readwrite",
        };
        properties.push(serde_json::json!([m.name, row, data_type(m.ty)]));
    }
    properties.push(serde_json::json!(["__proto__", "readwrite", "Object"]));
    let properties = JsValue::from_json(&serde_json::Value::Array(properties), ctx)?;
    let methods = JsValue::from_json(&serde_json::Value::Array(methods), ctx)?;
    let make = ctx
        .global_object()
        .get(js_string!("__pagedReflection"), ctx)?;
    let Some(make) = make.as_callable() else {
        return Ok(JsValue::undefined());
    };
    make.call(
        &JsValue::undefined(),
        &[JsString::from(def.name).into(), properties, methods],
        ctx,
    )
}

fn dom_set(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some(r) = target_ref(args) else {
        return Ok(false.into());
    };
    let key = args.get_or_undefined(1);
    if key.is_symbol() {
        return Ok(false.into());
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    let value = args.get_or_undefined(2).clone();
    let def = &CLASSES[r.class];
    let Some(member) = find_member(r.class, &name) else {
        return Err(throw(ctx, "unknownMember", def.name, &name, ""));
    };
    if member.kind == MemberKind::Method || member.access == Access::R {
        return Err(throw(ctx, "readOnly", def.name, member.name, ""));
    }
    if let Target::Every(coll) = &r.target {
        coll::every_set(ctx, coll, member, &value)?;
        return Ok(true.into());
    }
    if setup::app_setup(&r) {
        setup::set(ctx, &r, def, member, &value)?;
        return Ok(true.into());
    }
    match member.bind {
        Bind::Native { resolver } if setup::RESOLVERS.contains(&resolver) => {
            setup::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "export-preference",
        } => {
            // Engine ADR 1359 — lengths are kept in points.
            let per = presets::unit_points(ctx, member)?;
            let value = match value.as_number() {
                Some(n) if per != 1.0 => JsValue::from(n * per),
                _ => value,
            };
            let stored = checked(ctx, def, member, &value)?;
            let key = format!("{}.{}", def.name, member.name);
            with_state(ctx, |s| s.session.prefs.insert(key, stored));
            Ok(true.into())
        }
        Bind::Noop { .. }
        | Bind::Native {
            resolver: "measurement-unit" | "pdf-page-range" | "find-change-preference",
        } => {
            let stored = checked(ctx, def, member, &value)?;
            let key = format!("{}.{}", def.name, member.name);
            with_state(ctx, |s| s.session.prefs.insert(key, stored));
            Ok(true.into())
        }
        Bind::Object { .. } | Bind::Path { .. } | Bind::PathOnDoc { .. } => {
            doc::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: resolver @ ("text-contents" | "applied-font"),
        } => {
            text::set(ctx, &r, def, member, resolver, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: resolver @ "inset-spacing",
        } => {
            layout::set(ctx, &r, def, member, resolver, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "find-change-preferences",
        } => {
            find::set_preferences(ctx, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "table-counts",
        } => {
            tables::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "footnote-contents",
        } => {
            footnotes::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "line-size",
        } => {
            tables::line_set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "server-setting",
        } => {
            server::set_setting(ctx, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "image-export-preference",
        } => {
            images::set_preference(ctx, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "rotation-angle" | "properties" | "content-type",
        } => {
            items::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "xml-member",
        } => {
            xml::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "item-scale",
        } => {
            scales::item_set(ctx, &r, def, member)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "graphic-scale",
        } => {
            scales::graphic_set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "path-member",
        } => {
            paths::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        Bind::Native {
            resolver: "blending-setting",
        } => {
            transparency::set(ctx, &r, def, member, &value)?;
            Ok(true.into())
        }
        bind => Err(not_run(ctx, def, member, bind)),
    }
}

/// The error of a member this runtime does not run, counted.
pub(crate) fn not_run(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    bind: Bind,
) -> JsError {
    let at = format!("{}.{}", class.name, member.name);
    match bind {
        Bind::Unsupported { code } => {
            with_state(ctx, |s| s.count(at, code));
            let detail = match member.needs {
                Some(needs) => format!("{code}; paged needs {needs}"),
                None => code.to_string(),
            };
            throw(ctx, "unsupported", class.name, member.name, &detail)
        }
        _ => {
            with_state(ctx, |s| s.count(at, "notYetBound"));
            throw(ctx, "notYetBound", class.name, member.name, "")
        }
    }
}

/// A use paged does not support yet, counted under `Class.member` with its
/// code: InDesign's error 55 with what paged needs.
pub(crate) fn unsupported(
    ctx: &mut Context,
    class: &str,
    member: &str,
    code: &str,
    detail: &str,
) -> JsError {
    with_state(ctx, |s| s.count(format!("{class}.{member}"), code));
    throw(
        ctx,
        "unsupported",
        class,
        member,
        &format!("{code}: {detail}"),
    )
}

/// What a value is, as InDesign's errors name what they received.
pub(crate) fn received(ctx: &mut Context, value: &JsValue) -> JsResult<String> {
    if value.is_undefined() {
        return Ok("nothing".to_string());
    }
    if let Some(s) = value.as_string() {
        return Ok(format!("\"{}\"", s.to_std_string_escaped()));
    }
    if let Some(o) = value.as_object() {
        if o.is_array() {
            let items = JsArray::from_object(o)?;
            let n = items.length(ctx)?;
            let mut parts = Vec::new();
            for i in 0..n {
                let v = items.get(i, ctx)?;
                parts.push(v.to_string(ctx)?.to_std_string_escaped());
            }
            return Ok(format!("({})", parts.join(", ")));
        }
        if let Some((_, name, _)) = enum_of(&o) {
            return Ok(name.to_string());
        }
    }
    Ok(value.to_string(ctx)?.to_std_string_escaped())
}

/// `value` checked against a writable member's type, as it is kept.
pub(crate) fn checked(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<Stored> {
    for alt in member.ty.split('|') {
        match alt {
            "bool" if value.is_boolean() => {
                return Ok(Stored::Json(value.as_boolean().unwrap_or_default().into()))
            }
            "number" => {
                if let Some(n) = value.as_number() {
                    return Ok(Stored::Json(serde_json::json!(n)));
                }
            }
            "string" => {
                if let Some(s) = value.as_string() {
                    return Ok(Stored::Json(s.to_std_string_escaped().into()));
                }
            }
            // An object of the model of this class (a style, a swatch).
            _ if CLASSES.iter().any(|c| c.name == alt) => {
                if let Some(r) = dom_ref_of(value, ctx) {
                    let is = |mut c: Option<&ClassDef>| {
                        while let Some(k) = c {
                            if k.name == alt {
                                return true;
                            }
                            c = k.extends.and_then(|b| CLASSES.iter().find(|x| x.name == b));
                        }
                        false
                    };
                    if is(Some(&CLASSES[r.class])) || alt == "Swatch" {
                        return Ok(Stored::Object(r));
                    }
                }
            }
            _ => {
                let Some(name) = alt.strip_prefix("enum:") else {
                    continue;
                };
                let Some(e) = ENUMS.iter().position(|x| x.name == name) else {
                    continue;
                };
                let by_object = value
                    .as_object()
                    .and_then(|o| o.downcast_ref::<EnumRef>().map(|r| *r))
                    .filter(|r| r.e == e);
                if let Some(r) = by_object {
                    return Ok(Stored::Enum { e: r.e, v: r.v });
                }
                if let Some(n) = value.as_number() {
                    if let Some(v) = ENUMS[e].values.iter().position(|x| x.value as f64 == n) {
                        return Ok(Stored::Enum { e, v });
                    }
                }
            }
        }
    }
    let received = received(ctx, value)?;
    Err(throw(
        ctx,
        "invalidValue",
        class.name,
        member.name,
        &format!("{}, but received {received}.", expected(member)),
    ))
}

/// What a member takes, as InDesign's errors spell it.
pub(crate) fn expected(member: &MemberDef) -> String {
    member
        .ty
        .split('|')
        .map(|alt| match alt.strip_prefix("enum:") {
            Some(e) => format!("{e} enumerator"),
            None if alt == "bounds" => "Array of 4 Units".to_string(),
            None if alt == "bool" => "Boolean".to_string(),
            None => {
                let mut c = alt.chars();
                match c.next() {
                    Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    None => String::new(),
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" or ")
}

pub(crate) fn stored_value(ctx: &mut Context, stored: &Stored) -> JsResult<JsValue> {
    match stored {
        Stored::Json(json) => JsValue::from_json(json, ctx),
        Stored::Enum { e, v } => Ok(enum_object(ctx, *e, *v).into()),
        Stored::Object(r) => Ok(dom_object(ctx, r.clone())?.into()),
    }
}

/// A default's value: JSON, or `Enum.NAME`.
pub(crate) fn default_value(ctx: &mut Context, text: &str) -> JsResult<JsValue> {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(text) {
        return JsValue::from_json(&json, ctx);
    }
    let found = text.split_once('.').and_then(|(e, v)| {
        let ei = ENUMS.iter().position(|x| x.name == e)?;
        let vi = ENUMS[ei].values.iter().position(|x| x.name == v)?;
        Some((ei, vi))
    });
    Ok(match found {
        Some((e, v)) => enum_object(ctx, e, v).into(),
        None => JsValue::undefined(),
    })
}

/// A kept preference, or the member's default.
pub(crate) fn preference(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let key = format!("{}.{}", class.name, member.name);
    match with_state(ctx, |s| s.session.prefs.get(&key).cloned()) {
        Some(stored) => stored_value(ctx, &stored),
        None => match member.default {
            Some(text) => default_value(ctx, text),
            None => Ok(JsValue::undefined()),
        },
    }
}

/// The kept value of `Class.member`, or its default, by name.
pub(crate) fn preference_of(ctx: &mut Context, class: &str, member: &str) -> JsResult<JsValue> {
    let c = class_index(class);
    let m = find_member(c, member).expect("a described preference");
    preference(ctx, &CLASSES[c], m)
}

fn get_property(
    ctx: &mut Context,
    r: &DomRef,
    class: &'static ClassDef,
    member: &'static MemberDef,
) -> JsResult<JsValue> {
    // `app.documentPreferences`, `app.marginPreferences` (engine ADR 1359).
    if setup::app_setup(r) {
        return setup::get(ctx, r, class, member, "");
    }
    match member.bind {
        Bind::Native { resolver } if setup::RESOLVERS.contains(&resolver) => {
            setup::get(ctx, r, class, member, resolver)
        }
        Bind::Const { value } => {
            let json = serde_json::from_str(value).unwrap_or(serde_json::Value::Null);
            JsValue::from_json(&json, ctx)
        }
        Bind::Noop { .. } => preference(ctx, class, member),
        Bind::Native { resolver } => match resolver {
            "script-args" => own_object(ctx, "ScriptArg"),
            "script-preferences" => own_object(ctx, "ScriptPreference"),
            "pdf-export-preferences" => own_object(ctx, "PDFExportPreference"),
            "compat-version" => Ok(js_string!(crate::COMPAT_VERSION).into()),
            "measurement-unit"
            | "pdf-page-range"
            | "image-export-preference"
            | "find-change-preference" => preference(ctx, class, member),
            // Engine ADR 1359 — kept in points, read in the script's unit.
            "export-preference" => {
                let v = preference(ctx, class, member)?;
                let per = presets::unit_points(ctx, member)?;
                Ok(match v.as_number() {
                    Some(n) if per != 1.0 => JsValue::from(n / per),
                    _ => v,
                })
            }
            "preset-value" => export::preset_value(ctx, r, member),
            "find-change-preferences" => find::preferences(ctx, member),
            "style-groups" | "inset-spacing" => layout::get(ctx, r, class, member, resolver),
            "table-counts" | "cell-name" => tables::get(ctx, r, class, member, resolver),
            "footnote-contents" => footnotes::get(ctx, r, class, member),
            "footnote-story-offset" => footnotes::story_offset(ctx, r, class, member),
            "table-lines" | "line-index" | "line-cells" | "line-size" | "line-parent" => {
                tables::line_get(ctx, r, class, member, resolver)
            }
            "pdf-export-presets" => coll::collection(ctx, export::presets()),
            "preflight-profiles" => coll::collection(ctx, jobs::profiles()),
            "preflight-processes" => coll::collection(ctx, jobs::processes()),
            "preflight-profile-name"
            | "preflight-results"
            | "preflight-aggregated"
            | "preflight-profile"
            | "preflight-target" => jobs::preflight_get(ctx, r, class, member, resolver),
            "server-settings" => own_object(ctx, "ServerSetting"),
            "server-setting" => Ok(server::setting(ctx, member.name)),
            "error-list" => coll::collection(ctx, server::list()),
            "error-list-entry" => server::entry(ctx, r, member),
            "document-links" | "document-fonts" => match &r.target {
                Target::Doc { doc, .. } if resolver == "document-links" => {
                    coll::collection(ctx, links::links(*doc))
                }
                Target::Doc { doc, .. } => coll::collection(ctx, links::fonts(*doc)),
                _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
            },
            "link-member" => links::link_member(ctx, r, class, member),
            "font-member" => links::font_member(ctx, r, class, member),
            "selection" => Err(throw(ctx, "noWindows", class.name, member.name, "")),
            "preset-name" => export::preset_name(ctx, r),
            "is-valid" => doc::is_valid(ctx, r).map(JsValue::from),
            "text-units" | "text-contents" | "text-index" | "text-length" | "parent-story"
            | "parent-text-frames" | "applied-font" => text::get(ctx, r, class, member, resolver),
            "parent" if matches!(r.target, Target::Text { .. }) => {
                text::get(ctx, r, class, member, resolver)
            }
            "xml-member" => xml::get(ctx, r, class, member),
            "active-script" => scripts::active_script(ctx, class, member),
            "paths" => paths::paths(ctx, r),
            "path-member" => paths::get(ctx, r, class, member),
            "graphics" => graphics::graphics(ctx, r),
            "all-graphics" => graphics::all_graphics(ctx, r, class, member),
            "graphic-member" => graphics::get(ctx, r, class, member),
            "item-scale" => scales::item_get(ctx, r, member),
            "graphic-scale" => scales::graphic_get(ctx, r, class, member),
            "pdf-attribute" => graphics::pdf_attribute_get(ctx, r, class, member),
            "pdf-place-preferences" => own_object(ctx, "PDFPlacePreference"),
            "blending-setting" => transparency::get(ctx, r, class, member),
            "general-preferences" => own_object(ctx, "GeneralPreference"),
            _ => doc::native(ctx, r, class, member, resolver),
        },
        Bind::Session { op: "host-name" } => {
            let name = with_state(ctx, |s| s.host_name.clone());
            Ok(JsString::from(name).into())
        }
        Bind::Session { op } => doc::session_get(ctx, r, class, member, op),
        Bind::Object { .. }
        | Bind::Path { .. }
        | Bind::PathOnDoc { .. }
        | Bind::Collection { .. } => doc::get(ctx, r, class, member),
        bind => Err(not_run(ctx, class, member, bind)),
    }
}

/// A method of an object: a function that runs its binding on the object.
fn method(ctx: &mut Context, r: DomRef, member: &'static MemberDef) -> JsValue {
    let f = NativeFunction::from_copy_closure_with_captures(
        move |_, args, r: &DomRef, ctx| call(ctx, r, member, args),
        r,
    );
    FunctionObjectBuilder::new(ctx.realm(), f)
        .name(JsString::from(member.name))
        .length(0)
        .build()
        .into()
}

/// Argument `i` as text, or the error of a missing one.
fn text_arg(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
    i: usize,
) -> JsResult<String> {
    let value = args.get_or_undefined(i);
    if value.is_undefined() {
        return Err(throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            "String, but received nothing.",
        ));
    }
    Ok(value.to_string(ctx)?.to_std_string_escaped())
}

pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    member: &'static MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let class = &CLASSES[r.class];
    match member.bind {
        Bind::Native {
            resolver: "to-specifier",
        } => Ok(JsString::from(r.specifier.as_str()).into()),
        Bind::Native { resolver }
            if resolver.starts_with("script-args") || resolver == "console-out" =>
        {
            own_call(ctx, class, member, resolver, args)
        }
        Bind::Session { op } => doc::session_call(ctx, r, class, member, op, args),
        Bind::Native {
            resolver: "import-file",
        } => presets::import_file(ctx, class, member, args),
        Bind::Native {
            resolver: resolver @ ("package-ucf" | "unpackage-ucf"),
        } => ucf::call(ctx, class, member, resolver, args),
        Bind::Native {
            resolver: "document-preset-remove",
        } => setup::remove_preset(ctx, r, class, member),
        Bind::Native {
            resolver: "preset-remove",
        } => presets::remove(ctx, r, class, member),
        Bind::Native {
            resolver: resolver @ ("find-grep" | "change-grep" | "find-text" | "change-text"),
        } => find::call(ctx, r, class, member, resolver, args),
        Bind::Native {
            resolver: "cell-merge",
        } => tables::call(ctx, r, class, member, args),
        Bind::Native {
            resolver: "line-remove",
        } => tables::line_remove(ctx, r, class, member),
        Bind::Native {
            resolver:
                resolver
                @ ("select" | "text-remove" | "apply-paragraph-style" | "apply-character-style"),
        } => text::call(ctx, r, class, member, resolver, args),
        Bind::Native { resolver }
            if resolver == "preflight-wait" || resolver == "preflight-remove" =>
        {
            jobs::preflight_call(ctx, r, class, member, resolver)
        }
        Bind::Native { resolver } if resolver.starts_with("link-") => {
            links::link_call(ctx, r, class, member, args)
        }
        Bind::Native {
            resolver: "path-remove",
        } => paths::remove(ctx, r, class, member),
        Bind::Native {
            resolver: "graphic-fit",
        } => graphics::fit(ctx, r, member, args),
        // A graphic of `frame.graphics` is a `Graphic`; its elements are of
        // its own class (`Image`, `PDF`, `EPS`).
        Bind::Native {
            resolver: "get-elements",
        } if matches!(r.target, Target::Graphic { .. }) => {
            let me = graphics::item_object(ctx, &r.target)?;
            Ok(boa_engine::object::builtins::JsArray::from_iter([me], ctx).into())
        }
        Bind::Native {
            resolver: "get-elements",
        } if matches!(r.target, Target::Path { .. }) => {
            let me = dom_object(ctx, r.clone())?;
            Ok(boa_engine::object::builtins::JsArray::from_iter([me.into()], ctx).into())
        }
        Bind::Native { resolver } if resolver.starts_with("xml-") => {
            xml::call(ctx, r, class, member, resolver, args)
        }
        Bind::Native { resolver } if matches!(r.target, Target::Text { .. }) => {
            text::call(ctx, r, class, member, resolver, args)
        }
        Bind::Native { resolver } => match jobs::call(ctx, r, class, member, resolver, args) {
            Some(answer) => answer,
            None => items::call(ctx, r, class, member, resolver, args),
        },
        bind => Err(not_run(ctx, class, member, bind)),
    }
}

fn own_call(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    match resolver {
        "script-args.get-value" => {
            let name = text_arg(ctx, class, member, args, 0)?;
            let value = with_state(ctx, |s| {
                s.args
                    .iter()
                    .find(|(k, _)| *k == name)
                    .map(|(_, v)| v.clone())
            });
            Ok(JsString::from(value.unwrap_or_default()).into())
        }
        "script-args.set-value" => {
            let name = text_arg(ctx, class, member, args, 0)?;
            // A value is a string: InDesign refuses a number (30477).
            let given = args.get_or_undefined(1);
            if !given.is_string() {
                let received = if given.is_undefined() {
                    "nothing".to_string()
                } else {
                    given.to_string(ctx)?.to_std_string_escaped()
                };
                return Err(throw(
                    ctx,
                    "invalidParameter",
                    class.name,
                    member.name,
                    &format!("String, but received {received}."),
                ));
            }
            let value = text_arg(ctx, class, member, args, 1)?;
            with_state(ctx, |s| match s.args.iter_mut().find(|(k, _)| *k == name) {
                Some(slot) => slot.1 = value,
                None => s.args.push((name, value)),
            });
            Ok(JsValue::undefined())
        }
        "script-args.is-defined" => {
            let name = text_arg(ctx, class, member, args, 0)?;
            Ok(with_state(ctx, |s| s.args.iter().any(|(k, _)| *k == name)).into())
        }
        "console-out" => {
            let text = match args.first() {
                Some(v) => v.to_string(ctx)?.to_std_string_escaped(),
                None => String::new(),
            };
            with_state(ctx, |s| {
                let line = std::mem::take(&mut s.pending) + &text;
                s.line(paged_host_api::ConsoleChannel::Log, line);
            });
            Ok(JsValue::undefined())
        }
        "script-args.clear" => {
            with_state(ctx, |s| s.args.clear());
            Ok(JsValue::undefined())
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}
