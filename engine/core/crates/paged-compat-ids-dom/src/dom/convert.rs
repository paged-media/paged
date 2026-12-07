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
//! ADR 1327): measurement units (the script preferences' unit onto paged's
//! unit names; a measurement written as text), and text (InDesign writes a
//! paragraph break "\r" and a forced line break "\n", paged "\n" and
//! U+2028).

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsResult, JsValue};
use serde_json::Value;

use super::{enum_of, preference_of, unsupported};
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
];

/// The paged unit lengths are read and written in: the script preferences'
/// measurement unit. `AUTO_VALUE` follows the document's ruler units, which
/// paged's model does not carry yet: points, paged's own default. A unit
/// paged has not (ciceros, agates) throws, counted.
pub(crate) fn script_unit(ctx: &mut Context) -> JsResult<&'static str> {
    let unit = preference_of(ctx, "ScriptPreference", "measurementUnit")?;
    let name = unit
        .as_object()
        .and_then(|o| enum_of(&o))
        .map_or("AUTO_VALUE", |(_, name, _)| name);
    if name == "AUTO_VALUE" {
        return Ok("pt");
    }
    match UNITS.iter().find(|(id, _)| *id == name) {
        Some((_, paged)) => Ok(paged),
        None => Err(unsupported(
            ctx,
            "ScriptPreference",
            "measurementUnit",
            "measurement-unit",
            &format!(
                "a length in {name}: paged's object model reads and writes points, \
                 millimetres, centimetres, inches, picas and pixels"
            ),
        )),
    }
}

/// Points per unit of paged's unit `unit`.
fn points_per(unit: &str) -> f64 {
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
    let n: f64 = number.parse().ok()?;
    let per = match rest.to_ascii_lowercase().as_str() {
        "" => points_per(unit),
        "pt" | "points" => 1.0,
        "mm" | "millimeters" => points_per("mm"),
        "cm" | "centimeters" => points_per("cm"),
        "in" | "inches" | "\"" => points_per("in"),
        "p" | "pc" | "picas" => points_per("pc"),
        "px" | "pixels" => points_per("px"),
        _ => return None,
    };
    Some(n * per)
}

/// A bounds value a script wrote, in `unit`: four numbers or measurements.
/// A value of another shape is InDesign's 30477, text it cannot read 30480.
pub(crate) fn bounds_in(
    ctx: &mut Context,
    class: &str,
    member: &str,
    value: &JsValue,
    unit: &str,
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
        if let Some(n) = v.as_number() {
            out.push(Value::from(n));
            continue;
        }
        let Some(s) = v.as_string().map(|s| s.to_std_string_escaped()) else {
            return Err(bad(ctx)?);
        };
        match measurement(&s, unit) {
            Some(pt) => out.push(Value::from(pt / points_per(unit))),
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
