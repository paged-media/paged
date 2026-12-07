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

//! Concept 3 — PDF export options as the dialog sends them. Every field
//! is optional or defaulted so the wire stays forward-compatible; the
//! worker maps it onto `paged_export_pdf::ExportOptions`.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfWireOptions {
    /// "pdf17" (default) | "pdfx4" | "pdfx1a" | "pdfx3" (engine ADR
    /// 1335). Every PDF/X level needs an output intent.
    #[serde(default)]
    pub standard: Option<String>,
    /// Engine ADR 1336 — how a "pdfx1a" or "pdfx3" export flattens
    /// transparency: "vector" (opaque pieces where the colours allow,
    /// an image of the page elsewhere) | "raster" (an image wherever
    /// transparency acts) | "none" (the default: a page that holds
    /// transparency is refused). The other standards ignore it.
    #[serde(default)]
    pub flattener: Option<String>,
    /// The flattener's resolutions: "high" (default) | "medium" | "low".
    #[serde(default)]
    pub flattener_preset: Option<String>,
    /// Text on a flattened page: "live" (default) | "outlines".
    #[serde(default)]
    pub flatten_text: Option<String>,
    /// Output-intent profile NAME, resolved against the worker's
    /// registered profile registry. `None` ⇒ the active working
    /// space profile.
    #[serde(default)]
    pub output_intent_profile: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    #[serde(default)]
    pub output_condition: Option<String>,
    /// "preserveNumbers" (default) | "convertToDestination".
    #[serde(default)]
    pub color_policy: Option<String>,
    /// 0-based inclusive page range; both `None` = all pages.
    #[serde(default)]
    pub page_from: Option<u32>,
    #[serde(default)]
    pub page_to: Option<u32>,
    #[serde(default)]
    pub crop_marks: bool,
    #[serde(default)]
    pub registration_marks: bool,
    #[serde(default)]
    pub color_bars: bool,
    #[serde(default)]
    pub page_info: bool,
    #[serde(default)]
    pub marks_offset_pt: Option<f32>,
    /// Bleed override in pt (top, inside/left, bottom,
    /// outside/right); `None` = the document's declared bleed.
    #[serde(default)]
    pub bleed_override_pt: Option<[f32; 4]>,
    /// Resample images above this effective ppi; `None` = never.
    #[serde(default)]
    pub downsample_ppi: Option<f32>,
    /// Raster resolution for effect soft-mask stamps (default 150).
    #[serde(default)]
    pub effect_dpi: Option<f32>,
    /// "outline" (default) | "fail".
    #[serde(default)]
    pub restricted_font_policy: Option<String>,
    /// Document title for Info/XMP.
    #[serde(default)]
    pub title: Option<String>,
    /// ADR 171 — write the document's bookmarks as the PDF's outline
    /// (InDesign's Include Bookmarks). Off by default, as in InDesign's
    /// print presets.
    #[serde(default)]
    pub bookmarks: bool,
    /// Engine ADR 1054 — write the PDF's outline from the document's
    /// headings (paragraphs whose style role-maps to `H1`-`H6`, nested by
    /// level) instead of its bookmarks: Word's "Create bookmarks using
    /// Headings". Off by default; takes precedence over `bookmarks`.
    #[serde(default)]
    pub heading_outline: bool,
    /// Engine ADR 1055 — write the document's comments as PDF annotations:
    /// a Text annotation per thread at its place, a reply annotation per
    /// reply, a review-state annotation for a resolved thread, as Acrobat's
    /// Comment tool writes them. Off by default, so a file sent for print
    /// carries no review remarks.
    #[serde(default)]
    pub comments: bool,
    /// ADR 182 — Create Tagged PDF: the document's logical structure
    /// (stories and their paragraphs) with `/MarkInfo` and `/Lang`. Off
    /// by default, as in InDesign's print presets.
    #[serde(default)]
    pub tagged: bool,
}
