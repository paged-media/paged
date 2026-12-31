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

//! Graphic styles: a named look, complete, that items follow (engine ADR
//! 1559). An item's link names the style and keeps a digest of the look it
//! was given; an item that digests otherwise now has been changed since. A
//! style takes hold of every item that follows it, changed ones too; breaking
//! the link is how one keeps its own.

use paged_mutate::{PropertyPath, Value};
use paged_wire::style_ops::{
    ApplyGraphicStyle, FillPaint, GraphicLook, GraphicStyleInfo, GraphicStyleUse, GraphicStyles,
    MergeGraphicStyles, RedefineGraphicStyle, RenameGraphicStyle, SaveGraphicStyle, StrokePaint,
};
use paged_wire::Mutation;
use serde::de::DeserializeOwned;
use serde_json::{json, Map, Value as Json};

use super::super::{set, Ops};
use super::links::{relabelled, relinked};
use super::store::{at, content_name, pretty, Library};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

pub(super) const STYLES: Library = Library {
    name: "graphic-styles",
    version: 2,
    list: "styles",
};

/// The link of an item, among those of its recipes.
pub(super) const LINK: &str = "graphicStyle";

/// What a file of styles says it is.
const FILE: &str = "graphicStyles";

type Named = (&'static str, PropertyPath);

/// The item's own paint, with the names a library has for it.
const BASE: [Named; 6] = [
    ("fill", PropertyPath::FrameFillColor),
    ("fillTint", PropertyPath::FrameFillTint),
    ("stroke", PropertyPath::FrameStrokeColor),
    ("strokeWeight", PropertyPath::FrameStrokeWeight),
    ("opacity", PropertyPath::FrameOpacity),
    ("blendMode", PropertyPath::FrameBlendMode),
];

/// How its fill and its stroke are laid over what is under them.
const TARGETS: [Named; 4] = [
    ("fillOpacity", PropertyPath::FrameFillOpacity),
    ("fillBlendMode", PropertyPath::FrameFillBlendMode),
    ("strokeOpacity", PropertyPath::FrameStrokeOpacity),
    ("strokeBlendMode", PropertyPath::FrameStrokeBlendMode),
];

/// Everything an item is painted with.
#[derive(Clone, Default)]
pub(super) struct Look {
    /// The module's own layers, which older documents have.
    pub(super) fills: Vec<Json>,
    pub(super) strokes: Vec<Json>,
    pub(super) base: [Json; 6],
    pub(super) layers: Option<Vec<Json>>,
    pub(super) effects: Option<Vec<Json>>,
    pub(super) targets: Option<[Json; 4]>,
}

/// An item as a style sees it.
pub(super) struct Painted {
    pub(super) look: Look,
    /// The properties it has.
    pub(super) has: Vec<PropertyPath>,
    pub(super) label: Json,
}

fn text(v: Option<&Json>) -> Json {
    match v.and_then(Json::as_str) {
        Some(s) if !s.is_empty() => s.into(),
        _ => Json::Null,
    }
}

fn number(v: Option<&Json>) -> Json {
    v.filter(|v| v.is_number()).cloned().unwrap_or_default()
}

fn read<T: DeserializeOwned>(v: &Json) -> Option<T> {
    T::deserialize(v).ok()
}

fn list(v: Option<&Json>) -> Option<Vec<Json>> {
    v.and_then(Json::as_array).cloned()
}

fn is_text(path: PropertyPath) -> bool {
    use PropertyPath as P;
    matches!(
        path,
        P::FrameFillColor
            | P::FrameStrokeColor
            | P::FrameBlendMode
            | P::FrameFillBlendMode
            | P::FrameStrokeBlendMode
    )
}

fn stored<const N: usize>(names: &[Named; N], of: Option<&Json>) -> [Json; N] {
    names.map(|(name, path)| {
        let v = of.and_then(|o| o.get(name));
        if is_text(path) {
            text(v)
        } else {
            number(v)
        }
    })
}

fn named_values<const N: usize>(names: &[Named; N], values: &[Json; N]) -> Json {
    let pairs = names.iter().zip(values);
    Json::Object(
        pairs
            .map(|((n, _), v)| (n.to_string(), v.clone()))
            .collect(),
    )
}

/// `v` without what the engine reads back as not set.
fn tidy(v: &Json, rounded: bool) -> Json {
    match v {
        Json::Number(n) if rounded => {
            let v = n.as_f64().unwrap_or_default();
            json!((v * 1e4 + 0.5).floor() / 1e4)
        }
        Json::Array(all) => all.iter().map(|v| tidy(v, rounded)).collect(),
        Json::Object(o) => {
            let unset = |k: &str, v: &Json| {
                v.is_null()
                    || v.as_array().is_some_and(Vec::is_empty)
                    || (k == "enabled" && *v == Json::Bool(true))
            };
            let kept = o.iter().filter(|(k, v)| !unset(k, v));
            Json::Object(kept.map(|(k, v)| (k.clone(), tidy(v, rounded))).collect())
        }
        _ => v.clone(),
    }
}

/// `v` as JavaScript writes it, the keys in order: what digests are of.
fn written(v: &Json, out: &mut String) {
    match v {
        Json::Number(n) => {
            let v = n.as_f64().unwrap_or_default();
            match v.fract() == 0.0 && v.abs() < 1e15 {
                true => out.push_str(&(v as i64).to_string()),
                false => out.push_str(&v.to_string()),
            }
        }
        Json::Array(all) => {
            for (i, v) in all.iter().enumerate() {
                out.push(if i == 0 { '[' } else { ',' });
                written(v, out);
            }
            out.push_str(if all.is_empty() { "[]" } else { "]" });
        }
        Json::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            for (i, k) in keys.iter().enumerate() {
                out.push(if i == 0 { '{' } else { ',' });
                out.push_str(&Json::from(k.as_str()).to_string());
                out.push(':');
                written(&o[k.as_str()], out);
            }
            out.push_str(if o.is_empty() { "{}" } else { "}" });
        }
        _ => out.push_str(&v.to_string()),
    }
}

