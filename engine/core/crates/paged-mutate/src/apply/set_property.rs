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

use super::*;
use paged_scene::Document;

use crate::error::OperationError;
use crate::invert::invert_set_property;
use crate::operation::{
    AppliedOperation, GradientFeatherSpec, InvalidationHint, NodeId, Operation, PropertyPath, Value,
};

mod anchored;
mod document;
mod effects;
mod geometry;
mod image;
mod item;
mod paint;
mod symbol_instance;
mod text;
mod text_frame;
mod text_wrap;
mod transparency;

// ---------------------------------------------------------------------------
// SetProperty
// ---------------------------------------------------------------------------

pub(super) fn apply_set_property(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    // An effect write materialises the item's effects bag when it has
    // none, and the write that undoes it (switch the effect off, clear the
    // gradient feather) leaves the bag behind, empty. An empty bag draws
    // what no bag draws, so a write that empties it drops it: undo then
    // restores the absence it found. A bag that was already empty before
    // the write is the document's own and stays.
    let item = matches!(
        node,
        NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
    );
    let held_empty_bag = item
        && frame_effects_slot_mut(doc, node)
            .and_then(|slot| slot.as_ref().map(effects_bag_is_empty))
            .unwrap_or(false);
    // A snapshot restore puts back the state it carries, an empty bag
    // included: nothing is tidied after it.
    let restoring = matches!(value, Value::EffectStack { prev: Some(_), .. });
    // What an exact undo needs to know of the state before the write (see
    // `exact_inverse`).
    let effects_before = (item && super::effect_stack::is_object_effect_field(path))
        .then(|| super::effect_stack::object_snapshot(doc, node))
        .flatten();
    let wrap_before = (item && is_text_wrap_path(path))
        .then(|| find_text_wrap_mut(doc, node).map(|slot| *slot))
        .flatten();
    let mut applied = apply_set_property_following(doc, node, path, value)?;
    if item && !held_empty_bag && !restoring {
        if let Some(slot) = frame_effects_slot_mut(doc, node) {
            if slot.as_ref().is_some_and(effects_bag_is_empty) {
                *slot = None;
            }
        }
    }
    if let Some(inverse) = exact_inverse(doc, node, path, effects_before, wrap_before) {
        applied.inverse = inverse;
    }
    Ok(applied)
}

fn is_text_wrap_path(path: PropertyPath) -> bool {
    matches!(
        path,
        PropertyPath::FrameTextWrapMode
            | PropertyPath::FrameTextWrapOffsets
            | PropertyPath::FrameTextWrapContourType
            | PropertyPath::FrameTextWrapContourIncludeInside
            | PropertyPath::FrameTextWrapSide
            | PropertyPath::TextWrapInvert
    )
}

