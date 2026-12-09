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

//! A document's setup (engine ADR 1359): the document presets, the setup
//! and margins a new document takes (`app.documentPreferences`,
//! `app.marginPreferences`), `documents.add` onto paged's `create`
//! (engine ADR 1357), and the members of a document's setup that are
//! more than one row of paged's model: the page size (every page's
//! bounds), the orientation, the start page number (the first numbering
//! section) and the intent.
//!
//! A preset and the application's preferences keep their values for the
//! session, lengths in points; a value not written reads the built-in
//! preset's (the description's defaults, InDesign 20.0.1's).

use std::collections::BTreeMap;

use boa_engine::{js_string, Context, JsArgs, JsObject, JsResult, JsString, JsValue};
use serde_json::{json, Map, Value};

use super::coll::{Coll, Source};
use super::convert::{member_unit, points_per, ruler_units, script_unit};
use super::doc::{self, host_error, invalid, live};
use super::{
    checked, class_index, default_value, dom_object, dom_ref_of, enum_arg, enum_named, find_member,
    stored_value, unsupported, DomRef, Stored, Target,
};
use crate::description::{ClassDef, MemberDef, Units};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::{model, with_state};

/// A document preset: its id (stable while it lives), its name and the
/// values written to it (lengths in points).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DocPreset {
    pub id: u32,
    pub name: String,
    pub values: BTreeMap<String, Stored>,
}

/// The built-in preset's name, as an English install names it.
const BUILT_IN: &str = "[Default]";

/// The built-in preset's names: InDesign names it in the language it is
/// installed in, and scripts name it so (German: `[Standard]`).
const BUILT_IN_SPELLINGS: &[&str] = &["[Default]", "[Standard]"];

/// The resolvers this module answers.
pub(crate) const RESOLVERS: &[&str] = &[
    "own-object",
    "document-presets",
    "document-preset",
    "page-size",
    "page-orientation",
    "start-page-number",
    "document-intent",
    "uniform-size",
    "pages-per-document",
    "bleed-offset",
];

/// Where setup values are kept: a preset, or one of the application's
/// preferences objects (`DocumentPreference`, `MarginPreference`).
#[derive(Debug, Clone, Copy)]
enum Store {
    Preset(u32),
    App(&'static str),
}

/// The presets, the built-in one first.
fn presets_now(ctx: &Context) -> Vec<DocPreset> {
    with_state(ctx, |s| {
        let list = &mut s.session.document_presets;
        if list.is_empty() {
            list.push(DocPreset {
                id: 0,
                name: BUILT_IN.to_string(),
                values: BTreeMap::new(),
            });
        }
        list.clone()
    })
}

/// `app.documentPresets`.
pub(crate) fn presets() -> Coll {
    Coll {
        class: class_index("DocumentPreset"),
        specifier: "/document-preset".into(),
        source: Source::DocPresets,
    }
}

/// The presets as targets, in their order.
pub(crate) fn targets(ctx: &Context) -> Vec<Target> {
    presets_now(ctx)
        .into_iter()
        .map(|p| Target::DocPreset(p.id))
        .collect()
}

/// A preset's name.
pub(crate) fn name(ctx: &Context, id: u32) -> Option<String> {
    presets_now(ctx)
        .into_iter()
        .find(|p| p.id == id)
        .map(|p| p.name)
}

/// The preset named `name` (the built-in one by any of its spellings).
pub(crate) fn named(ctx: &Context, name: &str) -> Option<u32> {
    let list = presets_now(ctx);
    if let Some(p) = list.iter().find(|p| p.name == name) {
        return Some(p.id);
    }
    BUILT_IN_SPELLINGS
        .contains(&name)
        .then_some(0)
        .filter(|_| list.iter().any(|p| p.id == 0))
}

/// Whether preset `id` is there.
pub(crate) fn exists(ctx: &Context, id: u32) -> bool {
    presets_now(ctx).iter().any(|p| p.id == id)
}

/// The adapter's object a member of the application names (one of its
/// preferences objects), at InDesign's specifier: the member's name
/// (`app.documentPreferences` is `/@document-preferences`).
fn own(ctx: &mut Context, member: &MemberDef) -> JsResult<JsValue> {
    let c = class_index(member.ty);
    let mut specifier = String::from("/@");
    for ch in member.name.chars() {
        if ch.is_ascii_uppercase() {
            specifier.push('-');
            specifier.push(ch.to_ascii_lowercase());
        } else {
            specifier.push(ch);
        }
    }
    Ok(dom_object(
        ctx,
        DomRef {
            class: c,
            specifier,
            target: Target::Own,
        },
    )?
    .into())
}

/// Whether `r` is one of the application's setup preferences.
pub(crate) fn app_setup(r: &DomRef) -> bool {
    r.target == Target::Own && CLASSES[r.class].address.is_some()
}

// ── values ─────────────────────────────────────────────────────────────

fn load(ctx: &Context, store: Store, member: &str) -> Option<Stored> {
    with_state(ctx, |s| match store {
        Store::Preset(id) => s
            .session
            .document_presets
            .iter()
            .find(|p| p.id == id)
            .and_then(|p| p.values.get(member).cloned()),
        Store::App(class) => s.session.prefs.get(&app_key(class, member)).cloned(),
    })
}

fn save(ctx: &mut Context, store: Store, member: &str, value: Stored) {
    with_state(ctx, |s| match store {
        Store::Preset(id) => {
            if let Some(p) = s.session.document_presets.iter_mut().find(|p| p.id == id) {
                p.values.insert(member.to_string(), value);
            }
        }
        Store::App(class) => {
            s.session.prefs.insert(app_key(class, member), value);
        }
    });
}

fn app_key(class: &str, member: &str) -> String {
    format!("app.{class}.{member}")
}

/// A member's default in a store: the built-in preset's value of that
/// name, else the member's own.
fn default_of(class: &ClassDef, member: &str) -> Option<&'static str> {
    let preset = class_index("DocumentPreset");
    find_member(preset, member)
        .and_then(|m| m.default)
        .or_else(|| find_member(class_index(class.name), member).and_then(|m| m.default))
}

