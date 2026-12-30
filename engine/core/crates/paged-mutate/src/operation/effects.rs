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

//! Payloads of the effects: the gradient feather, the effect stack and its entries, the opacity mask.

use super::*;

/// Editor-ops — wire mirror of `paged_model::GradientFeatherStop`
/// (the AST type predates `PartialEq`/`Tsify`; the mirror keeps the
/// op wire-shaped, the `PathAnchorSpec` precedent).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientFeatherStopSpec {
    #[serde(default)]
    pub stop_color: Option<String>,
    pub location_pct: f32,
    pub alpha_pct: f32,
    #[serde(default)]
    pub midpoint_pct: f32,
}

/// Editor-ops — wire mirror of `paged_model::GradientFeatherParams`.
/// Whole-struct authoring (kind + axis + stop LIST change together;
/// `Value` has no generic list form, so the drop-shadow per-field
/// shape doesn't fit). The renderer already draws this effect; only
/// authoring was missing. `stop_color` round-trips faithfully but the
/// rasterizer currently consumes `alpha_pct` only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientFeatherSpec {
    /// `"Linear"` or `"Radial"`.
    #[serde(default)]
    pub gradient_type: Option<String>,
    #[serde(default)]
    pub start_point: Option<[f32; 2]>,
    #[serde(default)]
    pub end_point: Option<[f32; 2]>,
    #[serde(default)]
    pub angle_deg: Option<f32>,
    #[serde(default)]
    pub stops: Vec<GradientFeatherStopSpec>,
}

impl GradientFeatherSpec {
    pub fn from_parse(p: &paged_model::GradientFeatherParams) -> Self {
        Self {
            gradient_type: p.gradient_type.clone(),
            start_point: p.start_point.map(|(x, y)| [x, y]),
            end_point: p.end_point.map(|(x, y)| [x, y]),
            angle_deg: p.angle_deg,
            stops: p
                .stops
                .iter()
                .map(|s| GradientFeatherStopSpec {
                    stop_color: s.stop_color.clone(),
                    location_pct: s.location_pct,
                    alpha_pct: s.alpha_pct,
                    midpoint_pct: s.midpoint_pct,
                })
                .collect(),
        }
    }
    pub fn to_parse(&self) -> paged_model::GradientFeatherParams {
        paged_model::GradientFeatherParams {
            gradient_type: self.gradient_type.clone(),
            start_point: self.start_point.map(|[x, y]| (x, y)),
            end_point: self.end_point.map(|[x, y]| (x, y)),
            angle_deg: self.angle_deg,
            stops: self
                .stops
                .iter()
                .map(|s| paged_model::GradientFeatherStop {
                    stop_color: s.stop_color.clone(),
                    location_pct: s.location_pct,
                    alpha_pct: s.alpha_pct,
                    midpoint_pct: s.midpoint_pct,
                })
                .collect(),
            ..Default::default()
        }
    }
}

/// Engine ADR 1008 — an effect kind on the stack: InDesign's nine, then
/// the stack-only ones, then (engine ADR 1042) the live vector effects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum EffectKind {
    DropShadow,
    InnerShadow,
    OuterGlow,
    InnerGlow,
    BevelEmboss,
    Satin,
    Feather,
    DirectionalFeather,
    GradientFeather,
    GaussianBlur,
    OutlineStroke,
    ColorOverlay,
    GradientOverlay,
    Reflection,
    SoftEdge,
    Noise,
    ColorAdjust,
    // Engine ADR 1099 — a layer style's raster pattern over the shape.
    PatternOverlay,
    // Engine ADR 1042 — the live vector effects.
    Roughen,
    ZigZag,
    PuckerBloat,
    Twist,
    Tweak,
    TransformCopies,
    FreeDistort,
    Warp,
    OffsetPath,
    OutlinePath,
    RoundCorners,
    Scribble,
    ConvertToShape,
    Pathfinder,
    // Envelope Distort (draw ADR 367): a Bézier patch mesh.
    Envelope,
    // Engine ADR 1053 — the stroke styles.
    WidthProfile,
    Brush,
}

