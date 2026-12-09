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

//! The entries an element property read is assembled from.

/// W1.20 (groups v2) — the spread-space axis-aligned bounding box of
/// every leaf reachable from `group_idx` (descending through nested
/// groups), each leaf's `[bounds × effective item_transform]` oriented
/// box folded in. `None` when the group is empty / unresolvable. Used
/// by the Group read-side descriptor so the layers/tree panel can show
/// a group's extent and the inspector can pivot scale/rotate gestures.
pub(super) fn group_union_aabb(
    spread: &paged_model::Spread,
    group_idx: usize,
) -> Option<paged_model::Bounds> {
    use paged_model::{Bounds, FrameRef};
    fn leaf_box(spread: &paged_model::Spread, r: FrameRef) -> Option<Bounds> {
        let (bounds, it) = match r {
            FrameRef::TextFrame(i) => spread
                .text_frames
                .get(i)
                .map(|f| (f.bounds, f.item_transform)),
            FrameRef::Rectangle(i) => spread
                .rectangles
                .get(i)
                .map(|f| (f.bounds, f.item_transform)),
            FrameRef::Oval(i) => spread.ovals.get(i).map(|f| (f.bounds, f.item_transform)),
            FrameRef::GraphicLine(i) => spread
                .graphic_lines
                .get(i)
                .map(|f| (f.bounds, f.item_transform)),
            FrameRef::Polygon(i) => spread.polygons.get(i).map(|f| (f.bounds, f.item_transform)),
            FrameRef::Instance(i) => spread
                .instances
                .get(i)
                .map(|f| (f.bounds, Some(f.item_transform))),
            FrameRef::Group(_) => None,
        }?;
        // `transform_bbox` returns the axis-aligned bbox of the
        // oriented (bounds × item_transform) box in spread space.
        Some(crate::hit::transform_bbox(bounds, it))
    }
    fn walk(spread: &paged_model::Spread, gi: usize, acc: &mut Option<Bounds>) {
        let Some(group) = spread.groups.get(gi) else {
            return;
        };
        // Engine ADR 1010: a clip group shows only what lies inside its
        // clipping path, so the path is its extent (Illustrator's too).
        let clip = group.clip_member();
        let members: &[FrameRef] = match &clip {
            Some(c) => std::slice::from_ref(c),
            None => &group.members,
        };
        for m in members {
            match *m {
                FrameRef::Group(child) => walk(spread, child, acc),
                leaf => {
                    if let Some(b) = leaf_box(spread, leaf) {
                        *acc = Some(match acc.take() {
                            Some(a) => Bounds {
                                left: a.left.min(b.left),
                                top: a.top.min(b.top),
                                right: a.right.max(b.right),
                                bottom: a.bottom.max(b.bottom),
                            },
                            None => b,
                        });
                    }
                }
            }
        }
    }
    let mut acc: Option<Bounds> = None;
    walk(spread, group_idx, &mut acc);
    acc
}

// ---- W0.3 — read-side enum→IDML-string mirrors + transform
// decompose. The mutate layer owns the write-side `*_as_idml`
// (private there); the inspector needs the same canonical strings so
// the snapshot round-trips through `apply`. ----------------------

pub(super) fn vertical_justification_idml(v: paged_model::VerticalJustification) -> &'static str {
    use paged_model::VerticalJustification as V;
    match v {
        V::Top => "TopAlign",
        V::Center => "CenterAlign",
        V::Bottom => "BottomAlign",
        V::Justify => "JustifyAlign",
    }
}

pub(super) fn auto_sizing_idml(v: paged_model::AutoSizingType) -> &'static str {
    use paged_model::AutoSizingType as A;
    match v {
        A::Off => "Off",
        A::HeightOnly => "HeightOnly",
        A::WidthOnly => "WidthOnly",
        A::HeightAndWidth => "HeightAndWidth",
        A::HeightAndWidthProportionally => "HeightAndWidthProportionally",
    }
}

