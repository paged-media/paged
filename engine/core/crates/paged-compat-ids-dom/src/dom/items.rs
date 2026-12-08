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

//! Page items, layers, masters, swatches, styles and the preferences
//! objects (engine ADR 1341): InDesign's members mapped onto paged's own
//! object model — `add` of its collections, `transform`, `fit`, `place`,
//! `delete`, `duplicate`, `reorder`, `ungroup`, labels by key — with
//! InDesign's argument shapes, enumerations and angle sense. Nothing here
//! moves, fits or creates an item itself: each is one call of the model.

use boa_engine::object::builtins::JsArray;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsString, JsValue, Source};
use serde_json::{json, Value};

use super::coll::{self, Coll, Source as CollSource};
use super::convert::{member_unit, ruler_units, script_unit};
use super::doc::{self, host_error, invalid, live, reference};
use super::{
    dom_object, dom_ref_of, enum_arg, enum_named, find_member, not_run, received, unsupported,
    DomRef, Target,
};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::model;

/// An object of the adapter of class `class` over a paged object: a
/// document's or a page's preferences.
fn own_view(
    ctx: &mut Context,
    r: &DomRef,
    class: &str,
    doc: u32,
    address: &str,
) -> JsResult<JsValue> {
    let c = super::class_index(class);
    Ok(dom_object(
        ctx,
        DomRef {
            class: c,
            specifier: format!("{}/{}", r.specifier, CLASSES[c].specifier),
            target: Target::Doc {
                doc,
                address: address.to_string(),
            },
        },
    )?
    .into())
}

/// A property of a page item, a page or a document the adapter answers.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    doc: u32,
    address: &str,
) -> JsResult<JsValue> {
    if let Some(answer) = super::jobs::get(ctx, r, resolver, doc) {
        return answer;
    }
    match resolver {
        // InDesign counts degrees counter-clockwise; paged's row clockwise
        // (y points down).
        "rotation-angle" => {
            let v = model::get(ctx, doc, address, "frameRotationAngle", None)
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            let deg = v.as_f64().unwrap_or(0.0);
            Ok(JsValue::from(if deg == 0.0 { 0.0 } else { -deg }))
        }
        "margin-preferences" => own_view(ctx, r, "MarginPreference", doc, address),
        "view-preferences" => own_view(ctx, r, "ViewPreference", doc, "doc"),
        "document-preferences" => own_view(ctx, r, "DocumentPreference", doc, "doc"),
        "text-frame-preferences" => own_view(ctx, r, "TextFramePreference", doc, address),
        "text-wrap-preferences" => own_view(ctx, r, "TextWrapPreference", doc, address),
        "anchored-object-settings" => own_view(ctx, r, "AnchoredObjectSetting", doc, address),
        "content-type" => {
            let name = content_type(ctx, doc, address)?;
            Ok(enum_named(ctx, "ContentType", name).map_or(JsValue::undefined(), JsValue::from))
        }
        "page-side" => page_side(ctx, doc, address),
        "properties" => properties(ctx, r),
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// What a page item holds, as InDesign's `ContentType` names it: a text
/// frame text, a frame with a picture (paged's `imageUri`) graphics, any
/// other nothing yet (engine ADR 1349).
fn content_type(ctx: &mut Context, doc: u32, address: &str) -> JsResult<&'static str> {
    if address.starts_with("textFrame:") {
        return Ok("TEXT_TYPE");
    }
    let image = model::get(ctx, doc, address, "imageUri", None).unwrap_or(Value::Null);
    Ok(if image.as_str().is_some_and(|s| !s.is_empty()) {
        "GRAPHIC_TYPE"
    } else {
        "UNASSIGNED"
    })
}

/// `contentType =`: what the item holds already; another content is a frame
/// of another kind, which paged does not convert yet (counted).
fn set_content_type(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    doc: u32,
    address: &str,
    value: &JsValue,
) -> JsResult<()> {
    let Some(want) = enum_arg(value, "ContentType") else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("ContentType enumerator, but received {received}."),
        ));
    };
    if content_type(ctx, doc, address)? == want {
        return Ok(());
    }
    Err(unsupported(
        ctx,
        class.name,
        member.name,
        "content-type",
        "a frame's content kind is not converted by paged's model yet",
    ))
}

/// A page's side of its spread: single-sided unless the document has
/// facing pages, then by its position (page 1 is a right-hand page).
fn page_side(ctx: &mut Context, doc: u32, page: &str) -> JsResult<JsValue> {
    let facing = model::get(ctx, doc, "doc", "facingPages", None)?
        .as_bool()
        .unwrap_or(false);
    let name = if !facing {
        "SINGLE_SIDED"
    } else {
        let pages = model::items(ctx, doc, "doc", "pages")?;
        match pages.iter().position(|p| p == page) {
            Some(i) if i % 2 == 1 => "LEFT_HAND",
            _ => "RIGHT_HAND",
        }
    };
    Ok(enum_named(ctx, "PageSideOptions", name).map_or(JsValue::undefined(), JsValue::from))
}

