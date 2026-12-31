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

//! Artwork that gives way to a picture of it (engine ADR 1558): who draws the
//! picture is the caller, as the engine alone draws nothing.

use paged_mutate::ZOrderTarget;
use paged_wire::style_ops::ReplaceWithPicture;
use paged_wire::Mutation;

use super::{deleted, in_order, leaves, Draft, Ops, HANDLE_PREFIX};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

impl CanvasModel {
    pub(super) fn replace_with_picture(&self, r: &ReplaceWithPicture) -> Ops {
        let op = "replaceWithPicture";
        if !r.uri.starts_with("data:image/") {
            return Err(format!("{op}: uri is the data: address of a picture"));
        }
        let [top, left, bottom, right] = r.bounds;
        if !(bottom > top && right > left) {
            return Err(format!("{op}: bounds are [top, left, bottom, right]"));
        }
        let (there, _) = self.place_of_page(op, &r.page)?;
        let found = self
            .named_slots(&r.items, None)
            .map_err(|why| format!("{op}: {why}"))?;
        let spread = &self.scene.spreads[there].spread;
        let [(on, slots)] = found.as_slice() else {
            return Err(format!("{op}: takes the items of one page"));
        };
        if !std::ptr::eq(*on, spread) {
            return Err(format!("{op}: the items are not on that page"));
        }

        let mut draft = Draft::new("picture");
        draft.ops.push(Mutation::InsertFrame {
            page_id: r.page.clone(),
            bounds: (top, left, bottom, right),
        });
        let handle = draft.handle();
        let frame = format!("{HANDLE_PREFIX}{handle}");
        draft.ops.push(Mutation::BindCreated { handle });
        draft.ops.push(Mutation::PlaceImage {
            element_id: frame.clone(),
            uri: r.uri.clone(),
            fit: Some("FitContentToFrame".to_string()),
        });

        // It takes the place of the topmost item.
        let order = in_order(spread);
        let holds = |root| {
            let mut all = Vec::new();
            leaves(spread, root, &mut all);
            let mut own = Vec::new();
            slots.iter().for_each(|s| leaves(spread, *s, &mut own));
            all.iter().any(|leaf| own.contains(leaf))
        };
        let topmost = order.iter().rposition(|root| holds(*root));
        if let Some(at) = topmost.filter(|at| at + 1 < order.len()) {
            draft.ops.push(Mutation::ReorderElement {
                element_id: ElementId::Rectangle(frame),
                to: ZOrderTarget::Index(at + 1),
            });
        }
        if !r.keep {
            let mut gone = Vec::new();
            for slot in slots {
                leaves(spread, *slot, &mut gone);
            }
            let groups = r.items.iter().filter_map(|id| match id {
                ElementId::Group(group_id) => Some(Mutation::DissolveGroup {
                    group_id: group_id.clone(),
                }),
                _ => None,
            });
            draft.ops.extend(groups);
            let gone = gone
                .iter()
                .filter_map(|l| crate::scope::element_of(spread, *l));
            draft.ops.extend(gone.map(|id| deleted(&id)));
        }
        Ok(draft.ops)
    }
}
