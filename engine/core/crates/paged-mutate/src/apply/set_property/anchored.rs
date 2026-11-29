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

//! `SetProperty` — anchored-object settings.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- W1.16 — anchored-object settings -------------------
        // Kind-agnostic over the page-item NodeId variants: the
        // anchored frame is addressed by its own `Self` id regardless
        // of whether it is an anchored TextFrame / Rectangle / Group.
        // The setting lives in the stories, so `find_anchored_setting_mut`
        // scans there (materialising a default block on first write).
        // All ten share the `text_reflow` invalidation — moving an
        // anchored object reflows its host line.
        (
            NodeId::TextFrame(id)
            | NodeId::Rectangle(id)
            | NodeId::Group(id)
            | NodeId::Polygon(id)
            | NodeId::Oval(id)
            | NodeId::GraphicLine(id),
            PropertyPath::AnchoredPosition
            | PropertyPath::AnchorPoint
            | PropertyPath::AnchoredHorizontalReference
            | PropertyPath::AnchoredVerticalReference
            | PropertyPath::AnchoredHorizontalAlignment
            | PropertyPath::AnchoredVerticalAlignment,
        ) => {
            let new_val = expect_text(path, value)?;
            let setting = find_anchored_setting_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            // The empty string clears the override (back to the
            // cascaded default) for every Option<String> field.
            let next = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            let slot = match path {
                PropertyPath::AnchoredPosition => &mut setting.anchored_position,
                PropertyPath::AnchorPoint => &mut setting.anchor_point,
                PropertyPath::AnchoredHorizontalReference => {
                    &mut setting.horizontal_reference_point
                }
                PropertyPath::AnchoredVerticalReference => &mut setting.vertical_reference_point,
                PropertyPath::AnchoredHorizontalAlignment => &mut setting.horizontal_alignment,
                PropertyPath::AnchoredVerticalAlignment => &mut setting.vertical_alignment,
                _ => unreachable!("guarded by the outer match"),
            };
            let prev = std::mem::replace(slot, next);
            (
                // A `None` prior round-trips as the empty string (the
                // clear sentinel) — symmetric with the forward op.
                Value::Text(prev.unwrap_or_default()),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(id)
            | NodeId::Rectangle(id)
            | NodeId::Group(id)
            | NodeId::Polygon(id)
            | NodeId::Oval(id)
            | NodeId::GraphicLine(id),
            PropertyPath::AnchoredXOffset | PropertyPath::AnchoredYOffset,
        ) => {
            // `Length(None)` resets the offset to 0 (IDML's default).
            let new_val = expect_length(path, value)?.unwrap_or(0.0);
            let setting = find_anchored_setting_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::AnchoredXOffset => &mut setting.anchor_x_offset,
                PropertyPath::AnchoredYOffset => &mut setting.anchor_y_offset,
                _ => unreachable!("guarded by the outer match"),
            };
            let prev = std::mem::replace(slot, new_val);
            (
                Value::Length(Some(prev)),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(id)
            | NodeId::Rectangle(id)
            | NodeId::Group(id)
            | NodeId::Polygon(id)
            | NodeId::Oval(id)
            | NodeId::GraphicLine(id),
            PropertyPath::AnchoredSpineRelative | PropertyPath::AnchoredLockPosition,
        ) => {
            let new_val = expect_bool(path, value)?;
            let setting = find_anchored_setting_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::AnchoredSpineRelative => &mut setting.spine_relative,
                PropertyPath::AnchoredLockPosition => &mut setting.lock_position,
                _ => unreachable!("guarded by the outer match"),
            };
            let prev = std::mem::replace(slot, new_val);
            (
                Value::Bool(prev),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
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
