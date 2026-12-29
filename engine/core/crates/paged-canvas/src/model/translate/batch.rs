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

//! A batch: every child translated through the same dispatch, as one operation.

use super::*;

impl CanvasModel {
    pub(super) fn translate_batch(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::Batch { ops, .. } => {
                // Recursive: every child mutation must translate
                // through this same dispatch. If any child fails
                // (text mutation, unimplemented variant) the whole
                // batch falls through to the non-frame handler so
                // the worker can return a coherent error.
                let mut translated = Vec::with_capacity(ops.len());
                // Protocol v34 — the batch-created sentinel: a child
                // whose element id is `$created` addresses the element
                // minted by the most recent CREATING child of this
                // same (flat) batch. This is what lets a plugin
                // create an object and attach metadata/properties in
                // ONE undo step (apply_batch is atomic + rolls back).
                let mut last_created: Option<crate::element_selection::ElementId> = None;
                // C-15 — within-batch handles. Ids are known BEFORE
                // apply here (each insert's spec carries the id it will
                // mint), which is what lets a handle-using batch still
                // collapse to ONE `Operation::Batch` — one apply, one
                // rebuild, one undo step. Off unless a child binds a
                // name: a batch without `bindCreated` translates exactly
                // as it did pre-C-15.
                let uses_handles = ops
                    .iter()
                    .any(|op| matches!(op, Mutation::BindCreated { .. }));
                let mut scope = crate::batch_handles::HandleScope::default();
                let mut slots = AppendSlots::default();
                for child in ops {
                    // D-22 — a page's id is minted by the applier, so this
                    // lane cannot know it before apply. A handle-using batch
                    // that creates a page takes the sequential (mixed) lane,
                    // which reads the minted page back after each child.
                    if uses_handles
                        && matches!(
                            child,
                            Mutation::InsertPage { .. } | Mutation::DuplicatePage { .. }
                        )
                    {
                        return None;
                    }
                    if let Mutation::BindCreated { handle } = child {
                        // Nothing to name ⇒ the whole translation bails
                        // and `apply_mixed_batch` reports which child
                        // and why. `bindCreated` itself translates to no
                        // operation, so the batch stays one undo step.
                        let bound = scope.created().cloned()?;
                        scope.bind(handle.clone(), bound);
                        continue;
                    }
                    let handle_resolved;
                    let child: &Mutation = if uses_handles {
                        // An unresolvable reference bails the same way —
                        // never a literal `"$h:a"` id reaching apply.
                        handle_resolved = crate::batch_handles::substitute(child, &scope).ok()?;
                        &handle_resolved
                    } else {
                        child
                    };
                    let substituted;
                    let child = match (child, last_created.as_ref()) {
                        (
                            Mutation::SetPluginMetadata {
                                element_id,
                                key,
                                value,
                                caller,
                            },
                            Some(created),
                        ) if element_id.raw_id() == "$created" => {
                            substituted = Mutation::SetPluginMetadata {
                                element_id: created.clone(),
                                key: key.clone(),
                                value: value.clone(),
                                caller: caller.clone(),
                            };
                            &substituted
                        }
                        (
                            Mutation::SetElementProperty {
                                element_id,
                                path,
                                value,
                            },
                            Some(created),
                        ) if element_id.raw_id() == "$created" => {
                            substituted = Mutation::SetElementProperty {
                                element_id: created.clone(),
                                path: *path,
                                value: value.clone(),
                            };
                            &substituted
                        }
                        _ => child,
                    };
                    // FINDING #6 — thread the SAME mint counter so each
                    // child insert in the batch mints a distinct self_id.
                    let mut op =
                        self.try_translate_frame_mutation_to_operation(child, mint_offset)?;
                    slots.rebase(&self.scene, &mut op);
                    if let Some(id) = created_element_id(&self.scene, &op) {
                        if uses_handles {
                            scope.set_created(Some(crate::batch_handles::BoundHandle {
                                element: id.clone(),
                                story_id: created_story_id(&op),
                            }));
                        }
                        last_created = Some(id);
                    }
                    translated.push(op);
                }
                Some(Operation::Batch { ops: translated })
            }
            _ => None,
        }
    }
}

