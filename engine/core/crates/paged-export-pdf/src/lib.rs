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

//! Concept 3 — print-grade PDF export.
//!
//! A SECOND backend over the same resolved per-page display list the
//! GPU renderer consumes (`paged_compose::DisplayList`): text stays
//! text (subset CID fonts + ToUnicode, via the glyph-run
//! side-channel), vectors stay vectors, placed images pass through
//! (DCTDecode, no re-encode), colour preserves native spaces
//! (DeviceCMYK / ICCBased / Separation / Lab) through Concept 2's
//! CMM in export-convert mode, transparency stays LIVE (PDF/X-4 —
//! no flattener). Built directly on `pdf-writer` (+ `subsetter` for
//! fonts, `xmp-writer` for conformance metadata); `typst-pdf` is
//! the reading reference, never a dependency.
//!
//! Output is DETERMINISTIC: no wall-clock, ref ids allocated in walk
//! order, XMP ids derived from content; the same input yields the
//! same bytes (golden-file discipline).

pub mod color;
mod comments;
pub mod effects;
pub mod gstate;
pub mod image;
pub mod marks;
pub mod output_condition;
pub mod page;
pub mod path;
mod picture;
pub mod text;
pub mod transparency;
pub mod writer;

use paged_compose::{GlyphRunTable, Paint};

/// Conformance target. `Pdf17` is a plain, valid PDF 1.7; `PdfX4`
/// adds the ISO 15930-7 requirements (OutputIntent, TrimBox,
/// Trapped, XMP conformance keys, PDF 1.6 header, all fonts
/// embedded).
///
/// Engine ADR 1335 — `PdfX1a` and `PdfX3` are the two PDF/X levels that
/// forbid live transparency: a document that holds any is flattened
/// ([`flatten`]) or refused. Both are written in their PDF 1.3 versions,
/// PDF/X-1a:2001 (ISO 15930-1) and PDF/X-3:2002 (ISO 15930-3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PdfStandard {
    #[default]
    Pdf17,
    PdfX4,
    /// PDF/X-1a:2001: CMYK, grey and spot colour only (RGB and Lab are
    /// converted to the output intent), no ICC-based colour, no
    /// transparency.
    PdfX1a,
    /// PDF/X-3:2002: CMYK, grey, spot and ICC-based colour, no
    /// transparency.
    PdfX3,
}

impl PdfStandard {
    /// The standard's wire name (`pdf17`, `pdfx4`, `pdfx1a`, `pdfx3`).
    pub fn wire_name(self) -> &'static str {
        match self {
            PdfStandard::Pdf17 => "pdf17",
            PdfStandard::PdfX4 => "pdfx4",
            PdfStandard::PdfX1a => "pdfx1a",
            PdfStandard::PdfX3 => "pdfx3",
        }
    }

    /// The standard named by its wire name.
    pub fn from_wire_name(name: &str) -> Option<Self> {
        [
            PdfStandard::Pdf17,
            PdfStandard::PdfX4,
            PdfStandard::PdfX1a,
            PdfStandard::PdfX3,
        ]
        .into_iter()
        .find(|s| s.wire_name() == name)
    }

    /// What the standard is called in messages.
    pub fn title(self) -> &'static str {
        match self {
            PdfStandard::Pdf17 => "PDF 1.7",
            PdfStandard::PdfX4 => "PDF/X-4",
            PdfStandard::PdfX1a => "PDF/X-1a:2001",
            PdfStandard::PdfX3 => "PDF/X-3:2002",
        }
    }

    /// A PDF/X level: an output intent, a title, dates and `Trapped` are
    /// required.
    pub fn is_pdfx(self) -> bool {
        self != PdfStandard::Pdf17
    }

    /// The level forbids live transparency: every page is flattened.
    pub fn forbids_transparency(self) -> bool {
        matches!(self, PdfStandard::PdfX1a | PdfStandard::PdfX3)
    }

    /// Every colour is CMYK, grey or spot (PDF/X-1a).
    pub fn device_colour_only(self) -> bool {
        self == PdfStandard::PdfX1a
    }

    /// The `%PDF-` header's version.
    pub fn pdf_version(self) -> (u8, u8) {
        match self {
            PdfStandard::Pdf17 => (1, 7),
            PdfStandard::PdfX4 => (1, 6),
            PdfStandard::PdfX1a | PdfStandard::PdfX3 => (1, 3),
        }
    }
}

pub mod flatten;
pub use flatten::{FlattenText, FlattenerKind, FlattenerPreset, FlattenerSettings};

/// Concept 2's two colour policies (E5): `PreserveNumbers` leaves
/// CMYK channels untouched (pure-K stays pure-K — the default);
/// `ConvertToDestination` routes everything through the CMM to the
/// output-intent space.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ExportColorPolicy {
    #[default]
    PreserveNumbers,
    ConvertToDestination,
}

/// The caller configures the CMM with this BEFORE building
/// [`ExportInput`] (`IccCmm::configure_export(profile, policy.into())`)
/// — the exporter itself only holds `&dyn Cmm` and cannot mutate it.
impl From<ExportColorPolicy> for paged_color::ExportPolicy {
    fn from(p: ExportColorPolicy) -> Self {
        match p {
            ExportColorPolicy::PreserveNumbers => Self::PreserveNumbers,
            ExportColorPolicy::ConvertToDestination => Self::ConvertToDestination,
        }
    }
}

/// Engine ADR 1377 — where [`ExportColorPolicy::ConvertToDestination`]
/// takes the colours.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ColorDestination {
    /// The output intent's profile ([`ExportProfiles::output_intent`]):
    /// RGB and Lab convert to its CMYK, CMYK numbers are kept.
    #[default]
    OutputIntent,
    /// sRGB: every colour, CMYK and spot included, is written as the sRGB
    /// the document shows on screen, and transparency blends in sRGB.
    Srgb,
}

