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

//! Engine ADR 1011, amendment 3 — `MoveNode` of an item that brings others:
//! a group with its members and the groups inside it, a frame with what was
//! pasted into it, an item with its opacity mask's artwork. It goes to the
//! other spread whole, with every side-map entry keyed by the ids it takes
//! (`page_layout::cut_out`), and lands on top of the destination's z order,
//! as a leaf does. The items keep their coordinates, so whoever moves it
//! between spreads writes where it lies there (the drag that ends over
//! another spread does, in the same batch).
//!
//! What it brings sits in the kind vecs among the spread's other items, so
//! the move renumbers both spreads. Its inverse is therefore the
//! [`Operation::RestoreSpreads`] of the spreads from the first of the two:
//! undo puts both back exactly as they were.

use paged_model::{FrameRef, Spread};
use paged_scene::Document;

use super::insert_node::ensure_frames_in_order;
use super::page_layout::{append, brings_others, capture, cut_out};
use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, NodeId, Operation, PropertyPath};

/// The move of `node` to the spread `new_parent` when it brings other
/// items; `Ok(None)` for a lone item, which `MoveNode`'s leaf path moves,
/// and a refusal for one that something else holds.
pub(super) fn move_whole(
    doc: &mut Document,
    node: &NodeId,
    new_parent: &NodeId,
    position: usize,
) -> Result<Option<AppliedOperation>, OperationError> {
    let Some((from, root)) = doc.spreads.iter().enumerate().find_map(|(si, p)| {
        let r = match node {
            NodeId::Group(id) => FrameRef::Group(
                p.spread
                    .groups
                    .iter()
                    .position(|g| g.self_id.as_deref() == Some(id))?,
            ),
            _ => super::nested::leaf_ref_in_spread(&p.spread, node)?,
        };
        Some((si, r))
    }) else {
        return match node {
            NodeId::Group(_) => Err(OperationError::NodeNotFound(node.clone())),
            _ => Ok(None),
        };
    };
    let spread = &doc.spreads[from].spread;
    let refuse = |reason: &str| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::FrameTransform,
        reason: reason.to_string(),
    };
    // What holds an item moves it; the item alone would leave its holder
    // naming an item of another spread.
    if let Some(reason) = held(spread, root, node.self_id()) {
        return Err(refuse(reason));
    }
    if !matches!(root, FrameRef::Group(_)) && !brings_others(spread, root) {
        return Ok(None);
    }
    let NodeId::Spread(dest_id) = new_parent else {
        return Err(OperationError::InvalidParent {
            parent: new_parent.clone(),
            child_kind: node.kind().to_string(),
        });
    };
    let to = doc
        .spreads
        .iter()
        .position(|p| p.spread.self_id.as_deref() == Some(dest_id.as_str()))
        .ok_or_else(|| OperationError::NodeNotFound(new_parent.clone()))?;
    if from == to {
        return Err(refuse("the item is on that spread already"));
    }
    let first = from.min(to);
    let prior = capture(doc, first, false)?;
    let moved = cut_out(&mut doc.spreads[from].spread, &[root]);
    let dest = &mut doc.spreads[to].spread;
    ensure_frames_in_order(dest);
    append(dest, moved);
    Ok(Some(AppliedOperation {
        op: Operation::MoveNode {
            node: node.clone(),
            new_parent: new_parent.clone(),
            position,
        },
        inverse: Operation::RestoreSpreads {
            first,
            capture_json: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    }))
}

/// Why `root` stays with what holds it, if something does.
fn held(spread: &Spread, root: FrameRef, id: &str) -> Option<&'static str> {
    if spread.groups.iter().any(|g| g.members.contains(&root)) {
        return Some("C-74: the item is a member of a group — move the group, or ungroup it first");
    }
    if spread.nested_children.values().any(|c| c.contains(&root)) {
        return Some("B-18: the item is pasted into a container — move the container");
    }
    if spread.opacity_masks.values().any(|m| m.mask_item == id) {
        return Some("C-28: the item is serving as an opacity mask — move the item it masks");
    }
    None
}
