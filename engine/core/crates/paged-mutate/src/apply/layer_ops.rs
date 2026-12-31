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

//! Track M — inserting a layer, and removing one with everything on it.

use std::collections::HashSet;

use paged_model::{FrameRef, Spread};
use paged_scene::Document;

use super::insert_node::RefHome;
use super::insert_node::{fr_index, fr_same_kind, fr_with_index, ref_home, unregister_frame_ref};
use super::layer::node_for_frame_ref;
use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, InvalidationHint, NodeId, Operation, PropertyPath, Value,
};

pub(super) fn apply_insert_layer(
    doc: &mut Document,
    position: usize,
    name: &str,
    requested_self_id: Option<&str>,
    restore: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    // Read before anything changes, so a payload that does not parse
    // inserts nothing.
    let restore: Option<LayerRestore> = match restore {
        Some(json) => Some(paged_fmt::one_reader::from_text(json).map_err(|e| {
            OperationError::InvalidDocumentMetadata {
                reason: format!("insertLayer: not a layer restore: {e}"),
            }
        })?),
        None => None,
    };
    let layers = &mut doc.designmap.layers;
    let clamped = position.min(layers.len());
    let self_id = match requested_self_id {
        Some(s) => {
            if layers.iter().any(|l| l.self_id == s) {
                return Err(OperationError::DuplicateNodeId { id: s.to_string() });
            }
            s.to_string()
        }
        None => {
            // Deterministic self-id derived from a counter —
            // `Layer/u<n>` where `n` is the smallest non-colliding
            // integer. Real-world IDMLs use IDs like `u1fe`, but for
            // in-editor authored layers the simple monotone pattern
            // is sufficient + readable.
            let mut n = layers.len();
            let mut id = format!("Layer/u{n}");
            while layers.iter().any(|l| l.self_id == id) {
                n += 1;
                id = format!("Layer/u{n}");
            }
            id
        }
    };
    layers.insert(
        clamped,
        paged_model::Layer {
            self_id: self_id.clone(),
            name: Some(name.to_string()),
            visible: true,
            locked: false,
            printable: true,
            // Editor-inserted layers are top-level peers; nested
            // layer-group authoring isn't a mutation op yet.
            parent_id: restore.as_ref().and_then(|r| r.parent_id.clone()),
        },
    );
    if let Some(r) = &restore {
        r.put_back(doc, &self_id);
    }
    let inverse = Operation::RemoveLayer {
        layer_id: self_id.clone(),
    };
    Ok(AppliedOperation {
        op: Operation::InsertLayer {
            position: clamped,
            name: name.to_string(),
            self_id: Some(self_id),
            restore: restore.as_ref().and_then(|r| serde_json::to_string(r).ok()),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// What the inverse of a `RemoveLayer` needs beyond the ops that exist:
/// the state no other operation puts back. It rides the inverse's
/// `InsertLayer.restore` as JSON.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
struct LayerRestore {
    /// The removed layer's own parent.
    #[serde(default)]
    parent_id: Option<String>,
    /// The layers that were its children (moved up to `parent_id` by the
    /// removal).
    #[serde(default)]
    children: Vec<String>,
    /// The items without a `Self` id that sat on it, in the order the
    /// removal took them: no `RemoveNode` can name one, so each is taken
    /// by its place and captured whole here.
    #[serde(default)]
    unnamed: Vec<UnnamedItem>,
}

/// An item with no `Self` id, by its place: the spread (an index into the
/// document's spreads, or a master's key), the item list and its index
/// there, the list that named it, and the item as it stood. Valid for the
/// scene the removal left, which is the one its inverse runs on.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct UnnamedItem {
    #[serde(default)]
    spread: Option<usize>,
    #[serde(default)]
    master: Option<String>,
    kind: ItemList,
    index: usize,
    #[serde(default)]
    home: Option<Home>,
    item: serde_json::Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
enum ItemList {
    TextFrames,
    Rectangles,
    Ovals,
    GraphicLines,
    Polygons,
    Instances,
}

impl ItemList {
    fn at(self, index: usize) -> FrameRef {
        match self {
            ItemList::TextFrames => FrameRef::TextFrame(index),
            ItemList::Rectangles => FrameRef::Rectangle(index),
            ItemList::Ovals => FrameRef::Oval(index),
            ItemList::GraphicLines => FrameRef::GraphicLine(index),
            ItemList::Polygons => FrameRef::Polygon(index),
            ItemList::Instances => FrameRef::Instance(index),
        }
    }
}

/// [`RefHome`] as the restore payload spells it.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
enum Home {
    Root(usize),
    Group(usize, usize),
    Nested(String, usize),
}

impl From<RefHome> for Home {
    fn from(home: RefHome) -> Home {
        match home {
            RefHome::Root(slot) => Home::Root(slot),
            RefHome::Group(group, slot) => Home::Group(group, slot),
            RefHome::Nested(host, slot) => Home::Nested(host, slot),
        }
    }
}

impl LayerRestore {
    /// Put the child layers back under `layer_id` and the unnamed items
    /// back where they were. An entry that no longer fits (a child that
    /// is gone, an index past the list) is skipped: nothing else is
    /// touched for it.
    fn put_back(&self, doc: &mut Document, layer_id: &str) {
        for layer in doc.designmap.layers.iter_mut() {
            if layer.self_id != layer_id && self.children.contains(&layer.self_id) {
                layer.parent_id = Some(layer_id.to_string());
            }
        }
        // The last one taken goes back first: each index is the one the
        // list had when that item left it.
        for item in self.unnamed.iter().rev() {
            let spread = match (&item.master, item.spread) {
                (Some(key), _) => doc.master_spreads.get_mut(key).map(|m| &mut m.spread),
                (None, Some(i)) => doc.spreads.get_mut(i).map(|p| &mut p.spread),
                (None, None) => None,
            };
            if let Some(spread) = spread {
                item.reinsert(spread);
            }
        }
    }
}

impl UnnamedItem {
    /// The inverse of [`take_unnamed`]: the item back at its index, the
    /// refs after it stepped up again, and its own ref back in the list
    /// that named it.
    fn reinsert(&self, spread: &mut Spread) {
        macro_rules! put {
            ($items:expr) => {{
                if self.index > $items.len() {
                    return;
                }
                let Ok(item) = serde_json::from_value(self.item.clone()) else {
                    return;
                };
                $items.insert(self.index, item);
            }};
        }
        match self.kind {
            ItemList::TextFrames => put!(spread.text_frames),
            ItemList::Rectangles => put!(spread.rectangles),
            ItemList::Ovals => put!(spread.ovals),
            ItemList::GraphicLines => put!(spread.graphic_lines),
            ItemList::Polygons => put!(spread.polygons),
            ItemList::Instances => put!(spread.instances),
        }
        let r = self.kind.at(self.index);
        let step_up = |fr: &mut FrameRef| {
            if fr_same_kind(fr, &r) && fr_index(fr) >= self.index {
                *fr = fr_with_index(fr, fr_index(fr) + 1);
            }
        };
        spread
            .nested_children
            .values_mut()
            .for_each(|c| c.iter_mut().for_each(step_up));
        spread
            .groups
            .iter_mut()
            .for_each(|g| g.members.iter_mut().for_each(step_up));
        spread.frames_in_order.iter_mut().for_each(step_up);
        let insert = |list: &mut Vec<FrameRef>, slot: usize| {
            let at = slot.min(list.len());
            list.insert(at, r);
        };
        match &self.home {
            Some(Home::Root(slot)) => insert(&mut spread.frames_in_order, *slot),
            Some(Home::Group(group, slot)) => {
                if let Some(g) = spread.groups.get_mut(*group) {
                    insert(&mut g.members, *slot);
                }
            }
            Some(Home::Nested(host, slot)) => insert(
                spread.nested_children.entry(host.clone()).or_default(),
                *slot,
            ),
            None => {}
        }
    }
}

/// Take the first item without a `Self` id that sits on `layer_id` out of
/// `spread`, with its ref out of every list (as `RemoveNode` takes an
/// item), and say where it was.
fn take_unnamed(
    spread: &mut Spread,
    layer_id: &str,
) -> Option<(ItemList, usize, Option<Home>, serde_json::Value)> {
    macro_rules! take {
        ($items:ident, $list:expr) => {
            if let Some(index) = spread
                .$items
                .iter()
                .position(|it| it.self_id.is_none() && it.item_layer.as_deref() == Some(layer_id))
            {
                let r = $list.at(index);
                let home = ref_home(spread, r).map(Home::from);
                let item = spread.$items.remove(index);
                unregister_frame_ref(spread, r, index);
                let json = serde_json::to_value(&item).unwrap_or(serde_json::Value::Null);
                return Some(($list, index, home, json));
            }
        };
    }
    take!(text_frames, ItemList::TextFrames);
    take!(rectangles, ItemList::Rectangles);
    take!(ovals, ItemList::Ovals);
    take!(graphic_lines, ItemList::GraphicLines);
    take!(polygons, ItemList::Polygons);
    take!(instances, ItemList::Instances);
    None
}

/// Clear `ItemLayer` on every item of `spread` with a `Self` id that
/// still names `layer_id` after the removal (the artwork of an opacity
/// mask whose target stays: it goes with its target, not with a layer),
/// returning those items.
fn clear_item_layer(spread: &mut Spread, layer_id: &str) -> Vec<NodeId> {
    let mut cleared = Vec::new();
    macro_rules! clear {
        ($items:expr, $node:path) => {
            for item in $items.iter_mut() {
                if item.item_layer.as_deref() != Some(layer_id) {
                    continue;
                }
                if let Some(id) = &item.self_id {
                    item.item_layer = None;
                    cleared.push($node(id.clone()));
                }
            }
        };
    }
    clear!(spread.text_frames, NodeId::TextFrame);
    clear!(spread.rectangles, NodeId::Rectangle);
    clear!(spread.ovals, NodeId::Oval);
    clear!(spread.graphic_lines, NodeId::GraphicLine);
    clear!(spread.polygons, NodeId::Polygon);
    clear!(spread.instances, NodeId::Instance);
    cleared
}

/// A leaf's `ItemLayer` and its own lock; `None` for a group or a ref
/// past its list.
fn leaf_state(spread: &Spread, r: FrameRef) -> Option<(Option<&str>, bool)> {
    macro_rules! of {
        ($items:ident, $i:expr) => {
            spread
                .$items
                .get($i)
                .map(|it| (it.item_layer.as_deref(), it.locked))
        };
    }
    match r {
        FrameRef::TextFrame(i) => of!(text_frames, i),
        FrameRef::Rectangle(i) => of!(rectangles, i),
        FrameRef::Oval(i) => of!(ovals, i),
        FrameRef::GraphicLine(i) => of!(graphic_lines, i),
        FrameRef::Polygon(i) => of!(polygons, i),
        FrameRef::Instance(i) => of!(instances, i),
        FrameRef::Group(_) => None,
    }
}

/// Every ref `spread` can hold: each item of the six leaf lists, then
/// each group.
fn every_ref(spread: &Spread) -> Vec<FrameRef> {
    let mut all = Vec::new();
    all.extend((0..spread.text_frames.len()).map(FrameRef::TextFrame));
    all.extend((0..spread.rectangles.len()).map(FrameRef::Rectangle));
    all.extend((0..spread.ovals.len()).map(FrameRef::Oval));
    all.extend((0..spread.graphic_lines.len()).map(FrameRef::GraphicLine));
    all.extend((0..spread.polygons.len()).map(FrameRef::Polygon));
    all.extend((0..spread.instances.len()).map(FrameRef::Instance));
    all.extend((0..spread.groups.len()).map(FrameRef::Group));
    all
}

/// The page items with a `Self` id whose own `ItemLayer` is `layer_id`,
/// on the spreads and the masters: what a `RemoveLayer` takes, as a
/// template's policy asks it.
pub(super) fn named_items_on_layer(doc: &Document, layer_id: &str) -> Vec<String> {
    let spreads = doc
        .spreads
        .iter()
        .map(|p| &p.spread)
        .chain(doc.master_spreads.values().map(|m| &m.spread));
    let mut out = Vec::new();
    for spread in spreads {
        for r in every_ref(spread) {
            if leaf_state(spread, r).is_some_and(|(on, _)| on == Some(layer_id)) {
                if let Some(node) = node_for_frame_ref(spread, r) {
                    out.push(node.self_id().to_string());
                }
            }
        }
    }
    out
}

/// The operations that delete what `spread` holds on `layer_id`, in the
/// order they apply: the unlock writes first, then the removals, each
/// the one a user could have sent.
///
/// An item is on the layer when its own `ItemLayer` names it; a group has
/// none in this model, its members each carry their own, so a group
/// whose members are all on the layer goes with the last of them and one
/// whose members are split keeps the others. What is pasted into an item
/// that goes goes with it (`RemoveNode` takes it, C-76), whatever layer
/// it names; pasted-in content on the layer whose container stays is
/// released, then deleted. A masked item takes its mask artwork along.
/// The artwork of a mask whose target stays is not deleted: it is part of
/// its target. A locked item is unlocked first: a layer goes with
/// everything on it.
fn removals(spread: &Spread, layer_id: &str) -> Vec<Operation> {
    let mut plan = Plan {
        spread,
        layer_id,
        seen: HashSet::new(),
        unlock: Vec::new(),
        ops: Vec::new(),
    };
    for &r in &spread.frames_in_order {
        plan.walk(r, false, 0);
    }
    // What no list names: mask artwork, and every item of a spread that
    // keeps no z table.
    for r in every_ref(spread) {
        if !plan.seen.contains(&r) && ref_home(spread, r).is_none() {
            plan.walk(r, false, 0);
        }
    }
    plan.unlock
        .into_iter()
        .map(|node| Operation::SetProperty {
            node,
            path: PropertyPath::ElementLocked,
            value: Value::Bool(false),
        })
        .chain(plan.ops)
        .collect()
}

struct Plan<'a> {
    spread: &'a Spread,
    layer_id: &'a str,
    seen: HashSet<FrameRef>,
    unlock: Vec<NodeId>,
    ops: Vec<Operation>,
}

impl Plan<'_> {
    /// `doomed`: a container `r` sits in is deleted, which takes `r`.
    fn walk(&mut self, r: FrameRef, doomed: bool, depth: usize) {
        if depth > 64 || !self.seen.insert(r) {
            return;
        }
        let spread = self.spread;
        if let FrameRef::Group(g) = r {
            for &m in spread.groups.get(g).map_or(&[][..], |g| &g.members) {
                self.walk(m, doomed, depth + 1);
            }
            return;
        }
        let (Some((layer, locked)), Some(node)) =
            (leaf_state(spread, r), node_for_frame_ref(spread, r))
        else {
            // No `Self` id: taken by its place once these have applied.
            return;
        };
        let id = node.self_id().to_string();
        let mask_artwork = spread.opacity_masks.values().any(|m| m.mask_item == id);
        let removed = !doomed && !mask_artwork && layer == Some(self.layer_id);
        if (removed || doomed) && locked {
            self.unlock.push(node.clone());
        }
        if removed {
            if matches!(ref_home(spread, r), Some(RefHome::Nested(..))) {
                self.ops.push(Operation::ReleaseFrom {
                    child: node.clone(),
                    restore_slot: None,
                });
            }
            let artwork = spread
                .opacity_masks
                .get(&id)
                .and_then(|m| self.named(&m.mask_item));
            if artwork.is_some() {
                self.ops.push(Operation::ReleaseOpacityMask {
                    target: node.clone(),
                    restore_slot: None,
                });
            }
            self.ops.push(Operation::RemoveNode { node });
            if let Some((art_ref, art)) = artwork {
                self.seen.insert(art_ref);
                if leaf_state(spread, art_ref).is_some_and(|(_, locked)| locked) {
                    self.unlock.push(art.clone());
                }
                self.ops.push(Operation::RemoveNode { node: art });
            }
        }
        if let Some(children) = spread.nested_children.get(&id) {
            for &c in children {
                self.walk(c, doomed || removed, depth + 1);
            }
        }
    }

    /// The leaf with `Self` id `id`, as its ref and its node.
    fn named(&self, id: &str) -> Option<(FrameRef, NodeId)> {
        every_ref(self.spread).into_iter().find_map(|r| {
            let node = node_for_frame_ref(self.spread, r)?;
            (!matches!(node, NodeId::Group(_)) && node.self_id() == id).then_some((r, node))
        })
    }
}

/// `RemoveLayer`: the layer goes, and so does every page item on it, on
/// the spreads and on the masters, as InDesign deletes a layer's objects
/// with it. IDML gives every page item a layer, so an item left behind
/// would name one the document no longer holds.
///
/// The items go through the operations that delete an item (`RemoveNode`,
/// with the release, unlock and mask steps [`removals`] lists), so a
/// threaded frame leaves its thread closed, a group goes with its last
/// member and pasted-in content with its container, exactly as a delete
/// does. A text frame's story stays in the document, as it does after a
/// plain delete. An item without a `Self` id, which no operation can
/// name, is taken by its place and captured whole in the inverse.
///
/// Child layers move up to the removed layer's parent, with what is on
/// them: removing a layer group does not reach into the layers it holds.
///
/// The inverse is one batch, so one undo puts back the layer, its name,
/// flags, place and parent, its child layers under it, and every item
/// with its id, z slot, properties and links.
pub(super) fn apply_remove_layer(
    doc: &mut Document,
    layer_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let idx = doc
        .designmap
        .layers
        .iter()
        .position(|l| l.self_id == layer_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Layer(layer_id.to_string())))?;

    // The items first, as one batch: one that cannot go (a pasted-in
    // child of a mask, say) refuses the whole removal before the layer
    // record is touched, and the batch takes back what it applied. The
    // layer's own lock does not hold them: a layer goes with everything
    // on it (engine ADR 1393).
    let mut ops: Vec<Operation> = Vec::new();
    for parsed in &doc.spreads {
        ops.extend(removals(&parsed.spread, layer_id));
    }
    // Masters in a fixed order, so the inverse reads the same every run.
    let mut masters: Vec<String> = doc.master_spreads.keys().cloned().collect();
    masters.sort();
    for key in &masters {
        let inner = removals(&doc.master_spreads[key].spread, layer_id);
        if !inner.is_empty() {
            ops.push(Operation::OnMaster {
                master_id: key.clone(),
                op: Box::new(Operation::Batch { ops: inner }),
            });
        }
    }
    let items = if ops.is_empty() {
        None
    } else {
        Some(super::lock::with_layer_exempt(layer_id, || {
            super::apply_inner(doc, &Operation::Batch { ops })
        })?)
    };

    let layers = &mut doc.designmap.layers;
    let captured = layers.remove(idx);
    // Its child layers move up to its own parent: none stays under a layer
    // the document no longer holds. The inverse puts them back.
    let mut restore = LayerRestore {
        parent_id: captured.parent_id.clone(),
        ..Default::default()
    };
    for layer in layers.iter_mut() {
        if layer.parent_id.as_deref() == Some(layer_id) {
            layer.parent_id = captured.parent_id.clone();
            restore.children.push(layer.self_id.clone());
        }
    }

    // What is left on the layer: the items no operation can name, and the
    // artwork of a mask whose target stays.
    let back_on_layer = |node: NodeId| Operation::SetProperty {
        node,
        path: PropertyPath::ItemLayer,
        value: Value::Text(layer_id.to_string()),
    };
    let mut rehome: Vec<Operation> = Vec::new();
    for (i, parsed) in doc.spreads.iter_mut().enumerate() {
        while let Some((kind, index, home, item)) = take_unnamed(&mut parsed.spread, layer_id) {
            restore.unnamed.push(UnnamedItem {
                spread: Some(i),
                master: None,
                kind,
                index,
                home,
                item,
            });
        }
        rehome.extend(
            clear_item_layer(&mut parsed.spread, layer_id)
                .into_iter()
                .map(back_on_layer),
        );
    }
    for key in &masters {
        let Some(master) = doc.master_spreads.get_mut(key) else {
            continue;
        };
        while let Some((kind, index, home, item)) = take_unnamed(&mut master.spread, layer_id) {
            restore.unnamed.push(UnnamedItem {
                spread: None,
                master: Some(key.clone()),
                kind,
                index,
                home,
                item,
            });
        }
        rehome.extend(
            clear_item_layer(&mut master.spread, layer_id)
                .into_iter()
                .map(|node| Operation::OnMaster {
                    master_id: key.clone(),
                    op: Box::new(back_on_layer(node)),
                }),
        );
    }

    // Only a removal that left something no other op restores carries the
    // payload; the common inverse stays the plain insert it was.
    let restore = (restore.parent_id.is_some()
        || !restore.children.is_empty()
        || !restore.unnamed.is_empty())
    .then(|| serde_json::to_string(&restore).ok())
    .flatten();
    let layer_node = || NodeId::Layer(captured.self_id.clone());
    let restore_flags = [
        (
            PropertyPath::LayerName,
            Value::Text(captured.name.clone().unwrap_or_default()),
        ),
        (PropertyPath::LayerVisible, Value::Bool(captured.visible)),
        (PropertyPath::LayerLocked, Value::Bool(captured.locked)),
        (
            PropertyPath::LayerPrintable,
            Value::Bool(captured.printable),
        ),
    ]
    .into_iter()
    .map(|(path, value)| Operation::SetProperty {
        node: layer_node(),
        path,
        value,
    });
    // One batch, so a single Cmd-Z reverses the whole removal: the layer
    // (with the unnamed items, from the payload), its flags, the layer
    // references the removal cleared, then the items the batch deleted.
    let inverse = Operation::Batch {
        ops: std::iter::once(Operation::InsertLayer {
            position: idx,
            name: captured.name.clone().unwrap_or_default(),
            self_id: Some(captured.self_id.clone()),
            restore,
        })
        .chain(restore_flags)
        .chain(rehome)
        .chain(items.map(|applied| applied.inverse))
        .collect(),
    };
    Ok(AppliedOperation {
        op: Operation::RemoveLayer {
            layer_id: layer_id.to_string(),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}
