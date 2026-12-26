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

//! C-77 — a locked page item stays where it is.
//!
//! `elementLocked` used to be paint-neutral bookkeeping the engine never
//! read: `moveFrame` and `deleteFrame` applied to a locked frame, so the
//! lock held only as far as a host chose to honour it, and a script or a
//! plugin went straight through it. The rule is InDesign's, asked of it
//! by script (`tooling/oracle/indesign/object-integrity-probe.json`):
//!
//! - a locked item cannot be moved, resized, rotated, scaled, reshaped
//!   or restacked, nor removed — each refuses with "the object is locked"
//!   (a path-point write is silently ignored there; here it is refused
//!   like every other reshape, so a caller learns why nothing changed);
//! - its ATTRIBUTES still change — fill, stroke, opacity, corners,
//!   effects, nonprinting, text-frame options — and the text in a locked
//!   text frame is edited normally; it can be duplicated, and unlocked;
//! - the content of a locked container is locked too, and does not move.
//!
//! So the engine refuses exactly the operations that would move, reshape,
//! restack or remove a locked item, with [`OperationError::Locked`], and
//! everything else applies. The write that unlocks it is a property
//! write like any other.
//!
//! An item on a locked layer is held the same way (engine ADR 1393): its
//! layer's lock, or that of a layer its layer sits in, refuses exactly
//! what the item's own lock refuses, with
//! [`OperationError::LayerLocked`]. What acts on the layer itself still
//! applies: its name and flags (unlocking it among them), its place in
//! the stack, an item's move to another layer, and removing it, which
//! takes everything on it ([`with_layer_exempt`]).
//!
//! Undo is never refused by this: an inverse replays against the state
//! its forward op left, which a lock that op did not set cannot be part
//! of — a lock set later is undone first.

use std::cell::RefCell;

use paged_model::{FrameRef, Spread};
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{NodeId, Operation, PropertyPath};

/// The properties whose write moves or reshapes the item: its box, its
/// transform and the parts of it, its path, and the placed content's
/// position inside it. Corner options are NOT here — InDesign changes
/// them on a locked item.
pub(super) fn moves_geometry(path: PropertyPath) -> bool {
    use PropertyPath as P;
    matches!(
        path,
        P::FrameBounds
            | P::FrameTransform
            | P::FrameRotationAngle
            | P::FrameScaleX
            | P::FrameScaleY
            | P::FrameFlipH
            | P::FrameFlipV
            | P::FramePath
            | P::FramePathPoint
            | P::PathPointInsert
            | P::PathPointRemove
            | P::PathPointCurveType
            | P::PathOpenAt
            | P::OffsetPath
            | P::SimplifyPath
            | P::ClosePath
            | P::ImageContentTransform
            | P::ImageContentRotationAngle
            | P::FrameShapeSides
            | P::FrameShapeStarInset
            | P::FrameShapePieStart
            | P::FrameShapePieEnd
            | P::FrameShapePreset
            | P::FrameShapePresetAdjust
            | P::FrameShapePresetHandle
    )
}

/// What holds a page item in place.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Hold {
    /// Its own `elementLocked`, or a container's.
    Item,
    /// The locked layer it sits on (its own, or a parent layer), by name.
    Layer(String),
}