/// The inverse of a per-field effect or text-wrap write whose own inverse
/// (the field's previous value) does not restore the item, or `None` when
/// it does.
///
/// A per-field arm answers with the value the field held. That undoes a
/// change of a value. It does not undo a change of what EXISTS: switching
/// an effect off drops its parameters (the field inverse switches it on
/// with the defaults); writing a parameter of an absent effect makes the
/// block (the field inverse resets the parameter and leaves the block);
/// and a bag the write found empty is dropped by the field inverse. So
/// when the write changed which blocks exist, the inverse is the snapshot
/// a stack write carries (`FrameEffectStack` with `prev`), which restores
/// the state exactly. The one such write the field inverse does undo
/// keeps it: an effect switched ON, on an item whose bag was absent or
/// held something (off again, and the tidy drops a bag the write made).
///
/// A snapshot restores the state before ITS write, so it is exact where
/// undo is: applied newest first.
///
/// Text wrap has the same shape with one slot: a parameter written on an
/// item with no wrap makes one, and the inverse clears it; a mode write
/// that clears a wrap is undone by writing its mode and fields back.
fn exact_inverse(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    effects_before: Option<(super::effect_stack::EffectPresence, Value)>,
    wrap_before: Option<Option<paged_model::TextWrap>>,
) -> Option<Operation> {
    let set = |path: PropertyPath, value: Value| Operation::SetProperty {
        node: node.clone(),
        path,
        value,
    };
    if let Some((presence, snapshot)) = effects_before {
        if let Some(after) = super::effect_stack::object_presence(doc, node) {
            let switched_on = super::effect_stack::is_effect_switch(path)
                && presence.only_grew_into(after)
                && !presence.bag_is_empty();
            if after != presence && !switched_on {
                return Some(set(PropertyPath::FrameEffectStack, snapshot));
            }
        }
    }
    let before = wrap_before?;
    let after = find_text_wrap_mut(doc, node).map(|slot| *slot)?;
    match (before, after) {
        // A parameter made the wrap: clearing the mode drops it again. (A
        // mode write's own inverse is already the empty mode.)
        (None, Some(_)) if path != PropertyPath::FrameTextWrapMode => Some(set(
            PropertyPath::FrameTextWrapMode,
            Value::Text(String::new()),
        )),
        // The wrap was cleared: its mode and every field a path writes go
        // back. (`apply_to_master_page_only` has no path; a wrap that
        // carried it comes back without it.)
        (Some(w), None) => {
            let mut ops = vec![
                set(
                    PropertyPath::FrameTextWrapMode,
                    Value::Text(w.mode.as_idml().to_string()),
                ),
                set(PropertyPath::FrameTextWrapOffsets, Value::Bounds(w.offsets)),
            ];
            if let Some(invert) = w.invert {
                ops.push(set(PropertyPath::TextWrapInvert, Value::Bool(invert)));
            }
            if let Some(contour) = w.contour_type {
                ops.push(set(
                    PropertyPath::FrameTextWrapContourType,
                    Value::Text(contour.as_idml().to_string()),
                ));
            }
            if let Some(inside) = w.include_inside_edges {
                ops.push(set(
                    PropertyPath::FrameTextWrapContourIncludeInside,
                    Value::Bool(inside),
                ));
            }
            if let Some(side) = w.side {
                ops.push(set(
                    PropertyPath::FrameTextWrapSide,
                    Value::Text(side.as_idml().to_string()),
                ));
            }
            Some(Operation::Batch { ops })
        }
        _ => None,
    }
}

fn apply_set_property_following(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    // Engine ADR 1096 — a write that moves or resizes an item refits a
    // live preset on it and routes the connectors glued to it, in the same
    // apply; the inverse then restores everything it touched.
    let Some(before) = super::preset_shape::before(doc, node, path) else {
        return apply_set_property_core(doc, node, path, value);
    };
    let mut applied = apply_set_property_core(doc, node, path, value)?;
    if let Some((inverse, touched)) = super::preset_shape::follow(doc, before, &applied.inverse) {
        applied.inverse = inverse;
        for n in touched {
            if !applied.invalidation.frame_geometry.contains(&n) {
                applied.invalidation.frame_geometry.push(n);
            }
        }
    }
    Ok(applied)
}