/// A value of a store as JavaScript, lengths in points.
fn raw(ctx: &mut Context, store: Store, class: &ClassDef, member: &str) -> JsResult<JsValue> {
    match load(ctx, store, member) {
        Some(stored) => stored_value(ctx, &stored),
        None => match default_of(class, member) {
            Some(text) => default_value(ctx, text),
            None => Ok(JsValue::undefined()),
        },
    }
}

/// A number of a store, lengths in points.
fn number(ctx: &mut Context, store: Store, class: &ClassDef, member: &str) -> JsResult<f64> {
    Ok(raw(ctx, store, class, member)?.as_number().unwrap_or(0.0))
}

/// The store's class for a member: the margins of the application's
/// preferences are `MarginPreference`'s.
fn store_class(store: Store) -> &'static ClassDef {
    match store {
        Store::Preset(_) => &CLASSES[class_index("DocumentPreset")],
        Store::App(class) => &CLASSES[class_index(class)],
    }
}

/// A store's page size, in points.
fn size_of(ctx: &mut Context, store: Store) -> JsResult<(f64, f64)> {
    let c = match store {
        Store::Preset(_) => store_class(store),
        Store::App(_) => &CLASSES[class_index("DocumentPreference")],
    };
    let s = match store {
        Store::Preset(_) => store,
        Store::App(_) => Store::App("DocumentPreference"),
    };
    Ok((
        number(ctx, s, c, "pageWidth")?,
        number(ctx, s, c, "pageHeight")?,
    ))
}

/// The orientation of a page `w` × `h`.
fn orientation(w: f64, h: f64) -> &'static str {
    if w > h {
        "LANDSCAPE"
    } else {
        "PORTRAIT"
    }
}

/// InDesign's name of a page size (`A4`, `Letter`), `Custom` for another.
fn size_name(w: f64, h: f64) -> &'static str {
    const NAMES: &[(&str, &str)] = &[
        ("letter", "Letter"),
        ("legal", "Legal"),
        ("tabloid", "Tabloid"),
        ("a3", "A3"),
        ("a4", "A4"),
        ("a5", "A5"),
    ];
    let (short, long) = (w.min(h), w.max(h));
    for (key, name) in NAMES {
        if let Some((_, a, b)) = paged_host_api::options::PAGE_SIZES
            .iter()
            .find(|(n, ..)| n == key)
        {
            if (f64::from(*a) - short).abs() < 0.5 && (f64::from(*b) - long).abs() < 0.5 {
                return name;
            }
        }
    }
    "Custom"
}

/// The bleed's (the slug's) four offsets, when `member` is one of them.
fn uniform_group(member: &str) -> Option<(&'static str, [&'static str; 4])> {
    const BLEED: [&str; 4] = [
        "documentBleedTopOffset",
        "documentBleedBottomOffset",
        "documentBleedInsideOrLeftOffset",
        "documentBleedOutsideOrRightOffset",
    ];
    const SLUG: [&str; 4] = [
        "slugTopOffset",
        "slugBottomOffset",
        "slugInsideOrLeftOffset",
        "slugRightOrOutsideOffset",
    ];
    if BLEED.contains(&member) {
        Some(("documentBleedUniformSize", BLEED))
    } else if SLUG.contains(&member) {
        Some(("documentSlugUniformSize", SLUG))
    } else {
        None
    }
}

/// The four offsets a uniform-size flag governs, top first.
fn uniform_flag(member: &str) -> Option<[&'static str; 4]> {
    ["documentBleedTopOffset", "slugTopOffset"]
        .into_iter()
        .filter_map(uniform_group)
        .find(|(flag, _)| *flag == member)
        .map(|(_, group)| group)
}

/// Member `name` of `class` (described).
fn member_of(class: &ClassDef, name: &str) -> &'static MemberDef {
    find_member(class_index(class.name), name).expect("a described setup member")
}

