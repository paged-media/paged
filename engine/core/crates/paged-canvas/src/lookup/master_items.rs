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

//! Engine ADR 1395 — the master items a document page shows: each one's
//! address on its master (what an edit on the master names), its box on
//! the page and whether the page overrides it, so the editor can say an
//! item is inherited from a master and offer the route to it.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// One master item a page shows (`LookupQuery::MasterItems`'s answer).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MasterItemOnPage {
    /// The item on its master: `master:<id> > rectangle:u5`.
    pub address: String,
    /// The item's own address (`rectangle:u5`).
    pub item: String,
    /// The master spread it stands on, by `Self` id and name.
    pub master_id: String,
    pub master_name: Option<String>,
    /// Its box on the page, `[top, left, bottom, right]` pt, the page's
    /// top-left the origin (the space of `elementGeometry`).
    pub bounds: [f32; 4],
    /// The page (or a master between it and this one) overrides the item:
    /// its own copy shows in the item's place.
    pub overridden: bool,
}

impl CanvasModel {
    /// The master items page `page_id` shows, the nearest master's first,
    /// each master's in its stacking order; none for a page that hides its
    /// master items or applies no master.
    pub(crate) fn master_items_on_page(&self, page_id: &str) -> Vec<MasterItemOnPage> {
        let found = self.scene.spreads.iter().enumerate().find_map(|(si, p)| {
            p.spread
                .pages
                .iter()
                .position(|pg| pg.self_id.as_deref() == Some(page_id))
                .map(|li| (si, li))
        });
        let Some((spread, local)) = found else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for level in paged_renderer::pipeline::geom::page_masters(&self.scene, spread, local) {
            let Some(master) = self.scene.master_spreads.get(&level.master_id) else {
                continue;
            };
            let s = &master.spread;
            let items = s
                .text_frames
                .iter()
                .map(|f| {
                    (
                        &f.self_id,
                        f.bounds,
                        f.item_transform,
                        ElementId::TextFrame as fn(String) -> ElementId,
                    )
                })
                .chain(s.rectangles.iter().map(|f| {
                    (
                        &f.self_id,
                        f.bounds,
                        f.item_transform,
                        ElementId::Rectangle as fn(String) -> ElementId,
                    )
                }))
                .chain(s.ovals.iter().map(|f| {
                    (
                        &f.self_id,
                        f.bounds,
                        f.item_transform,
                        ElementId::Oval as fn(String) -> ElementId,
                    )
                }))
                .chain(s.polygons.iter().map(|f| {
                    (
                        &f.self_id,
                        f.bounds,
                        f.item_transform,
                        ElementId::Polygon as fn(String) -> ElementId,
                    )
                }))
                .chain(s.graphic_lines.iter().map(|f| {
                    (
                        &f.self_id,
                        f.bounds,
                        f.item_transform,
                        ElementId::GraphicLine as fn(String) -> ElementId,
                    )
                }));
            for (self_id, bounds, item_t, kind) in items {
                let Some(id) = self_id.clone() else {
                    continue;
                };
                let spread_box = paged_model::group_bounds::transformed_aabb(bounds, item_t);
                if !paged_renderer::pipeline::geom::master_item_on_page(
                    &level.page_bounds,
                    level.page,
                    spread_box,
                ) {
                    continue;
                }
                let on_page =
                    paged_model::group_bounds::transformed_aabb(spread_box, Some(level.to_page));
                let item = paged_wire::Address::from(kind(id.clone()));
                out.push(MasterItemOnPage {
                    address: paged_wire::Address::OnMaster {
                        master: level.master_id.clone(),
                        item: Box::new(item.clone()),
                    }
                    .to_string(),
                    item: item.to_string(),
                    master_id: level.master_id.clone(),
                    master_name: master.name.clone(),
                    bounds: [on_page.top, on_page.left, on_page.bottom, on_page.right],
                    overridden: level.overrides.iter().any(|o| *o == id),
                });
            }
        }
        out
    }
}
