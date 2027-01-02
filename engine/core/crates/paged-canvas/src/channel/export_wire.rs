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
    /// registered profile registry. `None` ⇒ the document's own
    /// (`SetColorSettings`), else the active working space profile.
    #[serde(default)]
    pub output_intent_profile: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    #[serde(default)]
    pub output_condition: Option<String>,
    /// "preserveNumbers" (default) | "convertToDestination".
    #[serde(default)]
    pub color_policy: Option<String>,
    /// Engine ADR 1377 — where "convertToDestination" converts colours:
    /// "outputIntent" (default: the output intent's CMYK) | "srgb" (every
    /// colour as the sRGB the document shows, transparency blended in
    /// RGB).
    #[serde(default)]
    pub color_destination: Option<String>,
    /// Engine ADR 1377 — which colour spaces carry their ICC profile:
    /// "all" (default) | "rgb" (RGB colours and pictures that carry one) |
    /// "tagged" (pictures that carry one) | "none". A PDF/X level keeps
    /// the profiles it requires.
    #[serde(default)]
    pub icc_profiles: Option<String>,
    /// Engine ADR 1377 — under "srgb", 100 % black ink as RGB black.
    #[serde(default)]
    pub rich_black: Option<bool>,
    /// 0-based inclusive page range; both `None` = all pages.
    #[serde(default)]
    pub page_from: Option<u32>,
    #[serde(default)]
    pub page_to: Option<u32>,
    /// The pages by their 0-based indices, in the place of the range: the
    /// file holds them in document order.
    #[serde(default)]
    pub pages: Option<Vec<u32>>,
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
    /// Engine ADR 1355 — the effective ppi above which a colour picture
    /// is resampled to `downsamplePpi`; `None` = 1.25 × the target.
    #[serde(default)]
    pub downsample_above_ppi: Option<f32>,
    /// Greyscale pictures' target and threshold; `None` = the colour ones.
    #[serde(default)]
    pub gray_downsample_ppi: Option<f32>,
    #[serde(default)]
    pub gray_downsample_above_ppi: Option<f32>,
    /// Monochrome (1-bit) pictures' target and threshold; `None` = never
    /// resampled.
    #[serde(default)]
    pub mono_downsample_ppi: Option<f32>,
    #[serde(default)]
    pub mono_downsample_above_ppi: Option<f32>,
    /// "keep" (default: a JPEG passes through, the rest Flate) |
    /// "zip" | "jpeg" | "auto" (JPEG for continuous tone, Flate for
    /// flat art).
    #[serde(default)]
    pub image_compression: Option<String>,
    /// JPEG quality, 1-100, where a picture is JPEG-encoded (default 90).
    #[serde(default)]
    pub jpeg_quality: Option<u8>,
    /// Engine ADR 1355 — embed a font whole when the pages use at least
    /// this percentage of its glyphs; `None` = always subset.
    #[serde(default)]
    pub font_subset_below: Option<f32>,
    /// Engine ADR 1355 — a plain PDF's header version, "1.4" to "1.7"
    /// (the default); the PDF/X levels fix their own.
    #[serde(default)]
    pub pdf_version: Option<String>,
    /// Engine ADR 1355 — the document's hyperlinks as Link annotations;
    /// `None` = yes.
    #[serde(default)]
    pub hyperlinks: Option<bool>,
    /// Engine ADR 1355 — the document's slug area inside the media box.
    #[serde(default)]
    pub include_slug: bool,
    /// Raster resolution for effect soft-mask stamps (default 150).
    #[serde(default)]
    pub effect_dpi: Option<f32>,
    /// Engine ADR 1377 — how effect rasters are compressed: "zip"
    /// (default, lossless) | "jpeg" (at `jpegQuality`).
    #[serde(default)]
    pub effect_compression: Option<String>,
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
    /// Engine ADR 1500 — InDesign's "Use for Reading Order in Tagged PDF":
    /// a tagged PDF's structure follows the document's articles, each an
    /// Article holding its members in order (a text frame's story, a
    /// graphic as a Figure), then the stories no article holds. Off: the
    /// stories in document order. Read only with `tagged`.
    #[serde(default)]
    pub articles_reading_order: bool,
}

/// One file an IDML export's image links point at — the wire form of
/// `idml_export::ExportedLink` (see `IdmlExported.links`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ExportedLinkWire {
    /// The basename the `<Link>` was written with (decoded: the name on
    /// disk).
    pub file_name: String,
    /// The URI the model held for the asset — empty for an image that
    /// existed only as bytes (its name was minted from the frame id).
    pub source_uri: String,
    /// Whether `bytes` carries the image's encoded file. `false` for a
    /// link-only frame: the host copies the file from `source_uri`.
    pub has_bytes: bool,
    #[tsify(type = "number[]")]
    pub bytes: super::ByteBuf,
}
