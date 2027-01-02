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

//! The option types of paged's document operations, defined once for every
//! surface (engine ADRs 1317, 1323).
//!
//! The command line's flags fill them, a script's option object
//! deserialises into them (camelCase keys, defaults for absent keys, an
//! unknown key refused), and a host takes them through [`DocumentHost`]
//! (crate::DocumentHost). They are plain data, here so that every surface
//! reaches the same types, the wasm-clean script runtime among them;
//! `paged-host` re-exports each where it always named it and keeps the
//! checks that read files.
//!
//! A path in an option is the host's: a file-system path on the command
//! line, a sandbox path in a script (the host maps it through its mounts).

use std::path::PathBuf;

use paged_canvas::channel::ExportPdfWireOptions;
use paged_canvas::template::{FieldValue, TemplateFieldValue};
use serde::{Deserialize, Serialize};

/// How a document opens: the assets it opens with and whether it opens as
/// an untitled copy. The command line's document flags (`--fonts`,
/// `--font-family`, `--font`, `--no-default-font`, `--cmyk-profile`,
/// `--font-folder`, `--no-system-fonts`, `--link-folder`, `--link-map`)
/// fill the assets; a script's option object deserialises into all of it
/// (`copy`, `fonts`, `fontFamily`, `font`, `noDefaultFont`, `cmykProfile`,
/// `fontFolders`, `noSystemFonts`, `linkFolders`, `linkMap`, `saveTo`,
/// `pdf`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOptions {
    /// Open an untitled copy: the document has no path until it is saved,
    /// so a template is never overwritten by accident.
    pub copy: bool,
    /// Font files or directories; a directory is read one level deep and
    /// each face is asked for its own family name.
    pub fonts: Vec<PathBuf>,
    /// `NAME[/STYLE]=PATH` bindings of a family (and optionally a style)
    /// to a file ([`FontBinding`]). They win over `fonts` for the same
    /// family and style.
    pub font_family: Vec<String>,
    /// The fallback face for text no registered family answers for.
    /// Absent, the host's bundled face stands in.
    pub font: Option<PathBuf>,
    /// No fallback face at all: text no registered family answers for is
    /// not set, and the host says so.
    pub no_default_font: bool,
    /// A CMYK profile: a file path, or a name resolved against the
    /// installed profiles. Absent, `PAGED_CMYK_PROFILE`, then the profile
    /// the document was saved with, then the one it declares, become the
    /// working space (engine ADR 1525); absent all, colour is naive maths.
    pub cmyk_profile: Option<String>,
    /// Folders of faces the host's font registry serves on demand (engine
    /// ADR 1331): a face is read when a document asks for its family, not
    /// at the open. Searched after the document's own `Document fonts/`
    /// and before the system's fonts.
    pub font_folders: Vec<PathBuf>,
    /// Leave the system's font folders out of the registry: only what the
    /// options name and the document's `Document fonts/` serve.
    pub no_system_fonts: bool,
    /// Folders a link is looked for in when it is not where it says (engine
    /// ADR 1330): its relative path below each, then its file name in each.
    pub link_folders: Vec<PathBuf>,
    /// `FROM=TO` path maps: a link whose path starts with `FROM` is looked
    /// for with `TO` in its place (a folder of another machine, a drive
    /// letter, a sandbox path) before anywhere else but its own path.
    pub link_map: Vec<String>,
    /// The file the document takes as its own instead of the one it is read
    /// from: its name, and where saving it in place writes (engine ADR
    /// 1332). Absent, the document is the file it was read from.
    pub save_to: Option<PathBuf>,
    /// How a PDF opens as a document. Read for a PDF (or an Illustrator
    /// file) only.
    pub pdf: PdfOpenOptions,
    /// The language the numbers and dates of a CSV file are read in when it
    /// opens as a document (`de-DE`). Absent, the one the file shows.
    pub csv_locale: Option<String>,
    /// When set, the only folders a document's links are read from (engine
    /// ADR 1366): a link found anywhere else is missing. A server's host
    /// sets it (an application host adds its mounts and the operator's
    /// link folders); a script's options never carry it. Absent, a link is
    /// read wherever it is, as on the operator's own machine.
    #[serde(skip)]
    pub link_roots: Option<Vec<PathBuf>>,
    /// The document is opened to be written out, not edited (engine ADR
    /// 1512): it is laid out once, as the exports draw it. A command that
    /// only exports, renders or checks sets it; a script's options never
    /// carry it.
    #[serde(skip)]
    pub for_output: bool,
}

/// How a PDF opens as a document (publish ADR 661): the arguments of the
/// editor's `importPdf` command. What is not said is the host's setting,
/// else the default named here.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PdfOpenOptions {
    /// `editable` (the default) or `image`.
    pub mode: Option<PdfOpenMode>,
    /// Read only the first pages, at least one. Absent, all of them.
    pub max_pages: Option<std::num::NonZeroU32>,
    /// Bring the review comments (the default).
    pub comments: Option<bool>,
}

/// How the pages of a PDF arrive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfOpenMode {
    /// Live text, pictures and drawing.
    Editable,
    /// Every page as a picture of itself.
    Image,
}

impl PdfOpenOptions {
    /// These options, with `base`'s where they say nothing.
    pub fn or(self, base: PdfOpenOptions) -> PdfOpenOptions {
        PdfOpenOptions {
            mode: self.mode.or(base.mode),
            max_pages: self.max_pages.or(base.max_pages),
            comments: self.comments.or(base.comments),
        }
    }
}

/// One `FROM=TO` entry of [`OpenOptions::link_map`]: `None` without the
/// `=` or with an empty side.
pub fn parse_link_map(spec: &str) -> Option<(String, PathBuf)> {
    let (from, to) = spec.split_once('=')?;
    let (from, to) = (from.trim(), to.trim());
    (!from.is_empty() && !to.is_empty()).then(|| (from.to_string(), PathBuf::from(to)))
}

/// One `NAME[/STYLE]=PATH` binding of a family, and optionally a style,
/// to a face file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontBinding {
    pub family: String,
    pub style: Option<String>,
    pub path: PathBuf,
}

impl FontBinding {
    /// `spec` read as `NAME[/STYLE]=PATH`; `None` without the `=`.
    pub fn parse(spec: &str) -> Option<FontBinding> {
        let (name, path) = spec.split_once('=')?;
        let (family, style) = match name.split_once('/') {
            Some((f, s)) => (f.trim().to_string(), Some(s.trim().to_string())),
            None => (name.trim().to_string(), None),
        };
        Some(FontBinding {
            family,
            style,
            path: PathBuf::from(path),
        })
    }
}

