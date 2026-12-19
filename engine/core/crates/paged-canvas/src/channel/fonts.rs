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

//! The document's fonts (`RequestFonts`, `paged.fonts()`): each family with
//! its faces as asked for and as set, where each face is used (v92) and the
//! alerts for faces set in another.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// SDK Phase 5 (v1 sweep) — one font family/style entry derived
/// from the document's content. The parse layer doesn't carry a
/// font registry — fonts are referenced from runs + paragraph
/// styles. The accessor walks them and dedups; the result is the
/// set of typefaces *used* by the document.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontSummary {
    /// Family name (`"Open Sans"`, `"Helvetica Neue"`, …). Used as
    /// the row react-key.
    pub family: String,
    /// Number of runs/styles that reference this family. Surfaces
    /// "this font is used N times" without a full audit pass.
    pub reference_count: u32,
    /// panels.md gap 4 — `true` when the family can't be resolved to
    /// face bytes by the worker's font registry (`BytesResolver`),
    /// so the renderer substituted a fallback. The Fonts/Preflight
    /// panel flags these in red. `false` means at least one style of
    /// the family resolved.
    ///
    /// `embedded` is intentionally omitted: IDML packages reference
    /// fonts by name (the `Fonts/Font_*.xml` resource carries no face
    /// bytes), so the engine can't honestly say whether a font is
    /// "embedded" — only whether it's installed/registered. Surfacing
    /// a fabricated `embedded` flag would mislead the panel.
    #[serde(default)]
    pub is_missing: bool,
    /// W1.23 — the distinct style strings observed for this family,
    /// sorted. Populated from the document's own `FontStyle` strings
    /// (character runs + paragraph/character style defaults) unioned
    /// with the styles registered for the family via `RegisterFont`.
    /// The glyphs / fonts panel renders these as the per-family style
    /// list. Additive field (rides v35) — `#[serde(default)]` keeps the
    /// wire backward-compatible, so an older consumer that doesn't know
    /// the field reads an empty list.
    #[serde(default)]
    pub styles: Vec<String>,
    /// v91 (engine ADR 1389) — each face the text asks of the family (its
    /// style, `None` for unstyled runs) and the face that sets it: the
    /// family's own, or, for a missing family, the fallback face's family
    /// and style.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub faces: Vec<FontFaceResolution>,
}

/// v91 (engine ADR 1389) — a face the text asks for and the face that sets
/// it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontFaceResolution {
    /// The style the runs ask for (`Bold`, `Italic`, …); `None` unstyled.
    pub requested_style: Option<String>,
    /// The family and style of the face that sets them; `None` when no
    /// face does (no fallback face either) or its name cannot be read.
    pub resolved_family: Option<String>,
    pub resolved_style: Option<String>,
    /// The face is not the family's own: a substitute sets the text.
    pub substituted: bool,
    /// Runs set in this face.
    pub runs: u32,
    /// v92 (engine ADR 1394) — the pages whose text asks for this face, in
    /// page order: each page a paragraph holding such a run starts on (a
    /// cell's or a footnote's run counts for its host paragraph). Empty
    /// when none is laid out (overset, or a parent spread's story).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub pages: Vec<String>,
    /// v92 (engine ADR 1394) — the first run that asks for it, in story
    /// order: where a panel opens the face's issue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub first_use: Option<FontUse>,
}

/// v92 (engine ADR 1394) — where a face is first asked for: a story and the
/// character its run starts at (story characters, no paragraph separators,
/// as every story range counts; a cell's or a footnote's run: its host
/// paragraph's start).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontUse {
    pub story_id: String,
    pub offset: u32,
}

/// v91 (engine ADR 1389) — a missing face, as a load reports it: the family
/// and style the text asks for, the face that sets it instead, and how
/// many runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontAlert {
    pub family: String,
    pub requested_style: Option<String>,
    pub resolved_family: Option<String>,
    pub resolved_style: Option<String>,
    pub runs: u32,
}
