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

//! The set planner at the value level (engine ADR 1319): the ONE mutation a
//! write of `value` to `path` on an address plans, or why there is none.
//! `paged.set` reaches it with a JavaScript value converted first
//! (`paged_script::plan` is this module); a second runtime (an adapter's
//! object model, a command line) and the data property writer
//! ([`crate::property`], PM-0023 D9) reach it with JSON, and plan exactly
//! what `paged.set` would.

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_introspect::schema::Input;
use paged_wire::Address;

/// Why a set plans no write.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SetRefusal {
    /// The target, or the path on it, does not resolve.
    Unresolved,
    /// The value does not fit the path's schema: the schema's reason,
    /// which names the accepted values (engine ADR 1315).
    Value(String),
}

impl std::fmt::Display for SetRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SetRefusal::Unresolved => f.write_str("the target or the path does not resolve"),
            SetRefusal::Value(reason) => f.write_str(reason),
        }
    }
}

/// A value handed to a set, before the path's schema reads it.
#[derive(Debug, Clone, PartialEq)]
pub enum SetValue {
    /// Any JSON value.
    Json(serde_json::Value),
    /// A number JSON cannot hold (`NaN`, `±Infinity`). An element path's
    /// schema reads it as the number it is; a virtual path, which reads
    /// JSON, as `null`.
    NonFinite(f64),
    /// No value: JavaScript's `undefined`, a symbol, a bigint, or a value too
    /// large or too deep to convert.
    Absent,
}

/// The mutation that writes `value` to `path` on `address` in `model`, or
/// why there is none. An address that names an element without the document
/// (a page item, a story range; [`Address::to_element_id`]) writes one of the
/// element's property paths through `SetElementProperty`, `groupTransform`
/// on a group through `SetGroupTransform`, and any other path through `Set`;
/// every other address writes through `Set`.
pub fn set(
    model: &CanvasModel,
    address: &Address,
    path: &str,
    value: serde_json::Value,
) -> Result<Mutation, SetRefusal> {
    set_value(model, address, path, SetValue::Json(value))
}

/// [`set`] for a [`SetValue`].
pub fn set_value(
    model: &CanvasModel,
    address: &Address,
    path: &str,
    value: SetValue,
) -> Result<Mutation, SetRefusal> {
    match address.to_element_id() {
        Some(element_id) => element_set(model, element_id, path, value),
        None => virtual_set(model, address.clone(), path, value),
    }
}

/// A write through `Mutation::Set`: the value is read against the path's
/// schema on the target's kind.
pub fn virtual_set(
    model: &CanvasModel,
    address: Address,
    path: &str,
    value: SetValue,
) -> Result<Mutation, SetRefusal> {
    let target = model
        .target_of(&address)
        .map_err(|_| SetRefusal::Unresolved)?;
    let family = match &target {
        paged_wire::VirtualTarget::Style { family, .. } => Some(family.as_str()),
        _ => None,
    };
    let schema = paged_introspect::virtual_paths::schema_for(target.address_kind(), family, path)
        .ok_or(SetRefusal::Unresolved)?;
    let json = match value {
        SetValue::Json(json) => json,
        SetValue::NonFinite(_) => serde_json::Value::Null,
        SetValue::Absent => {
            return Err(SetRefusal::Value(format!(
                "expected {:?}",
                schema.value_type
            )))
        }
    };
    let value = paged_introspect::schema::from_json(&schema, &json).map_err(SetRefusal::Value)?;
    Ok(Mutation::Set {
        address,
        path: path.to_string(),
        value,
    })
}

fn element_set(
    model: &CanvasModel,
    element_id: ElementId,
    path: &str,
    value: SetValue,
) -> Result<Mutation, SetRefusal> {
    // W1.20 (groups v2) — `groupTransform` on a group moves, scales and
    // rotates it as a UNIT (the members' effective transforms and the hit
    // test follow), unlike `frameTransform` on a group, which writes only
    // the group's own transform.
    if path == "groupTransform" {
        let ElementId::Group(group_id) = element_id else {
            return Err(SetRefusal::Unresolved);
        };
        // `null` clears to identity; six numbers set the matrix.
        let transform = if value == SetValue::Json(serde_json::Value::Null) {
            None
        } else {
            match value_to_wire(value, paged_mutate::PropertyPath::FrameTransform) {
                Ok(paged_mutate::Value::Transform(t)) => t,
                _ => {
                    return Err(SetRefusal::Value(
                        "a transform is [a, b, c, d, tx, ty]".to_string(),
                    ))
                }
            }
        };
        return Ok(Mutation::SetGroupTransform {
            group_id,
            transform,
        });
    }
    let Some(wire_path) = paged_introspect::lookup_path(path) else {
        // Not an element `PropertyPath`: a virtual path on the element
        // (`imageUri`, `labels[x-paged:k]`) goes through `Set`.
        return virtual_set(model, Address::from(element_id), path, value);
    };
    let value = value_to_wire(value, wire_path).map_err(SetRefusal::Value)?;
    Ok(Mutation::SetElementProperty {
        element_id,
        path: wire_path,
        value,
    })
}