/// A member of a preset or of the application's setup preferences.
fn store_get(
    ctx: &mut Context,
    store: Store,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    match member.name {
        "name" => {
            let Store::Preset(id) = store else {
                return Ok(JsValue::undefined());
            };
            Ok(name(ctx, id).map_or(JsValue::undefined(), |n| JsString::from(n).into()))
        }
        "pageOrientation" => {
            let (w, h) = size_of(ctx, store)?;
            let o = orientation(w, h);
            Ok(enum_named(ctx, "PageOrientation", o).map_or(JsValue::undefined(), JsValue::from))
        }
        "pageSize" => {
            let (w, h) = size_of(ctx, store)?;
            Ok(js_string!(size_name(w, h)).into())
        }
        "isValid" => Ok(match store {
            Store::Preset(id) => exists(ctx, id),
            Store::App(_) => true,
        }
        .into()),
        "parent" => super::app(ctx),
        _ => {
            let v = raw(ctx, store, class, member.name)?;
            let per = super::presets::unit_points(ctx, member)?;
            Ok(match v.as_number() {
                Some(n) if per != 1.0 => JsValue::from(n / per),
                _ => v,
            })
        }
    }
}

/// Write a member of a preset or of the application's setup preferences.
fn store_set(
    ctx: &mut Context,
    store: Store,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if let Store::Preset(id) = store {
        if !exists(ctx, id) {
            return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
        }
    }
    match member.name {
        "name" => {
            let Store::Preset(id) = store else {
                return Err(throw(ctx, "readOnly", class.name, member.name, ""));
            };
            let Some(text) = value.as_string().map(|s| s.to_std_string_escaped()) else {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("String, but received {received}."),
                ));
            };
            if named(ctx, &text).is_some_and(|other| other != id) {
                return Err(throw(ctx, "nameInUse", class.name, member.name, ""));
            }
            with_state(ctx, |s| {
                if let Some(p) = s.session.document_presets.iter_mut().find(|p| p.id == id) {
                    p.name = text;
                }
            });
            Ok(())
        }
        "pageOrientation" => {
            let want = enum_arg(value, "PageOrientation");
            let Some(want) = want else {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("PageOrientation enumerator, but received {received}."),
                ));
            };
            let (w, h) = size_of(ctx, store)?;
            if orientation(w, h) != want && w != h {
                set_size(ctx, store, h, w);
            }
            Ok(())
        }
        "pageSize" => {
            let text = value
                .as_string()
                .map(|s| s.to_std_string_escaped())
                .unwrap_or_default();
            let Some((a, b)) = paged_host_api::options::parse_page_size(&text)
                .filter(|_| !text.contains(['x', 'X']))
            else {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!(" No page size is named {received}."),
                ));
            };
            let (w, h) = size_of(ctx, store)?;
            let (a, b) = (f64::from(a), f64::from(b));
            if orientation(w, h) == "LANDSCAPE" {
                set_size(ctx, store, b, a);
            } else {
                set_size(ctx, store, a, b);
            }
            Ok(())
        }
        "isValid" | "parent" => Err(throw(ctx, "readOnly", class.name, member.name, "")),
        _ => {
            let per = super::presets::unit_points(ctx, member)?;
            let value = match value.as_number() {
                Some(n) if per != 1.0 => JsValue::from(n * per),
                _ => value.clone(),
            };
            let stored = checked(ctx, class, member, &value)?;
            if let Some((flag, group)) = uniform_group(member.name) {
                let flag_store = match store {
                    Store::App(_) => Store::App("DocumentPreference"),
                    s => s,
                };
                let c = store_class(flag_store);
                let uniform = raw(ctx, flag_store, c, flag)?.as_boolean() == Some(true);
                if uniform {
                    for m in group {
                        save(ctx, store, m, stored.clone());
                    }
                    return Ok(());
                }
            }
            // Turning a uniform size on gives the other three offsets the
            // top one's value, as InDesign does.
            if let Some(group) = uniform_flag(member.name) {
                if value.as_boolean() == Some(true) {
                    let c = store_class(store);
                    let top = raw(ctx, store, c, group[0])?;
                    let top = checked(ctx, c, member_of(c, group[0]), &top)?;
                    for m in &group[1..] {
                        save(ctx, store, m, top.clone());
                    }
                }
            }
            save(ctx, store, member.name, stored);
            Ok(())
        }
    }
}

/// Set a store's page size, in points.
fn set_size(ctx: &mut Context, store: Store, w: f64, h: f64) {
    let s = match store {
        Store::App(_) => Store::App("DocumentPreference"),
        s => s,
    };
    save(ctx, s, "pageWidth", Stored::Json(json!(w)));
    save(ctx, s, "pageHeight", Stored::Json(json!(h)));
}

// ── the object model's entry points ────────────────────────────────────

/// A member bound to one of [`RESOLVERS`], or of the application's setup
/// preferences.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &'static ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    if app_setup(r) {
        return store_get(ctx, Store::App(class.name), class, member);
    }
    match resolver {
        "own-object" => own(ctx, member),
        "document-presets" => super::coll::collection(ctx, presets()),
        "document-preset" => match r.target {
            Target::DocPreset(id) if exists(ctx, id) => {
                store_get(ctx, Store::Preset(id), class, member)
            }
            _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
        },
        _ => doc_get(ctx, r, class, member, resolver),
    }
}

