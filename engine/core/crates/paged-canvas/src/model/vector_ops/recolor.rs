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

//! Other colours for artwork (engine ADR 1558). Nothing is edited in place:
//! the items take other swatches, and a gradient whose stops change is made
//! anew, so what uses the old ones elsewhere keeps its colours.

use std::collections::HashMap;

use paged_color::harmony::{self, Rgb, Rule, Used};
use paged_model::FrameRef;
use paged_mutate::appearance_wire::PaintLayerSpec;
use paged_mutate::{GradientSpec, GradientStopSpec, PropertyPath, Value};
use paged_wire::style_ops::{
    ArtworkColor, ArtworkColors, HarmonyRule, RecolorArtwork, RecolorSettings, RecolorWay,
};
use paged_wire::Mutation;
use serde_json::Value as Json;

use super::recipes::{at, stamped};
use super::{leaves, set, Draft, Ops};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// What is no colour to change.
const NO_COLOR: [&str; 4] = ["Swatch/None", "Color/None", "Color/Registration", "n"];
const GRADIENT: &str = "Gradient/";

/// Where an item names a swatch.
#[derive(Clone, Copy, PartialEq)]
enum Place {
    Fill,
    Stroke,
    Layer(usize),
    /// A list of the module's own appearance, which older documents have.
    Older(&'static str, usize),
}

struct Slot {
    item: ElementId,
    place: Place,
    swatch: String,
}

struct Color {
    swatch: String,
    name: String,
    rgb: Rgb,
    model: String,
    uses: u32,
    items: Vec<ElementId>,
    tints: Vec<f32>,
}

impl Color {
    fn spot(&self) -> bool {
        self.model == "spot"
    }

    fn used(&self) -> Used {
        Used {
            rgb: self.rgb,
            weight: f64::from(self.uses),
        }
    }
}

/// How a selection is coloured.
#[derive(Default)]
struct Artwork {
    /// The one used most first.
    colors: Vec<Color>,
    slots: Vec<Slot>,
    layers: HashMap<ElementId, Vec<PaintLayerSpec>>,
}

#[derive(Clone, PartialEq)]
enum Becomes {
    Swatch(String),
    Rgb(Rgb),
}

fn hex(rgb: Rgb) -> String {
    let [r, g, b] = rgb;
    format!("#{r:02X}{g:02X}{b:02X}")
}

fn parsed(text: &str) -> Option<Rgb> {
    let digits = text.strip_prefix('#')?;
    let at = |i: usize| u8::from_str_radix(digits.get(i..i + 2)?, 16).ok();
    match digits.len() {
        6 => Some([at(0)?, at(2)?, at(4)?]),
        _ => None,
    }
}

impl CanvasModel {
    fn shown(&self, swatch: &str) -> Option<(Rgb, String, String)> {
        let seen = self.color_preview(swatch)?;
        Some((parsed(&seen.rgb_hex)?, seen.name, seen.model.to_lowercase()))
    }

    /// `items`, the members of groups instead of the groups.
    pub(super) fn leaf_items(
        &self,
        op: &str,
        items: &[ElementId],
    ) -> Result<Vec<ElementId>, String> {
        let found = self
            .named_slots(items, None)
            .map_err(|why| format!("{op}: {why}"))?;
        let mut out = Vec::new();
        for (spread, slots) in found {
            let mut all: Vec<FrameRef> = Vec::new();
            for slot in slots {
                leaves(spread, slot, &mut all);
            }
            out.extend(
                all.iter()
                    .filter_map(|l| crate::scope::element_of(spread, *l)),
            );
        }
        Ok(out)
    }

