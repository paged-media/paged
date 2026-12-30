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

//! What the operations on traced pictures take, and what is asked about them
//! (engine ADR 1560).

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::ElementId;

/// A named set of options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum TracePreset {
    Default,
    HighFidelityPhoto,
    LowFidelityPhoto,
    Colors3,
    Colors6,
    Colors16,
    ShadesOfGray,
    BlackAndWhiteLogo,
    SketchedArt,
    Silhouettes,
    LineArt,
    TechnicalDrawing,
}

/// What a picture is taken apart into.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum TraceMode {
    /// Areas of like colour.
    Color,
    /// What is darker than a threshold, and what is not.
    Bw,
    /// Lines down the middle of the ink, stroked.
    Centerline,
}

/// How an outline is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum TracePaths {
    /// Curves.
    Spline,
    /// Corners.
    Polygon,
}

/// How a picture is traced. What is not given is as `preset` has it; without
/// a preset as the picture was traced before, else as the default preset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub preset: Option<TracePreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub mode: Option<TraceMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub path_mode: Option<TracePaths>,
    /// Bits of colour that tell two colours apart, 1 to 8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub color_precision: Option<u32>,
    /// Areas of fewer pixels are left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub filter_speckle: Option<u32>,
    /// How far a colour is from its neighbour to be a layer of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub layer_difference: Option<u32>,
    /// The luminance that splits black from white, 0 to 255.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub bw_threshold: Option<u32>,
    /// Leave the paper out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub ignore_white: Option<bool>,
    /// A sharper turn stays a corner, in degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub corner_threshold_deg: Option<f64>,
    /// The shortest piece of a curve, in pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub segment_length: Option<f64>,
    /// A sharper turn starts another curve, in degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub splice_threshold_deg: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub max_iterations: Option<u32>,
    /// The smallest areas over this number are left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub max_regions: Option<u32>,
    /// Areas lie on each other instead of being cut out of each other.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stacked: Option<bool>,
    /// Bring the picture to so many colours first; 0 for all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub max_colors: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub grayscale: Option<bool>,
    /// A larger picture is read smaller; about a million.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub max_trace_pixels: Option<u32>,
}

/// A shape found in a picture, in the space of its frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct TracedShape {
    pub color: [u8; 3],
    /// Six numbers a point: the anchor, the handle before it and the one after.
    /// The first contour is the outer one, the others are holes.
    pub contours: Vec<Vec<f32>>,
    /// The width of a centre line; none for a filled area.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub width: Option<f32>,
    /// A centre line that does not close.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub open: bool,
}

/// A picture traced beforehand, off the document, as the lookup `tracePlan`
/// said.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct TracedPicture {
    /// The `of` of that answer. The picture has to be the same still.
    pub of: String,
    /// The pixels that were traced.
    pub size: [u32; 2],
    /// Below 1 when the picture was read smaller.
    pub scale: f64,
    /// Areas left out.
    #[serde(default)]
    #[tsify(optional)]
    pub truncated: u32,
    pub shapes: Vec<TracedShape>,
}

/// The payload of `traceImage`: a placed picture becomes paths on top of it. For
/// a picture traced before, or artwork traced from one, the new paths take the
/// place of the old.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct TraceImage {
    /// The frame of the picture, or artwork traced from it.
    pub item: ElementId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<TraceSettings>,
    /// Whether a surface that watches the document traces it again when the
    /// picture changes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub live: Option<bool>,
    /// Leave the artwork of an earlier trace as it is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub copy: bool,
    /// Replace artwork that was edited by hand.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub replace_edited: bool,
    /// What was found already; the engine traces the picture itself without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub traced: Option<TracedPicture>,
}

/// The payload of `setTraceLive`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetTraceLive {
    /// The frame of a traced picture, or artwork traced from it.
    pub item: ElementId,
    pub live: bool,
}

/// A picture in its frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ShownPicture {
    /// In pixels.
    pub size: [u32; 2],
    /// `[top, left, bottom, right]` in the frame's own space.
    pub frame: [f64; 4],
    /// From the pixels to that space; none for a picture that fills its frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub place: Option<[f64; 6]>,
    /// What clips it, as rings; none for the box.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub outline: Vec<Vec<[f64; 2]>>,
}

/// What the lookup `tracePlan` answers: what `traceImage` would do, and what a
/// caller needs who traces the picture itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct TracePlan {
    /// Every setting, as it would be used.
    pub settings: TraceSettings,
    /// The preset these are; none for settings of one's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub preset: Option<TracePreset>,
    /// The frame of the picture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub item: Option<ElementId>,
    /// Names the picture as it is now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub of: Option<String>,
    /// The longest side to read the picture at.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub side: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub shown: Option<ShownPicture>,
    /// Why it would not be traced.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub refusal: Option<String>,
}

/// A traced picture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ImageTrace {
    /// The frame of the picture.
    pub item: ElementId,
    /// The link that was read.
    pub uri: String,
    pub settings: TraceSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub preset: Option<TracePreset>,
    pub live: bool,
    /// The picture is another one since, or shown otherwise.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub changed: bool,
    /// Names the picture as it is now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub of: Option<String>,
    /// The size of the picture in pixels.
    pub source: [u32; 2],
    /// The pixels that were traced.
    pub size: [u32; 2],
    pub scale: f64,
    /// Areas left out.
    pub truncated: u32,
    /// How many paths it made; none for one made before this was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub made: Option<u32>,
    /// Its paths.
    pub regions: Vec<ElementId>,
    /// What holds them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub group: Option<ElementId>,
    /// Paths edited by hand since.
    pub edited: u32,
    /// Paths deleted by hand.
    pub removed: u32,
    /// Paths made before this was kept, which may have been edited.
    pub unknown: u32,
    /// The group has a look of its own.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub group_edited: bool,
}
