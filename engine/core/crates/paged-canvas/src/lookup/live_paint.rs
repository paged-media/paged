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
//! What a live paint group is painted with, and what its paths divide the
//! page into now.

use paged_wire::{ElementId, PageId};
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::PlannedOutline;

/// The paint of a live paint group.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintInfo {
    /// A gap between the paths no wider than this counts as closed, in points.
    pub gap_size: f64,
    pub faces: Vec<PaintedFace>,
    pub edges: Vec<PaintedEdge>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PaintedFace {
    pub face: String,
    /// Its swatch; none for no fill.
    pub fill: Option<String>,
    /// The shape that fills it.
    pub item: Option<ElementId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PaintedEdge {
    pub edge: String,
    pub stroke: String,
    pub weight: f64,
    /// The path that strokes it.
    pub item: Option<ElementId>,
}

/// The arrangement of a live paint group's paths; positions are on `page`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintFacts {
    pub page: Option<PageId>,
    pub faces: Vec<LivePaintFace>,
    pub edges: Vec<LivePaintEdge>,
    pub gaps: Vec<LivePaintGap>,
    /// Whether the regions cover all the paths enclose; a sliver may be
    /// missing.
    pub complete: bool,
    /// What an update would have to be told; it leaves that paint as it is.
    pub questions: Vec<LivePaintQuestion>,
    /// The painted regions and edges an update would take away, by id.
    pub gone: Vec<String>,
    /// Why there is no arrangement.
    pub refusal: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintFace {
    pub id: String,
    pub outline: PlannedOutline,
    /// The gaps that open it: it cannot be painted.
    pub gaps: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintEdge {
    pub id: String,
    /// The numbers of the paths that draw it.
    pub inputs: Vec<u32>,
    pub outline: PlannedOutline,
    /// Whether a path draws it; one that only closes a path cannot be
    /// painted.
    pub drawn: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintGap {
    pub id: String,
    /// The number of the open path.
    pub input: u32,
    pub from: [f32; 2],
    pub to: [f32; 2],
    /// Which of the two ends meets no other path.
    pub dangling: [bool; 2],
    /// Whether the group's gap size closes it.
    pub bridged: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LivePaintQuestion {
    /// `updateRecipe` takes the answer under it.
    pub id: String,
    /// `split`: a painted region or edge is in parts. `merged`: differently
    /// painted ones are one.
    pub kind: LivePaintChange,
    pub target: LivePaintTarget,
    pub from: Vec<String>,
    pub to: Vec<String>,
    /// The swatches concerned; none for no fill.
    pub paints: Vec<Option<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum LivePaintChange {
    Split,
    Merged,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum LivePaintTarget {
    Face,
    Edge,
}
