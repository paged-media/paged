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

//! A story's summary (`RequestStories`, `paged.stories()`): its counts,
//! where it overflows, and (v92) its excerpt, frames and pages.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::StoryGrowRule;

/// Where a story's flow overran its frame chain — the first-class overset
/// **continuation** the engine records (`paged_flow::Overset::Remains`, via
/// `RenderDiagnostics::overset_continuations()`). Lets the editor jump the
/// caret to the first clipped line / show "overset at ¶N line M" instead of
/// only a boolean overset badge. Addresses match the layout stream
/// (`paragraph` within the story's body flow, `line` within that paragraph).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct OversetAt {
    pub paragraph: u32,
    pub line: u32,
}

/// SDK Phase 3 — one story's identity + total character length.
/// Surfaced by `CanvasModel::stories()` and the `paged.stories()`
/// script host function so consumers can pick valid character
/// ranges (e.g. `[0, length)` is always a well-formed StoryRange).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StorySummary {
    /// IDML `Self` id (`Story/u123`).
    pub self_id: String,
    /// Total character count across every `CharacterRun.text` in
    /// every paragraph. The largest valid `StoryRange.end`.
    pub character_count: u32,
    /// Number of paragraphs. Useful for binding-renderer fallbacks
    /// that want to address "the whole story" without computing
    /// the character count.
    pub paragraph_count: u32,
    /// panels.md gap 1 — `true` when this story's text overflowed the
    /// last frame in its chain at build time (overset). Derived from
    /// the build's `OversetTextDropped` diagnostics; drives the
    /// Preflight panel + the red "+" overset badge on the frame.
    #[serde(default)]
    pub overset: bool,
    /// When `overset`, *where* the flow overran — the continuation cursor
    /// (`OversetAt`). `None` when the story fits. Additive/optional, so an
    /// older client that ignores it still reads the `overset` flag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overset_at: Option<OversetAt>,
    /// The table cells in this story whose text does not fit their row, each
    /// by its table and template row and column (data ADR 564). Empty when
    /// none does. Additive on 77 (governance rule 1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overset_cells: Vec<OversetCellAt>,
    /// v65 (thoughts ADR 026) — the story's grow rule, in the shape
    /// `Mutation::SetFlowGrowRule` takes (`grow` is always `true` here:
    /// a cleared rule reads as `None`). `None` = a fixed chain.
    #[serde(default)]
    pub grow_rule: Option<StoryGrowRule>,
    /// v92 (engine ADR 1390) — the story's first words, whitespace
    /// collapsed: what a list of stories shows.
    #[serde(default)]
    pub excerpt: String,
    /// v92 — the frames it flows through, in thread order.
    #[serde(default)]
    pub frames: Vec<String>,
    /// v92 — the pages its frames are on, each once, in page order.
    #[serde(default)]
    pub pages: Vec<String>,
    /// Engine ADR 1583 — the text variables its text shows, its tables'
    /// cells included, each once: the ids `RunContent.textVariable` names.
    /// Empty where it shows none. Additive.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_variables: Vec<String>,
}

/// One table cell whose text does not fit its row ([`StorySummary::overset_cells`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct OversetCellAt {
    /// The table's `Self`.
    pub table: String,
    pub row: u32,
    pub column: u32,
}