/// Write a member bound to one of [`RESOLVERS`], or of the application's
/// setup preferences.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &'static ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if app_setup(r) {
        return store_set(ctx, Store::App(class.name), class, member, value);
    }
    match r.target {
        Target::DocPreset(id) => store_set(ctx, Store::Preset(id), class, member, value),
        _ => doc_set(ctx, r, class, member, value),
    }
}

/// `documentPresets.add(withProperties)`: a preset for the session, its
/// values the built-in preset's under the properties given.
pub(crate) fn add_preset(ctx: &mut Context, args: &[JsValue]) -> JsResult<JsValue> {
    let list = presets_now(ctx);
    let id = list.iter().map(|p| p.id).max().unwrap_or(0) + 1;
    let props = args
        .iter()
        .find_map(|a| a.as_object().filter(|o| !o.is_array()));
    let given_name = match &props {
        Some(p) => p.get(js_string!("name"), ctx)?,
        None => JsValue::undefined(),
    };
    let name = match given_name.as_string() {
        Some(s) => s.to_std_string_escaped(),
        None => {
            let mut n = 1;
            while list
                .iter()
                .any(|p| p.name == format!("Document Preset {n}"))
            {
                n += 1;
            }
            format!("Document Preset {n}")
        }
    };
    if named(ctx, &name).is_some() {
        return Err(throw(ctx, "nameInUse", "DocumentPresets", "add", ""));
    }
    with_state(ctx, |s| {
        s.session.document_presets.push(DocPreset {
            id,
            name,
            values: BTreeMap::new(),
        })
    });
    let class = class_index("DocumentPreset");
    let obj = dom_object(
        ctx,
        DomRef {
            class,
            specifier: format!("/document-preset[@id={id}]"),
            target: Target::DocPreset(id),
        },
    )?;
    if let Some(p) = props {
        write_all(ctx, &obj, &p, &["name"])?;
    }
    Ok(obj.into())
}

/// Write every own property of `props` but `skip` through `obj`'s members.
fn write_all(ctx: &mut Context, obj: &JsObject, props: &JsObject, skip: &[&str]) -> JsResult<()> {
    for key in props.own_property_keys(ctx)? {
        let k = match &key {
            boa_engine::property::PropertyKey::String(s) => s.to_std_string_escaped(),
            _ => continue,
        };
        if skip.contains(&k.as_str()) {
            continue;
        }
        let v = props.get(key.clone(), ctx)?;
        obj.set(JsString::from(k), v, true, ctx)?;
    }
    Ok(())
}

/// `DocumentPreset.remove()`: the built-in preset stays.
pub(crate) fn remove_preset(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    match r.target {
        Target::DocPreset(0) => Err(unsupported(
            ctx,
            class.name,
            member.name,
            "built-in-preset",
            "the built-in preset is the application's",
        )),
        Target::DocPreset(id) if exists(ctx, id) => {
            with_state(ctx, |s| s.session.document_presets.retain(|p| p.id != id));
            Ok(JsValue::undefined())
        }
        _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
    }
}

// ── a new document ─────────────────────────────────────────────────────

/// Four numbers of a store, in the order given.
fn four(ctx: &mut Context, store: Store, class: &ClassDef, names: [&str; 4]) -> JsResult<Value> {
    let mut v = [0.0; 4];
    for (slot, name) in v.iter_mut().zip(names) {
        *slot = number(ctx, store, class, name)?;
    }
    Ok(json!(v))
}

/// paged's settings of a new document (`NewDocument`, engine ADR 1357)
/// from a store.
fn new_document(ctx: &mut Context, store: Store) -> JsResult<Map<String, Value>> {
    let (ds, ms) = match store {
        Store::Preset(_) => (store, store),
        Store::App(_) => (
            Store::App("DocumentPreference"),
            Store::App("MarginPreference"),
        ),
    };
    let (dc, mc) = (store_class(ds), store_class(ms));
    let (w, h) = size_of(ctx, store)?;
    let mut o = Map::new();
    o.insert("widthPt".into(), json!(w));
    o.insert("heightPt".into(), json!(h));
    let pages = number(ctx, ds, dc, "pagesPerDocument")?;
    o.insert("pages".into(), json!(pages.max(1.0) as u32));
    let facing = raw(ctx, ds, dc, "facingPages")?.as_boolean();
    o.insert("facing".into(), json!(facing.unwrap_or(true)));
    let margins = four(ctx, ms, mc, ["top", "left", "bottom", "right"])?;
    o.insert("margins".into(), margins);
    let columns = number(ctx, ms, mc, "columnCount")?;
    o.insert("columns".into(), json!(columns.max(1.0) as u32));
    let gutter = number(ctx, ms, mc, "columnGutter")?;
    o.insert("gutter".into(), json!(gutter));
    let bleed = [
        "documentBleedTopOffset",
        "documentBleedInsideOrLeftOffset",
        "documentBleedBottomOffset",
        "documentBleedOutsideOrRightOffset",
    ];
    o.insert("bleed".into(), four(ctx, ds, dc, bleed)?);
    let slug = [
        "slugTopOffset",
        "slugInsideOrLeftOffset",
        "slugBottomOffset",
        "slugRightOrOutsideOffset",
    ];
    o.insert("slug".into(), four(ctx, ds, dc, slug)?);
    Ok(o)
}

