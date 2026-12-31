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

//! The payloads of the drawing operations (engine ADR 1550). Each reads the
//! document when it applies and becomes the operations it is made of, in one
//! batch. Points are on the page the payload names, in points.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ElementId, PageId};

/// The payload of `cutPathsAlong`: closed paths cut in two or more along a
/// line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CutPathsAlong {
    pub page: PageId,
    pub line: Vec<[f32; 2]>,
    /// What is cut; none: everything the line passes over.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
}

/// The payload of `erasePathsAlong`: the stretches of paths a round brush
/// passes over, erased.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ErasePathsAlong {
    pub page: PageId,
    pub line: Vec<[f32; 2]>,
    /// How wide the brush is; absent: 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub width: Option<f32>,
    /// What is erased from; none: everything the brush passes over.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
}

/// The payload of `joinPathsAlong`: what a scrub over open paths joins: a
/// path's two ends, the gap between two paths, or two paths trimmed where they
/// cross.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct JoinPathsAlong {
    pub page: PageId,
    pub line: Vec<[f32; 2]>,
    /// How far from the line an end may be; absent: 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub tolerance: Option<f32>,
    /// What is joined; none: every open path the scrub passes over.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
}

/// The payload of `buildShapes`: the regions of overlapping shapes united into
/// one, or taken away; every shape keeps what is left of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct BuildShapes {
    pub items: Vec<ElementId>,
    /// A gesture over the regions, on the topmost shape's page: the regions it
    /// passes through.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub line: Vec<[f32; 2]>,
    /// Regions by the ids `planarRegions` answers for the shapes, topmost
    /// first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub regions: Vec<String>,
    /// Take the regions away instead of uniting them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub remove: bool,
}

/// The payload of `reshapePath`: a path pulled at a point, the anchors around
/// following less the further along the path they are.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ReshapePath {
    pub item: ElementId,
    /// On an anchor or a segment of the path, on its page.
    pub point: [f32; 2],
    pub to: [f32; 2],
    /// How far along the path the pull reaches; absent: 72.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub radius: Option<f32>,
    /// How far from the path `point` may be; absent: 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub tolerance: Option<f32>,
}
