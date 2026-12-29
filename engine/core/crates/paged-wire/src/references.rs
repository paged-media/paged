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

//! The arguments of Word's document structure (engine ADR 1022): a section's
//! start, a cross-reference and a table of contents' levels.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Engine ADR 1022 — where a growing chain's first page must fall (Word's
/// section break type).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum SectionStartSpec {
    /// Any page (Word's "next page").
    #[default]
    NewPage,
    /// An odd-numbered page: a blank page goes in front otherwise.
    OddPage,
    /// An even-numbered page: a blank page goes in front otherwise.
    EvenPage,
}

/// Engine ADR 1022 — what a cross-reference points at: a bookmark (a text
/// destination, by its name or `Self`), or a paragraph of a story (a
/// heading), which gets a hidden `_Ref` bookmark of its own as Word gives it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CrossReferenceTarget {
    #[serde(default)]
    pub bookmark: Option<String>,
    #[serde(default)]
    pub story_id: Option<String>,
    #[serde(default)]
    pub paragraph: Option<u32>,
}

/// Engine ADR 1022 — what a cross-reference says (Word's "Insert reference
/// to").
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum CrossReferenceKind {
    /// The target's text (`REF`).
    #[default]
    Text,
    /// The target's page number (`PAGEREF`).
    PageNumber,
    /// "above" / "below", or "on page N" from another page (`PAGEREF \p`).
    AboveBelow,
}

/// Engine ADR 1022 — one level of a table of contents: paragraphs in
/// `style` (a `ParagraphStyle/…` id) become entries at `level` (1 = top).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct TocLevelSpec {
    pub style: String,
    pub level: u32,
}