pub(super) fn first_baseline_idml(v: paged_model::FirstBaselineOffset) -> &'static str {
    use paged_model::FirstBaselineOffset as F;
    match v {
        F::AscentOffset => "AscentOffset",
        F::CapHeight => "CapHeight",
        F::XHeight => "XHeight",
        F::EmBoxHeight => "EmBoxHeight",
        F::LeadingOffset => "LeadingOffset",
        F::FixedHeight => "FixedHeight",
    }
}

fn corner_option_idml(v: paged_model::CornerOption) -> &'static str {
    use paged_model::CornerOption as C;
    match v {
        C::None => "None",
        C::Rounded => "RoundedCorner",
        C::Inverse => "InverseRoundedCorner",
        C::Inset => "InsetCorner",
        C::Bevel => "BeveledCorner",
        C::Fancy => "FancyCorner",
    }
}

/// A line end as the `frame.stroke*Arrowhead` paths spell it: `None` reads
/// `""` (the cleared spelling the mutation takes), and so does an
/// out-of-vocabulary `Other`, whose source token was discarded at parse.
pub(super) fn arrowhead_text(end: paged_model::ArrowheadType) -> String {
    match end {
        paged_model::ArrowheadType::None => String::new(),
        t => t.as_idml().to_string(),
    }
}

/// E-1 — the eight per-corner read rows, in IDML `corners[4]` order
/// `[top_left, top_right, bottom_right, bottom_left]`.
///
/// One builder shared by every page-item arm so a kind can never expose a
/// partial or differently-ordered corner set. Read and write stay PAIRED
/// by construction: `paged_mutate`'s `find_corners_mut` accepts exactly
/// the six kinds that call this, so every row here has a write arm behind
/// it (the C-17 lesson — a property that reads but rejects the write is
/// worse than one that does neither).
///
/// An option reads as `""` when the slot carries no override, which is
/// the same spelling the mutation takes to CLEAR it — so a panel can
/// round-trip a cleared corner without a special case.
pub(super) fn corner_entries(
    corners: &[paged_model::CornerSpec; 4],
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath, Value};
    const SLOTS: [(PropertyPath, PropertyPath); 4] = [
        (
            PropertyPath::FrameCornerOptionTopLeft,
            PropertyPath::FrameCornerRadiusTopLeft,
        ),
        (
            PropertyPath::FrameCornerOptionTopRight,
            PropertyPath::FrameCornerRadiusTopRight,
        ),
        (
            PropertyPath::FrameCornerOptionBottomRight,
            PropertyPath::FrameCornerRadiusBottomRight,
        ),
        (
            PropertyPath::FrameCornerOptionBottomLeft,
            PropertyPath::FrameCornerRadiusBottomLeft,
        ),
    ];
    let mut out = Vec::with_capacity(8);
    for (i, (opt_path, rad_path)) in SLOTS.iter().enumerate() {
        out.push(PropertyEntry {
            path: *opt_path,
            value: Some(Value::Text(
                corners[i]
                    .option
                    .map(corner_option_idml)
                    .unwrap_or_default()
                    .to_string(),
            )),
        });
        out.push(PropertyEntry {
            path: *rad_path,
            value: Some(Value::Length(corners[i].radius)),
        });
    }
    out
}

// R1 — the read halves every page-item kind shares with the text frame's
// and the rectangle's descriptor, in the same shapes, for the kinds that
// had their write arms and not these rows (an oval, a polygon, a line, a
// group). Each builder spells its rows exactly as the text frame arm does.

