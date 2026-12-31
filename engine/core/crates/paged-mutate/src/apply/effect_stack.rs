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

//! Engine ADR 1008 — the effect-stack paths (`FrameEffectStack` and the
//! three target twins), and the per-field effect paths on an item whose
//! object target stores a stack.
//!
//! A stack write replaces the target's whole stack
//! ([`SlotsMut::set_stack`]); its inverse carries a JSON snapshot of the
//! target's effect state, so undo restores the model exactly (ADR 197).
//!
//! A per-field write (`frameInnerShadowSize`, …) on an item with a stored
//! object stack reaches a DISABLED effect's parked parameters (they are
//! moved into the slot for the write and parked again after it), switches
//! a disabled effect back on in place (`*Enabled` true), and keeps the
//! stack in line with the slots. Its inverse is a stack snapshot too.

use paged_model::effect_stack::{EffectBearing, EffectTarget, IndesignEffect, TargetEffectState};
use paged_scene::Document;

use super::helpers::{
    find_oval_mut, find_polygon_mut, find_rectangle_mut, find_text_frame_mut, frame_style_hint,
};
use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, EffectEntrySpec, EffectTargetName, InvalidationHint, NodeId, Operation,
    PropertyPath, Value,
};

/// The target a stack path addresses.
pub(super) fn stack_target(path: PropertyPath) -> Option<EffectTarget> {
    Some(match path {
        PropertyPath::FrameEffectStack => EffectTarget::Object,
        PropertyPath::FrameFillEffectStack => EffectTarget::Fill,
        PropertyPath::FrameStrokeEffectStack => EffectTarget::Stroke,
        PropertyPath::FrameContentEffectStack => EffectTarget::Content,
        _ => return None,
    })
}

fn find_bearing_mut<'a>(doc: &'a mut Document, node: &NodeId) -> Option<&'a mut dyn EffectBearing> {
    // Engine ADR 1045 — an anchored frame carries the free frames' stacks.
    if super::anchored_look::names_anchored(doc, node) {
        return super::anchored_look::frame_mut(doc, node).map(|f| f as &mut dyn EffectBearing);
    }
    match node {
        NodeId::TextFrame(id) => find_text_frame_mut(doc, id).map(|f| f as &mut dyn EffectBearing),
        NodeId::Rectangle(id) => find_rectangle_mut(doc, id).map(|f| f as &mut dyn EffectBearing),
        NodeId::Oval(id) => find_oval_mut(doc, id).map(|f| f as &mut dyn EffectBearing),
        NodeId::Polygon(id) => find_polygon_mut(doc, id).map(|f| f as &mut dyn EffectBearing),
        _ => None,
    }
}

fn snapshot_value(item: &dyn EffectBearing, target: EffectTarget) -> Value {
    let state = item.effect_state(target);
    let Value::EffectStack { entries, .. } = crate::operation::effect_stack_value(item, target)
    else {
        unreachable!()
    };
    Value::EffectStack {
        entries,
        prev: serde_json::to_string(&state).ok(),
    }
}

fn applied(
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
    inverse_path: PropertyPath,
    inverse: Value,
) -> AppliedOperation {
    AppliedOperation {
        op: Operation::SetProperty {
            node: node.clone(),
            path,
            value: value.clone(),
        },
        inverse: Operation::SetProperty {
            node: node.clone(),
            path: inverse_path,
            value: inverse,
        },
        invalidation: frame_style_hint(node),
    }
}

