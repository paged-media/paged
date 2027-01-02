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

//! The pages of a build: finding one, and where they lie on the canvas
//! (engine ADR 1011).

use paged_compose::{DisplayList, Transform};
use paged_scene::Document;

use super::{BuiltDocument, BuiltPage, PageId};

impl BuiltPage {
    /// A page of no document: `list` on a page of this size.
    pub fn of_list(index: usize, (width_pt, height_pt): (f32, f32), list: DisplayList) -> Self {
        BuiltPage {
            id: PageId::synthetic(0, index),
            width_pt,
            height_pt,
            spread_origin: (0.0, 0.0),
            spread_transform: Transform::IDENTITY,
            canvas_origin: (0.0, 0.0),
            joins: Default::default(),
            list,
            layout_generation: 0,
            numbering_generation: 0,
            stats: Default::default(),
            story_layout: Vec::new(),
            footnotes: Vec::new(),
            diagnostics: Vec::new(),
            cell_rects: Vec::new(),
            anchored_boxes: Vec::new(),
            resource_tiles_needed: Vec::new(),
            scene_layer_frames: Vec::new(),
        }
    }
}

impl BuiltDocument {
    /// A build without pages, for an export that is given them one by one.
    pub fn without_pages() -> Self {
        BuiltDocument {
            pages: Vec::new(),
            stats: Default::default(),
            breaks: Vec::new(),
            diagnostics: Default::default(),
            resource_tiles_needed: Vec::new(),
            overset: Default::default(),
            paragraph_starts: Default::default(),
            structure_names: Vec::new(),
            structure_roles: Default::default(),
            grow_passes: 1,
            fresh_pages: Vec::new(),
            fitted_bounds: Default::default(),
            canvas: Default::default(),
        }
    }
}

/// The pages as [`paged_model::canvas_layout`] takes them.
#[derive(Debug, Clone, Default)]
pub(crate) struct CanvasPlan {
    pages: Vec<paged_model::CanvasPage>,
    binding: paged_model::PageBinding,
}

impl CanvasPlan {
    pub(crate) fn of(document: &Document, pages: &[BuiltPage]) -> Self {
        let setup = &document.designmap.document_preference;
        CanvasPlan {
            binding: paged_model::PageBinding {
                facing: setup.facing_pages,
                right_to_left: setup.page_binding.as_deref() == Some("RightToLeft"),
            },
            pages: document
                .spreads
                .iter()
                .enumerate()
                .flat_map(|(spread, parsed)| parsed.spread.pages.iter().map(move |p| (spread, p)))
                .zip(pages)
                .map(|((spread, page), built)| paged_model::CanvasPage {
                    size: (built.width_pt, built.height_pt),
                    origin: page.canvas_origin,
                    spread,
                    on_spread: (page.item_transform.is_some() || built.spread_origin != (0.0, 0.0))
                        .then_some(built.spread_origin),
                })
                .collect(),
        }
    }

    pub(crate) fn arrange(&self, pages: &mut [BuiltPage], by: paged_model::PageArrangement) {
        let slots = paged_model::canvas_layout(&self.pages, self.binding, by);
        for (page, slot) in pages.iter_mut().zip(slots) {
            page.canvas_origin = slot.origin;
            page.joins = slot.joins;
        }
    }
}

impl BuiltDocument {
    /// Look up a page by stable id. Linear scan — `pages` typically
    /// fits in cache, and the canvas worker calls this once per
    /// viewport-visible page per dirty event. If a future profile
    /// shows this in hot paths, swap to an `IndexMap` keyed by
    /// `PageId` without changing the public signature.
    pub fn page(&self, id: &PageId) -> Option<&BuiltPage> {
        self.pages.iter().find(|p| &p.id == id)
    }

    /// Convenience for the canvas Tier 4: hand back just the slice
    /// of render commands for one page. Mirrors the
    /// `display_list_for_page(page_id)` accessor named in the
    /// canvas concept (`docs/design/canvas.md` §4.4).
    pub fn display_list_for_page(&self, id: &PageId) -> Option<&DisplayList> {
        self.page(id).map(|p| &p.list)
    }

    /// All page ids in document order. The canvas's page navigator
    /// and minimap consume this to drive the snapshot atlas. Returns
    /// an iterator so callers don't pay for the `Vec` allocation when
    /// they only want a count or a prefix.
    pub fn page_ids(&self) -> impl Iterator<Item = &PageId> {
        self.pages.iter().map(|p| &p.id)
    }

    /// Engine ADR 1011, amendment 2 — lay the pages out on the canvas in
    /// another arrangement than a build's own (spreads side by side):
    /// the viewer's stack. What a page draws does not change.
    pub fn arrange_pages(&mut self, by: paged_model::PageArrangement) {
        self.canvas.arrange(&mut self.pages, by);
    }
}
