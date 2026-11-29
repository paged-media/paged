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

//! `SetProperty` — fill and stroke: colour, tint, weight, the stroke's shape, gradients, meshes, overprint.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        (NodeId::TextFrame(id), PropertyPath::FrameFillColor) => {
            let new_color = expect_color_ref(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.fill_color.clone();
            frame.fill_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameFillColor) => {
            let new_color = expect_color_ref(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.fill_color.clone();
            rect.fill_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Inspector M1 Phase A: stroke + opacity --------------
        (NodeId::TextFrame(id), PropertyPath::FrameStrokeColor) => {
            let new_color = expect_color_ref(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.stroke_color.clone();
            frame.stroke_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameStrokeColor) => {
            let new_color = expect_color_ref(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.stroke_color.clone();
            rect.stroke_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::TextFrame(id), PropertyPath::FrameStrokeWeight) => {
            let new_weight = expect_length(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.stroke_weight;
            frame.stroke_weight = new_weight;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameStrokeWeight) => {
            let new_weight = expect_length(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.stroke_weight;
            rect.stroke_weight = new_weight;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- B-22: fill/stroke/opacity for the path kinds --------
        // Polygon/Oval/GraphicLine carry the same style fields as
        // Rectangle but had only joined the transform + path-point
        // arms. A draw plugin that inserts a path (→ Polygon) could
        // not style it via SetProperty and had to abuse
        // setDocumentDefaults; these arms close that. GraphicLine is a
        // stroke-only line (no fill_color / opacity field).
        (NodeId::Polygon(id), PropertyPath::FrameFillColor) => {
            let new_color = expect_color_ref(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.fill_color.clone();
            poly.fill_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameFillColor) => {
            let new_color = expect_color_ref(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.fill_color.clone();
            oval.fill_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Polygon(id), PropertyPath::FrameStrokeColor) => {
            let new_color = expect_color_ref(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.stroke_color.clone();
            poly.stroke_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameStrokeColor) => {
            let new_color = expect_color_ref(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.stroke_color.clone();
            oval.stroke_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::GraphicLine(id), PropertyPath::FrameStrokeColor) => {
            let new_color = expect_color_ref(path, value)?;
            let line = find_graphic_line_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = line.stroke_color.clone();
            line.stroke_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Polygon(id), PropertyPath::FrameStrokeWeight) => {
            let new_weight = expect_length(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.stroke_weight;
            poly.stroke_weight = new_weight;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameStrokeWeight) => {
            let new_weight = expect_length(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.stroke_weight;
            oval.stroke_weight = new_weight;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::GraphicLine(id), PropertyPath::FrameStrokeWeight) => {
            let new_weight = expect_length(path, value)?;
            let line = find_graphic_line_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = line.stroke_weight;
            line.stroke_weight = new_weight;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — stroke end-cap (enum string)
        // Per-frame override. Empty string clears the override.
        // Rectangle carried the field from the start; C-62 gave it to
        // Polygon (a pen path's two ends), GraphicLine and Oval (dash
        // ends), which the model had read only on `<Rectangle>` — so
        // until then a pen path could not take a cap at all. TextFrame
        // has no `end_cap` (its stroke is the frame box) and falls
        // through to UnsupportedProperty.
        (
            NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_) | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeEndCap,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = find_end_cap_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.clone().unwrap_or_default();
            *slot = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- v43 batch — stroke line ends (arrowheads) -------------
        // The kinds that carry `LeftLineEnd` / `RightLineEnd`: the
        // `<GraphicLine>` (v43), and since C-62 the `<Polygon>` — a pen
        // or pencil path is a polygon with an OPEN contour, and InDesign
        // draws line ends on open contours (v43 assumed IDML serialises
        // every open path as a `<GraphicLine>`; it does not). The wire
        // token is the IDML `ArrowHead` enumeration name; empty string
        // clears (= `"None"`). Unknown tokens are REJECTED rather than
        // stored as `ArrowheadType::Other` — `Other` has no faithful
        // `as_idml` spelling, so accepting it would corrupt the
        // inverse. A prior `Other` (out-of-vocabulary source token,
        // unreachable from real InDesign exports) inverts to clear.
        (
            NodeId::GraphicLine(_) | NodeId::Polygon(_),
            PropertyPath::FrameStrokeStartArrowhead | PropertyPath::FrameStrokeEndArrowhead,
        ) => {
            let new_val = expect_text(path, value)?;
            let parsed = if new_val.is_empty() {
                paged_model::ArrowheadType::None
            } else {
                match paged_model::ArrowheadType::from_idml(&new_val) {
                    paged_model::ArrowheadType::Other => {
                        return Err(OperationError::InvalidValue {
                            node: node.clone(),
                            path,
                            reason: format!("unknown line-end token {new_val:?}"),
                        });
                    }
                    t => t,
                }
            };
            let (start, end) = find_line_ends_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = if matches!(path, PropertyPath::FrameStrokeStartArrowhead) {
                start
            } else {
                end
            };
            let prev = match *slot {
                paged_model::ArrowheadType::None => String::new(),
                t => t.as_idml().to_string(),
            };
            *slot = parsed;
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — frame fill tint percent --
        // Per-frame override on TextFrame + Rectangle. `None`
        // (Value::Length(None)) clears the tint, restoring the
        // swatch's full strength.
        (NodeId::TextFrame(id), PropertyPath::FrameFillTint) => {
            let new_val = expect_length(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.fill_tint;
            frame.fill_tint = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameFillTint) => {
            let new_val = expect_length(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.fill_tint;
            rect.fill_tint = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // C-20 — the derived path kinds join the tint lane. paged.draw's
        // appearance bake stacks N Polygons over one geometry, one paint
        // each, so a per-layer tint has to land on a Polygon. `Oval`
        // carries the same field; `GraphicLine` genuinely has no
        // `fill_tint` slot (lines carry no fill) so it keeps rejecting.
        (NodeId::Polygon(id), PropertyPath::FrameFillTint) => {
            let new_val = expect_length(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.fill_tint;
            poly.fill_tint = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameFillTint) => {
            let new_val = expect_length(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.fill_tint;
            oval.fill_tint = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Editor-ops — gradient axis (Gradient Swatch tool) ----
        // One arm for all four angle/length fields across every
        // path-bearing kind; the field dispatch lives in
        // `find_gradient_field_mut`. Style-only invalidation — the
        // renderer re-reads the fields on the next rebuild.
        (
            NodeId::TextFrame(_) | NodeId::Rectangle(_) | NodeId::Polygon(_) | NodeId::Oval(_),
            PropertyPath::FrameGradientFillAngle
            | PropertyPath::FrameGradientFillLength
            | PropertyPath::FrameGradientStrokeAngle
            | PropertyPath::FrameGradientStrokeLength,
        ) => {
            let new_val = expect_length(path, value)?;
            let slot = find_gradient_field_mut(doc, node, path)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Engine ADR 1031 — the gradient fill's start ----------
        // `[x, y]` in the item's inner coordinates; `[]` clears it.
        (
            NodeId::TextFrame(_) | NodeId::Rectangle(_) | NodeId::Polygon(_) | NodeId::Oval(_),
            PropertyPath::FrameGradientFillStart,
        ) => {
            let new_val = match value {
                Value::Lengths(v) if v.is_empty() => None,
                Value::Lengths(v) if v.len() == 2 && v.iter().all(|x| x.is_finite()) => {
                    Some([v[0], v[1]])
                }
                _ => {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason: "frameGradientFillStart takes lengths [x, y] (or [] to clear)"
                            .into(),
                    })
                }
            };
            let slot = find_gradient_start_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Lengths(prev.map(|p| p.to_vec()).unwrap_or_default()),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — stroke type / gap (all stroked kinds) ====
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeType,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = find_stroke_type_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.clone().unwrap_or_default();
            *slot = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeGapColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let slot = find_stroke_gap_color_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.clone();
            *slot = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeGapTint,
        ) => {
            let new_val = expect_length(path, value)?;
            let slot = find_stroke_gap_tint_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // W1.1 — per-frame `StrokeDashAndGap` dash override. Whole-list
        // replacement (the `TabStops` precedent): the empty vec CLEARS
        // the per-frame override. The inverse carries the prior list so
        // undo (incl. clear-then-restore) round-trips bytewise.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeDashArray,
        ) => {
            let Value::Lengths(new_dash) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Lengths".to_string(),
                });
            };
            let slot = find_stroke_dash_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(slot, new_dash.clone());
            (
                Value::Lengths(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Join / miter ride v35 across all closed-path kinds
        // (punch-list); stroke alignment follows below.
        (
            NodeId::Rectangle(_) | NodeId::Polygon(_) | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeJoin,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = find_end_join_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.clone().unwrap_or_default();
            *slot = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // C-24 — every kind whose renderer offsets its outline by the
        // alignment takes the write: Rectangle (the original arm),
        // Polygon and Oval (W1.5 offsets their closed contours by
        // ±weight/2) and TextFrame (same offset, and the stroke's share
        // also insets the TEXT, so that one reflows). The model has
        // carried the field on all four and the importer has filled it;
        // only the Rectangle could be written. A `GraphicLine` has no
        // such field — an open stroke has no inside — and keeps
        // rejecting.
        (
            NodeId::Rectangle(_) | NodeId::Polygon(_) | NodeId::Oval(_) | NodeId::TextFrame(_),
            PropertyPath::FrameStrokeAlignment,
        ) => {
            let new_val = expect_text(path, value)?;
            let slot = find_stroke_alignment_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.clone().unwrap_or_default();
            *slot = if new_val.is_empty() {
                None
            } else {
                Some(new_val.clone())
            };
            let text_reflow = if matches!(node, NodeId::TextFrame(_)) {
                vec![node.clone()]
            } else {
                Vec::new()
            };
            (
                Value::Text(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    text_reflow,
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1006 — the outline's fill rule, on every kind with
        // an outline. The inverse names the rule it replaced, so undo
        // restores it exactly (an unset rule reads "NonZero", the value
        // it stood for).
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFillRule,
        ) => {
            let new_val = expect_text(path, value)?;
            let rule = paged_model::FillRule::parse(&new_val).ok_or_else(|| {
                OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("a fill rule is \"NonZero\" or \"EvenOdd\", not {new_val:?}"),
                }
            })?;
            let slot = find_fill_rule_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = rule;
            (
                Value::Text(prev.as_str().into()),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1048 — the frame's gradient mesh or freeform
        // Engine ADR 1041 — the frame's own placement of a pattern paint.
        // The inverse is the transform it replaced (`None` for identity).
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FramePatternTransform,
        ) => {
            let new = match value {
                Value::Transform(t) => *t,
                _ => {
                    return Err(OperationError::TypeMismatch {
                        path,
                        expected: "Transform".to_string(),
                    })
                }
            };
            if let Some(m) = new {
                let det = m[0] * m[3] - m[1] * m[2];
                if !m.iter().all(|v| v.is_finite()) || det.abs() < 1e-9 {
                    return Err(OperationError::InvalidValue {
                        node: node.clone(),
                        path,
                        reason: "a pattern transform is finite and invertible".to_string(),
                    });
                }
            }
            let slot = find_pattern_transform_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = std::mem::replace(slot, new);
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1048 — the frame's gradient mesh or freeform
        // gradient, whole. The inverse is the fill it replaced (`None`
        // when there was none), so undo restores it exactly.
        (
            NodeId::TextFrame(_) | NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameFillMesh,
        ) => {
            let new_fill = match value {
                Value::FillMesh(spec) => spec
                    .as_ref()
                    .map(|s| {
                        s.to_model().map_err(|reason| OperationError::InvalidValue {
                            node: node.clone(),
                            path,
                            reason,
                        })
                    })
                    .transpose()?,
                _ => {
                    return Err(OperationError::TypeMismatch {
                        path,
                        expected: "FillMesh".to_string(),
                    })
                }
            };
            let slot = find_fill_mesh_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot
                .as_deref()
                .map(crate::operation::MeshFillSpec::from_model);
            *slot = new_fill.map(Box::new);
            (
                Value::FillMesh(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Engine ADR 1007 — how a gradient stroke maps onto the stroke.
        // The inverse names the mode it replaced (an unset mode reads
        // "Within", the value it stood for), so undo restores it exactly.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameGradientStrokeMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let mode = paged_model::StrokeGradientMode::parse(&new_val).ok_or_else(|| {
                OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!(
                        "a stroke gradient mode is \"Within\", \"Along\" or \"Across\", not \
                         {new_val:?}"
                    ),
                }
            })?;
            let slot = find_gradient_stroke_mode_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = mode;
            (
                Value::Text(prev.as_str().into()),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::Rectangle(_) | NodeId::Polygon(_) | NodeId::GraphicLine(_),
            PropertyPath::FrameStrokeMiterLimit,
        ) => {
            let new_val = expect_length(path, value)?;
            let slot = find_miter_limit_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — overprint (fill: all fills; stroke: all) ==
        (
            NodeId::TextFrame(_) | NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameOverprintFill,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = find_overprint_fill_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Bool(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameOverprintStroke,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = find_overprint_stroke_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = *slot;
            *slot = new_val;
            (
                Value::Bool(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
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
