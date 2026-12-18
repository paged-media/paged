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

//! The page-item walks X-Ray reads items through: the fields every kind
//! shares, its effects, finding an item or the items of a link, and the
//! locks and layers that hold it.

use super::*;

/// The fields of a page item X-Ray reads, whatever its kind.
pub(super) struct ItemView<'a> {
    pub(super) self_id: Option<&'a str>,
    pub(super) visible: bool,
    pub(super) locked: bool,
    pub(super) nonprinting: bool,
    pub(super) item_layer: Option<&'a str>,
    pub(super) applied_object_style: Option<&'a str>,
    pub(super) has_fill: bool,
    pub(super) fill_color: Option<&'a str>,
    pub(super) stroke_color: Option<&'a str>,
    pub(super) stroke_weight: Option<f32>,
    pub(super) opacity: Option<f32>,
    pub(super) blend_mode: Option<&'a str>,
    pub(super) image_link: Option<&'a str>,
    pub(super) embedded: bool,
    pub(super) fitting: Option<String>,
    pub(super) effects: Vec<EffectFact>,
}

pub(super) fn effect_facts<T: paged_model::effect_stack::EffectBearing>(
    item: &T,
) -> Vec<EffectFact> {
    use paged_model::effect_stack::EffectTarget as T;
    let mut out = Vec::new();
    for (target, name) in [
        (T::Object, "object"),
        (T::Fill, "fill"),
        (T::Stroke, "stroke"),
        (T::Content, "content"),
    ] {
        for entry in item.effect_slots(target).resolved() {
            out.push(EffectFact {
                target: name.into(),
                effect: json(&entry.effect)
                    .get("kind")
                    .and_then(Json::as_str)
                    .unwrap_or("effect")
                    .to_string(),
                enabled: entry.enabled,
            });
        }
    }
    out
}

pub(super) fn fitting_of(f: &Option<paged_model::FrameFittingOption>) -> Option<String> {
    f.as_ref()
        .and_then(|f| {
            json(f)
                .get("fittingOnEmptyFrame")
                .cloned()
                .or(Some(json(f)))
        })
        .and_then(|v| v.as_str().map(str::to_string))
}

/// Calls `visit(kind, view)` for every page item of `spread`.
pub(super) fn for_each_item<'a>(
    spread: &'a paged_model::Spread,
    mut visit: impl FnMut(&'static str, ItemView<'a>),
) {
    for f in &spread.text_frames {
        visit(
            "textFrame",
            ItemView {
                self_id: f.self_id.as_deref(),
                visible: f.visible,
                locked: f.locked,
                nonprinting: f.nonprinting,
                item_layer: f.item_layer.as_deref(),
                applied_object_style: f.applied_object_style.as_deref(),
                has_fill: true,
                fill_color: f.fill_color.as_deref(),
                stroke_color: f.stroke_color.as_deref(),
                stroke_weight: f.stroke_weight,
                opacity: f.opacity,
                blend_mode: f.blend_mode.as_deref(),
                image_link: None,
                embedded: false,
                fitting: None,
                effects: effect_facts(f),
            },
        );
    }
    for f in &spread.rectangles {
        visit(
            "rectangle",
            ItemView {
                self_id: f.self_id.as_deref(),
                visible: f.visible,
                locked: f.locked,
                nonprinting: f.nonprinting,
                item_layer: f.item_layer.as_deref(),
                applied_object_style: f.applied_object_style.as_deref(),
                has_fill: true,
                fill_color: f.fill_color.as_deref(),
                stroke_color: f.stroke_color.as_deref(),
                stroke_weight: f.stroke_weight,
                opacity: f.opacity,
                blend_mode: f.blend_mode.as_deref(),
                image_link: f.image_link.as_deref(),
                embedded: f.image_bytes.is_some(),
                fitting: fitting_of(&f.frame_fitting),
                effects: effect_facts(f),
            },
        );
    }
    for f in &spread.ovals {
        visit(
            "oval",
            ItemView {
                self_id: f.self_id.as_deref(),
                visible: f.visible,
                locked: f.locked,
                nonprinting: f.nonprinting,
                item_layer: f.item_layer.as_deref(),
                applied_object_style: f.applied_object_style.as_deref(),
                has_fill: true,
                fill_color: f.fill_color.as_deref(),
                stroke_color: f.stroke_color.as_deref(),
                stroke_weight: f.stroke_weight,
                opacity: f.opacity,
                blend_mode: f.blend_mode.as_deref(),
                image_link: f.image_link.as_deref(),
                embedded: f.image_bytes.is_some(),
                fitting: None,
                effects: effect_facts(f),
            },
        );
    }
    for f in &spread.polygons {
        visit(
            "polygon",
            ItemView {
                self_id: f.self_id.as_deref(),
                visible: f.visible,
                locked: f.locked,
                nonprinting: f.nonprinting,
                item_layer: f.item_layer.as_deref(),
                applied_object_style: f.applied_object_style.as_deref(),
                has_fill: true,
                fill_color: f.fill_color.as_deref(),
                stroke_color: f.stroke_color.as_deref(),
                stroke_weight: f.stroke_weight,
                opacity: f.opacity,
                blend_mode: f.blend_mode.as_deref(),
                image_link: f.image_link.as_deref(),
                embedded: f.image_bytes.is_some(),
                fitting: None,
                effects: effect_facts(f),
            },
        );
    }
    for f in &spread.graphic_lines {
        visit(
            "graphicLine",
            ItemView {
                self_id: f.self_id.as_deref(),
                visible: f.visible,
                locked: f.locked,
                nonprinting: f.nonprinting,
                item_layer: f.item_layer.as_deref(),
                applied_object_style: f.applied_object_style.as_deref(),
                has_fill: false,
                fill_color: None,
                stroke_color: f.stroke_color.as_deref(),
                stroke_weight: f.stroke_weight,
                opacity: f.opacity,
                blend_mode: f.blend_mode.as_deref(),
                image_link: None,
                embedded: false,
                fitting: None,
                effects: Vec::new(),
            },
        );
    }
}

