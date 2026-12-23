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

//! Page items: create, move, resize, delete, restack, group, thread and
//! duplicate frames, and the element-level property and metadata writes.

use super::*;

impl CanvasModel {
    pub(super) fn translate_frames(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        match mutation {
            Mutation::ResizeFrame { frame_id, bounds } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::SetProperty {
                    node,
                    path: PropertyPath::FrameBounds,
                    // Channel carries `(top, left, bottom, right)`;
                    // `Value::Bounds` is `[top, left, bottom, right]`.
                    value: Value::Bounds([bounds.0, bounds.1, bounds.2, bounds.3]),
                })
            }
            // W1.2 — un-stub `MoveFrame`. The stub deferred to "use the
            // translate gesture"; the translate gesture commits its move
            // by SETTING the frame's `ItemTransform` (the Phase D
            // `FrameTransform` path), so `moveFrame` is semantically a
            // whole-`ItemTransform` write to the same matrix the gesture
            // would land. The Phase D apply arm captures the prior
            // transform as the inverse, so apply→invert→reapply
            // round-trips without any new inverse machinery.
            Mutation::MoveFrame {
                frame_id,
                transform,
            } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::SetProperty {
                    node,
                    path: PropertyPath::FrameTransform,
                    value: Value::Transform(Some(
                        self.spread_space_transform(frame_id, *transform),
                    )),
                })
            }
            Mutation::InsertFrame { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                // Append to the kind vec = top of the z-order.
                let position = sp.rectangles.len();
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Rectangle {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        // Page-local (top, left, bottom, right) →
                        // spread coords (the marquee_hits rule: y axes
                        // shift by origin.y, x axes by origin.x).
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        fill_color: d.fill_color.clone(),
                        stroke_color: d.stroke_color.clone(),
                        stroke_weight: d.stroke_weight,
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertTextFrame { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.text_frames.len();
                // Mint the frame's ParentStory id here (the apply layer
                // creates the story for an unknown id) — every wire-
                // inserted text frame is immediately pour-able/hit-able.
                let story_id = {
                    // FINDING #6's sibling (found closing C-15): the
                    // frame's own `Self` id is offset by the batch's
                    // mint counter, but the STORY id was not — so two
                    // `insertTextFrame` children of ONE batch both
                    // minted `Story/u<stories.len()>` and the second
                    // frame silently adopted the first frame's story
                    // (they read as threaded). Offsetting by the same
                    // counter makes every mint in a batch distinct; the
                    // scan below still guards against collisions with
                    // ids already in the document.
                    //
                    // The offset alone was not enough. `stories.len()`
                    // is a COUNT, not a ceiling: once the document's
                    // minted ids run past it (a deleted story, a rolled-
                    // back mint, a story minted by another path) the
                    // guard walks EVERY offset up to the same first free
                    // number — it can only see stories already in the
                    // document, and on the translatable lane no sibling
                    // has applied yet. Four frames minted in one batch
                    // then all named one story; the first apply created
                    // it and the other three ADOPTED it (`insert_node`
                    // reuses an existing `ParentStory`), so the annual's
                    // flagship spread was born "threaded" before a link
                    // was sent. Start past every minted id instead
                    // (`story_id_floor`), so each offset has its own
                    // number.
                    let mut n = self.story_id_floor() + *mint_offset as usize;
                    let mut id = format!("Story/u{n}");
                    while self.scene.stories.iter().any(|s| s.self_id == id) {
                        n += 1;
                        id = format!("Story/u{n}");
                    }
                    id
                };
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::TextFrame {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        // Text frames carry no fill/stroke by default —
                        // an empty threading/Type-tool target.
                        fill_color: None,
                        stroke_color: None,
                        stroke_weight: None,
                        item_transform: None,
                        parent_story: Some(story_id),
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertLine {
                page_id,
                start,
                end,
            } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.graphic_lines.len();
                let s = [start.0 + ox, start.1 + oy];
                let e = [end.0 + ox, end.1 + oy];
                let corner = |p: [f32; 2]| paged_mutate::operation::PathAnchorSpec {
                    anchor: p,
                    left: p,
                    right: p,
                };
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::GraphicLine {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [
                            s[1].min(e[1]),
                            s[0].min(e[0]),
                            s[1].max(e[1]),
                            s[0].max(e[0]),
                        ],
                        anchors: vec![corner(s), corner(e)],
                        subpath_starts: vec![0],
                        subpath_open: vec![true],
                        // A strokeless line is invisible — fall back to
                        // a 1pt black stroke when no default is set.
                        stroke_color: d
                            .stroke_color
                            .clone()
                            .or_else(|| Some("Color/Black".to_string())),
                        stroke_weight: d.stroke_weight.or(Some(1.0)),
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertPath {
                page_id,
                anchors,
                open,
                smooth,
            } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.polygons.len();
                let mut conv: Vec<paged_mutate::operation::PathAnchorSpec> = anchors
                    .iter()
                    .map(|a| paged_mutate::operation::PathAnchorSpec {
                        anchor: [a.anchor[0] + ox, a.anchor[1] + oy],
                        left: [a.left[0] + ox, a.left[1] + oy],
                        right: [a.right[0] + ox, a.right[1] + oy],
                    })
                    .collect();
                if *smooth {
                    conv = paged_mutate::fit_polyline_to_anchors(&conv);
                }
                if conv.is_empty() {
                    return None;
                }
                // Bounding box over anchors + handles (handles cover
                // the curve's extent after smoothing).
                let mut top = f32::MAX;
                let mut left = f32::MAX;
                let mut bottom = f32::MIN;
                let mut right = f32::MIN;
                for a in &conv {
                    for p in [a.anchor, a.left, a.right] {
                        left = left.min(p[0]);
                        right = right.max(p[0]);
                        top = top.min(p[1]);
                        bottom = bottom.max(p[1]);
                    }
                }
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Polygon {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [top, left, bottom, right],
                        anchors: conv,
                        subpath_starts: vec![0],
                        subpath_open: vec![*open],
                        fill_color: d.fill_color.clone(),
                        // Pencil strokes need a visible stroke too.
                        stroke_color: d
                            .stroke_color
                            .clone()
                            .or_else(|| Some("Color/Black".to_string())),
                        stroke_weight: d.stroke_weight.or(Some(1.0)),
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            // `with_story` rides beside the op: `apply_operation_with`.
            Mutation::DeleteFrame { frame_id, .. } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::RemoveNode { node })
            }
            // v56 (B-18) — paste-into / release. Leaf node ids on both
            // sides; the apply layer gates the container kind
            // (Rectangle / Oval / Polygon) and every structural
            // precondition, so the bridge stays a thin translation.
            // `child_index` / `restore_slot` are inverse-only and never
            // ride the wire.
            Mutation::PasteInto {
                container_id,
                child_id,
            } => Some(Operation::PasteInto {
                container: element_to_leaf_node_id(container_id)?,
                // Engine ADR 1010: a group pastes in too.
                child: element_to_member_node_id(child_id)?,
                child_index: None,
            }),
            Mutation::ReleaseFrom { child_id } => Some(Operation::ReleaseFrom {
                child: element_to_member_node_id(child_id)?,
                restore_slot: None,
            }),
            // v59 (Arrange) — z-order. `element_to_member_node_id`
            // because a Group is a first-class z-table entry and must
            // restack like any leaf. No parent rides the wire: the
            // apply layer derives the sibling list from where the item
            // already is, which is what makes "a reorder can't leave
            // its group / can't sneak into a B-18 container" structural
            // rather than a rule to keep in sync with PasteInto's.
            Mutation::ReorderElement { element_id, to } => Some(Operation::ReorderNode {
                node: element_to_member_node_id(element_id)?,
                target: *to,
            }),
            // v58 (C-29) — type on a path. The apply layer gates the
            // host kind and every structural precondition, so the
            // bridge stays a thin translation.
            Mutation::AttachTextToPath {
                element_id,
                story_id,
                path_type_alignment,
                flip_path_effect,
                start_bracket,
                end_bracket,
            } => self.attach_text_to_path(
                element_to_leaf_node_id(element_id)?,
                story_id,
                paged_mutate::TextPathSpec {
                    path_type_alignment: path_type_alignment.clone(),
                    flip_path_effect: flip_path_effect.clone(),
                    start_bracket: *start_bracket,
                    end_bracket: *end_bracket,
                },
                *mint_offset,
            ),
            Mutation::DetachTextFromPath { element_id } => Some(Operation::DetachTextFromPath {
                host: element_to_leaf_node_id(element_id)?,
                index: None,
                restore: None,
            }),
            // W1.20 (groups v2) — members may include existing groups
            // (group-of-groups); `element_to_member_node_id` resolves
            // Group ids too. Fresh top-level create carries no parent /
            // own-transform (those are inverse-only).
            // C-15 / RFI #72 — MINT THE GROUP'S ID HERE, not in the
            // applier. This used to send `self_id: None` and let
            // `apply_create_group` mint, which reads correctly for a
            // lone mutation and is WRONG inside a handle-using batch:
            // that path translates every child BEFORE applying any of
            // them, so it can only learn a created id from the
            // translated op. A `None` there meant `created_element_id`
            // answered nothing, `scope.set_created` was never called,
            // and the next `bindCreated` silently re-bound the PREVIOUS
            // creation — `dissolveGroup { groupId: "$h:g" }` then failed
            // with "node not found: Group(<the earlier insert's id>)".
            //
            // The minted value is IDENTICAL either way: this helper and
            // `mint_group_id` read the same floor
            // (`paged_mutate::ids::highest_u_hex_id`), and threading
            // `mint_offset` gives the same answer the applier would
            // reach after the batch's earlier inserts had landed. The applier still validates it
            // (a duplicate is `DuplicateNodeId`), so nothing is trusted
            // blindly — the id is merely known one step sooner.
            Mutation::CreateGroup { member_ids, clip } => Some(Operation::CreateGroup {
                spec: paged_mutate::GroupSpec {
                    self_id: Some(self.mint_page_item_id_with_offset(mint_offset)),
                    members: member_ids
                        .iter()
                        .map(element_to_member_node_id)
                        .collect::<Option<Vec<_>>>()?,
                    parent: None,
                    item_transform: None,
                    opacity: None,
                    blend_mode: None,
                    clip: *clip,
                },
            }),
            Mutation::SetGroupTransform {
                group_id,
                transform,
            } => Some(Operation::SetGroupTransform {
                group: group_id.clone(),
                transform: *transform,
                prev: None,
                leaves: None,
            }),
            Mutation::DissolveGroup { group_id } => Some(Operation::DissolveGroup {
                group_id: group_id.clone(),
                restore_slots: None,
            }),
            Mutation::SetPluginMetadata {
                element_id,
                key,
                value,
                caller,
            } => Some(Operation::SetProperty {
                // A symbol instance carries labels too (its template
                // field's mark); the other carriers are the leaf items.
                node: match element_id {
                    crate::element_selection::ElementId::Instance(s) => {
                        paged_mutate::NodeId::Instance(s.clone())
                    }
                    // Engine ADR 1398 — a label on a run of text.
                    range @ crate::element_selection::ElementId::StoryRange { .. } => {
                        element_to_node_id(range)
                    }
                    other => element_to_leaf_node_id(other)?,
                },
                path: PropertyPath::PluginMetadata,
                value: Value::PluginMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                    prev: None,
                },
            }),
            Mutation::SetElementProperty {
                element_id,
                path,
                value,
            } => Some(Operation::SetProperty {
                node: element_to_node_id(element_id),
                path: *path,
                value: value.clone(),
            }),
            // ── W0.5 wire-expansion ─────────────────────────────────
            Mutation::InsertOval { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.ovals.len();
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Oval {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        // Page-local (top, left, bottom, right) → spread
                        // coords (same rule as InsertFrame).
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        fill_color: d.fill_color.clone(),
                        stroke_color: d.stroke_color.clone(),
                        stroke_weight: d.stroke_weight,
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            // v52 — inline anchored image. Mints the frame self id (mirrors
            // InsertTable) so the outcome's `created_id` addresses it for a
            // follow-up (e.g. AnchoredXOffset). The renderer draws its
            // `image_uri` inline via the existing anchored-Rectangle path.
            Mutation::InsertAnchoredFrame {
                story_id,
                offset,
                width,
                height,
                image_uri,
                paragraph,
                kind,
                layout,
                cell,
            } => {
                let kind = kind.unwrap_or_default();
                // Engine ADR 1050 — a text frame's story, numbered past
                // every minted story at this child's offset (as
                // `insertTextFrame` does), before the frame takes its id.
                let frame_story = (kind == paged_mutate::operation::AnchoredFrameInsertKind::Text)
                    .then(|| self.mint_story_ids(1, *mint_offset).remove(0));
                let self_id = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertAnchoredFrame {
                    paragraph: *paragraph,
                    story_id: story_id.clone(),
                    offset: *offset,
                    width: *width,
                    height: *height,
                    image_uri: image_uri.clone(),
                    self_id,
                    frame_kind: kind,
                    frame_story,
                    layout: layout.clone(),
                    restore: None,
                    cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                        table_id: c.table_id.clone(),
                        row: c.row,
                        col: c.col,
                    }),
                })
            }
            Mutation::LinkFrames { from, to } => Some(Operation::LinkFrames {
                from: from.clone(),
                to: to.clone(),
            }),
            Mutation::UnlinkFrames { frame } => Some(Operation::UnlinkFrames {
                frame: frame.clone(),
                prev_next: None,
                // A user-initiated unlink has nothing to restore; the
                // field carries the target's pre-link story only when
                // the op is serving as `LinkFrames`'s inverse.
                restore_target: None,
            }),
            // C-64 — duplicate. Every id the clones take is minted HERE,
            // from the same two number lines the inserts use, so a batch
            // that duplicates and then inserts cannot hand one id out
            // twice (the canvas floor also covers ids that live only in
            // the source package, which the kernel's own minter cannot
            // see). How many is the kernel's answer — it is the op's own
            // validation, run without writing.
            //
            // `None` when that validation refuses: the caller reports the
            // kernel's reason (see `apply_mutation`), and inside a batch
            // the whole batch falls to the child-by-child lane, where a
            // source minted by an EARLIER child of the same batch exists
            // by the time this child is translated.
            Mutation::DuplicateElements {
                element_ids,
                offset,
            } => {
                let sources: Vec<NodeId> = element_ids.iter().map(element_to_node_id).collect();
                let demand = paged_mutate::duplicate_demand(&self.scene, &sources).ok()?;
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                Some(Operation::DuplicateNodes {
                    sources,
                    dx: offset.0,
                    dy: offset.1,
                    ids,
                    story_ids,
                    bare: false,
                })
            }
            // Engine ADR 1506 — likewise a cut's copies.
            Mutation::SplitPath { element_id, pieces } => {
                let node = element_to_node_id(element_id);
                let demand = paged_mutate::split_demand(&self.scene, &node, pieces.len()).ok()?;
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                Some(Operation::SplitPath {
                    node,
                    pieces: pieces.clone(),
                    ids,
                    story_ids,
                })
            }
            // ADR 193 — paste. The ids are minted here, from the same
            // number lines as the inserts (see DuplicateElements above).
            // `None` when the snippet or the page refuses; the caller then
            // reports why (`apply_mutation`).
            Mutation::PasteElements {
                snippet,
                page_id,
                center,
            } => self
                .lower_paste(snippet, page_id, *center, mint_offset)
                .ok(),
            Mutation::SetFlowGrowRule {
                story_id,
                grow,
                max_pages,
                copy_frame_options,
                master,
                first_master,
                even_master,
                section_start,
            } => Some(Operation::SetFlowGrowRule {
                story_id: story_id.clone(),
                rule: grow.then(|| paged_model::FlowGrowRule {
                    max_pages: *max_pages,
                    copy_frame_options: copy_frame_options.unwrap_or(false),
                    master: master.clone(),
                    first_master: first_master.clone(),
                    even_master: even_master.clone(),
                    section_start: match section_start.unwrap_or_default() {
                        paged_wire::SectionStartSpec::NewPage => paged_model::SectionStart::NewPage,
                        paged_wire::SectionStartSpec::OddPage => paged_model::SectionStart::OddPage,
                        paged_wire::SectionStartSpec::EvenPage => {
                            paged_model::SectionStart::EvenPage
                        }
                    },
                }),
            }),
            _ => None,
        }
    }
}