/// Every property member of `r`'s class (and its bases) that reads, as one
/// object: what InDesign's `properties` answers. A member that throws, or
/// answers a collection, is left out.
fn properties(ctx: &mut Context, r: &DomRef) -> JsResult<JsValue> {
    let obj = dom_object(ctx, r.clone())?;
    let out = boa_engine::object::ObjectInitializer::new(ctx).build();
    let mut at = Some(&CLASSES[r.class]);
    let mut seen: Vec<&str> = Vec::new();
    while let Some(c) = at {
        for m in c.members {
            if m.kind == crate::description::MemberKind::Method
                || matches!(m.name, "properties" | "parent")
                || seen.contains(&m.name)
                || crate::generated::COLLECTIONS.iter().any(|x| x.name == m.ty)
            {
                continue;
            }
            seen.push(m.name);
            if let Ok(v) = obj.get(JsString::from(m.name), ctx) {
                out.set(JsString::from(m.name), v, false, ctx)?;
            }
        }
        at = c
            .extends
            .and_then(|base| CLASSES.iter().find(|x| x.name == base));
    }
    Ok(out.into())
}

/// `properties = {…}`: each property set, in order.
fn set_properties(ctx: &mut Context, r: &DomRef, value: &JsValue) -> JsResult<()> {
    let Some(src) = value.as_object() else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            CLASSES[r.class].name,
            "properties",
            &format!("Object, but received {received}."),
        ));
    };
    let obj = dom_object(ctx, r.clone())?;
    let keys = src.own_property_keys(ctx)?;
    for k in keys {
        let name = JsValue::from(k.clone()).to_string(ctx)?;
        let v = src.get(k, ctx)?;
        obj.set(name, v, true, ctx)?;
    }
    Ok(())
}

/// A writable member the adapter answers.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if member.bind
        == (crate::description::Bind::Native {
            resolver: "properties",
        })
    {
        return set_properties(ctx, r, value);
    }
    let (doc, address) = live(ctx, r, member.name)?;
    if member.bind
        == (crate::description::Bind::Native {
            resolver: "content-type",
        })
    {
        return set_content_type(ctx, class, member, doc, &address, value);
    }
    let Some(target) = value.as_number() else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Number, but received {received}."),
        ));
    };
    // `rotationAngle = a`: turned by the difference about the top-left of
    // its outer bounds, as InDesign 20.0.1 turns it.
    let now = model::get(ctx, doc, &address, "frameRotationAngle", None)?
        .as_f64()
        .unwrap_or(0.0);
    let by = target + now;
    if by != 0.0 {
        // The top-left of the item's own outer box, turned with it.
        let about = json!({ "anchor": "TopLeftAnchor", "own": true, "stroke": true });
        model::invoke(
            ctx,
            doc,
            &address,
            "transform",
            &[json!({ "rotate": by }), about],
            None,
        )
        .map_err(|e| invalid(ctx, &e, class, member))?;
    }
    Ok(())
}

/// Argument `i` as text, or InDesign's 30477.
fn text(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
    i: usize,
) -> JsResult<String> {
    match args.get_or_undefined(i).as_string() {
        Some(s) => Ok(s.to_std_string_escaped()),
        None => {
            let received = received(ctx, args.get_or_undefined(i))?;
            Err(throw(
                ctx,
                "invalidParameter",
                class.name,
                member.name,
                &format!("String, but received {received}."),
            ))
        }
    }
}

/// `[x, y]` a script passed, as numbers.
fn pair(ctx: &mut Context, v: &JsValue) -> JsResult<Option<(f64, f64)>> {
    let Some(o) = v.as_object().filter(|o| o.is_array()) else {
        return Ok(None);
    };
    let a = JsArray::from_object(o)?;
    if a.length(ctx)? != 2 {
        return Ok(None);
    }
    let x = a.get(0, ctx)?.to_number(ctx)?;
    let y = a.get(1, ctx)?.to_number(ctx)?;
    Ok(Some((x, y)))
}

/// paged's fitting mode of a `FitOptions` value.
fn fit_mode(name: &str) -> Option<&'static str> {
    Some(match name {
        "CONTENT_TO_FRAME" => "ContentToFrame",
        "CENTER_CONTENT" => "CenterContent",
        "PROPORTIONALLY" => "Proportionally",
        "FILL_PROPORTIONALLY" => "FillProportionally",
        "FRAME_TO_CONTENT" => "FrameToContent",
        "CONTENT_AWARE_FIT" => "ContentAwareFit",
        _ => return None,
    })
}

/// paged's anchor of an `AnchorPoint` value.
fn anchor(name: &str) -> &'static str {
    match name {
        "TOP_LEFT_ANCHOR" => "TopLeftAnchor",
        "TOP_CENTER_ANCHOR" => "TopCenterAnchor",
        "TOP_RIGHT_ANCHOR" => "TopRightAnchor",
        "LEFT_CENTER_ANCHOR" => "LeftCenterAnchor",
        "RIGHT_CENTER_ANCHOR" => "RightCenterAnchor",
        "BOTTOM_LEFT_ANCHOR" => "BottomLeftAnchor",
        "BOTTOM_CENTER_ANCHOR" => "BottomCenterAnchor",
        "BOTTOM_RIGHT_ANCHOR" => "BottomRightAnchor",
        _ => "CenterAnchor",
    }
}

