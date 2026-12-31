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

//! Brushes and width profiles of strokes (engine ADR 1561): what the
//! operations take, and what the lookup `brushes` answers.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::ElementId;

/// How a brush draws: its artwork stretched along the path, scattered around
/// it or repeated as tiles, or a band of bristles.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum BrushType {
    #[default]
    Art,
    Scatter,
    Pattern,
    Bristle,
}

/// The settings of a brush.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrushSettings {
    /// Size across the path, percent of the stroke weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub scale_pct: Option<f32>,
    /// Between copies, percent of a copy; between tiles, percent of a tile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub spacing_pct: Option<f32>,
    /// How far copies leave the path, percent of the stroke weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub scatter_pct: Option<f32>,
    /// Turn of the copies, in degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rotate_deg: Option<f32>,
    /// How far that turn varies, up to 180.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rotate_variation_deg: Option<f32>,
    /// The smallest copies, percent of the size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size_min_pct: Option<f32>,
    /// End to start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub flip_along: Option<bool>,
    /// Left to right.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub flip_across: Option<bool>,
    /// A tile's length over its height.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub tile_aspect: Option<f32>,
    /// How many bristles, up to 200.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub bristles: Option<u32>,
    /// Of one bristle, percent of the stroke weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub bristle_thickness_pct: Option<f32>,
    /// Another number, another arrangement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub seed: Option<u32>,
}

/// The payload of `applyBrush`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ApplyBrush {
    /// Paths, frames, ovals and text frames; of a group, those in it.
    pub items: Vec<ElementId>,
    /// A brush of the lookup `brushes`, by its id. Without one the settings
    /// change the brush each item has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub brush: Option<String>,
    /// Over the brush's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<BrushSettings>,
}

/// The payload of `applyWidthProfile`: a profile or points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ApplyWidthProfile {
    /// Paths, frames, ovals and text frames; of a group, those in it.
    pub items: Vec<ElementId>,
    /// A profile of the lookup `brushes`, by its id. `uniform` takes the
    /// profile off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub profile: Option<String>,
    /// `[where, width]` pairs: where along the path from 0 to 1, and how many
    /// times the stroke weight. None at all is uniform.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub points: Option<Vec<[f32; 2]>>,
}

/// The payload of `saveBrush`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SaveBrush {
    /// The artwork; its box becomes the box of the brush.
    pub from: ElementId,
    /// Any but bristle, which has no artwork.
    #[serde(default, rename = "type")]
    #[tsify(optional)]
    pub brush_type: BrushType,
    /// One made of the type and a number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub name: Option<String>,
}

/// The outline of a brush, along `x` from 0 to 1 and across `y` from -0.5 to
/// 0.5, left of the path positive.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct BrushOutline {
    /// `[x, y, inX, inY, outX, outY]`.
    pub nodes: Vec<[f32; 6]>,
    /// The first node of each contour.
    pub starts: Vec<u32>,
    pub closed: Vec<bool>,
}

/// A brush of the program or of the document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct BrushInfo {
    pub id: String,
    /// In English for one of the program.
    pub name: String,
    /// `basic`, `artistic` and `decorative` are the program's; `document`.
    pub library: String,
    #[serde(rename = "type")]
    pub brush_type: BrushType,
    /// All of them.
    pub settings: BrushSettings,
    /// None for the outline of its type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub art: Option<BrushOutline>,
}

/// A width profile of the program.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct WidthProfileInfo {
    pub id: String,
    /// In English.
    pub name: String,
    pub points: Vec<[f32; 2]>,
}

/// What the lookup `brushes` answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct BrushLibrary {
    pub brushes: Vec<BrushInfo>,
    pub width_profiles: Vec<WidthProfileInfo>,
}