fn canonical(v: &Json) -> String {
    let mut out = String::new();
    written(v, &mut out);
    out
}

/// Layers to compare: the item's own fill under its own stroke is what an
/// item without any has.
fn plain_layers(layers: &[Json]) -> Vec<Json> {
    let layers: Vec<Json> = layers.iter().map(|l| tidy(l, true)).collect();
    let own = |(i, l): (usize, &Json)| {
        *l == json!({ "kind": if i == 0 { "frameFill" } else { "frameStroke" } })
    };
    match layers.len() <= 2 && layers.iter().enumerate().all(own) {
        true => Vec::new(),
        false => layers,
    }
}

impl Look {
    /// The look a library keeps.
    fn of(kept: &Json) -> Look {
        let is_kind = |v: &Json| v.get("kind").is_some_and(Json::is_string);
        let kinds = |v: Option<&Json>| {
            let mut all = list(v)?;
            all.retain(is_kind);
            Some(all)
        };
        let targets = kept.get("targets").filter(|t| t.is_object());
        Look {
            fills: list(at(kept, &["stack", "fills"])).unwrap_or_default(),
            strokes: list(at(kept, &["stack", "strokes"])).unwrap_or_default(),
            base: stored(&BASE, kept.get("base")),
            layers: kinds(kept.get("layers")),
            effects: kinds(kept.get("effects")),
            targets: targets.map(|t| stored(&TARGETS, Some(t))),
        }
        .native()
    }

    fn json(&self) -> Json {
        let mut out = json!({
            "stack": { "fills": self.fills, "strokes": self.strokes },
            "base": named_values(&BASE, &self.base),
        });
        let mut put = |key: &str, v: Option<Json>| {
            if let Some(v) = v {
                out[key] = v;
            }
        };
        let tidied = |all: &Vec<Json>| all.iter().map(|v| tidy(v, false)).collect::<Json>();
        put("layers", self.layers.as_ref().map(tidied));
        put("effects", self.effects.as_ref().map(tidied));
        let targets = self.targets.as_ref();
        put("targets", targets.map(|t| named_values(&TARGETS, t)));
        out
    }

    fn wire(&self) -> GraphicLook {
        GraphicLook {
            base: read(&named_values(&BASE, &self.base)).unwrap_or_default(),
            targets: self
                .targets
                .as_ref()
                .and_then(|t| read(&named_values(&TARGETS, t)))
                .unwrap_or_default(),
            layers: self.layers.iter().flatten().filter_map(read).collect(),
            effects: self.effects.iter().flatten().filter_map(read).collect(),
            ..GraphicLook::default()
        }
    }

    /// The same with the engine's layers instead of the module's own: the
    /// front ones become the item's fill and stroke, the others lie under
    /// them.
    pub(super) fn native(mut self) -> Look {
        let (fills, strokes) = (
            std::mem::take(&mut self.fills),
            std::mem::take(&mut self.strokes),
        );
        self.effects.get_or_insert_default();
        self.targets.get_or_insert_default();
        let layers = self.layers.get_or_insert_default();
        if !layers.is_empty() || (fills.is_empty() && strokes.is_empty()) {
            return self;
        }
        let mut layers = self.take(false, &fills);
        layers.extend(self.take(true, &strokes));
        self.layers = Some(layers);
        self
    }

