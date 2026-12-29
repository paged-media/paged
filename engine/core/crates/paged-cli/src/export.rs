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
//! file, and it exports the loaded MODEL,
//! which means a `.paged` container's native part and anything a
//! script just authored.

use std::path::Path;

use anyhow::{bail, Result};
use paged_host::{ExportFormat, PdfExportOptions};

use crate::engine::Session;
use crate::options::DocumentOptions;

/// PDF knobs. Everything else on `ExportPdfWireOptions` keeps its
/// default, which is what the Export dialog sends when its own fields
/// are untouched.
#[derive(Debug, Clone, clap::Args)]
pub struct PdfOptions {
    /// The profile the options start from: standard, print, print-marks,
    /// print-coated, print-x1a, print-x3, press, proof, small or screen, or
    /// a profile file (`house.json`, as the editor's Export dialog saves
    /// one). A flag set away from its default wins over the profile's
    /// value.
    #[arg(long, value_name = "PROFILE")]
    pub profile: Option<String>,
    /// "pdf17" (default), "pdfx4", "pdfx1a" or "pdfx3". Every PDF/X
    /// level needs a resolvable output intent — give one here or let the
    /// document's profile serve.
    #[arg(long, default_value = paged_host::export::DEFAULT_PDF_STANDARD)]
    pub standard: String,
    /// Output-intent profile NAME, resolved against what this run
    /// registered. Defaults to the document's, else the working space.
    #[arg(long)]
    pub output_intent: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    #[arg(long)]
    pub output_condition: Option<String>,
    /// Crop marks, registration marks, colour bars, page info.
    #[arg(long)]
    pub marks: bool,
    /// Crop marks alone (engine ADR 1355).
    #[arg(long)]
    pub crop_marks: bool,
    /// Registration marks alone.
    #[arg(long)]
    pub registration_marks: bool,
    /// Colour bars alone.
    #[arg(long)]
    pub color_bars: bool,
    /// Page information alone.
    #[arg(long)]
    pub page_info: bool,
    /// The marks' distance from the trim, in points (default 6).
    #[arg(long, value_name = "PT")]
    pub marks_offset: Option<f32>,
    /// A page or a range by number, e.g. `3` or `1-9` (counted from 1).
    #[arg(long, value_name = "FROM-TO")]
    pub pages: Option<String>,
    /// The document title written into the PDF, instead of the document's.
    #[arg(long, value_name = "TEXT")]
    pub title: Option<String>,
    /// Write the document's bookmarks as the PDF outline.
    #[arg(long)]
    pub bookmarks: bool,
    /// Write the PDF outline from the document's headings (paragraphs whose
    /// style maps to H1 to H6); wins over --bookmarks.
    #[arg(long)]
    pub heading_outline: bool,
    /// Create Tagged PDF: a structure tree of stories and paragraphs,
    /// as InDesign's "Create Tagged PDF" writes it.
    #[arg(long)]
    pub tagged: bool,
    /// With --tagged, the structure follows the document's articles, as
    /// InDesign's "Use for Reading Order in Tagged PDF" writes it.
    #[arg(long)]
    pub articles_reading_order: bool,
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
    /// The effective resolution above which a colour picture is resampled
    /// (default: 1.25 times --downsample-ppi).
    #[arg(long, value_name = "PPI")]
    pub downsample_above_ppi: Option<f32>,
    /// Greyscale pictures' target (default: --downsample-ppi's).
    #[arg(long, value_name = "PPI")]
    pub gray_downsample_ppi: Option<f32>,
    /// The resolution above which a greyscale picture is resampled.
    #[arg(long, value_name = "PPI")]
    pub gray_downsample_above_ppi: Option<f32>,
    /// Monochrome (1-bit) pictures' target (default: never resampled).
    #[arg(long, value_name = "PPI")]
    pub mono_downsample_ppi: Option<f32>,
    /// The resolution above which a monochrome picture is resampled.
    #[arg(long, value_name = "PPI")]
    pub mono_downsample_above_ppi: Option<f32>,
    /// How pictures are compressed: `keep` (the default: a JPEG passes
    /// through, the rest is lossless), `zip`, `jpeg` or `auto` (JPEG for
    /// continuous tone, lossless for flat art).
    #[arg(long, value_name = "KIND")]
    pub image_compression: Option<String>,
    /// JPEG quality, 1 to 100 (default 90), where a picture is
    /// JPEG-encoded.
    #[arg(long, value_name = "N")]
    pub jpeg_quality: Option<u8>,
    /// Embed a font whole when the pages use at least this percentage of
    /// its glyphs (default: always subset).
    #[arg(long, value_name = "PERCENT")]
    pub font_subset_below: Option<f32>,
    /// A font whose licence forbids embedding: `outline` (the default: its
    /// text as outlines) or `fail` (the export is refused).
    #[arg(long, value_name = "POLICY")]
    pub restricted_font_policy: Option<String>,
    /// A plain PDF's header version, 1.4 to 1.7 (the default); the PDF/X
    /// levels fix their own.
    #[arg(long, value_name = "VERSION")]
    pub pdf_version: Option<String>,
    /// No Link annotations for the document's hyperlinks.
    #[arg(long)]
    pub no_hyperlinks: bool,
    /// The document's slug area inside the media box.
    #[arg(long)]
    pub include_slug: bool,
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
    /// Where `convertToDestination` converts colours: `outputIntent` (the
    /// default: the output intent's CMYK) or `srgb` (every colour as the
    /// sRGB the document shows).
    #[arg(long, value_name = "SPACE")]
    pub color_destination: Option<String>,
    /// Which colour spaces carry their ICC profile: `all` (the default),
    /// `rgb`, `tagged` (only pictures that carry one) or `none`.
    #[arg(long, value_name = "POLICY")]
    pub icc_profiles: Option<String>,
    /// The resolution effects (shadows, glows, feathers) are drawn at
    /// (default 150).
    #[arg(long, value_name = "DPI")]
    pub effect_dpi: Option<f32>,
    /// How effect rasters are compressed: `zip` (the default, lossless) or
    /// `jpeg` (at --jpeg-quality).
    #[arg(long, value_name = "KIND")]
    pub effect_compression: Option<String>,
    /// Under `--color-destination srgb`, 100 % black ink as RGB black.
    #[arg(long)]
    pub rich_black: bool,
}