/// The text-wrap rows: mode, offsets, contour type and inside edges, and
/// Invert.
pub(super) fn text_wrap_entries(
    tw: Option<paged_model::TextWrap>,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath, Value};
    vec![
        PropertyEntry {
            path: PropertyPath::FrameTextWrapMode,
            value: Some(Value::Text(
                tw.map(|t| t.mode.as_idml().to_string()).unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapOffsets,
            value: Some(Value::Bounds(tw.map(|t| t.offsets).unwrap_or([0.0; 4]))),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourType,
            value: Some(Value::Text(
                tw.and_then(|t| t.contour_type)
                    .map(|c| c.as_idml().to_string())
                    .unwrap_or_default(),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameTextWrapContourIncludeInside,
            value: Some(Value::Bool(
                tw.and_then(|t| t.include_inside_edges).unwrap_or(false),
            )),
        },
        PropertyEntry {
            path: PropertyPath::TextWrapInvert,
            value: Some(Value::Bool(tw.and_then(|t| t.invert).unwrap_or(false))),
        },
    ]
}

/// The whole-object drop shadow rows (the on/off switch and its six
/// settings), read off the item's `drop_shadow`.
pub(super) fn drop_shadow_entries(
    ds: Option<&paged_model::DropShadowSetting>,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath, Value};
    vec![
        PropertyEntry {
            path: PropertyPath::FrameDropShadow,
            value: Some(Value::Bool(ds.is_some())),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowMode,
            value: Some(Value::Text(
                ds.map(|s| s.mode.clone())
                    .unwrap_or_else(|| "Drop".to_string()),
            )),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowXOffset,
            value: Some(Value::Length(ds.map(|s| s.x_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowYOffset,
            value: Some(Value::Length(ds.map(|s| s.y_offset))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowSize,
            value: Some(Value::Length(ds.map(|s| s.size))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowOpacity,
            value: Some(Value::Length(ds.map(|s| s.opacity_pct))),
        },
        PropertyEntry {
            path: PropertyPath::FrameDropShadowColor,
            value: Some(Value::ColorRef(ds.and_then(|s| s.effect_color.clone()))),
        },
    ]
}

/// The decomposed transform rows (rotation, scale, both flips) of the
/// matrix the `FrameRotationAngle` … `FrameFlipV` writes recompose.
pub(super) fn transform_decompose_entries(
    m: Option<[f32; 6]>,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath, Value};
    vec![
        PropertyEntry {
            path: PropertyPath::FrameRotationAngle,
            value: Some(Value::Length(Some(decompose_angle(m)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleX,
            value: Some(Value::Length(Some(decompose_scale_x(m)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameScaleY,
            value: Some(Value::Length(Some(decompose_scale_y(m)))),
        },
        PropertyEntry {
            path: PropertyPath::FrameFlipH,
            value: Some(Value::Bool(decompose_flip_h(m))),
        },
        PropertyEntry {
            path: PropertyPath::FrameFlipV,
            value: Some(Value::Bool(decompose_flip_v(m))),
        },
    ]
}

/// The element-level `Visible` / `Locked` rows.
pub(super) fn visible_locked_entries(
    visible: bool,
    locked: bool,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath, Value};
    vec![
        PropertyEntry {
            path: PropertyPath::ElementVisible,
            value: Some(Value::Bool(visible)),
        },
        PropertyEntry {
            path: PropertyPath::ElementLocked,
            value: Some(Value::Bool(locked)),
        },
    ]
}

/// The whole-path row (`FramePath`), in the shape its setter takes: the
/// anchors, the subpath starts and, per contour, whether it is open
/// (engine ADR 1372; a contour the table has no entry for is closed). A
/// box-drawn item has no anchors.
pub(super) fn frame_path_entry(
    anchors: &[paged_model::PathAnchor],
    subpath_starts: &[usize],
    subpath_open: &[bool],
    // A contour the model leaves unstated is closed, a line's open: as the
    // renderer draws them (engine ADR 1372).
    open_by_default: bool,
) -> crate::channel::PropertyEntry {
    let contours = subpath_starts.len().max(1);
    let open = (0..contours)
        .map(|i| subpath_open.get(i).copied().unwrap_or(open_by_default))
        .collect();
    crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FramePath,
        value: Some(paged_mutate::Value::FramePath {
            anchors: anchors
                .iter()
                .map(paged_mutate::operation::PathAnchorSpec::from_parse)
                .collect(),
            subpath_starts: subpath_starts.to_vec(),
            subpath_open: Some(open),
        }),
    }
}

/// The item's `Name` (`Spread::item_names`; "" when it has none).
pub(super) fn item_name_entry(
    spread: &paged_model::Spread,
    raw: &str,
) -> crate::channel::PropertyEntry {
    crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::ItemName,
        value: Some(paged_mutate::Value::Text(
            spread.item_names.get(raw).cloned().unwrap_or_default(),
        )),
    }
}

pub(super) fn decompose_angle(m: Option<[f32; 6]>) -> f32 {
    paged_mutate::operation::decompose_transform(m).angle_deg
}

pub(super) fn decompose_scale_x(m: Option<[f32; 6]>) -> f32 {
    paged_mutate::operation::decompose_transform(m).scale_x
}

pub(super) fn decompose_scale_y(m: Option<[f32; 6]>) -> f32 {
    paged_mutate::operation::decompose_transform(m).scale_y
}

pub(super) fn decompose_flip_h(m: Option<[f32; 6]>) -> bool {
    paged_mutate::operation::decompose_transform(m).flip_h
}

pub(super) fn decompose_flip_v(m: Option<[f32; 6]>) -> bool {
    paged_mutate::operation::decompose_transform(m).flip_v
}

/// The whole-struct gradient-feather row (`FrameGradientFeather`), for
/// the kinds whose descriptor does not already spell it inline. `None`
/// when the item carries no gradient feather — the same value the
/// mutation takes to clear one.
pub(super) fn gradient_feather_entry(
    effects: Option<&paged_model::FrameEffects>,
) -> crate::channel::PropertyEntry {
    crate::channel::PropertyEntry {
        path: paged_mutate::PropertyPath::FrameGradientFeather,
        value: Some(paged_mutate::Value::GradientFeather(
            effects
                .and_then(|e| e.gradient_feather.as_ref())
                .map(paged_mutate::operation::GradientFeatherSpec::from_parse),
        )),
    }
}

/// Engine ADR 1008 — the four effect-stack rows of an effect-bearing
/// item: each target's stack as the user sees it.
pub(super) fn effect_stack_entries(
    item: &dyn paged_model::effect_stack::EffectBearing,
) -> Vec<crate::channel::PropertyEntry> {
    use paged_model::effect_stack::EffectTarget as T;
    use paged_mutate::PropertyPath as P;
    [
        (P::FrameEffectStack, T::Object),
        (P::FrameFillEffectStack, T::Fill),
        (P::FrameStrokeEffectStack, T::Stroke),
        (P::FrameContentEffectStack, T::Content),
    ]
    .into_iter()
    .map(|(path, target)| crate::channel::PropertyEntry {
        path,
        value: Some(paged_mutate::operation::effect_stack_value(item, target)),
    })
    .collect()
}

/// W0.4 — read-side mirror of the transparency-effect per-field paths
/// (gap 18). Emits one `PropertyEntry` per effect field, sourcing each
/// from the parsed `effects: Option<FrameEffects>` block (a `None`
/// effect surfaces the field's "empty" value: `false` for the
/// `*Enabled` toggle, `Length(None)` / `ColorRef(None)` / `Text("")`
/// for the rest). Shared by the TextFrame, Rectangle, Oval and Polygon
/// property blocks so the inventory stays in lockstep across kinds —
/// exactly the kinds `paged_mutate`'s `find_frame_effects_mut` writes
/// (C-63). The
/// object-level `frame.blendMode` path reads the page item's own
/// `blend_mode` slot (the `<BlendingSetting>` Opacity half is already
/// surfaced as `FrameOpacity`).
pub(super) fn effect_property_entries(
    effects: Option<&paged_model::FrameEffects>,
    blend_mode: Option<&str>,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath as P, Value as V};
    let inner_shadow = effects.and_then(|e| e.inner_shadow.as_ref());
    let outer_glow = effects.and_then(|e| e.outer_glow.as_ref());
    let inner_glow = effects.and_then(|e| e.inner_glow.as_ref());
    let bevel = effects.and_then(|e| e.bevel.as_ref());
    let satin = effects.and_then(|e| e.satin.as_ref());
    let feather = effects.and_then(|e| e.feather.as_ref());
    let dfeather = effects.and_then(|e| e.directional_feather.as_ref());
    let entry = |path, value| PropertyEntry {
        path,
        value: Some(value),
    };
    let txt = |s: Option<&String>| V::Text(s.cloned().unwrap_or_default());
    let col = |s: Option<&String>| V::ColorRef(s.cloned());
    vec![
        // Inner shadow.
        entry(P::FrameInnerShadowEnabled, V::Bool(inner_shadow.is_some())),
        entry(
            P::FrameInnerShadowBlendMode,
            txt(inner_shadow.and_then(|e| e.blend_mode.as_ref())),
        ),
        entry(
            P::FrameInnerShadowColor,
            col(inner_shadow.and_then(|e| e.effect_color.as_ref())),
        ),
        entry(
            P::FrameInnerShadowOpacity,
            V::Length(inner_shadow.and_then(|e| e.opacity_pct)),
        ),
        entry(
            P::FrameInnerShadowAngle,
            V::Length(inner_shadow.and_then(|e| e.angle_deg)),
        ),
        entry(
            P::FrameInnerShadowDistance,
            V::Length(inner_shadow.and_then(|e| e.distance)),
        ),
        entry(
            P::FrameInnerShadowSize,
            V::Length(inner_shadow.and_then(|e| e.size)),
        ),
        entry(
            P::FrameInnerShadowChoke,
            V::Length(inner_shadow.and_then(|e| e.choke_pct)),
        ),
        entry(
            P::FrameInnerShadowNoise,
            V::Length(inner_shadow.and_then(|e| e.noise_pct)),
        ),
        // Outer glow.
        entry(P::FrameOuterGlowEnabled, V::Bool(outer_glow.is_some())),
        entry(
            P::FrameOuterGlowBlendMode,
            txt(outer_glow.and_then(|e| e.blend_mode.as_ref())),
        ),
        entry(
            P::FrameOuterGlowColor,
            col(outer_glow.and_then(|e| e.effect_color.as_ref())),
        ),
        entry(
            P::FrameOuterGlowOpacity,
            V::Length(outer_glow.and_then(|e| e.opacity_pct)),
        ),
        entry(
            P::FrameOuterGlowSpread,
            V::Length(outer_glow.and_then(|e| e.spread_pct)),
        ),
        entry(
            P::FrameOuterGlowSize,
            V::Length(outer_glow.and_then(|e| e.size)),
        ),
        entry(
            P::FrameOuterGlowNoise,
            V::Length(outer_glow.and_then(|e| e.noise_pct)),
        ),
        // Inner glow.
        entry(P::FrameInnerGlowEnabled, V::Bool(inner_glow.is_some())),
        entry(
            P::FrameInnerGlowBlendMode,
            txt(inner_glow.and_then(|e| e.blend_mode.as_ref())),
        ),
        entry(
            P::FrameInnerGlowColor,
            col(inner_glow.and_then(|e| e.effect_color.as_ref())),
        ),
        entry(
            P::FrameInnerGlowOpacity,
            V::Length(inner_glow.and_then(|e| e.opacity_pct)),
        ),
        entry(
            P::FrameInnerGlowChoke,
            V::Length(inner_glow.and_then(|e| e.choke_pct)),
        ),
        entry(
            P::FrameInnerGlowSize,
            V::Length(inner_glow.and_then(|e| e.size)),
        ),
        entry(
            P::FrameInnerGlowSource,
            txt(inner_glow.and_then(|e| e.source.as_ref())),
        ),
        entry(
            P::FrameInnerGlowNoise,
            V::Length(inner_glow.and_then(|e| e.noise_pct)),
        ),
        // Bevel / emboss.
        entry(P::FrameBevelEnabled, V::Bool(bevel.is_some())),
        entry(
            P::FrameBevelStyle,
            txt(bevel.and_then(|e| e.style.as_ref())),
        ),
        entry(
            P::FrameBevelTechnique,
            txt(bevel.and_then(|e| e.technique.as_ref())),
        ),
        entry(
            P::FrameBevelDepth,
            V::Length(bevel.and_then(|e| e.depth_pct)),
        ),
        entry(
            P::FrameBevelDirection,
            txt(bevel.and_then(|e| e.direction.as_ref())),
        ),
        entry(P::FrameBevelSize, V::Length(bevel.and_then(|e| e.size))),
        entry(P::FrameBevelSoften, V::Length(bevel.and_then(|e| e.soften))),
        entry(
            P::FrameBevelAngle,
            V::Length(bevel.and_then(|e| e.angle_deg)),
        ),
        entry(
            P::FrameBevelAltitude,
            V::Length(bevel.and_then(|e| e.altitude_deg)),
        ),
        entry(
            P::FrameBevelHighlightColor,
            col(bevel.and_then(|e| e.highlight_color.as_ref())),
        ),
        entry(
            P::FrameBevelShadowColor,
            col(bevel.and_then(|e| e.shadow_color.as_ref())),
        ),
        entry(
            P::FrameBevelHighlightOpacity,
            V::Length(bevel.and_then(|e| e.highlight_opacity_pct)),
        ),
        entry(
            P::FrameBevelShadowOpacity,
            V::Length(bevel.and_then(|e| e.shadow_opacity_pct)),
        ),
        // Satin.
        entry(P::FrameSatinEnabled, V::Bool(satin.is_some())),
        entry(
            P::FrameSatinBlendMode,
            txt(satin.and_then(|e| e.blend_mode.as_ref())),
        ),
        entry(
            P::FrameSatinColor,
            col(satin.and_then(|e| e.effect_color.as_ref())),
        ),
        entry(
            P::FrameSatinOpacity,
            V::Length(satin.and_then(|e| e.opacity_pct)),
        ),
        entry(
            P::FrameSatinAngle,
            V::Length(satin.and_then(|e| e.angle_deg)),
        ),
        entry(
            P::FrameSatinDistance,
            V::Length(satin.and_then(|e| e.distance)),
        ),
        entry(P::FrameSatinSize, V::Length(satin.and_then(|e| e.size))),
        entry(
            P::FrameSatinInvert,
            V::Bool(satin.and_then(|e| e.invert).unwrap_or(false)),
        ),
        // Feather (basic).
        entry(P::FrameFeatherEnabled, V::Bool(feather.is_some())),
        entry(
            P::FrameFeatherWidth,
            V::Length(feather.and_then(|e| e.width)),
        ),
        entry(
            P::FrameFeatherCornerType,
            txt(feather.and_then(|e| e.corner_type.as_ref())),
        ),
        entry(
            P::FrameFeatherNoise,
            V::Length(feather.and_then(|e| e.noise_pct)),
        ),
        entry(
            P::FrameFeatherChoke,
            V::Length(feather.and_then(|e| e.choke_pct)),
        ),
        // Directional feather.
        entry(
            P::FrameDirectionalFeatherEnabled,
            V::Bool(dfeather.is_some()),
        ),
        entry(
            P::FrameDirectionalFeatherLeftWidth,
            V::Length(dfeather.and_then(|e| e.left_width)),
        ),
        entry(
            P::FrameDirectionalFeatherRightWidth,
            V::Length(dfeather.and_then(|e| e.right_width)),
        ),
        entry(
            P::FrameDirectionalFeatherTopWidth,
            V::Length(dfeather.and_then(|e| e.top_width)),
        ),
        entry(
            P::FrameDirectionalFeatherBottomWidth,
            V::Length(dfeather.and_then(|e| e.bottom_width)),
        ),
        entry(
            P::FrameDirectionalFeatherAngle,
            V::Length(dfeather.and_then(|e| e.angle_deg)),
        ),
        entry(
            P::FrameDirectionalFeatherNoise,
            V::Length(dfeather.and_then(|e| e.noise_pct)),
        ),
        entry(
            P::FrameDirectionalFeatherChoke,
            V::Length(dfeather.and_then(|e| e.choke_pct)),
        ),
        // Object-level transparency blend mode.
        entry(
            P::FrameBlendMode,
            V::Text(blend_mode.unwrap_or_default().to_string()),
        ),
    ]
}

/// R-10 / R-11 — the read half of the per-target transparency paths and
/// the drop shadow's remaining attributes. `fill` / `content` are `None`
/// on a kind that has no such target (a line), which then answers no row
/// for it; a target that IS there but unset reads 100 % / `""`.
pub(super) fn target_property_entries(
    fill: Option<Option<&paged_model::TargetTransparency>>,
    stroke: Option<&paged_model::TargetTransparency>,
    content: Option<Option<&paged_model::TargetTransparency>>,
    drop_shadow: Option<&paged_model::DropShadowSetting>,
) -> Vec<crate::channel::PropertyEntry> {
    use crate::channel::PropertyEntry;
    use paged_mutate::{PropertyPath as P, Value as V};
    let entry = |path, value| PropertyEntry {
        path,
        value: Some(value),
    };
    let mut out = Vec::new();
    let mut target = |t: Option<&paged_model::TargetTransparency>, opacity: P, blend: P| {
        out.push(entry(opacity, V::Length(t.and_then(|t| t.opacity))));
        out.push(entry(
            blend,
            V::Text(t.and_then(|t| t.blend_mode.clone()).unwrap_or_default()),
        ));
    };
    if let Some(t) = fill {
        target(t, P::FrameFillOpacity, P::FrameFillBlendMode);
    }
    target(stroke, P::FrameStrokeOpacity, P::FrameStrokeBlendMode);
    if let Some(t) = content {
        target(t, P::FrameContentOpacity, P::FrameContentBlendMode);
    }
    out.extend([
        entry(
            P::FrameDropShadowBlendMode,
            V::Text(
                drop_shadow
                    .and_then(|d| d.blend_mode.clone())
                    .unwrap_or_default(),
            ),
        ),
        entry(
            P::FrameDropShadowSpread,
            V::Length(drop_shadow.and_then(|d| d.spread_pct)),
        ),
        entry(
            P::FrameDropShadowNoise,
            V::Length(drop_shadow.and_then(|d| d.noise_pct)),
        ),
        entry(
            P::FrameDropShadowKnockedOut,
            V::Bool(drop_shadow.and_then(|d| d.knocked_out).unwrap_or(true)),
        ),
        entry(
            P::FrameDropShadowUseGlobalLight,
            V::Bool(
                drop_shadow
                    .and_then(|d| d.use_global_light)
                    .unwrap_or(false),
            ),
        ),
    ]);
    out
}

/// Engine ADR 1093, amendment 2 — an Office line end as its read (`""`
/// for none).
pub(super) fn office_head_text(h: Option<paged_model::OfficeLineEnd>) -> String {
    h.map(|h| serde_json::to_string(&h).unwrap_or_default())
        .unwrap_or_default()
}

/// Engine ADR 1096 — a polygon's live preset as the reads give it: the
/// preset with its adjust handles (own coordinates), and every adjust value
/// of its program; both `""` when the path is no live preset.
pub(super) fn preset_entries(p: &paged_model::Polygon) -> (String, String) {
    preset_reads(paged_preset_geom::model::live_preset(p))
}

/// A live preset (or none) as the two reads.
pub(super) fn preset_reads(
    live: Option<&paged_model::live_shape::PresetShape>,
) -> (String, String) {
    use paged_preset_geom::model as pm;
    let Some(preset) = live else {
        return (String::new(), String::new());
    };
    let mut v = serde_json::to_value(preset).unwrap_or_default();
    let handles: Vec<serde_json::Value> = pm::handles(preset)
        .into_iter()
        .map(
            |h| serde_json::json!({ "x": h.pos.0, "y": h.pos.1, "polar": h.polar, "refs": h.refs }),
        )
        .collect();
    v["handles"] = serde_json::Value::Array(handles);
    (
        v.to_string(),
        serde_json::to_string(&pm::adjusts_resolved(preset)).unwrap_or_default(),
    )
}