    fn artwork(&self, op: &str, items: &[ElementId]) -> Result<Artwork, String> {
        let mut art = Artwork::default();
        let mut tints: HashMap<String, Vec<f32>> = HashMap::new();
        for item in self.leaf_items(op, items)? {
            let read = self.element_properties(&item);
            let entries = read.map(|p| p.entries).unwrap_or_default();
            let tint = entries.iter().find_map(|e| match (e.path, &e.value) {
                (PropertyPath::FrameFillTint, Some(Value::Length(Some(v)))) => Some(*v),
                _ => None,
            });
            let tint = tint.filter(|v| (0.0..100.0).contains(v));
            let mut slot = |place: Place, swatch: &str| {
                let is_color = !swatch.is_empty() && !NO_COLOR.contains(&swatch);
                if is_color {
                    art.slots.push(Slot {
                        item: item.clone(),
                        place,
                        swatch: swatch.to_string(),
                    });
                }
                is_color
            };
            for entry in &entries {
                match (&entry.path, &entry.value) {
                    (PropertyPath::FrameFillColor, Some(Value::ColorRef(Some(c)))) => {
                        if slot(Place::Fill, c) {
                            tints.entry(c.clone()).or_default().extend(tint);
                        }
                    }
                    (PropertyPath::FrameStrokeColor, Some(Value::ColorRef(Some(c)))) => {
                        slot(Place::Stroke, c);
                    }
                    (PropertyPath::FrameAppearance, Some(Value::Appearance { layers, .. })) => {
                        for (i, layer) in layers.iter().enumerate() {
                            slot(Place::Layer(i), layer.color.as_deref().unwrap_or_default());
                        }
                        art.layers.insert(item.clone(), layers.clone());
                    }
                    _ => {}
                }
            }
            let label = self.recipe_links(&item);
            for list in ["fills", "strokes"] {
                let older = at(&label, &["data", "appearance", list]);
                let older = older.and_then(Json::as_array).into_iter().flatten();
                for (i, layer) in older.enumerate() {
                    let color = layer.get("color").and_then(Json::as_str);
                    slot(Place::Older(list, i), color.unwrap_or_default());
                }
            }
        }

        let mut uses: Vec<(String, u32, Vec<ElementId>)> = Vec::new();
        for slot in &art.slots {
            let mut used = |swatch: &str| {
                let at = uses.iter().position(|(s, ..)| s == swatch);
                let at = at.unwrap_or_else(|| {
                    uses.push((swatch.to_string(), 0, Vec::new()));
                    uses.len() - 1
                });
                let (_, n, items) = &mut uses[at];
                *n += 1;
                if !items.contains(&slot.item) {
                    items.push(slot.item.clone());
                }
            };
            match self.gradient_detail(&slot.swatch) {
                Some(gradient) => {
                    let stops = gradient.stops.iter().map(|s| s.stop_color_ref.as_str());
                    stops
                        .filter(|s| !s.is_empty() && !NO_COLOR.contains(s))
                        .for_each(&mut used);
                }
                None => used(&slot.swatch),
            }
        }
        for (swatch, uses, items) in uses {
            let Some((rgb, name, model)) = self.shown(&swatch) else {
                continue;
            };
            let mut tints = tints.remove(&swatch).unwrap_or_default();
            tints.sort_by(f32::total_cmp);
            tints.dedup();
            art.colors.push(Color {
                swatch,
                name,
                rgb,
                model,
                uses,
                items,
                tints,
            });
        }
        art.colors.sort_by_key(|c| std::cmp::Reverse(c.uses));
        Ok(art)
    }

    /// The swatches a colour may become the nearest of.
    fn colors_of(&self, op: &str, group: Option<&str>) -> Result<Vec<(String, Rgb)>, String> {
        let palette = &self.scene().palette;
        let mut ids: Vec<String> = self.swatches().into_iter().map(|s| s.self_id).collect();
        if let Some(name) = group {
            let mut groups = palette.color_groups.values();
            let found = groups.find(|g| g.self_id == name || g.name.as_deref() == Some(name));
            let members =
                found.ok_or_else(|| format!("{op}: there is no colour group {name:?}"))?;
            ids.retain(|id| members.members.contains(id));
        }
        ids.retain(|id| !NO_COLOR.contains(&id.as_str()));
        let shown = ids.into_iter().filter_map(|id| {
            let (rgb, ..) = self.shown(&id)?;
            Some((id, rgb))
        });
        let shown: Vec<_> = shown.collect();
        match shown.is_empty() {
            true => Err(format!("{op}: there is no swatch to take the colours from")),
            false => Ok(shown),
        }
    }