/// The NewDocument key and the index in it of a setup member given in
/// `withProperties` (lengths; the margins' and the bleed's order is top,
/// inside, bottom, outside).
fn spec_slot(member: &str) -> Option<(&'static str, Option<usize>)> {
    Some(match member {
        "pageWidth" => ("widthPt", None),
        "pageHeight" => ("heightPt", None),
        "columnGutter" => ("gutter", None),
        "top" => ("margins", Some(0)),
        "left" => ("margins", Some(1)),
        "bottom" => ("margins", Some(2)),
        "right" => ("margins", Some(3)),
        "documentBleedTopOffset" => ("bleed", Some(0)),
        "documentBleedInsideOrLeftOffset" => ("bleed", Some(1)),
        "documentBleedBottomOffset" => ("bleed", Some(2)),
        "documentBleedOutsideOrRightOffset" => ("bleed", Some(3)),
        "slugTopOffset" => ("slug", Some(0)),
        "slugInsideOrLeftOffset" => ("slug", Some(1)),
        "slugBottomOffset" => ("slug", Some(2)),
        "slugRightOrOutsideOffset" => ("slug", Some(3)),
        _ => return None,
    })
}

/// The refusal of a web or mobile intent: paged makes print documents.
fn refuse_intent(ctx: &mut Context, v: &JsValue) -> JsResult<()> {
    match enum_arg(v, "DocumentIntentOptions") {
        Some("WEB_INTENT" | "MOBILE_INTENT") => Err(unsupported(
            ctx,
            "DocumentPreference",
            "intent",
            "document-intent",
            "paged makes print documents",
        )),
        _ => Ok(()),
    }
}

/// The preset `documents.add` names: an object or a name.
fn preset_arg(ctx: &mut Context, given: &JsValue) -> JsResult<Option<u32>> {
    if let Some(r) = dom_ref_of(given, ctx) {
        return match r.target {
            Target::DocPreset(id) if exists(ctx, id) => Ok(Some(id)),
            _ => Err(throw(ctx, "invalidObject", "Documents", "add", "")),
        };
    }
    let Some(s) = given.as_string() else {
        return Ok(None);
    };
    let name = s.to_std_string_escaped();
    match named(ctx, &name) {
        Some(id) => Ok(Some(id)),
        None => Err(throw(
            ctx,
            "invalidParameter",
            "Documents",
            "add",
            &format!("DocumentPreset, but received \"{name}\"."),
        )),
    }
}

/// The first plain object of `args` (no array, enumeration or object of
/// the model): `withProperties`.
fn properties_of(ctx: &mut Context, args: &[JsValue]) -> Option<JsObject> {
    for a in args {
        let Some(o) = a.as_object() else { continue };
        if o.is_array() || super::enum_of(&o).is_some() || dom_ref_of(a, ctx).is_some() {
            continue;
        }
        return Some(o);
    }
    None
}

/// `withProperties.documentPreferences` over paged's settings: the members
/// `NewDocument` takes go into it, the others into the object returned,
/// to be written through the new document's setup once it is made.
fn take_setup(
    ctx: &mut Context,
    given: &JsObject,
    spec: &mut Map<String, Value>,
) -> JsResult<JsObject> {
    let per = match script_unit(ctx)? {
        "ruler" => 1.0,
        u => points_per(u),
    };
    let rest = boa_engine::object::ObjectInitializer::new(ctx).build();
    for key in given.own_property_keys(ctx)? {
        let k = match &key {
            boa_engine::property::PropertyKey::String(s) => s.to_std_string_escaped(),
            _ => continue,
        };
        let v = given.get(key.clone(), ctx)?;
        if let (Some((slot, at)), Some(n)) = (spec_slot(&k), v.as_number()) {
            match at {
                None => {
                    spec.insert(slot.into(), json!(n * per));
                }
                Some(i) => {
                    if let Some(a) = spec.get_mut(slot).and_then(Value::as_array_mut) {
                        a[i] = json!(n * per);
                    }
                }
            }
            continue;
        }
        match (k.as_str(), v.as_number(), v.as_boolean()) {
            ("pagesPerDocument", Some(n), _) => {
                spec.insert("pages".into(), json!(n.max(1.0) as u32));
            }
            ("facingPages", _, Some(b)) => {
                spec.insert("facing".into(), json!(b));
            }
            ("pageOrientation", ..) if enum_arg(&v, "PageOrientation").is_some() => {
                let w = spec["widthPt"].as_f64().unwrap_or(0.0);
                let h = spec["heightPt"].as_f64().unwrap_or(0.0);
                if enum_arg(&v, "PageOrientation") != Some(orientation(w, h)) {
                    spec.insert("widthPt".into(), json!(h));
                    spec.insert("heightPt".into(), json!(w));
                }
            }
            ("intent", ..) => {
                refuse_intent(ctx, &v)?;
                rest.set(JsString::from(k), v, false, ctx)?;
            }
            _ => {
                rest.set(JsString::from(k), v, false, ctx)?;
            }
        }
    }
    Ok(rest)
}