/// The PDF standard an export writes when none is named.
pub const DEFAULT_PDF_STANDARD: &str = "pdf17";

/// How a document exports to PDF: the command line's PDF flags fill it, and
/// a script's option object, a job's, an MCP tool's and a `paged serve`
/// call's deserialise into it. An option it does not know is refused. The
/// spellings `paged serve` and `paged session` took before (the engine
/// message's) are read as aliases.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PdfExportOptions {
    /// A named export profile of the host
    /// ([`DocumentHost::export_profiles`](crate::DocumentHost::export_profiles))
    /// the options start from; a field given away from its default here
    /// overrides the profile's.
    pub profile: Option<String>,
    /// `pdf17` ([`DEFAULT_PDF_STANDARD`]), `pdfx4`, `pdfx1a` or `pdfx3`.
    /// Every PDF/X level needs a resolvable output intent.
    pub standard: String,
    /// Output-intent profile NAME, resolved against the registered
    /// profiles. `None`: the document's, else the working space.
    #[serde(alias = "outputIntentProfile", alias = "output_intent")]
    pub output_intent: Option<String>,
    /// Human-readable output condition for the OutputIntent dict.
    pub output_condition: Option<String>,
    /// Crop marks, registration marks, colour bars and page info.
    pub marks: bool,
    /// Engine ADR 1355 — one kind of printer's mark each (`marks` turns on
    /// all four).
    pub crop_marks: bool,
    pub registration_marks: bool,
    pub color_bars: bool,
    pub page_info: bool,
    /// The marks' distance from the trim, in points; `None`: 6.
    #[serde(alias = "marksOffsetPt")]
    pub marks_offset: Option<f32>,
    /// The first page to export, 0-based.
    pub page_from: Option<u32>,
    /// The last page to export, 0-based and inclusive.
    pub page_to: Option<u32>,
    /// The pages to export, 0-based, in the place of a first and a last one;
    /// the PDF holds them in document order.
    pub pages: Option<Vec<u32>>,
    /// The document title written into the PDF; `None`: the document's.
    pub title: Option<String>,
    /// The document's bookmarks as the PDF outline.
    pub bookmarks: bool,
    /// Engine ADR 1054 — the PDF outline from the document's headings
    /// (paragraphs whose style maps to `H1` to `H6`); wins over
    /// `bookmarks`.
    pub heading_outline: bool,
    /// Tagged PDF: a structure tree of stories and paragraphs.
    pub tagged: bool,
    /// Engine ADR 1500 — a tagged PDF's reading order follows the
    /// document's articles (InDesign's "Use for Reading Order in Tagged
    /// PDF").
    pub articles_reading_order: bool,
    /// The document's comments as PDF annotations (engine ADR 1055).
    pub comments: bool,
    /// The bleed, `[top, inside or left, bottom, outside or right]` in
    /// points, instead of the document's.
    #[serde(alias = "bleedOverridePt")]
    pub bleed: Option<[f32; 4]>,
    /// Resample pictures above this effective resolution, in pixels per
    /// inch; `None`: never.
    pub downsample_ppi: Option<f32>,
    /// Engine ADR 1355 — the effective resolution above which a colour
    /// picture is resampled to `downsample_ppi`; `None`: 1.25 × it.
    pub downsample_above_ppi: Option<f32>,
    /// Greyscale pictures' target and threshold; `None`: the colour ones.
    pub gray_downsample_ppi: Option<f32>,
    pub gray_downsample_above_ppi: Option<f32>,
    /// Monochrome (1-bit) pictures' target and threshold; `None`: never.
    pub mono_downsample_ppi: Option<f32>,
    pub mono_downsample_above_ppi: Option<f32>,
    /// How pictures are compressed: `keep` (the default: a JPEG passes
    /// through, the rest is lossless), `zip`, `jpeg` or `auto` (JPEG for
    /// continuous tone, lossless for flat art).
    pub image_compression: Option<String>,
    /// JPEG quality, 1 to 100, where a picture is JPEG-encoded; `None`: 90.
    pub jpeg_quality: Option<u8>,
    /// Embed a font whole when the pages use at least this percentage of
    /// its glyphs; `None`: always subset.
    pub font_subset_below: Option<f32>,
    /// A font whose licence forbids embedding: `outline` (the default: its
    /// text as outlines) or `fail` (the export is refused).
    pub restricted_font_policy: Option<String>,
    /// A plain PDF's header version, `1.4` to `1.7` (the default); the
    /// PDF/X levels fix their own.
    pub pdf_version: Option<String>,
    /// `false`: no Link annotations for the document's hyperlinks.
    pub hyperlinks: Option<bool>,
    /// The document's slug area inside the media box.
    pub include_slug: bool,
    /// `preserveNumbers` (the default) or `convertToDestination`.
    pub color_policy: Option<String>,
    /// How a `pdfx1a` or `pdfx3` export flattens transparency (engine ADR
    /// 1336): `vector` or `raster`; `None` or `none`: a page that holds
    /// transparency is refused.
    pub flattener: Option<String>,
    /// The flattener's resolutions: `high` (the default), `medium` or
    /// `low`.
    pub flattener_preset: Option<String>,
    /// Text on a flattened page: `live` (the default) or `outlines`.
    pub flatten_text: Option<String>,
    /// Engine ADR 1377 — where `convertToDestination` converts colours:
    /// `outputIntent` (the default: the output intent's CMYK) or `srgb`
    /// (every colour as the sRGB the document shows, transparency blended
    /// in RGB).
    pub color_destination: Option<String>,
    /// Engine ADR 1377 — which colour spaces carry their ICC profile:
    /// `all` (the default), `rgb` (RGB colours and pictures that carry
    /// one), `tagged` (only pictures that carry one) or `none`. A PDF/X
    /// level keeps the profiles it requires.
    pub icc_profiles: Option<String>,
    /// Engine ADR 1377 — the resolution effects (shadows, glows, feathers)
    /// are drawn at, in pixels per inch; `None`: 150.
    pub effect_dpi: Option<f32>,
    /// Engine ADR 1377 — how effect rasters are compressed: `zip` (the
    /// default, lossless) or `jpeg` (at `jpegQuality`).
    pub effect_compression: Option<String>,
    /// Engine ADR 1377 — under the `srgb` destination, a process colour of
    /// 100 % black ink is written as RGB black, as a rich black shows,
    /// not as the profile's grey of black ink alone; `None`: off.
    pub rich_black: Option<bool>,
}

