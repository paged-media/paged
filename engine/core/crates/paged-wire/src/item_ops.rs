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

//! The payloads of the operations on a set of page items (engine ADR 1528):
//! `alignItems`, `transformItems` and `resizeItems`. The engine reads the
//! items where they are when the operation applies, so a caller sends what it
//! wants done, never coordinates it computed from an earlier read.
//!
//! Coordinates are the spread's, in points, y down. A box is
//! `[top, left, bottom, right]`.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::ElementId;

/// How `alignItems` places the items: by an edge or centre (`left` …
/// `bottom`), an edge or centre spread evenly (`distribute…`), or equal gaps
/// between them (`spaceH`, `spaceV`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum AlignKind {
    Left,
    CenterH,
    Right,
    Top,
    CenterV,
    Bottom,
    DistributeLeft,
    DistributeH,
    DistributeRight,
    DistributeTop,
    DistributeV,
    DistributeBottom,
    SpaceH,
    SpaceV,
}

/// What `alignItems` aligns against.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum AlignTo {
    /// The box around the items.
    #[default]
    Selection,
    /// One of the items, which stays where it is.
    KeyObject,
    /// Each item's own page, inside its margins.
    Margins,
    /// Each item's own page (on the pasteboard: its spread's first page).
    Page,
    /// Each item's own spread.
    Spread,
}

/// The payload of `alignItems`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AlignItems {
    pub items: Vec<ElementId>,
    pub align: AlignKind,
    #[serde(default)]
    #[tsify(optional)]
    pub to: AlignTo,
    /// `keyObject`: the item that stays; the first when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub key: Option<ElementId>,
    /// A fixed step between the distributed edges, or gap between the items,
    /// in points, in place of the even one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub spacing: Option<f32>,
}

/// How far an `alignItems` would move one item, in the spread's points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ItemMove {
    pub item: ElementId,
    pub dx: f32,
    pub dy: f32,
}

/// The axis `transformItems` mirrors across: `horizontal` swaps left and
/// right, `vertical` top and bottom.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum Reflection {
    Horizontal,
    Vertical,
    Both,
}

/// What `transformItems` does, its parts applied in the order they are listed
/// here: the first six about the reference point, then the moves.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemChange {
    /// `[a, b, c, d, tx, ty]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub matrix: Option<[f32; 6]>,
    /// `[horizontal, vertical]`, 1 for unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub scale: Option<[f32; 2]>,
    /// `[width, height]` the box becomes, in points; `null` keeps a side.
    /// In place of `scale`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub size: Option<[Option<f32>; 2]>,
    /// Degrees; a positive angle leans the top to the right.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub shear: Option<f32>,
    /// Degrees, counter-clockwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub rotate: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub reflect: Option<Reflection>,
    /// `[dx, dy]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub translate: Option<[f32; 2]>,
    /// `[x, y]`: where the reference point goes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub move_to: Option<[f32; 2]>,
}

/// One of the nine points of a box, by IDML's names.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
pub enum BoxAnchor {
    #[default]
    TopLeftAnchor,
    TopCenterAnchor,
    TopRightAnchor,
    LeftCenterAnchor,
    CenterAnchor,
    RightCenterAnchor,
    BottomLeftAnchor,
    BottomCenterAnchor,
    BottomRightAnchor,
}

impl BoxAnchor {
    /// The fraction of the box's width and height it sits at.
    pub fn fraction(self) -> (f32, f32) {
        use BoxAnchor::*;
        let x = match self {
            TopLeftAnchor | LeftCenterAnchor | BottomLeftAnchor => 0.0,
            TopCenterAnchor | CenterAnchor | BottomCenterAnchor => 0.5,
            TopRightAnchor | RightCenterAnchor | BottomRightAnchor => 1.0,
        };
        let y = match self {
            TopLeftAnchor | TopCenterAnchor | TopRightAnchor => 0.0,
            LeftCenterAnchor | CenterAnchor | RightCenterAnchor => 0.5,
            BottomLeftAnchor | BottomCenterAnchor | BottomRightAnchor => 1.0,
        };
        (x, y)
    }
}

/// The point a transform keeps in place.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(untagged)]
pub enum ReferencePoint {
    /// A point of the upright box around what is transformed.
    Box(BoxAnchor),
    /// `[x, y]` in the spread's coordinates.
    At([f32; 2]),
    /// A point of the item's own box, turned and slanted with it.
    Own(OwnAnchor),
}

/// A point of an item's own box: the bounds of its path, grown by the stroke
/// outside it with `stroke`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OwnAnchor {
    #[serde(default)]
    #[tsify(optional)]
    pub anchor: BoxAnchor,
    /// Always `true`: what tells this from a point of the upright box.
    pub own: bool,
    #[serde(default)]
    #[tsify(optional)]
    pub stroke: bool,
}

/// The payload of `transformItems`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransformItems {
    pub items: Vec<ElementId>,
    pub change: ItemChange,
    /// The reference point; the top left of the box when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub about: Option<ReferencePoint>,
    /// Each item about its own point; otherwise all of them as one, about a
    /// point of the box around them.
    #[serde(default)]
    #[tsify(optional)]
    pub each: bool,
    /// With `each`: every item takes its own part of `scale`, `rotate` and
    /// `translate`, drawn between nothing and the whole from this seed. One
    /// seed gives one result.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub random: Option<u32>,
}

/// The payload of `resizeItems`: each item's own box made `width` × `height`
/// with the point `anchor` of it kept; a side left out keeps its size. A
/// group, which has no box of its own, is scaled.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResizeItems {
    pub items: Vec<ElementId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub width: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub height: Option<f32>,
    /// The centre when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub anchor: Option<BoxAnchor>,
}