impl PdfOptions {
    /// The first of these flags that was given (away from its default), as
    /// it is spelled; `None` when all are at their defaults.
    pub fn given(&self) -> Result<Option<String>> {
        if self.profile.is_some() {
            return Ok(Some("--profile".to_string()));
        }
        let given = serde_json::to_value(self.host()?)?;
        let unset = serde_json::to_value(PdfExportOptions::default())?;
        let (Some(given), Some(unset)) = (given.as_object(), unset.as_object()) else {
            return Ok(None);
        };
        Ok(given
            .iter()
            .find(|(key, value)| unset.get(*key) != Some(value))
            .map(|(key, _)| match key.as_str() {
                "pageFrom" | "pageTo" => "--pages".to_string(),
                "hyperlinks" => "--no-hyperlinks".to_string(),
                key => {
                    let mut flag = String::from("--");
                    for c in key.chars() {
                        if c.is_ascii_uppercase() {
                            flag.push('-');
                        }
                        flag.push(c.to_ascii_lowercase());
                    }
                    flag
                }
            }))
    }

    /// The host's PDF options these flags spell.
    pub fn host(&self) -> Result<PdfExportOptions> {
        let (page_from, page_to) = match &self.pages {
            Some(spec) => {
                let (from, to) = paged_host::export::parse_page_range(spec)?;
                (Some(from), Some(to))
            }
            None => (None, None),
        };
        // A profile of paged's is the host's to apply; a file is read here,
        // where the person's own paths are.
        let file = self.profile.as_deref().filter(|p| p.ends_with(".json"));
        let flags = PdfExportOptions {
            profile: self.profile.clone().filter(|_| file.is_none()),
            standard: self.standard.clone(),
            output_intent: self.output_intent.clone(),
            output_condition: self.output_condition.clone(),
            marks: self.marks,
            crop_marks: self.crop_marks,
            registration_marks: self.registration_marks,
            color_bars: self.color_bars,
            page_info: self.page_info,
            marks_offset: self.marks_offset,
            page_from,
            page_to,
            title: self.title.clone(),
            bookmarks: self.bookmarks,
            heading_outline: self.heading_outline,
            tagged: self.tagged,
            articles_reading_order: self.articles_reading_order,
            comments: self.comments,
            bleed: self
                .bleed
                .as_deref()
                .map(paged_host::export::parse_bleed)
                .transpose()?,
            downsample_ppi: self.downsample_ppi,
            downsample_above_ppi: self.downsample_above_ppi,
            gray_downsample_ppi: self.gray_downsample_ppi,
            gray_downsample_above_ppi: self.gray_downsample_above_ppi,
            mono_downsample_ppi: self.mono_downsample_ppi,
            mono_downsample_above_ppi: self.mono_downsample_above_ppi,
            image_compression: self.image_compression.clone(),
            jpeg_quality: self.jpeg_quality,
            font_subset_below: self.font_subset_below,
            restricted_font_policy: self.restricted_font_policy.clone(),
            pdf_version: self.pdf_version.clone(),
            hyperlinks: self.no_hyperlinks.then_some(false),
            include_slug: self.include_slug,
            color_policy: self.color_policy.clone(),
            flattener: self.flattener.clone(),
            flattener_preset: self.flattener_preset.clone(),
            flatten_text: self.flatten_text.clone(),
            color_destination: self.color_destination.clone(),
            icc_profiles: self.icc_profiles.clone(),
            effect_dpi: self.effect_dpi,
            effect_compression: self.effect_compression.clone(),
            rich_black: self.rich_black.then_some(true),
        };
        Ok(match file {
            Some(path) => flags.over(&paged_host::profiles::read_pdf_profile(Path::new(path))?),
            None => flags,
        })
    }
}

