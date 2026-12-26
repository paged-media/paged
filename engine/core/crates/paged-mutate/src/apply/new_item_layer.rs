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

//! Engine ADR 1516 — the layer a new page item goes on.

use paged_model::{DesignMap, FrameRef, Spread};

use super::symbol::item_layer_of;

/// The layer new items go on: the frontmost one that draws, prints and is
/// not locked (its parents counted). `None` when there is no such layer.
pub(super) fn front_open_layer(designmap: &DesignMap) -> Option<String> {
    designmap
        .layers
        .iter()
        .rev()
        .map(|l| l.self_id.as_str())
        .find(|id| {
            paged_scene::layer_render_visible(designmap, Some(id))
                && !paged_scene::layer_locked(designmap, Some(id))
        })
        .map(str::to_string)
}

/// The layer of a new item on `spread`, `front` being the document's
/// [`front_open_layer`]. An item on no layer draws in front of every
/// layer, so on a spread that holds one the new item joins it: a new item
/// never lands behind what is there because of its layer.
pub(super) fn new_item_layer(spread: &Spread, front: Option<String>) -> Option<String> {
    front.filter(|_| !holds_loose_item(spread))
}

/// The layer of a new item going into the group at `group_idx`: the
/// members', so a group stays on one layer; an empty group's as for any
/// new item.
pub(super) fn new_member_layer(
    spread: &Spread,
    group_idx: usize,
    front: Option<String>,
) -> Option<String> {
    match spread.groups.get(group_idx) {
        Some(g) if !g.members.is_empty() => item_layer_of(spread, FrameRef::Group(group_idx)),
        _ => new_item_layer(spread, front),
    }
}

/// Whether an item listed on the spread is on no layer.
fn holds_loose_item(spread: &Spread) -> bool {
    if spread.frames_in_order.is_empty() {
        // No z-table: every item of the lists is on the spread.
        return spread.text_frames.iter().any(|i| i.item_layer.is_none())
            || spread.rectangles.iter().any(|i| i.item_layer.is_none())
            || spread.ovals.iter().any(|i| i.item_layer.is_none())
            || spread.graphic_lines.iter().any(|i| i.item_layer.is_none())
            || spread.polygons.iter().any(|i| i.item_layer.is_none())
            || spread.instances.iter().any(|i| i.item_layer.is_none());
    }
    spread
        .frames_in_order
        .iter()
        .any(|r| item_layer_of(spread, *r).is_none())
}
