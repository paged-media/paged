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

//! `SetProperty` — text frame options: insets, columns, vertical justification, auto-sizing, the first baseline.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- SDK Phase 5 (v1 sweep) — TextFrame inset spacing ----
        // Only TextFrame carries the inset_spacing field; other
        // page-item kinds fall through to the default
        // UnsupportedProperty arm.
        (NodeId::TextFrame(id), PropertyPath::FrameInsetSpacing) => {
            let new_bounds = expect_bounds(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.inset_spacing;
            frame.inset_spacing = Some(new_bounds);
            (
                // Inverse: a `None` prior round-trips as
                // `[0,0,0,0]`. A typed null-bounds wire variant would
                // distinguish "default" from "explicit zero"; for v1
                // the two are indistinguishable and the renderer
                // treats them the same.
                Value::Bounds(prev.unwrap_or([0.0; 4])),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — text-frame prefs (TextFrame only) ========
        (NodeId::TextFrame(id), PropertyPath::TextFrameColumnCount) => {
            let new_val = expect_length(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.column_count;
            frame.column_count = new_val.map(|n| n.max(1.0).round() as u32);
            (
                Value::Length(prev.map(|c| c as f32)),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::TextFrameColumnGutter) => {
            let new_val = expect_length(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.column_gutter;
            frame.column_gutter = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::TextFrameColumnBalance) => {
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = replace_flag(&mut frame.column_balance, path, value)?;
            (
                prev,
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::TextFrameVerticalJustification) => {
            let new_val = expect_text(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame
                .vertical_justification
                .map(vj_as_idml)
                .unwrap_or_default();
            frame.vertical_justification = closed_token(
                node,
                path,
                &new_val,
                paged_model::VerticalJustification::from_idml,
                "TopAlign | CenterAlign | BottomAlign | JustifyAlign",
            )?;
            (
                Value::Text(prev.to_string()),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::TextFrameAutoSizing) => {
            let new_val = expect_text(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame
                .auto_sizing
                .map(auto_sizing_as_idml)
                .unwrap_or_default();
            frame.auto_sizing = closed_token(
                node,
                path,
                &new_val,
                paged_model::AutoSizingType::from_idml,
                "Off | HeightOnly | WidthOnly | HeightAndWidth | HeightAndWidthProportionally",
            )?;
            (
                Value::Text(prev.to_string()),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::TextFrameFirstBaseline) => {
            let new_val = expect_text(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame
                .first_baseline_offset
                .map(first_baseline_as_idml)
                .unwrap_or_default();
            frame.first_baseline_offset = closed_token(
                node,
                path,
                &new_val,
                paged_model::FirstBaselineOffset::from_idml,
                "AscentOffset | CapHeight | XHeight | EmBoxHeight | LeadingOffset | FixedHeight",
            )?;
            (
                Value::Text(prev.to_string()),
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
