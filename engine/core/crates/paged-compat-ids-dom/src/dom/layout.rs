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

//! A text frame's preferences, the document's page size and its style
//! groups (engine ADR 1349): InDesign's shapes of paged's rows — a frame's
//! inset spacing as one number or four, the page size as the pages'
//! bounds, style groups as the empty collections a document of paged's has.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsResult, JsValue};
use serde_json::Value;

use super::coll::{self, Coll, Source};
use super::convert::{member_unit, ruler_units, script_unit};
use super::doc::{host_error, invalid, live};
use super::{class_index, not_run, received, DomRef};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::model;

/// Points per unit of paged's unit `u`.
fn points(u: &str) -> f64 {
    paged_script::object_model::UNITS
        .iter()
        .find(|(n, _)| *n == u)
        .map_or(1.0, |(_, p)| *p)
}

/// Points per unit across and down for a length of the script's unit.
fn per_unit(ctx: &mut Context, doc: u32) -> JsResult<(f64, f64)> {
    Ok(match script_unit(ctx)? {
        "ruler" => {
            let (h, v) = ruler_units(ctx, doc)?;
            (points(h), points(v))
        }
        u => (points(u), points(u)),
    })
}

/// A property the adapter answers.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    if resolver == "style-groups" {
        // paged's styles have no groups: a document has none.
        let item = class_index(if member.name == "paragraphStyleGroups" {
            "ParagraphStyleGroup"
        } else {
            "CharacterStyleGroup"
        });
        return coll::collection(
            ctx,
            Coll {
                class: item,
                specifier: format!("{}/{}", r.specifier, CLASSES[item].specifier),
                source: Source::Targets(Vec::new()),
            },
        );
    }
    let (doc, address) = live(ctx, r, member.name)?;
    let fail =
        |ctx: &mut Context, e: &boa_engine::JsError| host_error(ctx, e, class.name, member.name);
    match resolver {
        // Read, always the four insets (InDesign 20.0.1).
        "inset-spacing" => {
            let unit = member_unit(ctx, member)?;
            let v = model::get(ctx, doc, &address, "frameInsetSpacing", unit)
                .map_err(|e| fail(ctx, &e))?;
            JsValue::from_json(&v, ctx)
        }
        // The first page's size: what a document of uniform pages has.
        "page-size" => {
            let pages = model::items(ctx, doc, "doc", "pages").map_err(|e| fail(ctx, &e))?;
            let Some(first) = pages.first() else {
                return Ok(JsValue::from(0));
            };
            let b =
                model::get(ctx, doc, first, "pageBounds", Some("pt")).map_err(|e| fail(ctx, &e))?;
            let b: Vec<f64> = b
                .as_array()
                .map(|a| a.iter().filter_map(Value::as_f64).collect())
                .unwrap_or_default();
            let (h, v) = per_unit(ctx, doc)?;
            Ok(JsValue::from(match (member.name, b.as_slice()) {
                ("pageWidth", [_, l, _, r]) => (r - l) / h,
                (_, [t, _, bt, _]) => (bt - t) / v,
                _ => 0.0,
            }))
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}

/// A writable property the adapter answers.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, address) = live(ctx, r, member.name)?;
    match resolver {
        // One number is every inset; an array top, left, bottom, right.
        "inset-spacing" => {
            let unit = member_unit(ctx, member)?;
            let v = if let Some(n) = value.as_number() {
                Value::from(vec![n; 4])
            } else if value.as_object().is_some_and(|o| o.is_array()) {
                let a = JsArray::from_object(value.as_object().expect("an array"))?;
                let mut out = Vec::new();
                for i in 0..a.length(ctx)? {
                    out.push(a.get(i, ctx)?.to_number(ctx)?);
                }
                Value::from(out)
            } else {
                let received = received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Unit or Array of 4 Units, but received {received}."),
                ));
            };
            model::set(ctx, doc, &address, "frameInsetSpacing", &v, unit)
                .map_err(|e| invalid(ctx, &e, class, member))
        }
        // Every page takes the size, its top-left kept.
        "page-size" => {
            let Some(n) = value.as_number() else {
                let received = received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Unit, but received {received}."),
                ));
            };
            let (h, v) = per_unit(ctx, doc)?;
            for page in model::items(ctx, doc, "doc", "pages")? {
                let b = model::get(ctx, doc, &page, "pageBounds", Some("pt"))?;
                let b: Vec<f64> = b
                    .as_array()
                    .map(|a| a.iter().filter_map(Value::as_f64).collect())
                    .unwrap_or_default();
                let [t, l, bt, rt] = <[f64; 4]>::try_from(b).unwrap_or([0.0; 4]);
                let to = if member.name == "pageWidth" {
                    [t, l, bt, l + n * h]
                } else {
                    [t, l, t + n * v, rt]
                };
                model::set(
                    ctx,
                    doc,
                    &page,
                    "pageBounds",
                    &Value::from(to.to_vec()),
                    Some("pt"),
                )
                .map_err(|e| invalid(ctx, &e, class, member))?;
            }
            Ok(())
        }
        _ => Err(not_run(ctx, class, member, member.bind)),
    }
}
