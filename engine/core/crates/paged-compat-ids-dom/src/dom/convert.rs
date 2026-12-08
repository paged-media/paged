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

//! What the adapter maps between InDesign's spelling and paged's (engine
//! ADRs 1327 and 1342): measurement units (the script preferences' unit
//! onto paged's unit names, `AUTO_VALUE` onto the document's rulers; a
//! measurement written as text), and text (InDesign writes a paragraph
//! break "\r" and a forced line break "\n", paged "\n" and U+2028).

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsResult, JsValue};
use serde_json::Value;

use super::{enum_of, preference_of};
use crate::description::{MemberDef, Units};
use crate::error::throw;

/// InDesign's measurement units onto paged's (`object_model::UNITS`).
const UNITS: &[(&str, &str)] = &[
    ("POINTS", "pt"),
    ("MILLIMETERS", "mm"),
    ("CENTIMETERS", "cm"),
    ("INCHES", "in"),
    ("INCHES_DECIMAL", "in"),
    ("PICAS", "pc"),
    ("PIXELS", "px"),
    ("CICEROS", "ci"),
    ("AGATES", "ag"),
];

/// The paged unit lengths are read and written in: the script preferences'
/// measurement unit, or under `AUTO_VALUE` the document's rulers (paged's
/// `ruler` units, engine ADR 1342). InDesign refuses the units it does not
/// measure layout in (Q, Ha, American points, bai, mils, U) without an
/// error and reads `AUTO_VALUE` back, so they are the rulers too.
pub(crate) fn script_unit(ctx: &mut Context) -> JsResult<&'static str> {
    let unit = preference_of(ctx, "ScriptPreference", "measurementUnit")?;
    let name = unit
        .as_object()
        .and_then(|o| enum_of(&o))
        .map_or("AUTO_VALUE", |(_, name, _)| name);
    Ok(UNITS
        .iter()
        .find(|(id, _)| *id == name)
        .map_or("ruler", |(_, paged)| paged))
}

/// The paged unit a member's lengths are in: positions and their lengths
/// the script's unit; a stroke weight and a type size points under
/// `AUTO_VALUE` (InDesign's stroke and type units), else the script's unit;
/// `None` for a value that is no length.
pub(crate) fn member_unit(ctx: &mut Context, member: &MemberDef) -> JsResult<Option<&'static str>> {
    Ok(match member.units {
        Units::None | Units::Angle => None,
        Units::Stroke | Units::Typo => Some(match script_unit(ctx)? {
            "ruler" => "pt",
            other => other,
        }),
        _ => Some(script_unit(ctx)?),
    })
}

/// The document's ruler units across and down, as paged's unit names.
pub(crate) fn ruler_units(ctx: &mut Context, doc: u32) -> JsResult<(&'static str, &'static str)> {
    let read = |ctx: &mut Context, path: &str| -> JsResult<&'static str> {
        let v = crate::model::get(ctx, doc, "doc", path, None)?;
        let name = v.as_str().unwrap_or("Points").to_string();
        Ok(paged_script::object_model::RULER_UNITS
            .iter()
            .find(|(r, _)| *r == name)
            .map_or("pt", |(_, u)| u))
    };
    Ok((
        read(ctx, "documentHorizontalUnits")?,
        read(ctx, "documentVerticalUnits")?,
    ))
}

/// Points per unit of paged's unit `unit`.
pub(crate) fn points_per(unit: &str) -> f64 {
    paged_script::object_model::UNITS
        .iter()
        .find(|(u, _)| *u == unit)
        .map_or(1.0, |(_, pt)| *pt)
}