/// A method of a page item, a page, a layer, a master, a swatch or the
/// application.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    if resolver == "do-script" {
        return do_script(ctx, class, member, args);
    }
    let (doc, address) = live(ctx, r, member.name)?;
    let fail =
        |ctx: &mut Context, e: &boa_engine::JsError| host_error(ctx, e, class.name, member.name);
    match resolver {
        "insert-label" => {
            let key = text(ctx, class, member, args, 0)?;
            let value = text(ctx, class, member, args, 1)?;
            // An empty value removes the label, as InDesign's does.
            let v = if value.is_empty() {
                Value::Null
            } else {
                Value::String(value)
            };
            model::set(ctx, doc, &address, &format!("labels[{key}]"), &v, None)
                .map_err(|e| invalid(ctx, &e, class, member))?;
            Ok(JsValue::undefined())
        }
        "extract-label" => {
            let key = text(ctx, class, member, args, 0)?;
            let v = model::get(ctx, doc, &address, &format!("labels[{key}]"), None)
                .map_err(|e| fail(ctx, &e))?;
            Ok(JsString::from(v.as_str().unwrap_or("")).into())
        }
        "apply-object-style" => {
            let m = find_member(r.class, "appliedObjectStyle").expect("described");
            doc::set(ctx, r, class, m, args.get_or_undefined(0))?;
            Ok(JsValue::undefined())
        }
        "move" => {
            let unit = script_unit(ctx)?;
            let to = pair(ctx, args.get_or_undefined(0))?;
            let by = pair(ctx, args.get_or_undefined(1))?;
            let change = match (to, by) {
                // To a place: the top-left of its outer bounds (its stroke
                // included) goes there, as InDesign moves it.
                (Some((x, y)), _) => {
                    let vb = model::get(ctx, doc, &address, "visibleBounds", Some(unit))?;
                    match vb.as_array().map(Vec::as_slice) {
                        Some([t, l, ..]) => {
                            let (t, l) = (t.as_f64().unwrap_or(0.0), l.as_f64().unwrap_or(0.0));
                            json!({ "translate": [x - l, y - t] })
                        }
                        _ => json!({ "moveTo": [x, y] }),
                    }
                }
                (None, Some((dx, dy))) => json!({ "translate": [dx, dy] }),
                (None, None) if args.get_or_undefined(0).is_object() => {
                    return Err(unsupported(
                        ctx,
                        class.name,
                        member.name,
                        "move-to-object",
                        "moving onto a page, a spread or a layer: pass [x, y]",
                    ))
                }
                _ => return Ok(JsValue::undefined()),
            };
            model::invoke(
                ctx,
                doc,
                &address,
                "transform",
                &[change, Value::Null],
                Some(unit),
            )
            .map_err(|e| invalid(ctx, &e, class, member))?;
            Ok(JsValue::undefined())
        }
        "resize" => resize(ctx, class, member, doc, &address, args),
        "duplicate" => {
            let made = model::invoke(ctx, doc, &address, "duplicate", &[json!(0), json!(0)], None)
                .map_err(|e| fail(ctx, &e))?;
            let copy = model::strings(&made).into_iter().next().unwrap_or_default();
            if copy.is_empty() {
                return Err(throw(
                    ctx,
                    "host",
                    class.name,
                    member.name,
                    "the engine refused the copy",
                ));
            }
            let unit = script_unit(ctx)?;
            let to = pair(ctx, args.get_or_undefined(0))?;
            let by = pair(ctx, args.get_or_undefined(1))?;
            let change = match (to, by) {
                (Some((x, y)), _) => Some(json!({ "moveTo": [x, y] })),
                (None, Some((dx, dy))) => Some(json!({ "translate": [dx, dy] })),
                _ => None,
            };
            if let Some(change) = change {
                model::invoke(
                    ctx,
                    doc,
                    &copy,
                    "transform",
                    &[change, Value::Null],
                    Some(unit),
                )
                .map_err(|e| invalid(ctx, &e, class, member))?;
            }
            reference(ctx, doc, &copy)
        }
        "remove" => {
            model::invoke(ctx, doc, &address, "delete", &[], None).map_err(|e| fail(ctx, &e))?;
            Ok(JsValue::undefined())
        }
        "fit" => {
            let given = args.get_or_undefined(0);
            let Some(option) = enum_arg(given, "FitOptions") else {
                let received = received(ctx, given)?;
                return Err(throw(
                    ctx,
                    "invalidParameter",
                    class.name,
                    member.name,
                    &format!("FitOptions enumerator, but received {received}."),
                ));
            };
            let mode = match option {
                "APPLY_FRAME_FITTING_OPTIONS" => {
                    let v = model::get(ctx, doc, &address, "frameFittingType", None)?;
                    match v.as_str().filter(|s| !s.is_empty() && *s != "None") {
                        Some(m) => m.to_string(),
                        None => return Ok(JsValue::undefined()),
                    }
                }
                other => fit_mode(other).unwrap_or("Proportionally").to_string(),
            };
            model::invoke(ctx, doc, &address, "fit", &[json!(mode)], None)
                .map_err(|e| invalid(ctx, &e, class, member))?;
            Ok(JsValue::undefined())
        }
        "place" => {
            // An IDML snippet onto a page (engine ADR 1354).
            let snippet = super::doc::path_of(ctx, args.get_or_undefined(0))?.is_some_and(|p| {
                p.extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("idms"))
            });
            if snippet && address.starts_with("page:") {
                return super::jobs::place_snippet(ctx, class, member, doc, &address, args);
            }
            if address.starts_with("page:") {
                return Err(unsupported(
                    ctx,
                    class.name,
                    member.name,
                    "page-place",
                    "placing onto a page makes no frame yet: place into a frame",
                ));
            }
            let path = doc::path_or_error(ctx, class, member, args.get_or_undefined(0))?;
            // InDesign places a picture into a frame at its own size,
            // centred: paged's `CenterContent`.
            model::invoke(
                ctx,
                doc,
                &address,
                "place",
                &[json!(path.as_str()), json!({ "fit": "CenterContent" })],
                None,
            )
            .map_err(|e| fail(ctx, &e))?;
            // InDesign answers the placed graphics; paged's picture is the
            // frame's own content: the frame stands for it.
            let frame = reference(ctx, doc, &address)?;
            Ok(JsArray::from_iter([frame], ctx).into())
        }
        "arrange" => {
            let target = match member.name {
                "bringToFront" => "front",
                "sendToBack" => "back",
                "bringForward" => "forward",
                _ => "backward",
            };
            model::invoke(ctx, doc, &address, "reorder", &[json!(target)], None)
                .map_err(|e| fail(ctx, &e))?;
            Ok(JsValue::undefined())
        }
        "ungroup" => {
            model::invoke(ctx, doc, &address, "ungroup", &[], None).map_err(|e| fail(ctx, &e))?;
            Ok(JsValue::undefined())
        }
        "get-elements" => {
            let me = reference(ctx, doc, &address)?;
            Ok(JsArray::from_iter([me], ctx).into())
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// `resize(in, from, by, values, resizeIndividually, consideringRulerUnits)`:
/// the item's bounds made to the size the method says, the reference point
/// kept, written as paged's `frameBounds` (an unrotated item).
fn resize(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    doc: u32,
    address: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let Some((v0, v1)) = pair(ctx, args.get_or_undefined(3))? else {
        let received = received(ctx, args.get_or_undefined(3))?;
        return Err(throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            &format!("Array of 2 Reals, but received {received}."),
        ));
    };
    let method = enum_arg(args.get_or_undefined(2), "ResizeMethods")
        .unwrap_or("REPLACING_CURRENT_DIMENSIONS_WITH");
    let from = enum_arg(args.get_or_undefined(1), "AnchorPoint").unwrap_or("CENTER_ANCHOR");
    // Points, unless the values are in the rulers' units.
    let ruler = args.get_or_undefined(5).as_boolean() == Some(true);
    let (h, v) = if ruler {
        let (h, v) = ruler_units(ctx, doc)?;
        (points(h), points(v))
    } else {
        (1.0, 1.0)
    };
    let b = model::get(ctx, doc, address, "frameBounds", Some("pt"))?;
    let b: Vec<f64> = b
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_f64).collect())
        .unwrap_or_default();
    let [top, left, bottom, right] = <[f64; 4]>::try_from(b).unwrap_or([0.0; 4]);
    let (w, hh) = (right - left, bottom - top);
    let (nw, nh) = match method {
        "MULTIPLYING_CURRENT_DIMENSIONS_BY" => (w * v0, hh * v1),
        "ADDING_CURRENT_DIMENSIONS_TO" => (w + v0 * h, hh + v1 * v),
        "REPLACING_CURRENT_DIMENSIONS_WITH" => (v0 * h, v1 * v),
        other => {
            return Err(unsupported(
                ctx,
                class.name,
                member.name,
                "resize-method",
                &format!("{other}: paged resizes by replacing, multiplying or adding"),
            ))
        }
    };
    let (fx, fy) = match anchor(from) {
        "TopLeftAnchor" => (0.0, 0.0),
        "TopCenterAnchor" => (0.5, 0.0),
        "TopRightAnchor" => (1.0, 0.0),
        "LeftCenterAnchor" => (0.0, 0.5),
        "RightCenterAnchor" => (1.0, 0.5),
        "BottomLeftAnchor" => (0.0, 1.0),
        "BottomCenterAnchor" => (0.5, 1.0),
        "BottomRightAnchor" => (1.0, 1.0),
        _ => (0.5, 0.5),
    };
    let (ax, ay) = (left + fx * w, top + fy * hh);
    let nl = ax - fx * nw;
    let nt = ay - fy * nh;
    model::set(
        ctx,
        doc,
        address,
        "frameBounds",
        &json!([nt, nl, nt + nh, nl + nw]),
        Some("pt"),
    )
    .map_err(|e| invalid(ctx, &e, class, member))?;
    Ok(JsValue::undefined())
}