impl Default for PdfExportOptions {
    fn default() -> Self {
        Self {
            profile: None,
            standard: DEFAULT_PDF_STANDARD.to_string(),
            output_intent: None,
            output_condition: None,
            marks: false,
            crop_marks: false,
            registration_marks: false,
            color_bars: false,
            page_info: false,
            marks_offset: None,
            page_from: None,
            page_to: None,
            pages: None,
            title: None,
            bookmarks: false,
            heading_outline: false,
            tagged: false,
            articles_reading_order: false,
            comments: false,
            bleed: None,
            downsample_ppi: None,
            downsample_above_ppi: None,
            gray_downsample_ppi: None,
            gray_downsample_above_ppi: None,
            mono_downsample_ppi: None,
            mono_downsample_above_ppi: None,
            image_compression: None,
            jpeg_quality: None,
            font_subset_below: None,
            restricted_font_policy: None,
            pdf_version: None,
            hyperlinks: None,
            include_slug: false,
            color_policy: None,
            flattener: None,
            flattener_preset: None,
            flatten_text: None,
            color_destination: None,
            icc_profiles: None,
            effect_dpi: None,
            effect_compression: None,
            rich_black: None,
        }
    }
}

impl PdfExportOptions {
    /// From the first page to whichever is the last: every page, also over a
    /// profile that names some.
    const EVERY_PAGE: (Option<u32>, Option<u32>) = (Some(0), Some(u32::MAX));

    /// Export every page, whatever the profile says.
    pub fn choose_every_page(&mut self) {
        self.pages = None;
        (self.page_from, self.page_to) = Self::EVERY_PAGE;
    }

    /// These options over the profile `base`: every field of `self` that is
    /// not at its default replaces the profile's. The result names no
    /// profile.
    pub fn over(&self, base: &PdfExportOptions) -> PdfExportOptions {
        let d = PdfExportOptions::default();
        fn pick<T: Clone + PartialEq>(mine: &T, default: &T, base: &T) -> T {
            if mine != default {
                mine.clone()
            } else {
                base.clone()
            }
        }
        // Three fields of one choice: one of them given, none of the
        // profile's counts.
        let chosen = self.pages.is_some() || self.page_from.is_some() || self.page_to.is_some();
        let pages = if chosen { self } else { base };
        PdfExportOptions {
            profile: None,
            standard: pick(&self.standard, &d.standard, &base.standard),
            output_intent: pick(&self.output_intent, &d.output_intent, &base.output_intent),
            output_condition: pick(
                &self.output_condition,
                &d.output_condition,
                &base.output_condition,
            ),
            marks: pick(&self.marks, &d.marks, &base.marks),
            crop_marks: pick(&self.crop_marks, &d.crop_marks, &base.crop_marks),
            registration_marks: pick(
                &self.registration_marks,
                &d.registration_marks,
                &base.registration_marks,
            ),
            color_bars: pick(&self.color_bars, &d.color_bars, &base.color_bars),
            page_info: pick(&self.page_info, &d.page_info, &base.page_info),
            marks_offset: pick(&self.marks_offset, &d.marks_offset, &base.marks_offset),
            page_from: pages.page_from,
            page_to: pages.page_to,
            pages: pages.pages.clone(),
            title: pick(&self.title, &d.title, &base.title),
            bookmarks: pick(&self.bookmarks, &d.bookmarks, &base.bookmarks),
            heading_outline: pick(
                &self.heading_outline,
                &d.heading_outline,
                &base.heading_outline,
            ),
            tagged: pick(&self.tagged, &d.tagged, &base.tagged),
            articles_reading_order: pick(
                &self.articles_reading_order,
                &d.articles_reading_order,
                &base.articles_reading_order,
            ),
            comments: pick(&self.comments, &d.comments, &base.comments),
            bleed: pick(&self.bleed, &d.bleed, &base.bleed),
            downsample_ppi: pick(
                &self.downsample_ppi,
                &d.downsample_ppi,
                &base.downsample_ppi,
            ),
            downsample_above_ppi: pick(
                &self.downsample_above_ppi,
                &d.downsample_above_ppi,
                &base.downsample_above_ppi,
            ),
            gray_downsample_ppi: pick(
                &self.gray_downsample_ppi,
                &d.gray_downsample_ppi,
                &base.gray_downsample_ppi,
            ),
            gray_downsample_above_ppi: pick(
                &self.gray_downsample_above_ppi,
                &d.gray_downsample_above_ppi,
                &base.gray_downsample_above_ppi,
            ),
            mono_downsample_ppi: pick(
                &self.mono_downsample_ppi,
                &d.mono_downsample_ppi,
                &base.mono_downsample_ppi,
            ),
            mono_downsample_above_ppi: pick(
                &self.mono_downsample_above_ppi,
                &d.mono_downsample_above_ppi,
                &base.mono_downsample_above_ppi,
            ),
            image_compression: pick(
                &self.image_compression,
                &d.image_compression,
                &base.image_compression,
            ),
            jpeg_quality: pick(&self.jpeg_quality, &d.jpeg_quality, &base.jpeg_quality),
            font_subset_below: pick(
                &self.font_subset_below,
                &d.font_subset_below,
                &base.font_subset_below,
            ),
            restricted_font_policy: pick(
                &self.restricted_font_policy,
                &d.restricted_font_policy,
                &base.restricted_font_policy,
            ),
            pdf_version: pick(&self.pdf_version, &d.pdf_version, &base.pdf_version),
            hyperlinks: pick(&self.hyperlinks, &d.hyperlinks, &base.hyperlinks),
            include_slug: pick(&self.include_slug, &d.include_slug, &base.include_slug),
            color_policy: pick(&self.color_policy, &d.color_policy, &base.color_policy),
            flattener: pick(&self.flattener, &d.flattener, &base.flattener),
            flattener_preset: pick(
                &self.flattener_preset,
                &d.flattener_preset,
                &base.flattener_preset,
            ),
            flatten_text: pick(&self.flatten_text, &d.flatten_text, &base.flatten_text),
            color_destination: pick(
                &self.color_destination,
                &d.color_destination,
                &base.color_destination,
            ),
            icc_profiles: pick(&self.icc_profiles, &d.icc_profiles, &base.icc_profiles),
            effect_dpi: pick(&self.effect_dpi, &d.effect_dpi, &base.effect_dpi),
            effect_compression: pick(
                &self.effect_compression,
                &d.effect_compression,
                &base.effect_compression,
            ),
            rich_black: pick(&self.rich_black, &d.rich_black, &base.rich_black),
        }
    }