/// `app.documents.add(showingWindow, documentPreset, withProperties)`: a
/// new document of paged's (`paged.create`, engine ADR 1357). Its setup is
/// the preset's (an object or a name); without one, or when properties
/// are given (InDesign then takes no preset's values), that of
/// `app.documentPreferences` and `app.marginPreferences`, under
/// `withProperties.documentPreferences`. The other properties are written
/// through the new document's members. A web or mobile intent, a primary
/// text frame, or document margins for pages to come are refused before
/// anything is made.
pub(crate) fn add_document(ctx: &mut Context, args: &[JsValue]) -> JsResult<JsValue> {
    let preset = preset_arg(ctx, args.get_or_undefined(1))?;
    let props = properties_of(ctx, args);
    let store = match (preset, &props) {
        (Some(id), None) => Store::Preset(id),
        _ => Store::App("DocumentPreference"),
    };
    let mut spec = new_document(ctx, store)?;
    let dc = store_class(store);
    let intent = raw(ctx, store, dc, "intent")?;
    refuse_intent(ctx, &intent)?;
    if raw(ctx, store, dc, "createPrimaryTextFrame")?.as_boolean() == Some(true) {
        return Err(unsupported(
            ctx,
            "DocumentPreset",
            "createPrimaryTextFrame",
            "primary-text-frame",
            "paged makes no primary text frame",
        ));
    }
    // The setup paged's create does not take, written once it is made.
    let after = boa_engine::object::ObjectInitializer::new(ctx).build();
    let start = number(ctx, store, dc, "startPageNumber")?;
    if start != 1.0 {
        after.set(js_string!("startPageNumber"), start, false, ctx)?;
    }
    for flag in ["documentBleedUniformSize", "documentSlugUniformSize"] {
        let v = raw(ctx, store, dc, flag)?;
        after.set(JsString::from(flag), v, false, ctx)?;
    }
    if let Store::App(_) = store {
        let v = raw(ctx, store, dc, "overprintBlack")?;
        if v.as_boolean() == Some(false) {
            after.set(js_string!("overprintBlack"), v, false, ctx)?;
        }
    }
    let mut others: Vec<(String, JsValue)> = Vec::new();
    if let Some(p) = &props {
        for key in p.own_property_keys(ctx)? {
            let k = match &key {
                boa_engine::property::PropertyKey::String(s) => s.to_std_string_escaped(),
                _ => continue,
            };
            let v = p.get(key.clone(), ctx)?;
            match k.as_str() {
                "documentPreferences" => {
                    if let Some(o) = v.as_object().filter(|o| !o.is_array()) {
                        let rest = take_setup(ctx, &o, &mut spec)?;
                        write_all(ctx, &after, &rest, &[])?;
                    }
                }
                "marginPreferences" => {
                    return Err(unsupported(
                        ctx,
                        "Document",
                        "marginPreferences",
                        "document-margin-preferences",
                        "paged keeps margins per page, not for pages to come",
                    ))
                }
                _ => others.push((k, v)),
            }
        }
    }
    let options = model::json(ctx, &Value::Object(spec));
    let handle = model::call(ctx, "create", &[options])
        .map_err(|e| host_error(ctx, &e, "Documents", "add"))?;
    let handle = handle.as_number().unwrap_or(0.0) as u32;
    if args.first().and_then(JsValue::as_boolean) != Some(false) {
        super::coll::windowed(ctx, handle)?;
    }
    let document = doc::document(ctx, handle)?;
    let Some(d) = document.as_object() else {
        return Ok(document);
    };
    let prefs = d.get(js_string!("documentPreferences"), ctx)?;
    if let Some(p) = prefs.as_object() {
        write_all(ctx, &p, &after, &[])?;
    }
    for (k, v) in others {
        d.set(JsString::from(k), v, true, ctx)?;
    }
    Ok(document)
}

// ── a document's setup ─────────────────────────────────────────────────

/// Points per unit of a document's length member.
fn doc_points_per(ctx: &mut Context, doc: u32, member: &MemberDef) -> JsResult<f64> {
    Ok(match member_unit(ctx, member)? {
        None => 1.0,
        Some("ruler") => {
            let (h, v) = ruler_units(ctx, doc)?;
            points_per(if member.units == Units::V { v } else { h })
        }
        Some(u) => points_per(u),
    })
}

/// A page's bounds, in points (`[top, left, bottom, right]`) from the
/// document's rulers.
fn bounds_of(ctx: &mut Context, doc: u32, page: &str) -> JsResult<[f64; 4]> {
    let v = model::get(ctx, doc, page, "pageBounds", Some("pt"))?;
    let mut b = [0.0; 4];
    if let Some(a) = v.as_array() {
        for (slot, x) in b.iter_mut().zip(a) {
            *slot = x.as_f64().unwrap_or(0.0);
        }
    }
    Ok(b)
}