/// Engine ADR 1377 — which colour spaces carry their ICC profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum IccProfiles {
    /// Every colour space: CMYK in the document's CMYK profile, RGB in
    /// sRGB, a picture in its own profile.
    #[default]
    All,
    /// RGB colours (sRGB) and the pictures that carry a profile of their
    /// own; CMYK as device colour.
    Rgb,
    /// Only the pictures that carry a profile of their own.
    Tagged,
    /// None: device colour spaces.
    None,
}

impl IccProfiles {
    /// The wire's names (`all`, `rgb`, `tagged`, `none`).
    pub fn wire_name(self) -> &'static str {
        match self {
            IccProfiles::All => "all",
            IccProfiles::Rgb => "rgb",
            IccProfiles::Tagged => "tagged",
            IccProfiles::None => "none",
        }
    }

    pub fn from_wire(s: &str) -> Option<Self> {
        Some(match s {
            "all" => IccProfiles::All,
            "rgb" => IccProfiles::Rgb,
            "tagged" => IccProfiles::Tagged,
            "none" => IccProfiles::None,
            _ => return None,
        })
    }

    /// Fills and strokes in CMYK carry the document's CMYK profile.
    pub fn cmyk_fills(self) -> bool {
        self == IccProfiles::All
    }

    /// RGB colours carry sRGB.
    pub fn rgb(self) -> bool {
        matches!(self, IccProfiles::All | IccProfiles::Rgb)
    }

    /// A picture's own embedded profile is kept.
    pub fn pictures(self) -> bool {
        self != IccProfiles::None
    }
}

/// Printer's marks selection. All drawn OUTSIDE the trim, by the
/// exporter only — they never touch the document scene.
#[derive(Debug, Clone, Copy, Default)]
pub struct MarkOptions {
    pub crop_marks: bool,
    pub registration_marks: bool,
    pub color_bars: bool,
    pub page_info: bool,
    /// Mark stroke weight in pt (default 0.25).
    pub weight_pt: f32,
    /// Offset of marks from the bleed edge in pt (default 6).
    pub offset_pt: f32,
}

/// Bleed per edge in pt. `None` ⇒ use the document's declared bleed
/// (designmap `DocumentPreference`), which may be zero.
#[derive(Debug, Clone, Copy, Default)]
pub struct BleedOptions {
    pub override_pt: Option<[f32; 4]>, // top, inside/left, bottom, outside/right
}

/// Image handling. Downsampling is OFF by default ("preserve").
///
/// Engine ADR 1355 — the settings an export profile gives each kind of
/// picture: colour, greyscale (one colour channel) and monochrome (one bit
/// a sample), each downsampled to a target above a threshold, and how the
/// pixels are compressed.
#[derive(Debug, Clone, Copy, Default)]
pub struct ImageOptions {
    /// Resample colour images whose effective resolution exceeds
    /// [`Self::downsample_above_ppi`] down to this ppi (bicubic). `None` =
    /// never resample. Greyscale images follow it unless they have their
    /// own.
    pub downsample_ppi: Option<f32>,
    /// The effective resolution above which a colour image is resampled;
    /// `None`: 1.25 × the target.
    pub downsample_above_ppi: Option<f32>,
    /// Greyscale images' target and threshold; `None`: the colour ones.
    pub gray_downsample_ppi: Option<f32>,
    pub gray_downsample_above_ppi: Option<f32>,
    /// Monochrome images' target and threshold; `None`: never resampled.
    pub mono_downsample_ppi: Option<f32>,
    pub mono_downsample_above_ppi: Option<f32>,
    /// How the pixels of a picture are compressed.
    pub compression: ImageCompression,
    /// JPEG quality (1-100) where a picture is JPEG-encoded; `None`: 90.
    pub jpeg_quality: Option<u8>,
}

/// Engine ADR 1355 — how an export compresses a picture's pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ImageCompression {
    /// A JPEG passes through as it is; every other picture, and a
    /// resampled one, is Flate (lossless): what every export did before.
    #[default]
    Keep,
    /// Every picture lossless (Flate), a JPEG decoded first.
    Zip,
    /// A JPEG passes through unless resampled; every other colour or
    /// greyscale picture is JPEG-encoded at the quality.
    Jpeg,
    /// As `Jpeg` for continuous-tone pictures (more than 256 colours);
    /// Flate for the others (flat art, screenshots, line work).
    Auto,
}

impl ImageCompression {
    /// `keep`, `zip`, `jpeg`, `auto`.
    pub fn from_name(name: &str) -> Option<Self> {
        Some(match name {
            "keep" => ImageCompression::Keep,
            "zip" => ImageCompression::Zip,
            "jpeg" => ImageCompression::Jpeg,
            "auto" => ImageCompression::Auto,
            _ => return None,
        })
    }
}

/// What to do with fonts whose fsType forbids embedding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RestrictedFontPolicy {
    /// Keep those runs as vector outlines + surface a diagnostic
    /// (the safe default — never silently non-compliant).
    #[default]
    Outline,
    /// Fail the export with `ExportError::FontNotEmbeddable`.
    Fail,
}

