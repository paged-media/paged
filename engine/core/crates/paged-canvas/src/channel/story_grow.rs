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

//! A story's grow rule as the wire reads it.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// v65 — a story's grow rule on the read side ([`super::StorySummary::grow_rule`]).
/// Mirrors the `setFlowGrowRule` payload so a host can show the rule and
/// send it back unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StoryGrowRule {
    pub grow: bool,
    /// Upper bound on generated pages; `None` = the renderer's default.
    #[serde(default)]
    pub max_pages: Option<u32>,
    /// Generated frames copy the chain's last frame's text-frame options.
    pub copy_frame_options: bool,
    /// Engine ADR 1022 — the chain's pages' master (the odd pages' when
    /// `evenMaster` is set); absent when the rule names none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub master: Option<String>,
    /// Engine ADR 1022 — the first page's master.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_master: Option<String>,
    /// Engine ADR 1022 — the even pages' master.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub even_master: Option<String>,
    /// Engine ADR 1022 — where the chain's first page must fall; absent for
    /// any page (`newPage`).
    #[serde(default, skip_serializing_if = "is_new_page_start")]
    pub section_start: paged_wire::SectionStartSpec,
}

fn is_new_page_start(s: &paged_wire::SectionStartSpec) -> bool {
    *s == paged_wire::SectionStartSpec::NewPage
}