/// The document's page size: its first page's, in points.
fn doc_size(ctx: &mut Context, doc: u32) -> JsResult<(f64, f64)> {
    let Some(first) = model::items(ctx, doc, "doc", "pages")?.into_iter().next() else {
        return Ok((0.0, 0.0));
    };
    let b = bounds_of(ctx, doc, &first)?;
    Ok((b[3] - b[1], b[2] - b[0]))
}

/// Every page of the document's size resized to `w` × `h` points: a
/// left-hand page of facing pages keeps its spine (right) edge, every
/// other page its left edge, and every page its top. A page's bounds are
/// read just before it is resized: the rulers' origin moves with the
/// spread's edge.
fn resize(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    w: f64,
    h: f64,
) -> JsResult<()> {
    let (ow, oh) = doc_size(ctx, doc)?;
    let facing = model::get(ctx, doc, "doc", "facingPages", None)?
        .as_bool()
        .unwrap_or(false);
    let pages = model::items(ctx, doc, "doc", "pages")?;
    for (i, page) in pages.iter().enumerate() {
        let b = bounds_of(ctx, doc, page)?;
        let (pw, ph) = (b[3] - b[1], b[2] - b[0]);
        if (pw - ow).abs() > 0.01 || (ph - oh).abs() > 0.01 {
            continue;
        }
        let left_hand = facing && i % 2 == 1;
        let (l, r) = if left_hand {
            (b[3] - w, b[3])
        } else {
            (b[1], b[1] + w)
        };
        let bounds = json!([b[0], l, b[0] + h, r]);
        model::set(ctx, doc, page, "pageBounds", &bounds, Some("pt"))
            .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    // Engine ADR 1378 — the size new pages take moves with them.
    for (path, pt) in [("documentPageWidth", w), ("documentPageHeight", h)] {
        model::set(ctx, doc, "doc", path, &json!(pt), Some("pt"))
            .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    Ok(())
}

/// The smallest and the largest page side InDesign takes, in points.
const PAGE_SIDE: (f64, f64) = (1.0, 15552.0);

fn doc_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    let (doc, _) = live(ctx, r, member.name)?;
    match resolver {
        "page-size" => {
            let (w, h) = doc_size(ctx, doc)?;
            let pt = if member.name == "pageWidth" { w } else { h };
            Ok(JsValue::from(pt / doc_points_per(ctx, doc, member)?))
        }
        "page-orientation" => {
            let (w, h) = doc_size(ctx, doc)?;
            let o = orientation(w, h);
            Ok(enum_named(ctx, "PageOrientation", o).map_or(JsValue::undefined(), JsValue::from))
        }
        "start-page-number" => {
            let start = model::call_json(ctx, "firstNumber", &[JsValue::from(doc)])?;
            Ok(JsValue::from(start.as_f64().unwrap_or(1.0)))
        }
        "document-intent" => Ok(enum_named(ctx, "DocumentIntentOptions", "PRINT_INTENT")
            .map_or(JsValue::undefined(), JsValue::from)),
        "uniform-size" => uniform(ctx, doc, member.name).map(JsValue::from),
        "pages-per-document" => Ok(JsValue::from(
            model::items(ctx, doc, "doc", "pages")?.len() as u32
        )),
        "bleed-offset" => {
            let row = offset_row(member.name);
            let unit = member_unit(ctx, member)?;
            let v = model::get(ctx, doc, "doc", row, unit)
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            Ok(JsValue::from(v.as_f64().unwrap_or(0.0)))
        }
        _ => Err(super::not_run(ctx, class, member, member.bind)),
    }
}

/// Whether a document's bleed (slug) has a uniform size: kept for the
/// session; a document starts with InDesign's (the bleed's on, the slug's
/// off).
fn uniform(ctx: &mut Context, doc: u32, flag: &str) -> JsResult<bool> {
    let key = format!("doc{doc}.{flag}");
    Ok(
        match with_state(ctx, |s| s.session.prefs.get(&key).cloned()) {
            Some(Stored::Json(v)) => v.as_bool().unwrap_or(false),
            _ => flag == "documentBleedUniformSize",
        },
    )
}

/// paged's row of a bleed or slug offset of InDesign's.
fn offset_row(member: &str) -> &'static str {
    match member {
        "documentBleedTopOffset" => "documentBleedTop",
        "documentBleedBottomOffset" => "documentBleedBottom",
        "documentBleedInsideOrLeftOffset" => "documentBleedInsideOrLeft",
        "documentBleedOutsideOrRightOffset" => "documentBleedOutsideOrRight",
        "slugTopOffset" => "documentSlugTop",
        "slugBottomOffset" => "documentSlugBottom",
        "slugInsideOrLeftOffset" => "documentSlugInsideOrLeft",
        _ => "documentSlugRightOrOutside",
    }
}