    /// `paints`, the lowest first, as layers under the item's own fill or
    /// stroke, which is the last of them.
    fn take(&mut self, stroke: bool, paints: &[Json]) -> Vec<Json> {
        let (kind, own, at) = match stroke {
            false => ("fill", "frameFill", 0),
            true => ("stroke", "frameStroke", 2),
        };
        let layer = |of: &Json| {
            let layer = json!({
                "kind": kind,
                "color": text(of.get("color")),
                "tint": number(of.get("tint")),
                "weight": number(of.get("weight")),
                "opacityPct": number(of.get("opacity")),
                "blendMode": text(of.get("blendMode")),
            });
            tidy(&layer, false)
        };
        let mut out = Vec::new();
        if let Some((top, rest)) = paints.split_last() {
            out.extend(rest.iter().map(layer));
            self.base[at] = text(top.get("color"));
            let more = number(top.get(if stroke { "weight" } else { "tint" }));
            if stroke || !more.is_null() {
                self.base[at + 1] = more;
            }
            let targets = self.targets.get_or_insert_default();
            targets[at] = number(top.get("opacity"));
            targets[at + 1] = text(top.get("blendMode"));
        }
        out.push(json!({ "kind": own }));
        out
    }

    /// The same with these fills and strokes for its own; the half that is
    /// not given stays, and strokes lie over fills.
    pub(super) fn with(
        mut self,
        fills: Option<&[FillPaint]>,
        strokes: Option<&[StrokePaint]>,
    ) -> Look {
        if fills.is_none() && strokes.is_none() {
            return self;
        }
        let there = all_layers(&self);
        let fills = fills.map(|f| f.iter().map(|f| json!(f)).collect::<Vec<_>>());
        let strokes = strokes.map(|s| {
            let weighted = |s: &StrokePaint| StrokePaint {
                weight: Some(s.weight.unwrap_or(1.0)),
                ..s.clone()
            };
            s.iter().map(|s| json!(weighted(s))).collect::<Vec<_>>()
        });
        let mut layers = Vec::new();
        for (stroke, given) in [(false, fills), (true, strokes)] {
            let Some(given) = given else {
                layers.extend(there.iter().filter(|l| is_stroke(l) == stroke).cloned());
                continue;
            };
            let at = if stroke { 2 } else { 0 };
            self.base[at..at + 2].fill(Json::Null);
            self.targets.get_or_insert_default()[at..at + 2].fill(Json::Null);
            layers.extend(self.take(stroke, &given));
        }
        let plain = plain_layers(&layers).is_empty();
        self.layers = Some(if plain { Vec::new() } else { layers });
        self
    }

    /// Its fills or its strokes that show, the lowest first.
    pub(super) fn paints<T: DeserializeOwned>(&self, stroke: bool) -> Vec<T> {
        let shown = |l: &&Json| {
            let on = l.get("enabled") != Some(&Json::Bool(false));
            on && is_stroke(l) == stroke
        };
        let paint = |l: &Json| {
            let mut paint = real_layer(l, self)?;
            if paint.get("color")? == "Swatch/None" {
                return None;
            }
            paint["opacity"] = paint["opacityPct"].take();
            read(&paint)
        };
        let layers = all_layers(self);
        layers.iter().filter(shown).filter_map(paint).collect()
    }

    /// What an item shows of it that has only these properties.
    pub(super) fn on(&self, has: &[PropertyPath]) -> Look {
        let mut out = self.clone();
        let drop = |names: &[Named], values: &mut [Json]| {
            for ((_, path), v) in names.iter().zip(values) {
                if !has.contains(path) {
                    *v = Json::Null;
                }
            }
        };
        drop(&BASE, &mut out.base);
        if let Some(targets) = &mut out.targets {
            drop(&TARGETS, targets);
        }
        if !has.contains(&PropertyPath::FrameAppearance) {
            out.layers = None;
        }
        if !has.contains(&PropertyPath::FrameEffectStack) {
            out.effects = None;
        }
        out
    }