    /// The wire options these settings send (a profile resolved first).
    pub fn wire_options(&self) -> ExportPdfWireOptions {
        let (page_from, page_to) = match (self.page_from, self.page_to) {
            Self::EVERY_PAGE => (None, None),
            some => some,
        };
        ExportPdfWireOptions {
            standard: Some(self.standard.clone()),
            output_intent_profile: self.output_intent.clone(),
            output_condition: self.output_condition.clone(),
            page_from,
            page_to,
            pages: self.pages.clone(),
            crop_marks: self.marks || self.crop_marks,
            registration_marks: self.marks || self.registration_marks,
            color_bars: self.marks || self.color_bars,
            page_info: self.marks || self.page_info,
            marks_offset_pt: self.marks_offset,
            title: self.title.clone(),
            bookmarks: self.bookmarks,
            heading_outline: self.heading_outline,
            comments: self.comments,
            tagged: self.tagged,
            articles_reading_order: self.articles_reading_order,
            bleed_override_pt: self.bleed,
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
            hyperlinks: self.hyperlinks,
            include_slug: self.include_slug,
            color_policy: self.color_policy.clone(),
            flattener: self.flattener.clone(),
            flattener_preset: self.flattener_preset.clone(),
            flatten_text: self.flatten_text.clone(),
            color_destination: self.color_destination.clone(),
            icc_profiles: self.icc_profiles.clone(),
            effect_dpi: self.effect_dpi,
            effect_compression: self.effect_compression.clone(),
            rich_black: self.rich_black,
        }
    }
}

/// The resolution a page renders at when none is named: 72 would make one
/// pixel one point.
pub const DEFAULT_DPI: f32 = 144.0;

/// The page a render takes when none is named.
pub const DEFAULT_PAGE: &str = "1";

/// How pages render to images: the command line's `paged render` flags
/// fill it, and a script's option object deserialises into it (`page` — a
/// 1-based number or a page id —, `all`, `dpi`, engine ADR 1356's
/// `pages`, `spreads`, `item`, `format`, `quality`, `colorSpace`,
/// `antiAlias`, `bleed`, `transparent`, engine ADR 1391's `plates` and
/// `plateMode`, and engine ADR 1534's `svgText`, `minify` and `precision`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RenderOptions {
    /// The page, 1-based or a page id; `None`: [`DEFAULT_PAGE`].
    #[serde(deserialize_with = "page_spec")]
    pub page: Option<String>,
    /// Every page, one file each into a folder.
    pub all: bool,
    /// The resolution, [`DEFAULT_DPI`] by default.
    pub dpi: f32,
    /// Engine ADR 1356 — pages by number, `1-3,5` (1-based): one file
    /// each, the first at the path, the others after it (`name-5.png`), or
    /// into a folder the path names as `--all` writes them.
    #[serde(deserialize_with = "page_spec")]
    pub pages: Option<String>,
    /// Each image is the spread of the pages chosen, its pages side by
    /// side.
    pub spreads: bool,
    /// An item (its id): the image is that item alone, cropped to what it
    /// draws.
    pub item: Option<String>,
    /// An [`ImageFormat`](crate::ImageFormat)'s name: `png`, `jpeg`,
    /// `webp`, `tiff`, `gif`, `bmp`, `tga`, `jxl` or `svg`; `None`: what
    /// the path's extension names, PNG for a path without one. A format
    /// that contradicts the extension is refused.
    pub format: Option<String>,
    /// JPEG quality, 1 to 100; `None`: 90.
    pub quality: Option<u8>,
    /// `rgb` (the default) or `gray`.
    pub color_space: Option<String>,
    /// `false`: no anti-aliasing (refused: the rasteriser always smooths).
    pub anti_alias: Option<bool>,
    /// The document's bleed around the page (around a spread's outer
    /// edges).
    pub bleed: bool,
    /// What nothing covers transparent instead of paper white, in a format
    /// that keeps transparency. An SVG has no paper either way.
    pub transparent: bool,
    /// Engine ADR 1391 — draw these separations plates instead of the
    /// composite, as the press prints them: `cyan`, `magenta`, `yellow`,
    /// `black` or a spot swatch's id (`Color/<id>`), the Ink Manager's
    /// conversion and aliases applied.
    pub plates: Option<Vec<String>>,
    /// Engine ADR 1391 — `color` (each plate in its ink, the default) or
    /// `gray`.
    pub plate_mode: Option<String>,
    /// Engine ADR 1534 — an SVG's text: `outlines` (the default: the same
    /// everywhere) or `text` (`<text>` naming its font).
    pub svg_text: Option<String>,
    /// An SVG without line breaks, with two decimal places.
    pub minify: bool,
    /// An SVG's decimal places, 0 to 6; `None`: 3, or 2 with `minify`.
    pub precision: Option<u8>,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            page: None,
            all: false,
            dpi: DEFAULT_DPI,
            pages: None,
            spreads: false,
            item: None,
            format: None,
            quality: None,
            color_space: None,
            anti_alias: None,
            bleed: false,
            transparent: false,
            plates: None,
            plate_mode: None,
            svg_text: None,
            minify: false,
            precision: None,
        }
    }
}

/// A page given as a number or as a string, kept as the string a host
/// resolves.
fn page_spec<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Spec {
        Number(u64),
        Text(String),
    }
    Ok(Option::<Spec>::deserialize(d)?.map(|spec| match spec {
        Spec::Number(n) => n.to_string(),
        Spec::Text(s) => s,
    }))
}

/// What a package collects (InDesign's Package for Print, engine ADR
/// 1353): the command line's `paged package` flags fill it, and a script's
/// option object deserialises into it (`instructions`, `noPaged`,
/// `noIdml`, `noLinks`, `noFonts`, `noReport`, `pdf`). By default
/// everything: the IDML, the `.paged`, the links, the fonts, the
/// instructions and the report.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PackageOptions {
    /// Text for `Instructions.txt`, instead of the default note.
    pub instructions: Option<String>,
    /// Leave out `<name>.paged`.
    pub no_paged: bool,
    /// Leave out `<name>.idml`.
    pub no_idml: bool,
    /// Do not copy the linked files into `Links/`.
    pub no_links: bool,
    /// Do not copy the fonts into `Document fonts/`.
    pub no_fonts: bool,
    /// Do not write `<name> Report.txt`.
    pub no_report: bool,
    /// Also write `<name>.pdf`, exported with these options: the PDF
    /// options an export takes (a profile, a standard, the flattener, …),
    /// one type on every surface.
    pub pdf: Option<PdfExportOptions>,
}