/// Points per unit of paged's unit `u`.
fn points(u: &str) -> f64 {
    paged_script::object_model::UNITS
        .iter()
        .find(|(n, _)| *n == u)
        .map_or(1.0, |(_, p)| *p)
}

/// `app.doScript(script, language, withArguments, undoMode, undoName)`: a
/// function called with the arguments, or JavaScript source (text or a
/// file) evaluated, in this run's engine; its answer. The run is one undo
/// step, whatever the mode asks.
fn do_script(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let language = args.get_or_undefined(1);
    if !language.is_undefined() {
        match enum_arg(language, "ScriptLanguage") {
            Some("JAVASCRIPT" | "UNKNOWN") => {}
            _ => {
                return Err(unsupported(
                    ctx,
                    class.name,
                    member.name,
                    "script-language",
                    "paged runs JavaScript (ExtendScript); AppleScript and VBScript are refused",
                ))
            }
        }
    }
    let script = args.get_or_undefined(0).clone();
    let with: Vec<JsValue> = match args
        .get_or_undefined(2)
        .as_object()
        .filter(|o| o.is_array())
    {
        Some(o) => {
            let a = JsArray::from_object(o)?;
            let n = a.length(ctx)?;
            let mut out = Vec::new();
            for i in 0..n {
                out.push(a.get(i, ctx)?);
            }
            out
        }
        None => Vec::new(),
    };
    if let Some(f) = script.as_callable() {
        return f.call(&JsValue::undefined(), &with, ctx);
    }
    let source = if let Some(s) = script.as_string() {
        s.to_std_string_escaped()
    } else {
        let path = doc::path_or_error(ctx, class, member, &script)?;
        let bytes = crate::host::with_host(ctx, |h| h.fs().read(&path).ok());
        match bytes {
            Some(b) => String::from_utf8_lossy(&b).into_owned(),
            None => {
                return Err(throw(
                    ctx,
                    "missingFile",
                    class.name,
                    member.name,
                    path.as_str(),
                ))
            }
        }
    };
    ctx.eval(Source::from_bytes(source.as_bytes()))
}