/// A measurement InDesign reads from text, in points: a number and a unit
/// (`12pt`, `10 mm`, `1in`, `2"`, `1p6`: a pica and six points, `3px`), or
/// a number alone in `unit`.
fn measurement(text: &str, unit: &str) -> Option<f64> {
    let t = text.trim();
    let split = t
        .find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+')))
        .unwrap_or(t.len());
    let (number, rest) = t.split_at(split);
    let rest = rest.trim();
    if let Some(points) = rest.strip_prefix('p') {
        if let (Ok(p), Ok(pt)) = (number.parse::<f64>(), points.trim().parse::<f64>()) {
            return Some(p * 12.0 + pt);
        }
    }
    // Ciceros and Didot points (`1c6`), twelve to the cicero.
    if let Some(points) = rest.strip_prefix('c') {
        if let (Ok(c), Ok(d)) = (number.parse::<f64>(), points.trim().parse::<f64>()) {
            return Some((c + d / 12.0) * points_per("ci"));
        }
    }
    let n: f64 = number.parse().ok()?;
    let per = match rest.to_ascii_lowercase().as_str() {
        "" => points_per(unit),
        "pt" | "points" => 1.0,
        "mm" | "millimeters" => points_per("mm"),
        "cm" | "centimeters" => points_per("cm"),
        "in" | "inches" | "\"" => points_per("in"),
        "p" | "pc" | "picas" => points_per("pc"),
        "px" | "pixels" => points_per("px"),
        "c" | "ci" | "ciceros" => points_per("ci"),
        "ag" | "agates" => points_per("ag"),
        _ => return None,
    };
    Some(n * per)
}

/// A bounds value a script wrote, in `unit` (across, down): four numbers or
/// measurements. A value of another shape is InDesign's 30477, text it
/// cannot read 30480.
pub(crate) fn bounds_in(
    ctx: &mut Context,
    class: &str,
    member: &str,
    value: &JsValue,
    unit: (&str, &str),
) -> JsResult<Value> {
    let bad = |ctx: &mut Context| -> JsResult<boa_engine::JsError> {
        let received = super::received(ctx, value)?;
        Ok(throw(
            ctx,
            "invalidValue",
            class,
            member,
            &format!("Array of 4 Units, but received {received}."),
        ))
    };
    let Some(obj) = value.as_object().filter(|o| o.is_array()) else {
        return Err(bad(ctx)?);
    };
    let items = JsArray::from_object(obj)?;
    if items.length(ctx)? != 4 {
        return Err(bad(ctx)?);
    }
    let mut out = Vec::with_capacity(4);
    for i in 0..4 {
        let v = items.get(i, ctx)?;
        // y1, x1, y2, x2: down, across, down, across.
        let axis = if i % 2 == 0 { unit.1 } else { unit.0 };
        if let Some(n) = v.as_number() {
            out.push(Value::from(n));
            continue;
        }
        let Some(s) = v.as_string().map(|s| s.to_std_string_escaped()) else {
            return Err(bad(ctx)?);
        };
        match measurement(&s, axis) {
            Some(pt) => out.push(Value::from(pt / points_per(axis))),
            None => return Err(throw(ctx, "badUnit", class, member, &s)),
        }
    }
    Ok(Value::Array(out))
}

/// paged's text as InDesign spells it.
pub(crate) fn to_indesign(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\n' => '\r',
            '\u{2028}' => '\n',
            other => other,
        })
        .collect()
}

/// InDesign's text as paged spells it.
pub(crate) fn from_indesign(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\r' => '\n',
            '\n' => '\u{2028}',
            other => other,
        })
        .collect()
}

/// The text a script wrote, or InDesign's 30477.
pub(crate) fn text_value(
    ctx: &mut Context,
    class: &str,
    member: &str,
    value: &JsValue,
) -> JsResult<String> {
    match value.as_string() {
        Some(s) => Ok(s.to_std_string_escaped()),
        None => {
            let received = super::received(ctx, value)?;
            Err(throw(
                ctx,
                "invalidValue",
                class,
                member,
                &format!("String, but received {received}."),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measurements_read_as_indesign_writes_them() {
        assert_eq!(measurement("12pt", "mm"), Some(12.0));
        assert_eq!(measurement("1in", "pt"), Some(72.0));
        assert_eq!(measurement("2\"", "pt"), Some(144.0));
        assert_eq!(measurement("1p6", "pt"), Some(18.0));
        assert_eq!(
            measurement(" 10 mm ", "pt").map(|v| (v * 1000.0).round()),
            Some(28346.0)
        );
        assert_eq!(measurement("3", "pc"), Some(36.0));
        assert_eq!(measurement("3furlongs", "pt"), None);
        assert_eq!(measurement("abc", "pt"), None);
    }

    #[test]
    fn text_maps_both_ways() {
        let paged = "one\ntwo\u{2028}three";
        assert_eq!(to_indesign(paged), "one\rtwo\nthree");
        assert_eq!(from_indesign(&to_indesign(paged)), paged);
    }
}