pub fn run(
    doc: &Path,
    opts: &DocumentOptions,
    format: Option<&str>,
    pdf: &PdfOptions,
    out: &Path,
) -> Result<()> {
    let format = output_format(format, out)?.as_str();
    if format != "pdf" {
        if let Some(flag) = pdf.given()? {
            bail!(
                "{flag} is a PDF's option: {} is written as {format}",
                out.display()
            );
        }
    }
    let mut session = Session::new();
    if ExportFormat::parse(format) == Some(ExportFormat::Pdf) {
        opts.open_for_output(&mut session, doc)?;
    } else {
        opts.open(&mut session, doc)?;
    }
    let bytes = export_bytes(&mut session, format, pdf)?;
    write_whole(out, &bytes)?;
    println!("{} — {format}, {} bytes", out.display(), bytes.len());
    Ok(())
}

pub use paged_host::write_whole;

/// The format `out` is written in: the one asked for, else the one its
/// extension names, else PDF. A format that contradicts the extension is
/// refused: `book.idml` never receives a PDF.
fn output_format(asked: Option<&str>, out: &Path) -> Result<ExportFormat> {
    let named = ExportFormat::for_path(out).ok();
    let Some(asked) = asked else {
        return Ok(named.unwrap_or(ExportFormat::Pdf));
    };
    let Some(format) = ExportFormat::parse(asked) else {
        bail!("unsupported format {asked:?} (idml|paged|pdf)");
    };
    match named {
        Some(named) if named != format => bail!(
            "--format {format} contradicts {}, which its extension makes {named}: change one",
            out.display()
        ),
        _ => Ok(format),
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[derive(Parser)]
    struct Flags {
        #[command(flatten)]
        pdf: PdfOptions,
    }

    #[test]
    fn the_output_names_the_format() {
        let format = |asked, out: &str| output_format(asked, Path::new(out));
        assert_eq!(format(None, "book.idml").unwrap(), ExportFormat::Idml);
        assert_eq!(format(None, "book.PAGED").unwrap(), ExportFormat::Paged);
        assert_eq!(format(None, "book.pdf").unwrap(), ExportFormat::Pdf);
        for out in ["book", "/dev/stdout", "book.out"] {
            assert_eq!(format(None, out).unwrap(), ExportFormat::Pdf, "{out}");
            let idml = format(Some("idml"), out).unwrap();
            assert_eq!(idml, ExportFormat::Idml, "{out}");
        }
        assert_eq!(format(Some("pdf"), "b.pdf").unwrap(), ExportFormat::Pdf);
        let e = format(Some("pdf"), "book.idml").unwrap_err().to_string();
        assert!(e.contains("--format pdf contradicts book.idml"), "{e}");
        assert!(format(Some("docx"), "book").is_err());
    }

    /// Every PDF flag is told from its default and named as it is spelled.
    #[test]
    fn a_given_pdf_flag_is_named() {
        let given = |args: &[&str]| {
            let args = std::iter::once("t").chain(args.iter().copied());
            Flags::parse_from(args).pdf.given().unwrap()
        };
        assert_eq!(given(&[]), None);
        use clap::CommandFactory;
        for arg in Flags::command().get_arguments() {
            let Some(long) = arg.get_long().filter(|l| *l != "help") else {
                continue;
            };
            let flag = format!("--{long}");
            let args = match (arg.get_action().takes_values(), long) {
                (false, _) => vec![flag.as_str()],
                (true, "pages") => vec![flag.as_str(), "1-2"],
                (true, "bleed" | "slug") => vec![flag.as_str(), "3,3,3,3"],
                (true, "standard") => vec![flag.as_str(), "pdfx4"],
                (true, _) => vec![flag.as_str(), "3"],
            };
            assert_eq!(given(&args).as_deref(), Some(flag.as_str()));
        }
    }
}