fn apply_set_property_core(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    // Track J — path-topology ops construct their inverse on a
    // different `PropertyPath` than the forward op (Insert ↔ Remove,
    // CurveType ↔ CurveType-with-restore), so they can't share the
    // bottom-of-function `invert_set_property` path. Each helper
    // returns a fully-formed AppliedOperation.
    match (node, path) {
        // Engine ADR 1047 — live shapes. A polygon write redraws the
        // anchors, so its inverse is a batch (see `live_shape`).
        (
            NodeId::Polygon(id),
            PropertyPath::FrameShapeSides | PropertyPath::FrameShapeStarInset,
        ) => {
            return super::live_shape::apply_polygon_shape(doc, node, id, path, value);
        }
        (NodeId::Oval(id), PropertyPath::FrameShapePieStart | PropertyPath::FrameShapePieEnd) => {
            return super::live_shape::apply_pie_angle(doc, node, id, path, value);
        }
        // Engine ADR 1096 — presets (see `preset_shape`).
        (
            NodeId::Polygon(id) | NodeId::Rectangle(id),
            PropertyPath::FrameShapePreset
            | PropertyPath::FrameShapePresetAdjust
            | PropertyPath::FrameShapePresetHandle,
        ) => {
            return super::preset_shape::apply_preset(doc, node, id, path, value);
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_)
            | NodeId::Rectangle(_),
            PropertyPath::FrameShapePresetText
            | PropertyPath::FrameStrokeStartOfficeHead
            | PropertyPath::FrameStrokeEndOfficeHead,
        ) => {
            return super::preset_shape::apply_side_field(doc, node, path, value);
        }
        // Track J fan-out — path-topology ops accept any path-bearing
        // page item kind (Polygon, TextFrame, Rectangle, GraphicLine).
        // The four kinds carry identical `anchors` + `subpath_starts`
        // fields in paged-parse; the helper `find_path_anchors_mut`
        // returns &mut access regardless of variant so the apply
        // arms stay kind-agnostic.
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::PathPointInsert,
        ) => {
            return apply_path_point_insert(doc, node, value);
        }
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::PathPointRemove,
        ) => {
            return apply_path_point_remove(doc, node, value);
        }
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::PathPointCurveType,
        ) => {
            return apply_path_point_curve_type(doc, node, value);
        }
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::PathOpenAt,
        ) => {
            return apply_path_open_at(doc, node, value);
        }
        // Wave B — the inverse gesture of PathOpenAt: close an open
        // subpath (merge coincident endpoints back, or just stop
        // being open). Same kind fan-out + snapshot inverse.
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::ClosePath,
        ) => {
            return apply_close_path(doc, node, value);
        }
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_),
            PropertyPath::OutlineStroke
            | PropertyPath::OutlineStrokeVariable
            | PropertyPath::OffsetPath
            | PropertyPath::SimplifyPath,
        ) => {
            return apply_path_kernel_op(doc, node, &path, value);
        }
        // Plugin-metadata carrier — its inverse carries the prev
        // snapshot inside the same Value, so it short-circuits like
        // the Track J ops. All five leaf page-item kinds, (v70) pages: a
        // slide's notes and transition travel with its page, and symbol
        // instances (a template field's mark on an instance).
        (
            NodeId::Polygon(_)
            | NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::GraphicLine(_)
            | NodeId::Oval(_)
            | NodeId::Instance(_)
            | NodeId::Page(_),
            PropertyPath::PluginMetadata,
        ) => {
            return apply_plugin_metadata(doc, node, value);
        }
        // Engine ADR 1398 — a label on a run of text.
        (NodeId::StoryRange { .. }, PropertyPath::PluginMetadata) => {
            return super::range_label::apply_range_label(doc, node, value);
        }
        // W3.A1 — table-scoped writes: `AppliedTableStyle` on a
        // `NodeId::Table`, and every cell-scoped path on a
        // `NodeId::TableCell`. These resolve `(story_id, table_id[,
        // row, col])` and build their own inverse (the standard
        // `invert_set_property` tail keys off page-item kinds and
        // doesn't reach tables), so they short-circuit here.
        (NodeId::Table { .. }, _) => {
            return apply_table_property(doc, node, path, value);
        }
        (NodeId::TableCell { .. }, _) => {
            return apply_cell_property(doc, node, path, value);
        }
        _ => {}
    }
    // Engine ADR 1048 — a box move or resize carries a mesh fill with it
    // on a frame drawn from its box (the translate gesture and the
    // resize handles commit `FrameBounds`).
    if path == PropertyPath::FrameBounds {
        if let Some(applied) = bounds_carrying_mesh(doc, node, value)? {
            return Ok(applied);
        }
    }
    // Engine ADR 1096 (amendment 1) — a Word shape's anchored frame
    // resized: its outline follows.
    if path == PropertyPath::FrameBounds && super::anchored_look::names_anchored(doc, node) {
        return super::preset_shape::apply_anchored_bounds(doc, node, value);
    }
    // Engine ADR 1045 — an anchored frame's fill, stroke, tint and
    // opacity (its other look paths reach it through the finders).
    if let Some(result) = super::anchored_look::apply_paint(doc, node, path, value) {
        let (previous, invalidation) = result?;
        return Ok(AppliedOperation {
            op: Operation::SetProperty {
                node: node.clone(),
                path,
                value: value.clone(),
            },
            inverse: invert_set_property(node.clone(), path, previous),
            invalidation,
        });
    }
    // The families, each in its own module. A symbol instance, a story
    // range and the document-level nodes are told by the node; a page
    // item's property by its path.
    match (node, path) {
        (NodeId::Instance(_), _) => symbol_instance::apply(doc, node, path, value),
        (NodeId::StoryRange { .. }, _) => text::apply(doc, node, path, value),
        (NodeId::Page(_) | NodeId::Document(_) | NodeId::TextVariable(_) | NodeId::Layer(_), _) => {
            document::apply(doc, node, path, value)
        }
        (
            _,
            PropertyPath::FrameBounds
            | PropertyPath::FrameTransform
            | PropertyPath::FramePathPoint
            | PropertyPath::FramePath
            | PropertyPath::FrameCornerOptionTopLeft
            | PropertyPath::FrameCornerOptionTopRight
            | PropertyPath::FrameCornerOptionBottomLeft
            | PropertyPath::FrameCornerOptionBottomRight
            | PropertyPath::FrameCornerRadiusTopLeft
            | PropertyPath::FrameCornerRadiusTopRight
            | PropertyPath::FrameCornerRadiusBottomLeft
            | PropertyPath::FrameCornerRadiusBottomRight
            | PropertyPath::FrameRotationAngle
            | PropertyPath::FrameScaleX
            | PropertyPath::FrameScaleY
            | PropertyPath::FrameFlipH
            | PropertyPath::FrameFlipV,
        ) => geometry::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameFillColor
            | PropertyPath::FrameStrokeColor
            | PropertyPath::FrameStrokeWeight
            | PropertyPath::FrameStrokeEndCap
            | PropertyPath::FrameStrokeStartArrowhead
            | PropertyPath::FrameStrokeEndArrowhead
            | PropertyPath::FrameFillTint
            | PropertyPath::FrameGradientFillAngle
            | PropertyPath::FrameGradientFillLength
            | PropertyPath::FrameGradientStrokeAngle
            | PropertyPath::FrameGradientStrokeLength
            | PropertyPath::FrameGradientFillStart
            | PropertyPath::FrameStrokeType
            | PropertyPath::FrameStrokeGapColor
            | PropertyPath::FrameStrokeGapTint
            | PropertyPath::FrameStrokeDashArray
            | PropertyPath::FrameStrokeJoin
            | PropertyPath::FrameStrokeAlignment
            | PropertyPath::FrameFillRule
            | PropertyPath::FramePatternTransform
            | PropertyPath::FrameFillMesh
            | PropertyPath::FrameGradientStrokeMode
            | PropertyPath::FrameStrokeMiterLimit
            | PropertyPath::FrameOverprintFill
            | PropertyPath::FrameOverprintStroke,
        ) => paint::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameOpacity
            | PropertyPath::FrameBlendMode
            | PropertyPath::FrameFillOpacity
            | PropertyPath::FrameStrokeOpacity
            | PropertyPath::FrameContentOpacity
            | PropertyPath::FrameFillBlendMode
            | PropertyPath::FrameStrokeBlendMode
            | PropertyPath::FrameContentBlendMode
            | PropertyPath::GroupIsolateBlending
            | PropertyPath::GroupKnockout
            | PropertyPath::GroupClip
            | PropertyPath::GroupEffectStack,
        ) => transparency::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameGradientFeather
            | PropertyPath::FrameDropShadowMode
            | PropertyPath::FrameDropShadowXOffset
            | PropertyPath::FrameDropShadowYOffset
            | PropertyPath::FrameDropShadowSize
            | PropertyPath::FrameDropShadowOpacity
            | PropertyPath::FrameDropShadowColor
            | PropertyPath::FrameDropShadow
            | PropertyPath::FrameInnerShadowEnabled
            | PropertyPath::FrameInnerShadowBlendMode
            | PropertyPath::FrameInnerShadowColor
            | PropertyPath::FrameInnerShadowOpacity
            | PropertyPath::FrameInnerShadowAngle
            | PropertyPath::FrameInnerShadowDistance
            | PropertyPath::FrameInnerShadowSize
            | PropertyPath::FrameInnerShadowChoke
            | PropertyPath::FrameInnerShadowNoise
            | PropertyPath::FrameOuterGlowEnabled
            | PropertyPath::FrameOuterGlowBlendMode
            | PropertyPath::FrameOuterGlowColor
            | PropertyPath::FrameOuterGlowOpacity
            | PropertyPath::FrameOuterGlowSpread
            | PropertyPath::FrameOuterGlowSize
            | PropertyPath::FrameOuterGlowNoise
            | PropertyPath::FrameInnerGlowEnabled
            | PropertyPath::FrameInnerGlowBlendMode
            | PropertyPath::FrameInnerGlowColor
            | PropertyPath::FrameInnerGlowSource
            | PropertyPath::FrameInnerGlowOpacity
            | PropertyPath::FrameInnerGlowChoke
            | PropertyPath::FrameInnerGlowSize
            | PropertyPath::FrameInnerGlowNoise
            | PropertyPath::FrameBevelEnabled
            | PropertyPath::FrameBevelStyle
            | PropertyPath::FrameBevelTechnique
            | PropertyPath::FrameBevelDirection
            | PropertyPath::FrameBevelHighlightColor
            | PropertyPath::FrameBevelShadowColor
            | PropertyPath::FrameBevelDepth
            | PropertyPath::FrameBevelSize
            | PropertyPath::FrameBevelSoften
            | PropertyPath::FrameBevelAngle
            | PropertyPath::FrameBevelAltitude
            | PropertyPath::FrameBevelHighlightOpacity
            | PropertyPath::FrameBevelShadowOpacity
            | PropertyPath::FrameSatinEnabled
            | PropertyPath::FrameSatinBlendMode
            | PropertyPath::FrameSatinColor
            | PropertyPath::FrameSatinInvert
            | PropertyPath::FrameSatinOpacity
            | PropertyPath::FrameSatinAngle
            | PropertyPath::FrameSatinDistance
            | PropertyPath::FrameSatinSize
            | PropertyPath::FrameFeatherEnabled
            | PropertyPath::FrameFeatherCornerType
            | PropertyPath::FrameFeatherWidth
            | PropertyPath::FrameFeatherNoise
            | PropertyPath::FrameFeatherChoke
            | PropertyPath::FrameDirectionalFeatherEnabled
            | PropertyPath::FrameDirectionalFeatherLeftWidth
            | PropertyPath::FrameDirectionalFeatherRightWidth
            | PropertyPath::FrameDirectionalFeatherTopWidth
            | PropertyPath::FrameDirectionalFeatherBottomWidth
            | PropertyPath::FrameDirectionalFeatherAngle
            | PropertyPath::FrameDirectionalFeatherNoise
            | PropertyPath::FrameDirectionalFeatherChoke
            | PropertyPath::FrameDropShadowBlendMode
            | PropertyPath::FrameDropShadowSpread
            | PropertyPath::FrameDropShadowNoise
            | PropertyPath::FrameDropShadowKnockedOut
            | PropertyPath::FrameDropShadowUseGlobalLight,
        ) => effects::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameInsetSpacing
            | PropertyPath::TextFrameColumnCount
            | PropertyPath::TextFrameColumnGutter
            | PropertyPath::TextFrameColumnBalance
            | PropertyPath::TextFrameVerticalJustification
            | PropertyPath::TextFrameAutoSizing
            | PropertyPath::TextFrameFirstBaseline,
        ) => text_frame::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameTextWrapMode
            | PropertyPath::FrameTextWrapOffsets
            | PropertyPath::FrameTextWrapContourType
            | PropertyPath::FrameTextWrapContourIncludeInside
            | PropertyPath::FrameTextWrapSide
            | PropertyPath::TextWrapInvert,
        ) => text_wrap::apply(doc, node, path, value),
        (
            _,
            PropertyPath::FrameFittingCrops
            | PropertyPath::FrameFittingType
            | PropertyPath::ImageContentTransform
            | PropertyPath::ImageContentRotationAngle
            | PropertyPath::FrameFittingReferencePoint
            | PropertyPath::FramePdfPage
            | PropertyPath::FrameAutoFit
            | PropertyPath::FrameImageAdjustments
            | PropertyPath::FrameMedia,
        ) => image::apply(doc, node, path, value),
        (
            _,
            PropertyPath::AnchoredPosition
            | PropertyPath::AnchorPoint
            | PropertyPath::AnchoredHorizontalReference
            | PropertyPath::AnchoredVerticalReference
            | PropertyPath::AnchoredHorizontalAlignment
            | PropertyPath::AnchoredVerticalAlignment
            | PropertyPath::AnchoredXOffset
            | PropertyPath::AnchoredYOffset
            | PropertyPath::AnchoredSpineRelative
            | PropertyPath::AnchoredLockPosition,
        ) => anchored::apply(doc, node, path, value),
        (
            _,
            PropertyPath::ItemName
            | PropertyPath::ItemAltText
            | PropertyPath::FrameNonprinting
            | PropertyPath::ElementVisible
            | PropertyPath::ElementLocked
            | PropertyPath::AppliedObjectStyle
            | PropertyPath::ItemLayer,
        ) => item::apply(doc, node, path, value),
        _ => Err(OperationError::UnsupportedProperty {
            node: node.clone(),
            path,
        }),
    }
}

