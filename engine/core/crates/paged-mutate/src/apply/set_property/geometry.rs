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

//! `SetProperty` — geometry and transform: bounds, the item transform, path points, corners.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        (NodeId::TextFrame(id), PropertyPath::FrameBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(frame.bounds);
            frame.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(rect.bounds);
            rect.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Phase D: FrameTransform ------------------------------
        (NodeId::TextFrame(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let frame = find_text_frame_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = frame.item_transform;
            frame.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Track L — Group's own ItemTransform. The leaves carry the
        // composed transform pre-baked by the parser
        // (`paged-parse/spread.rs:141-144`), so mutating only the
        // Group would visually shift everything. Pair this op with
        // per-leaf SetProperty(FrameTransform, G' * inv(G) * old)
        // ops in a Batch — the gesture spine (L.2) does that
        // composition; this arm just stores the Group's own
        // transform so reserialization preserves the grouped
        // structure.
        (NodeId::Group(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let group = find_group_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = group.item_transform;
            group.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Rectangle(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let rect = find_rectangle_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = rect.item_transform;
            rect.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Editor-ops — the remaining page-item kinds join the
        // transform path (closes the latent Rotate/Scale gap; the
        // Shear gesture needs all of them).
        (NodeId::Polygon(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = poly.item_transform;
            poly.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::Oval(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = oval.item_transform;
            oval.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::GraphicLine(id), PropertyPath::FrameTransform) => {
            let new_transform = expect_transform(path, value)?;
            let line = find_graphic_line_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = line.item_transform;
            line.item_transform = new_transform;
            (
                Value::Transform(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // B-22 — the region Pathfinder verbs rewrite a carrier's whole
        // path, so its frame box has to follow or the selection chrome
        // and hit-test rectangle keep describing the pre-Divide shape.
        // TextFrame / Rectangle already had this arm; Polygon and
        // GraphicLine complete the four path-bearing kinds. Plain field
        // writes — nothing rescales the anchors.
        (NodeId::Polygon(id), PropertyPath::FrameBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let poly = find_polygon_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(poly.bounds);
            poly.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (NodeId::GraphicLine(id), PropertyPath::FrameBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let line = find_graphic_line_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(line.bounds);
            line.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // Ovals carried every sibling style arm but not FrameBounds, so
        // the unrotated translate gesture (canonical commit op:
        // SetProperty { FrameBounds }) failed on any oval — found by the
        // 2026-08-17 corpus sweep once the editor surfaced the
        // GestureFailure::Other message. Plain field write like its
        // siblings — the elliptical outline derives from the box.
        (NodeId::Oval(id), PropertyPath::FrameBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let oval =
                find_oval_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(oval.bounds);
            oval.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- Phase H: FramePathPoint (any path-bearing kind) -----
        // Track J fan-out — accepts Polygon, TextFrame, Rectangle,
        // GraphicLine. All four kinds share the anchor field shape.
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FramePathPoint,
        ) => {
            let (address, position) = expect_path_point(path, value)?;
            let (anchors, _starts, _open) = find_path_anchors_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let Some(anchor) = anchors.get_mut(address.index) else {
                return Err(OperationError::NodeNotFound(node.clone()));
            };
            let prev_pos = match address.role {
                crate::operation::PathPointRole::Anchor => anchor.anchor,
                crate::operation::PathPointRole::Left => anchor.left,
                crate::operation::PathPointRole::Right => anchor.right,
            };
            match address.role {
                crate::operation::PathPointRole::Anchor => {
                    // Moving the anchor drags both handles by the same
                    // delta so the curve shape stays put relative to
                    // the anchor (industry convention).
                    let dx = position[0] - anchor.anchor.0;
                    let dy = position[1] - anchor.anchor.1;
                    anchor.anchor = (position[0], position[1]);
                    anchor.left = (anchor.left.0 + dx, anchor.left.1 + dy);
                    anchor.right = (anchor.right.0 + dx, anchor.right.1 + dy);
                }
                crate::operation::PathPointRole::Left => {
                    anchor.left = (position[0], position[1]);
                }
                crate::operation::PathPointRole::Right => {
                    anchor.right = (position[0], position[1]);
                }
            }
            (
                Value::PathPoint {
                    address,
                    position: [prev_pos.0, prev_pos.1],
                },
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — whole-path replacement ----
        // Pathfinder's Subtract / Exclude (and any future op that
        // produces a fresh polygon set) drops in a new anchor list
        // in one shot. Inverse captures the prior anchors +
        // subpath_starts so undo round-trips bytewise. Targets any
        // path-bearing page item via the existing
        // `find_path_anchors_mut` helper.
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FramePath,
        ) => {
            let (new_anchors, new_subpath_starts, new_open) = match value {
                Value::FramePath {
                    anchors,
                    subpath_starts,
                    subpath_open,
                } => (
                    anchors.clone(),
                    subpath_starts.clone(),
                    subpath_open.clone(),
                ),
                _ => {
                    return Err(OperationError::TypeMismatch {
                        path,
                        expected: "FramePath".to_string(),
                    })
                }
            };
            let (anchors, starts, open) = find_path_anchors_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev_anchors: Vec<crate::operation::PathAnchorSpec> = anchors
                .iter()
                .map(crate::operation::PathAnchorSpec::from_parse)
                .collect();
            let prev_starts: Vec<usize> = starts.clone();
            *anchors = new_anchors.iter().map(|a| a.to_parse()).collect();
            *starts = new_subpath_starts;
            // Engine ADR 1372 — the contours' openness, when the write
            // carries it; the inverse then restores the prior table.
            // An empty table stays one: every contour is closed.
            let prev_open = new_open.map(|mut o| {
                if !o.is_empty() {
                    o.resize(starts.len().max(1), false);
                }
                std::mem::replace(open, o)
            });
            (
                Value::FramePath {
                    anchors: prev_anchors,
                    subpath_starts: prev_starts,
                    subpath_open: prev_open,
                },
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ====== W0.3 — per-corner option + radius (every kind) ========
        // B-23 closed Rectangle + Polygon; C-18 closed the rest
        // (2026-08-04). The full lockstep sequence shipped for all six:
        // plugin-publish's `idml-import` reads the corner vocabulary off
        // every page-item element (one shared `read_corner_attrs`) and
        // its `idml-export` patches it back byte-preservingly (a
        // corner-ONLY patch lane for `<Group>`, which is not a
        // `VectorItem`); the model structs grew `corner_radius` /
        // `corner_option` / `corners` (serde-defaulted); and these arms
        // write every kind through `find_corners_mut`.
        //
        // Evidence, not symmetry: across the 61-file real-export corpus
        // every kind carries genuinely NON-default values —
        // `CornerRadius` on 392 rectangles / 228 polygons / 37 groups /
        // 21 lines / 17 text frames / 16 ovals, and a corner write that
        // answered `UnsupportedProperty` was silently unsaveable.
        //
        // Where the values shape GEOMETRY is a renderer question and
        // differs per kind; each model struct documents its own answer.
        // Rectangle and TextFrame address all four names exactly (their
        // bodies are the same outline). Polygon takes a uniform effect
        // from slot 0. Oval / GraphicLine / Group store and round-trip
        // without rendering — an ellipse has no corner, an open
        // stroke-only line has no enclosed corner, and a group has no
        // outline of its own.
        //
        // NAMED RESIDUALS (deliberate, evidence-backed):
        //   * Only the TopLeft slot (falling back to the global
        //     `CornerOption`/`CornerRadius` pair) drives polygon
        //     GEOMETRY; the other three are stored, mutable and
        //     round-tripped but rect-only as *addressing*. IDML has no
        //     per-name mapping for a polygon with N ≠ 4 corners and the
        //     real-export corpus never relies on one.
        //   * Corner effects apply to CLOSED contours with ≥ 3 anchors;
        //     an open contour (IDML `PathOpen="true"`) keeps its raw
        //     outline — matching InDesign, where a two-point open path
        //     inheriting `RoundedCorner` from an object style shows
        //     nothing. That is also why a `GraphicLine` never renders
        //     one.
        //   * A SMOOTH spline junction (non-degenerate Bezier handles)
        //     is never treated as a corner; the effect only cuts where
        //     two straight edges meet. That is also why an `Oval` never
        //     renders one — all four of an ellipse's anchors are smooth.
        //   * All five options (Rounded / Inverse / Bevel / Inset /
        //     Fancy) render on polygons because the shared emitter is
        //     kind-agnostic — but `Inset` and `Fancy` carry the same
        //     "approximation pending reference-PDF calibration" caveat
        //     they already carry for rectangles.
        //   * The object-style corner CASCADE
        //     (`module::object_style_cascade`) still fires on
        //     `Geometry::Rect` only, so a polygon / text frame takes its
        //     corners from its own attributes. No corpus document
        //     depends on the cascade: every `<ObjectStyle>` and the
        //     `<PageItemDefault>` in all 61 files spells every corner
        //     option `None`.
        (
            NodeId::Rectangle(_)
            | NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Oval(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameCornerOptionTopLeft
            | PropertyPath::FrameCornerOptionTopRight
            | PropertyPath::FrameCornerOptionBottomLeft
            | PropertyPath::FrameCornerOptionBottomRight,
        ) => {
            let new_val = expect_text(path, value)?;
            // Engine ADR 1315 — a token the model has no corner for is
            // refused: stored, it read as no corner and the write reported
            // success (`"Rounded"` for `RoundedCorner`).
            let option = closed_token(
                node,
                path,
                &new_val,
                paged_model::CornerOption::from_idml,
                CORNER_OPTION_NAMES,
            )?;
            let i = corner_index(path);
            let corners = find_corners_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = corners[i]
                .option
                .map(corner_option_as_idml)
                .unwrap_or_default();
            corners[i].option = option;
            (
                Value::Text(prev.to_string()),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        (
            NodeId::Rectangle(_)
            | NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Oval(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameCornerRadiusTopLeft
            | PropertyPath::FrameCornerRadiusTopRight
            | PropertyPath::FrameCornerRadiusBottomLeft
            | PropertyPath::FrameCornerRadiusBottomRight,
        ) => {
            let new_val = expect_length(path, value)?;
            let i = corner_index(path);
            let corners = find_corners_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = corners[i].radius;
            corners[i].radius = new_val;
            (
                Value::Length(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }

        // ============ W0.3 — transform decompose (all path kinds) =====
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Group(_),
            PropertyPath::FrameRotationAngle
            | PropertyPath::FrameScaleX
            | PropertyPath::FrameScaleY
            | PropertyPath::FrameFlipH
            | PropertyPath::FrameFlipV,
        ) => {
            let slot = find_item_transform_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let mut d = crate::operation::decompose_transform(*slot);
            let prev_value = match path {
                PropertyPath::FrameRotationAngle => {
                    let prev = Value::Length(Some(d.angle_deg));
                    d.angle_deg = expect_length(path, value)?.unwrap_or(0.0);
                    prev
                }
                PropertyPath::FrameScaleX => {
                    let prev = Value::Length(Some(d.scale_x));
                    d.scale_x = expect_length(path, value)?.unwrap_or(1.0);
                    prev
                }
                PropertyPath::FrameScaleY => {
                    let prev = Value::Length(Some(d.scale_y));
                    d.scale_y = expect_length(path, value)?.unwrap_or(1.0);
                    prev
                }
                PropertyPath::FrameFlipH => {
                    let prev = Value::Bool(d.flip_h);
                    d.flip_h = expect_bool(path, value)?;
                    prev
                }
                PropertyPath::FrameFlipV => {
                    let prev = Value::Bool(d.flip_v);
                    d.flip_v = expect_bool(path, value)?;
                    prev
                }
                _ => unreachable!("guarded by the match pattern"),
            };
            *slot = Some(crate::operation::recompose_transform(&d));
            (
                prev_value,
                InvalidationHint {
                    frame_geometry: vec![node.clone()],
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