impl EffectKind {
    pub const ALL: [EffectKind; 35] = [
        EffectKind::DropShadow,
        EffectKind::InnerShadow,
        EffectKind::OuterGlow,
        EffectKind::InnerGlow,
        EffectKind::BevelEmboss,
        EffectKind::Satin,
        EffectKind::Feather,
        EffectKind::DirectionalFeather,
        EffectKind::GradientFeather,
        EffectKind::GaussianBlur,
        EffectKind::OutlineStroke,
        EffectKind::ColorOverlay,
        EffectKind::GradientOverlay,
        EffectKind::Reflection,
        EffectKind::SoftEdge,
        EffectKind::Noise,
        EffectKind::ColorAdjust,
        EffectKind::PatternOverlay,
        EffectKind::Roughen,
        EffectKind::ZigZag,
        EffectKind::PuckerBloat,
        EffectKind::Twist,
        EffectKind::Tweak,
        EffectKind::TransformCopies,
        EffectKind::FreeDistort,
        EffectKind::Warp,
        EffectKind::OffsetPath,
        EffectKind::OutlinePath,
        EffectKind::RoundCorners,
        EffectKind::Scribble,
        EffectKind::ConvertToShape,
        EffectKind::Pathfinder,
        EffectKind::Envelope,
        EffectKind::WidthProfile,
        EffectKind::Brush,
    ];

    fn indesign(self) -> Option<paged_model::effect_stack::IndesignEffect> {
        use paged_model::effect_stack::IndesignEffect as I;
        Some(match self {
            EffectKind::DropShadow => I::DropShadow,
            EffectKind::InnerShadow => I::InnerShadow,
            EffectKind::OuterGlow => I::OuterGlow,
            EffectKind::InnerGlow => I::InnerGlow,
            EffectKind::BevelEmboss => I::BevelEmboss,
            EffectKind::Satin => I::Satin,
            EffectKind::Feather => I::Feather,
            EffectKind::DirectionalFeather => I::DirectionalFeather,
            EffectKind::GradientFeather => I::GradientFeather,
            _ => return None,
        })
    }

    /// The kind's serialised (camelCase) name.
    pub fn name(self) -> &'static str {
        match self {
            EffectKind::DropShadow => "dropShadow",
            EffectKind::InnerShadow => "innerShadow",
            EffectKind::OuterGlow => "outerGlow",
            EffectKind::InnerGlow => "innerGlow",
            EffectKind::BevelEmboss => "bevelEmboss",
            EffectKind::Satin => "satin",
            EffectKind::Feather => "feather",
            EffectKind::DirectionalFeather => "directionalFeather",
            EffectKind::GradientFeather => "gradientFeather",
            EffectKind::GaussianBlur => "gaussianBlur",
            EffectKind::OutlineStroke => "outlineStroke",
            EffectKind::ColorOverlay => "colorOverlay",
            EffectKind::GradientOverlay => "gradientOverlay",
            EffectKind::Reflection => "reflection",
            EffectKind::SoftEdge => "softEdge",
            EffectKind::Noise => "noise",
            EffectKind::ColorAdjust => "colorAdjust",
            EffectKind::PatternOverlay => "patternOverlay",
            EffectKind::Roughen => "roughen",
            EffectKind::ZigZag => "zigZag",
            EffectKind::PuckerBloat => "puckerBloat",
            EffectKind::Twist => "twist",
            EffectKind::Tweak => "tweak",
            EffectKind::TransformCopies => "transformCopies",
            EffectKind::FreeDistort => "freeDistort",
            EffectKind::Warp => "warp",
            EffectKind::OffsetPath => "offsetPath",
            EffectKind::OutlinePath => "outlinePath",
            EffectKind::RoundCorners => "roundCorners",
            EffectKind::Scribble => "scribble",
            EffectKind::ConvertToShape => "convertToShape",
            EffectKind::Pathfinder => "pathfinder",
            EffectKind::Envelope => "envelope",
            EffectKind::WidthProfile => "widthProfile",
            EffectKind::Brush => "brush",
        }
    }

    /// The kind a wire name stands for.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }
}

