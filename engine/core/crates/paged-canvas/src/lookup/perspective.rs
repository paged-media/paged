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

//! What the lookup `perspectiveGrids` answers (engine ADR 1554). Points are in
//! the page's coordinates.

use paged_wire::artwork_ops::{PerspectiveHandle, PerspectivePlane};
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::PageId;

/// The perspective grid of a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PerspectiveFacts {
    pub page: PageId,
    /// How many vanishing points it has.
    pub kind: u32,
    pub visible: bool,
    pub locked: bool,
    pub active_plane: PerspectivePlane,
    /// The horizon, past the page and every vanishing point on it.
    pub horizon: [[f32; 2]; 2],
    /// The side of a cell where the planes meet.
    pub cell: f32,
    pub planes: Vec<PerspectivePlaneAt>,
    pub handles: Vec<PerspectiveHandleAt>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PerspectivePlaneAt {
    pub plane: PerspectivePlane,
    /// None for a plane seen from its edge.
    pub corners: Option<[[f32; 2]; 4]>,
    /// The sides of its cells, each from end to end.
    pub lines: Vec<[[f32; 2]; 2]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PerspectiveHandleAt {
    pub handle: PerspectiveHandle,
    pub point: [f32; 2],
}