/// The result of a write that the standard inverse undoes: `previous` is
/// the value the write replaced.
fn written(
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
    previous: Value,
    invalidation: InvalidationHint,
) -> Result<AppliedOperation, OperationError> {
    let inverse = invert_set_property(node.clone(), path, previous);
    Ok(AppliedOperation {
        op: Operation::SetProperty {
            node: node.clone(),
            path,
            value: value.clone(),
        },
        inverse,
        invalidation,
    })
}

/// Engine ADR 1048 — `FrameBounds` on a frame that is drawn from its box
/// and carries a mesh fill: the bounds are set as ever, the mesh is
/// mapped from the old box to the new one, and the inverse restores
/// both exactly (the bounds, then the mesh as it was — a mapped-back
/// mesh would differ in the last bit). `None` when the frame has no mesh
/// or is drawn from its path (its box is then a cache the drawing does
/// not follow).
fn bounds_carrying_mesh(
    doc: &mut Document,
    node: &NodeId,
    value: &Value,
) -> Result<Option<AppliedOperation>, OperationError> {
    let Some(slot) = find_fill_mesh_mut(doc, node) else {
        return Ok(None);
    };
    if slot.is_none() {
        return Ok(None);
    }
    let from_box = match node {
        NodeId::TextFrame(id) => find_text_frame_mut(doc, id).map(|f| {
            paged_model::mesh::path_is_plain_box(&f.anchors, &f.subpath_starts, &f.subpath_open)
        }),
        NodeId::Rectangle(id) => find_rectangle_mut(doc, id).map(|r| {
            paged_model::mesh::path_is_plain_box(&r.anchors, &r.subpath_starts, &r.subpath_open)
        }),
        NodeId::Oval(_) => Some(true),
        _ => Some(false),
    };
    if from_box != Some(true) {
        return Ok(None);
    }
    let mesh = find_fill_mesh_mut(doc, node).and_then(Option::take);
    let applied = apply_set_property(doc, node, PropertyPath::FrameBounds, value);
    let slot = find_fill_mesh_mut(doc, node);
    let (Some(mesh), Some(slot)) = (mesh, slot) else {
        return applied.map(Some);
    };
    let applied = match applied {
        Ok(a) => a,
        Err(e) => {
            *slot = Some(mesh);
            return Err(e);
        }
    };
    let prev_spec = crate::operation::MeshFillSpec::from_model(&mesh);
    let mut moved = *mesh;
    if let (
        Operation::SetProperty {
            value: Value::Bounds(prev),
            ..
        },
        Value::Bounds(next),
    ) = (&applied.inverse, value)
    {
        moved.map_box(*prev, *next);
    }
    *slot = Some(Box::new(moved));
    let mut invalidation = applied.invalidation;
    invalidation.frame_style.push(node.clone());
    Ok(Some(AppliedOperation {
        op: applied.op,
        inverse: Operation::Batch {
            ops: vec![
                applied.inverse,
                Operation::SetProperty {
                    node: node.clone(),
                    path: PropertyPath::FrameFillMesh,
                    value: Value::FillMesh(Some(prev_spec)),
                },
            ],
        },
        invalidation,
    }))
}
