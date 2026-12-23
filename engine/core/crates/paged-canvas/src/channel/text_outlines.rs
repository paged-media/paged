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

//! `RequestTextOutlines`' reply.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::{PageId, PathAnchorTriple};

/// v66 (RFI C-69) — `RequestTextOutlines` reply payload: the frame's
/// composed glyphs as closed outlines, in PAGE space (the space
/// `insertPath` takes), grouped into one run per fill colour so each
/// becomes one compound path. Outlines are exactly the shapes the
/// renderer fills (the same `FillPath` commands), so what is inserted
/// looks like what was on screen. Stroked text, gradients on text and
/// overset text are not included; `skipped_glyphs` and `overset` say so.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextOutlinesResult {
    pub id: crate::element_selection::ElementId,
    pub page_id: PageId,
    pub runs: Vec<TextOutlineRun>,
    /// Glyphs left out (stroked, or a non-solid paint).
    #[serde(default)]
    pub skipped_glyphs: u32,
    /// The frame's story has text no frame shows.
    #[serde(default)]
    pub overset: bool,
    /// The other frames of its thread: what they show is not in `runs`.
    #[serde(default)]
    pub thread: Vec<crate::element_selection::ElementId>,
}

/// One fill colour's glyph outlines (see [`TextOutlinesResult`]).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextOutlineRun {
    /// sRGB, 0..1 — the colour the renderer filled with.
    pub rgb: [f32; 3],
    /// The CMYK the paint carried, 0..1, when it was a process colour.
    #[serde(default)]
    pub cmyk: Option<[f32; 4]>,
    pub anchors: Vec<PathAnchorTriple>,
    pub subpath_starts: Vec<u32>,
    pub glyphs: u32,
}