thread_local! {
    /// The layers whose lock does not count while their removal deletes
    /// what is on them ([`with_layer_exempt`]).
    static EXEMPT_LAYERS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Run `f` with the lock of `layer_id` set aside: a layer that goes takes
/// everything on it, locked or not, as InDesign deletes a locked layer
/// from its panel. The exemption ends with `f`, a panic included.
pub(super) fn with_layer_exempt<T>(layer_id: &str, f: impl FnOnce() -> T) -> T {
    struct Restore;
    impl Drop for Restore {
        fn drop(&mut self) {
            EXEMPT_LAYERS.with(|e| {
                e.borrow_mut().pop();
            });
        }
    }
    EXEMPT_LAYERS.with(|e| e.borrow_mut().push(layer_id.to_string()));
    let _restore = Restore;
    f()
}

/// Whether the page item `node` is locked: its own `elementLocked`, that
/// of the container it is pasted into (InDesign reads the content of a
/// locked container as locked), or that of its layer. `false` for
/// anything that is not a leaf page item, and for an item that does not
/// exist — the op that names it reports that.
pub fn is_locked(doc: &Document, node: &NodeId) -> bool {
    hold_of(doc, node).is_some()
}

fn hold_of(doc: &Document, node: &NodeId) -> Option<Hold> {
    doc.spreads.iter().find_map(|parsed| {
        super::nested::leaf_ref_in_spread(&parsed.spread, node)
            .and_then(|r| ref_hold(doc, &parsed.spread, r))
    })
}

/// What holds the item `r` names, through its pasted-into containers:
/// a lock of its own or its layer's, then each container's.
fn ref_hold(doc: &Document, spread: &Spread, r: FrameRef) -> Option<Hold> {
    let mut current = r;
    // A container chain is short; the bound only stops a malformed
    // cycle in `nested_children` from looping.
    for _ in 0..64 {
        if own_lock(spread, current) {
            return Some(Hold::Item);
        }
        if let Some(layer) = own_layer(spread, current).and_then(|l| layer_hold(doc, l)) {
            return Some(layer);
        }
        current = host_of(spread, current)?;
    }
    None
}

/// The locked layer of the chain `layer_id` starts, by name: the layer
/// itself or a layer it sits in. `None` when none is locked, or when the
/// chain holds a layer being removed.
fn layer_hold(doc: &Document, layer_id: &str) -> Option<Hold> {
    let layers = &doc.designmap.layers;
    let mut locked = None;
    let mut current = Some(layer_id);
    for _ in 0..64 {
        let Some(id) = current else { break };
        if EXEMPT_LAYERS.with(|e| e.borrow().iter().any(|x| x == id)) {
            return None;
        }
        let Some(layer) = layers.iter().find(|l| l.self_id == id) else {
            break;
        };
        if locked.is_none() && layer.locked {
            locked = Some(Hold::Layer(
                layer
                    .name
                    .clone()
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| layer.self_id.clone()),
            ));
        }
        current = layer.parent_id.as_deref();
    }
    locked
}

/// The `ItemLayer` of the item `r` names (a group has none: its members
/// carry their own).
fn own_layer(spread: &Spread, r: FrameRef) -> Option<&str> {
    match r {
        FrameRef::TextFrame(i) => spread.text_frames.get(i)?.item_layer.as_deref(),
        FrameRef::Rectangle(i) => spread.rectangles.get(i)?.item_layer.as_deref(),
        FrameRef::Oval(i) => spread.ovals.get(i)?.item_layer.as_deref(),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i)?.item_layer.as_deref(),
        FrameRef::Polygon(i) => spread.polygons.get(i)?.item_layer.as_deref(),
        FrameRef::Instance(i) => spread.instances.get(i)?.item_layer.as_deref(),
        FrameRef::Group(_) => None,
    }
}

fn own_lock(spread: &Spread, r: FrameRef) -> bool {
    match r {
        FrameRef::TextFrame(i) => spread.text_frames.get(i).is_some_and(|f| f.locked),
        FrameRef::Rectangle(i) => spread.rectangles.get(i).is_some_and(|f| f.locked),
        FrameRef::Oval(i) => spread.ovals.get(i).is_some_and(|f| f.locked),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i).is_some_and(|f| f.locked),
        FrameRef::Polygon(i) => spread.polygons.get(i).is_some_and(|f| f.locked),
        FrameRef::Instance(i) => spread.instances.get(i).is_some_and(|f| f.locked),
        FrameRef::Group(_) => false,
    }
}

/// The container `r` is pasted into, if any.
fn host_of(spread: &Spread, r: FrameRef) -> Option<FrameRef> {
    let (host_id, _) = spread
        .nested_children
        .iter()
        .find(|(_, children)| children.contains(&r))?;
    let host = Some(host_id.as_str());
    if let Some(i) = spread
        .rectangles
        .iter()
        .position(|f| f.self_id.as_deref() == host)
    {
        return Some(FrameRef::Rectangle(i));
    }
    if let Some(i) = spread
        .ovals
        .iter()
        .position(|f| f.self_id.as_deref() == host)
    {
        return Some(FrameRef::Oval(i));
    }
    if let Some(i) = spread
        .polygons
        .iter()
        .position(|f| f.self_id.as_deref() == host)
    {
        return Some(FrameRef::Polygon(i));
    }
    if let Some(i) = spread
        .text_frames
        .iter()
        .position(|f| f.self_id.as_deref() == host)
    {
        return Some(FrameRef::TextFrame(i));
    }
    spread
        .graphic_lines
        .iter()
        .position(|f| f.self_id.as_deref() == host)
        .map(FrameRef::GraphicLine)
}

