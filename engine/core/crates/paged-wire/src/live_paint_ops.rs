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
//! Payloads of live paint (engine ADR 1552): a group of paths whose overlaps
//! are regions to paint, and whose parts between two crossings are edges to
//! stroke. A group is a recipe (engine ADR 1551), so `updateRecipe`,
//! `updateRecipes` and `releaseRecipe` take it too.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ElementId, PageId};

/// The settings of a live paint group.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LivePaintSettings {
    /// A gap between the paths no wider than this counts as closed, in points;
    /// 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub gap_size: Option<f64>,
}

/// The payload of `makeLivePaint`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MakeLivePaint {
    /// Two or more paths; their overlaps are the regions.
    pub items: Vec<ElementId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<LivePaintSettings>,
    /// How the recipe is listed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub name: Option<String>,
}

/// What a point of a live paint group names.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum LivePaintPart {
    /// The region under it.
    #[default]
    Face,
    /// The edge nearest it, within 6 points.
    Edge,
}

/// The payload of `paintLivePaint`. Each region is a filled shape among the
/// paths, and each edge an open stroked path over them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PaintLivePaint {
    /// The id of the group, as the lookup `recipes` answers it.
    pub recipe: String,
    /// Regions, by the ids the lookup `livePaint` answers.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub faces: Vec<String>,
    /// Edges, by the ids the lookup `livePaint` answers.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub edges: Vec<String>,
    /// The page `point` is on; the first path's when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub page: Option<PageId>,
    /// A place that names one more region or edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub point: Option<[f32; 2]>,
    /// What `point` names; a region.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub part: Option<LivePaintPart>,
    /// The swatch of the regions; Black. `Swatch/None` for no fill.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill: Option<String>,
    /// The swatch of the edges; Black.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub stroke: Option<String>,
    /// The weight of the edges, in points; 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub weight: Option<f64>,
    /// Take the paint off instead.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub clear: bool,
}

/// The payload of `closeLivePaintGap`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CloseLivePaintGap {
    /// The id of the group, as the lookup `recipes` answers it.
    pub recipe: String,
    /// Gaps, by the ids the lookup `livePaint` answers, at any width; every gap
    /// the group's gap size bridges when absent.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub gaps: Vec<String>,
}

/// The answer to a question an update of a live paint group left.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct RecipeAnswer {
    /// The id of the question, as the lookup `livePaint` answers it.
    pub question: String,
    /// `all` to paint every part, `none` for no paint, or the swatch to keep.
    pub answer: String,
}