/// What applying a document's data bindings at one record takes (core ADR
/// 1014, engine ADR 1350): the command line's `paged data apply` flags fill
/// it, and a script's `doc.dataApply(options)` object deserialises into it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DataApplyOptions {
    /// Each source's file, by the recipe's source id (CSV, TSV, JSON,
    /// Parquet, XLSX).
    pub sources: std::collections::BTreeMap<String, String>,
    /// The record (0-based) every per-record binding resolves at. Absent:
    /// each resolves at the record it was placed at, found by its key
    /// (PM-0023), else at record 0.
    pub record: Option<usize>,
    /// The record every per-record binding resolves at, by its key: field →
    /// value (`{"sku": "P-101"}`), typed as the query types the field. A
    /// binding over a query without these fields resolves as if no record
    /// were given. Wins over `record`. A binding resolved at a key keeps it:
    /// a later apply with neither finds the record again wherever the data
    /// has moved it.
    pub key: Option<std::collections::BTreeMap<String, serde_json::Value>>,
    /// The date `TODAY()` evaluates to, `YYYY-MM-DD` (PM-0023). Absent: the
    /// day the host runs the apply; the report names the date either way.
    pub evaluation_date: Option<String>,
    /// The locale values are formatted in (`de-AT`, `en-GB`, …), for every
    /// binding without a locale of its own. Absent: `en`.
    pub locale: Option<String>,
    /// The origins remote images may be fetched from (`scheme://host[:port]`).
    pub allow_origins: Vec<String>,
    /// For a candidate (engine ADR 1384): the records to check, one
    /// candidate each, as InDesign's Data Merge names a range (`1-3, 7`,
    /// 1-based) or `all`. An apply refuses it: a document shows one record.
    pub records: Option<String>,
    /// For a production run (engine ADR 1386): the approved proof it must
    /// reproduce, a path to a candidate's JSON answer. Absent, and without
    /// `approved`: the run is recurring, its checks alone decide. Only a
    /// production run reads it.
    pub proof: Option<String>,
    /// For a production run: reproduce the pages the document's publication
    /// contract was signed off for (engine ADR 1388), instead of a `proof`.
    /// The sources, locale and evaluation date not given here are the signed
    /// document's: the data it carries and the day of the signature.
    pub approved: bool,
    /// A binding's content as a data engine lowered it (`{ kind, binding,
    /// … }`), written on the document's model by the engine's writer for its
    /// kind, with no host and no sources: how a plug-in writes what its data
    /// engine resolved (PM-0023 D9; `paged_merge::write_lowered`). Only a
    /// script's `dataApply` reads it.
    pub lowered: Option<serde_json::Value>,
    /// With `lowered`: write it on a copy of the document and answer what it
    /// would leave (engine ADR 1382), the document untouched. What an apply
    /// of the document's own recipe would leave is a candidate's answer.
    pub preview: Option<DataPreviewOptions>,
}

/// What a preview of lowered content draws, besides naming the stories it
/// would leave overset.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DataPreviewOptions {
    /// The page of the copy to draw (its id); absent, none is drawn.
    pub page: Option<String>,
    /// How wide, in pixels. Absent: 480.
    pub width_px: Option<u32>,
}

/// What keeping a binding's text instead of the data's takes (engine ADR
/// 1387): the data run's options (the record by its key or number, else
/// where the binding is placed) and the override. `paged data override`'s
/// flags fill it; a script's `doc.dataOverride(options)` object
/// deserialises into it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DataOverrideOptions {
    /// Each source's file, by the recipe's source id.
    pub sources: std::collections::BTreeMap<String, String>,
    /// The record (0-based) the override is for.
    pub record: Option<usize>,
    /// The record by its key: field → value.
    pub key: Option<std::collections::BTreeMap<String, serde_json::Value>>,
    /// The date `TODAY()` evaluates to, `YYYY-MM-DD`.
    pub evaluation_date: Option<String>,
    /// The locale values are formatted in.
    pub locale: Option<String>,
    /// The origins remote images may be fetched from.
    pub allow_origins: Vec<String>,
    /// The binding whose text is kept; with `field`, a repeated group or a
    /// catalogue's page too.
    pub binding: String,
    /// The field whose text is kept, for what shows many records: a table's
    /// column (its header), a record flow's field (its expression), a
    /// repeated group's `<<field>>` or a catalogue's template field. The
    /// record is then named by `key` or `record`.
    pub field: Option<String>,
    /// The text to keep instead of the data's.
    pub value: Option<String>,
    /// Stop keeping text there: the data again.
    pub clear: bool,
    /// When the data changes since: `review` (the default), `keep` or
    /// `follow`.
    pub on_source_change: Option<String>,
}

impl DataOverrideOptions {
    /// The data run the override is made in.
    pub fn run(&self) -> DataApplyOptions {
        DataApplyOptions {
            sources: self.sources.clone(),
            record: self.record,
            key: self.key.clone(),
            evaluation_date: self.evaluation_date.clone(),
            locale: self.locale.clone(),
            allow_origins: self.allow_origins.clone(),
            records: None,
            proof: None,
            approved: false,
            lowered: None,
            preview: None,
        }
    }
}

/// Repeat a group once per record (engine ADR 1385), or a template page (a
/// catalogue, data ADR 560): `paged data compose`'s flags fill it; a
/// script's `doc.dataCompose(options)` object deserialises into it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DataComposeOptions {
    /// Each source's file, by the recipe's source id.
    pub sources: std::collections::BTreeMap<String, String>,
    /// The date `TODAY()` evaluates to, `YYYY-MM-DD`.
    pub evaluation_date: Option<String>,
    /// The locale values are formatted in.
    pub locale: Option<String>,
    /// The origins remote images may be fetched from.
    pub allow_origins: Vec<String>,
    /// The template group's id; empty (and no `page`): every layout and
    /// catalogue the recipe keeps.
    pub group: String,
    /// A catalogue's template page (data ADR 560), in place of a group: the
    /// page repeated once per record (or group of records), each copy's
    /// template fields filled from its instance. With `flow`, the page the
    /// record flow starts on.
    pub page: String,
    /// A record flow's binding, with `flow`.
    pub binding: String,
    /// A record flow as the data engine paginated it (`lower_record_flow`):
    /// written on the document's model from `page` on with no host and no
    /// sources, one text frame per paginated frame, how a plug-in places the
    /// flow its data engine paginated (PM-0023 D9).
    pub flow: Option<serde_json::Value>,
    /// A catalogue's fields bound by this run, field → expression over the
    /// query's record; kept with the recipe's other bound fields.
    pub fields: std::collections::BTreeMap<String, String>,
    /// A catalogue's grouping: one copy per group of these columns' values
    /// (none: one copy per record).
    pub by: Vec<String>,
    /// A catalogue's plan, as the data engine made it (`plan_catalogue`):
    /// written on the document's model with no host and no sources, how a
    /// plug-in makes the catalogue its data engine planned.
    pub plan: Option<serde_json::Value>,
    /// The query whose records the copies show, in its order; empty: the
    /// one the recipe keeps for the group.
    pub query: String,
    /// Copies in a row (default 1).
    pub columns: Option<u32>,
    /// Between the copies of a row, pt (default 0).
    pub column_gap_pt: Option<f64>,
    /// Between rows, pt (default 0).
    pub row_gap_pt: Option<f64>,
    /// Records given whole (a paged.data record set or `{ fields, rows }`):
    /// composed on the document's model with no host and no sources, how a
    /// plug-in repeats what it queried; `query` then only names them.
    pub records: Option<serde_json::Value>,
    /// Text kept in a record's copy instead of the data's (engine ADR
    /// 1387), with `records`: each `{ row, field, value }`, `row` counted in
    /// them (otherwise what the recipe keeps for the group).
    pub kept: Vec<paged_merge::KeptValue>,
    /// The fields that name a record, stamped on its copy, with `records`
    /// (otherwise the recipe's key of the query).
    pub key: Vec<String>,
    /// Compose in a copy of the document and answer the report only (each
    /// copy's measured height and page); nothing is written or kept.
    pub preview: bool,
    /// The document label the caller's session names (`{ key, value }`, the
    /// editor's `x-paged:<plugin>` label), set after a write made on the
    /// document's model (`flow`, `plan`, `records`) in the same undo step;
    /// the report's `label` says `written` or `refused`.
    pub doc_label: Option<serde_json::Value>,
    /// Picture placeholders beyond the template's own (`IMG_<field>`
    /// hyperlinks): template frame id → field. Kept with the layout.
    pub image_fields: std::collections::BTreeMap<String, String>,
    /// How pictures fit their frames (an IDML fitting; default
    /// `Proportionally`). Kept with the layout.
    pub fit: Option<String>,
    /// The base relative picture references resolve against (default:
    /// beside the first source; with `records`, none).
    pub image_base: Option<String>,
}