#[derive(Debug, Clone)]
pub struct ExportOptions {
    pub standard: PdfStandard,
    pub color_policy: ExportColorPolicy,
    /// Name of the output condition for the OutputIntent (e.g.
    /// "Coated FOGRA39"). Required for PDF/X-4 (with profile bytes
    /// in [`ExportProfiles::output_intent`]).
    pub output_condition: Option<String>,
    /// The pages to export, as spans of 0-based indices (first and last);
    /// the file holds them in document order and once each. `None` = all
    /// pages.
    pub pages: Option<Vec<(usize, usize)>>,
    pub marks: MarkOptions,
    pub bleed: BleedOptions,
    pub images: ImageOptions,
    pub restricted_fonts: RestrictedFontPolicy,
    /// Raster resolution for effect soft-mask stamps (shadows,
    /// glows). 150 ppi default — industry practice for shadow
    /// smasks.
    pub effect_dpi: f32,
    /// Document title for the Info dict / XMP (from document
    /// metadata, NOT wall-clock-derived).
    pub title: Option<String>,
    /// The PDF's bookmarks (`/Outlines`), in document order: InDesign's
    /// Include Bookmarks (ADR 171). Empty writes none.
    pub bookmarks: Vec<PdfBookmark>,
    /// Create Tagged PDF (ADR 182): the logical structure InDesign
    /// writes — Document, one Article, a Story per text story and a
    /// paragraph element per paragraph, each holding its text's marked
    /// content — with `/MarkInfo`, `/Lang` and the document title shown.
    pub tagged: bool,
    /// The document's language for `/Lang` (a BCP 47 tag such as
    /// `en-US`), when known.
    pub lang: Option<String>,
    /// Engine ADR 1500 — InDesign's "Use for Reading Order in Tagged PDF":
    /// the structure follows these articles, each an `Article` holding its
    /// members in order, then the stories no article holds. `None`: one
    /// `Article` of every story in document order.
    pub articles: Option<Vec<PdfArticle>>,
    /// The review comments to write as annotations (engine ADR 1055): one
    /// Text annotation per thread with a reply annotation per reply and a
    /// review-state annotation for a resolved thread, as Acrobat writes
    /// them. Empty writes none.
    pub comments: Vec<PdfComment>,
    /// Engine ADR 1336 — how a PDF/X-1a or X-3 export flattens the
    /// transparency its pages hold. `None`: a page that holds any is
    /// refused ([`ExportError::TransparencyNotFlattened`]). The other
    /// standards keep transparency live and ignore it.
    pub flattener: Option<FlattenerSettings>,
    /// Engine ADR 1355 — the `%PDF-` header's version of a plain PDF
    /// (`(1, 4)` .. `(1, 7)`), for a reader that wants an older one; `None`:
    /// the standard's ([`PdfStandard::pdf_version`]). The PDF/X levels fix
    /// their own.
    pub pdf_version: Option<(u8, u8)>,
    /// Engine ADR 1355 — a font of which the pages use at least this share
    /// of the glyphs (percent) is embedded whole: every glyph, its name
    /// without a subset tag. `None`: every font is subset.
    pub font_subset_below: Option<f32>,
    /// Engine ADR 1355 — the document's hyperlinks as Link annotations
    /// (the default); `false` writes none.
    pub hyperlinks: bool,
    /// Engine ADR 1355 — the document's slug area inside the media box.
    pub include_slug: bool,
    /// Engine ADR 1376 — the space the document's transparency blends in
    /// (its `TransparencyPreference`): a page that keeps transparency live
    /// names it as its transparency group's colour space, so a viewer
    /// composites as the document does on output.
    pub blending_space: paged_model::CompositingSpace,
    /// Engine ADR 1377 — where [`ExportColorPolicy::ConvertToDestination`]
    /// converts to.
    pub destination: ColorDestination,
    /// Engine ADR 1377 — which colour spaces carry their ICC profile. A
    /// PDF/X level keeps what it requires whatever this says: its output
    /// intent, and the `/DefaultRGB` of X-4 and X-3 under a CMYK intent.
    pub icc_profiles: IccProfiles,
    /// Engine ADR 1377 — the rasters of effects (shadows, glows, feathers)
    /// JPEG-encoded at this quality, 1 to 100; `None`: lossless (Flate).
    pub effect_jpeg_quality: Option<u8>,
    /// Engine ADR 1377 — under the sRGB destination, a process colour of
    /// 100 % black ink is written as RGB black ([`paged_compose::rich_black`]).
    pub rich_black: bool,
}

impl ExportOptions {
    /// The `%PDF-` header's version: [`Self::pdf_version`] for a plain PDF,
    /// the standard's otherwise.
    pub fn header_version(&self) -> (u8, u8) {
        match self.pdf_version {
            Some(v) if self.standard == PdfStandard::Pdf17 => v,
            _ => self.standard.pdf_version(),
        }
    }
}

/// The `format` of a comment's source that [`PdfComment::kept`] takes.
pub use paged_pdf_annots::SOURCE_FORMAT as KEPT_ANNOT_FORMAT;

/// One comment thread for the PDF (engine ADR 1055): a sticky note on a page
/// with its replies, as Acrobat's Comment tool makes one.
#[derive(Debug, Clone, PartialEq)]
pub struct PdfComment {
    /// The comment's id, written as the annotation's `/NM`.
    pub id: String,
    /// The 0-based index of the document page it is on.
    pub page_index: usize,
    /// Where on that page, in points from the page's top-left.
    pub at: [f32; 2],
    pub author: String,
    /// ISO 8601; written as the annotation's `/M`.
    pub date: Option<String>,
    pub text: String,
    /// The thread is resolved: written as `/State /Completed` of the
    /// `Review` state model, which Acrobat shows as a checked comment.
    pub resolved: bool,
    /// A PDF review state (`Accepted`, `Rejected`, `Cancelled`, `Completed`),
    /// written instead of `Completed` when given.
    pub review_state: Option<String>,
    pub replies: Vec<PdfReply>,
    /// The annotation the comment was read from (its `pdf-annot` source, engine
    /// ADR 1055): written back instead of a new note while the comment still
    /// says what it says.
    pub kept: Option<String>,
}

/// A reply in a [`PdfComment`] thread.
#[derive(Debug, Clone, PartialEq)]
pub struct PdfReply {
    pub id: String,
    pub author: String,
    pub date: Option<String>,
    pub text: String,
    /// As [`PdfComment::kept`].
    pub kept: Option<String>,
}

/// Engine ADR 1500 — an article of a tagged PDF's reading order.
#[derive(Debug, Clone, PartialEq)]
pub struct PdfArticle {
    /// The article's name, its element's `/T`.
    pub name: String,
    pub members: Vec<PdfArticleMember>,
}

/// Engine ADR 1500 — one member of a [`PdfArticle`], in reading order.
#[derive(Debug, Clone, PartialEq)]
pub enum PdfArticleMember {
    /// A text story, by its place in the document's stories (the
    /// structure key's `story`). A story an earlier member placed is not
    /// placed again.
    Story(u32),
    /// A graphic: a `Figure` element, with its alternative text, else its
    /// name, as `/Alt`.
    Figure { item: String, alt: Option<String> },
}

