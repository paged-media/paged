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

//! What the operations that draw from numbers, paint and distort take (engine
//! ADRs 1555 and 1556). Points are in the coordinates of the page.

use paged_mutate::operation::PathAnchorSpec;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ElementId, PageId};

/// The payload of `insertArc`: a part of an ellipse. Angles are in degrees,
/// from the right towards the bottom of the page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertArc {
    pub page: PageId,
    pub center: [f32; 2],
    /// Across and down.
    pub radii: [f32; 2],
    /// 0 when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub start: Option<f32>,
    /// Negative turns the other way; 270, at most 360.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub sweep: Option<f32>,
    /// Close it with a straight line.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub closed: bool,
}

/// The payload of `insertSpiral`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertSpiral {
    pub page: PageId,
    pub center: [f32; 2],
    /// Where it starts.
    pub radius: f32,
    /// How wide it is after a turn, as a part of before; 0.8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub decay: Option<f32>,
    /// 3, at most 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub turns: Option<f32>,
    /// Curves in one turn, 2 to 64; 8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub segments: Option<u32>,
}

/// The payload of `insertRectGrid`: one path for every line, its border with
/// them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertRectGrid {
    pub page: PageId,
    /// `[top, left, bottom, right]`.
    pub bounds: [f32; 4],
    /// Cells down, at most 200; 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rows: Option<u32>,
    /// Cells across, at most 200; 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub columns: Option<u32>,
}

/// The payload of `insertPolarGrid`: one path for every ring and spoke.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertPolarGrid {
    pub page: PageId,
    pub center: [f32; 2],
    pub radius: f32,
    /// At most 200; 3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rings: Option<u32>,
    /// At most 200; 6.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub spokes: Option<u32>,
}

/// The payload of `insertFlare`: a halo, rays, a row of rings and a bright
/// centre, in one group.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct InsertFlare {
    pub page: PageId,
    pub center: [f32; 2],
    /// Where the row of rings ends.
    pub end: [f32; 2],
    /// Of the centre; 12.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub radius: Option<f32>,
    /// The halo's radius over the centre's; 3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub halo: Option<f32>,
    /// At most 200; 15.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rays: Option<u32>,
    /// The longest; 90.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub ray_length: Option<f32>,
    /// At most 50; 10.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rings: Option<u32>,
    /// The largest; 18.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub ring_radius: Option<f32>,
}

/// The nib of a brush.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StrokeNib {
    /// How wide it paints; 6.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size: Option<f32>,
    /// In degrees; 45.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub angle: Option<f32>,
    /// 100 is a round nib, less a flatter one; 30.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub roundness: Option<f32>,
}

/// The payload of `paintStroke`: what a brush paints along a line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PaintStroke {
    pub page: PageId,
    /// The line, on the page.
    pub anchors: Vec<PathAnchorSpec>,
    /// How hard the pen was held at each anchor, 0 to 1; a half where none is
    /// given.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub pressures: Vec<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub nib: Option<StrokeNib>,
    /// Keep the line, with the widths as its width profile, instead of the
    /// painted shape.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub live: bool,
    /// The swatch it is painted with; the document's fill for new objects, or
    /// black.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub fill: Option<String>,
    /// Join the shape to the first of these that has the same fill.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub unite_with: Vec<ElementId>,
}

/// The payload of `eraseStroke`: a round eraser drawn over filled shapes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct EraseStroke {
    pub page: PageId,
    /// The line, on the page.
    pub anchors: Vec<PathAnchorSpec>,
    /// How wide it erases; 6.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size: Option<f32>,
    /// What is erased from.
    pub items: Vec<ElementId>,
}

/// What the Liquify brush does.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum LiquifyKind {
    /// Push.
    #[default]
    Warp,
    /// Turn.
    Twirl,
    /// Pull together.
    Pucker,
    /// Push apart.
    Bloat,
    /// Draw in curves.
    Scallop,
    /// Draw out spikes.
    Crystallize,
    /// Make rough.
    Wrinkle,
}

/// The Liquify brush, with Illustrator's defaults.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiquifySettings {
    /// 100 when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub width: Option<f32>,
    /// 100 when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub height: Option<f32>,
    /// In degrees; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub angle: Option<f32>,
    /// 0 to 100; 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub intensity: Option<f32>,
    /// How finely a path is divided, 1 to 10; 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub detail: Option<f32>,
    /// How far a path may be from the brushed one when it is fitted again, 0.2
    /// to 100; 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub simplify: Option<f32>,
    /// Degrees in one step, -180 to 180; 40.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub twirl_rate: Option<f32>,
    /// Of scallop, crystallize and wrinkle, 0 to 15; 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub complexity: Option<f32>,
    /// Of wrinkle, 0 to 100; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub horizontal: Option<f32>,
    /// Of wrinkle, 0 to 100; 100.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub vertical: Option<f32>,
    /// Whether scallop, crystallize and wrinkle move the anchors; true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub affect_anchors: Option<bool>,
    /// Whether they move the handles before the anchors; true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub affect_in: Option<bool>,
    /// Whether they move the handles after the anchors; true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub affect_out: Option<bool>,
    /// Another number, other spikes; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub seed: Option<i32>,
}

/// The payload of `liquifyPaths`: one drag of the Liquify brush.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct LiquifyPaths {
    pub page: PageId,
    pub kind: LiquifyKind,
    /// Where the brush went; the same point again is the brush resting there.
    pub line: Vec<[f32; 2]>,
    /// How strong it was at each point, 0 to 1, in place of the intensity.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub strengths: Vec<f32>,
    /// What is brushed; none: every path of the page under it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub items: Vec<ElementId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub settings: Option<LiquifySettings>,
}

/// How freely a puppet warp bends.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum PuppetMode {
    /// It only turns.
    #[default]
    Rigid,
    /// It turns and grows.
    Normal,
    /// It is squeezed and slanted too.
    Distort,
}

/// A pin of a puppet warp.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PuppetPin {
    /// Where it is put, on the page.
    pub at: [f32; 2],
    /// Where it is moved; it holds its place without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub to: Option<[f32; 2]>,
    /// How far the artwork is turned about it, in degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub angle: Option<f32>,
}

/// An outline as it was before a puppet warp.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PuppetOutline {
    pub item: ElementId,
    /// On the page.
    pub anchors: Vec<PathAnchorSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub subpath_starts: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub subpath_open: Vec<bool>,
}

/// How fine the mesh of a puppet warp is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum PuppetDensity {
    Fewer,
    #[default]
    Normal,
    More,
}

/// The payload of `puppetWarp`: paths bent as one piece of rubber.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PuppetWarp {
    pub items: Vec<ElementId>,
    pub pins: Vec<PuppetPin>,
    /// Pins spread over the artwork that hold it; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub auto_pins: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub mode: Option<PuppetMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub density: Option<PuppetDensity>,
    /// The outlines the pins were put on, when an earlier warp has bent the
    /// paths since.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub rest: Vec<PuppetOutline>,
}