/// `value` as the wire value of an element property path, or why it is
/// refused: a scalar is coerced against the path's schema (its wire form,
/// range and, for a closed enum, its members; a string on a length path may
/// carry a unit, `"3mm"`), a structured value is read in the path's natural
/// form (`[t, l, b, r]` bounds, six transform numbers, a path's anchors, a
/// dash array's numbers) or as the `{ type, value }` wrapper.
pub fn value_to_wire(
    value: SetValue,
    path: paged_mutate::PropertyPath,
) -> Result<paged_mutate::Value, String> {
    let schema = paged_introspect::catalog::schema(path);
    let unconvertible = || {
        format!(
            "expected {:?}, got a value of another shape",
            schema.value_type
        )
    };
    let json = match value {
        SetValue::NonFinite(n) => {
            return paged_introspect::schema::coerce(&schema, Input::Number(n))
        }
        SetValue::Absent => return Err(unconvertible()),
        SetValue::Json(json) => json,
    };
    let input = match &json {
        serde_json::Value::Null => Input::Null,
        serde_json::Value::Bool(b) => Input::Bool(*b),
        serde_json::Value::Number(n) => Input::Number(n.as_f64().unwrap_or(f64::NAN)),
        serde_json::Value::String(s) => Input::Text(s),
        serde_json::Value::Array(_) | serde_json::Value::Object(_) => {
            if let Some(converted) = natural_form(&json, path) {
                return converted.ok_or_else(unconvertible);
            }
            // The `{ type, value }` wrapper, through the schema, so a typed
            // `{ type: "enum" }` is checked against the members and a
            // `{ type: "number" }` lands in the wire form.
            let wire =
                serde_json::from_value::<paged_mutate::Value>(json).map_err(|_| unconvertible())?;
            return paged_introspect::schema::validate(&schema, &wire);
        }
    };
    paged_introspect::schema::coerce(&schema, input)
}

/// A structured value in a path's natural form rather than the
/// `{ type, value }` wrapper: `Some` with its conversion (`None` inside when
/// it does not convert), or `None` when the value is not in one.
fn natural_form(
    json: &serde_json::Value,
    path: paged_mutate::PropertyPath,
) -> Option<Option<paged_mutate::Value>> {
    use paged_mutate::PropertyPath as P;
    use paged_mutate::Value as W;
    // A script hands a path as its anchors, and a dash array (and a
    // gradient start, engine ADR 1007; an instance's tint and 9-slice
    // guides, engine ADR 1039, where `[]` clears) as its numbers. Without
    // these arms `[6, 3]` read as nothing and `[a, b, c, d]` as BOUNDS.
    if matches!(
        path,
        P::FramePath
            | P::FrameStrokeDashArray
            | P::SymbolInstanceTint
            | P::SymbolInstanceNineSlice
            | P::FrameGradientFillStart
    ) {
        let is_wrapper = json.get("type").is_some() && json.get("value").is_some();
        if !is_wrapper {
            return Some(match path {
                P::FramePath => frame_path_from_json(json),
                _ => json.as_array().and_then(|items| {
                    items
                        .iter()
                        .map(|n| n.as_f64().map(|n| n as f32))
                        .collect::<Option<Vec<f32>>>()
                        .map(W::Lengths)
                }),
            });
        }
    }
    let items = json.as_array()?;
    let numbers =
        || -> Option<Vec<f32>> { items.iter().map(|v| v.as_f64().map(|v| v as f32)).collect() };
    match items.len() {
        4 => Some(numbers().map(|v| W::Bounds([v[0], v[1], v[2], v[3]]))),
        6 => Some(numbers().map(|v| W::Transform(Some([v[0], v[1], v[2], v[3], v[4], v[5]])))),
        _ => None,
    }
}

/// One point `[x, y]` of a path in its script spelling.
fn json_point(v: &serde_json::Value) -> Option<[f32; 2]> {
    let a = v.as_array()?;
    if a.len() != 2 {
        return None;
    }
    Some([a[0].as_f64()? as f32, a[1].as_f64()? as f32])
}

/// One anchor in its script spellings: `[x, y]` (a corner) or
/// `{ anchor, left?, right? }` (a missing handle sits on the anchor).
pub fn json_anchor(v: &serde_json::Value) -> Option<paged_mutate::operation::PathAnchorSpec> {
    if v.is_array() {
        let p = json_point(v)?;
        return Some(paged_mutate::operation::PathAnchorSpec {
            anchor: p,
            left: p,
            right: p,
        });
    }
    let at = json_point(v.get("anchor")?)?;
    let handle = |key: &str| match v.get(key) {
        None | Some(serde_json::Value::Null) => Some(at),
        Some(h) => json_point(h),
    };
    Some(paged_mutate::operation::PathAnchorSpec {
        anchor: at,
        left: handle("left")?,
        right: handle("right")?,
    })
}

/// A whole path in its script spellings: an anchor array, or
/// `{ anchors, subpathStarts?, subpathOpen? }`. `subpathStarts` defaults to
/// `[0]`, one contour; `subpathOpen` (engine ADR 1372), whether each contour
/// is open, keeps the contours' openness when it is left out.
fn frame_path_from_json(json: &serde_json::Value) -> Option<paged_mutate::Value> {
    let (anchors, starts, open) = match json {
        serde_json::Value::Array(_) => (json, None, None),
        serde_json::Value::Object(o) => (
            o.get("anchors")?,
            o.get("subpathStarts"),
            o.get("subpathOpen"),
        ),
        _ => return None,
    };
    let subpath_open = match open {
        None | Some(serde_json::Value::Null) => None,
        Some(s) => Some(
            s.as_array()?
                .iter()
                .map(serde_json::Value::as_bool)
                .collect::<Option<Vec<bool>>>()?,
        ),
    };
    let anchors = anchors
        .as_array()?
        .iter()
        .map(json_anchor)
        .collect::<Option<Vec<_>>>()?;
    let subpath_starts = match starts {
        None | Some(serde_json::Value::Null) => vec![0],
        Some(s) => s
            .as_array()?
            .iter()
            .map(|n| n.as_u64().map(|n| n as usize))
            .collect::<Option<Vec<usize>>>()?,
    };
    Some(paged_mutate::Value::FramePath {
        anchors,
        subpath_starts,
        subpath_open,
    })
}
