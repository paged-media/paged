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

//! The chart style's references to the document, by id (sheet ADR 525): a
//! role names a swatch and text styles, a palette a colour group.
//!
//! The workbook stores a swatch with its colour model and the colour the
//! document shows it in, which only the host can read: [`needs`] says which
//! swatches and groups a write names, the host brings them as [`StyleRefs`].

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sheet_chart::style::{is_color_role, is_role, COLOR_ROLES, TEXT_ROLES};

use super::{failed, Answer, Op};
use crate::session::DocSwatchArg;
use crate::session::{ChartStyleIn, ChartStyleOut, PaletteIn, RoleIn, RoleOut, SwatchIn};

/// The ids of the document's swatches and colour groups a write names.
#[derive(Serialize, Debug, Clone, Default, PartialEq, Eq)]
pub struct Needs {
    pub swatches: BTreeSet<String>,
    pub groups: BTreeSet<String>,
}

/// What the document has of what a write [`needs`]; an id it does not know
/// is left out.
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(default)]
pub struct StyleRefs {
    pub swatches: BTreeMap<String, DocSwatchArg>,
    /// A colour group's swatches, in its order.
    pub groups: BTreeMap<String, Vec<DocSwatchArg>>,
}

/// The document references `ops` name.
pub fn needs(ops: &[Op]) -> Needs {
    let mut out = Needs::default();
    let mut one = |path: &str, v: &Value| match path {
        "roles" => roles(v, &mut out),
        "seriesColorGroup" => group(v, &mut out),
        "chartStyle" => {
            roles(&v["roles"], &mut out);
            group(&v["seriesColorGroup"], &mut out);
        }
        _ => {}
    };
    for op in ops {
        match op {
            Op::Set { path, value, .. } => one(path, value),
            Op::Create { props, .. } => props.iter().for_each(|(path, value)| one(path, value)),
            Op::Delete { .. } => {}
        }
    }
    out
}

fn roles(v: &Value, out: &mut Needs) {
    let named = v.as_object().into_iter().flat_map(Map::values);
    let swatches = named.filter_map(|r| r["swatch"].as_str());
    out.swatches
        .extend(swatches.filter(|id| !id.is_empty()).map(str::to_string));
}

fn group(v: &Value, out: &mut Needs) {
    let id = v.as_str().filter(|id| !id.is_empty());
    out.groups.extend(id.map(str::to_string));
}

/// The ids of a chart's own roles.
pub(super) fn role_ids(roles: &BTreeMap<String, RoleOut>) -> Value {
    let mut out = Map::new();
    for (role, r) in roles {
        let mut ids = Map::new();
        let mut put = |key: &str, id: Option<&str>| {
            if let Some(id) = id.filter(|id| !id.is_empty()) {
                ids.insert(key.to_string(), json!(id));
            }
        };
        put("swatch", r.swatch.as_ref().map(|s| s.id.as_str()));
        put("paragraphStyle", r.paragraph_style.as_deref());
        put("characterStyle", r.character_style.as_deref());
        if !ids.is_empty() {
            out.insert(role.clone(), Value::Object(ids));
        }
    }
    Value::Object(out)
}

/// The ids of the workbook's chart style; null without one.
pub(super) fn style_ids(style: &ChartStyleOut) -> Value {
    let roles = role_ids(&style.roles);
    let group = style.palette.as_ref().map(|p| p.group.as_str());
    if roles.as_object().is_none_or(Map::is_empty) && group.is_none_or(str::is_empty) {
        return Value::Null;
    }
    json!({ "roles": roles, "seriesColorGroup": group })
}

fn role(role: &str, v: &Value, refs: &StyleRefs) -> Answer<Option<RoleIn>> {
    if !is_role(role) {
        let known: Vec<&str> = COLOR_ROLES.iter().chain(TEXT_ROLES).copied().collect();
        return Err(failed(format!(
            "unknown chart style role \"{role}\" ({})",
            known.join("|")
        )));
    }
    let id = |key: &str| v[key].as_str().filter(|id| !id.is_empty());
    let swatch = match id("swatch") {
        None => None,
        Some(id) => {
            let known = refs.swatches.get(id);
            let known =
                known.ok_or_else(|| failed(format!("no swatch \"{id}\" in the document")))?;
            Some(SwatchIn::Ref(known.clone()))
        }
    };
    let (paragraph, character) = (id("paragraphStyle"), id("characterStyle"));
    if is_color_role(role) && (paragraph.is_some() || character.is_some()) {
        return Err(failed(format!(
            "{role} takes a swatch, not a paragraph or character style"
        )));
    }
    if swatch.is_none() && paragraph.is_none() && character.is_none() {
        return Ok(None);
    }
    Ok(Some(RoleIn {
        swatch,
        paragraph_style: paragraph.map(str::to_string),
        character_style: character.map(str::to_string),
    }))
}

fn role_map(v: &Value) -> Answer<impl Iterator<Item = (&String, &Value)>> {
    if !v.is_null() && !v.is_object() {
        return Err(failed(
            "roles must be an object of role → {swatch, paragraphStyle, characterStyle}",
        ));
    }
    Ok(v.as_object().into_iter().flatten())
}

/// The roles a chart is to have: one that is not named follows the
/// workbook's style again.
pub(super) fn chart_roles(v: &Value, refs: &StyleRefs) -> Answer<BTreeMap<String, Option<RoleIn>>> {
    let every = COLOR_ROLES.iter().chain(TEXT_ROLES);
    let mut out: BTreeMap<_, _> = every.map(|r| (r.to_string(), None)).collect();
    for (name, v) in role_map(v)? {
        out.insert(name.clone(), role(name, v, refs)?);
    }
    Ok(out)
}

/// A colour group's palette; none for null and an empty id.
pub(super) fn palette(v: &Value, refs: &StyleRefs) -> Answer<Option<PaletteIn>> {
    let Some(id) = v.as_str().filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let swatches = refs.groups.get(id).filter(|s| !s.is_empty());
    let swatches = swatches.ok_or_else(|| {
        failed(format!(
            "no color group \"{id}\" with swatches in the document"
        ))
    })?;
    Ok(Some(PaletteIn {
        group: id.to_string(),
        swatches: swatches.iter().cloned().map(SwatchIn::Ref).collect(),
    }))
}

/// The workbook's chart style; null clears it.
pub(super) fn chart_style(v: &Value, refs: &StyleRefs) -> Answer<ChartStyleIn> {
    if !v.is_null() && !v.is_object() {
        return Err(failed("chartStyle must be an object"));
    }
    let mut out = ChartStyleIn::default();
    for (name, v) in role_map(&v["roles"])? {
        if let Some(r) = role(name, v, refs)? {
            out.roles.insert(name.clone(), r);
        }
    }
    out.palette = palette(&v["seriesColorGroup"], refs)?;
    Ok(out)
}
