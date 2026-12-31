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

//! The parts of an edited image a template opens (extensions ADR 335): a
//! layer's picture, which keeps the adjustments over it, one of the author's
//! adjustment presets, and whether a layer shows. A layer is named by its
//! name; `frame` names another page item than the field's own.

use serde_json::{json, Value};

use super::{address, escaped, Image, MANIFEST};
use crate::modules::fields::{
    apply, as_it_is as refused, set, text_or_none, value, Field, FieldKind, Filled,
};
use crate::modules::{Module, Object};
use crate::DocSession;

pub(super) const FIELDS: &[FieldKind] = &[
    FieldKind {
        name: "picture",
        control: "picture",
        grants: &["image.replace"],
        read: |doc, field| {
            let layer = picture_layer(doc, field)?;
            let pending = value(doc, &image(frame(field)), "pending")?;
            Ok(json!({ "name": layer.name, "pending": pending == true }))
        },
        kept: Some(|doc, field| {
            let layer = picture_layer(doc, field)?;
            let bytes = value(doc, &layer.address, "content")?;
            Ok(json!({ "name": layer.name, "bytes": bytes }))
        }),
        write: |doc, field, given| {
            let bytes = given["bytes"].as_str().filter(|b| !b.is_empty());
            let bytes = bytes.ok_or("choose an image file")?;
            let layer = picture_layer(doc, field)?;
            apply(doc, &[set(&layer.address, "content", bytes)]).map_err(refused)
        },
    },
    FieldKind {
        name: "adjustmentPreset",
        control: "choice",
        grants: &["image.replace"],
        read: read_preset,
        kept: None,
        write: write_preset,
    },
    FieldKind {
        name: "layerVisibility",
        control: "toggle",
        grants: &["image.replace"],
        read: |doc, field| {
            if field.text("layer").is_none() {
                return Ok(Value::Null);
            }
            let layer = layer(doc, field, |_| true)?;
            Ok(value(doc, &layer.address, "visible")?)
        },
        kept: None,
        write: |doc, field, given| {
            let shown = given.as_bool().ok_or("the value is on or off")?;
            if field.text("layer").is_none() {
                return Err("the field names no layer".into());
            }
            let layer = layer(doc, field, |_| true)?;
            apply(doc, &[set(&layer.address, "visible", shown)]).map_err(refused)
        },
    },
];

/// The adjustment layer a preset is written to when the field names none.
const PRESET_LAYER: &str = "Preset";

fn frame<'a>(field: &Field<'a>) -> &'a str {
    let named = field.def["frame"].as_str().filter(|f| !f.is_empty());
    named.unwrap_or(field.target)
}

fn object(kind: &str, id: String) -> String {
    let kind = kind.to_string();
    address(&Object { kind, id })
}

fn image(frame: &str) -> String {
    object("image", escaped(frame))
}

struct Layer {
    address: String,
    name: String,
    adjusts: bool,
}

/// The layers of a page item's image, the top one first.
fn layers(doc: &mut DocSession, frame: &str) -> Filled<Vec<Layer>> {
    let mut out = Vec::new();
    let own = format!("{}/", escaped(frame));
    for id in Image.list(doc, "layer", Some(&image(frame)))? {
        if !id.starts_with(&own) {
            continue;
        }
        let address = object("layer", id);
        out.push(Layer {
            name: text_or_none(&value(doc, &address, "name")?),
            adjusts: value(doc, &address, "kind")? == "adjustment",
            address,
        });
    }
    Ok(out)
}

/// The layer the field names; the bottom one of pixels when it names none.
fn layer(doc: &mut DocSession, field: &Field<'_>, takes: fn(&Layer) -> bool) -> Filled<Layer> {
    let frame = frame(field);
    let mut layers = layers(doc, frame)?.into_iter();
    if layers.len() == 0 {
        return Err(format!("{frame} holds no image").into());
    }
    let Some(name) = field.text("layer") else {
        let bottom = layers.rfind(|l| !l.adjusts);
        return bottom.ok_or_else(|| format!("{frame} has no pixel layer").into());
    };
    let named = layers.find(|l| l.name == name && takes(l));
    named.ok_or_else(|| format!("{frame} has no layer \"{name}\"").into())
}

fn picture_layer(doc: &mut DocSession, field: &Field<'_>) -> Filled<Layer> {
    layer(doc, field, |l| !l.adjusts)
}

// ---------------------------------------------------------------- presets