    /// What every colour of `art` becomes; none for one that stays.
    fn recolored(
        &self,
        op: &str,
        art: &Artwork,
        how: &RecolorSettings,
    ) -> Result<Vec<Option<Becomes>>, String> {
        let way = how.way.unwrap_or(match how.map.is_empty() {
            true => RecolorWay::Harmony,
            false => RecolorWay::Map,
        });
        // An ink is a decision about the press: a spot colour keeps its
        // plate, and nothing else is moved onto it.
        let moving: Vec<usize> = (0..art.colors.len())
            .filter(|i| way == RecolorWay::Map || how.spots || !art.colors[*i].spot())
            .collect();
        let used: Vec<Used> = moving.iter().map(|i| art.colors[*i].used()).collect();
        let to: Vec<Option<Becomes>> = match way {
            RecolorWay::Harmony => {
                let harmony = harmony_of(op, art, how)?;
                let new = harmony::harmonized(&used, &harmony, how.neutrals);
                new.into_iter().map(|c| Some(Becomes::Rgb(c))).collect()
            }
            RecolorWay::Reduce => {
                let kept = harmony::reduced(&used, how.count.unwrap_or(3).max(1) as usize);
                let named = |i: usize| art.colors[moving[i]].swatch.clone();
                kept.into_iter()
                    .map(|i| Some(Becomes::Swatch(named(i))))
                    .collect()
            }
            RecolorWay::Library => {
                let library = self.colors_of(op, how.color_group.as_deref())?;
                let rgbs: Vec<Rgb> = library.iter().map(|(_, rgb)| *rgb).collect();
                let nearest = |u: &Used| harmony::nearest(u.rgb, &rgbs);
                used.iter()
                    .map(|u| nearest(u).map(|i| Becomes::Swatch(library[i].0.clone())))
                    .collect()
            }
            RecolorWay::Map => {
                let named = |i: &usize| {
                    let from = &art.colors[*i].swatch;
                    let Some(row) = how.map.iter().find(|row| row.from == *from) else {
                        return Ok(None);
                    };
                    if let Some(rgb) = parsed(&row.to) {
                        return Ok(Some(Becomes::Rgb(rgb)));
                    }
                    let palette = &self.scene().palette;
                    let there = palette.colors.contains_key(&row.to)
                        || palette.gradients.contains_key(&row.to);
                    match there {
                        true => Ok(Some(Becomes::Swatch(row.to.clone()))),
                        false => Err(format!("{op}: the document has no swatch {:?}", row.to)),
                    }
                };
                moving.iter().map(named).collect::<Result<_, String>>()?
            }
        };
        let mut out = vec![None; art.colors.len()];
        for (i, to) in moving.into_iter().zip(to) {
            let from = &art.colors[i];
            let same = match &to {
                Some(Becomes::Swatch(s)) => *s == from.swatch,
                Some(Becomes::Rgb(rgb)) => *rgb == from.rgb,
                None => true,
            };
            if !same && !how.locked.contains(&from.swatch) {
                out[i] = to;
            }
        }
        Ok(out)
    }

