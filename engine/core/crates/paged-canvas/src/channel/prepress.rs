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

//! The prepress reads on the wire: the Ink Manager's ink rows, a page's
//! ink coverage and (v92, engine ADR 1391) the inks at a point.

use paged_renderer::PageId;
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Concept 2 — one ink row for the Ink Manager: a spot swatch's
/// identity + its OUTPUT-TIME settings. Converting to process or
/// aliasing never edits the swatch itself (AC-8) — these are
/// separations decisions consumed by Concept 3's export encoding
/// (and, for `useStandardLabForSpots`, by the preview resolver).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkSummary {
    /// The spot swatch's `Color/<id>`.
    pub spot_id: String,
    /// The ink/colourant name (the swatch name — for spots this IS
    /// the colourant identity).
    pub name: String,
    pub convert_to_process: bool,
    /// Output as another ink's plate (`Color/<id>` of the alias
    /// target). `None` = own plate.
    pub alias_to: Option<String>,
}

/// §21 advanced prepress — one ink plate's coverage on one page.
///
/// `area_pct` is the share of the WHOLE page this plate puts any ink
/// on — the "does this plate earn its pass on press" number.
/// `max_tint_pct` / `mean_tint_pct` describe how heavily, over the
/// inked pixels only.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlateCoverageSummary {
    /// `"cyan"` / `"magenta"` / `"yellow"` / `"black"` for the process
    /// inks; the spot swatch's `Color/<id>` for a named ink — the same
    /// id `InkSummary::spot_id` uses, so the Ink Manager and this
    /// surface address the same ink.
    pub ink_id: String,
    /// Display name: `"Cyan"` … `"Black"`, or the spot swatch's
    /// palette name (falling back to its id).
    pub name: String,
    pub is_spot: bool,
    pub area_pct: f32,
    pub max_tint_pct: f32,
    pub mean_tint_pct: f32,
}

/// §21 advanced prepress — one page's ink-coverage reading, produced
/// by rasterising the page and reading the CPU rasterizer's per-ink
/// plane state.
///
/// # Read `separated_pct` before quoting any other number
///
/// The raster lane only decomposes a pixel into inks when the draw
/// that made it carried a CMYK or spot swatch. Placed images, RGB and
/// Lab swatches, gradients, and anything inside a blend group carry no
/// ink decomposition — those pixels are **unknown**, not blank, and
/// every statistic below excludes them. `separatedPct` is how much of
/// the page was actually measured. A `maxTacPct` of 340 over a
/// `separatedPct` of 4 is a statement about 4% of the page.
///
/// Nothing here estimates the unknown pixels. The renderer's RGB→CMYK
/// map is 100%-GCR (a rich black inverts to K-only / 100% TAC where a
/// real coated profile gives ~300%), so folding it in would make the
/// headline figure confidently wrong exactly where operators check it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkCoverageSummary {
    pub page_id: PageId,
    pub page_index: u32,
    /// Whether the page has an ink lane. Always `true` since engine
    /// ADR 1380: a CMYK or spot swatch keeps its inks with or without a
    /// CMYK working profile, so the figures below are the document's
    /// numbers. An engine before it answered `false` without a profile,
    /// every figure then structurally zero, which a surface must not
    /// render as a page of RGB artwork.
    pub separation_available: bool,
    /// Sampling resolution of the analysis render, in dpi. An area
    /// measurement is dpi-independent for solid tints; anti-aliased
    /// edges dilute their ink with the paper they partly cover, so
    /// sub-pixel hairlines under-report. Check hairline rich blacks
    /// against `SwatchSummary::totalAreaCoveragePct`, which is exact.
    pub analysis_dpi: f32,
    /// The total-area-coverage limit `overLimitPixels` was counted
    /// against, in percent.
    pub limit_pct: f32,
    pub total_pixels: u32,
    pub separated_pixels: u32,
    /// `separatedPixels / totalPixels`, 0..=100. The honesty
    /// denominator — see the type docs.
    pub separated_pct: f32,
    pub max_tac_pct: f32,
    pub mean_tac_pct: f32,
    pub over_limit_pixels: u32,
    /// Share of the SEPARATED pixels over the limit, 0..=100.
    pub over_limit_pct: f32,
    /// Four process plates always, then one per spot ink used on the
    /// page. A blank process plate still appears — "Cyan: 0%" is
    /// itself a reading.
    pub plates: Vec<PlateCoverageSummary>,
    /// 81 counts over the separated pixels, bucket `i` covering
    /// `[i·10%, (i+1)·10%)` of total area coverage (so 0–800%, which
    /// leaves room for spot plates above the 400% process ceiling).
    /// Lets a panel re-threshold the ink limit with a slider and no
    /// re-render.
    pub histogram: Vec<u32>,
}

/// v92 (engine ADR 1391) — one plate's ink at a point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkAtPlate {
    /// As [`PlateCoverageSummary::ink_id`]: a process ink's name in lower
    /// case, a spot plate's swatch id.
    pub ink_id: String,
    /// Display name, as [`PlateCoverageSummary::name`].
    pub name: String,
    pub is_spot: bool,
    /// The plate's tint at the point, 0..=100.
    pub tint_pct: f32,
}

/// v92 (engine ADR 1391) — `RequestInkAt`'s reply: the inks the press puts
/// down at a point of a page, read off the separations plate view (knockout
/// and overprint as printed, the Ink Manager's routing applied).
///
/// `unmeasuredPct` is how much of the pixel is content the plates cannot
/// measure (an RGB or Lab colour, a gradient, a picture, an effect): above
/// 0, `totalPct` counts the measured inks only and is a floor, not the
/// reading.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkAtReading {
    pub page_id: PageId,
    /// The point read, page pt.
    pub point: (f32, f32),
    /// Every plate the page puts ink on after the Ink Manager's routing:
    /// the four process plates, then the spot plates.
    pub plates: Vec<InkAtPlate>,
    /// Total area coverage at the point, percent: the plates' tints summed.
    pub total_pct: f32,
    /// 0..=100 — see the type docs.
    pub unmeasured_pct: f32,
}