/// An adjustment's parameters, each with its value when nothing sets it.
fn parameters() -> impl Iterator<Item = (&'static str, &'static Value)> {
    let rows = MANIFEST.kind("adjustment").into_iter();
    let rows = rows.flat_map(|kind| &kind.schema);
    rows.filter_map(|row| Some((row["path"].as_str()?, &row["default"])))
}

struct Preset<'a> {
    name: &'a str,
    rows: &'a serde_json::Map<String, Value>,
}

impl Preset<'_> {
    /// Every parameter with its value in this preset.
    fn values(&self) -> impl Iterator<Item = (&'static str, &Value)> {
        parameters().map(|(path, default)| (path, self.rows.get(path).unwrap_or(default)))
    }
}

/// The presets the field allows.
fn presets<'a>(field: &Field<'a>) -> Filled<Vec<Preset<'a>>> {
    let all = field.def["allowed"].as_array().filter(|a| !a.is_empty());
    let all = all.ok_or("the field lists no presets")?;
    let mut out = Vec::new();
    for preset in all {
        let (Some(name), Some(rows)) = (preset["name"].as_str(), preset["rows"].as_object()) else {
            return Err("a preset is { name, rows }".into());
        };
        let known = |path: &String| parameters().any(|(p, _)| p == path);
        if let Some(path) = rows.keys().find(|p| !known(p)) {
            return Err(format!(
                "preset \"{name}\" sets \"{path}\", which is no adjustment parameter"
            )
            .into());
        }
        out.push(Preset { name, rows });
    }
    Ok(out)
}

/// Equal, a number as close as a picture's parameters are kept.
fn same(a: &Value, b: &Value) -> bool {
    match (a.as_f64(), b.as_f64()) {
        (Some(a), Some(b)) => (a - b).abs() <= 1e-4 * b.abs().max(1.0),
        _ => a == b,
    }
}

fn preset_layer_name<'a>(field: &'a Field<'_>) -> &'a str {
    field.text("layer").unwrap_or(PRESET_LAYER)
}

/// The adjustment of the layer the presets are written to, when there is one.
fn preset_adjustment(doc: &mut DocSession, field: &Field<'_>) -> Filled<Option<String>> {
    let name = preset_layer_name(field);
    let layers = layers(doc, frame(field))?;
    let layer = layers.into_iter().find(|l| l.adjusts && l.name == name);
    Ok(layer.map(|l| l.address.replacen("/layer/", "/adjustment/", 1)))
}

fn read_preset(doc: &mut DocSession, field: &Field<'_>) -> Filled<Value> {
    let presets = presets(field)?;
    let Some(adjustment) = preset_adjustment(doc, field)? else {
        return Ok(Value::Null);
    };
    let mut now = Vec::new();
    for (path, _) in parameters() {
        now.push(value(doc, &adjustment, path).unwrap_or_default());
    }
    let in_force = |p: &&Preset<'_>| p.values().zip(&now).all(|((_, want), now)| same(now, want));
    let found = presets.iter().find(in_force);
    Ok(json!(found.map(|p| p.name)))
}

fn write_preset(doc: &mut DocSession, field: &Field<'_>, given: &Value) -> Filled<()> {
    let presets = presets(field)?;
    let Some(preset) = presets.iter().find(|p| *given == p.name) else {
        return Err(match given.as_str().filter(|g| !g.is_empty()) {
            Some(given) => format!("\"{given}\" is not one of this field's presets"),
            None => "choose a preset".to_string(),
        }
        .into());
    };
    let mut ops = Vec::new();
    if let Some(adjustment) = preset_adjustment(doc, field)? {
        for (path, want) in preset.values() {
            let now = value(doc, &adjustment, path).unwrap_or_default();
            if !same(&now, want) {
                ops.push(set(&adjustment, path, want.clone()));
            }
        }
    } else {
        // A new adjustment on top, which takes the image's next layer id.
        let frame = frame(field);
        let next = value(doc, &image(frame), "nextLayerId").ok();
        let next = next.filter(Value::is_number);
        let next = next.ok_or_else(|| format!("{frame} holds no image"))?;
        ops.push(json!({
            "op": "create",
            "kind": "plugin:media.paged.image/adjustment",
            "within": image(frame),
            "props": preset.rows,
        }));
        let layer = object("layer", format!("{}/{next}", escaped(frame)));
        ops.push(set(&layer, "name", preset_layer_name(field)));
    }
    if ops.is_empty() {
        return Ok(());
    }
    apply(doc, &ops).map_err(refused)
}