/// Engine ADR 1008 — one entry of an effect stack on the wire. Every
/// entry has `kind`, `enabled`, and — for a stack-only kind — `blendMode`
/// and `opacityPct`. The parameter fields are flat and optional; each
/// kind reads its own and an absent one takes the kind's default:
///
/// | kind | fields |
/// | --- | --- |
/// | `gaussianBlur` | `radiusPt` (σ, pt) |
/// | `outlineStroke` | `sizePt`, `position` (`Outside` / `Inside` / `Center`), `color` |
/// | `colorOverlay` | `color` |
/// | `gradientOverlay` | `gradient`, `angleDeg`, `reverse` |
/// | `reflection` | `distancePt`, `sizePct`, `startOpacityPct`, `endOpacityPct`, `blurPt` |
/// | `softEdge` | `sizePt` |
/// | `noise` | `amountPct`, `monochromatic` |
/// | `colorAdjust` | `brightness`, `contrast`, `saturation` (−100..100), `hueDeg` |
/// | `patternOverlay` | — (engine ADR 1099: a layer style's; its pattern stays on the model) |
///
/// Engine ADR 1099 — an entry drawn by the layer-style convention keeps
/// what this form cannot carry (the convention, a further instance's
/// parameters, a gradient overlay's or stroke's layer-style fill, a pattern
/// overlay's pattern) from the same occurrence of its kind on the stack it
/// replaces.
///
/// The live vector effects (engine ADR 1042) and their fields:
///
/// | kind | fields |
/// | --- | --- |
/// | `roughen` | `size`, `relative`, `detailPerInch`, `smooth`, `seed` |
/// | `zigZag` | `size`, `relative`, `ridges`, `smooth` |
/// | `puckerBloat` | `amountPct` (−200..200; positive bloats) |
/// | `twist` | `angleDeg` |
/// | `tweak` | `amountH`, `amountV`, `relative`, `anchors`, `inHandles`, `outHandles`, `seed` |
/// | `transformCopies` | `scaleHPct`, `scaleVPct`, `moveH`, `moveV`, `rotateDeg`, `reflectX`, `reflectY`, `copies`, `origin` |
/// | `freeDistort` | `corners` (four `[x, y]` in the box's unit square) |
/// | `warp` | `style`, `horizontal`, `bendPct`, `distortHPct`, `distortVPct` |
/// | `offsetPath` | `offset`, `join`, `miterLimit` |
/// | `outlinePath` | — (the item's own stroke) |
/// | `roundCorners` | `radius` |
/// | `scribble` | `angleDeg`, `pathOverlap`, `pathOverlapVariation`, `strokeWidth`, `curvinessPct`, `curvinessVariationPct`, `spacing`, `spacingVariation`, `seed` |
/// | `convertToShape` | `shape`, `relative`, `extraWidth`, `extraHeight`, `width`, `height`, `cornerRadius` |
/// | `pathfinder` | `op` (on a group's stack only) |
/// | `envelope` | `rows`, `columns`, `mesh` (the patches' control net, `(3·rows+1) × (3·columns+1)` `[x, y]` in the box's unit square, row-major) |
///
/// The stroke styles (engine ADR 1053), on a page item's object stack
/// only:
///
/// | kind | fields |
/// | --- | --- |
/// | `widthProfile` | `widthPoints` (`[t, width]`: arc-length fraction 0..1, width × the stroke weight) |
/// | `brush` | `brushType` (`art` / `scatter` / `pattern` / `bristle`), `artNodes` (`[x, y, inX, inY, outX, outY]` in the brush frame), `artStarts`, `artClosed`, `scalePct`, `spacingPct`, `scatterPct`, `rotateDeg`, `rotateVariationDeg`, `sizeMinPct`, `flipAlong`, `flipAcross`, `tileAspect`, `bristles`, `bristleThicknessPct`, `seed` |
///
/// InDesign's kinds carry no parameters here: theirs are the per-field
/// paths (`frameInnerShadowSize`, …), and the stack keeps them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct EffectEntrySpec {
    pub kind: EffectKind,
    #[serde(default = "spec_true")]
    pub enabled: bool,
    #[serde(default)]
    pub blend_mode: Option<String>,
    #[serde(default)]
    pub opacity_pct: Option<f32>,
    #[serde(default)]
    pub radius_pt: Option<f32>,
    #[serde(default)]
    pub size_pt: Option<f32>,
    #[serde(default)]
    pub position: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub gradient: Option<String>,
    #[serde(default)]
    pub angle_deg: Option<f32>,
    #[serde(default)]
    pub reverse: Option<bool>,
    #[serde(default)]
    pub distance_pt: Option<f32>,
    #[serde(default)]
    pub size_pct: Option<f32>,
    #[serde(default)]
    pub start_opacity_pct: Option<f32>,
    #[serde(default)]
    pub end_opacity_pct: Option<f32>,
    #[serde(default)]
    pub blur_pt: Option<f32>,
    #[serde(default)]
    pub amount_pct: Option<f32>,
    #[serde(default)]
    pub monochromatic: Option<bool>,
    #[serde(default)]
    pub brightness: Option<f32>,
    #[serde(default)]
    pub contrast: Option<f32>,
    #[serde(default)]
    pub saturation: Option<f32>,
    #[serde(default)]
    pub hue_deg: Option<f32>,
    // Engine ADR 1042 — the vector effects' parameters (see
    // `vector_effect_spec` for which kind reads which).
    #[serde(default)]
    pub size: Option<f32>,
    #[serde(default)]
    pub relative: Option<bool>,
    #[serde(default)]
    pub detail_per_inch: Option<f32>,
    #[serde(default)]
    pub smooth: Option<bool>,
    #[serde(default)]
    pub seed: Option<u32>,
    #[serde(default)]
    pub ridges: Option<u32>,
    #[serde(default)]
    pub amount_h: Option<f32>,
    #[serde(default)]
    pub amount_v: Option<f32>,
    #[serde(default)]
    pub anchors: Option<bool>,
    #[serde(default)]
    pub in_handles: Option<bool>,
    #[serde(default)]
    pub out_handles: Option<bool>,
    #[serde(default)]
    pub scale_h_pct: Option<f32>,
    #[serde(default)]
    pub scale_v_pct: Option<f32>,
    #[serde(default)]
    pub move_h: Option<f32>,
    #[serde(default)]
    pub move_v: Option<f32>,
    #[serde(default)]
    pub rotate_deg: Option<f32>,
    #[serde(default)]
    pub reflect_x: Option<bool>,
    #[serde(default)]
    pub reflect_y: Option<bool>,
    #[serde(default)]
    pub copies: Option<u32>,
    #[serde(default)]
    pub origin: Option<String>,
    #[serde(default)]
    pub corners: Option<Vec<[f32; 2]>>,
    #[serde(default)]
    pub style: Option<String>,
    #[serde(default)]
    pub horizontal: Option<bool>,
    #[serde(default)]
    pub bend_pct: Option<f32>,
    #[serde(default)]
    pub distort_h_pct: Option<f32>,
    #[serde(default)]
    pub distort_v_pct: Option<f32>,
    #[serde(default)]
    pub offset: Option<f32>,
    #[serde(default)]
    pub join: Option<String>,
    #[serde(default)]
    pub miter_limit: Option<f32>,
    #[serde(default)]
    pub radius: Option<f32>,
    #[serde(default)]
    pub path_overlap: Option<f32>,
    #[serde(default)]
    pub path_overlap_variation: Option<f32>,
    #[serde(default)]
    pub stroke_width: Option<f32>,
    #[serde(default)]
    pub curviness_pct: Option<f32>,
    #[serde(default)]
    pub curviness_variation_pct: Option<f32>,
    #[serde(default)]
    pub spacing: Option<f32>,
    #[serde(default)]
    pub spacing_variation: Option<f32>,
    #[serde(default)]
    pub shape: Option<String>,
    #[serde(default)]
    pub extra_width: Option<f32>,
    #[serde(default)]
    pub extra_height: Option<f32>,
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
    #[serde(default)]
    pub corner_radius: Option<f32>,
    #[serde(default)]
    pub op: Option<String>,
    // Engine ADR 1053 — the stroke styles' parameters.
    #[serde(default)]
    pub width_points: Option<Vec<[f32; 2]>>,
    #[serde(default)]
    pub brush_type: Option<String>,
    #[serde(default)]
    pub art_nodes: Option<Vec<[f32; 6]>>,
    #[serde(default)]
    pub art_starts: Option<Vec<u32>>,
    #[serde(default)]
    pub art_closed: Option<Vec<bool>>,
    #[serde(default)]
    pub scale_pct: Option<f32>,
    #[serde(default)]
    pub spacing_pct: Option<f32>,
    #[serde(default)]
    pub scatter_pct: Option<f32>,
    #[serde(default)]
    pub rotate_variation_deg: Option<f32>,
    #[serde(default)]
    pub size_min_pct: Option<f32>,
    #[serde(default)]
    pub flip_along: Option<bool>,
    #[serde(default)]
    pub flip_across: Option<bool>,
    #[serde(default)]
    pub tile_aspect: Option<f32>,
    #[serde(default)]
    pub bristles: Option<u32>,
    #[serde(default)]
    pub bristle_thickness_pct: Option<f32>,
    #[serde(default)]
    pub rows: Option<u32>,
    #[serde(default)]
    pub columns: Option<u32>,
    #[serde(default)]
    pub mesh: Option<Vec<[f32; 2]>>,
}

