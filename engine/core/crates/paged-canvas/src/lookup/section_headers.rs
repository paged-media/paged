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

//! Engine ADR 1581 — the sections of a document whose stories make pages as
//! they grow, and the headers and footers their pages show: where a
//! double-click into the margin goes, and what Word's three switches for them
//! say now (`setSectionHeaders` writes them).

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// A header's or a footer's text on its master.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFrame {
    pub frame_id: String,
    pub story_id: String,
    /// `[top, left, bottom, right]`, the page's corner the origin.
    pub bounds: [f32; 4],
}

/// A master as a section's headers and footers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HeaderMaster {
    pub master_id: String,
    pub name: Option<String>,
    pub header: Option<HeaderFrame>,
    pub footer: Option<HeaderFrame>,
}

/// One section of `LookupQuery::SectionHeaders`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SectionHeaders {
    pub story_id: String,
    /// The page the section opens on.
    pub page_id: String,
    /// The margins of that page.
    pub margin_top: f32,
    pub margin_bottom: f32,
    /// Its pages' (the odd ones', when the even ones have their own); none
    /// for a section without headers and footers.
    pub pages: Option<HeaderMaster>,
    /// Its first page's, when that has its own.
    pub first_page: Option<HeaderMaster>,
    /// Its even pages', when those have their own.
    pub even_pages: Option<HeaderMaster>,
    /// It shows what the section before it shows.
    pub linked_to_previous: bool,
}