    /// The same without what is said although it is so anyway: two such looks
    /// are the same when they look the same.
    pub(super) fn usual(mut self) -> Look {
        let blank = |v: &mut Json, usual: Json| {
            if *v == usual || v.as_f64().is_some_and(|v| usual == json!(v)) {
                *v = Json::Null;
            }
        };
        blank(&mut self.base[4], json!(100.0));
        blank(&mut self.base[5], json!("Normal"));
        for (i, v) in self.targets.iter_mut().flatten().enumerate() {
            let usual = if i % 2 == 0 {
                json!(100.0)
            } else {
                json!("Normal")
            };
            blank(v, usual);
        }
        self
    }

    pub(super) fn digest(&self) -> String {
        let layer = |keys: [&str; 4], of: &Json| -> Json {
            let v = |k: &str| match k {
                "color" | "blendMode" => text(of.get(k)),
                _ => tidy(&number(of.get(k)), true),
            };
            keys.map(v).to_vec().into()
        };
        let fills = self.fills.iter();
        let fills: Json = fills
            .map(|f| layer(["color", "tint", "opacity", "blendMode"], f))
            .collect();
        let strokes = self.strokes.iter();
        let strokes: Json = strokes
            .map(|s| layer(["color", "weight", "opacity", "blendMode"], s))
            .collect();
        let base = tidy(&self.base.to_vec().into(), true);

        let layers = plain_layers(self.layers.as_deref().unwrap_or_default());
        let effects = self.effects.iter().flatten();
        let effects: Vec<Json> = effects.map(|e| tidy(e, true)).collect();
        let targets = self.targets.as_ref();
        let targets = targets.map(|t| tidy(&named_values(&TARGETS, t), true));
        let targets = targets.filter(|t| *t != json!({}));
        let mut all = vec![fills, strokes, base];
        if !layers.is_empty() || !effects.is_empty() || targets.is_some() {
            all.push(json!([layers, effects, targets]));
        }
        content_name(&canonical(&all.into()))
    }
}

/// The operation that gives `id` the value a look has for `path`.
fn give(id: &ElementId, path: PropertyPath, v: &Json) -> Mutation {
    let words = v.as_str().map(str::to_string);
    let value = match path {
        PropertyPath::FrameFillColor | PropertyPath::FrameStrokeColor => Value::ColorRef(words),
        path if is_text(path) => Value::Text(words.unwrap_or_default()),
        _ => Value::Length(v.as_f64().map(|v| v as f32)),
    };
    set(id, path, value)
}

/// A layer of `look` as one of its own: the item's fill and stroke have their
/// paint elsewhere.
fn real_layer(layer: &Json, look: &Look) -> Option<Json> {
    let (kind, paint, targets) = match layer.get("kind").and_then(Json::as_str)? {
        "frameFill" => ("fill", 0, 0),
        "frameStroke" => ("stroke", 2, 2),
        _ => return Some(layer.clone()),
    };
    let fill = kind == "fill";
    let [tint, weight] = [&look.base[1], &look.base[3]];
    let target = |i: usize| look.targets.as_ref().map(|t| t[targets + i].clone());
    if look.base[paint].is_null() {
        return None;
    }
    let real = json!({
        "kind": kind,
        "enabled": layer.get("enabled"),
        "color": look.base[paint],
        "tint": if fill { tint.clone() } else { Json::Null },
        "weight": if fill { Json::Null } else { weight.as_f64().unwrap_or(1.0).into() },
        "opacityPct": target(0),
        "blendMode": target(1),
    });
    Some(tidy(&real, false))
}

fn is_stroke(layer: &Json) -> bool {
    let kind = layer.get("kind").and_then(Json::as_str);
    matches!(kind, Some("stroke" | "frameStroke"))
}

/// The layers of `look` with the item's own fill and stroke among them.
fn all_layers(look: &Look) -> Vec<Json> {
    let mut out = look.layers.clone().unwrap_or_default();
    let place = |out: &[Json], kind: &str| {
        let is_it = |l: &Json| l.get("kind").and_then(Json::as_str) == Some(kind);
        out.iter().position(is_it)
    };
    if place(&out, "frameFill").is_none() {
        out.insert(0, json!({ "kind": "frameFill" }));
    }
    if place(&out, "frameStroke").is_none() {
        let over = place(&out, "frameFill").map_or(0, |i| i + 1);
        out.insert(over, json!({ "kind": "frameStroke" }));
    }
    out
}

fn merged(looks: &[Look]) -> Look {
    let Some((first, rest)) = looks.split_first() else {
        return Look::default();
    };
    let mut out = first.clone();
    let mut layers = all_layers(first);
    let effects = out.effects.get_or_insert_default();
    for look in rest {
        layers.extend(all_layers(look).iter().filter_map(|l| real_layer(l, look)));
        effects.extend(look.effects.iter().flatten().cloned());
    }
    out.layers = Some(layers);
    out
}