/// Engine ADR 1008 — the wire value of a target's effect stack as the
/// user sees it: the stored stack, or the canonical one its slots say.
pub fn effect_stack_value(
    item: &dyn paged_model::effect_stack::EffectBearing,
    target: paged_model::effect_stack::EffectTarget,
) -> Value {
    Value::EffectStack {
        entries: item
            .effect_slots(target)
            .resolved()
            .iter()
            .map(EffectEntrySpec::from_model)
            .collect(),
        prev: None,
    }
}

fn spec_true() -> bool {
    true
}

impl EffectEntrySpec {
    /// A bare entry of `kind`, enabled, every parameter at its default.
    pub fn new(kind: EffectKind) -> Self {
        Self {
            kind,
            enabled: true,
            blend_mode: None,
            opacity_pct: None,
            radius_pt: None,
            size_pt: None,
            position: None,
            color: None,
            gradient: None,
            angle_deg: None,
            reverse: None,
            distance_pt: None,
            size_pct: None,
            start_opacity_pct: None,
            end_opacity_pct: None,
            blur_pt: None,
            amount_pct: None,
            monochromatic: None,
            brightness: None,
            contrast: None,
            saturation: None,
            hue_deg: None,
            size: None,
            relative: None,
            detail_per_inch: None,
            smooth: None,
            seed: None,
            ridges: None,
            amount_h: None,
            amount_v: None,
            anchors: None,
            in_handles: None,
            out_handles: None,
            scale_h_pct: None,
            scale_v_pct: None,
            move_h: None,
            move_v: None,
            rotate_deg: None,
            reflect_x: None,
            reflect_y: None,
            copies: None,
            origin: None,
            corners: None,
            style: None,
            horizontal: None,
            bend_pct: None,
            distort_h_pct: None,
            distort_v_pct: None,
            offset: None,
            join: None,
            miter_limit: None,
            radius: None,
            path_overlap: None,
            path_overlap_variation: None,
            stroke_width: None,
            curviness_pct: None,
            curviness_variation_pct: None,
            spacing: None,
            spacing_variation: None,
            shape: None,
            extra_width: None,
            extra_height: None,
            width: None,
            height: None,
            corner_radius: None,
            op: None,
            width_points: None,
            brush_type: None,
            art_nodes: None,
            art_starts: None,
            art_closed: None,
            scale_pct: None,
            spacing_pct: None,
            scatter_pct: None,
            rotate_variation_deg: None,
            size_min_pct: None,
            flip_along: None,
            flip_across: None,
            tile_aspect: None,
            bristles: None,
            bristle_thickness_pct: None,
            rows: None,
            columns: None,
            mesh: None,
        }
    }

