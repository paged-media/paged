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

//! The payloads of the drawing operations that bend, place and paint whole
//! artwork (engine ADRs 1553 and 1554): envelopes and perspective.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::{ElementId, PageId};

/// The payload of `makeEnvelope`: one of `warp`, `mesh` and `topObject`, a warp
/// with its defaults when none is given.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MakeEnvelope {
    /// The rectangles, ovals, paths and text frames to bend; a group takes no
    /// envelope.
    pub items: Vec<ElementId>,
    /// Bend each in one of the styles of Effect › Warp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub warp: Option<WarpSettings>,
    /// Lay a flat mesh over each, to be bent at its points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub mesh: Option<EnvelopeMesh>,
    /// Bend the others into the outline of the frontmost of `items`, which
    /// goes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub top_object: bool,
}

/// How a warp bends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WarpSettings {
    /// `arc`, `arcLower`, `arcUpper`, `arch`, `bulge`, `shellLower`,
    /// `shellUpper`, `flag`, `wave`, `fish`, `rise`, `fisheye`, `inflate`,
    /// `squeeze` or `twist`; `arc`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub style: Option<String>,
    /// Along the horizontal axis; true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub horizontal: Option<bool>,
    /// -100 to 100; 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub bend_pct: Option<f32>,
    /// -100 to 100; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub distort_h_pct: Option<f32>,
    /// -100 to 100; 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub distort_v_pct: Option<f32>,
}

/// The cells of a mesh, 1 to 50 each way.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct EnvelopeMesh {
    /// 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rows: Option<u32>,
    /// 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub columns: Option<u32>,
}

/// A plane of a perspective grid.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum PerspectivePlane {
    /// The left wall; the front one of a grid with one vanishing point.
    #[default]
    Left,
    /// The right wall.
    Right,
    /// The ground.
    Floor,
    /// No plane.
    None,
}

/// A point of a perspective grid that can be moved.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum PerspectiveHandle {
    /// Where the planes meet; the whole grid goes with it.
    #[default]
    Origin,
    /// The horizon.
    Horizon,
    /// The left vanishing point.
    VpLeft,
    /// The right vanishing point.
    VpRight,
    /// The vanishing point of a grid that has one.
    VpCenter,
    /// The vanishing point above or below.
    VpVertical,
    /// The end of the left wall.
    ExtentLeft,
    /// The end of the right wall.
    ExtentRight,
    /// The top of the walls.
    ExtentHeight,
    /// The far corner of the first cell of the right wall.
    Cell,
}

/// The payload of `setPerspectiveGrid`. The grid is a setting of the view: it
/// is saved with the document and no step of the history.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SetPerspectiveGrid {
    /// A page that has none gets the grid of two vanishing points.
    pub page: PageId,
    /// Start again from the grid of 1, 2 or 3 vanishing points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub kind: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub visible: Option<bool>,
    /// Whether its points stay where they are when the tool drags them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub locked: Option<bool>,
    /// The plane new artwork is put on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub active_plane: Option<PerspectivePlane>,
    /// The point to move to `to`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub handle: Option<PerspectiveHandle>,
    /// On the page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub to: Option<[f32; 2]>,
}

/// The payload of `putOnPerspective`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct PutOnPerspective {
    /// Paths, each on a page with a perspective grid.
    pub items: Vec<ElementId>,
    /// The grid's active plane when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub plane: Option<PerspectivePlane>,
    /// The point of the artwork that is seen at `to`, on the page; the middle
    /// of each item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub from: Option<[f32; 2]>,
    /// `from` when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub to: Option<[f32; 2]>,
}

/// The payload of `moveOnPerspective`. Each item goes along the plane it is on,
/// as far as the plane is from `from` to `to`; one on no plane stays.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct MoveOnPerspective {
    pub items: Vec<ElementId>,
    /// On the page.
    pub from: [f32; 2],
    pub to: [f32; 2],
}

/// A shape drawn on a plane.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum PerspectiveShape {
    #[default]
    Rectangle,
    Ellipse,
}

/// The payload of `drawOnPerspective`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct DrawOnPerspective {
    pub page: PageId,
    pub shape: PerspectiveShape,
    /// One corner, on the page.
    pub from: [f32; 2],
    /// The corner across from it.
    pub to: [f32; 2],
    /// The grid's active plane when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub plane: Option<PerspectivePlane>,
}