    /// The colours of `items`, what they would become and the harmony they
    /// would take.
    pub(crate) fn artwork_colors(
        &self,
        items: &[ElementId],
        how: Option<&RecolorSettings>,
    ) -> ArtworkColors {
        let op = "recolorArtwork";
        let refused = |why: String| ArtworkColors {
            refusal: Some(why),
            ..ArtworkColors::default()
        };
        let art = match self.artwork(op, items) {
            Ok(art) => art,
            Err(why) => return refused(why),
        };
        let nothing = vec![None; art.colors.len()];
        let (to, refusal) = match how.map(|how| self.recolored(op, &art, how)) {
            Some(Err(why)) => (nothing, Some(why)),
            Some(Ok(to)) => (to, None),
            None => (nothing, None),
        };
        let harmony = how.and_then(|how| harmony_of(op, &art, how).ok());
        let harmony = harmony.unwrap_or_default().into_iter().map(hex).collect();
        let row = |(c, to): (Color, Option<Becomes>)| ArtworkColor {
            swatch: c.swatch,
            name: c.name,
            rgb: hex(c.rgb),
            model: c.model,
            uses: c.uses,
            items: c.items,
            tints: c.tints,
            to: to.map(|to| match to {
                Becomes::Swatch(s) => s,
                Becomes::Rgb(rgb) => hex(rgb),
            }),
        };
        ArtworkColors {
            colors: art.colors.into_iter().zip(to).map(row).collect(),
            harmony,
            refusal,
        }
    }

    pub(super) fn recolor_artwork(&self, r: &RecolorArtwork) -> Ops {
        let op = "recolorArtwork";
        let how = r.settings.clone().unwrap_or_default();
        let art = self.artwork(op, &r.items)?;
        if art.colors.is_empty() {
            return Err(format!("{op}: the items have no colour to change"));
        }
        let to = self.recolored(op, &art, &how)?;
        let mut draft = Draft::new("recolor");
        let mut swatches: HashMap<String, String> = HashMap::new();
        for (color, to) in art.colors.iter().zip(to) {
            let new = match to {
                None => continue,
                Some(Becomes::Swatch(s)) => s,
                // One plate stays one plate.
                Some(Becomes::Rgb(rgb)) if color.spot() && !how.spots => draft.spot(self, rgb),
                Some(Becomes::Rgb(rgb)) => draft.rgb(self, rgb.map(f64::from)),
            };
            swatches.insert(color.swatch.clone(), new);
        }
        for slot in &art.slots {
            if slot.swatch.starts_with(GRADIENT) && !swatches.contains_key(&slot.swatch) {
                let new = self.recolored_gradient(&mut draft, &slot.swatch, &swatches);
                if let Some(new) = new {
                    swatches.insert(slot.swatch.clone(), new);
                }
            }
        }

        let mut layers = art.layers;
        let mut layered: Vec<ElementId> = Vec::new();
        let mut older: Vec<(ElementId, Json)> = Vec::new();
        for slot in &art.slots {
            let Some(new) = swatches.get(&slot.swatch) else {
                continue;
            };
            let color = || Value::ColorRef(Some(new.clone()));
            match slot.place {
                Place::Fill => {
                    draft
                        .ops
                        .push(set(&slot.item, PropertyPath::FrameFillColor, color()))
                }
                Place::Stroke => {
                    draft
                        .ops
                        .push(set(&slot.item, PropertyPath::FrameStrokeColor, color()))
                }
                Place::Layer(i) => {
                    if let Some(layer) = layers.get_mut(&slot.item).and_then(|l| l.get_mut(i)) {
                        layer.color = Some(new.clone());
                    }
                    if !layered.contains(&slot.item) {
                        layered.push(slot.item.clone());
                    }
                }
                Place::Older(list, i) => {
                    if !older.iter().any(|(id, _)| *id == slot.item) {
                        older.push((slot.item.clone(), self.recipe_links(&slot.item)));
                    }
                    let label = older.iter_mut().find(|(id, _)| *id == slot.item);
                    if let Some((_, label)) = label {
                        label["data"]["appearance"][list][i]["color"] = new.clone().into();
                    }
                }
            }
        }
        for item in layered {
            let layers = layers.remove(&item).unwrap_or_default();
            let value = Value::Appearance { layers, prev: None };
            draft
                .ops
                .push(set(&item, PropertyPath::FrameAppearance, value));
        }
        for (item, label) in older {
            let stack = label["data"]["appearance"].clone();
            draft
                .ops
                .push(stamped(&item, &label, "appearance", Some(stack)));
        }
        Ok(draft.ops)
    }

