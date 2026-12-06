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
//! dispatch every member through the description's tables, and the
//! enumeration values. A member the description does not know throws
//! `unknownMember`; one whose binding this runtime does not execute yet
//! throws `notYetBound`; an unsupported one `unsupported` (both counted).
//!
//! Phase 0 binds only the adapter's own objects (the application, its
//! script arguments and preferences). Objects that name paged documents,
//! their collections and plural operations belong to paged's own object
//! model, which the adapter will map onto (engine ADR 1320).

use std::collections::BTreeMap;

use boa_engine::gc::{empty_trace, Finalize, Trace};
use boa_engine::object::builtins::{JsProxy, JsProxyBuilder};
use boa_engine::object::{FunctionObjectBuilder, JsData, ObjectInitializer};
use boa_engine::property::Attribute;
use boa_engine::{
    js_string, Context, JsArgs, JsObject, JsResult, JsString, JsSymbol, JsValue, NativeFunction,
};

use crate::description::{Access, Bind, ClassDef, EnumDef, MemberDef, MemberKind};
use crate::error::throw;
use crate::generated::{CLASSES, ENUMS};
use crate::with_state;

/// A value the adapter keeps for the session (a preference).
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Stored {
    Json(serde_json::Value),
    /// An enumeration value, by its indices in [`ENUMS`].
    Enum {
        e: usize,
        v: usize,
    },
}

/// The run's objects: the private key that unwraps a proxy, and one object
/// per enumeration value and per specifier, so `===` holds between two
/// reads of the same one.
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

/// The data behind an object's proxy.
#[derive(Debug, Clone)]
struct DomRef {
    class: usize,
    specifier: String,
}

impl Finalize for DomRef {}
// SAFETY: an index and a string, no garbage-collected references.
unsafe impl Trace for DomRef {
    empty_trace!();
}
impl JsData for DomRef {}

fn class_index(name: &str) -> usize {
    CLASSES
        .iter()
        .position(|c| c.name == name)
        .unwrap_or_else(|| panic!("the description has a class {name}"))
}

