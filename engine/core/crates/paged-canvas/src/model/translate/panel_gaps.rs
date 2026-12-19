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

//! The last Direct Layout panels' edits (engine ADR 1398): an effect field
//! on a page item's fill, stroke or content target, a guide's lock, a page
//! item moved to a page of another spread, a framed story put on a path.

use super::*;

impl CanvasModel {
    pub(super) fn translate_panel_gaps(
        &self,
        mutation: &Mutation,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::SetTargetEffectProperty {
                element_id,
                target,
                path,
                value,
            } => Some(Operation::SetTargetEffectProperty {
                node: element_to_leaf_node_id(element_id)?,
                target: *target,
                path: *path,
                value: value.clone(),
            }),
            Mutation::SetGuideLocked { guide_id, locked } => Some(Operation::SetGuideLocked {
                guide_id: guide_id.clone(),
                locked: *locked,
            }),
            Mutation::MoveFrameToPage {
                frame_id,
                page_id,
                transform,
            } => self.move_frame_to_page(frame_id, page_id, *transform),
            _ => None,
        }
    }

    /// `moveFrameToPage`: the transform written in spread space through the
    /// destination page's origin, after a `MoveNode` to that page's spread
    /// when the item sits on another one (one batch, one undo step).
    fn move_frame_to_page(
        &self,
        frame_id: &str,
        page_id: &PageId,
        transform: [f32; 6],
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        // A page item is not moved onto a master spread.
        if self.master_of_page(page_id).is_some() {
            return None;
        }
        let node = self.resolve_frame_node_id(frame_id)?;
        let (dest, (ox, oy), sp) = self.page_insert_context(page_id)?;
        let id = Some(node.self_id());
        let kind_len = |s: &paged_model::Spread| -> Option<(bool, usize)> {
            let (here, len) = match &node {
                NodeId::TextFrame(_) => (
                    s.text_frames.iter().any(|f| f.self_id.as_deref() == id),
                    s.text_frames.len(),
                ),
                NodeId::Rectangle(_) => (
                    s.rectangles.iter().any(|f| f.self_id.as_deref() == id),
                    s.rectangles.len(),
                ),
                NodeId::Oval(_) => (
                    s.ovals.iter().any(|f| f.self_id.as_deref() == id),
                    s.ovals.len(),
                ),
                NodeId::Polygon(_) => (
                    s.polygons.iter().any(|f| f.self_id.as_deref() == id),
                    s.polygons.len(),
                ),
                NodeId::GraphicLine(_) => (
                    s.graphic_lines.iter().any(|f| f.self_id.as_deref() == id),
                    s.graphic_lines.len(),
                ),
                // A group, an instance or anything else moves within its
                // spread only (`moveFrame`).
                _ => return None,
            };
            Some((here, len))
        };
        let (already_there, position) = kind_len(sp)?;
        let [a, b, c, d, tx, ty] = transform;
        let place = Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(Some([a, b, c, d, tx + ox, ty + oy])),
        };
        if already_there {
            return Some(place);
        }
        Some(Operation::Batch {
            ops: vec![
                Operation::MoveNode {
                    node,
                    new_parent: NodeId::Spread(dest),
                    position,
                },
                place,
            ],
        })
    }

    /// `attachTextToPath`. A story that flows in text frames moves onto the
    /// path (engine ADR 1398) with its id, comments and labels; its frames
    /// take a new story of one empty paragraph in its first paragraph's
    /// style. One batch, one undo step; a free story is linked as it is.
    pub(super) fn attach_text_to_path(
        &self,
        host: paged_mutate::NodeId,
        story_id: &str,
        spec: paged_mutate::TextPathSpec,
        mint_offset: u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        let attach = |story_id: String| Operation::AttachTextToPath {
            host: host.clone(),
            story_id,
            spec: spec.clone(),
        };
        let frames: Vec<String> = self
            .scene
            .spreads
            .iter()
            .flat_map(|p| p.spread.text_frames.iter())
            .filter(|f| f.parent_story.as_deref() == Some(story_id))
            .filter_map(|f| f.self_id.clone())
            .collect();
        if frames.is_empty() {
            return Some(attach(story_id.to_string()));
        }
        let source = self.scene.stories.iter().find(|s| s.self_id == story_id)?;
        let left_id = self.mint_story_ids(1, mint_offset).pop()?;
        let mut left = source.clone();
        left.self_id = left_id.clone();
        // A minted story: the writer gives it a part of its own.
        left.src = String::new();
        left.story.comments.clear();
        let first = source.story.paragraphs.first();
        left.story.paragraphs = vec![paged_model::Paragraph {
            paragraph_style: first.and_then(|p| p.paragraph_style.clone()),
            runs: vec![paged_model::CharacterRun::default()],
            ..Default::default()
        }];
        let mut ops = vec![Operation::RestoreStory {
            position: self.scene.stories.len(),
            story_json: serde_json::to_string(&left).ok()?,
        }];
        ops.extend(frames.into_iter().map(|frame_id| Operation::SetFrameStory {
            frame_id,
            story_id: Some(left_id.clone()),
        }));
        ops.push(attach(story_id.to_string()));
        Some(Operation::Batch { ops })
    }
}