    /// The wire form of a model entry. Every parameter of a stack-only
    /// kind is written out, so a reader sees the values in effect.
    pub fn from_model(e: &paged_model::effect_stack::EffectEntry) -> Self {
        use paged_model::effect_stack::{Effect, StrokePosition};
        let kind = EffectKind::from_name(e.effect.kind_name()).unwrap_or(EffectKind::GaussianBlur);
        let mut s = Self::new(kind);
        s.enabled = e.enabled;
        s.blend_mode = e.blend_mode.clone();
        s.opacity_pct = e.opacity_pct;
        match &e.effect {
            Effect::GaussianBlur(p) => s.radius_pt = Some(p.radius_pt),
            Effect::OutlineStroke(p) => {
                s.size_pt = Some(p.size_pt);
                s.position = Some(
                    match p.position {
                        StrokePosition::Outside => "Outside",
                        StrokePosition::Inside => "Inside",
                        StrokePosition::Center => "Center",
                    }
                    .to_string(),
                );
                s.color = p.color.clone();
            }
            Effect::ColorOverlay(p) => s.color = p.color.clone(),
            Effect::GradientOverlay(p) => {
                s.gradient = p.gradient.clone();
                s.angle_deg = p.angle_deg;
                s.reverse = Some(p.reverse);
            }
            Effect::Reflection(p) => {
                s.distance_pt = Some(p.distance_pt);
                s.size_pct = Some(p.size_pct);
                s.start_opacity_pct = Some(p.start_opacity_pct);
                s.end_opacity_pct = Some(p.end_opacity_pct);
                s.blur_pt = Some(p.blur_pt);
            }
            Effect::SoftEdge(p) => s.size_pt = Some(p.size_pt),
            Effect::Noise(p) => {
                s.amount_pct = Some(p.amount_pct);
                s.monochromatic = Some(p.monochromatic);
            }
            Effect::ColorAdjust(p) => {
                s.brightness = Some(p.brightness);
                s.contrast = Some(p.contrast);
                s.saturation = Some(p.saturation);
                s.hue_deg = Some(p.hue_deg);
            }
            other => s.vector_from_model(other),
        }
        s
    }

