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

//! What a point on a page hit: the item, its text and its table cell.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;
use wasm_bindgen::prelude::wasm_bindgen;

/// Hit-test result.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HitResult {
    pub frame_id: Option<String>,
    pub story_id: Option<String>,
    pub offset_within_story: Option<u32>,
    /// Selected frame's bounding box in page-local coordinates.
    /// AABB of the transformed corners. Returned for back-compat with
    /// callers that only want a quick rectangle.
    pub frame_bounds: Option<FrameBounds>,
    /// Phase A — typed element identifier, the new canonical handle.
    /// `frame_id` is kept as the raw-id alias for back-compat with
    /// callers that haven't migrated.
    #[serde(default)]
    pub element: Option<crate::element_selection::ElementId>,
    /// Phase A — the element's raw `GeometricBounds` (content-box
    /// space). Combine with `item_transform` to draw an oriented
    /// selection chrome on the main thread without re-deriving the
    /// math. `[top, left, bottom, right]`.
    #[serde(default)]
    pub bounds: Option<[f32; 4]>,
    /// Phase A — composed affine `[a, b, c, d, tx, ty]` on the hit
    /// element, into the hit page's space like `frame_bounds` (the
    /// page's origin inside its spread folded in). `None` for an item
    /// with no `ItemTransform` on a page at its spread's origin.
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// Phase A — containing group ancestry, outer-most first. Empty
    /// when the hit element is not nested in any group.
    #[serde(default)]
    pub group_chain: Vec<String>,
    /// W3.A1 — table cell context when the point landed inside a cell
    /// of the hit frame's story. `None` for non-table hits. Carries
    /// `(tableId, row, col)` so the canvas can select / mutate the cell
    /// without a second query.
    #[serde(default)]
    pub table_context: Option<TableHitContext>,
}

/// W3.A1 — wire shape of [`crate::hit::TableHitContext`]: the table
/// cell a `HitTest` landed in.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TableHitContext {
    pub table_id: String,
    pub row: u32,
    pub col: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FrameBounds {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}
