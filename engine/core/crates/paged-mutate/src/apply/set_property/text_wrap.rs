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

//! `SetProperty` — text wrap: mode, offsets, contour and inversion.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- SDK Phase 5 (v1 sweep) — text wrap mode + offsets ----
        // All five page-item kinds (TextFrame / Rectangle / Oval /
        // Polygon / GraphicLine) carry `text_wrap: Option<TextWrap>`.
        // Each property writes one field of the TextWrap, preserving
        // the other; if the prior state was `None`, the apply layer
        // materialises a default TextWrap (mode=None, offsets=[0;4])
        // so partial writes don't drop information silently.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameTextWrapMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let mode = closed_token(
                node,
                path,
                &new_val,
                |s| match paged_model::TextWrapMode::from_idml(s) {
                    paged_model::TextWrapMode::Other => None,
                    m => Some(m),
                },
                "None | BoundingBoxTextWrap | Contour | JumpObjectTextWrap | NextColumnTextWrap",
            )?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev_mode = tw.map(|t| t.mode.as_idml().to_string()).unwrap_or_default();
            let prev_offsets = tw.map(|t| t.offsets).unwrap_or([0.0; 4]);
            let prev_invert = tw.and_then(|t| t.invert);
            // W2.5 — preserve any contour-option knobs through a mode set.
            let prev_contour = tw.and_then(|t| t.contour_type);
            let prev_inside = tw.and_then(|t| t.include_inside_edges);
            if let Some(mode) = mode {
                *tw = Some(paged_model::TextWrap {
                    mode,
                    offsets: prev_offsets,
                    invert: prev_invert,
                    contour_type: prev_contour,
                    include_inside_edges: prev_inside,
                    side: tw.and_then(|t| t.side),
                    apply_to_master_page_only: tw.and_then(|t| t.apply_to_master_page_only),
                });
            } else {
                *tw = None;
            }
            let _ = prev_offsets;
            (
                Value::Text(prev_mode),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameTextWrapOffsets,
        ) => {
            let new_offsets = expect_bounds(path, value)?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev_mode = tw
                .map(|t| t.mode)
                .unwrap_or(paged_model::TextWrapMode::None);
            let prev_offsets = tw.map(|t| t.offsets).unwrap_or([0.0; 4]);
            let prev_invert = tw.and_then(|t| t.invert);
            // W2.5 — preserve contour-option knobs through an offset set.
            let prev_contour = tw.and_then(|t| t.contour_type);
            let prev_inside = tw.and_then(|t| t.include_inside_edges);
            *tw = Some(paged_model::TextWrap {
                mode: prev_mode,
                offsets: new_offsets,
                invert: prev_invert,
                contour_type: prev_contour,
                include_inside_edges: prev_inside,
                side: tw.and_then(|t| t.side),
                apply_to_master_page_only: tw.and_then(|t| t.apply_to_master_page_only),
            });
            (
                Value::Bounds(prev_offsets),
                InvalidationHint {
                    text_reflow: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- W2.5 — text-wrap contour options -------------------
        // `<ContourOption ContourType / IncludeInsideEdges>` for
        // `ContourTextWrap`. Each writes one field of the TextWrap,
        // preserving the rest; a prior-None `text_wrap` materialises a
        // default wrap (mode None, zero offsets) so partial writes don't
        // drop information. The wrap exclusion can change other frames'
        // layout, so both carry a structural rebuild.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameTextWrapContourType,
        ) => {
            let new_val = expect_text(path, value)?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = tw
                .and_then(|t| t.contour_type)
                .map(|c| c.as_idml().to_string())
                .unwrap_or_default();
            let prev_mode = tw
                .map(|t| t.mode)
                .unwrap_or(paged_model::TextWrapMode::None);
            let prev_offsets = tw.map(|t| t.offsets).unwrap_or([0.0; 4]);
            let prev_invert = tw.and_then(|t| t.invert);
            let prev_inside = tw.and_then(|t| t.include_inside_edges);
            let new_contour = closed_token(
                node,
                path,
                &new_val,
                |s| match paged_model::ContourOptionType::from_idml(s) {
                    paged_model::ContourOptionType::Other => None,
                    c => Some(c),
                },
                "BoundingBox | DetectEdges | AlphaChannel | PhotoshopPath | GraphicFrame | SameAsClipping | UserModifiedPath",
            )?;
            *tw = Some(paged_model::TextWrap {
                mode: prev_mode,
                offsets: prev_offsets,
                invert: prev_invert,
                contour_type: new_contour,
                include_inside_edges: prev_inside,
                side: tw.and_then(|t| t.side),
                apply_to_master_page_only: tw.and_then(|t| t.apply_to_master_page_only),
            });
            (
                Value::Text(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameTextWrapContourIncludeInside,
        ) => {
            let new_val = expect_bool(path, value)?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = tw.and_then(|t| t.include_inside_edges).unwrap_or(false);
            let prev_mode = tw
                .map(|t| t.mode)
                .unwrap_or(paged_model::TextWrapMode::None);
            let prev_offsets = tw.map(|t| t.offsets).unwrap_or([0.0; 4]);
            let prev_invert = tw.and_then(|t| t.invert);
            let prev_contour = tw.and_then(|t| t.contour_type);
            *tw = Some(paged_model::TextWrap {
                mode: prev_mode,
                offsets: prev_offsets,
                invert: prev_invert,
                contour_type: prev_contour,
                include_inside_edges: Some(new_val),
                side: tw.and_then(|t| t.side),
                apply_to_master_page_only: tw.and_then(|t| t.apply_to_master_page_only),
            });
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }

        // ---- Engine ADR 1501 — the side text stands on ----
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameTextWrapSide,
        ) => {
            let new_val = expect_text(path, value)?;
            let side = closed_token(
                node,
                path,
                &new_val,
                paged_model::TextWrapSide::from_idml,
                "BothSides | LeftSide | RightSide | SideTowardsSpine | SideAwayFromSpine | LargestArea",
            )?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = tw
                .and_then(|t| t.side)
                .map(|s| s.as_idml().to_string())
                .unwrap_or_default();
            *tw = Some(paged_model::TextWrap {
                side,
                ..tw.unwrap_or(paged_model::TextWrap::NONE)
            });
            (
                Value::Text(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — text-wrap invert (all wrap kinds) ========
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::TextWrapInvert,
        ) => {
            let new_val = expect_bool(path, value)?;
            let tw = find_text_wrap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = tw.and_then(|t| t.invert).unwrap_or(false);
            let prev_mode = tw
                .map(|t| t.mode)
                .unwrap_or(paged_model::TextWrapMode::None);
            let prev_offsets = tw.map(|t| t.offsets).unwrap_or([0.0; 4]);
            // W2.5 — preserve contour-option knobs through an invert set.
            let prev_contour = tw.and_then(|t| t.contour_type);
            let prev_inside = tw.and_then(|t| t.include_inside_edges);
            *tw = Some(paged_model::TextWrap {
                mode: prev_mode,
                offsets: prev_offsets,
                invert: Some(new_val),
                contour_type: prev_contour,
                include_inside_edges: prev_inside,
                side: tw.and_then(|t| t.side),
                apply_to_master_page_only: tw.and_then(|t| t.apply_to_master_page_only),
            });
            (
                Value::Bool(prev),
                // The wrap exclusion changes; other frames reflow.
                InvalidationHint {
                    structural: true,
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
