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

//! Transforming and fitting page items (engine ADR 1341): `paged.transformItem`
//! moves, rotates, scales, shears and reflects an item about a reference
//! point in its spread's coordinates; `paged.fitFrame` fits a frame's
//! picture to the frame, or the frame to its picture, with the engine's own
//! fitting (`paged_model::fitting`). Each is one mutation of the item's
//! stored transform (a group's rebases its members), its picture's
//! transform or its bounds.

use super::*;
use paged_canvas::element_selection::ElementId;
use paged_mutate::group_frame::{composed_transform, parent_frame, stored_in_frame};
use paged_mutate::path_math::{affine_multiply, Affine, AFFINE_IDENTITY};
use paged_mutate::{PropertyPath, Value};

/// The anchors of a box, as IDML's `AnchorPoint` names them, with the
/// fraction of its width and height they sit at.
const ANCHORS: &[(&str, f32, f32)] = &[
    ("TopLeftAnchor", 0.0, 0.0),
    ("TopCenterAnchor", 0.5, 0.0),
    ("TopRightAnchor", 1.0, 0.0),
    ("LeftCenterAnchor", 0.0, 0.5),
    ("CenterAnchor", 0.5, 0.5),
    ("RightCenterAnchor", 1.0, 0.5),
    ("BottomLeftAnchor", 0.0, 1.0),
    ("BottomCenterAnchor", 0.5, 1.0),
    ("BottomRightAnchor", 1.0, 1.0),
];

/// `[t, l, b, r]` through `m`: the bounds of its four corners.
fn through(m: Affine, b: [f32; 4]) -> [f32; 4] {
    let [a, bb, c, d, e, f] = m;
    let corners = [(b[1], b[0]), (b[3], b[0]), (b[1], b[2]), (b[3], b[2])];
    let mut out = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for (x, y) in corners {
        let (px, py) = (a * x + c * y + e, bb * x + d * y + f);
        out[0] = out[0].min(py);
        out[1] = out[1].min(px);
        out[2] = out[2].max(py);
        out[3] = out[3].max(px);
    }
    out
}

/// What an item is for a transform: a leaf with its stored transform (in
/// spread space) and its spread-space box, or a group with its spread
/// index, group index and box.
enum Item {
    Leaf {
        stored: Affine,
        inner: [f32; 4],
        outer: [f32; 4],
    },
    Group {
        spread: usize,
        group: usize,
        outer: [f32; 4],
    },
}

fn locate(m: &CanvasModel, id: &ElementId) -> Option<Item> {
    let raw = id.raw_id();
    for (si, parsed) in m.scene().spreads.iter().enumerate() {
        let s = &parsed.spread;
        let is = |sid: &Option<String>| sid.as_deref() == Some(raw);
        let leaf = match id {
            ElementId::TextFrame(_) => s
                .text_frames
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.item_transform)),
            ElementId::Rectangle(_) => s
                .rectangles
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.item_transform)),
            ElementId::Oval(_) => s
                .ovals
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.item_transform)),
            ElementId::Polygon(_) => s
                .polygons
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.item_transform)),
            ElementId::GraphicLine(_) => s
                .graphic_lines
                .iter()
                .find(|f| is(&f.self_id))
                .map(|f| (f.bounds, f.item_transform)),
            ElementId::Group(_) => {
                if let Some(gi) = s.groups.iter().position(|g| is(&g.self_id)) {
                    let props = m.element_read_properties(id)?;
                    let outer = props
                        .entries
                        .iter()
                        .find_map(|e| match (&e.path, &e.value) {
                            (PropertyPath::FrameBounds, Some(Value::Bounds(b))) => Some(*b),
                            _ => None,
                        })?;
                    return Some(Item::Group {
                        spread: si,
                        group: gi,
                        outer,
                    });
                }
                None
            }
            _ => None,
        };
        if let Some((b, t)) = leaf {
            let stored = t.unwrap_or(AFFINE_IDENTITY);
            let inner = [b.top, b.left, b.bottom, b.right];
            let outer = through(stored, inner);
            return Some(Item::Leaf {
                stored,
                inner,
                outer,
            });
        }
    }
    None
}

