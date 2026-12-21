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

//! A spread's ruler guides as `SpreadSummary` carries them.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// W3.A0 — one live ruler guide on a spread, carried inline on
/// [`super::SpreadSummary`]. `id` is the positional id the guide-CRUD
/// mutations mint (`"Guide/<spreadSelf>/<index>"`), so the editor can
/// address a `MoveGuide` / `DeleteGuide` at it without a second
/// round-trip. `position` is the page-local coordinate on the
/// perpendicular axis (x for `Vertical`, y for `Horizontal`).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GuideSummary {
    /// Positional id — `"Guide/<spreadSelf>/<index>"`. Matches the id
    /// `Operation::InsertGuide` mints (see `apply::guide_id_for`).
    pub id: String,
    /// `"vertical"` (snaps on x) or `"horizontal"` (snaps on y).
    pub orientation: crate::model::GuideOrientationWire,
    /// Page-local coordinate on the perpendicular axis (pt).
    pub position: f32,
    /// Zero-based index into the spread's pages (IDML's `PageIndex`).
    pub page_index: u32,
    /// v93 (engine ADR 1398) — the guide is locked (`setGuideLocked`): a
    /// `moveGuide` on it is refused.
    #[serde(default)]
    pub locked: bool,
    /// v93 (engine ADR 1011, amendment 3) — a guide of the whole spread
    /// (IDML `FitToPage="false"`), drawn across all its pages; `position`
    /// is measured from the page `pageIndex` names. Additive.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub spread: bool,
}