/// One PDF bookmark: an outline item going to a page, as InDesign 20.0.1
/// exports a document's bookmarks (`pdf-outlines.py`): its title, nested
/// under the nearest earlier item one level up, its destination the page
/// fitted in the window (`/Fit`).
#[derive(Debug, Clone, PartialEq)]
pub struct PdfBookmark {
    pub title: String,
    /// 0 for a top-level bookmark.
    pub depth: u32,
    /// The 0-based index of the document page it goes to.
    pub page_index: usize,
}

impl Default for ExportOptions {
    fn default() -> Self {
        Self {
            standard: PdfStandard::default(),
            color_policy: ExportColorPolicy::default(),
            output_condition: None,
            pages: None,
            marks: MarkOptions::default(),
            bleed: BleedOptions::default(),
            images: ImageOptions::default(),
            restricted_fonts: RestrictedFontPolicy::default(),
            // The derived Default gave 0.0, which the walk clamps to the
            // 72 dpi floor — so every default-options export stamped its
            // effects at half the resolution this field documents, the
            // in-repo tests included.
            effect_dpi: 150.0,
            title: None,
            bookmarks: Vec::new(),
            tagged: false,
            lang: None,
            articles: None,
            comments: Vec::new(),
            flattener: None,
            pdf_version: None,
            font_subset_below: None,
            hyperlinks: true,
            include_slug: false,
            blending_space: paged_model::CompositingSpace::Cmyk,
            destination: ColorDestination::OutputIntent,
            icc_profiles: IccProfiles::All,
            effect_jpeg_quality: None,
            rich_black: false,
        }
    }
}

/// ICC payloads the exporter embeds.
#[derive(Debug, Clone, Copy, Default)]
pub struct ExportProfiles<'a> {
    /// The document's CMYK working space (ICCBased /N 4 tagging).
    pub cmyk_working: Option<&'a [u8]>,
    /// The destination/output-intent profile (PDF/X DestOutputProfile).
    pub output_intent: Option<&'a [u8]>,
    /// sRGB profile for ICCBased /N 3 tagging of RGB content.
    /// `None` ⇒ RGB content emits as DeviceRGB.
    pub srgb: Option<&'a [u8]>,
}

/// Ink-manager state the exporter honours (Concept 2 — AC-8: these
/// never modified the swatches; export is where they take effect).
#[derive(Debug, Clone, Default)]
pub struct ExportInkSettings {
    /// Spot swatch ids to output as process (their alternate) and spot
    /// swatch id → alias-target spot swatch id: the one routing rule the
    /// separations plate view and the ink coverage read too (engine ADR
    /// 1391).
    pub routing: paged_compose::InkRouting,
    pub use_standard_lab_for_spots: bool,
}

/// One non-fatal export finding (restricted font, missing image,
/// unembeddable resource). Surfaced to preflight, never silent.
#[derive(Debug, Clone, PartialEq)]
pub enum ExportDiagnostic {
    FontNotEmbeddable {
        font_id: u32,
        runs_outlined: usize,
    },
    ImageMissingBytes {
        image_index: u32,
    },
    /// Engine ADR 1008 — an effect-stack layer (Gaussian blur, noise,
    /// colour adjustment) has no PDF operator; it was drawn as an image
    /// at `ppi` inside its transparency group.
    EffectRasterized {
        ppi: f32,
    },
    /// The build carries no rasterizer (`raster-effects` off): the layer's
    /// content was written without its effect.
    EffectNotRasterized,
    /// Engine ADR 1034 — a group in one of Photoshop's blend modes, which
    /// PDF cannot name, drawn as a raster of its composite with the
    /// backdrop baked in (at `ExportOptions::effect_dpi`).
    BlendModeRasterized {
        mode: &'static str,
    },
    /// Engine ADR 1336 — a PDF/X-1a or X-3 export drew a region where
    /// transparency acts as an image of the page there, at `ppi`.
    /// `reason` says why the region could not stay vector.
    TransparencyRasterized {
        ppi: f32,
        reason: &'static str,
    },
    /// Engine ADR 1337 — a PDF/X-1a or X-3 export replaced a transparent
    /// object by opaque vector pieces of the colours it composites to.
    TransparencyVectorized {
        what: &'static str,
    },
    /// Engine ADR 1335 — something the document asked for that the
    /// standard does not allow was left out: links or comments inside
    /// the page, a tagged structure.
    OmittedByStandard {
        what: &'static str,
        standard: &'static str,
        count: usize,
    },
}

/// Severity of a preflight finding (panels.md gap 20). Errors block a
/// faithful export; warnings note a degraded-but-shipped outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FindingSeverity {
    Warning,
    Error,
}

impl FindingSeverity {
    pub fn as_str(self) -> &'static str {
        match self {
            FindingSeverity::Warning => "warning",
            FindingSeverity::Error => "error",
        }
    }
}