/// The class a collection's items are made as.
fn made_class(c: &Coll) -> &'static str {
    CLASSES[c.class].name
}

/// The first argument that is a plain object (no object of the model, no
/// enumeration, no array): the properties of an `add`.
fn properties_arg(ctx: &mut Context, args: &[JsValue]) -> Option<boa_engine::JsObject> {
    args.iter().find_map(|a| {
        let o = a.as_object()?;
        if o.is_array() || dom_ref_of(a, ctx).is_some() || super::enum_of(&o).is_some() {
            return None;
        }
        Some(o)
    })
}

/// A property of `props` by name, taken out of it.
fn take(
    ctx: &mut Context,
    props: &Option<boa_engine::JsObject>,
    key: &str,
) -> JsResult<Option<JsValue>> {
    let Some(p) = props else {
        return Ok(None);
    };
    let k = JsString::from(key);
    if !p.has_own_property(k.clone(), ctx)? {
        return Ok(None);
    }
    let v = p.get(k.clone(), ctx)?;
    p.delete_property_or_throw(k, ctx)?;
    Ok(Some(v))
}

/// `collection.add(…)`: an item of paged's model made by the collection's
/// `add` (engine ADR 1340), the properties paged takes at creation mapped
/// onto paged's, then every other property written through the new
/// object's own members.
pub(crate) fn collection_add(ctx: &mut Context, c: &Coll, args: &[JsValue]) -> JsResult<JsValue> {
    let class = made_class(c);
    let coll_name = CLASSES[c.class].collection.unwrap_or("");
    if let CollSource::Documents = c.source {
        return add_document(ctx, args);
    }
    if let CollSource::PreflightProcesses = c.source {
        return super::jobs::add_process(ctx, args);
    }
    let CollSource::Model { doc, address, name } = &c.source else {
        return Err(unsupported(
            ctx,
            coll_name,
            "add",
            "collection-add",
            "this collection takes no new items in paged",
        ));
    };
    let (doc, owner, name) = (*doc, address.clone(), *name);
    // A footnote: paged's insertFootnote at the insertion point.
    if class == "Footnote" {
        return super::footnotes::add(ctx, doc, &owner);
    }
    // A rectangle anchored in the text: paged's insertAnchoredFrame at the
    // insertion point, inline, sized by its geometricBounds in the script's
    // unit (engine ADR 1349).
    if class == "Rectangle" && name == "anchoredFrames" {
        let props = properties_arg(ctx, args);
        let per = super::convert::points_per(super::convert::script_unit(ctx)?);
        let mut size = (72.0, 72.0);
        if let Some(b) = take(ctx, &props, "geometricBounds")? {
            if let Some(o) = b.as_object().filter(|o| o.is_array()) {
                let a = boa_engine::object::builtins::JsArray::from_object(o.clone())?;
                let n = |v: JsValue, ctx: &mut Context| v.to_number(ctx);
                let (y1, x1) = (n(a.get(0, ctx)?, ctx)?, n(a.get(1, ctx)?, ctx)?);
                let (y2, x2) = (n(a.get(2, ctx)?, ctx)?, n(a.get(3, ctx)?, ctx)?);
                size = ((x2 - x1).abs() * per, (y2 - y1).abs() * per);
            }
        }
        let made = model::invoke(
            ctx,
            doc,
            &owner,
            "insertAnchoredFrame",
            &[serde_json::json!(size.0), serde_json::json!(size.1)],
            None,
        )
        .map_err(|e| super::doc::host_error(ctx, &e, "Rectangles", "add"))?;
        let Some(address) = model::address_of(&made) else {
            return Err(throw(
                ctx,
                "host",
                "Rectangles",
                "add",
                "the engine anchored no frame",
            ));
        };
        return super::doc::reference(ctx, doc, &address);
    }
    // A table: paged's insertTable at the story's end (engine ADR 1349).
    if class == "Table" {
        let props = properties_arg(ctx, args);
        let (made, taken) = super::tables::add(ctx, doc, &owner, &props)?;
        let rest = match props {
            Some(p) => {
                let copy = boa_engine::object::ObjectInitializer::new(ctx).build();
                for k in p.own_property_keys(ctx)? {
                    let key = JsValue::from(k.clone())
                        .to_string(ctx)?
                        .to_std_string_escaped();
                    if taken.contains(&key.as_str()) {
                        continue;
                    }
                    let v = p.get(k.clone(), ctx)?;
                    copy.set(k, v, false, ctx)?;
                }
                Some(copy)
            }
            None => None,
        };
        return finish(ctx, doc, &made, rest);
    }
    let schema = doc::schema_of_address(&owner);
    let takes = crate::model::model_collection(schema, name).and_then(|m| m.add);
    if takes.is_none() {
        return Err(unsupported(
            ctx,
            coll_name,
            "add",
            "collection-add",
            &format!("paged's {schema}.{name} takes no new items"),
        ));
    }
    // A copy of the properties: the ones taken at creation leave it.
    let given = properties_arg(ctx, args);
    let props = match given {
        Some(p) => {
            let copy = boa_engine::object::ObjectInitializer::new(ctx).build();
            let keys = p.own_property_keys(ctx)?;
            for k in keys {
                let v = p.get(k.clone(), ctx)?;
                copy.set(k, v, false, ctx)?;
            }
            Some(copy)
        }
        None => None,
    };
    let mut paged = serde_json::Map::new();
    let unit = script_unit(ctx)?;
    let item_class = &CLASSES[c.class];
    match class {
        "Group" => {
            let items = args
                .first()
                .and_then(|a| a.as_object())
                .filter(|o| o.is_array());
            let mut list = Vec::new();
            if let Some(o) = items {
                let a = JsArray::from_object(o)?;
                for i in 0..a.length(ctx)? {
                    if let Some(DomRef {
                        target: Target::Doc { address, .. },
                        ..
                    }) = dom_ref_of(&a.get(i, ctx)?, ctx)
                    {
                        list.push(Value::String(address));
                    }
                }
            }
            paged.insert("items".into(), Value::Array(list));
        }
        "Layer" => {
            if let Some(v) = take(ctx, &props, "name")? {
                paged.insert(
                    "layerName".into(),
                    Value::String(v.to_string(ctx)?.to_std_string_escaped()),
                );
            }
        }
        "Color" | "Swatch" => {
            if let Some(v) = take(ctx, &props, "name")? {
                paged.insert(
                    "name".into(),
                    Value::String(v.to_string(ctx)?.to_std_string_escaped()),
                );
            }
            let space = take(ctx, &props, "space")?
                .and_then(|v| enum_arg(&v, "ColorSpace"))
                .unwrap_or("CMYK");
            let space = match space {
                "RGB" => "RGB",
                "LAB" => "LAB",
                _ => "CMYK",
            };
            paged.insert("space".into(), json!(space));
            let model_name = take(ctx, &props, "model")?
                .and_then(|v| enum_arg(&v, "ColorModel"))
                .unwrap_or("PROCESS");
            paged.insert(
                "model".into(),
                json!(if model_name == "SPOT" {
                    "Spot"
                } else {
                    "Process"
                }),
            );
            let value = match take(ctx, &props, "colorValue")? {
                Some(v) => v.to_json(ctx)?.unwrap_or(Value::Null),
                None => json!(if space == "CMYK" {
                    vec![0, 0, 0, 0]
                } else {
                    vec![0, 0, 0]
                }),
            };
            paged.insert("value".into(), value);
        }
        "ObjectStyle" | "ParagraphStyle" | "CharacterStyle" => {
            if let Some(v) = take(ctx, &props, "name")? {
                paged.insert(
                    "name".into(),
                    Value::String(v.to_string(ctx)?.to_std_string_escaped()),
                );
            }
            // The style it is based on: paged's at creation (engine ADR 1349).
            if let Some(v) = take(ctx, &props, "basedOn")? {
                let based = match dom_ref_of(&v, ctx) {
                    Some(DomRef {
                        target: Target::Doc { address, .. },
                        ..
                    }) => Some(address),
                    _ => match v.as_string() {
                        Some(n) => doc::named(ctx, doc, class, &n.to_std_string_escaped())?,
                        None => None,
                    },
                };
                if let Some(a) = based {
                    paged.insert("basedOn".into(), json!({ "address": a }));
                }
            }
        }
        "MasterSpread" => {
            let prefix = take(ctx, &props, "namePrefix")?;
            let base = take(ctx, &props, "baseName")?;
            let name = take(ctx, &props, "name")?;
            let text = match (name, prefix, base) {
                (Some(n), ..) => n.to_string(ctx)?.to_std_string_escaped(),
                (None, p, b) => {
                    let p = match p {
                        Some(p) => p.to_string(ctx)?.to_std_string_escaped(),
                        None => next_prefix(ctx, doc)?,
                    };
                    let b = match b {
                        Some(b) => b.to_string(ctx)?.to_std_string_escaped(),
                        None => "Master".to_string(),
                    };
                    format!("{p}-{b}")
                }
            };
            paged.insert("name".into(), Value::String(text));
        }
        "Page" => {
            let at = enum_arg(args.get_or_undefined(0), "LocationOptions").unwrap_or("AT_END");
            let reference_page = dom_ref_of(args.get_or_undefined(1), ctx);
            let pages = model::items(ctx, doc, "doc", "pages")?;
            let ref_address = match reference_page {
                Some(DomRef {
                    target: Target::Doc { address, .. },
                    ..
                }) => Some(address),
                _ => None,
            };
            let after = match (at, ref_address) {
                ("AFTER", Some(p)) => Some(p),
                ("BEFORE", Some(p)) => {
                    let i = pages.iter().position(|x| *x == p).unwrap_or(0);
                    (i > 0).then(|| pages[i - 1].clone())
                }
                ("AT_BEGINNING", _) => None,
                _ => pages.last().cloned(),
            };
            let at_front = after.is_none();
            if let Some(a) = after {
                paged.insert("after".into(), json!({ "address": a }));
            }
            let made = model::add(ctx, doc, &owner, name, &Value::Object(paged), Some(unit))
                .map_err(|e| host_error(ctx, &e, coll_name, "add"))?;
            if at_front {
                model::invoke(ctx, doc, &made, "move", &[Value::Null], None)
                    .map_err(|e| host_error(ctx, &e, coll_name, "add"))?;
            }
            return finish(ctx, doc, &made, props);
        }
        _ => {
            // A page item: placed by its bounds, on a layer when one is
            // given.
            if let Some(b) = take(ctx, &props, "geometricBounds")? {
                if let Some(m) = find_member(c.class, "geometricBounds") {
                    let u = member_unit(ctx, m)?;
                    let units = match u.unwrap_or("pt") {
                        "ruler" => ruler_units(ctx, doc)?,
                        x => (x, x),
                    };
                    let v = super::convert::bounds_in(
                        ctx,
                        item_class.name,
                        "geometricBounds",
                        &b,
                        units,
                    )?;
                    paged.insert("frameBounds".into(), v);
                }
            }
            let layer = args
                .iter()
                .find_map(|a| dom_ref_of(a, ctx).filter(|r| CLASSES[r.class].name == "Layer"));
            if let Some(DomRef {
                target: Target::Doc { address, .. },
                ..
            }) = layer
            {
                paged.insert("itemLayer".into(), json!({ "address": address }));
            }
        }
    }
    let made = model::add(ctx, doc, &owner, name, &Value::Object(paged), Some(unit))
        .map_err(|e| host_error(ctx, &e, coll_name, "add"))?;
    take_defaults(ctx, doc, &made).map_err(|e| host_error(ctx, &e, coll_name, "add"))?;
    finish(ctx, doc, &made, props)
}

