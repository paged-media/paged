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

//! `paged export` — IDML, `.paged`, or PDF, from the editor's own
//! exporters, through the host's export (engine ADR 1317).
//!
//! PDF goes through the same begin/page/finish session the editor's
//! Export dialog drives, so the CLI and the dialog produce the same
//! file — and, unlike `paged-export`, it exports the loaded MODEL,
//! which means a `.paged` container's native part and anything a
//! script just authored.

use std::path::Path;

use anyhow::{bail, Context, Result};
use paged_host::{ExportFormat, PdfExportOptions};

use crate::engine::Session;
use crate::options::DocumentOptions;

/// PDF knobs. Everything else on `ExportPdfWireOptions` keeps its
/// default, which is what the Export dialog sends when its own fields
/// are untouched.
#[derive(Debug, Clone, clap::Args)]
pub struct PdfOptions {
    /// A named export profile the options start from: standard, print,
    /// print-marks, print-x1a, print-x3 or screen. A flag set away from
    /// its default wins over the profile's value.
    #[arg(long, value_name = "PROFILE")]
    pub profile: Option<String>,
    /// "pdf17" (default), "pdfx4", "pdfx1a" or "pdfx3". Every PDF/X
    /// level needs a resolvable output intent — give one here or let the
    /// document's profile serve.
    #[arg(long, default_value = paged_host::export::DEFAULT_PDF_STANDARD)]
    pub standard: String,
    /// Output-intent profile NAME, resolved against what this run
    /// registered. Defaults to the working space.
    #[arg(long)]
    pub output_intent: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    #[arg(long)]
    pub output_condition: Option<String>,
    /// Crop marks, registration marks, colour bars, page info.
    #[arg(long)]
    pub marks: bool,
    /// 0-based inclusive page range, e.g. `0-9`.
    #[arg(long, value_name = "FROM-TO")]
    pub pages: Option<String>,
    /// Write the document's bookmarks as the PDF outline.
    #[arg(long)]
    pub bookmarks: bool,
    /// Create Tagged PDF: a structure tree of stories and paragraphs,
    /// as InDesign's "Create Tagged PDF" writes it.
    #[arg(long)]
    pub tagged: bool,
    /// Write the document's comments as PDF annotations (engine ADR 1055):
    /// a note per thread, its replies, and a resolved thread's review
    /// state, as Acrobat's Comment tool writes them.
    #[arg(long)]
    pub comments: bool,
    /// The bleed, `TOP,INSIDE,BOTTOM,OUTSIDE` in points, instead of the
    /// document's.
    #[arg(long, value_name = "T,I,B,O")]
    pub bleed: Option<String>,
    /// Resample pictures above this effective resolution, in pixels per
    /// inch.
    #[arg(long, value_name = "PPI")]
    pub downsample_ppi: Option<f32>,
    /// `preserveNumbers` (the default) or `convertToDestination`.
    #[arg(long, value_name = "POLICY")]
    pub color_policy: Option<String>,
    /// How a pdfx1a or pdfx3 export flattens transparency: `vector`
    /// (opaque pieces where the colours allow, an image of the page
    /// elsewhere) or `raster`. Without one, a page that holds
    /// transparency is refused.
    #[arg(long, value_name = "KIND")]
    pub flattener: Option<String>,
    /// The flattener's resolutions: `high` (the default), `medium` or
    /// `low`.
    #[arg(long, value_name = "PRESET")]
    pub flattener_preset: Option<String>,
    /// Text on a flattened page: `live` (the default) or `outlines`.
    #[arg(long, value_name = "POLICY")]
    pub flatten_text: Option<String>,
}

impl PdfOptions {
    /// The host's PDF options these flags spell.
    pub fn host(&self) -> Result<PdfExportOptions> {
        let (page_from, page_to) = match &self.pages {
            Some(spec) => {
                let (from, to) = paged_host::export::parse_page_range(spec)?;
                (Some(from), Some(to))
            }
            None => (None, None),
        };
        Ok(PdfExportOptions {
            profile: self.profile.clone(),
            standard: self.standard.clone(),
            output_intent: self.output_intent.clone(),
            output_condition: self.output_condition.clone(),
            marks: self.marks,
            page_from,
            page_to,
            bookmarks: self.bookmarks,
            tagged: self.tagged,
            comments: self.comments,
            bleed: self
                .bleed
                .as_deref()
                .map(paged_host::export::parse_bleed)
                .transpose()?,
            downsample_ppi: self.downsample_ppi,
            color_policy: self.color_policy.clone(),
            flattener: self.flattener.clone(),
            flattener_preset: self.flattener_preset.clone(),
            flatten_text: self.flatten_text.clone(),
        })
    }
}

pub fn run(
    doc: &Path,
    opts: &DocumentOptions,
    format: &str,
    pdf: &PdfOptions,
    out: &Path,
) -> Result<()> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    let bytes = export_bytes(&mut session, format, pdf)?;
    std::fs::write(out, &bytes).with_context(|| format!("write {}", out.display()))?;
    println!("{} — {format}, {} bytes", out.display(), bytes.len());
    Ok(())
}

/// The format a path names, so `-o out.pdf` needs no second flag.
pub fn format_for(path: &Path) -> Result<&'static str> {
    Ok(ExportFormat::for_path(path)?.as_str())
}

/// Export the session's CURRENT model — which is the point: after
/// `paged script` has authored into it, this writes what the script
/// made, not what was loaded. The PDF flags are read only for a PDF.
pub fn export_bytes(session: &mut Session, format: &str, pdf: &PdfOptions) -> Result<Vec<u8>> {
    let Some(format) = ExportFormat::parse(format) else {
        bail!("unsupported format {format:?} (idml|paged|pdf)");
    };
    let options = match format {
        ExportFormat::Pdf => pdf.host()?,
        ExportFormat::Idml | ExportFormat::Paged => PdfExportOptions::default(),
    };
    Ok(paged_host::export::export(session, format, &options)?)
}