impl ExportDiagnostic {
    /// Stable lower-snake code for the finding (panels.md gap 20) so a
    /// panel can group/icon without parsing `message`.
    pub fn code(&self) -> &'static str {
        match self {
            ExportDiagnostic::FontNotEmbeddable { .. } => "font_not_embeddable",
            ExportDiagnostic::ImageMissingBytes { .. } => "image_missing_bytes",
            ExportDiagnostic::EffectRasterized { .. } => "effect_rasterized",
            ExportDiagnostic::EffectNotRasterized => "effect_not_rasterized",
            ExportDiagnostic::BlendModeRasterized { .. } => "blend_mode_rasterized",
            ExportDiagnostic::TransparencyRasterized { .. } => "transparency_rasterized",
            ExportDiagnostic::TransparencyVectorized { .. } => "transparency_vectorized",
            ExportDiagnostic::OmittedByStandard { .. } => "omitted_by_standard",
        }
    }

    /// Severity. Both current findings are warnings: the font path
    /// keeps the run as vector outlines (visually faithful, just not
    /// selectable/searchable) and the image path falls back to a
    /// placeholder — neither aborts the export. A future
    /// embed-or-fail policy would raise the font case to `Error`.
    pub fn severity(&self) -> FindingSeverity {
        match self {
            ExportDiagnostic::FontNotEmbeddable { .. } => FindingSeverity::Warning,
            ExportDiagnostic::ImageMissingBytes { .. } => FindingSeverity::Warning,
            ExportDiagnostic::EffectRasterized { .. } => FindingSeverity::Warning,
            ExportDiagnostic::EffectNotRasterized => FindingSeverity::Warning,
            ExportDiagnostic::BlendModeRasterized { .. } => FindingSeverity::Warning,
            ExportDiagnostic::TransparencyRasterized { .. }
            | ExportDiagnostic::TransparencyVectorized { .. }
            | ExportDiagnostic::OmittedByStandard { .. } => FindingSeverity::Warning,
        }
    }

    /// Human-readable summary for the dialog.
    pub fn message(&self) -> String {
        match self {
            ExportDiagnostic::FontNotEmbeddable {
                font_id,
                runs_outlined,
            } => {
                format!("font {font_id} forbids embedding; {runs_outlined} run(s) kept as outlines")
            }
            ExportDiagnostic::ImageMissingBytes { image_index } => {
                format!("placed image {image_index} had no usable bytes; placeholder drawn")
            }
            ExportDiagnostic::EffectRasterized { ppi } => format!(
                "an object's blur, noise or color adjustment has no PDF form; it was drawn as \
                 an image at {ppi:.0} ppi"
            ),
            ExportDiagnostic::EffectNotRasterized => "an object's blur, noise or color \
                 adjustment has no PDF form and this build cannot rasterise it; the object was \
                 written without it"
                .to_string(),
            ExportDiagnostic::BlendModeRasterized { mode } => format!(
                "blend mode {mode} has no PDF equivalent; the group is drawn as a raster of \
                 its composite with what lies under it, at the effect resolution"
            ),
            ExportDiagnostic::TransparencyRasterized { ppi, reason } => format!(
                "transparency flattened: where it acts, the page is drawn as an image at \
                 {ppi:.0} ppi ({reason})"
            ),
            ExportDiagnostic::TransparencyVectorized { what } => format!(
                "transparency flattened: {what} is drawn as opaque vector shapes in the colours \
                 it composites to"
            ),
            ExportDiagnostic::OmittedByStandard {
                what,
                standard,
                count,
            } => format!("{standard} does not allow {what}; {count} left out"),
        }
    }

    /// The finding as the shared loss entry (capability register C18): its
    /// `code`, `message`, and how the object fared: drawn as an image or as
    /// outlines (`approximated`), or written without what it lost
    /// (`dropped`).
    pub fn loss(&self) -> paged_model::report::LossEntry {
        use paged_model::report::{LossEntry, LossSeverity};
        let severity = match self {
            ExportDiagnostic::FontNotEmbeddable { .. }
            | ExportDiagnostic::EffectRasterized { .. }
            | ExportDiagnostic::BlendModeRasterized { .. }
            | ExportDiagnostic::TransparencyRasterized { .. } => LossSeverity::Approximated,
            ExportDiagnostic::TransparencyVectorized { .. } => LossSeverity::Info,
            ExportDiagnostic::ImageMissingBytes { .. }
            | ExportDiagnostic::EffectNotRasterized
            | ExportDiagnostic::OmittedByStandard { .. } => LossSeverity::Dropped,
        };
        LossEntry::new(self.code(), severity, self.message())
    }
}

/// An export's findings as one loss report, one entry per code and message.
pub fn loss_report(diagnostics: &[ExportDiagnostic]) -> paged_model::report::LossReport {
    diagnostics
        .iter()
        .map(ExportDiagnostic::loss)
        .collect::<Vec<_>>()
        .into()
}

/// Structured preflight finding (panels.md gap 20): the raw export
/// diagnostic enriched with severity + the body-page index it was
/// raised on (when known). The export reply carries these so the
/// dialog can render a grouped, severity-coloured findings list and
/// jump to the offending page.
#[derive(Debug, Clone, PartialEq)]
pub struct PreflightFinding {
    pub code: &'static str,
    pub severity: FindingSeverity,
    pub message: String,
    /// Flat body-page index the finding was raised on; `None` for
    /// findings raised at document `finish()` (no single page).
    pub page_index: Option<usize>,
    /// Engine ADR 1389 — the page item the finding is about (its `Self`
    /// id): the frame of an overset story or of a missing picture, as the
    /// build's diagnostic names it. `None` when the finding is about no
    /// one item (a font, the document).
    pub item: Option<String>,
}

impl PreflightFinding {
    fn from_diag(d: &ExportDiagnostic, page_index: Option<usize>) -> Self {
        Self {
            code: d.code(),
            severity: d.severity(),
            message: d.message(),
            page_index,
            item: None,
        }
    }