/// Calls `visit` with the id of every page item of `spread`: frames,
/// shapes, lines, groups and symbol instances (the dry run's census,
/// engine ADR 1310).
pub(crate) fn for_each_item_id(spread: &paged_model::Spread, mut visit: impl FnMut(ElementId)) {
    for_each_item(spread, |kind, view| {
        if let Some(id) = view.self_id {
            visit(element_of_kind(kind, id));
        }
    });
    for g in &spread.groups {
        if let Some(id) = &g.self_id {
            visit(ElementId::Group(id.clone()));
        }
    }
    for i in &spread.instances {
        if let Some(id) = &i.self_id {
            visit(ElementId::Instance(id.clone()));
        }
    }
}

/// The item `id` and the spread holding it, on a body or a master spread.
pub(super) fn find_item<'a>(
    doc: &'a paged_scene::Document,
    id: &'a str,
) -> Option<(&'a paged_model::Spread, ItemView<'a>)> {
    let spreads = doc
        .spreads
        .iter()
        .map(|s| &s.spread)
        .chain(doc.master_spreads.values().map(|m| &m.spread));
    for spread in spreads {
        let mut hit: Option<ItemView<'a>> = None;
        for_each_item(spread, |_, view| {
            if hit.is_none() && view.self_id == Some(id) {
                hit = Some(view);
            }
        });
        if let Some(view) = hit {
            return Some((spread, view));
        }
        if spread
            .groups
            .iter()
            .any(|g| g.self_id.as_deref() == Some(id))
        {
            return Some((
                spread,
                ItemView {
                    self_id: Some(id),
                    visible: true,
                    locked: false,
                    nonprinting: false,
                    item_layer: None,
                    applied_object_style: None,
                    has_fill: false,
                    fill_color: None,
                    stroke_color: None,
                    stroke_weight: None,
                    opacity: None,
                    blend_mode: None,
                    image_link: None,
                    embedded: false,
                    fitting: None,
                    effects: Vec::new(),
                },
            ));
        }
    }
    None
}

/// Every page item placing `uri`.
pub(super) fn find_items_with_link(doc: &paged_scene::Document, uri: &str) -> Vec<String> {
    let mut out = Vec::new();
    for parsed in &doc.spreads {
        for_each_item(&parsed.spread, |_, view| {
            if view.image_link == Some(uri) {
                if let Some(id) = view.self_id {
                    out.push(id.to_string());
                }
            }
        });
    }
    out
}

/// The locked container `id` is pasted into, through its hosts.
pub(super) fn locked_host(spread: &paged_model::Spread, id: &str) -> Option<String> {
    let mut current = id.to_string();
    for _ in 0..64 {
        let host = spread.nested_children.iter().find_map(|(host, children)| {
            children
                .iter()
                .any(|c| frame_ref_id(spread, *c) == Some(current.as_str()))
                .then(|| host.clone())
        })?;
        let mut locked = false;
        for_each_item(spread, |_, view| {
            if view.self_id == Some(host.as_str()) && view.locked {
                locked = true;
            }
        });
        if locked {
            return Some(host);
        }
        current = host;
    }
    None
}

pub(super) fn frame_ref_id(spread: &paged_model::Spread, r: paged_model::FrameRef) -> Option<&str> {
    use paged_model::FrameRef as F;
    match r {
        F::TextFrame(i) => spread.text_frames.get(i)?.self_id.as_deref(),
        F::Rectangle(i) => spread.rectangles.get(i)?.self_id.as_deref(),
        F::Oval(i) => spread.ovals.get(i)?.self_id.as_deref(),
        F::GraphicLine(i) => spread.graphic_lines.get(i)?.self_id.as_deref(),
        F::Polygon(i) => spread.polygons.get(i)?.self_id.as_deref(),
        F::Group(i) => spread.groups.get(i)?.self_id.as_deref(),
        F::Instance(i) => spread.instances.get(i)?.self_id.as_deref(),
    }
}

/// The layer `id` and the layers it sits in, innermost first.
pub(super) fn layer_chain<'a>(
    designmap: &'a paged_model::DesignMap,
    id: &str,
) -> Vec<&'a paged_model::Layer> {
    let mut out: Vec<&paged_model::Layer> = Vec::new();
    let mut cursor = Some(id.to_string());
    for _ in 0..MAX_CHAIN {
        let Some(cur) = cursor else { break };
        let Some(layer) = designmap.layers.iter().find(|l| l.self_id == cur) else {
            break;
        };
        if out.iter().any(|l| l.self_id == layer.self_id) {
            break;
        }
        out.push(layer);
        cursor = layer.parent_id.clone();
    }
    out
}
