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

//! Engine ADR 1398 — the read of the per-target effect paths
//! (`frameStrokeDropShadowSize`, …): the object path's row, read off the
//! fill, stroke or content target's effects.

use paged_model::effect_stack::EffectBearing;
use paged_mutate::{EffectTargetName, PropertyPath, Value};
use paged_wire::ElementId;

use super::property_entries::{
    drop_shadow_entries, effect_property_entries, gradient_feather_entry, target_property_entries,
};
use super::CanvasModel;
use super::virtual_set::ReadError;

/// `path`'s value on `target` of `item`; `None` when the target has no
/// slot for the path's effect (a polygon's stroke has no drop shadow).
pub(crate) fn target_effect_value(
    item: &dyn EffectBearing,
    target: EffectTargetName,
    path: PropertyPath,
) -> Option<Value> {
    let (kind, _) = path.indesign_effect_field()?;
    let slots = item.effect_slots(target.target());
    if !slots.has_slot(kind) {
        return None;
    }
    let shadow = slots.drop_shadow.and_then(Option::as_ref);
    let mut rows = drop_shadow_entries(shadow);
    rows.extend(target_property_entries(None, None, None, shadow));
    rows.extend(effect_property_entries(slots.effects, None));
    rows.push(gradient_feather_entry(slots.effects));
    rows.into_iter().find(|e| e.path == path)?.value
}

impl CanvasModel {
    /// The page item `id` names as an effect-bearing item: a text frame,
    /// rectangle, oval or polygon on a spread or a master, or an anchored
    /// frame in a story.
    pub(crate) fn effect_bearing(&self, id: &str) -> Option<&dyn EffectBearing> {
        let hit = |s: &Option<String>| s.as_deref() == Some(id);
        let scene = &self.scene;
        for spread in scene
            .spreads
            .iter()
            .map(|s| &s.spread)
            .chain(scene.master_spreads.values().map(|m| &m.spread))
        {
            if let Some(f) = spread.text_frames.iter().find(|f| hit(&f.self_id)) {
                return Some(f);
            }
            if let Some(f) = spread.rectangles.iter().find(|f| hit(&f.self_id)) {
                return Some(f);
            }
            if let Some(f) = spread.ovals.iter().find(|f| hit(&f.self_id)) {
                return Some(f);
            }
            if let Some(f) = spread.polygons.iter().find(|f| hit(&f.self_id)) {
                return Some(f);
            }
        }
        scene
            .stories
            .iter()
            .find_map(|s| paged_model::anchored_frame_in(&s.story.paragraphs, id))
            .filter(|f| !matches!(f.frame_kind, paged_model::AnchoredFrameKind::Group))
            .map(|f| f as &dyn EffectBearing)
    }

    /// The read of a per-target effect path (`None`: not one).
    pub(crate) fn target_effect_row(
        &self,
        element_id: &ElementId,
        path: &str,
    ) -> Option<Result<Value, ReadError>> {
        let (target, object) = paged_introspect::target_effects::lookup_target_effect(path)?;
        let what = format!("frame.{path}");
        let Some(item) = self.effect_bearing(element_id.raw_id()) else {
            return Some(Err(ReadError::NotFound(format!(
                "{what}: no text frame, rectangle, oval or polygon `{}`",
                element_id.raw_id()
            ))));
        };
        Some(target_effect_value(item, target, object).ok_or_else(|| {
            ReadError::NoSuchPath(format!("{what}: this item's target has no such effect"))
        }))
    }
}
