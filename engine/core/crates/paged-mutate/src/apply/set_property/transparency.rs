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

//! `SetProperty` — opacity and blending of an item and of its fill, stroke and content, and a group's own transparency, clip and effect stack.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        (NodeId::TextFrame(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.opacity;
            frame.opacity = new_opacity;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.opacity;
            rect.opacity = new_opacity;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Polygon(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.opacity;
            poly.opacity = new_opacity;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.opacity;
            oval.opacity = new_opacity;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // C-63 — a `<Group>`'s own `<BlendingSetting Opacity>`. The
        // value lives on `Group::transparency` (the group has no
        // outline to carry a per-item slot) and the renderer's
        // `group_pass` brackets the members' commands in one blend
        // group whenever it is below 100 — so the group fades as ONE
        // object, which is not what setting each member's opacity does
        // (overlapping members would show through each other).
        (NodeId::Group(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let group = find_group_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = group.transparency.opacity;
            group.transparency.opacity = new_opacity;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Object-level blend mode -------------------------------
        // C-20 — Polygon / Oval join here for the same reason as the
        // tint arms above (per-layer blend on a baked appearance
        // stack). `GraphicLine` has no `blend_mode` field on the parse
        // struct, so it stays out and rejects honestly.
        // C-63 — `Group` joins: its slot is
        // `Group::transparency.blend_mode`, which `group_pass` already
        // composites the bracketed members with.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Polygon(_)
            | NodeId::Oval(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = find_blend_mode_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.take();
            *slot = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        // ---- R-10 — a line's object opacity (it had none before) ----
        (NodeId::GraphicLine(id), PropertyPath::FrameOpacity) => {
            let new_opacity = expect_length(path, value)?;
            let line = find_graphic_line_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = line.opacity;
            line.opacity = new_opacity;
            (Value::Length(prev), frame_style_hint(node))
        }
        // ---- R-10 — a transparency target's opacity / blend mode ----
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFillOpacity
            | PropertyPath::FrameStrokeOpacity
            | PropertyPath::FrameContentOpacity,
        ) => {
            let new_val = expect_length(path, value)?;
            let target = match path {
                PropertyPath::FrameFillOpacity => TargetKind::Fill,
                PropertyPath::FrameStrokeOpacity => TargetKind::Stroke,
                _ => TargetKind::Content,
            };
            let slot = find_target_slot_mut(doc, node, target).ok_or_else(|| {
                OperationError::UnsupportedProperty {
                    node: node.clone(),
                    path,
                }
            })?;
            let t = slot.get_or_insert_with(Default::default);
            let prev = std::mem::replace(&mut t.opacity, new_val);
            drop_empty_target(slot);
            (Value::Length(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFillBlendMode
            | PropertyPath::FrameStrokeBlendMode
            | PropertyPath::FrameContentBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let target = match path {
                PropertyPath::FrameFillBlendMode => TargetKind::Fill,
                PropertyPath::FrameStrokeBlendMode => TargetKind::Stroke,
                _ => TargetKind::Content,
            };
            let slot = find_target_slot_mut(doc, node, target).ok_or_else(|| {
                OperationError::UnsupportedProperty {
                    node: node.clone(),
                    path,
                }
            })?;
            let t = slot.get_or_insert_with(Default::default);
            let prev =
                std::mem::replace(&mut t.blend_mode, (!new_val.is_empty()).then_some(new_val));
            drop_empty_target(slot);
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        // ---- R-10 — how a group's members composite ----------------
        (NodeId::Group(id), PropertyPath::GroupIsolateBlending | PropertyPath::GroupKnockout) => {
            let new_val = expect_bool(path, value)?;
            let group = find_group_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = if path == PropertyPath::GroupIsolateBlending {
                &mut group.transparency.isolate_blending
            } else {
                &mut group.transparency.knockout_group
            };
            let prev = std::mem::replace(slot, new_val);
            (Value::Bool(prev), frame_style_hint(node))
        }
        // ---- Engine ADR 1010 — a clip group --------------------------
        (NodeId::Group(id), PropertyPath::GroupClip) => {
            let new_val = expect_bool(path, value)?;
            if new_val {
                check_clip_member(doc, node, id)?;
            }
            let group = find_group_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(&mut group.clip, new_val);
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..frame_style_hint(node)
                },
            )
        }
        // ---- Engine ADR 1042 — a group's vector effects ---------------
        (NodeId::Group(id), PropertyPath::GroupEffectStack) => {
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
            let stack: Vec<paged_model::effect_stack::EffectEntry> = match prev {
                Some(json) => paged_fmt::one_reader::from_text(json)
                    .map_err(|e| refuse(format!("not a group effect stack: {e}")))?,
                None => {
                    let stack = entries
                        .iter()
                        .map(crate::operation::EffectEntrySpec::to_model)
                        .collect::<Result<Vec<_>, _>>()
                        .map_err(refuse)?;
                    if let Some(e) = stack.iter().find(|e| !e.effect.is_vector()) {
                        return Err(refuse(format!(
                            "a group's stack holds vector effects only, not `{}`",
                            e.effect.kind_name()
                        )));
                    }
                    // Engine ADR 1053 — a group has no stroke to style.
                    if let Some(e) = stack.iter().find(|e| e.effect.is_stroke_style()) {
                        return Err(refuse(format!(
                            "`{}` styles a page item's stroke; a group has none",
                            e.effect.kind_name()
                        )));
                    }
                    stack
                }
            };
            let group = find_group_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let old = std::mem::replace(&mut group.effect_stack, stack);
            (
                Value::EffectStack {
                    entries: old
                        .iter()
                        .map(crate::operation::EffectEntrySpec::from_model)
                        .collect(),
                    prev: serde_json::to_string(&old).ok(),
                },
                InvalidationHint {
                    structural: true,
                    ..frame_style_hint(node)
                },
            )
        }
        _ => {
            return Err(OperationError::UnsupportedProperty {
                node: node.clone(),
                path,
            })
        }
    };
    written(node, path, value, previous, invalidation)
}

/// R-10 — a target with nothing left set is removed, so a cleared one
/// writes no block on save.
fn drop_empty_target(slot: &mut Option<paged_model::TargetTransparency>) {
    if slot
        .as_ref()
        .is_some_and(|t| t.opacity.is_none() && t.blend_mode.is_none() && t.effects.is_none())
    {
        *slot = None;
    }
}

/// Engine ADR 1010 — the group `id` can clip: its top-most member is a
/// Rectangle, Oval or Polygon hosting no pasted-in content (the rule
/// `CreateGroup { clip }` checks too).
fn check_clip_member(
    doc: &paged_scene::Document,
    node: &NodeId,
    id: &str,
) -> Result<(), OperationError> {
    use paged_model::FrameRef;
    let refuse = |reason: &str| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::GroupClip,
        reason: reason.to_string(),
    };
    for parsed in &doc.spreads {
        let spread = &parsed.spread;
        let Some(group) = spread
            .groups
            .iter()
            .find(|g| g.self_id.as_deref() == Some(id))
        else {
            continue;
        };
        let top = group.members.last().copied();
        let top_id = match top {
            Some(FrameRef::Rectangle(i)) => {
                spread.rectangles.get(i).and_then(|f| f.self_id.as_deref())
            }
            Some(FrameRef::Oval(i)) => spread.ovals.get(i).and_then(|f| f.self_id.as_deref()),
            Some(FrameRef::Polygon(i)) => spread.polygons.get(i).and_then(|f| f.self_id.as_deref()),
            _ => {
                return Err(refuse(
                    "a clipping mask's top-most object must be a rectangle, oval or polygon",
                ))
            }
        };
        if top_id.is_some_and(|t| spread.nested_children.get(t).is_some_and(|c| !c.is_empty())) {
            return Err(refuse(
                "a clipping mask's top-most object hosts pasted-in content (release it first)",
            ));
        }
        return Ok(());
    }
    Err(OperationError::NodeNotFound(node.clone()))
}