/// A style of the library.
pub(super) struct Style {
    id: String,
    name: String,
    look: Look,
}

impl Style {
    fn of(record: &Json) -> Option<Style> {
        let id = record.get("id")?.as_str().filter(|id| !id.is_empty())?;
        let name = record.get("name").and_then(Json::as_str);
        Some(Style {
            id: id.to_string(),
            name: name.filter(|n| !n.is_empty()).unwrap_or(id).to_string(),
            look: Look::of(record.get("appearance").unwrap_or(&Json::Null)),
        })
    }

    fn record(&self) -> Json {
        json!({ "id": self.id, "name": self.name, "appearance": self.look.json() })
    }
}

fn styles_of(library: &Json) -> Vec<Style> {
    let records = library.get(STYLES.list).and_then(Json::as_array);
    records
        .into_iter()
        .flatten()
        .filter_map(Style::of)
        .collect()
}

/// The id after the last one.
fn next_id(styles: &[Style]) -> String {
    let taken = styles
        .iter()
        .filter_map(|s| s.id.strip_prefix("gs-")?.parse::<u64>().ok());
    format!("gs-{}", taken.max().unwrap_or(0) + 1)
}

/// The style the label of an item names, and the digest of the look it gave.
pub(super) fn follows(label: &Json) -> Option<(&str, &str)> {
    let link = at(label, &["data", LINK])?;
    let rev = link.get("rev").and_then(Json::as_str);
    Some((link.get("id")?.as_str()?, rev.unwrap_or_default()))
}

impl CanvasModel {
    /// How `id` is painted; an error for what a style cannot be read from or
    /// given to.
    pub(super) fn painted(&self, op: &str, id: &ElementId) -> Result<Painted, String> {
        let label = self.recipe_links(id);
        let has = |key: &str| at(&label, &["data", key]).is_some();
        if has("appearanceBake") || has("appearanceLayer") {
            return Err(format!(
                "{op}: {}: its layers are items of their own, from an older version; \
                 convertAppearances makes them its own",
                id.raw_id()
            ));
        }
        Ok(self.painted_as(id, label))
    }

    /// The same when its label were this one.
    pub(super) fn painted_as(&self, id: &ElementId, label: Json) -> Painted {
        let read = self.element_properties(id);
        let entries = read.map(|p| p.entries).unwrap_or_default();
        let older = |list: &str| self::list(at(&label, &["data", "appearance", list]));
        let mut look = Look {
            fills: older("fills").unwrap_or_default(),
            strokes: older("strokes").unwrap_or_default(),
            ..Look::default()
        };
        let mut has = Vec::new();
        for entry in entries {
            let kinds = |v: Result<Json, _>| v.ok().and_then(|v: Json| self::list(Some(&v)));
            match &entry.value {
                Some(Value::Appearance { layers, .. })
                    if entry.path == PropertyPath::FrameAppearance =>
                {
                    look.layers = kinds(serde_json::to_value(layers));
                }
                Some(Value::EffectStack { entries, .. })
                    if entry.path == PropertyPath::FrameEffectStack =>
                {
                    look.effects = kinds(serde_json::to_value(entries));
                }
                value => {
                    let plain = match value {
                        Some(Value::ColorRef(Some(v))) => text(Some(&v.as_str().into())),
                        Some(Value::Text(v)) => text(Some(&v.as_str().into())),
                        Some(Value::Length(Some(v))) => json!(f64::from(*v)),
                        _ => Json::Null,
                    };
                    if let Some(i) = BASE.iter().position(|(_, p)| *p == entry.path) {
                        look.base[i] = plain;
                    } else if let Some(i) = TARGETS.iter().position(|(_, p)| *p == entry.path) {
                        look.targets.get_or_insert_default()[i] = plain;
                    }
                }
            }
            has.push(entry.path);
        }
        // What has the property and nothing in it has none of them.
        if has.contains(&PropertyPath::FrameAppearance) {
            look.layers.get_or_insert_default();
        }
        if has.contains(&PropertyPath::FrameEffectStack) {
            look.effects.get_or_insert_default();
        }
        Painted { look, has, label }
    }