    /// `id` with the stops `swatches` changes; none when it changes none.
    fn recolored_gradient(
        &self,
        draft: &mut Draft,
        id: &str,
        swatches: &HashMap<String, String>,
    ) -> Option<String> {
        let old = self.gradient_detail(id)?;
        let changes = |s: &str| swatches.contains_key(s);
        if !old.stops.iter().any(|s| changes(&s.stop_color_ref)) {
            return None;
        }
        // A kind that is not known could only be written as another one.
        let kind = match old.kind.as_str() {
            "linear" => "Linear",
            "radial" => "Radial",
            "conic" => "Conic",
            _ => return None,
        };
        let stops = old.stops.into_iter().map(|s| GradientStopSpec {
            stop_color: swatches
                .get(&s.stop_color_ref)
                .cloned()
                .unwrap_or(s.stop_color_ref),
            location_pct: s.location_pct,
            midpoint_pct: s.midpoint_pct,
            opacity_pct: s.opacity_pct,
            color: s.color,
        });
        let there = &self.scene().palette.gradients;
        let mut ids = (1..).map(|n| format!("{GRADIENT}Recolored{n}"));
        let free = |id: &String| !there.contains_key(id) && !draft.inks.contains(id);
        let new = ids.find(free)?;
        draft.inks.push(new.clone());
        draft.ops.push(Mutation::CreateGradient {
            spec: GradientSpec {
                self_id: Some(new.clone()),
                name: Some(format!("{} (recolored)", old.name)),
                kind: kind.to_string(),
                stops: stops.collect(),
            },
        });
        Some(new)
    }
}

impl Draft {
    /// A spot swatch of this colour, named by it.
    fn spot(&mut self, model: &CanvasModel, rgb: Rgb) -> String {
        let name = hex(rgb);
        let id = format!("Color/Spot{}", &name[1..]);
        let there = model.scene().palette.colors.contains_key(&id);
        if !there && !self.inks.contains(&id) {
            self.inks.push(id.clone());
            let mut spec = super::swatch_spec(&id, name, "RGB", rgb.map(f32::from).to_vec());
            spec.model = Some("Spot".to_string());
            self.ops.push(Mutation::CreateSwatch { spec });
        }
        id
    }
}

/// The colours of the harmony `how` asks for, its base first.
fn harmony_of(op: &str, art: &Artwork, how: &RecolorSettings) -> Result<Vec<Rgb>, String> {
    let base = match &how.base {
        Some(base) => parsed(base).ok_or_else(|| format!("{op}: {base:?} is no #rrggbb"))?,
        None => {
            let used: Vec<Used> = art.colors.iter().map(Color::used).collect();
            harmony::base_of(&used)
                .ok_or_else(|| format!("{op}: the items have no colour to change"))?
        }
    };
    let rule = match how.rule.unwrap_or_default() {
        HarmonyRule::Complementary => Rule::Complementary,
        HarmonyRule::Analogous => Rule::Analogous,
        HarmonyRule::Triadic => Rule::Triadic,
        HarmonyRule::SplitComplementary => Rule::SplitComplementary,
        HarmonyRule::Tetradic => Rule::Tetradic,
        HarmonyRule::Monochromatic => Rule::Monochromatic,
        HarmonyRule::Shades => Rule::Shades,
        HarmonyRule::Tints => Rule::Tints,
    };
    let turn = f64::from(how.rotate.unwrap_or(0.0));
    Ok(harmony::turned(&harmony::harmony(base, rule), turn))
}
