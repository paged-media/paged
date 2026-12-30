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

//! What a document's recipes are, for a panel or a script.

use std::fmt::Write as _;

use paged_model::{FrameRef, Spread};
use paged_wire::recipe_ops::RecipeKind;

use super::links::{Linked, Recipe};
use super::{blend, on_path, pattern, repeat, Params};
use crate::element_selection::ElementId;
use crate::lookup::RecipeInfo;
use crate::model::item_ops::{self_id, slots};
use crate::model::CanvasModel;

/// Folds an item, as the document has it, into `hash`.
fn fold(hash: &mut paged_pixel::Fnv1a64, spread: &Spread, slot: FrameRef) -> std::fmt::Result {
    match slot {
        FrameRef::TextFrame(i) => write!(hash, "{:?}", spread.text_frames.get(i)),
        FrameRef::Rectangle(i) => write!(hash, "{:?}", spread.rectangles.get(i)),
        FrameRef::Oval(i) => write!(hash, "{:?}", spread.ovals.get(i)),
        FrameRef::GraphicLine(i) => write!(hash, "{:?}", spread.graphic_lines.get(i)),
        FrameRef::Polygon(i) => write!(hash, "{:?}", spread.polygons.get(i)),
        FrameRef::Group(i) => write!(hash, "{:?}", spread.groups.get(i)),
        FrameRef::Instance(i) => write!(hash, "{:?}", spread.instances.get(i)),
    }
}

fn ids(of: &[Linked]) -> Vec<ElementId> {
    of.iter().map(|l| l.id.clone()).collect()
}

impl CanvasModel {
    /// The recipes `of` belong to, or all; in the order they are updated.
    pub(crate) fn recipe_infos(&self, of: &[ElementId]) -> Vec<RecipeInfo> {
        let leaves = |id: &ElementId| match id {
            ElementId::Group(_) => self.leaves_of(id),
            _ => vec![id.clone()],
        };
        let leaves: Vec<ElementId> = of.iter().flat_map(leaves).collect();
        let named = |r: &Recipe| r.linked().any(|l| leaves.contains(&l.id));
        self.recipes_here()
            .iter()
            .filter(|r| of.is_empty() || named(r))
            .map(|r| self.recipe_info(r))
            .collect()
    }

    fn recipe_info(&self, r: &Recipe) -> RecipeInfo {
        let params = Params(r.params());
        let kind = r.spec.kind;
        let is = |k: RecipeKind| kind == k;
        RecipeInfo {
            id: r.id.clone(),
            kind,
            name: r.name(),
            sources: ids(&r.sources),
            made: ids(&r.made),
            aside: r.aside.first().map(|l| l.id.clone()),
            repeat: is(RecipeKind::Repeat).then(|| repeat::settings(&params)),
            pattern: is(RecipeKind::Pattern).then(|| pattern::settings(&params)),
            blend: is(RecipeKind::Blend).then(|| blend::settings(&params)),
            on_path: is(RecipeKind::ObjectsOnPath).then(|| on_path::settings(&params)),
            live_paint: is(RecipeKind::LivePaint).then(|| self.live_paint_info(r)),
            length: match kind {
                RecipeKind::Blend => self.blend_length(r),
                RecipeKind::ObjectsOnPath => {
                    let path = r
                        .aside
                        .first()
                        .and_then(|l| self.spine("recipes", &l.id).ok());
                    path.map(|(line, _)| line.length)
                }
                _ => None,
            },
            swatch: r
                .record
                .as_ref()
                .and_then(|record| Some(record.get("swatch")?.as_str()?.to_string())),
            state: self.state_of(r.sources.iter().chain(&r.aside)),
        }
    }

    /// A name for how `items` are now: another one after an edit of one.
    fn state_of<'a>(&self, items: impl Iterator<Item = &'a Linked>) -> String {
        let ids: Vec<&str> = items.map(|l| l.id.raw_id()).collect();
        let mut hash = paged_pixel::Fnv1a64::default();
        for s in &self.scene.spreads {
            for slot in slots(&s.spread) {
                let id = self_id(&s.spread, slot);
                if id.is_some_and(|id| ids.contains(&id)) {
                    // Writing to a hash does not fail.
                    let _ = fold(&mut hash, &s.spread, slot);
                }
            }
        }
        format!("{:016x}", hash.0)
    }
}
