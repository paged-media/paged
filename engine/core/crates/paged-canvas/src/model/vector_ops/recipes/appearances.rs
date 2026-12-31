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

//! The fills and strokes of items as plain lists, the item's own among them,
//! and what an older version kept of them (engine ADR 1559): a stack in the
//! label of the item, of which it drew the front ones, or drew the others as
//! items of their own around it.

use paged_model::FrameRef;
use paged_wire::style_ops::{ConvertAppearances, ItemAppearance, SetAppearance};
use paged_wire::Mutation;
use serde_json::{json, Value as Json};

use super::super::{deleted, Ops};
use super::graphic_styles::{follows, Look, Painted, LINK, STYLES};
use super::links::{relabelled, relinked};
use super::store::at;
use crate::element_selection::ElementId;
use crate::model::item_ops::{holder, slots};
use crate::model::CanvasModel;

/// What the label of an item had for its stack, and for the items drawn from
/// it.
const STACK: &str = "appearance";
const BAKED: &str = "appearanceBake";
const LAYER: &str = "appearanceLayer";

impl CanvasModel {
    /// The items named, or all of them; a group stands for what is in it.
    fn painted_items(&self, items: &[ElementId]) -> Vec<ElementId> {
        if !items.is_empty() {
            let one = |id| self.leaf_items("appearances", std::slice::from_ref(id));
            return items
                .iter()
                .filter_map(|id| one(id).ok())
                .flatten()
                .collect();
        }
        let spreads = self.scene.spreads.iter().map(|s| &s.spread);
        let leaves = spreads.flat_map(|spread| {
            let leaves = slots(spread).filter(|s| !matches!(s, FrameRef::Group(_)));
            leaves.filter_map(|s| crate::scope::element_of(spread, s))
        });
        leaves.collect()
    }

    /// How items are painted.
    pub(crate) fn appearances(&self, items: &[ElementId]) -> Vec<ItemAppearance> {
        let painted = |item: ElementId| {
            let Painted { look, label, .. } = self.painted("appearances", &item).ok()?;
            let style = follows(&label);
            let changed = style.is_some_and(|(_, rev)| look.digest() != rev);
            let style = style.map(|(id, _)| id.to_string());
            let look = look.native();
            Some(ItemAppearance {
                item,
                fills: look.paints(false),
                strokes: look.paints(true),
                look: look.usual().digest(),
                style,
                changed,
            })
        };
        let items = self.painted_items(items).into_iter();
        items.filter_map(painted).collect()
    }

    pub(super) fn set_appearance(&self, s: &SetAppearance) -> Ops {
        let op = "setAppearance";
        if s.fills.is_none() && s.strokes.is_none() {
            return Err(format!("{op}: takes fills or strokes"));
        }
        let mut ops = Vec::new();
        for id in self.leaf_items(op, &s.items)? {
            let Painted { look, has, label } = self.painted(op, &id)?;
            let new = look.clone().native();
            let new = new.with(s.fills.as_deref(), s.strokes.as_deref());
            let shown = new.on(&has);
            let count = |of: &Look| of.paints::<Json>(false).len() + of.paints::<Json>(true).len();
            if count(&shown) < count(&new) {
                return Err(format!(
                    "{op}: {} takes one stroke and no fill",
                    id.raw_id()
                ));
            }
            let dressed = self.dressed(&id, &look, &shown);
            ops.extend(dressed.map_err(|why| format!("{op}: {why}"))?);
            if at(&label, &["data", STACK]).is_some() {
                ops.push(relabelled(&id, relinked(&label, STACK, None).as_ref()));
            }
        }
        Ok(ops)
    }

