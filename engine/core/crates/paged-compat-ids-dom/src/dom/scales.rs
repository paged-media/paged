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

//! Scales in percent (engine ADR 1370): a page item's
//! `absoluteHorizontalScale` and `absoluteVerticalScale`, its transform's;
//! a graphic's, the picture's transform inside its frame composed with the
//! frame's, and its `horizontalScale` and `verticalScale`, the picture's
//! inside the frame alone. Both decompose as paged's own scale rows do
//! (`paged_mutate::operation::decompose_transform`); a mirrored axis is a
//! negative scale. A graphic's scale is written by scaling the picture
//! along its own axis about its own origin, its top-left, as InDesign
//! 20.0.1 keeps it; a frame's is not written yet: InDesign applies it to
//! the frame's path and content and reads 100 % after (counted).

use boa_engine::{Context, JsResult, JsValue};
use paged_mutate::operation::decompose_transform;
use serde_json::{json, Value};

use super::{received, unsupported, DomRef};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model;

type Matrix = [f32; 6];

const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// A transform row as paged keeps it, or `None`.
fn matrix(v: &Value) -> Option<Matrix> {
    let v = v.get("value").unwrap_or(v);
    let a = v.as_array().filter(|a| a.len() == 6)?;
    let mut m = IDENTITY;
    for (slot, x) in m.iter_mut().zip(a) {
        *slot = x.as_f64()? as f32;
    }
    Some(m)
}

/// `outer ∘ inner`: `inner` applied first.
fn compose(outer: Matrix, inner: Matrix) -> Matrix {
    let [a, b, c, d, e, f] = outer;
    let [p, q, r, s, t, u] = inner;
    [
        a * p + c * q,
        b * p + d * q,
        a * r + c * s,
        b * r + d * s,
        a * t + c * u + e,
        b * t + d * u + f,
    ]
}

/// The horizontal or vertical scale of `m`, in percent, negative along a
/// mirrored axis.
fn percent(m: Matrix, horizontal: bool) -> f64 {
    let d = decompose_transform(Some(m));
    let (scale, mirrored) = if horizontal {
        (d.scale_x, d.flip_h)
    } else {
        (d.scale_y, d.flip_v)
    };
    let p = f64::from(scale) * 100.0;
    let p = (p * 1e6).round() / 1e6;
    if mirrored {
        -p
    } else {
        p
    }
}

fn horizontal(member: &MemberDef) -> bool {
    member.name.ends_with("HorizontalScale") || member.name == "horizontalScale"
}

/// A page item's scale.
pub(crate) fn item_get(ctx: &mut Context, r: &DomRef, member: &MemberDef) -> JsResult<JsValue> {
    let (doc, address) = super::doc::live(ctx, r, member.name)?;
    let t = model::get(ctx, doc, &address, "frameTransform", None)?;
    Ok(JsValue::from(percent(
        matrix(&t).unwrap_or(IDENTITY),
        horizontal(member),
    )))
}

/// `item.absoluteHorizontalScale = …`: not yet (counted).
pub(crate) fn item_set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<()> {
    super::doc::live(ctx, r, member.name)?;
    Err(unsupported(
        ctx,
        class.name,
        member.name,
        "frameScale",
        "a page item's scale is applied to its path and content; paged does not scale a frame by it yet",
    ))
}

/// The picture's transform inside its frame, and the frame's.
fn transforms(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<(u32, String, Matrix, Matrix)> {
    let (doc, item, _) = super::graphics::live(ctx, r, member.name)?;
    let inner = model::get(ctx, doc, &item, "imageContentTransform", None)?;
    let Some(inner) = matrix(&inner) else {
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "graphicStretched",
            "the picture is stretched to its frame, without a transform of its own",
        ));
    };
    let outer = model::get(ctx, doc, &item, "frameTransform", None)?;
    Ok((doc, item, inner, matrix(&outer).unwrap_or(IDENTITY)))
}

/// A graphic's scale.
pub(crate) fn graphic_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (_, _, inner, outer) = transforms(ctx, r, class, member)?;
    let m = if member.name.starts_with("absolute") {
        compose(outer, inner)
    } else {
        inner
    };
    Ok(JsValue::from(percent(m, horizontal(member))))
}

/// `graphic.absoluteHorizontalScale = p` (and the other three): the
/// picture scaled along that axis of its own about its origin until the
/// scale reads `p`. Zero is InDesign's 11268; a negative scale mirrors in
/// InDesign, not here yet (counted).
pub(crate) fn graphic_set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let Some(target) = value.as_number() else {
        let received = received(ctx, value)?;
        return Err(throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("Real, but received {received}."),
        ));
    };
    if target == 0.0 || !target.is_finite() {
        return Err(throw(ctx, "scaleValue", class.name, member.name, ""));
    }
    if target < 0.0 {
        return Err(unsupported(
            ctx,
            class.name,
            member.name,
            "graphicMirror",
            "a negative scale mirrors the picture; paged does not mirror it by a scale yet",
        ));
    }
    let (doc, item, inner, outer) = transforms(ctx, r, class, member)?;
    let along = horizontal(member);
    let now = percent(
        if member.name.starts_with("absolute") {
            compose(outer, inner)
        } else {
            inner
        },
        along,
    )
    .abs();
    if now == 0.0 {
        return Err(throw(ctx, "scaleValue", class.name, member.name, ""));
    }
    let k = (target / now) as f32;
    let mut m = inner;
    if along {
        m[0] *= k;
        m[1] *= k;
    } else {
        m[2] *= k;
        m[3] *= k;
    }
    model::set(
        ctx,
        doc,
        &item,
        "imageContentTransform",
        &json!(m.to_vec()),
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_s_scale_is_its_own_composed_with_its_frame_s() {
        let frame = [2.0, 0.0, 0.0, 0.5, 10.0, 20.0];
        let picture = [1.5, 0.0, 0.0, 1.5, 3.0, 4.0];
        let m = compose(frame, picture);
        assert_eq!(m, [3.0, 0.0, 0.0, 0.75, 16.0, 22.0]);
        assert_eq!(percent(m, true), 300.0);
        assert_eq!(percent(m, false), 75.0);
        // Turned, the scales stay.
        let (s, c) = (0.5f32, 0.75f32.sqrt());
        let turned = compose([c, s, -s, c, 0.0, 0.0], picture);
        assert!((percent(turned, true) - 150.0).abs() < 1e-3);
        assert!((percent(turned, false) - 150.0).abs() < 1e-3);
        // Mirrored across, the horizontal scale is negative.
        assert_eq!(percent([-1.0, 0.0, 0.0, 1.0, 0.0, 0.0], true), -100.0);
        assert_eq!(
            matrix(&json!({ "value": [1, 0, 0, 1, 0, 0] })),
            Some(IDENTITY)
        );
        assert_eq!(matrix(&Value::Null), None);
    }
}
