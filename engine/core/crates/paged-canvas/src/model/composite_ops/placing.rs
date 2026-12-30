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

//! A movie or a sound on a page, and one item in another's place (engine ADR
//! 1581).

use paged_model::media::MediaKind;
use paged_wire::structure_ops::{InsertMedia, ReplaceItem};
use paged_wire::ByteBuf;

use super::*;
use crate::scope::element_of;

/// The poster of a medium that came without one: one grey pixel, a PNG.
const GREY: [u8; 69] = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x68, 0x68, 0x68, 0x00,
    0x00, 0x03, 0x04, 0x01, 0x81, 0x4b, 0xd3, 0xc3, 0x45, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
    0x44, 0xae, 0x42, 0x60, 0x82,
];

impl CanvasModel {
    pub(super) fn insert_media(&self, m: &InsertMedia) -> Ops {
        let (_, _, page) = self
            .page_of(&m.page_id)
            .ok_or_else(|| format!("insertMedia: no page {}", m.page_id.0))?;
        if !m.media.is_valid() {
            return Err("insertMedia: the medium has no source".into());
        }
        let [width, height] = m.size.unwrap_or(match m.media.kind {
            MediaKind::Sound => [36.0, 36.0],
            MediaKind::Movie => [480.0, 270.0],
        });
        if !(width > 0.0 && height > 0.0) {
            return Err("insertMedia: size is [width, height]".into());
        }
        let (pw, ph) = (page.bounds.width(), page.bounds.height());
        let fit = (pw / width).min(ph / height).min(1.0);
        let (w, h) = (width * fit / 2.0, height * fit / 2.0);
        let [x, y] = m.center.unwrap_or([pw / 2.0, ph / 2.0]);
        let poster = m.poster.clone().filter(|p| !p.as_slice().is_empty());
        Ok(vec![
            Mutation::InsertFrame {
                page_id: m.page_id.clone(),
                bounds: (y - h, x - w, y + h, x + w),
            },
            Mutation::BindCreated {
                handle: "media".into(),
            },
            Mutation::ReplaceImageBytes {
                element_id: "$h:media".into(),
                bytes: Some(poster.unwrap_or_else(|| ByteBuf(GREY.to_vec()))),
            },
            Mutation::SetElementProperty {
                element_id: ElementId::Rectangle("$h:media".into()),
                path: PropertyPath::FrameMedia,
                value: Value::Media(Some(m.media.clone())),
            },
        ])
    }

    pub(super) fn replace_item(&self, r: &ReplaceItem) -> Ops {
        let id = r.item.raw_id();
        let missing = || format!("replaceItem: {id}: no such item on a page");
        let found = self.scene.spreads.iter().find_map(|s| {
            let order = match s.spread.frames_in_order.is_empty() {
                true => paged_mutate::implicit_order(&s.spread),
                false => s.spread.frames_in_order.clone(),
            };
            let is_it = |i: &FrameRef| element_of(&s.spread, *i).as_ref() == Some(&r.item);
            let at = order.iter().position(is_it)?;
            Some((&s.spread, order[at], at))
        });
        let (spread, item, at) = found.ok_or_else(missing)?;
        if group_around(spread, item).is_some() {
            return Err(format!("replaceItem: {id} is in a group"));
        }
        let first = || spread.pages.first()?.self_id.clone();
        let page = self.item_page_id(&r.item).or_else(first);
        Ok(vec![
            Mutation::DeleteItems {
                items: vec![r.item.clone()],
            },
            Mutation::PasteElements {
                snippet: r.snippet.clone(),
                page_id: PageId(page.ok_or_else(missing)?),
                center: None,
            },
            Mutation::BindCreated {
                handle: "item".into(),
            },
            Mutation::ReorderElement {
                element_id: ElementId::Group("$h:item".into()),
                to: ZOrderTarget::Index(at),
            },
        ])
    }
}