    /// The items a stack was drawn as: the members of the carrier's group that
    /// say so, and those its record names.
    fn drawn_layers(
        &self,
        carrier: &ElementId,
        record: &Json,
    ) -> (Option<ElementId>, Vec<ElementId>) {
        let found = self.named_slots(std::slice::from_ref(carrier), None);
        let Some((spread, slot)) = found
            .ok()
            .and_then(|f| f.first().map(|(s, slots)| (*s, slots[0])))
        else {
            return (None, Vec::new());
        };
        let of = |id: &ElementId| {
            let label = self.recipe_links(id);
            let of = at(&label, &["data", LAYER, "of", "id"]);
            of.and_then(Json::as_str) == Some(carrier.raw_id())
        };
        let named = record.get("layers").and_then(Json::as_array);
        let named: Vec<&str> = named
            .into_iter()
            .flatten()
            .filter_map(Json::as_str)
            .collect();
        let group = holder(spread, slot).filter(|h| matches!(h, FrameRef::Group(_)));
        let layers = slots(spread)
            .filter(|s| !matches!(s, FrameRef::Group(_)) && *s != slot)
            .filter(|s| holder(spread, *s) == group || group.is_none())
            .filter_map(|s| crate::scope::element_of(spread, s))
            .filter(|id| named.contains(&id.raw_id()) || of(id))
            .collect();
        let group = group.and_then(|g| crate::scope::element_of(spread, g));
        (group, layers)
    }

    /// The operations that make the stack of an older version the item's.
    fn converted(&self, id: &ElementId, label: &Json) -> Ops {
        let op = "convertAppearances";
        let bare = relinked(label, BAKED, None);
        let mut kept = bare.unwrap_or_else(|| json!({ "v": 1, "data": {} }));
        let now = self.painted_as(id, kept.clone());
        let mut look = now.look.clone();
        let mut ops = Vec::new();
        if let Some(record) = at(label, &["data", BAKED]) {
            let (group, layers) = self.drawn_layers(id, record);
            if let Some(ElementId::Group(group_id)) = group {
                ops.push(Mutation::DissolveGroup { group_id });
            }
            ops.extend(layers.iter().map(deleted));
            let was = |key: &str| at(record, &["restore", key]).cloned().unwrap_or_default();
            look.base[0] = was("fill");
            look.base[2] = was("stroke");
            if was("weight").is_number() {
                look.base[3] = was("weight");
            }
        }
        // The rev of a style was of the stack alone, so an item that had not
        // been changed since is told by that.
        let before = Look {
            layers: None,
            effects: None,
            targets: None,
            ..now.look.clone()
        };
        let new = look.native().on(&now.has);
        let dressed = self.dressed(id, &now.look, &new);
        ops.extend(dressed.map_err(|why| format!("{op}: {why}"))?);
        kept = relinked(&kept, STACK, None).unwrap_or(json!({ "v": 1, "data": {} }));
        let same = follows(&kept).filter(|(_, rev)| *rev == before.digest());
        if let Some((style, _)) = same {
            let link = json!({ "id": style, "rev": new.digest() });
            kept = relinked(&kept, LINK, Some(link)).unwrap_or(kept);
        }
        let empty = at(&kept, &["data"])
            .and_then(Json::as_object)
            .is_some_and(|d| d.is_empty());
        ops.push(relabelled(id, (!empty).then_some(&kept)));
        Ok(ops)
    }

    pub(super) fn convert_appearances(&self, c: &ConvertAppearances) -> Ops {
        let op = "convertAppearances";
        let old = self.styles_are_old();
        let labelled = match c.items.is_empty() {
            true => self.labelled(),
            false => {
                let items = self.leaf_items(op, &c.items)?.into_iter();
                items
                    .map(|id| (id.clone(), self.recipe_links(&id)))
                    .collect()
            }
        };
        let mut ops = Vec::new();
        for (id, label) in labelled {
            let has = |key: &str| at(&label, &["data", key]).is_some();
            if has(STACK) || has(BAKED) || (old && has(LINK)) {
                ops.extend(self.converted(&id, &label)?);
            }
        }
        if old {
            let styles = self.styles(op)?;
            ops.push(self.kept_styles(&styles)?);
        }
        Ok(ops)
    }

    /// Whether the library of styles is one of an older version.
    fn styles_are_old(&self) -> bool {
        let text = self.library_text(STYLES).ok().flatten();
        let library: Option<Json> = text.and_then(|t| serde_json::from_str(&t).ok());
        let version = library.as_ref().and_then(|l| l.get("v")?.as_u64());
        version.is_some_and(|v| v < STYLES.version)
    }
}