/// The document's page-item defaults a new item takes, as InDesign gives
/// them: its default object style for graphics or text and that style's
/// stroke and fill.
fn take_defaults(ctx: &mut Context, doc: u32, made: &str) -> JsResult<()> {
    let style = if made.starts_with("textFrame:") {
        "style:object/ObjectStyle/$ID/[Normal Text Frame]"
    } else if made.starts_with("rectangle:")
        || made.starts_with("oval:")
        || made.starts_with("polygon:")
        || made.starts_with("graphicLine:")
    {
        "style:object/ObjectStyle/$ID/[Normal Graphics Frame]"
    } else {
        return Ok(());
    };
    if model::state(ctx, doc, style)? != model::State::Valid {
        return Ok(());
    }
    model::set(
        ctx,
        doc,
        made,
        "appliedObjectStyle",
        &json!({ "address": style }),
        None,
    )?;
    for path in ["frameStrokeWeight", "frameStrokeColor", "frameFillColor"] {
        let v = model::get(ctx, doc, style, path, Some("pt"))?;
        if !v.is_null() {
            model::set(ctx, doc, made, path, &v, Some("pt"))?;
        }
    }
    Ok(())
}

/// The new item as an object, its remaining properties written through
/// its own members.
fn finish(
    ctx: &mut Context,
    doc: u32,
    made: &str,
    props: Option<boa_engine::JsObject>,
) -> JsResult<JsValue> {
    let obj = reference(ctx, doc, made)?;
    if let (Some(p), Some(o)) = (props, obj.as_object()) {
        let keys = p.own_property_keys(ctx)?;
        for k in keys {
            let name = JsValue::from(k.clone()).to_string(ctx)?;
            let v = p.get(k, ctx)?;
            o.set(name, v, true, ctx)?;
        }
    }
    Ok(obj)
}