impl DataComposeOptions {
    /// The composition these options ask for, checked: a group named, one
    /// copy or more to a row, gaps of zero or more points (an empty query is
    /// the one the recipe keeps for the group).
    pub fn spec(&self) -> Result<paged_merge::ComposeSpec, String> {
        if self.group.is_empty() {
            return Err("name the group to repeat, or a catalogue's page".into());
        }
        let gap = |v: Option<f64>, what: &str| match v {
            Some(g) if !(g.is_finite() && g >= 0.0) => {
                Err(format!("the {what} gap must be zero or more points"))
            }
            other => Ok(other.unwrap_or(0.0)),
        };
        Ok(paged_merge::ComposeSpec {
            group: self.group.clone(),
            query: self.query.clone(),
            columns: match self.columns {
                Some(0) => return Err("a row holds one copy or more".into()),
                c => c.unwrap_or(1),
            },
            column_gap: gap(self.column_gap_pt, "column")?,
            row_gap: gap(self.row_gap_pt, "row")?,
            preview: self.preview,
            image_fields: self.image_fields.clone(),
            fit: self.fit.clone(),
            image_base: self.image_base.clone(),
            kept: self.kept.clone(),
        })
    }

    /// The data run the composition reads its records in.
    pub fn run(&self) -> DataApplyOptions {
        DataApplyOptions {
            sources: self.sources.clone(),
            evaluation_date: self.evaluation_date.clone(),
            locale: self.locale.clone(),
            allow_origins: self.allow_origins.clone(),
            ..DataApplyOptions::default()
        }
    }
}

/// How to preflight a document (engine ADR 1352): `paged preflight`'s flags
/// fill them, a script's `doc.preflight(options)` object deserialises into
/// them. Every field has a default.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PreflightOptions {
    /// The profile's name (default `basic`; `print` when `print` is given).
    pub profile: Option<String>,
    /// What the printer asks for, for the `print` profile; absent, sheet-fed
    /// offset on coated paper ([`PrintSpec::default`]).
    pub print: Option<PrintSpec>,
    /// What text is held to, for the `design` profile (absent:
    /// [`DesignSpec::default`]).
    pub design: Option<DesignSpec>,
}

/// What the `design` preflight profile holds text to (engine ADR 1533). A
/// field left out keeps its default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DesignSpec {
    /// Text below this size is found, in points.
    pub min_text_pt: f32,
    /// Look for small text only in paragraphs whose style has this in its
    /// name, in either case.
    pub style_contains: String,
    /// The least contrast of text with what is behind it (WCAG 2.2).
    pub min_contrast: f32,
    /// From this size on, `large_contrast` is enough.
    pub large_text_pt: f32,
    pub large_contrast: f32,
}

impl Default for DesignSpec {
    fn default() -> DesignSpec {
        DesignSpec {
            min_text_pt: 8.0,
            style_contains: String::new(),
            min_contrast: 4.5,
            large_text_pt: 18.0,
            large_contrast: 3.0,
        }
    }
}

/// A printer's specification: what the `print` preflight profile checks a
/// document against. A field left out keeps its default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PrintSpec {
    /// The printing condition, as a profile's name or a registered one.
    pub output_intent: String,
    /// The bleed on every trimmed side.
    pub bleed_pt: f32,
    /// How far text and pictures keep from the trim.
    pub safety_pt: f32,
    /// Below this a picture is a warning.
    pub min_ppi: f32,
    /// Below this a picture is an error.
    pub error_ppi: f32,
    /// The most ink on one spot, all plates together, in percent.
    pub ink_limit_pct: f32,
    /// The thinnest line that prints.
    pub min_line_pt: f32,
    /// Whether spot colours are printed as their own plates.
    pub spot_colors: bool,
}

impl Default for PrintSpec {
    fn default() -> Self {
        PrintSpec {
            output_intent: "PSO Coated v3".into(),
            bleed_pt: mm(3.0),
            safety_pt: mm(3.0),
            min_ppi: 300.0,
            error_ppi: paged_canvas::channel::LOW_PPI,
            ink_limit_pct: 300.0,
            min_line_pt: 0.25,
            spot_colors: false,
        }
    }
}

/// A sign-off (engine ADR 1388): who approves the document's publication
/// contract. `paged sign-off`'s flags fill it, a script's
/// `doc.signOff(options)` object deserialises into it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct SignOffOptions {
    /// Who signs: a typed name, recorded as unverified.
    pub by: String,
    /// What they say about it.
    pub note: Option<String>,
    /// When, in ms since 1970; absent, the host's clock. A caller inside one
    /// document (no host) says it.
    pub at: Option<i64>,
    /// The issues the last data run found, when the caller knows them: a
    /// contract that asks for complete data is blocked by any. Absent, the
    /// answer says the data was not checked.
    pub data_errors: Option<usize>,
}