/// The fraction of a box's width and height an anchor's name sits at.
fn anchor_fraction(name: &str) -> Result<(f32, f32), String> {
    ANCHORS
        .iter()
        .find(|(n, ..)| *n == name)
        .map(|(_, fx, fy)| (*fx, *fy))
        .ok_or_else(|| {
            format!(
                "about: one of {} or [x, y], not {name}",
                ANCHORS
                    .iter()
                    .map(|(n, ..)| *n)
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
}

/// `{ anchor, own: true, stroke? }`: the anchor of the item's own box — its
/// path's bounds (grown by the stroke outside it with `stroke`), turned and
/// slanted with the item — in spread coordinates; `None` for another
/// `about`.
fn own_anchor(
    m: &CanvasModel,
    id: &ElementId,
    about: &serde_json::Value,
    stored: Affine,
    inner: [f32; 4],
) -> Result<Option<(f32, f32)>, String> {
    let Some(o) = about.as_object() else {
        return Ok(None);
    };
    if o.get("own").and_then(serde_json::Value::as_bool) != Some(true) {
        return Err(format!(
            "about: an anchor, [x, y] or {{ anchor, own: true }}, not {about}"
        ));
    }
    let name = o
        .get("anchor")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("TopLeftAnchor");
    let (fx, fy) = anchor_fraction(name)?;
    let b = if o.get("stroke").and_then(serde_json::Value::as_bool) == Some(true) {
        m.item_visible_bounds(id).unwrap_or(inner)
    } else {
        inner
    };
    let (x, y) = (b[1] + fx * (b[3] - b[1]), b[0] + fy * (b[2] - b[0]));
    let [a, bb, c, d, e, f] = stored;
    Ok(Some((a * x + c * y + e, bb * x + d * y + f)))
}

/// The point `about` names on `outer`: an anchor's name, or `[x, y]` in
/// spread coordinates; the box's top-left when absent.
fn about_point(about: &serde_json::Value, outer: [f32; 4]) -> Result<(f32, f32), String> {
    let at = |fx: f32, fy: f32| {
        (
            outer[1] + fx * (outer[3] - outer[1]),
            outer[0] + fy * (outer[2] - outer[0]),
        )
    };
    match about {
        serde_json::Value::Null => Ok(at(0.0, 0.0)),
        serde_json::Value::String(name) => {
            let (fx, fy) = anchor_fraction(name)?;
            Ok(at(fx, fy))
        }
        serde_json::Value::Array(xy) if xy.len() == 2 => match (xy[0].as_f64(), xy[1].as_f64()) {
            (Some(x), Some(y)) => Ok((x as f32, y as f32)),
            _ => Err("about: [x, y] of numbers".into()),
        },
        other => Err(format!("about: an anchor or [x, y], not {other}")),
    }
}

fn number(v: &serde_json::Value, what: &str) -> Result<f32, String> {
    v.as_f64()
        .map(|n| n as f32)
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("{what}: a number, not {v}"))
}

fn pair(v: &serde_json::Value, what: &str) -> Result<(f32, f32), String> {
    match v.as_array().map(Vec::as_slice) {
        Some([a, b]) => Ok((number(a, what)?, number(b, what)?)),
        _ => Err(format!("{what}: [a, b], not {v}")),
    }
}

/// The keys a change takes.
const CHANGES: &[&str] = &[
    "matrix",
    "scale",
    "shear",
    "rotate",
    "reflect",
    "translate",
    "moveTo",
];

/// The spread-space matrix `change` describes about `(px, py)`: its
/// linear parts (`matrix`, `scale`, `shear`, `rotate`, `reflect`, applied
/// in that order) conjugated by the point, then its moves (`translate`,
/// and `moveTo`, which puts the reference point at a place).
fn delta(change: &serde_json::Value, (px, py): (f32, f32)) -> Result<Affine, String> {
    let Some(o) = change.as_object() else {
        return Err(format!("change: an object, not {change}"));
    };
    if let Some(k) = o.keys().find(|k| !CHANGES.contains(&k.as_str())) {
        return Err(format!("change: no {k}; one of {}", CHANGES.join(", ")));
    }
    let mut linear = AFFINE_IDENTITY;
    if let Some(m) = o.get("matrix") {
        let Some(m) = m.as_array().filter(|m| m.len() == 6) else {
            return Err("matrix: [a, b, c, d, tx, ty]".into());
        };
        let mut out = [0.0f32; 6];
        for (slot, v) in out.iter_mut().zip(m) {
            *slot = number(v, "matrix")?;
        }
        linear = affine_multiply(out, linear);
    }
    if let Some(s) = o.get("scale") {
        let (sx, sy) = pair(s, "scale")?;
        linear = affine_multiply([sx, 0.0, 0.0, sy, 0.0, 0.0], linear);
    }
    if let Some(s) = o.get("shear") {
        // A shear angle slants vertical edges: positive leans the top to
        // the right (y points down: x' = x - tan θ · y).
        let t = number(s, "shear")?.to_radians().tan();
        linear = affine_multiply([1.0, 0.0, -t, 1.0, 0.0, 0.0], linear);
    }
    if let Some(r) = o.get("rotate") {
        // Counter-clockwise on the page (y points down).
        let (sin, cos) = number(r, "rotate")?.to_radians().sin_cos();
        linear = affine_multiply([cos, -sin, sin, cos, 0.0, 0.0], linear);
    }
    if let Some(r) = o.get("reflect") {
        let m = match r.as_str() {
            Some("horizontal") => [-1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            Some("vertical") => [1.0, 0.0, 0.0, -1.0, 0.0, 0.0],
            Some("both") => [-1.0, 0.0, 0.0, -1.0, 0.0, 0.0],
            _ => return Err(format!("reflect: horizontal, vertical or both, not {r}")),
        };
        linear = affine_multiply(m, linear);
    }
    // About the point: T(p) ∘ linear ∘ T(-p).
    let mut d = affine_multiply(
        [1.0, 0.0, 0.0, 1.0, px, py],
        affine_multiply(linear, [1.0, 0.0, 0.0, 1.0, -px, -py]),
    );
    if let Some(t) = o.get("translate") {
        let (dx, dy) = pair(t, "translate")?;
        d[4] += dx;
        d[5] += dy;
    }
    if let Some(t) = o.get("moveTo") {
        let (x, y) = pair(t, "moveTo")?;
        // Where the reference point lands now, moved onto (x, y).
        let (nx, ny) = (d[0] * px + d[2] * py + d[4], d[1] * px + d[3] * py + d[5]);
        d[4] += x - nx;
        d[5] += y - ny;
    }
    Ok(d)
}

/// The mutation that transforms `id` by `change` about `about`.
fn transform_mutation(
    m: &CanvasModel,
    id: &ElementId,
    change: &serde_json::Value,
    about: &serde_json::Value,
) -> Result<Mutation, String> {
    let item = locate(m, id).ok_or_else(|| format!("{}: no such page item", id.raw_id()))?;
    match item {
        Item::Leaf {
            stored,
            inner,
            outer,
        } => {
            let at = match own_anchor(m, id, about, stored, inner)? {
                Some(p) => p,
                None => about_point(about, outer)?,
            };
            let d = delta(change, at)?;
            Ok(Mutation::SetElementProperty {
                element_id: id.clone(),
                path: PropertyPath::FrameTransform,
                value: Value::Transform(Some(affine_multiply(d, stored))),
            })
        }
        Item::Group {
            spread,
            group,
            outer,
        } => {
            let at = if about.is_object() {
                // A group's own box is its members' bounds.
                let name = about
                    .get("anchor")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("TopLeftAnchor");
                let (fx, fy) = anchor_fraction(name)?;
                (
                    outer[1] + fx * (outer[3] - outer[1]),
                    outer[0] + fy * (outer[2] - outer[0]),
                )
            } else {
                about_point(about, outer)?
            };
            let d = delta(change, at)?;
            let s = &m.scene().spreads[spread].spread;
            let composed = composed_transform(s, group).unwrap_or(AFFINE_IDENTITY);
            let stored = stored_in_frame(parent_frame(s, group), affine_multiply(d, composed))
                .ok_or_else(|| "the group's frame is singular".to_string())?;
            Ok(Mutation::SetGroupTransform {
                group_id: id.raw_id().to_string(),
                transform: Some(stored),
            })
        }
    }
}

fn js_json(v: &JsValue, ctx: &mut Context) -> JsResult<serde_json::Value> {
    if v.is_undefined() {
        return Ok(serde_json::Value::Null);
    }
    Ok(v.to_json(ctx)?.unwrap_or(serde_json::Value::Null))
}

fn refuse(message: String) -> boa_engine::JsError {
    JsNativeError::typ().with_message(message).into()
}

/// `paged.transformItem(item, change, about?)` — transform a page item in
/// its spread's coordinates (engine ADR 1341). `change` is `{ matrix?,
/// scale?: [sx, sy], shear?: deg, rotate?: deg, reflect?: "horizontal" |
/// "vertical" | "both", translate?: [dx, dy], moveTo?: [x, y] }`; `about`
/// an `AnchorPoint` name of the item's bounding box, `{ anchor, own: true,
/// stroke? }` for one of its own (turned) box, or `[x, y]`; its top-left
/// when absent. One mutation: a leaf's stored transform, or a group's (its
/// members follow). Throws on a malformed change; answers whether the
/// engine applied it.
pub(crate) fn paged_transform_item(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let address = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(id) = parse_element_id(&address) else {
        return Err(refuse(format!("{address}: not a page item")));
    };
    let change = js_json(args.get_or_undefined(1), ctx)?;
    let about = js_json(args.get_or_undefined(2), ctx)?;
    let mutation = with_model(|m| transform_mutation(m, &id, &change, &about)).map_err(refuse)?;
    Ok(apply_bool(&mutation))
}

/// `paged.fitFrame(frame, mode)` — fit a graphic frame's picture to the
/// frame (`Proportionally`, `FillProportionally`, `ContentToFrame`,
/// `CenterContent`, `ContentAwareFit`), aligned to the frame's fitting
/// reference point, or the frame to its picture (`FrameToContent`), with
/// the engine's fitting (engine ADR 1341). One mutation; throws when the
/// frame shows no picture or the mode is none of these.
pub(crate) fn paged_fit_frame(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let address = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let mode = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(id) = parse_element_id(&address) else {
        return Err(refuse(format!("{address}: not a page item")));
    };
    // Refused in words before it is sent; the fit itself is the wire's
    // `fitFrame` (engine ADR 1395), as every door sends it.
    with_model(|m| m.fit_frame_mutation(&id, &mode)).map_err(refuse)?;
    Ok(apply_bool(&Mutation::FitFrame {
        element_id: address,
        fit: mode,
    }))
}

/// `paged.moveFrame(frameId, [a,b,c,d,tx,ty])` — set a frame's affine
/// placement transform (`Mutation::MoveFrame`), in the space of the page
/// it sits on (the space element geometry reads).
pub(crate) fn paged_move_frame(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(transform) = read_floats::<6>(args.get_or_undefined(1), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::MoveFrame {
        frame_id: bare_id(&id),
        transform,
    }))
}

/// `paged.resizeFrame(frameId, [t,l,b,r])` — set a frame's content-box
/// bounds (`Mutation::ResizeFrame`; this is the re-paginating resize).
pub(crate) fn paged_resize_frame(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(bounds) = read_quad(args.get_or_undefined(1), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(apply_bool(&Mutation::ResizeFrame {
        frame_id: bare_id(&id),
        bounds,
    }))
}