/// The first letter no master's name starts with, as InDesign prefixes a
/// new master.
fn next_prefix(ctx: &mut Context, doc: u32) -> JsResult<String> {
    let mut taken = Vec::new();
    for m in model::items(ctx, doc, "doc", "masters")? {
        if let Some(n) = model::get(ctx, doc, &m, "name", None)?.as_str() {
            taken.push(n.split('-').next().unwrap_or("").to_string());
        }
    }
    Ok(('A'..='Z')
        .map(|c| c.to_string())
        .find(|p| !taken.contains(p))
        .unwrap_or_else(|| "Z".into()))
}

/// `app.documents.add(showingWindow, documentPreset, withProperties)`: a
/// new document of paged's (`paged.create`), its setup from
/// `documentPreferences` (page width and height, pages, facing pages).
fn add_document(ctx: &mut Context, args: &[JsValue]) -> JsResult<JsValue> {
    let props = properties_arg(ctx, args);
    let mut spec = serde_json::Map::new();
    let unit = script_unit(ctx)?;
    let per = match unit {
        "ruler" => 1.0,
        u => points(u),
    };
    if let Some(p) = &props {
        let prefs = p.get(js_string!("documentPreferences"), ctx)?;
        if let Some(d) = prefs.as_object() {
            let num = |ctx: &mut Context, k: &str| -> JsResult<Option<f64>> {
                let v = d.get(JsString::from(k), ctx)?;
                Ok(v.as_number())
            };
            if let (Some(w), Some(h)) = (num(ctx, "pageWidth")?, num(ctx, "pageHeight")?) {
                spec.insert("widthPt".into(), json!(w * per));
                spec.insert("heightPt".into(), json!(h * per));
            }
            if let Some(n) = num(ctx, "pagesPerDocument")? {
                spec.insert("pages".into(), json!(n as u32));
            }
            let facing = d.get(js_string!("facingPages"), ctx)?;
            if let Some(f) = facing.as_boolean() {
                spec.insert("facing".into(), json!(f));
            }
        }
    }
    let options = crate::model::json(ctx, &Value::Object(spec));
    let handle = model::call(ctx, "create", &[options])
        .map_err(|e| host_error(ctx, &e, "Documents", "add"))?;
    let handle = handle.as_number().unwrap_or(0.0) as u32;
    if args.first().and_then(JsValue::as_boolean) != Some(false) {
        super::coll::windowed(ctx, handle)?;
    }
    doc::document(ctx, handle)
}