/// A data merge's options (engine ADR 1350): the command line's `paged data
/// merge` flags fill them, and a script's option object deserialises into
/// them. Defined with the merge itself, in `paged-merge`.
pub use paged_merge::DataMergeOptions;

/// How a file goes into a frame: the command line's `paged place` flags
/// fill it, and a script's option object deserialises into it (`fit`,
/// `transform`, `page`, `artwork`, `layers`, a workbook's `sheet`, `range`,
/// `chart`, …).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaceOptions {
    /// A `<FrameFittingOption>` fitting mode (`FillProportionally`, …),
    /// resolved into the picture's transform on place.
    pub fit: Option<String>,
    /// The placed picture's own transform, `[a, b, c, d, tx, ty]` in the
    /// order IDML writes an `ItemTransform`; it wins over `fit`'s.
    pub transform: Option<[f32; 6]>,
    /// The page of a PDF or an Illustrator file, from 1. Absent, the first.
    pub page: Option<std::num::NonZeroU32>,
    /// A PDF's or an Illustrator file's page, or an EPS, as page items to
    /// edit instead of a picture in the frame; the frame goes. An SVG and a
    /// DXF always are.
    pub artwork: bool,
    /// A PSD's layers as frames (engine ADR 1099) instead of its
    /// composite in the frame.
    pub layers: bool,
    /// The sheet of a workbook (sheet ADR 538). Absent, the first one shown.
    pub sheet: Option<String>,
    /// Its cells: `B2:D9`, a name or a table. Absent, all that are used.
    pub range: Option<String>,
    /// A chart instead of cells, from 1: the sheet's, or the workbook's when
    /// no sheet is named.
    pub chart: Option<std::num::NonZeroU32>,
    /// The sheet's row numbers and column letters around the cells.
    pub headings: bool,
    /// The sheet's gridlines between them.
    pub gridlines: bool,
    /// The language the numbers and dates of a CSV file are read in (`de-DE`).
    /// Absent, the one the file shows.
    pub csv_locale: Option<String>,
}

impl PlaceOptions {
    /// Whether they say what to take of a workbook.
    pub fn names_cells(&self) -> bool {
        self.sheet.is_some()
            || self.range.is_some()
            || self.chart.is_some()
            || self.headings
            || self.gridlines
            || self.csv_locale.is_some()
    }
}

/// A value for one field of a template, as a call gives it. What it says
/// depends on the field: its kind, and for a module's field that module
/// (engine ADR 1548).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FieldFill {
    pub name: String,
    pub value: serde_json::Value,
}

impl FieldFill {
    /// The value as the engine's own fields take it: a text, a boolean, runs
    /// (a list of `{text, style?}` and `{break}`), or a value of the wire.
    pub fn engine_value(self) -> Result<TemplateFieldValue, String> {
        use serde_json::Value;
        let name = self.name;
        let value = match self.value {
            Value::String(text) => FieldValue::Text { text },
            Value::Bool(visible) => FieldValue::Visible { visible },
            runs @ Value::Array(_) => FieldValue::Runs {
                runs: serde_json::from_value(runs)
                    .map_err(|_| format!("{name}: runs are {{text, style?}} or {{break}}"))?,
            },
            other => serde_json::from_value(other).map_err(|e| format!("{name}: {e}"))?,
        };
        Ok(TemplateFieldValue { name, value })
    }

    /// The value as a module's field takes it: plain JSON, out of the wire's
    /// wrapping when it came in one.
    pub fn module_value(&self) -> &serde_json::Value {
        let inner = match self.value["kind"].as_str() {
            Some("module") => self.value.get("value"),
            Some("text") => self.value.get("text").filter(|t| t.is_string()),
            Some("visible") => self.value.get("visible").filter(|v| v.is_boolean()),
            _ => None,
        };
        inner.unwrap_or(&self.value)
    }
}

/// The values a template fill takes (`paged template fill --values`, a
/// script's `doc.fillTemplate(values)`): a JSON list of `{name, value}`, or
/// an object of name → value ([`FieldFill`]).
pub fn template_values(parsed: serde_json::Value) -> Result<Vec<FieldFill>, String> {
    use serde_json::Value;
    match parsed {
        Value::Array(_) => serde_json::from_value(parsed).map_err(|e| e.to_string()),
        Value::Object(map) => Ok(map
            .into_iter()
            .map(|(name, value)| FieldFill { name, value })
            .collect()),
        _ => Err("template values are a list of {name, value} or an object of name → value".into()),
    }
}

/// What a document tagged for XML becomes a template with (engine ADR 1002):
/// `paged template ingest`'s flags fill it, a script's
/// `paged.openAsTemplate(options)` object deserialises into it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenAsTemplateOptions {
    /// Untagged page items with a name become fields of that name too.
    pub names: bool,
    /// A plug-in's placeholders (a data-merge field) become fields too.
    pub placeholders: bool,
}

impl From<OpenAsTemplateOptions> for paged_canvas::template::DeriveOptions {
    fn from(options: OpenAsTemplateOptions) -> Self {
        Self {
            include_names: options.names,
            include_placeholders: options.placeholders,
        }
    }
}

/// Millimetres in points.
const fn mm(length: f32) -> f32 {
    (length as f64 * paged_fmt::units::PT_PER_MM) as f32
}

/// Page sizes worth not making the caller look up, in points: the ISO ones
/// are whole millimetres, as InDesign writes them.
pub const PAGE_SIZES: &[(&str, f32, f32)] = &[
    ("letter", 612.0, 792.0),
    ("legal", 612.0, 1008.0),
    ("tabloid", 792.0, 1224.0),
    ("a2", mm(420.0), mm(594.0)),
    ("a3", mm(297.0), mm(420.0)),
    ("a4", mm(210.0), mm(297.0)),
    ("a5", mm(148.0), mm(210.0)),
];

