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

//! The property entries of each page-item kind an element read returns:
//! one function per kind, called by [`CanvasModel::element_properties`],
//! which adds what every kind shares (the plugin-metadata labels).

use super::*;
use crate::channel::PropertyEntry;
use paged_mutate::{PropertyPath, Value};

/// The entries of a TextFrame read ([`CanvasModel::element_properties`]).
pub(super) fn text_frame_entries(
    f: &paged_model::TextFrame,
    spread: &paged_model::Spread,
    raw: &str,
) -> Vec<PropertyEntry> {
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                f.bounds.top,
                f.bounds.left,
                f.bounds.bottom,
                f.bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(f.item_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillColor,
            value: Some(Value::ColorRef(f.fill_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeColor,
            value: Some(Value::ColorRef(f.stroke_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeWeight,
            value: Some(Value::Length(f.stroke_weight)),
        },
        // Engine ADR 1006 — the rule the outline fills by.
        PropertyEntry {
            path: PropertyPath::FrameFillRule,
            value: Some(Value::Text(f.fill_rule.as_str().into())),
        },
        // Engine ADR 1007 — how a gradient stroke maps.
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeMode,
            value: Some(Value::Text(f.gradient_stroke_mode.as_str().into())),
        },
        // Engine ADR 1007 — the gradient's start point.
        PropertyEntry {
            path: PropertyPath::FrameGradientFillStart,
            value: Some(Value::Lengths(
                f.gradient_fill_start
                    .map(|s| s.to_vec())
                    .unwrap_or_default(),
            )),
        },
        // Engine ADR 1048 — the gradient mesh or freeform gradient.
        PropertyEntry {
            path: PropertyPath::FrameFillMesh,
            value: Some(Value::FillMesh(
                f.fill_mesh
                    .as_deref()
                    .map(paged_mutate::MeshFillSpec::from_model),
            )),
        },
        // Engine ADR 1041 — the frame's placement of a pattern paint.
        PropertyEntry {
            path: PropertyPath::FramePatternTransform,
            value: Some(Value::Transform(f.pattern_transform)),
        },
        // C-24 — a text frame's outline is stroked
        // inside / centred / outside like any other
        // closed shape, and the stroke's share insets
        // the text. Read here because it is written
        // now.
        PropertyEntry {
            path: PropertyPath::FrameStrokeAlignment,
            value: Some(Value::Text(f.stroke_alignment.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(f.opacity)),
        },
        PropertyEntry {
            path: PropertyPath::AppliedObjectStyle,
            value: Some(Value::Text(
                f.applied_object_style.clone().unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::ItemLayer,
            value: Some(Value::Text(f.item_layer.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapMode,
            value: Some(Value::Text(
                f.text_wrap
                    .map(|t| t.mode.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapOffsets,
            value: Some(Value::Bounds(
                f.text_wrap.map(|t| t.offsets).unwrap_or([0.0; 4]),
            )),
        },
        // W2.5 — text-wrap contour options.
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourType,
            value: Some(Value::Text(
                f.text_wrap
                    .and_then(|t| t.contour_type)
                    .map(|c| c.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourIncludeInside,
            value: Some(Value::Bool(
                f.text_wrap
                    .and_then(|t| t.include_inside_edges)
                    .unwrap_or(false),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapSide,
            value: Some(Value::Text(
                f.text_wrap
                    .and_then(|t| t.side)
                    .map(|s| s.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        // W2.5 — element-level visibility / lock.
        PropertyEntry {
            path: PropertyPath::ElementVisible,
            value: Some(Value::Bool(f.visible)),
        },
        PropertyEntry {
            path: PropertyPath::ElementLocked,
            value: Some(Value::Bool(f.locked)),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadow,
            value: Some(Value::Bool(f.drop_shadow.is_some())),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillAngle,
            value: Some(Value::Length(f.gradient_fill_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillLength,
            value: Some(Value::Length(f.gradient_fill_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillStart,
            value: Some(Value::Lengths(
                f.gradient_fill_start
                    .map(|p| p.to_vec())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeAngle,
            value: Some(Value::Length(f.gradient_stroke_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeLength,
            value: Some(Value::Length(f.gradient_stroke_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFeather,
            value: Some(Value::GradientFeather(
                f.effects
                    .as_ref()
                    .and_then(|e| e.gradient_feather.as_ref())
                    .map(paged_mutate::operation::GradientFeatherSpec::from_parse),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowMode,
            value: Some(Value::Text(
                f.drop_shadow
                    .as_ref()
                    .map(|s| s.mode.clone())
                    .unwrap_or_else(|| "Drop".to_string()),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowXOffset,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.x_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowYOffset,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.y_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowSize,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.size))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowOpacity,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.opacity_pct))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowColor,
            value: Some(Value::ColorRef(
                f.drop_shadow.as_ref().and_then(|s| s.effect_color.clone()),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillTint,
            value: Some(Value::Length(f.fill_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameNonprinting,
            value: Some(Value::Bool(f.nonprinting)),
        },
        PropertyEntry {
            path: PropertyPath::FrameInsetSpacing,
            value: Some(Value::Bounds(f.inset_spacing.unwrap_or([0.0; 4]))),
        },
        // Engine ADR 1096 — the key of the preset shape
        // whose text the frame holds.
        PropertyEntry {
            path: PropertyPath::FrameShapePresetText,
            value: Some(Value::Text(
                f.preset_text
                    .as_ref()
                    .map(|t| t.key.clone())
                    .unwrap_or_default(),
            )),
        },
        // W0.3 — text-frame prefs.
        PropertyEntry {
            path: PropertyPath::TextFrameColumnCount,
            value: Some(Value::Length(f.column_count.map(|c| c as f32))),
        },
        PropertyEntry {
            path: PropertyPath::TextFrameColumnGutter,
            value: Some(Value::Length(f.column_gutter)),
        },
        PropertyEntry {
            path: PropertyPath::TextFrameColumnBalance,
            value: Some(Value::Bool(f.column_balance.unwrap_or(false))),
        },
        PropertyEntry {
            path: PropertyPath::TextFrameVerticalJustification,
            value: Some(Value::Text(
                f.vertical_justification
                    .map(vertical_justification_idml)
                    .unwrap_or_default()
                    .to_string(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::TextFrameAutoSizing,
            value: Some(Value::Text(
                f.auto_sizing
                    .map(auto_sizing_idml)
                    .unwrap_or_default()
                    .to_string(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::TextFrameFirstBaseline,
            value: Some(Value::Text(
                f.first_baseline_offset
                    .map(first_baseline_idml)
                    .unwrap_or_default()
                    .to_string(),
            )),
        },
        // W0.3 — stroke type / gap, wrap invert,
        // overprint, transform-decompose (shared).
        PropertyEntry {
            path: PropertyPath::FrameStrokeType,
            value: Some(Value::Text(f.stroke_type.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapColor,
            value: Some(Value::ColorRef(f.stroke_gap_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapTint,
            value: Some(Value::Length(f.stroke_gap_tint)),
        },
        // W1.1 — per-frame dash override (empty vec =
        // no override; stroke uses its StrokeType).
        PropertyEntry {
            path: PropertyPath::FrameStrokeDashArray,
            value: Some(Value::Lengths(f.stroke_dash.clone())),
        },
        PropertyEntry {
            path: PropertyPath::TextWrapInvert,
            value: Some(Value::Bool(
                f.text_wrap.and_then(|t| t.invert).unwrap_or(false),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintFill,
            value: Some(Value::Bool(f.overprint_fill)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintStroke,
            value: Some(Value::Bool(f.overprint_stroke)),
        },
        PropertyEntry {
            path: PropertyPath::FrameRotationAngle,
            value: Some(Value::Length(Some(decompose_angle(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleX,
            value: Some(Value::Length(Some(decompose_scale_x(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleY,
            value: Some(Value::Length(Some(decompose_scale_y(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameFlipH,
            value: Some(Value::Bool(decompose_flip_h(f.item_transform))),
        },
        // W3.A0 — read-side mirror of the W0.3
        // `FrameFlipV` apply arm (decompose already
        // computes the V flip).
        PropertyEntry {
            path: PropertyPath::FrameFlipV,
            value: Some(Value::Bool(decompose_flip_v(f.item_transform))),
        },
        // W3.A0 — thread-chain read (READ-ONLY).
        // `nextTextFrame` is this frame's own
        // `NextTextFrame` link (empty ⇒ end of
        // chain). Authored via `LinkFrames` /
        // `UnlinkFrames`, never `SetProperty`.
        PropertyEntry {
            path: PropertyPath::NextTextFrame,
            value: Some(Value::Text(f.next_text_frame.clone().unwrap_or_default())),
        },
        // `previousTextFrame` is derived: the frame
        // whose `NextTextFrame` points at this one
        // (empty ⇒ start of chain). Scans the
        // spread's text frames — threads don't cross
        // spreads in the parse model.
        PropertyEntry {
            path: PropertyPath::PreviousTextFrame,
            value: Some(Value::Text(
                spread
                    .text_frames
                    .iter()
                    .find(|other| other.next_text_frame.as_deref() == Some(raw))
                    .and_then(|other| other.self_id.clone())
                    .unwrap_or_default(),
            )),
        },
    ];
    // W0.4 — transparency effects (gap 18).
    entries.extend(effect_property_entries(
        f.effects.as_ref(),
        f.blend_mode.as_deref(),
    ));
    // Engine ADR 1008 — the effect stacks.
    entries.extend(effect_stack_entries(f));
    // Engine ADR 1043 — the appearance.
    entries.push(crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FrameAppearance,
        value: Some(paged_mutate::appearance_wire::appearance_value(f)),
    });
    entries.extend(target_property_entries(
        Some(f.fill_transparency.as_ref()),
        f.stroke_transparency.as_ref(),
        Some(f.content_transparency.as_ref()),
        f.drop_shadow.as_ref(),
    ));
    // C-18 / E-1 — per-corner option + radius. A text
    // frame's corners RENDER (its body is the same
    // outline a rectangle paints), so these bind to a
    // live effect, not just a stored value.
    entries.extend(corner_entries(&f.corners));
    // R1 — written, and read now too.
    entries.push(frame_path_entry(
        &f.anchors,
        &f.subpath_starts,
        &f.subpath_open,
        false,
    ));
    entries.extend(item_text_entries(spread, raw));
    entries
}

/// The entries of a Rectangle read ([`CanvasModel::element_properties`]).
pub(super) fn rectangle_entries(
    f: &paged_model::Rectangle,
    spread: &paged_model::Spread,
    raw: &str,
) -> Vec<PropertyEntry> {
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                f.bounds.top,
                f.bounds.left,
                f.bounds.bottom,
                f.bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(f.item_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillColor,
            value: Some(Value::ColorRef(f.fill_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeColor,
            value: Some(Value::ColorRef(f.stroke_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeWeight,
            value: Some(Value::Length(f.stroke_weight)),
        },
        // Engine ADR 1006 — the rule the outline fills by.
        PropertyEntry {
            path: PropertyPath::FrameFillRule,
            value: Some(Value::Text(f.fill_rule.as_str().into())),
        },
        // Engine ADR 1037 — the placed picture's filter stack.
        PropertyEntry {
            path: PropertyPath::FrameImageAdjustments,
            value: Some(Value::ImageAdjustments(f.image_adjustments.clone())),
        },
        // Engine ADR 1027 — the medium a movie or sound
        // frame names (`null` for an ordinary frame).
        PropertyEntry {
            path: PropertyPath::FrameMedia,
            value: Some(Value::Media(f.media.clone())),
        },
        // Engine ADR 1007 — how a gradient stroke maps.
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeMode,
            value: Some(Value::Text(f.gradient_stroke_mode.as_str().into())),
        },
        // Engine ADR 1048 — the gradient mesh or freeform gradient.
        PropertyEntry {
            path: PropertyPath::FrameFillMesh,
            value: Some(Value::FillMesh(
                f.fill_mesh
                    .as_deref()
                    .map(paged_mutate::MeshFillSpec::from_model),
            )),
        },
        // Engine ADR 1041 — the frame's placement of a pattern paint.
        PropertyEntry {
            path: PropertyPath::FramePatternTransform,
            value: Some(Value::Transform(f.pattern_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(f.opacity)),
        },
        PropertyEntry {
            path: PropertyPath::AppliedObjectStyle,
            value: Some(Value::Text(
                f.applied_object_style.clone().unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::ItemLayer,
            value: Some(Value::Text(f.item_layer.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapMode,
            value: Some(Value::Text(
                f.text_wrap
                    .map(|t| t.mode.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapOffsets,
            value: Some(Value::Bounds(
                f.text_wrap.map(|t| t.offsets).unwrap_or([0.0; 4]),
            )),
        },
        // W2.5 — text-wrap contour options.
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourType,
            value: Some(Value::Text(
                f.text_wrap
                    .and_then(|t| t.contour_type)
                    .map(|c| c.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourIncludeInside,
            value: Some(Value::Bool(
                f.text_wrap
                    .and_then(|t| t.include_inside_edges)
                    .unwrap_or(false),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapSide,
            value: Some(Value::Text(
                f.text_wrap
                    .and_then(|t| t.side)
                    .map(|s| s.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        // W2.5 — element-level visibility / lock.
        PropertyEntry {
            path: PropertyPath::ElementVisible,
            value: Some(Value::Bool(f.visible)),
        },
        PropertyEntry {
            path: PropertyPath::ElementLocked,
            value: Some(Value::Bool(f.locked)),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadow,
            value: Some(Value::Bool(f.drop_shadow.is_some())),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillAngle,
            value: Some(Value::Length(f.gradient_fill_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillLength,
            value: Some(Value::Length(f.gradient_fill_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillStart,
            value: Some(Value::Lengths(
                f.gradient_fill_start
                    .map(|p| p.to_vec())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeAngle,
            value: Some(Value::Length(f.gradient_stroke_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeLength,
            value: Some(Value::Length(f.gradient_stroke_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFeather,
            value: Some(Value::GradientFeather(
                f.effects
                    .as_ref()
                    .and_then(|e| e.gradient_feather.as_ref())
                    .map(paged_mutate::operation::GradientFeatherSpec::from_parse),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowMode,
            value: Some(Value::Text(
                f.drop_shadow
                    .as_ref()
                    .map(|s| s.mode.clone())
                    .unwrap_or_else(|| "Drop".to_string()),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowXOffset,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.x_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowYOffset,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.y_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowSize,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.size))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowOpacity,
            value: Some(Value::Length(f.drop_shadow.as_ref().map(|s| s.opacity_pct))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowColor,
            value: Some(Value::ColorRef(
                f.drop_shadow.as_ref().and_then(|s| s.effect_color.clone()),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillTint,
            value: Some(Value::Length(f.fill_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameNonprinting,
            value: Some(Value::Bool(f.nonprinting)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndCap,
            value: Some(Value::Text(f.end_cap.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameFittingCrops,
            value: Some(Value::Bounds(
                f.frame_fitting
                    .as_ref()
                    .map(|ff| {
                        [
                            ff.top_crop.unwrap_or(0.0),
                            ff.left_crop.unwrap_or(0.0),
                            ff.bottom_crop.unwrap_or(0.0),
                            ff.right_crop.unwrap_or(0.0),
                        ]
                    })
                    .unwrap_or([0.0; 4]),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameFittingType,
            value: Some(Value::Text(
                f.frame_fitting
                    .as_ref()
                    .and_then(|ff| ff.fitting_on_empty_frame.clone())
                    .unwrap_or_default(),
            )),
        },
        // W0.3 — frame fitting alignment / auto-fit.
        PropertyEntry {
            path: PropertyPath::FrameFittingReferencePoint,
            value: Some(Value::Text(
                f.frame_fitting
                    .as_ref()
                    .and_then(|ff| ff.reference_point.clone())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameAutoFit,
            value: Some(Value::Bool(
                f.frame_fitting
                    .as_ref()
                    .and_then(|ff| ff.auto_fit)
                    .unwrap_or(false),
            )),
        },
        // W0.3 — stroke type / join / miter /
        // alignment / gap.
        PropertyEntry {
            path: PropertyPath::FrameStrokeType,
            value: Some(Value::Text(f.stroke_type.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeJoin,
            value: Some(Value::Text(f.end_join.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeMiterLimit,
            value: Some(Value::Length(f.miter_limit)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeAlignment,
            value: Some(Value::Text(f.stroke_alignment.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapColor,
            value: Some(Value::ColorRef(f.stroke_gap_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapTint,
            value: Some(Value::Length(f.stroke_gap_tint)),
        },
        // W1.1 — per-frame dash override (empty vec =
        // no override; stroke uses its StrokeType).
        PropertyEntry {
            path: PropertyPath::FrameStrokeDashArray,
            value: Some(Value::Lengths(f.stroke_dash.clone())),
        },
        // W0.3 — overprint + transform-decompose.
        PropertyEntry {
            path: PropertyPath::FrameOverprintFill,
            value: Some(Value::Bool(f.overprint_fill)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintStroke,
            value: Some(Value::Bool(f.overprint_stroke)),
        },
        PropertyEntry {
            path: PropertyPath::FrameRotationAngle,
            value: Some(Value::Length(Some(decompose_angle(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleX,
            value: Some(Value::Length(Some(decompose_scale_x(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleY,
            value: Some(Value::Length(Some(decompose_scale_y(f.item_transform)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameFlipH,
            value: Some(Value::Bool(decompose_flip_h(f.item_transform))),
        },
        // W3.A0 — read-side mirror of the W0.3
        // `FrameFlipV` apply arm.
        PropertyEntry {
            path: PropertyPath::FrameFlipV,
            value: Some(Value::Bool(decompose_flip_v(f.item_transform))),
        },
    ];
    // W3.A0 — image-bearing rectangles surface the
    // inner `<Image>` transform so the content
    // grabber's `ImageContentTransform` apply arm
    // has a read counterpart. Gated on
    // `has_image_element` (a plain colour swatch has
    // no inner image to grab); `None` ⇒ the legacy
    // "stretch to bounds" frame with no parsed inner
    // matrix.
    //
    // R1 — read on every rectangle, as it is written on
    // every one: a graphic frame with no image yet reads
    // `None` (no inner transform), the value the setter
    // takes to clear one.
    entries.push(PropertyEntry {
        path: PropertyPath::ImageContentTransform,
        value: Some(Value::Transform(f.image_item_transform)),
    });
    entries.push(content_rotation_entry(f.image_item_transform));
    // Engine ADR 1003 — the page of a placed PDF.
    entries.push(PropertyEntry {
        path: PropertyPath::FramePdfPage,
        value: Some(Value::Length(
            f.placed_pdf
                .as_ref()
                .and_then(|p| p.page_number)
                .map(|n| n as f32),
        )),
    });
    // PN-254 — Invert, written on a rectangle since
    // W0.3 and read only on a text frame.
    entries.push(PropertyEntry {
        path: PropertyPath::TextWrapInvert,
        value: Some(Value::Bool(
            f.text_wrap.and_then(|t| t.invert).unwrap_or(false),
        )),
    });
    entries.push(frame_path_entry(
        &f.anchors,
        &f.subpath_starts,
        &f.subpath_open,
        false,
    ));
    entries.extend(item_text_entries(spread, raw));
    // W0.4 — transparency effects (gap 18).
    entries.extend(effect_property_entries(
        f.effects.as_ref(),
        f.blend_mode.as_deref(),
    ));
    // Engine ADR 1008 — the effect stacks.
    entries.extend(effect_stack_entries(f));
    // Engine ADR 1043 — the appearance.
    entries.push(crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FrameAppearance,
        value: Some(paged_mutate::appearance_wire::appearance_value(f)),
    });
    entries.extend(target_property_entries(
        Some(f.fill_transparency.as_ref()),
        f.stroke_transparency.as_ref(),
        Some(f.content_transparency.as_ref()),
        f.drop_shadow.as_ref(),
    ));
    // W0.3 — per-corner option + radius.
    entries.extend(corner_entries(&f.corners));
    entries
}

/// The entries of a Group read ([`CanvasModel::element_properties`]).
pub(super) fn group_entries(
    spread: &paged_model::Spread,
    gi: usize,
    raw: &str,
) -> Vec<PropertyEntry> {
    let g = &spread.groups[gi];
    let bounds = group_union_aabb(spread, gi).unwrap_or(paged_model::Bounds {
        top: 0.0,
        left: 0.0,
        bottom: 0.0,
        right: 0.0,
    });
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                bounds.top,
                bounds.left,
                bounds.bottom,
                bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(g.item_transform)),
        },
        // C-63 — the group's own transparency: the
        // values `group_pass` composites the members
        // with, as one object. Paired with the Group
        // write arms; the group's `drop_shadow` is
        // NOT here because nothing paints it (the
        // bracket opens for it and emits no shadow)
        // and it has no write arm either.
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(g.transparency.opacity)),
        },
        PropertyEntry {
            path: PropertyPath::FrameBlendMode,
            value: Some(Value::Text(
                g.transparency.blend_mode.clone().unwrap_or_default(),
            )),
        },
        // R-10 — how the members composite.
        PropertyEntry {
            path: PropertyPath::GroupIsolateBlending,
            value: Some(Value::Bool(g.transparency.isolate_blending)),
        },
        PropertyEntry {
            path: PropertyPath::GroupKnockout,
            value: Some(Value::Bool(g.transparency.knockout_group)),
        },
        // Engine ADR 1010 — a clip group.
        PropertyEntry {
            path: PropertyPath::GroupClip,
            value: Some(Value::Bool(g.clip)),
        },
        // Engine ADR 1042 — its vector effects.
        PropertyEntry {
            path: PropertyPath::GroupEffectStack,
            value: Some(Value::EffectStack {
                entries: g
                    .effect_stack
                    .iter()
                    .map(paged_mutate::operation::EffectEntrySpec::from_model)
                    .collect(),
                prev: None,
            }),
        },
    ];
    // C-18 / E-1 — a `<Group>` carries the corner
    // vocabulary on disk (37 corpus groups do, 11
    // with `RoundedCorner`) and now has write arms,
    // so the read half is here to pair with them.
    // The value is STORED, not rendered: a group has
    // no outline of its own. See
    // `paged_model::Group::corner_radius`.
    entries.extend(corner_entries(&g.corners));
    // R1 — the decomposed rows of the group's own
    // stored transform, which their setters
    // recompose, and its name.
    entries.extend(transform_decompose_entries(g.item_transform));
    // Engine ADR 1397 — the group's own text wrap.
    entries.extend(text_wrap_entries(g.text_wrap));
    entries.extend(item_text_entries(spread, raw));
    entries
}

/// The entries of an Instance read ([`CanvasModel::element_properties`]).
pub(super) fn instance_entries(f: &paged_model::SymbolInstance) -> Vec<PropertyEntry> {
    let b = f.bounds;
    let o = &f.overrides;
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([b.top, b.left, b.bottom, b.right])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(Some(f.item_transform))),
        },
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(o.opacity)),
        },
        PropertyEntry {
            path: PropertyPath::FrameBlendMode,
            value: Some(Value::Text(o.blend_mode.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::ElementVisible,
            value: Some(Value::Bool(f.visible)),
        },
        PropertyEntry {
            path: PropertyPath::ElementLocked,
            value: Some(Value::Bool(f.locked)),
        },
        PropertyEntry {
            path: PropertyPath::SymbolInstanceTint,
            value: Some(Value::Lengths(
                o.tint
                    .map(|t| vec![t.color[0], t.color[1], t.color[2], t.amount])
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::SymbolInstanceNineSlice,
            value: Some(Value::Lengths(
                f.nine_slice
                    .map(|n| vec![n.left, n.top, n.right, n.bottom])
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::SymbolInstanceSymbol,
            value: Some(Value::Text(f.symbol.clone())),
        },
    ];
    entries.extend(transform_decompose_entries(Some(f.item_transform)));
    entries
}

/// The entries of a Polygon read ([`CanvasModel::element_properties`]).
pub(super) fn polygon_entries(
    p: &paged_model::Polygon,
    spread: &paged_model::Spread,
    raw: &str,
) -> Vec<PropertyEntry> {
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                p.bounds.top,
                p.bounds.left,
                p.bounds.bottom,
                p.bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(p.item_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillColor,
            value: Some(Value::ColorRef(p.fill_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillTint,
            value: Some(Value::Length(p.fill_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeColor,
            value: Some(Value::ColorRef(p.stroke_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeWeight,
            value: Some(Value::Length(p.stroke_weight)),
        },
        // Engine ADR 1006 — the rule the outline fills by.
        PropertyEntry {
            path: PropertyPath::FrameFillRule,
            value: Some(Value::Text(p.fill_rule.as_str().into())),
        },
        // Engine ADR 1047 — the live polygon's side
        // count: `None` for a path that is not one.
        PropertyEntry {
            path: PropertyPath::FrameShapeSides,
            value: Some(Value::Length(
                paged_model::live_shape::live_polygon(p).map(|s| s.sides as f32),
            )),
        },
        // Engine ADR 1037 — the placed picture's filter stack.
        PropertyEntry {
            path: PropertyPath::FrameImageAdjustments,
            value: Some(Value::ImageAdjustments(p.image_adjustments.clone())),
        },
        // Engine ADR 1007 — how a gradient stroke maps.
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeMode,
            value: Some(Value::Text(p.gradient_stroke_mode.as_str().into())),
        },
        // Engine ADR 1048 — the gradient mesh or freeform gradient.
        PropertyEntry {
            path: PropertyPath::FrameFillMesh,
            value: Some(Value::FillMesh(
                p.fill_mesh
                    .as_deref()
                    .map(paged_mutate::MeshFillSpec::from_model),
            )),
        },
        // Engine ADR 1041 — the frame's placement of a pattern paint.
        PropertyEntry {
            path: PropertyPath::FramePatternTransform,
            value: Some(Value::Transform(p.pattern_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(p.opacity)),
        },
        // C-83b — the gradient axis is WRITABLE on this kind
        // (`find_gradient_field_mut`) and exported; it was
        // not readable, so a panel or a plugin could set an
        // angle it could never show (the InDesign round
        // trip found it on a Polygon).
        PropertyEntry {
            path: PropertyPath::FrameGradientFillAngle,
            value: Some(Value::Length(p.gradient_fill_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillLength,
            value: Some(Value::Length(p.gradient_fill_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillStart,
            value: Some(Value::Lengths(
                p.gradient_fill_start
                    .map(|p| p.to_vec())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeAngle,
            value: Some(Value::Length(p.gradient_stroke_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeLength,
            value: Some(Value::Length(p.gradient_stroke_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeType,
            value: Some(Value::Text(p.stroke_type.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeJoin,
            value: Some(Value::Text(p.end_join.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeMiterLimit,
            value: Some(Value::Length(p.miter_limit)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeAlignment,
            value: Some(Value::Text(p.stroke_alignment.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapColor,
            value: Some(Value::ColorRef(p.stroke_gap_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapTint,
            value: Some(Value::Length(p.stroke_gap_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeDashArray,
            value: Some(Value::Lengths(p.stroke_dash.clone())),
        },
        // C-62 — a pen path's cap and line ends, read
        // with the GraphicLine's spelling (`None` and
        // an out-of-vocabulary `Other` both read "").
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndCap,
            value: Some(Value::Text(p.end_cap.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Some(Value::Text(arrowhead_text(p.start_arrow))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Some(Value::Text(arrowhead_text(p.end_arrow))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeStartOfficeHead,
            value: Some(Value::Text(office_head_text(p.start_office_head))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndOfficeHead,
            value: Some(Value::Text(office_head_text(p.end_office_head))),
        },
        PropertyEntry {
            path: PropertyPath::AppliedObjectStyle,
            value: Some(Value::Text(
                p.applied_object_style.clone().unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::ItemLayer,
            value: Some(Value::Text(p.item_layer.clone().unwrap_or_default())),
        },
        // C-25 — both overprints were writable and
        // unread. Same one-sided debt as the Oval
        // paint set above, two rows wide.
        PropertyEntry {
            path: PropertyPath::FrameOverprintFill,
            value: Some(Value::Bool(p.overprint_fill)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintStroke,
            value: Some(Value::Bool(p.overprint_stroke)),
        },
    ];
    // C-63 — the effects inventory. A polygon has
    // carried the `effects` bag since Q-04 and the
    // renderer paints it; the write arms reach it
    // now, so the read half is here to pair with
    // them. The object-level blend mode (C-20) rides
    // the same builder, as it does for a rectangle.
    entries.push(gradient_feather_entry(p.effects.as_ref()));
    entries.extend(effect_property_entries(
        p.effects.as_ref(),
        p.blend_mode.as_deref(),
    ));
    // Engine ADR 1008 — the effect stacks.
    entries.extend(effect_stack_entries(p));
    // Engine ADR 1043 — the appearance.
    entries.push(crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FrameAppearance,
        value: Some(paged_mutate::appearance_wire::appearance_value(p)),
    });
    entries.extend(target_property_entries(
        Some(p.fill_transparency.as_ref()),
        p.stroke_transparency.as_ref(),
        Some(p.content_transparency.as_ref()),
        p.drop_shadow.as_ref(),
    ));
    // B-23 / E-1 — the polygon corner slots the
    // kernel has applied since B-23 finally have a
    // read half, so an editor panel has something to
    // bind to. All four are stored and mutable; only
    // slot 0 drives geometry (uniformly, at every
    // straight-line corner) — see
    // `paged_model::Polygon::corners`.
    // v66 — the image-content transform is writable on
    // ovals and polygons too; image-bearing ones read it.
    // R1 — read on every polygon, as written.
    entries.push(PropertyEntry {
        path: PropertyPath::ImageContentTransform,
        value: Some(Value::Transform(p.image_item_transform)),
    });
    entries.push(content_rotation_entry(p.image_item_transform));
    entries.extend(fitting_entries(p.frame_fitting.as_ref()));
    // Engine ADR 1003 — the page of a placed PDF.
    entries.push(PropertyEntry {
        path: PropertyPath::FramePdfPage,
        value: Some(Value::Length(
            p.placed_pdf
                .as_ref()
                .and_then(|p| p.page_number)
                .map(|n| n as f32),
        )),
    });
    entries.extend(corner_entries(&p.corners));
    // R1 — the rows a polygon's write arms had and its
    // descriptor did not.
    entries.push(PropertyEntry {
        path: PropertyPath::FrameNonprinting,
        value: Some(Value::Bool(p.nonprinting)),
    });
    entries.extend(text_wrap_entries(p.text_wrap));
    entries.extend(drop_shadow_entries(p.drop_shadow.as_ref()));
    entries.extend(transform_decompose_entries(p.item_transform));
    entries.extend(visible_locked_entries(p.visible, p.locked));
    entries.push(frame_path_entry(
        &p.anchors,
        &p.subpath_starts,
        &p.subpath_open,
        false,
    ));
    entries.extend(item_text_entries(spread, raw));
    // Engine ADR 1047 — a live polygon's star inset
    // (`None` for a path that is not one, which takes
    // only `None` back).
    entries.push(PropertyEntry {
        path: PropertyPath::FrameShapeStarInset,
        value: Some(Value::Length(
            paged_model::live_shape::live_polygon(p).map(|s| s.star_inset),
        )),
    });
    // Engine ADR 1096 — a live preset, its handles and
    // its adjust values (`""` for a path that is not one).
    let (preset, adjusts) = preset_entries(p);
    entries.push(PropertyEntry {
        path: PropertyPath::FrameShapePreset,
        value: Some(Value::Text(preset)),
    });
    entries.push(PropertyEntry {
        path: PropertyPath::FrameShapePresetAdjust,
        value: Some(Value::Text(adjusts)),
    });
    entries
}

/// The entries of a GraphicLine read ([`CanvasModel::element_properties`]).
pub(super) fn graphic_line_entries(
    l: &paged_model::GraphicLine,
    spread: &paged_model::Spread,
    raw: &str,
) -> Vec<PropertyEntry> {
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                l.bounds.top,
                l.bounds.left,
                l.bounds.bottom,
                l.bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(l.item_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeColor,
            value: Some(Value::ColorRef(l.stroke_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeWeight,
            value: Some(Value::Length(l.stroke_weight)),
        },
        // Engine ADR 1006 — the rule the outline fills by.
        PropertyEntry {
            path: PropertyPath::FrameFillRule,
            value: Some(Value::Text(l.fill_rule.as_str().into())),
        },
        // Engine ADR 1007 — how a gradient stroke maps.
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeMode,
            value: Some(Value::Text(l.gradient_stroke_mode.as_str().into())),
        },
        // Engine ADR 1041 — the line's placement of a pattern stroke.
        PropertyEntry {
            path: PropertyPath::FramePatternTransform,
            value: Some(Value::Transform(l.pattern_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeType,
            value: Some(Value::Text(l.stroke_type.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeJoin,
            value: Some(Value::Text(l.end_join.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeMiterLimit,
            value: Some(Value::Length(l.miter_limit)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapColor,
            value: Some(Value::ColorRef(l.stroke_gap_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapTint,
            value: Some(Value::Length(l.stroke_gap_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeDashArray,
            value: Some(Value::Lengths(l.stroke_dash.clone())),
        },
        // v43 — line ends. `None` reads as "" (the
        // same cleared spelling the mutation takes);
        // an out-of-vocabulary `Other` also reads ""
        // (its source token was discarded at parse).
        PropertyEntry {
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Some(Value::Text(arrowhead_text(l.start_arrow))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndArrowhead,
            value: Some(Value::Text(arrowhead_text(l.end_arrow))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeStartOfficeHead,
            value: Some(Value::Text(office_head_text(l.start_office_head))),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndOfficeHead,
            value: Some(Value::Text(office_head_text(l.end_office_head))),
        },
        // C-62 — the line's cap (read only on a
        // rectangle before).
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndCap,
            value: Some(Value::Text(l.end_cap.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::AppliedObjectStyle,
            value: Some(Value::Text(
                l.applied_object_style.clone().unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::ItemLayer,
            value: Some(Value::Text(l.item_layer.clone().unwrap_or_default())),
        },
        // C-25 — writable and unread. Only the
        // STROKE overprint: a line has no fill, so
        // `overprint_fill` is absent from the model
        // and its absence here is correct, not a
        // second gap.
        PropertyEntry {
            path: PropertyPath::FrameOverprintStroke,
            value: Some(Value::Bool(l.overprint_stroke)),
        },
    ];
    // C-18 / E-1 — stored + mutable, never rendered
    // on an open stroke-only contour. See
    // `paged_model::GraphicLine::corner_radius`.
    entries.extend(corner_entries(&l.corners));
    // ADR 132 — a line's effects are written and drawn
    // (cast from its stroke band) now, so they read
    // too — and, since R-10, its object opacity and
    // blend mode and its stroke target.
    entries.extend(effect_property_entries(
        l.effects.as_ref(),
        l.blend_mode.as_deref(),
    ));
    entries.push(PropertyEntry {
        path: PropertyPath::FrameOpacity,
        value: Some(Value::Length(l.opacity)),
    });
    entries.extend(target_property_entries(
        None,
        l.stroke_transparency.as_ref(),
        None,
        l.drop_shadow.as_ref(),
    ));
    // R1 — the rows a line's write arms had and its
    // descriptor did not.
    entries.push(PropertyEntry {
        path: PropertyPath::FrameNonprinting,
        value: Some(Value::Bool(l.nonprinting)),
    });
    entries.extend(text_wrap_entries(l.text_wrap));
    entries.extend(drop_shadow_entries(l.drop_shadow.as_ref()));
    entries.extend(transform_decompose_entries(l.item_transform));
    entries.extend(visible_locked_entries(l.visible, l.locked));
    entries.push(frame_path_entry(
        &l.anchors,
        &l.subpath_starts,
        &l.subpath_open,
        true,
    ));
    entries.extend(item_text_entries(spread, raw));
    entries
}

/// The entries of an Oval read ([`CanvasModel::element_properties`]).
pub(super) fn oval_entries(
    o: &paged_model::Oval,
    spread: &paged_model::Spread,
    raw: &str,
) -> Vec<PropertyEntry> {
    // R1 (PN-261, PAR-5) — `FrameBounds` is read now:
    // `set_property` has written an oval's bounds
    // since the oval bounds arm (`oval_bounds.rs`),
    // and Align, the Transform panel and every script
    // read an item's place through this row.
    // C-25 — the paint set. Every row below has an
    // `NodeId::Oval` write arm in `set_property`
    // (verified arm by arm, including the
    // multi-kind `|` patterns), so adding the read
    // half PAIRS them rather than creating the
    // opposite asymmetry. The debt was one-sided:
    // the kernel accepted all thirteen and the
    // descriptor surfaced none, so the editor's
    // Attributes and Stroke panels — which already
    // bind these exact paths — had nothing to show
    // for an ellipse.
    //
    // `FrameStrokeAlignment` joined with C-24: the
    // ellipse outline has been offset by it since
    // W1.5, and the write arm now reaches the kind.
    let mut entries = vec![
        PropertyEntry {
            path: PropertyPath::FrameBounds,
            value: Some(Value::Bounds([
                o.bounds.top,
                o.bounds.left,
                o.bounds.bottom,
                o.bounds.right,
            ])),
        },
        PropertyEntry {
            path: PropertyPath::FrameTransform,
            value: Some(Value::Transform(o.item_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillColor,
            value: Some(Value::ColorRef(o.fill_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameFillTint,
            value: Some(Value::Length(o.fill_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeColor,
            value: Some(Value::ColorRef(o.stroke_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeWeight,
            value: Some(Value::Length(o.stroke_weight)),
        },
        // Engine ADR 1006 — the rule the outline fills by.
        PropertyEntry {
            path: PropertyPath::FrameFillRule,
            value: Some(Value::Text(o.fill_rule.as_str().into())),
        },
        // Engine ADR 1047 — the live pie (0 and 360
        // for the whole ellipse).
        PropertyEntry {
            path: PropertyPath::FrameShapePieStart,
            value: Some(Value::Length(Some(paged_model::live_shape::pie_start(o)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameShapePieEnd,
            value: Some(Value::Length(Some(paged_model::live_shape::pie_end(o)))),
        },
        // Engine ADR 1037 — the placed picture's filter stack.
        PropertyEntry {
            path: PropertyPath::FrameImageAdjustments,
            value: Some(Value::ImageAdjustments(o.image_adjustments.clone())),
        },
        // Engine ADR 1007 — how a gradient stroke maps.
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeMode,
            value: Some(Value::Text(o.gradient_stroke_mode.as_str().into())),
        },
        // Engine ADR 1048 — the gradient mesh or freeform gradient.
        PropertyEntry {
            path: PropertyPath::FrameFillMesh,
            value: Some(Value::FillMesh(
                o.fill_mesh
                    .as_deref()
                    .map(paged_mutate::MeshFillSpec::from_model),
            )),
        },
        // Engine ADR 1041 — the frame's placement of a pattern paint.
        PropertyEntry {
            path: PropertyPath::FramePatternTransform,
            value: Some(Value::Transform(o.pattern_transform)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeType,
            value: Some(Value::Text(o.stroke_type.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeAlignment,
            value: Some(Value::Text(o.stroke_alignment.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapColor,
            value: Some(Value::ColorRef(o.stroke_gap_color.clone())),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeGapTint,
            value: Some(Value::Length(o.stroke_gap_tint)),
        },
        PropertyEntry {
            path: PropertyPath::FrameStrokeDashArray,
            value: Some(Value::Lengths(o.stroke_dash.clone())),
        },
        // C-62 — the cap on a dashed outline's dashes.
        PropertyEntry {
            path: PropertyPath::FrameStrokeEndCap,
            value: Some(Value::Text(o.end_cap.clone().unwrap_or_default())),
        },
        PropertyEntry {
            path: PropertyPath::FrameOpacity,
            value: Some(Value::Length(o.opacity)),
        },
        // C-83b — the gradient axis is WRITABLE on this kind
        // (`find_gradient_field_mut`) and exported; it was
        // not readable, so a panel or a plugin could set an
        // angle it could never show (the InDesign round
        // trip found it on a Polygon).
        PropertyEntry {
            path: PropertyPath::FrameGradientFillAngle,
            value: Some(Value::Length(o.gradient_fill_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillLength,
            value: Some(Value::Length(o.gradient_fill_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientFillStart,
            value: Some(Value::Lengths(
                o.gradient_fill_start
                    .map(|p| p.to_vec())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeAngle,
            value: Some(Value::Length(o.gradient_stroke_angle)),
        },
        PropertyEntry {
            path: PropertyPath::FrameGradientStrokeLength,
            value: Some(Value::Length(o.gradient_stroke_length)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintFill,
            value: Some(Value::Bool(o.overprint_fill)),
        },
        PropertyEntry {
            path: PropertyPath::FrameOverprintStroke,
            value: Some(Value::Bool(o.overprint_stroke)),
        },
        PropertyEntry {
            path: PropertyPath::AppliedObjectStyle,
            value: Some(Value::Text(
                o.applied_object_style.clone().unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::ItemLayer,
            value: Some(Value::Text(o.item_layer.clone().unwrap_or_default())),
        },
    ];
    // C-63 — the effects inventory. Every one of
    // these has had a `NodeId::Oval` write arm since
    // W0.4 and none was readable, so an ellipse's
    // glow could be set and never shown. The blend
    // mode row (C-25) moves into the shared builder.
    entries.push(gradient_feather_entry(o.effects.as_ref()));
    entries.extend(effect_property_entries(
        o.effects.as_ref(),
        o.blend_mode.as_deref(),
    ));
    // Engine ADR 1008 — the effect stacks.
    entries.extend(effect_stack_entries(o));
    // Engine ADR 1043 — the appearance.
    entries.push(crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FrameAppearance,
        value: Some(paged_mutate::appearance_wire::appearance_value(o)),
    });
    entries.extend(target_property_entries(
        Some(o.fill_transparency.as_ref()),
        o.stroke_transparency.as_ref(),
        Some(o.content_transparency.as_ref()),
        o.drop_shadow.as_ref(),
    ));
    // Stored + mutable, never rendered — an ellipse
    // has no corner. See
    // `paged_model::Oval::corner_radius`.
    // v66 — the image-content transform is writable on
    // ovals and polygons too; image-bearing ones read it.
    // R1 — read on every oval, as written.
    entries.push(PropertyEntry {
        path: PropertyPath::ImageContentTransform,
        value: Some(Value::Transform(o.image_item_transform)),
    });
    entries.push(content_rotation_entry(o.image_item_transform));
    entries.extend(fitting_entries(o.frame_fitting.as_ref()));
    // Engine ADR 1003 — the page of a placed PDF.
    entries.push(PropertyEntry {
        path: PropertyPath::FramePdfPage,
        value: Some(Value::Length(
            o.placed_pdf
                .as_ref()
                .and_then(|p| p.page_number)
                .map(|n| n as f32),
        )),
    });
    entries.extend(corner_entries(&o.corners));
    // R1 — the rows an oval's write arms had and its
    // descriptor did not: Nonprinting (PN-259), the
    // text wrap (PN-255), the drop shadow, the
    // decomposed transform, Visible / Locked, Name.
    entries.push(PropertyEntry {
        path: PropertyPath::FrameNonprinting,
        value: Some(Value::Bool(o.nonprinting)),
    });
    entries.extend(text_wrap_entries(o.text_wrap));
    entries.extend(drop_shadow_entries(o.drop_shadow.as_ref()));
    entries.extend(transform_decompose_entries(o.item_transform));
    entries.extend(visible_locked_entries(o.visible, o.locked));
    entries.extend(item_text_entries(spread, raw));
    entries
}

/// Engine ADR 1393 — the placed picture's turn, read as its transform
/// decomposes (`imageContentRotationAngle`); none for a picture with no
/// transform of its own.
fn content_rotation_entry(m: Option<[f32; 6]>) -> PropertyEntry {
    PropertyEntry {
        path: PropertyPath::ImageContentRotationAngle,
        value: Some(Value::Length(m.map(|m| decompose_angle(Some(m))))),
    }
}

/// Engine ADR 1398 — an oval's or a polygon's fitting rule: its type,
/// alignment and auto-fit, as a rectangle reads them.
fn fitting_entries(ff: Option<&paged_model::FrameFittingOption>) -> [PropertyEntry; 3] {
    let text = |v: Option<&String>| Some(Value::Text(v.cloned().unwrap_or_default()));
    [
        PropertyEntry {
            path: PropertyPath::FrameFittingType,
            value: text(ff.and_then(|f| f.fitting_on_empty_frame.as_ref())),
        },
        PropertyEntry {
            path: PropertyPath::FrameFittingReferencePoint,
            value: text(ff.and_then(|f| f.reference_point.as_ref())),
        },
        PropertyEntry {
            path: PropertyPath::FrameAutoFit,
            value: Some(Value::Bool(ff.and_then(|f| f.auto_fit).unwrap_or(false))),
        },
    ]
}