/// The append slots of a batch's spread inserts, kept true while earlier
/// children of the same batch remove page items.
///
/// A batch translates every child against the scene as it stood before
/// the batch, and a creating child appends to its kind's list on the
/// spread: its slot is that list's length there. A `deleteFrame` earlier
/// in the batch shortens the list before the insert applies, so the slot
/// pointed past the end and the apply refused the whole batch. This
/// counts what the batch removed and added per spread and kind, and pulls
/// an insert's slot back to the list's length at the moment it applies.
/// A batch that removes nothing keeps every slot it had.
#[derive(Default)]
struct AppendSlots {
    /// `(spread id, kind)` → page items the batch removed so far.
    removed: HashMap<(String, &'static str), usize>,
    /// `(spread id, kind)` → page items the batch inserted so far.
    added: HashMap<(String, &'static str), usize>,
    /// Ids the batch inserted, with their spread: a later removal of one
    /// of them shortens that list too.
    minted: HashMap<String, String>,
}

impl AppendSlots {
    fn kind(node: &paged_mutate::NodeId) -> Option<(&'static str, &str)> {
        use paged_mutate::NodeId;
        match node {
            NodeId::TextFrame(id) => Some(("textFrame", id)),
            NodeId::Rectangle(id) => Some(("rectangle", id)),
            NodeId::Oval(id) => Some(("oval", id)),
            NodeId::Polygon(id) => Some(("polygon", id)),
            NodeId::GraphicLine(id) => Some(("graphicLine", id)),
            _ => None,
        }
    }

    fn ids<'a>(
        spread: &'a paged_model::Spread,
        kind: &str,
    ) -> Box<dyn Iterator<Item = Option<&'a str>> + 'a> {
        match kind {
            "textFrame" => Box::new(spread.text_frames.iter().map(|f| f.self_id.as_deref())),
            "rectangle" => Box::new(spread.rectangles.iter().map(|f| f.self_id.as_deref())),
            "oval" => Box::new(spread.ovals.iter().map(|f| f.self_id.as_deref())),
            "polygon" => Box::new(spread.polygons.iter().map(|f| f.self_id.as_deref())),
            "graphicLine" => Box::new(spread.graphic_lines.iter().map(|f| f.self_id.as_deref())),
            _ => Box::new(std::iter::empty()),
        }
    }

    fn spread_id(parsed: &paged_scene::ParsedSpread) -> String {
        parsed
            .spread
            .self_id
            .clone()
            .unwrap_or_else(|| parsed.src.clone())
    }

    fn rebase(&mut self, scene: &Document, op: &mut paged_mutate::Operation) {
        use paged_mutate::{NodeId, Operation};
        match op {
            Operation::RemoveNode { node } => {
                let Some((kind, id)) = Self::kind(node) else {
                    return;
                };
                let spread = self.minted.get(id).cloned().or_else(|| {
                    scene
                        .spreads
                        .iter()
                        .find(|p| Self::ids(&p.spread, kind).any(|s| s == Some(id)))
                        .map(Self::spread_id)
                });
                if let Some(spread) = spread {
                    *self.removed.entry((spread, kind)).or_default() += 1;
                }
            }
            Operation::InsertNode {
                parent: NodeId::Spread(spread),
                position,
                node,
                ..
            } => {
                let node_id = node.node_id();
                let Some((kind, id)) = Self::kind(&node_id) else {
                    return;
                };
                let key = (spread.clone(), kind);
                let removed = self.removed.get(&key).copied().unwrap_or(0);
                if removed > 0 {
                    let before = scene
                        .spreads
                        .iter()
                        .find(|p| Self::spread_id(p) == *spread)
                        .map_or(0, |p| Self::ids(&p.spread, kind).count());
                    let added = self.added.get(&key).copied().unwrap_or(0);
                    let live = (before + added).saturating_sub(removed);
                    *position = (*position).min(live);
                }
                *self.added.entry(key).or_default() += 1;
                self.minted.insert(id.to_string(), spread.clone());
            }
            _ => {}
        }
    }
}

/// C-15 — the STORY a creating operation mints alongside its element,
/// read off the spec before apply (the translate path knows every id in
/// advance). `insertTextFrame` mints a `ParentStory`; `insertTable`
/// lives in the story it was inserted into. This is what lets a
/// `$h:frame` reference in a `storyId` position address the story of a
/// text frame the SAME batch created.
fn created_story_id(op: &paged_mutate::Operation) -> Option<String> {
    match op {
        paged_mutate::Operation::Batch { ops } => ops.iter().rev().find_map(created_story_id),
        paged_mutate::Operation::InsertNode { parent, node, .. } => match node {
            paged_mutate::NodeSpec::TextFrame { parent_story, .. } => parent_story.clone(),
            paged_mutate::NodeSpec::Table { .. } => match parent {
                paged_mutate::NodeId::Story(story_id) => Some(story_id.clone()),
                _ => None,
            },
            _ => None,
        },
        // Engine ADR 1050 — an anchored text frame's own story.
        paged_mutate::Operation::InsertAnchoredFrame { frame_story, .. } => frame_story.clone(),
        _ => None,
    }
}