    /// The operations that make `id` look like `style` and follow it.
    fn styled(&self, op: &str, id: &ElementId, style: &Style) -> Ops {
        let now = self.painted(op, id)?;
        let new = style.look.on(&now.has);
        let mut ops = self.dressed(id, &now.look, &new).map_err(|why| {
            let name = &style.name;
            format!("{op}: {name:?} cannot be read: {why}")
        })?;
        let link = json!({ "id": style.id, "rev": new.digest() });
        let label = relinked(&now.label, "appearance", None);
        let label = relinked(&label.unwrap_or(json!({ "v": 1 })), LINK, Some(link));
        if label.as_ref() != Some(&now.label) {
            ops.push(relabelled(id, label.as_ref()));
        }
        Ok(ops)
    }

    /// The operations that turn the look `now` of an item into `new`: what it
    /// has already is not written again.
    pub(super) fn dressed(
        &self,
        id: &ElementId,
        now: &Look,
        new: &Look,
    ) -> Result<Vec<Mutation>, serde_json::Error> {
        let mut ops = Vec::new();
        let differs = |a: &Json, b: &Json| tidy(a, true) != tidy(b, true);
        if let Some(layers) = &new.layers {
            let there = now.layers.as_deref().unwrap_or_default();
            if plain_layers(layers) != plain_layers(there) {
                let layers = Json::Array(layers.clone());
                let layers = serde_json::from_value(layers)?;
                let value = Value::Appearance { layers, prev: None };
                ops.push(set(id, PropertyPath::FrameAppearance, value));
            }
        }
        if let Some(effects) = &new.effects {
            let there = now.effects.clone().unwrap_or_default();
            let effects = Json::Array(effects.clone());
            if differs(&effects, &there.into()) {
                let entries = serde_json::from_value(effects)?;
                let value = Value::EffectStack {
                    entries,
                    prev: None,
                };
                ops.push(set(id, PropertyPath::FrameEffectStack, value));
            }
        }
        let own = BASE.iter().zip(new.base.iter().zip(&now.base));
        let blank = Default::default();
        let there = now.targets.as_ref().unwrap_or(&blank);
        let over = new.targets.as_ref().unwrap_or(&blank);
        let over = TARGETS.iter().zip(over.iter().zip(there));
        for ((_, path), (new, there)) in over.chain(own) {
            if differs(new, there) {
                ops.push(give(id, *path, new));
            }
        }
        Ok(ops)
    }

    fn all_styled(&self, op: &str, items: &[ElementId], style: &Style) -> Ops {
        let mut ops = Vec::new();
        for id in self.leaf_items(op, items)? {
            ops.extend(self.styled(op, &id, style)?);
        }
        Ok(ops)
    }

    pub(super) fn styles(&self, op: &str) -> Result<Vec<Style>, String> {
        let library = self.library(STYLES).map_err(|why| format!("{op}: {why}"))?;
        Ok(styles_of(&library))
    }

    /// The library, with `styles` in it.
    pub(super) fn kept_styles(&self, styles: &[Style]) -> Result<Mutation, String> {
        let mut library = self.library(STYLES)?;
        library[STYLES.list] = styles.iter().map(Style::record).collect();
        self.store_library(STYLES, &library)
    }

    /// Every item that follows a style: which one, and the digest it was
    /// given.
    fn followers(&self) -> Vec<(ElementId, String, String)> {
        let labelled = self.labelled().into_iter();
        let link = |(id, label): (ElementId, Json)| {
            let (style, rev) = follows(&label)?;
            Some((id, style.to_string(), rev.to_string()))
        };
        labelled.filter_map(link).collect()
    }

    /// The look given, or that of the item `from`.
    fn look_from(
        &self,
        op: &str,
        from: Option<&ElementId>,
        look: Option<&GraphicLook>,
    ) -> Result<Look, String> {
        let from = match (from, look) {
            (Some(from), None) => from,
            (None, Some(look)) => {
                let (fills, strokes) = (look.fills.as_deref(), look.strokes.as_deref());
                return Ok(Look::of(&json!(look)).with(fills, strokes));
            }
            _ => return Err(format!("{op}: takes an item or a look")),
        };
        if matches!(from, ElementId::Group(_)) {
            return Err(format!(
                "{op}: a group has no look of its own; name an item"
            ));
        }
        let from = self.leaf_items(op, std::slice::from_ref(from))?;
        let from = from.first().ok_or_else(|| format!("{op}: no item"))?;
        Ok(self.painted(op, from)?.look.native())
    }

