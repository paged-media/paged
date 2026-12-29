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

//! The import report: what opening a deck found, beside the document.

use pptx_core::loss::LossEntry;
use serde::Serialize;

/// What an import produced beside the document.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Slide size in pt.
    pub width: f64,
    pub height: f64,
    pub slides: Vec<SlideReport>,
    /// Font families the deck's text uses (the host must have them).
    pub fonts: Vec<String>,
    /// The faces the deck embeds, and which of them the document may use.
    pub embedded_fonts: Vec<FaceReport>,
    /// The deck's charts and their workbooks (ADR 715).
    pub charts: Vec<ChartReport>,
    /// What the import could not carry (engine ADR 1097: `paged_loss`
    /// entries, codes `pptx.*`). A report kept by an older version holds
    /// plain sentences; the bundle reads both.
    pub diagnostics: Vec<LossEntry>,
}

/// One embedded face: a style of a typeface the deck embeds.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceReport {
    /// The typeface the deck's text names.
    pub family: String,
    /// `Regular`, `Bold`, `Italic` or `Bold Italic` (a run's `FontStyle`).
    pub style: String,
    pub part: String,
    /// `editable` (the document uses it), or why it is not used:
    /// `previewAndPrint`, `restricted`, `bitmapOnly`, `sitesOnly`,
    /// `unreadable`, `missing`.
    #[serde(rename = "use")]
    pub use_: &'static str,
    /// OS/2 `fsType` (the embedding permissions), when the part was read.
    pub fs_type: Option<u16>,
    /// The face holds only the glyphs the deck uses.
    pub subset: bool,
}

/// One slide, addressed by the page id it opens as.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideReport {
    pub page_id: String,
    /// The source slide part (`ppt/slides/slide3.xml`).
    pub part: String,
    pub hidden: bool,
    pub notes: Option<String>,
    pub transition: Option<pptx_core::Transition>,
    /// The slide's `p:timing` element as written, kept for export.
    pub timing_xml: Option<String>,
    /// Its top-level items, bottom to top.
    pub items: Vec<ItemReport>,
    /// Its review comments (modern and legacy). The document holds them as
    /// comment threads (engine ADR 1055).
    pub comments: Vec<pptx_core::Comment>,
}

/// A top-level item: the page element it became and where it sits.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemReport {
    pub name: String,
    /// Wire element kind (`polygon`, `rectangle`, `textFrame`, `group`).
    pub kind: String,
    /// The element's `Self` id.
    pub id: String,
    /// Page-space bounds of its outline (l, t, r, b), pt.
    pub bounds: [f64; 4],
    /// PowerPoint's `cNvPr id`.
    pub shape_id: u32,
    /// Placeholder type and idx, when it fills one.
    pub placeholder: Option<(String, Option<u32>)>,
}

/// One chart part of an imported deck and its workbook, a part of the
/// document ([`crate::parts::Charts`]).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartReport {
    pub part: String,
    pub origin: slide_sheet::Origin,
    /// The embedded workbook's part, when the chart has one.
    pub embedded_part: Option<String>,
    /// `slide` (PowerPoint's layout from the values) or `sheet` (paged.sheet's
    /// chart engine).
    pub drawn_by: &'static str,
}