/// The first locked page item inside group `group_id`, at any depth, and
/// what holds it.
fn locked_inside_group(doc: &Document, group_id: &str) -> Option<(NodeId, Hold)> {
    for parsed in &doc.spreads {
        let spread = &parsed.spread;
        let Some(gi) = spread
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(group_id))
        else {
            continue;
        };
        let mut stack: Vec<FrameRef> = spread.groups[gi].members.clone();
        let mut seen = 0usize;
        while let Some(r) = stack.pop() {
            seen += 1;
            if seen > 100_000 {
                break;
            }
            match r {
                FrameRef::Group(i) => {
                    if let Some(g) = spread.groups.get(i) {
                        stack.extend(g.members.iter().copied());
                    }
                }
                leaf => {
                    if let Some(hold) = ref_hold(doc, spread, leaf) {
                        return super::layer::node_for_frame_ref(spread, leaf)
                            .map(|node| (node, hold));
                    }
                }
            }
        }
        return None;
    }
    None
}

fn locked(node: &NodeId, hold: Hold, action: &str) -> OperationError {
    match hold {
        Hold::Item => OperationError::Locked {
            node: node.clone(),
            action: action.to_string(),
        },
        Hold::Layer(layer) => OperationError::LayerLocked {
            node: node.clone(),
            layer,
            action: action.to_string(),
        },
    }
}

fn check_leaf(doc: &Document, node: &NodeId, action: &str) -> Result<(), OperationError> {
    match hold_of(doc, node) {
        Some(hold) => Err(locked(node, hold, action)),
        None => Ok(()),
    }
}

fn check_group(doc: &Document, group_id: &str, action: &str) -> Result<(), OperationError> {
    match locked_inside_group(doc, group_id) {
        Some((member, hold)) => Err(locked(&member, hold, action)),
        None => Ok(()),
    }
}

/// Refuse `op` when it would move, reshape, restack or remove a locked
/// page item, or one on a locked layer. Called once per op (and per batch child) at the top of the
/// dispatch, so every surface — the wire, `paged invoke`, `paged.*`, a
/// plugin — meets the same rule.
pub(super) fn refuse_if_locked(doc: &Document, op: &Operation) -> Result<(), OperationError> {
    match op {
        Operation::RemoveNode { node } => check_leaf(doc, node, "delete it"),
        Operation::SetProperty { node, path, .. } if moves_geometry(*path) => match node {
            NodeId::Group(gid) => check_group(doc, gid, "move or reshape the group that holds it"),
            _ => check_leaf(doc, node, "move or reshape it"),
        },
        Operation::MoveNode { node, .. } => match node {
            NodeId::Group(gid) => check_group(doc, gid, "move the group that holds it"),
            _ => check_leaf(doc, node, "move it to another spread"),
        },
        // The drag-a-copy gesture: InDesign does not drag a locked item at
        // all. (The copy would carry the lock, and its undo — removing
        // it — would then be refused.) `DuplicateNodes` stays allowed, as
        // Edit > Duplicate is, and its undo does not go through here.
        Operation::InsertNode {
            node: crate::operation::NodeSpec::CloneTranslate { source, .. },
            ..
        } => check_leaf(doc, source, "drag a copy of it"),
        Operation::ReorderNode { node, .. } => check_leaf(doc, node, "change its stacking order"),
        Operation::SetGroupTransform { group, .. } => {
            check_group(doc, group, "move or transform the group that holds it")
        }
        Operation::PathfinderBoolean { kept, others, .. } => std::iter::once(kept)
            .chain(others)
            .try_for_each(|n| check_leaf(doc, n, "combine it with a pathfinder")),
        Operation::JoinPaths { kept, other } => [kept, other]
            .into_iter()
            .try_for_each(|n| check_leaf(doc, n, "join it")),
        Operation::SplitPath { node, .. } => check_leaf(doc, node, "cut it"),
        Operation::PathfinderRegion { elements, .. }
        | Operation::PathfinderFaces { elements, .. } => elements
            .iter()
            .try_for_each(|n| check_leaf(doc, n, "combine it with a pathfinder")),
        _ => Ok(()),
    }
}