/// A page size: a name of [`PAGE_SIZES`] (any case) or `WIDTHxHEIGHT` in
/// points; `None` for anything else, or a size without area.
pub fn parse_page_size(spec: &str) -> Option<(f32, f32)> {
    let lower = spec.to_ascii_lowercase();
    if let Some((_, w, h)) = PAGE_SIZES.iter().find(|(n, ..)| *n == lower) {
        return Some((*w, *h));
    }
    let (w, h) = spec.split_once(['x', 'X', '\u{d7}'])?;
    let (w, h) = (w.trim().parse::<f32>().ok()?, h.trim().parse::<f32>().ok()?);
    (w > 0.0 && h > 0.0).then_some((w, h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_binding_names_a_family_a_style_and_a_file() {
        assert_eq!(
            FontBinding::parse("Fraunces / Italic=/f/Fraunces-Italic.ttf"),
            Some(FontBinding {
                family: "Fraunces".into(),
                style: Some("Italic".into()),
                path: PathBuf::from("/f/Fraunces-Italic.ttf"),
            })
        );
        assert_eq!(
            FontBinding::parse("Inter=a=b.ttf").map(|b| (b.style, b.path)),
            Some((None, PathBuf::from("a=b.ttf")))
        );
        assert_eq!(FontBinding::parse("Inter"), None);
    }

    #[test]
    fn a_script_s_object_is_the_same_options() {
        let open: OpenOptions =
            serde_json::from_str(r#"{"copy":true,"fonts":["/fonts"],"cmykProfile":"x"}"#).unwrap();
        assert!(open.copy);
        assert_eq!(open.fonts, vec![PathBuf::from("/fonts")]);
        assert!(serde_json::from_str::<OpenOptions>(r#"{"fontz":[]}"#).is_err());

        let opts: PdfExportOptions = serde_json::from_str(
            r#"{"standard":"pdfx4","outputIntent":"Coated FOGRA39","pageFrom":0,"pageTo":3,
                "bleed":[9,9,9,9],"downsamplePpi":300}"#,
        )
        .unwrap();
        assert_eq!(opts.standard, "pdfx4");
        let wire = opts.wire_options();
        assert_eq!(wire.bleed_override_pt, Some([9.0; 4]));
        assert_eq!(wire.downsample_ppi, Some(300.0));
        assert_eq!(
            serde_json::from_str::<PdfExportOptions>("{}").unwrap(),
            PdfExportOptions::default()
        );
        assert!(serde_json::from_str::<PdfExportOptions>(r#"{"standrd":"pdfx4"}"#).is_err());

        let render: RenderOptions = serde_json::from_str(r#"{"page":2,"dpi":72}"#).unwrap();
        assert_eq!((render.page.as_deref(), render.dpi), (Some("2"), 72.0));
        assert_eq!(
            serde_json::from_str::<RenderOptions>("{}").unwrap(),
            RenderOptions::default()
        );

        let place: PlaceOptions =
            serde_json::from_str(r#"{"fit":"FillProportionally","transform":[1,0,0,1,5,6]}"#)
                .unwrap();
        assert_eq!(place.transform, Some([1.0, 0.0, 0.0, 1.0, 5.0, 6.0]));
        assert!(serde_json::from_str::<PlaceOptions>(r#"{"fitt":"x"}"#).is_err());
        assert!(
            serde_json::from_str::<PackageOptions>(r#"{"noPaged":true}"#)
                .unwrap()
                .no_paged
        );
    }

    #[test]
    fn the_colour_and_effect_options_reach_the_wire() {
        // Engine ADR 1377 — one spelling from a script's object to the wire.
        let opts: PdfExportOptions = serde_json::from_str(
            r#"{"colorPolicy":"convertToDestination","colorDestination":"srgb",
                "iccProfiles":"tagged","effectDpi":200,"effectCompression":"jpeg",
                "richBlack":true}"#,
        )
        .unwrap();
        let wire = opts.wire_options();
        assert_eq!(wire.rich_black, Some(true));
        assert_eq!(wire.color_destination.as_deref(), Some("srgb"));
        assert_eq!(wire.icc_profiles.as_deref(), Some("tagged"));
        assert_eq!(wire.effect_dpi, Some(200.0));
        assert_eq!(wire.effect_compression.as_deref(), Some("jpeg"));
        let none = PdfExportOptions::default().wire_options();
        assert_eq!(
            (
                none.color_destination,
                none.icc_profiles,
                none.effect_compression
            ),
            (None, None, None)
        );
        assert_eq!(none.rich_black, None);
    }

    #[test]
    fn the_engine_message_s_spellings_are_aliases() {
        let old: PdfExportOptions = serde_json::from_str(
            r#"{"standard":"pdfx4","outputIntentProfile":"Coated FOGRA39","marksOffsetPt":9,
                "bleedOverridePt":[9,9,9,9],"title":"Report","headingOutline":true,
                "restrictedFontPolicy":"fail"}"#,
        )
        .unwrap();
        let wire = old.wire_options();
        assert_eq!(
            wire.output_intent_profile.as_deref(),
            Some("Coated FOGRA39")
        );
        assert_eq!(wire.marks_offset_pt, Some(9.0));
        assert_eq!(wire.bleed_override_pt, Some([9.0; 4]));
        assert_eq!(wire.title.as_deref(), Some("Report"));
        assert!(wire.heading_outline);
        assert_eq!(wire.restricted_font_policy.as_deref(), Some("fail"));
        // Every field the engine's message has is one of these options, under
        // its own name or as an alias.
        let wire = serde_json::to_value(paged_canvas::channel::ExportPdfWireOptions::default());
        for (key, value) in wire.unwrap().as_object().unwrap() {
            if value.is_null() {
                let one = serde_json::json!({ key: value });
                assert!(
                    key == "standard" || serde_json::from_value::<PdfExportOptions>(one).is_ok(),
                    "{key} is not an option"
                );
            }
        }
    }

    #[test]
    fn marks_turn_on_all_four_printer_marks() {
        let wire = PdfExportOptions {
            marks: true,
            page_from: Some(1),
            page_to: Some(2),
            ..Default::default()
        }
        .wire_options();
        assert!(wire.crop_marks && wire.registration_marks && wire.color_bars && wire.page_info);
        assert_eq!((wire.page_from, wire.page_to), (Some(1), Some(2)));
        assert_eq!(wire.standard.as_deref(), Some(DEFAULT_PDF_STANDARD));
    }

    #[test]
    fn a_field_given_overrides_its_profile() {
        let profile = PdfExportOptions {
            standard: "pdfx4".into(),
            marks: true,
            downsample_ppi: Some(300.0),
            ..Default::default()
        };
        let given = PdfExportOptions {
            profile: Some("print".into()),
            tagged: true,
            downsample_ppi: Some(150.0),
            ..Default::default()
        };
        let merged = given.over(&profile);
        assert_eq!(merged.profile, None);
        assert_eq!(merged.standard, "pdfx4");
        assert!(merged.marks && merged.tagged);
        assert_eq!(merged.downsample_ppi, Some(150.0));
    }

    #[test]
    fn a_size_is_a_name_or_a_measurement() {
        assert_eq!(parse_page_size("letter"), Some((612.0, 792.0)));
        assert_eq!(parse_page_size("A4").unwrap().0.round(), 595.0);
        assert_eq!(parse_page_size("300x400"), Some((300.0, 400.0)));
        assert_eq!(parse_page_size("300 × 400"), Some((300.0, 400.0)));
        assert_eq!(parse_page_size("huge"), None);
        assert_eq!(parse_page_size("0x400"), None);
    }
}
