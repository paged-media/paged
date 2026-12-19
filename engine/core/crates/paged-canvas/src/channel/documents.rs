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

//! v93 (engine ADR 1396; editor ADR 1250) — one worker holds several
//! documents: how a load opens one, what the table holds, and what a session
//! face re-laid out in each.

use paged_renderer::PageId;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Whether a load replaces the document it addresses or opens beside the
/// open ones. Absent on the wire: `replace`, the meaning a load always had.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum OpenMode {
    /// The addressed document (the active one without `doc`) is closed and
    /// the new one takes its place in the table, active if it was.
    #[default]
    Replace,
    /// The new document joins the table; it is active only when no
    /// document was.
    Add,
}

/// One open document, as `Documents` lists it (in the order they opened).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DocumentEntry {
    pub doc_id: String,
    pub page_count: u32,
    /// Its revision (engine ADR 1389).
    pub revision: u64,
    /// A progressive load still composing it (engine ADR 1314).
    #[serde(default)]
    pub provisional: bool,
}

/// What a face registered for the session (or a session registry cleared)
/// re-laid out in one open document: `FontRegistered` reports one per
/// document whose pages moved.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRelayout {
    pub doc_id: String,
    pub page_ids: Vec<PageId>,
    #[serde(default)]
    pub page_structure_changed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub page_sizes_pt: Option<Vec<(f32, f32)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub page_origins_pt: Option<Vec<(f32, f32)>>,
}