    /// The styles of the document; with `file`, those it names, or all, as
    /// the text of a file too.
    pub(crate) fn graphic_styles(&self, file: Option<&[String]>) -> GraphicStyles {
        let op = "graphicStyles";
        let styles = match self.styles(op) {
            Ok(styles) => styles,
            Err(why) => {
                return GraphicStyles {
                    refusal: Some(why),
                    ..GraphicStyles::default()
                }
            }
        };
        let file = file.map(|ids| {
            let wanted = styles
                .iter()
                .filter(|s| ids.is_empty() || ids.contains(&s.id));
            let wanted: Json = wanted.map(Style::record).collect();
            pretty(&json!({ "paged": FILE, "v": STYLES.version, STYLES.list: wanted }))
        });
        let followers = self.followers();
        let used = |style: &Style| {
            let of = followers.iter().filter(|(_, id, _)| *id == style.id);
            of.map(|(item, _, rev)| GraphicStyleUse {
                item: item.clone(),
                changed: self
                    .painted(op, item)
                    .is_ok_and(|p| p.look.digest() != *rev),
            })
            .collect()
        };
        let info = |style: Style| GraphicStyleInfo {
            used_by: used(&style),
            fills: style.look.paints(false),
            strokes: style.look.paints(true),
            look: style.look.wire(),
            id: style.id,
            name: style.name,
        };
        GraphicStyles {
            styles: styles.into_iter().map(info).collect(),
            file,
            refusal: None,
        }
    }

    pub(super) fn save_graphic_style(&self, s: &SaveGraphicStyle) -> Ops {
        let op = "saveGraphicStyle";
        let mut styles = self.styles(op)?;
        let name = s.name.as_deref().map(str::trim).filter(|n| !n.is_empty());
        let nth = format!("Graphic style {}", styles.len() + 1);
        let style = Style {
            id: next_id(&styles),
            name: name.map_or(nth, str::to_string),
            look: self.look_from(op, s.from.as_ref(), s.look.as_ref())?,
        };
        let mut ops = self.all_styled(op, &s.items, &style)?;
        styles.push(style);
        ops.push(self.kept_styles(&styles)?);
        Ok(ops)
    }

    pub(super) fn apply_graphic_style(&self, a: &ApplyGraphicStyle) -> Ops {
        let op = "applyGraphicStyle";
        let styles = self.styles(op)?;
        let at = style_at(op, &styles, &a.style)?;
        self.all_styled(op, &a.items, &styles[at])
    }

    pub(super) fn redefine_graphic_style(&self, e: &RedefineGraphicStyle) -> Ops {
        let op = "redefineGraphicStyle";
        let mut styles = self.styles(op)?;
        let at = style_at(op, &styles, &e.style)?;
        styles[at].look = self.look_from(op, e.from.as_ref(), e.look.as_ref())?;
        let mut ops = Vec::new();
        for (id, style, _) in self.followers() {
            // One that cannot take a look keeps the one it has.
            if style == e.style {
                ops.extend(self.styled(op, &id, &styles[at]).unwrap_or_default());
            }
        }
        ops.push(self.kept_styles(&styles)?);
        Ok(ops)
    }

    fn unlinked(&self, id: &ElementId) -> Mutation {
        relabelled(id, relinked(&self.recipe_links(id), LINK, None).as_ref())
    }

    pub(super) fn break_graphic_style_link(&self, items: &[ElementId]) -> Ops {
        let op = "breakGraphicStyleLink";
        let mut items = self.leaf_items(op, items)?;
        items.retain(|id| follows(&self.recipe_links(id)).is_some());
        match items.is_empty() {
            true => Err(format!("{op}: none of the items follows a graphic style")),
            false => Ok(items.iter().map(|id| self.unlinked(id)).collect()),
        }
    }

    pub(super) fn rename_graphic_style(&self, r: &RenameGraphicStyle) -> Ops {
        let op = "renameGraphicStyle";
        let mut styles = self.styles(op)?;
        let at = style_at(op, &styles, &r.style)?;
        let name = r.name.trim();
        if name.is_empty() {
            return Err(format!("{op}: a style has a name"));
        }
        if styles[at].name == name {
            return Ok(Vec::new());
        }
        styles[at].name = name.to_string();
        Ok(vec![self.kept_styles(&styles)?])
    }

    pub(super) fn delete_graphic_style(&self, id: &str) -> Ops {
        let mut styles = self.styles("deleteGraphicStyle")?;
        styles.remove(style_at("deleteGraphicStyle", &styles, id)?);
        let followers = self.followers().into_iter();
        let mut ops: Vec<Mutation> = followers
            .filter(|(_, style, _)| style == id)
            .map(|(item, ..)| self.unlinked(&item))
            .collect();
        ops.push(self.kept_styles(&styles)?);
        Ok(ops)
    }