    /// Punch-list — promote a BUILD-time render diagnostic (overset,
    /// missing image link, missing/undecodable resource) collected at
    /// `build_document` into a preflight finding, so the export dialog's
    /// findings list surfaces document problems alongside the
    /// export-stage ones (font embedding, image bytes). The build already
    /// computed these; the exporter previously dropped them on the floor.
    fn from_render_diagnostic(d: &paged_renderer::Diagnostic) -> Self {
        use paged_renderer::{DiagnosticCode as C, Severity as S};
        let code: &'static str = match d.code {
            C::OversetTextDropped => "overset_text_dropped",
            C::ImageLinkMissing => "image_link_missing",
            C::ImageDecodeFailed => "image_decode_failed",
            C::ImageClippingPathDeferred => "image_clipping_path_deferred",
            C::FootnoteOverflow => "footnote_overflow",
            C::SectionNumberingFallback => "section_numbering_fallback",
            C::FontSubstituted => "font_substituted",
            C::ImageContentUnrenderable => "image_content_unrenderable",
            C::ImageDrawnFromPreview => "image_drawn_from_preview",
        };
        // `FindingSeverity` has no `Info` rung; build infos ride as
        // warnings (the preflight list groups by warning/error only).
        let severity = match d.severity {
            S::Error => FindingSeverity::Error,
            S::Warning | S::Info => FindingSeverity::Warning,
        };
        Self {
            code,
            severity,
            message: d.message.clone(),
            page_index: d.page_index,
            item: d.frame_id.clone(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ExportError {
    #[error("{standard} requires an output intent profile")]
    MissingOutputIntent { standard: &'static str },
    /// Engine ADR 1336 — a PDF/X-1a or X-3 export with no flattener of a
    /// document whose pages hold transparency: refused, never written
    /// with the transparency silently dropped.
    #[error("{}", flatten::describe_unflattened(standard, objects))]
    TransparencyNotFlattened {
        standard: &'static str,
        objects: Vec<flatten::TransparentObject>,
    },
    /// A page larger than PDF 1.3 can state (200 in a side) in a standard
    /// written as PDF 1.3, which has no `/UserUnit`.
    #[error("page {} is larger than {standard} allows (200 in a side)", page_index + 1)]
    PageTooLarge {
        page_index: usize,
        standard: &'static str,
    },
    /// The flattened page still held transparency: a flattener defect,
    /// reported instead of a file that breaks its standard.
    #[error("page {}: the flattener left transparency: {what}", page_index + 1)]
    FlattenIncomplete { page_index: usize, what: String },
    #[error("font {font_id} forbids embedding (fsType) and policy is Fail")]
    FontNotEmbeddable { font_id: u32 },
    #[error("page index {0} out of range")]
    PageOutOfRange(usize),
    #[error("no page chosen to export")]
    NoPages,
    #[error("font subsetting failed: {0}")]
    Subset(String),
    #[error("export session in wrong state: {0}")]
    SessionState(&'static str),
}

/// Resolves a `font_id` (the display list's glyph-table id space)
/// to the ORIGINAL face bytes. Both the renderer's `FontTable` and
/// `CanvasModel` can implement this.
pub trait FontByteSource {
    fn font_bytes(&self, font_id: u32) -> Option<&[u8]>;

    /// The face in those bytes the layout shaped `font_id` with, when
    /// they are a font collection (`.ttc`, `.otc`): the face the exporter
    /// reads metrics from, subsets and embeds. 0, the default, for a
    /// single-face file and for a source whose layout only ever reads a
    /// collection's first face.
    fn face_index(&self, _font_id: u32) -> u32 {
        0
    }
}

impl FontByteSource for paged_renderer::FontTable {
    fn font_bytes(&self, font_id: u32) -> Option<&[u8]> {
        self.face_data(font_id)
    }
}

/// Everything the exporter consumes. The display list alone cannot
/// recover spot ink names/alternates or true source colour spaces,
/// so the scene palette + the CMM ride along.
pub struct ExportInput<'a> {
    pub doc: &'a paged_renderer::BuiltDocument,
    pub palette: &'a paged_model::Graphic,
    /// `None` ⇒ text stays as vector outlines (no font embedding).
    pub fonts: Option<&'a dyn FontByteSource>,
    pub cmm: &'a dyn paged_color::Cmm,
    pub profiles: ExportProfiles<'a>,
    pub inks: ExportInkSettings,
    pub options: ExportOptions,
    /// Document bleed/slug parsed from the designmap (pt, TLBR);
    /// the options' override wins when present.
    pub doc_bleed: [f32; 4],
    pub doc_slug: [f32; 4],
}

pub struct ExportResult {
    pub bytes: Vec<u8>,
    pub diagnostics: Vec<ExportDiagnostic>,
    /// panels.md gap 20 — the user-facing preflight list. Leads with the
    /// promoted BUILD diagnostics (overset / missing link / missing font,
    /// computed at `build_document`; punch-list) and then the export-stage
    /// `diagnostics` enriched with severity + page. NOT parallel to
    /// `diagnostics` (it is a superset): `diagnostics` stays the raw
    /// export-stage vector.
    pub findings: Vec<PreflightFinding>,
    pub pages_exported: usize,
}

/// One-shot export over every page in range.
/// PDF's largest page side in default user space units (ISO 32000-1
/// Annex C: 14,400 units, 200 in).
pub const MAX_PAGE_UNITS: f32 = 14_400.0;

/// Engine ADR 1094 — the `/UserUnit` a page of `media_w × media_h` pt is
/// written in: 1 while both sides fit [`MAX_PAGE_UNITS`], otherwise the
/// smallest whole number that brings the longer side within it (whole
/// numbers keep the page's numbers exact for RIPs that read them).
pub fn user_unit_for(media_w: f32, media_h: f32) -> f32 {
    let longest = media_w.max(media_h);
    if !longest.is_finite() || longest <= MAX_PAGE_UNITS {
        1.0
    } else {
        (longest / MAX_PAGE_UNITS).ceil()
    }
}

pub fn export_pdf(input: ExportInput<'_>) -> Result<ExportResult, ExportError> {
    let mut session = ExportSession::begin(&input)?;
    while session.pages_remaining() > 0 {
        session.export_next_page(&input)?;
    }
    session.finish(&input)
}

/// Incremental export session — one page per `export_next_page`
/// call, so a synchronous worker can interleave progress replies and
/// honour cancellation between pages (the protocol-26 wire drives
/// this from the main thread).
///
/// The session holds NO borrow of the inputs (so a worker can park
/// it in a map across messages and own the BuiltDocument beside it);
/// instead the SAME logical [`ExportInput`] must be passed to every
/// call — the writer state indexes into `input.doc.pages` and pools
/// fonts/profiles across pages, so swapping inputs mid-session
/// produces a corrupt document.
pub struct ExportSession {
    state: writer::DocState,
    page_indices: Vec<usize>,
    next: usize,
    diagnostics: Vec<ExportDiagnostic>,
    /// panels.md gap 20 — body-page index each diagnostic was raised
    /// on, parallel to `diagnostics`. `None` for findings raised at
    /// document `finish()`. Stamped by diffing the diagnostics length
    /// before/after each `export_next_page`.
    finding_pages: Vec<Option<usize>>,
    /// Engine ADR 1336 — the ink greys of the pictures flattened regions
    /// show, kept for the session.
    pictures: flatten::InkPictures,
}

impl ExportSession {
    pub fn begin(input: &ExportInput<'_>) -> Result<Self, ExportError> {
        let standard = input.options.standard;
        if standard.is_pdfx() && input.profiles.output_intent.is_none() {
            return Err(ExportError::MissingOutputIntent {
                standard: standard.title(),
            });
        }
        let total = input.doc.pages.len();
        let page_indices: Vec<usize> = match &input.options.pages {
            Some(spans) => {
                let mut chosen = std::collections::BTreeSet::new();
                for &(from, to) in spans {
                    if to >= total || from > to {
                        return Err(ExportError::PageOutOfRange(to.max(from)));
                    }
                    chosen.extend(from..=to);
                }
                if chosen.is_empty() {
                    return Err(ExportError::NoPages);
                }
                chosen.into_iter().collect()
            }
            None => (0..total).collect(),
        };
        // Engine ADR 1336 — a level that forbids transparency, with no
        // flattener chosen: every page that holds any is named before a
        // byte is written.
        if standard.forbids_transparency() && input.options.flattener.is_none() {
            let objects = flatten::transparent_objects(input.doc, &page_indices);
            if !objects.is_empty() {
                return Err(ExportError::TransparencyNotFlattened {
                    standard: standard.title(),
                    objects,
                });
            }
        }
        let state = writer::DocState::new(input);
        Ok(Self {
            state,
            page_indices,
            next: 0,
            diagnostics: Vec::new(),
            finding_pages: Vec::new(),
            pictures: flatten::InkPictures::default(),
        })
    }

    pub fn page_count(&self) -> usize {
        self.page_indices.len()
    }

    pub fn pages_done(&self) -> usize {
        self.next
    }

    pub fn pages_remaining(&self) -> usize {
        self.page_indices.len() - self.next
    }

    /// Write a page that is not among `input.doc.pages`, after the ones that
    /// are written: a caller that makes its pages one at a time holds one.
    /// The session of such an export starts without pages.
    pub fn add_page(
        &mut self,
        input: &ExportInput<'_>,
        page: &paged_renderer::BuiltPage,
    ) -> Result<(), ExportError> {
        if self.pages_remaining() > 0 {
            return Err(ExportError::SessionState(
                "pages remaining; export them first",
            ));
        }
        self.page_indices.push(self.next);
        self.write_page(input, page, self.next)
    }

    pub fn export_next_page(&mut self, input: &ExportInput<'_>) -> Result<(), ExportError> {
        let Some(&page_index) = self.page_indices.get(self.next) else {
            return Err(ExportError::SessionState("no pages remaining"));
        };
        #[cfg(not(target_arch = "wasm32"))]
        picture::prepare_ahead(
            &mut self.state,
            self.page_indices[self.next..]
                .iter()
                .map(|i| &input.doc.pages[*i].list),
            &input.options.images,
        );
        self.write_page(input, &input.doc.pages[page_index], page_index)
    }

    fn write_page(
        &mut self,
        input: &ExportInput<'_>,
        page: &paged_renderer::BuiltPage,
        page_index: usize,
    ) -> Result<(), ExportError> {
        // Engine ADR 1357 — the page as output draws it: `[Black]` overprints
        // where the document says so.
        let list = paged_compose::overprint_black(&page.list);
        // Engine ADR 1377 — 100 % black as RGB black, where asked.
        let list = if self.state.srgb_destination && input.options.rich_black {
            paged_compose::rich_black(list)
        } else {
            list
        };
        // Engine ADR 1336 — a level that forbids transparency draws the
        // page through its flattening plan: what stays vector, what is
        // replaced by opaque pieces or by an image of the page.
        let plan = if input.options.standard.forbids_transparency() {
            Some(flatten::plan_page(
                input,
                &list,
                page_index,
                self.state.blend_cmyk.as_deref(),
                &mut self.pictures,
                &mut self.diagnostics,
            )?)
        } else {
            None
        };
        page::export_page(
            &mut self.state,
            input,
            page,
            &list,
            page_index,
            plan.as_ref(),
            &mut self.diagnostics,
        )?;
        // Stamp every diagnostic this page raised with the body-page
        // index, so the preflight finding can deep-link to it. Newly
        // pushed slots (if any) fill with this page index; existing
        // slots from prior pages keep theirs.
        self.finding_pages
            .resize(self.diagnostics.len(), Some(page_index));
        self.next += 1;
        Ok(())
    }

    pub fn finish(mut self, input: &ExportInput<'_>) -> Result<ExportResult, ExportError> {
        if self.pages_remaining() > 0 {
            return Err(ExportError::SessionState(
                "pages remaining; export them first",
            ));
        }
        let bytes = self.state.finish(input, &mut self.diagnostics)?;
        // Document-`finish` diagnostics have no single page.
        self.finding_pages.resize(self.diagnostics.len(), None);
        // Punch-list — promote the BUILD diagnostics (overset, missing
        // link/font, …) the pipeline collected on `BuiltDocument` into
        // findings FIRST, so document-level problems lead the preflight
        // list; the export-stage findings (font embed / image bytes)
        // follow.
        let findings = input
            .doc
            .diagnostics
            .items
            .iter()
            .map(PreflightFinding::from_render_diagnostic)
            .chain(
                self.diagnostics
                    .iter()
                    .zip(self.finding_pages.iter())
                    .map(|(d, page)| PreflightFinding::from_diag(d, *page)),
            )
            .collect();
        Ok(ExportResult {
            bytes,
            diagnostics: self.diagnostics,
            findings,
            pages_exported: self.next,
        })
    }
}

/// Re-export for consumers assembling glyph tables.
pub use paged_compose::GlyphRunEntry;

/// What the Info dictionary's `/Creator` and the packet's
/// `xmp:CreatorTool` both say.
pub(crate) const CREATOR_TOOL: &str = "paged";
/// What the Info dictionary's `/Producer` and the packet's `pdf:Producer`
/// both say.
pub(crate) const PRODUCER: &str = "paged-export-pdf";
/// The fixed date (year, month, day; midnight UTC) every date of the file
/// is: never the wall clock, so the same export is the same bytes. PDF/X
/// asks for the dates to be present and to agree, not to be recent.
pub(crate) const EPOCH: (u16, u8, u8) = (2000, 1, 1);

/// The document's title as the Info dictionary and the XMP packet both
/// write it. PDF/X wants one, so an untitled document is "Untitled"
/// there; a plain PDF 1.7 without a title writes none.
pub(crate) fn document_title<'a>(input: &'a ExportInput<'_>) -> Option<&'a str> {
    match input.options.title.as_deref().filter(|t| !t.is_empty()) {
        Some(title) => Some(title),
        None => input.options.standard.is_pdfx().then_some("Untitled"),
    }
}

/// The PDF/X-4 XMP packet. DETERMINISTIC: the ids are `digest` (a digest
/// of the file's objects, `writer::digest128`); dates are a fixed epoch
/// (PDF/X allows any valid date — golden-file byte-identity wins).
///
/// It carries what ISO 15930-7 asks of the metadata stream
/// (`pdfxid:GTS_PDFXVersion`, `xmp:CreateDate`, `xmp:ModifyDate`,
/// `xmp:MetadataDate`, `pdf:Trapped`, `dc:title`) and says the same as
/// the Info dictionary wherever both speak (`writer::DocState::finish`).
pub(crate) fn xmp_packet(input: &ExportInput<'_>, digest: &[u8; 16]) -> String {
    let mut xmp = xmp_writer::XmpWriter::new();
    if let Some(title) = document_title(input) {
        xmp.title([(None, title)]);
    }
    xmp.creator_tool(CREATOR_TOOL);
    xmp.producer(PRODUCER);
    xmp.pdf_version("1.6");
    // Fixed epoch — never wall-clock (determinism, concept AC-9).
    let (year, month, day) = EPOCH;
    let date = xmp_writer::DateTime {
        year,
        month: Some(month),
        day: Some(day),
        hour: Some(0),
        minute: Some(0),
        second: Some(0),
        timezone: Some(xmp_writer::Timezone::Utc),
    };
    xmp.create_date(date);
    xmp.modify_date(date);
    xmp.metadata_date(date);
    xmp.trapped(false);
    // Deterministic ids from the document content.
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    let id = format!("uuid:paged-{hex}");
    xmp.document_id(&id);
    xmp.instance_id(&id);
    // ISO 15930-7 asks for both: the first and only version of the file.
    xmp.version_id("1");
    xmp.rendition_class(xmp_writer::RenditionClass::Default);
    // PDF/X conformance key.
    xmp.pdfx_version("PDF/X-4");
    xmp.finish(None)
}

/// True when this paint needs the CMYK overprint graphics state.
pub(crate) fn paint_is_cmyk(paint: &Paint) -> bool {
    matches!(paint, Paint::Cmyk { .. })
}

#[allow(unused)]
pub(crate) fn glyph_table_of(list: &paged_compose::DisplayList) -> Option<&GlyphRunTable> {
    list.glyph_runs.as_ref()
}

#[cfg(test)]
mod user_unit_tests {
    use super::user_unit_for;

    #[test]
    fn pages_within_the_limit_keep_unit_one() {
        assert_eq!(user_unit_for(595.0, 842.0), 1.0);
        assert_eq!(user_unit_for(14_400.0, 100.0), 1.0);
    }

    #[test]
    fn longer_pages_take_the_smallest_whole_unit() {
        // 787 cm and 898 cm are 22,309 pt and 25,455 pt.
        assert_eq!(user_unit_for(22_309.0, 5_783.0), 2.0);
        assert_eq!(user_unit_for(425.0, 25_455.0), 2.0);
        assert_eq!(user_unit_for(43_201.0, 10.0), 4.0);
    }
}

#[cfg(test)]
mod preflight_tests {
    use super::*;

    #[test]
    fn preflight_finding_maps_code_severity_and_page() {
        // panels.md gap 20 — structured findings carry a stable code,
        // a severity, and the page they were raised on.
        let font = ExportDiagnostic::FontNotEmbeddable {
            font_id: 7,
            runs_outlined: 3,
        };
        let f = PreflightFinding::from_diag(&font, Some(2));
        assert_eq!(f.code, "font_not_embeddable");
        assert_eq!(f.severity, FindingSeverity::Warning);
        assert_eq!(f.page_index, Some(2));
        assert!(f.message.contains('7') && f.message.contains('3'));

        let img = ExportDiagnostic::ImageMissingBytes { image_index: 4 };
        let f = PreflightFinding::from_diag(&img, None);
        assert_eq!(f.code, "image_missing_bytes");
        assert_eq!(f.severity, FindingSeverity::Warning);
        assert_eq!(f.page_index, None);
        assert_eq!(FindingSeverity::Warning.as_str(), "warning");
        assert_eq!(FindingSeverity::Error.as_str(), "error");
    }
}

#[cfg(test)]
mod loss_tests {
    use super::*;
    use paged_model::report::LossSeverity;

    #[test]
    fn findings_become_one_loss_report() {
        let r = loss_report(&[
            ExportDiagnostic::EffectRasterized { ppi: 300.0 },
            ExportDiagnostic::ImageMissingBytes { image_index: 2 },
            ExportDiagnostic::EffectRasterized { ppi: 300.0 },
        ]);
        assert_eq!(r.losses.len(), 2);
        let fx = r.get("effect_rasterized").unwrap();
        assert_eq!((fx.count, fx.severity), (2, LossSeverity::Approximated));
        assert_eq!(
            r.get("image_missing_bytes").unwrap().severity,
            LossSeverity::Dropped
        );
    }
}