    /// The model entry, or why the spec is not one.
    pub fn to_model(&self) -> Result<paged_model::effect_stack::EffectEntry, String> {
        use paged_model::effect_stack::*;
        let finite = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            match v {
                Some(x) if !x.is_finite() => Err(format!("`{name}` must be a finite number")),
                _ => Ok(v),
            }
        };
        let pct = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.clamp(0.0, 100.0)))
        };
        let signed = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.clamp(-100.0, 100.0)))
        };
        let len = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.max(0.0)))
        };
        let effect = match self.kind.indesign() {
            Some(k) => Effect::slot(k),
            None => match self.kind {
                EffectKind::GaussianBlur => {
                    let d = GaussianBlurParams::default();
                    Effect::GaussianBlur(GaussianBlurParams {
                        radius_pt: len("radiusPt", self.radius_pt)?.unwrap_or(d.radius_pt),
                    })
                }
                EffectKind::OutlineStroke => {
                    let d = OutlineStrokeParams::default();
                    let position = match self.position.as_deref() {
                        None | Some("") | Some("Outside") => StrokePosition::Outside,
                        Some("Inside") => StrokePosition::Inside,
                        Some("Center") => StrokePosition::Center,
                        Some(other) => {
                            return Err(format!(
                                "`position` is `Outside`, `Inside` or `Center`, not `{other}`"
                            ))
                        }
                    };
                    Effect::OutlineStroke(OutlineStrokeParams {
                        size_pt: len("sizePt", self.size_pt)?.unwrap_or(d.size_pt),
                        position,
                        color: self.color.clone().filter(|c| !c.is_empty()),
                        ..Default::default()
                    })
                }
                EffectKind::ColorOverlay => Effect::ColorOverlay(ColorOverlayParams {
                    color: self.color.clone().filter(|c| !c.is_empty()),
                }),
                EffectKind::GradientOverlay => Effect::GradientOverlay(GradientOverlayParams {
                    gradient: self.gradient.clone().filter(|c| !c.is_empty()),
                    angle_deg: finite("angleDeg", self.angle_deg)?,
                    reverse: self.reverse.unwrap_or(false),
                    ..Default::default()
                }),
                EffectKind::Reflection => {
                    let d = ReflectionParams::default();
                    Effect::Reflection(ReflectionParams {
                        distance_pt: len("distancePt", self.distance_pt)?.unwrap_or(d.distance_pt),
                        size_pct: pct("sizePct", self.size_pct)?.unwrap_or(d.size_pct),
                        start_opacity_pct: pct("startOpacityPct", self.start_opacity_pct)?
                            .unwrap_or(d.start_opacity_pct),
                        end_opacity_pct: pct("endOpacityPct", self.end_opacity_pct)?
                            .unwrap_or(d.end_opacity_pct),
                        blur_pt: len("blurPt", self.blur_pt)?.unwrap_or(d.blur_pt),
                    })
                }
                EffectKind::SoftEdge => {
                    let d = SoftEdgeParams::default();
                    Effect::SoftEdge(SoftEdgeParams {
                        size_pt: len("sizePt", self.size_pt)?.unwrap_or(d.size_pt),
                    })
                }
                EffectKind::Noise => {
                    let d = NoiseParams::default();
                    Effect::Noise(NoiseParams {
                        amount_pct: pct("amountPct", self.amount_pct)?.unwrap_or(d.amount_pct),
                        monochromatic: self.monochromatic.unwrap_or(d.monochromatic),
                    })
                }
                EffectKind::ColorAdjust => Effect::ColorAdjust(ColorAdjustParams {
                    brightness: signed("brightness", self.brightness)?.unwrap_or(0.0),
                    contrast: signed("contrast", self.contrast)?.unwrap_or(0.0),
                    saturation: signed("saturation", self.saturation)?.unwrap_or(0.0),
                    hue_deg: finite("hueDeg", self.hue_deg)?
                        .map(|h| h.clamp(-180.0, 180.0))
                        .unwrap_or(0.0),
                }),
                // Its pattern is not on the wire: a rewritten stack keeps
                // the one the entry had (`carry_layer_style`).
                EffectKind::PatternOverlay => Effect::PatternOverlay(Default::default()),
                vector => self.vector_to_model(vector)?,
            },
        };
        let stack_only = self.kind.indesign().is_none();
        Ok(EffectEntry {
            enabled: self.enabled,
            blend_mode: if stack_only {
                self.blend_mode.clone().filter(|b| !b.is_empty())
            } else {
                None
            },
            opacity_pct: if stack_only {
                pct("opacityPct", self.opacity_pct)?
            } else {
                None
            },
            convention: None,
            effect,
        })
    }
}

/// C-28 — wire mirror of [`paged_model::OpacityMaskType`] (the same
/// mirror convention [`PathAnchorSpec`] follows: `paged-model` carries
/// no `tsify` dependency, so wire-visible enums are declared here and
/// converted at the boundary).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum OpacityMaskMode {
    /// The mask artwork's LUMINOSITY drives coverage — white shows,
    /// black hides, unpainted hides. Illustrator's default.
    #[default]
    Luminosity,
    /// The mask artwork's ALPHA drives coverage; colour ignored.
    Alpha,
}

impl OpacityMaskMode {
    pub fn to_model(self) -> paged_model::OpacityMaskType {
        match self {
            Self::Luminosity => paged_model::OpacityMaskType::Luminosity,
            Self::Alpha => paged_model::OpacityMaskType::Alpha,
        }
    }
    pub fn from_model(m: paged_model::OpacityMaskType) -> Self {
        match m {
            paged_model::OpacityMaskType::Luminosity => Self::Luminosity,
            paged_model::OpacityMaskType::Alpha => Self::Alpha,
        }
    }
}