/// `FrameEffectStack` and its target twins.
pub(super) fn apply_effect_stack(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let target = stack_target(path).expect("a stack path");
    let Value::EffectStack { entries, prev } = value else {
        return Err(OperationError::TypeMismatch {
            path,
            expected: "EffectStack".to_string(),
        });
    };
    let refuse = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path,
        reason,
    };
    let item =
        find_bearing_mut(doc, node).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    let inverse = snapshot_value(item, target);
    match prev {
        Some(json) => {
            let state: TargetEffectState = paged_fmt::one_reader::from_text(json)
                .map_err(|e| refuse(format!("not an effect-state snapshot: {e}")))?;
            item.restore_effect_state(target, state);
        }
        None => {
            let mut stack = entries
                .iter()
                .map(EffectEntrySpec::to_model)
                .collect::<Result<Vec<_>, _>>()
                .map_err(refuse)?;
            // Engine ADR 1099 — what the wire form cannot say stays.
            paged_model::effect_stack::carry_layer_style(
                item.effect_slots(target).stack,
                &mut stack,
            );
            let before = item.effect_state(target);
            if let Err(e) = item.effect_slots_mut(target).set_stack(stack) {
                item.restore_effect_state(target, before);
                return Err(refuse(e.to_string()));
            }
            item.tidy_targets();
        }
    }
    Ok(applied(node, path, value, path, inverse))
}

/// Which effect blocks an item's object target holds: the drop shadow, the
/// effects bag, and each block in it. Two states with the same presence
/// differ only in parameter values, which a per-field inverse restores; a
/// write that changes the presence (switches an effect on or off, or
/// materialises a block or the bag by writing one parameter) is not undone
/// by its per-field inverse and takes a snapshot one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct EffectPresence {
    drop_shadow: bool,
    bag: Option<[bool; 8]>,
}

fn presence_of(state: &TargetEffectState) -> EffectPresence {
    EffectPresence {
        drop_shadow: state.drop_shadow.is_some(),
        bag: state.effects.as_ref().map(|b| {
            [
                b.inner_shadow.is_some(),
                b.outer_glow.is_some(),
                b.inner_glow.is_some(),
                b.bevel.is_some(),
                b.satin.is_some(),
                b.feather.is_some(),
                b.directional_feather.is_some(),
                b.gradient_feather.is_some(),
            ]
        }),
    }
}

impl EffectPresence {
    /// Whether the item held an effects bag with nothing in it.
    pub(super) fn bag_is_empty(self) -> bool {
        self.bag == Some([false; 8])
    }

    /// Whether every block `self` holds, `after` holds too (the write
    /// only added).
    pub(super) fn only_grew_into(self, after: EffectPresence) -> bool {
        let before = self.bag.unwrap_or([false; 8]);
        let now = after.bag.unwrap_or([false; 8]);
        (!self.drop_shadow || after.drop_shadow)
            && before.iter().zip(now).all(|(b, n)| !*b || n)
            && (self.bag.is_none() || after.bag.is_some())
    }
}

/// Whether `path` is an object-level per-field effect path.
pub(super) fn is_object_effect_field(path: PropertyPath) -> bool {
    object_effect_field(path).is_some()
}

/// Whether `path` writes an effect as a whole: its on/off switch, or the
/// gradient feather's struct. Such a write that turns the effect ON is
/// undone by turning it off; every other effect path writes one field.
pub(super) fn is_effect_switch(path: PropertyPath) -> bool {
    path == PropertyPath::FrameGradientFeather
        || object_effect_field(path).is_some_and(|(_, switch)| switch)
}

/// The presence of `node`'s object-target effect blocks, and the snapshot
/// value that restores its effect state exactly (the inverse a stack write
/// carries). `None` for an item that is not effect-bearing.
pub(super) fn object_snapshot(
    doc: &mut Document,
    node: &NodeId,
) -> Option<(EffectPresence, Value)> {
    let item = find_bearing_mut(doc, node)?;
    Some((
        presence_of(&item.effect_state(EffectTarget::Object)),
        snapshot_value(item, EffectTarget::Object),
    ))
}

/// See [`object_snapshot`]: the presence alone.
pub(super) fn object_presence(doc: &mut Document, node: &NodeId) -> Option<EffectPresence> {
    let item = find_bearing_mut(doc, node)?;
    Some(presence_of(&item.effect_state(EffectTarget::Object)))
}

/// The InDesign effect an object-level per-field path edits, and whether
/// it is that effect's on/off switch.
fn object_effect_field(path: PropertyPath) -> Option<(IndesignEffect, bool)> {
    path.indesign_effect_field()
}

