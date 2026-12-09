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

//! Transparency (engine ADR 1374): a page item's `transparencySettings` and
//! those of its fill, stroke and content, each with its `blendingSettings`.
//! A blending setting is two of paged's frame rows, chosen by the setting it
//! belongs to: `frameOpacity` and `frameBlendMode` for the item,
//! `frameFillOpacity` and `frameFillBlendMode` for its fill, and so on.

use boa_engine::{Context, JsResult, JsString, JsValue};
use serde_json::json;

use super::doc::{invalid, live};
use super::{checked, class_index, dom_object, received, DomRef, Stored, ENUMS};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

/// Each transparency setting's specifier and the infix of its rows.
const PARTS: [(&str, &str); 4] = [
    ("@transparency-settings", ""),
    ("@fill-transparency-settings", "Fill"),
    ("@stroke-transparency-settings", "Stroke"),
    ("@content-transparency-settings", "Content"),
];

/// The infix of a blending setting's rows, from the setting it belongs to
/// (the specifier's element before its own).
fn infix(r: &DomRef) -> &'static str {
    let setting = r.specifier.rsplit('/').nth(1).unwrap_or_default();
    PARTS
        .iter()
        .find(|(s, _)| *s == setting)
        .map_or("", |(_, i)| *i)
}

/// The transparency setting a blending setting belongs to.
fn parent(ctx: &mut Context, r: &DomRef) -> JsResult<JsValue> {
    let specifier = r
        .specifier
        .rsplit_once('/')
        .map_or(String::new(), |(head, _)| head.to_string());
    let class = match infix(r) {
        "Fill" => "FillTransparencySetting",
        "Stroke" => "StrokeTransparencySetting",
        "Content" => "ContentTransparencySetting",
        _ => "TransparencySetting",
    };
    Ok(dom_object(
        ctx,
        DomRef {
            class: class_index(class),
            specifier,
            target: r.target.clone(),
        },
    )?
    .into())
}

/// `blendMode`, `opacity`, `parent` of a blending setting. An unset row is
/// InDesign's default: normal, fully opaque.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    if member.name == "parent" {
        return parent(ctx, r);
    }
    let (doc, address) = live(ctx, r, member.name)?;
    let part = infix(r);
    match member.name {
        "opacity" => {
            let v = model::get(ctx, doc, &address, &format!("frame{part}Opacity"), None)
                .map_err(|e| super::doc::host_error(ctx, &e, class.name, member.name))?;
            Ok(JsValue::from(v.as_f64().unwrap_or(100.0)))
        }
        "blendMode" => {
            let v = model::get(ctx, doc, &address, &format!("frame{part}BlendMode"), None)
                .map_err(|e| super::doc::host_error(ctx, &e, class.name, member.name))?;
            let idml = v.as_str().filter(|s| !s.is_empty()).unwrap_or("Normal");
            let e = blend_enum();
            match ENUMS[e].values.iter().position(|x| x.idml == Some(idml)) {
                Some(i) => Ok(super::enum_object(ctx, e, i).into()),
                // A mode InDesign does not have (paged reads Photoshop's
                // `Dissolve`): its name, as paged spells it.
                None => Ok(JsString::from(idml).into()),
            }
        }
        _ => Err(super::not_run(ctx, class, member, member.bind)),
    }
}

fn blend_enum() -> usize {
    ENUMS
        .iter()
        .position(|e| e.name == "BlendMode")
        .expect("BlendMode is described")
}

/// `blendMode =` (a `BlendMode` or its number), `opacity =` (0 to 100).
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let (doc, address) = live(ctx, r, member.name)?;
    let part = infix(r);
    let (row, v) = match member.name {
        "opacity" => {
            let Some(n) = value.as_number().filter(|n| (0.0..=100.0).contains(n)) else {
                let received = received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Real (0 - 100), but received {received}."),
                ));
            };
            (format!("frame{part}Opacity"), json!(n))
        }
        "blendMode" => {
            let Stored::Enum { e, v } = checked(ctx, class, member, value)? else {
                return Err(throw(ctx, "invalidValue", class.name, member.name, ""));
            };
            let idml = ENUMS[e].values[v].idml.unwrap_or("Normal");
            (format!("frame{part}BlendMode"), json!(idml))
        }
        _ => return Err(super::not_run(ctx, class, member, member.bind)),
    };
    model::set(ctx, doc, &address, &row, &v, None).map_err(|e| invalid(ctx, &e, class, member))
}