fn doc_set(
    ctx: &mut Context,
    r: &DomRef,
    class: &'static ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, _) = live(ctx, r, member.name)?;
    let bind = member.bind;
    let resolver = match bind {
        crate::description::Bind::Native { resolver } => resolver,
        _ => return Err(super::not_run(ctx, class, member, bind)),
    };
    match resolver {
        "page-size" => {
            let Stored::Json(v) = checked(ctx, class, member, value)? else {
                return Ok(());
            };
            let pt = v.as_f64().unwrap_or(0.0) * doc_points_per(ctx, doc, member)?;
            if !(PAGE_SIDE.0..=PAGE_SIDE.1).contains(&pt) {
                return Err(throw(ctx, "outOfRange", class.name, member.name, ""));
            }
            let (w, h) = doc_size(ctx, doc)?;
            let (w, h) = if member.name == "pageWidth" {
                (pt, h)
            } else {
                (w, pt)
            };
            resize(ctx, doc, class, member, w, h)
        }
        "page-orientation" => {
            let Some(want) = enum_arg(value, "PageOrientation") else {
                checked(ctx, class, member, value)?;
                return Ok(());
            };
            let (w, h) = doc_size(ctx, doc)?;
            if orientation(w, h) != want && w != h {
                resize(ctx, doc, class, member, h, w)?;
            }
            Ok(())
        }
        "start-page-number" => {
            let n = value.as_number().filter(|n| *n >= 1.0 && n.fract() == 0.0);
            let Some(n) = n else {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Long Integer (1 - 999999), but received {received}."),
                ));
            };
            // The first section's start; a document without a section gets
            // one at its first page, as InDesign's first section is.
            let pages = model::items(ctx, doc, "doc", "pages")?;
            let made = match pages.first() {
                Some(page) => {
                    let args = [
                        JsValue::from(doc),
                        JsValue::from(boa_engine::JsString::from(page.as_str())),
                        JsValue::from(n),
                    ];
                    model::call(ctx, "numberFrom", &args)?.to_boolean()
                }
                None => false,
            };
            if made {
                return Ok(());
            }
            Err(unsupported(
                ctx,
                class.name,
                member.name,
                "start-page-number",
                "paged's model made no numbering section",
            ))
        }
        "document-intent" => match enum_arg(value, "DocumentIntentOptions") {
            Some("PRINT_INTENT") => Ok(()),
            Some(_) => Err(unsupported(
                ctx,
                class.name,
                member.name,
                "document-intent",
                "paged makes print documents",
            )),
            None => checked(ctx, class, member, value).map(|_| ()),
        },
        "uniform-size" => {
            let stored = checked(ctx, class, member, value)?;
            let key = format!("doc{doc}.{}", member.name);
            with_state(ctx, |s| s.session.prefs.insert(key, stored));
            // Turned on, the other three offsets take the top one's value.
            if let (Some(group), Some(true)) = (uniform_flag(member.name), value.as_boolean()) {
                let top = model::get(ctx, doc, "doc", offset_row(group[0]), None)?;
                for m in &group[1..] {
                    model::set(ctx, doc, "doc", offset_row(m), &top, None)
                        .map_err(|e| invalid(ctx, &e, class, member))?;
                }
            }
            Ok(())
        }
        "pages-per-document" => {
            let n = value.as_number().filter(|n| *n >= 1.0 && n.fract() == 0.0);
            let Some(n) = n else {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Long Integer (1 - 9999), but received {received}."),
                ));
            };
            let pages = model::items(ctx, doc, "doc", "pages")?;
            let fail = |ctx: &mut Context, e: &boa_engine::JsError| invalid(ctx, e, class, member);
            for _ in pages.len()..n as usize {
                model::add(ctx, doc, "doc", "pages", &json!({}), None)
                    .map_err(|e| fail(ctx, &e))?;
            }
            for page in pages.iter().skip(n as usize).rev() {
                model::invoke(ctx, doc, page, "delete", &[], None).map_err(|e| fail(ctx, &e))?;
            }
            Ok(())
        }
        "bleed-offset" => {
            let Stored::Json(v) = checked(ctx, class, member, value)? else {
                return Ok(());
            };
            let unit = member_unit(ctx, member)?;
            let rows: Vec<&str> = match uniform_group(member.name) {
                Some((flag, group)) if uniform(ctx, doc, flag)? => {
                    group.iter().map(|m| offset_row(m)).collect()
                }
                _ => vec![offset_row(member.name)],
            };
            for row in rows {
                model::set(ctx, doc, "doc", row, &v, unit)
                    .map_err(|e| invalid(ctx, &e, class, member))?;
            }
            Ok(())
        }
        _ => Err(super::not_run(ctx, class, member, bind)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_named_in_either_orientation() {
        assert_eq!(size_name(595.2756, 841.8898), "A4");
        assert_eq!(size_name(841.8898, 595.2756), "A4");
        assert_eq!(size_name(612.0, 792.0), "Letter");
        assert_eq!(size_name(400.0, 600.0), "Custom");
    }

    #[test]
    fn a_square_page_is_portrait() {
        assert_eq!(orientation(500.0, 500.0), "PORTRAIT");
        assert_eq!(orientation(600.0, 400.0), "LANDSCAPE");
    }
}