/// The member `name` of class `class`, inherited ones included.
fn find_member(class: usize, name: &str) -> Option<&'static MemberDef> {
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
fn enum_object(ctx: &mut Context, e: usize, v: usize) -> JsObject {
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

/// The enumeration value an object is: its enumeration's name, its name,
/// its number.
pub(crate) fn enum_of(obj: &JsObject) -> Option<(&'static str, &'static str, i64)> {
    let r = *obj.downcast_ref::<EnumRef>()?;
    let e: &EnumDef = &ENUMS[r.e];
    let v = &e.values[r.v];
    Some((e.name, v.name, v.value))
}

/// The class and specifier of an object of the object model.
pub(crate) fn object_of(obj: &JsObject, ctx: &mut Context) -> Option<(String, String)> {
    JsProxy::from_object(obj.clone()).ok()?;
    let symbol = with_state(ctx, |s| s.dom.symbol.clone())?;
    let target = obj.get(symbol, ctx).ok()?;
    let target = target.as_object()?;
    let r = target.downcast_ref::<DomRef>()?;
    Some((CLASSES[r.class].name.to_string(), r.specifier.clone()))
}

/// The object of class `class` at `specifier`.
fn dom_object(ctx: &mut Context, class: usize, specifier: &str) -> JsResult<JsObject> {
    if let Some(obj) = with_state(ctx, |s| s.dom.objects.get(specifier).cloned()) {
        return Ok(obj);
    }
    let target = JsObject::from_proto_and_data(
        None,
        DomRef {
            class,
            specifier: specifier.to_string(),
        },
    );
    let proxy: JsObject = JsProxyBuilder::new(target)
        .get(dom_get)
        .set(dom_set)
        .has(dom_has)
        .build(ctx)?
        .into();
    with_state(ctx, |s| {
        s.dom.objects.insert(specifier.to_string(), proxy.clone())
    });
    Ok(proxy)
}

/// The adapter's object of class `name` (it has one, at its specifier).
fn own_object(ctx: &mut Context, name: &str) -> JsResult<JsValue> {
    let class = class_index(name);
    Ok(dom_object(ctx, class, CLASSES[class].specifier)?.into())
}

/// The application object.
pub(crate) fn app(ctx: &mut Context) -> JsResult<JsValue> {
    ensure_symbol(ctx);
    own_object(ctx, "Application")
}

fn ensure_symbol(ctx: &mut Context) {
    with_state(ctx, |s| {
        if s.dom.symbol.is_none() {
            s.dom.symbol = JsSymbol::new(Some(js_string!("paged.ids.object")));
        }
    });
}

/// The object holding enumeration `e`'s values (`SaveOptions`).
pub(crate) fn enumeration(ctx: &mut Context, e: usize) -> JsObject {
    let values: Vec<(&'static str, JsObject)> = (0..ENUMS[e].values.len())
        .map(|v| (ENUMS[e].values[v].name, enum_object(ctx, e, v)))
        .collect();
    let mut init = ObjectInitializer::new(ctx);
    for (name, obj) in values {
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

fn target_ref(args: &[JsValue]) -> Option<(JsObject, usize)> {
    let target = args.get_or_undefined(0).as_object()?;
    let class = target.downcast_ref::<DomRef>()?.class;
    Some((target, class))
}

fn text_function(ctx: &mut Context, name: &'static str, text: &'static str) -> JsValue {
    let f = NativeFunction::from_copy_closure(move |_, _, _| {
        Ok(JsString::from(format!("[object {text}]")).into())
    });
    FunctionObjectBuilder::new(ctx.realm(), f)
        .name(JsString::from(name))
        .length(0)
        .build()
        .into()
}

fn dom_has(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some((_, class)) = target_ref(args) else {
        return Ok(false.into());
    };
    let key = args.get_or_undefined(1);
    if key.is_symbol() {
        return Ok(false.into());
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    Ok((find_member(class, &name).is_some() || name == "toString").into())
}

fn dom_get(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some((target, class)) = target_ref(args) else {
        return Ok(JsValue::undefined());
    };
    let key = args.get_or_undefined(1);
    if let Some(symbol) = key.as_symbol() {
        let private = with_state(ctx, |s| s.dom.symbol.clone());
        return Ok(if private.as_ref() == Some(&symbol) {
            target.into()
        } else {
            JsValue::undefined()
        });
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    let def = &CLASSES[class];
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
        _ => {}
    }
    let Some(member) = find_member(class, &name) else {
        return Err(throw(ctx, "unknownMember", def.name, &name, ""));
    };
    match member.kind {
        MemberKind::Method => Ok(method(ctx, def, member)),
        MemberKind::Property => get_property(ctx, def, member),
    }
}

fn dom_set(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let Some((_, class)) = target_ref(args) else {
        return Ok(false.into());
    };
    let key = args.get_or_undefined(1);
    if key.is_symbol() {
        return Ok(false.into());
    }
    let name = key.to_string(ctx)?.to_std_string_escaped();
    let value = args.get_or_undefined(2).clone();
    let def = &CLASSES[class];
    let Some(member) = find_member(class, &name) else {
        return Err(throw(ctx, "unknownMember", def.name, &name, ""));
    };
    if member.kind == MemberKind::Method || member.access == Access::R {
        return Err(throw(ctx, "readOnly", def.name, member.name, ""));
    }
    match member.bind {
        Bind::Noop { .. }
        | Bind::Native {
            resolver: "measurement-unit",
        } => {
            let stored = checked(ctx, def, member, &value)?;
            let key = format!("{}.{}", def.name, member.name);
            with_state(ctx, |s| s.session.prefs.insert(key, stored));
            Ok(true.into())
        }
        bind => Err(not_run(ctx, def, member, bind)),
    }
}

/// The error of a member this runtime does not run, counted.
fn not_run(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    bind: Bind,
) -> boa_engine::JsError {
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

/// `value` checked against a writable member's type, as it is kept.
fn checked(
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
    let expected = member
        .ty
        .split('|')
        .map(|alt| match alt.strip_prefix("enum:") {
            Some(e) => format!("{e} enumerator"),
            None => alt.to_string(),
        })
        .collect::<Vec<_>>()
        .join(" or ");
    let received = if value.is_undefined() {
        "nothing".to_string()
    } else {
        value.to_string(ctx)?.to_std_string_escaped()
    };
    Err(throw(
        ctx,
        "invalidValue",
        class.name,
        member.name,
        &format!("{expected}, but received {received}."),
    ))
}

fn stored_value(ctx: &mut Context, stored: &Stored) -> JsResult<JsValue> {
    match stored {
        Stored::Json(json) => JsValue::from_json(json, ctx),
        Stored::Enum { e, v } => Ok(enum_object(ctx, *e, *v).into()),
    }
}

/// A default's value: JSON, or `Enum.NAME`.
fn default_value(ctx: &mut Context, text: &str) -> JsResult<JsValue> {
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
fn preference(ctx: &mut Context, class: &ClassDef, member: &MemberDef) -> JsResult<JsValue> {
    let key = format!("{}.{}", class.name, member.name);
    match with_state(ctx, |s| s.session.prefs.get(&key).cloned()) {
        Some(stored) => stored_value(ctx, &stored),
        None => match member.default {
            Some(text) => default_value(ctx, text),
            None => Ok(JsValue::undefined()),
        },
    }
}

fn get_property(ctx: &mut Context, class: &ClassDef, member: &MemberDef) -> JsResult<JsValue> {
    match member.bind {
        Bind::Const { value } => {
            let json = serde_json::from_str(value).unwrap_or(serde_json::Value::Null);
            JsValue::from_json(&json, ctx)
        }
        Bind::Noop { .. } => preference(ctx, class, member),
        Bind::Native { resolver } => match resolver {
            "script-args" => own_object(ctx, "ScriptArg"),
            "script-preferences" => own_object(ctx, "ScriptPreference"),
            "compat-version" => Ok(js_string!(crate::COMPAT_VERSION).into()),
            "measurement-unit" => preference(ctx, class, member),
            _ => Err(not_run(ctx, class, member, member.bind)),
        },
        Bind::Session { op: "host-name" } => {
            let name = with_state(ctx, |s| s.host_name.clone());
            Ok(JsString::from(name).into())
        }
        bind => Err(not_run(ctx, class, member, bind)),
    }
}

/// A method of an object: a function that runs its binding.
fn method(ctx: &mut Context, class: &'static ClassDef, member: &'static MemberDef) -> JsValue {
    let f = NativeFunction::from_copy_closure(move |_, args, ctx| call(ctx, class, member, args));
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

fn call(
    ctx: &mut Context,
    class: &'static ClassDef,
    member: &'static MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let Bind::Native { resolver } = member.bind else {
        return Err(not_run(ctx, class, member, member.bind));
    };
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