/// `itemByRange(from, to)`: the items from one to the other, both
/// included — each an index (from the end when negative), a name or an
/// object — as every item of a collection of them.
pub(crate) fn range(ctx: &mut Context, c: &Coll, args: &[JsValue]) -> JsResult<JsValue> {
    let items = coll::list(ctx, c)?;
    let class = CLASSES[c.class].name;
    let at = |ctx: &mut Context, k: &JsValue| -> JsResult<Option<usize>> {
        if let Some(n) = k.as_number() {
            let n = n as i64;
            let i = if n < 0 { items.len() as i64 + n } else { n };
            return Ok(usize::try_from(i).ok().filter(|i| *i < items.len()));
        }
        if let Some(DomRef {
            target: Target::Doc { address, .. },
            ..
        }) = dom_ref_of(k, ctx)
        {
            return Ok(items
                .iter()
                .position(|t| matches!(t, Target::Doc { address: a, .. } if *a == address)));
        }
        let name = k.to_string(ctx)?.to_std_string_escaped();
        for (i, t) in items.iter().enumerate() {
            if coll::name_of(ctx, t, class)?.as_deref() == Some(name.as_str()) {
                return Ok(Some(i));
            }
        }
        Ok(None)
    };
    let a = at(ctx, args.get_or_undefined(0))?;
    let b = at(ctx, args.get_or_undefined(1))?;
    let (doc, chosen) = match (a, b) {
        (Some(a), Some(b)) => {
            let (lo, hi) = (a.min(b), a.max(b));
            let mut doc = 0;
            let mut out = Vec::new();
            for t in &items[lo..=hi] {
                if let Target::Doc { doc: d, address } = t {
                    doc = *d;
                    out.push(address.clone());
                }
            }
            (doc, out)
        }
        _ => (0, Vec::new()),
    };
    let spec = |i: Option<usize>| format!("{}[{}]", c.specifier, i.map_or(-1, |i| i as i64));
    let fixed = Coll {
        class: c.class,
        specifier: format!("({} to {})", spec(a), spec(b)),
        source: CollSource::Fixed { doc, items: chosen },
    };
    coll::every(ctx, &fixed)
}