    pub(super) fn merge_graphic_styles(&self, m: &MergeGraphicStyles) -> Ops {
        let op = "mergeGraphicStyles";
        let mut styles = self.styles(op)?;
        let picked = m.styles.iter().map(|id| style_at(op, &styles, id));
        let picked = picked.collect::<Result<Vec<_>, _>>()?;
        if picked.len() < 2 {
            return Err(format!("{op}: takes two styles or more"));
        }
        let looks: Vec<Look> = picked.iter().map(|i| styles[*i].look.clone()).collect();
        let names: Vec<&str> = picked.iter().map(|i| styles[*i].name.as_str()).collect();
        let name = m.name.as_deref().map(str::trim).filter(|n| !n.is_empty());
        let style = Style {
            id: next_id(&styles),
            name: name.map_or(names.join(" + "), str::to_string),
            look: merged(&looks),
        };
        styles.push(style);
        Ok(vec![self.kept_styles(&styles)?])
    }

    pub(super) fn import_graphic_styles(&self, json: &str) -> Ops {
        let op = "importGraphicStyles";
        let file: Map<String, Json> = serde_json::from_str(json)
            .map_err(|_| format!("{op}: that is no file of graphic styles"))?;
        let ours = file.get("paged").is_none_or(|p| p.as_str() == Some(FILE));
        if !ours || !file.get(STYLES.list).is_some_and(Json::is_array) {
            return Err(format!("{op}: that is no file of graphic styles"));
        }
        if !matches!(file.get("v").and_then(Json::as_u64), Some(1 | 2)) {
            return Err(format!(
                "{op}: the file is of a version this one does not know"
            ));
        }
        let new = styles_of(&Json::Object(file));
        if new.is_empty() {
            return Err(format!("{op}: the file has no graphic styles"));
        }
        let mut styles = self.styles(op)?;
        for mut style in new {
            let taken = |name: &str| styles.iter().any(|s| s.name == name);
            let names = (2..).map(|n| format!("{} {n}", style.name));
            let mut names = std::iter::once(style.name.clone()).chain(names);
            let name = names.find(|n| !taken(n)).unwrap_or_default();
            style.id = next_id(&styles);
            style.name = name;
            styles.push(style);
        }
        Ok(vec![self.kept_styles(&styles)?])
    }
}

fn style_at(op: &str, styles: &[Style], id: &str) -> Result<usize, String> {
    let found = styles.iter().position(|s| s.id == id);
    found.ok_or_else(|| format!("{op}: the document has no graphic style {id:?}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn numbered(v: f64) -> String {
        canonical(&tidy(&json!(v), true))
    }

    #[test]
    fn numbers_are_written_as_the_editor_writes_them() {
        assert_eq!(numbered(2.0), "2");
        assert_eq!(numbered(f64::from(0.1f32)), "0.1");
        assert_eq!(numbered(-0.00001), "0");
        assert_eq!(numbered(12.34567), "12.3457");
    }

    #[test]
    fn a_layer_list_of_the_items_own_paint_is_none() {
        let own = [
            json!({ "kind": "frameFill" }),
            json!({ "kind": "frameStroke" }),
        ];
        assert!(plain_layers(&own).is_empty());
        let off = [json!({ "kind": "frameFill", "enabled": false })];
        assert_eq!(plain_layers(&off).len(), 1);
    }

    #[test]
    fn older_layers_become_the_engines() {
        let look = Look::of(&json!({
            "stack": {
                "fills": [{ "color": "a", "tint": 40 }, { "color": "b", "opacity": 50 }],
                "strokes": [{ "color": "c", "weight": 3 }],
            },
            "base": { "fill": "x", "strokeWeight": 1 },
        }));
        assert_eq!(look.base[0], "b");
        assert_eq!(look.base[3], 3);
        assert_eq!(look.targets.as_ref().unwrap()[0], 50);
        let layers = look.layers.unwrap();
        assert_eq!(
            layers[0],
            json!({ "kind": "fill", "color": "a", "tint": 40 })
        );
        assert_eq!(layers.len(), 3);
    }

    #[test]
    fn a_merged_look_keeps_every_paint() {
        let look = |fill: &str| Look::of(&json!({ "base": { "fill": fill } }));
        let out = merged(&[look("a"), look("b")]);
        assert_eq!(out.base[0], "a");
        assert_eq!(
            out.layers.unwrap().last().unwrap(),
            &json!({ "kind": "fill", "color": "b" })
        );
    }
}
