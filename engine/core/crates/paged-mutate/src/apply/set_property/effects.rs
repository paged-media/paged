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

//! `SetProperty` — object effects: the shadows, glows, bevel, satin and the three feathers.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- Editor-ops — Gradient Feather (whole-struct) ---------
        // Lines carry no fill, so the effect is meaningless there
        // (falls through to UnsupportedProperty).
        (
            NodeId::TextFrame(_) | NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_),
            PropertyPath::FrameGradientFeather,
        ) => {
            let new_spec = expect_gradient_feather(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects
                .gradient_feather
                .as_ref()
                .map(GradientFeatherSpec::from_parse);
            effects.gradient_feather = new_spec.map(|s| s.to_parse());
            (
                Value::GradientFeather(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — drop-shadow per-field ----
        // Six fields on `frame.drop_shadow`. Each materialises a
        // default DropShadowSetting if the prior was `None`, then
        // mutates the named field. Every shape kind is wired (a
        // Group falls through to UnsupportedProperty).
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDropShadowMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.mode.clone();
            ds.mode = if new_val.is_empty() {
                "Drop".to_string()
            } else {
                new_val.clone()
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
            PropertyPath::FrameDropShadowXOffset,
        ) => {
            let new_val = expect_length(path, value)?.unwrap_or(0.0);
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.x_offset;
            ds.x_offset = new_val;
            (
                Value::Length(Some(prev)),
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
            PropertyPath::FrameDropShadowYOffset,
        ) => {
            let new_val = expect_length(path, value)?.unwrap_or(0.0);
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.y_offset;
            ds.y_offset = new_val;
            (
                Value::Length(Some(prev)),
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
            PropertyPath::FrameDropShadowSize,
        ) => {
            let new_val = expect_length(path, value)?.unwrap_or(0.0);
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.size;
            ds.size = new_val;
            (
                Value::Length(Some(prev)),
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
            PropertyPath::FrameDropShadowOpacity,
        ) => {
            let new_val = expect_length(path, value)?.unwrap_or(100.0);
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.opacity_pct;
            ds.opacity_pct = new_val;
            (
                Value::Length(Some(prev)),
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
            PropertyPath::FrameDropShadowColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = ds.effect_color.clone();
            ds.effect_color = new_color;
            (
                Value::ColorRef(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- SDK Phase 5 (v1 sweep) — drop-shadow toggle ---------
        // Every shape carries `drop_shadow: Option<...>`.
        // Toggle semantics: true → default DropShadowSetting when
        // prior was None (preserves existing custom shadow);
        // false → clear.
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDropShadow,
        ) => {
            let new_val = expect_bool(path, value)?;
            let slot = find_drop_shadow_slot_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = slot.is_some();
            *slot = if new_val {
                slot.clone().or_else(|| Some(default_drop_shadow()))
            } else {
                None
            };
            (
                Value::Bool(prev),
                InvalidationHint {
                    frame_style: vec![node.clone()],
                    ..Default::default()
                },
            )
        }
        // ---- W0.4 — transparency effects (gap 18) ----------------
        // Per-field + per-effect-toggle editors for the non-DropShadow
        // effect blocks parsed onto `effects: Option<FrameEffects>`.
        // Each per-field arm materialises the effect block (and the
        // parent bag) with its InDesign-preset default if absent, then
        // mutates the named field. Each `*Enabled` toggle materialises
        // (true) / clears (false) the whole `Option<…Params>` — the
        // presence of the block is the enabled bit (the parser drops it
        // when `Applied="false"`), so this mirrors `FrameDropShadow`.
        // All paint-only → `frame_style`. Wired on TextFrame /
        // Rectangle / Oval / Polygon / GraphicLine (the kinds
        // `find_frame_effects_mut` reaches — C-63 added Polygon, ADR 132
        // the line, whose effects are cast by its stroke's outline band);
        // a Group falls through to UnsupportedProperty.

        // -- Inner shadow ------------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerShadowEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.inner_shadow.is_some();
            effects.inner_shadow = if new_val {
                effects
                    .inner_shadow
                    .take()
                    .or_else(|| Some(default_inner_shadow()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerShadowBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_inner_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.blend_mode.take();
            e.blend_mode = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerShadowColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let e = find_inner_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.effect_color.take();
            e.effect_color = new_color;
            (Value::ColorRef(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerShadowOpacity
            | PropertyPath::FrameInnerShadowAngle
            | PropertyPath::FrameInnerShadowDistance
            | PropertyPath::FrameInnerShadowSize
            | PropertyPath::FrameInnerShadowChoke
            | PropertyPath::FrameInnerShadowNoise,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_inner_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameInnerShadowOpacity => &mut e.opacity_pct,
                PropertyPath::FrameInnerShadowAngle => &mut e.angle_deg,
                PropertyPath::FrameInnerShadowDistance => &mut e.distance,
                PropertyPath::FrameInnerShadowSize => &mut e.size,
                PropertyPath::FrameInnerShadowChoke => &mut e.choke_pct,
                _ => &mut e.noise_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Outer glow --------------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameOuterGlowEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.outer_glow.is_some();
            effects.outer_glow = if new_val {
                effects
                    .outer_glow
                    .take()
                    .or_else(|| Some(default_outer_glow()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameOuterGlowBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_outer_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.blend_mode.take();
            e.blend_mode = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameOuterGlowColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let e = find_outer_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.effect_color.take();
            e.effect_color = new_color;
            (Value::ColorRef(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameOuterGlowOpacity
            | PropertyPath::FrameOuterGlowSpread
            | PropertyPath::FrameOuterGlowSize
            | PropertyPath::FrameOuterGlowNoise,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_outer_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameOuterGlowOpacity => &mut e.opacity_pct,
                PropertyPath::FrameOuterGlowSpread => &mut e.spread_pct,
                PropertyPath::FrameOuterGlowSize => &mut e.size,
                _ => &mut e.noise_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Inner glow --------------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerGlowEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.inner_glow.is_some();
            effects.inner_glow = if new_val {
                effects
                    .inner_glow
                    .take()
                    .or_else(|| Some(default_inner_glow()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerGlowBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_inner_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.blend_mode.take();
            e.blend_mode = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerGlowColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let e = find_inner_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.effect_color.take();
            e.effect_color = new_color;
            (Value::ColorRef(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerGlowSource,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_inner_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.source.take();
            e.source = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameInnerGlowOpacity
            | PropertyPath::FrameInnerGlowChoke
            | PropertyPath::FrameInnerGlowSize
            | PropertyPath::FrameInnerGlowNoise,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_inner_glow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameInnerGlowOpacity => &mut e.opacity_pct,
                PropertyPath::FrameInnerGlowChoke => &mut e.choke_pct,
                PropertyPath::FrameInnerGlowSize => &mut e.size,
                _ => &mut e.noise_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Bevel / emboss ----------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameBevelEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.bevel.is_some();
            effects.bevel = if new_val {
                effects.bevel.take().or_else(|| Some(default_bevel()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameBevelStyle
            | PropertyPath::FrameBevelTechnique
            | PropertyPath::FrameBevelDirection,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_bevel_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameBevelStyle => &mut e.style,
                PropertyPath::FrameBevelTechnique => &mut e.technique,
                _ => &mut e.direction,
            };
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
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameBevelHighlightColor | PropertyPath::FrameBevelShadowColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let e = find_bevel_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameBevelHighlightColor => &mut e.highlight_color,
                _ => &mut e.shadow_color,
            };
            let prev = slot.take();
            *slot = new_color;
            (Value::ColorRef(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameBevelDepth
            | PropertyPath::FrameBevelSize
            | PropertyPath::FrameBevelSoften
            | PropertyPath::FrameBevelAngle
            | PropertyPath::FrameBevelAltitude
            | PropertyPath::FrameBevelHighlightOpacity
            | PropertyPath::FrameBevelShadowOpacity,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_bevel_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameBevelDepth => &mut e.depth_pct,
                PropertyPath::FrameBevelSize => &mut e.size,
                PropertyPath::FrameBevelSoften => &mut e.soften,
                PropertyPath::FrameBevelAngle => &mut e.angle_deg,
                PropertyPath::FrameBevelAltitude => &mut e.altitude_deg,
                PropertyPath::FrameBevelHighlightOpacity => &mut e.highlight_opacity_pct,
                _ => &mut e.shadow_opacity_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Satin -------------------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameSatinEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.satin.is_some();
            effects.satin = if new_val {
                effects.satin.take().or_else(|| Some(default_satin()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameSatinBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_satin_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.blend_mode.take();
            e.blend_mode = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameSatinColor,
        ) => {
            let new_color = expect_color_ref(path, value)?;
            let e = find_satin_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.effect_color.take();
            e.effect_color = new_color;
            (Value::ColorRef(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameSatinInvert,
        ) => {
            // The type is checked before the block is reached, so a
            // refused value materialises nothing.
            expect_flag(path, value)?;
            let e = find_satin_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = replace_flag(&mut e.invert, path, value)?;
            (prev, frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameSatinOpacity
            | PropertyPath::FrameSatinAngle
            | PropertyPath::FrameSatinDistance
            | PropertyPath::FrameSatinSize,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_satin_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameSatinOpacity => &mut e.opacity_pct,
                PropertyPath::FrameSatinAngle => &mut e.angle_deg,
                PropertyPath::FrameSatinDistance => &mut e.distance,
                _ => &mut e.size,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Feather (basic) ---------------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFeatherEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.feather.is_some();
            effects.feather = if new_val {
                effects.feather.take().or_else(|| Some(default_feather()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFeatherCornerType,
        ) => {
            let new_val = expect_text(path, value)?;
            let e = find_feather_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = e.corner_type.take();
            e.corner_type = if new_val.is_empty() {
                None
            } else {
                Some(new_val)
            };
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameFeatherWidth
            | PropertyPath::FrameFeatherNoise
            | PropertyPath::FrameFeatherChoke,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_feather_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameFeatherWidth => &mut e.width,
                PropertyPath::FrameFeatherNoise => &mut e.noise_pct,
                _ => &mut e.choke_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }

        // -- Directional feather -----------------------------------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDirectionalFeatherEnabled,
        ) => {
            let new_val = expect_bool(path, value)?;
            let effects = find_frame_effects_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = effects.directional_feather.is_some();
            effects.directional_feather = if new_val {
                effects
                    .directional_feather
                    .take()
                    .or_else(|| Some(default_directional_feather()))
            } else {
                None
            };
            (Value::Bool(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDirectionalFeatherLeftWidth
            | PropertyPath::FrameDirectionalFeatherRightWidth
            | PropertyPath::FrameDirectionalFeatherTopWidth
            | PropertyPath::FrameDirectionalFeatherBottomWidth
            | PropertyPath::FrameDirectionalFeatherAngle
            | PropertyPath::FrameDirectionalFeatherNoise
            | PropertyPath::FrameDirectionalFeatherChoke,
        ) => {
            let new_val = expect_length(path, value)?;
            let e = find_directional_feather_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::FrameDirectionalFeatherLeftWidth => &mut e.left_width,
                PropertyPath::FrameDirectionalFeatherRightWidth => &mut e.right_width,
                PropertyPath::FrameDirectionalFeatherTopWidth => &mut e.top_width,
                PropertyPath::FrameDirectionalFeatherBottomWidth => &mut e.bottom_width,
                PropertyPath::FrameDirectionalFeatherAngle => &mut e.angle_deg,
                PropertyPath::FrameDirectionalFeatherNoise => &mut e.noise_pct,
                _ => &mut e.choke_pct,
            };
            let prev = *slot;
            *slot = new_val;
            (Value::Length(prev), frame_style_hint(node))
        }
        // ---- R-11 — the drop shadow's remaining attributes ----------
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDropShadowBlendMode,
        ) => {
            let new_val = expect_text(path, value)?;
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev =
                std::mem::replace(&mut ds.blend_mode, (!new_val.is_empty()).then_some(new_val));
            (
                Value::Text(prev.unwrap_or_default()),
                frame_style_hint(node),
            )
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDropShadowSpread | PropertyPath::FrameDropShadowNoise,
        ) => {
            let new_val = expect_length(path, value)?;
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = if path == PropertyPath::FrameDropShadowSpread {
                &mut ds.spread_pct
            } else {
                &mut ds.noise_pct
            };
            let prev = std::mem::replace(slot, new_val);
            (Value::Length(prev), frame_style_hint(node))
        }
        (
            NodeId::TextFrame(_)
            | NodeId::Rectangle(_)
            | NodeId::Oval(_)
            | NodeId::Polygon(_)
            | NodeId::GraphicLine(_),
            PropertyPath::FrameDropShadowKnockedOut | PropertyPath::FrameDropShadowUseGlobalLight,
        ) => {
            let new_val = expect_bool(path, value)?;
            let ds = find_drop_shadow_mut(doc, node)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let (slot, default) = if path == PropertyPath::FrameDropShadowKnockedOut {
                (&mut ds.knocked_out, true)
            } else {
                (&mut ds.use_global_light, false)
            };
            // InDesign's default is stored as "unset", so an undo that
            // writes it back restores the slot exactly.
            let prev =
                std::mem::replace(slot, (new_val != default).then_some(new_val)).unwrap_or(default);
            (Value::Bool(prev), frame_style_hint(node))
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
