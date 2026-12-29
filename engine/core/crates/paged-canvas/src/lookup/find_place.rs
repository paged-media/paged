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

//! Where a find hit is set and whether a change takes it (engine ADR
//! 1390): its page and frame, and the reason a change passes it by — its
//! frame locked or hidden (itself or its layer), on a parent spread, or
//! the hit overset.

use paged_wire::{FindHit, FindSkip};

use crate::model::CanvasModel;
use crate::selection::ContentSelection;

impl CanvasModel {
    pub(crate) fn place_find_hits(&self, hits: &mut [FindHit]) {
        let overset = self.built.diagnostics.overset_story_ids();
        let dm = &self.scene.designmap;
        for hit in hits.iter_mut() {
            let sel = ContentSelection::caret(hit.story_id.clone(), hit.start);
            let at = crate::geometry::caret_geometry(&self.built, &sel);
            let past_end = overset.contains(&hit.story_id)
                && crate::geometry::laid_out_end(&self.built, &hit.story_id)
                    .is_none_or(|end| hit.start >= end);
            if past_end {
                hit.skip = Some(FindSkip::Overset);
                continue;
            }
            hit.page_id = at.as_ref().map(|at| at.page_id.0.clone());
            hit.frame_id = at.and_then(|at| at.frame_id);
            // Where nothing is laid out (no font to set it in), its story's
            // first frame says whether a change takes it.
            let set_in = |f: &&paged_model::TextFrame| match &hit.frame_id {
                Some(id) => f.self_id.as_ref() == Some(id),
                None => f.parent_story.as_ref() == Some(&hit.story_id),
            };
            let on_spread = self
                .scene
                .spreads
                .iter()
                .flat_map(|s| s.spread.text_frames.iter())
                .find(set_in);
            let frame = on_spread.or_else(|| {
                self.scene
                    .master_spreads
                    .values()
                    .flat_map(|m| m.spread.text_frames.iter())
                    .find(set_in)
            });
            let Some(frame) = frame else { continue };
            let layer = frame.item_layer.as_deref();
            hit.skip = if frame.locked || paged_scene::layer_locked(dm, layer) {
                Some(FindSkip::Locked)
            } else if !frame.visible || !paged_scene::layer_render_visible(dm, layer) {
                Some(FindSkip::Hidden)
            } else if on_spread.is_none() {
                Some(FindSkip::Parent)
            } else {
                None
            };
        }
    }
}