/// Whether `node` stores an object-target stack.
fn has_object_stack(doc: &mut Document, node: &NodeId) -> bool {
    find_bearing_mut(doc, node)
        .is_some_and(|item| !item.effect_slots(EffectTarget::Object).stack.is_empty())
}

/// A per-field effect path on an item with a stored object stack, or
/// `None` to apply it the ordinary way.
pub(super) fn apply_effect_field_on_stack(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Option<Result<AppliedOperation, OperationError>> {
    let (kind, switch) = object_effect_field(path)?;
    if !has_object_stack(doc, node) {
        return None;
    }
    let item = find_bearing_mut(doc, node)?;
    let inverse = snapshot_value(item, EffectTarget::Object);
    // `*Enabled` true on a disabled entry switches it back on in place,
    // with the parameters it had.
    if switch && matches!(value, Value::Bool(true)) {
        let mut stack = item.effect_slots(EffectTarget::Object).stack.to_vec();
        if let Some(e) = stack
            .iter_mut()
            .find(|e| e.effect.indesign() == Some(kind) && !e.enabled)
        {
            e.enabled = true;
            let result = item
                .effect_slots_mut(EffectTarget::Object)
                .set_stack(stack)
                .map_err(|e| OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: e.to_string(),
                });
            return Some(
                result
                    .map(|()| applied(node, path, value, PropertyPath::FrameEffectStack, inverse)),
            );
        }
    }
    let moved = if switch {
        Vec::new()
    } else {
        item.effect_slots_mut(EffectTarget::Object).unpark()
    };
    let result = super::set_property::apply_set_property(doc, node, path, value);
    let item = find_bearing_mut(doc, node)?;
    item.effect_slots_mut(EffectTarget::Object).repark(&moved);
    Some(result.map(|a| AppliedOperation {
        inverse: Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::FrameEffectStack,
            value: inverse,
        },
        invalidation: merge(a.invalidation, frame_style_hint(node)),
        ..a
    }))
}

fn merge(mut a: InvalidationHint, b: InvalidationHint) -> InvalidationHint {
    for n in b.frame_style {
        if !a.frame_style.contains(&n) {
            a.frame_style.push(n);
        }
    }
    a
}

/// Engine ADR 1398 — one InDesign effect field on the fill, stroke or
/// content target. The target's effects stand in the object's place while
/// the object path's own setter writes them (a stored stack, parked
/// parameters and a switch behave as on the object), then go back; the
/// object's effects are untouched. Undone by the target's stack snapshot.
pub(super) fn apply_target_effect_field(
    doc: &mut Document,
    node: &NodeId,
    target: EffectTargetName,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let refuse = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path,
        reason,
    };
    let Some((kind, _)) = path.indesign_effect_field() else {
        return Err(refuse(format!(
            "`{}` is not an effect field: a per-target write takes `frame{{Family}}{{Field}}`",
            path.wire_name()
        )));
    };
    let t = target.target();
    let item =
        find_bearing_mut(doc, node).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    if !item.effect_slots(t).has_slot(kind) {
        return Err(refuse(format!(
            "the {} target of this item has no `{}`",
            target.word().to_lowercase(),
            kind.kind_name()
        )));
    }
    let inverse = snapshot_value(item, t);
    let held = item.effect_state(t);
    let object = item.effect_state(EffectTarget::Object);
    item.restore_effect_state(EffectTarget::Object, held);
    let result = super::apply_inner(
        doc,
        &Operation::SetProperty {
            node: node.clone(),
            path,
            value: value.clone(),
        },
    );
    let item =
        find_bearing_mut(doc, node).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
    let written = item.effect_state(EffectTarget::Object);
    item.restore_effect_state(EffectTarget::Object, object);
    let applied = result?;
    item.restore_effect_state(t, written);
    item.tidy_targets();
    Ok(AppliedOperation {
        op: Operation::SetTargetEffectProperty {
            node: node.clone(),
            target,
            path,
            value: value.clone(),
        },
        inverse: Operation::SetProperty {
            node: node.clone(),
            path: target.stack_path(),
            value: inverse,
        },
        invalidation: merge(applied.invalidation, frame_style_hint(node)),
    })
}
