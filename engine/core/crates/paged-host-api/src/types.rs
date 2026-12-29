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

//! The value types of the host trait.

use serde::{Deserialize, Serialize};

use crate::options::{PdfExportOptions, PAGE_SIZES};
use crate::VPath;

/// An open document, as the host that opened it names it. Valid until the
/// document is closed; never reused within a host.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct DocHandle(pub u32);

impl std::fmt::Display for DocHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "doc#{}", self.0)
    }
}

/// The page size a new document takes when none is named: what `paged new`
/// has always made.
pub const DEFAULT_PAGE_SIZE: &str = "letter";

/// A new document's layout: `paged new`'s flags fill it (`--size` spells
/// the width and the height), and a script's option object deserialises
/// into it (`widthPt`, `heightPt`, `pages`, `facing`, and engine ADR 1357's
/// `profile`, `orientation`, `margins`, `columns`, `gutter`, `bleed`,
/// `slug`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct NewDocument {
    /// Engine ADR 1357 — a document profile of the host
    /// ([`DocumentHost::export_profiles`](crate::DocumentHost::export_profiles)
    /// of kind `newDocument`) the settings start from; a field given away
    /// from its default here overrides the profile's.
    pub profile: Option<String>,
    /// A named page size or `WIDTHxHEIGHT` in points
    /// ([`parse_page_size`](crate::options::parse_page_size)); it wins over
    /// `width_pt` and `height_pt`.
    pub size: Option<String>,
    /// Page width and height, in points.
    #[serde(alias = "width")]
    pub width_pt: f32,
    #[serde(alias = "height")]
    pub height_pt: f32,
    pub pages: u32,
    /// Facing spreads, page 1 a right-hand page.
    pub facing: bool,
    /// `portrait` (the height the longer side) or `landscape`; `None`: the
    /// size as given.
    pub orientation: Option<String>,
    /// Every page's margins, `[top, inside or left, bottom, outside or
    /// right]` in points, a left-hand page's inside on its right; `None`: none.
    pub margins: Option<[f32; 4]>,
    /// Every page's columns; `None`: one.
    pub columns: Option<u32>,
    /// The gap between columns, in points; `None`: none.
    pub gutter: Option<f32>,
    /// The document's bleed, `[top, inside or left, bottom, outside or
    /// right]` in points; `None`: none.
    pub bleed: Option<[f32; 4]>,
    /// The document's slug, in the same order; `None`: none.
    pub slug: Option<[f32; 4]>,
}

impl Default for NewDocument {
    /// One page of [`DEFAULT_PAGE_SIZE`].
    fn default() -> Self {
        let (_, width_pt, height_pt) = PAGE_SIZES
            .iter()
            .find(|(name, ..)| *name == DEFAULT_PAGE_SIZE)
            .copied()
            .unwrap_or(("", 612.0, 792.0));
        NewDocument {
            profile: None,
            size: None,
            width_pt,
            height_pt,
            pages: 1,
            facing: false,
            orientation: None,
            margins: None,
            columns: None,
            gutter: None,
            bleed: None,
            slug: None,
        }
    }
}

impl NewDocument {
    /// These settings over the profile `base`: every field of `self` that
    /// is not at its default replaces the profile's (a size given in either
    /// spelling replaces both). The result names no profile.
    pub fn over(&self, base: &NewDocument) -> NewDocument {
        let d = NewDocument::default();
        fn pick<T: Clone + PartialEq>(mine: &T, default: &T, base: &T) -> T {
            if mine != default {
                mine.clone()
            } else {
                base.clone()
            }
        }
        let sized =
            self.size.is_some() || self.width_pt != d.width_pt || self.height_pt != d.height_pt;
        let (size, width_pt, height_pt) = if sized {
            (self.size.clone(), self.width_pt, self.height_pt)
        } else {
            (base.size.clone(), base.width_pt, base.height_pt)
        };
        NewDocument {
            profile: None,
            size,
            width_pt,
            height_pt,
            pages: pick(&self.pages, &d.pages, &base.pages),
            facing: pick(&self.facing, &d.facing, &base.facing),
            orientation: pick(&self.orientation, &d.orientation, &base.orientation),
            margins: pick(&self.margins, &d.margins, &base.margins),
            columns: pick(&self.columns, &d.columns, &base.columns),
            gutter: pick(&self.gutter, &d.gutter, &base.gutter),
            bleed: pick(&self.bleed, &d.bleed, &base.bleed),
            slug: pick(&self.slug, &d.slug, &base.slug),
        }
    }

    /// The page size, turned to the orientation asked.
    pub fn page_size(&self) -> Result<(f32, f32), HostError> {
        let (w, h) = self.unturned_size()?;
        Ok(match self.orientation.as_deref() {
            None => (w, h),
            Some("portrait") => (w.min(h), w.max(h)),
            Some("landscape") => (w.max(h), w.min(h)),
            Some(other) => {
                return Err(HostError::new(
                    HostErrorKind::Invalid,
                    format!("orientation {other:?}: portrait or landscape"),
                ))
            }
        })
    }

    /// The page size, in points: `size` when it names one, else the width
    /// and the height.
    fn unturned_size(&self) -> Result<(f32, f32), HostError> {
        match &self.size {
            Some(spec) => crate::options::parse_page_size(spec).ok_or_else(|| {
                HostError::new(
                    HostErrorKind::Invalid,
                    format!(
                        "--size wants a name (letter, legal, tabloid, a3, a4, a5) or WxH in \
                         points, got {spec:?}"
                    ),
                )
            }),
            None if self.width_pt > 0.0 && self.height_pt > 0.0 => {
                Ok((self.width_pt, self.height_pt))
            }
            None => Err(HostError::new(
                HostErrorKind::Invalid,
                "a page has area: widthPt and heightPt are above 0",
            )),
        }
    }
}

/// What closing does with unsaved changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SaveChoice {
    /// Save to the document's path first (an untitled document refuses).
    Save,
    /// Drop the unsaved changes.
    Discard,
}

/// Pages of a document, by position (0-based, inclusive).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PageRange {
    #[default]
    All,
    Span {
        first: u32,
        last: u32,
    },
}

/// The settings of a PDF export: a profile the host offers by name
/// ([`DocumentHost::export_profiles`](crate::DocumentHost::export_profiles)),
/// or paged's PDF options (which may name a profile to start from).
#[derive(Debug, Clone)]
pub enum PdfSettings {
    Profile(String),
    Options(Box<PdfExportOptions>),
}

impl PdfSettings {
    /// The settings as options: a profile is the options that name it.
    pub fn options(&self) -> PdfExportOptions {
        match self {
            PdfSettings::Profile(name) => PdfExportOptions {
                profile: Some(name.clone()),
                ..PdfExportOptions::default()
            },
            PdfSettings::Options(options) => (**options).clone(),
        }
    }
}

/// An export.
#[derive(Debug, Clone)]
pub enum ExportRequest {
    Pdf {
        settings: PdfSettings,
        pages: PageRange,
        to: VPath,
    },
    /// Engine ADR 1356 — pages, spreads or an item as images,
    /// as [`DocumentHost::render`](crate::DocumentHost::render) writes
    /// them: one file per image, the host naming all but the first after
    /// `to`.
    Image {
        options: Box<crate::options::RenderOptions>,
        to: VPath,
    },
    /// The document in a format without options: IDML, `.paged`, or the
    /// Office format it was opened from.
    File {
        format: crate::ExportFormat,
        to: VPath,
    },
    /// Engine ADR 1358 — the XML structure, from the root or an element.
    Xml {
        options: crate::XmlExportOptions,
        to: VPath,
    },
}

/// What an export wrote.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub files: Vec<VPath>,
    pub pages: u32,
    pub bytes: u64,
    /// What the exporter reported (preflight findings, what a format
    /// could not carry).
    pub diagnostics: Vec<String>,
}

/// What a host knows about an open document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub handle: DocHandle,
    /// The file name, or the host's name for an untitled document.
    pub name: String,
    /// Where it was opened from or last saved to; `None` while untitled.
    pub path: Option<VPath>,
    /// Changed since it was opened or last saved.
    pub modified: bool,
    pub pages: u32,
}

/// The kinds of export profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProfileKind {
    Pdf,
    Image,
    NewDocument,
}

/// A named set of export settings a host offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProfile {
    pub name: String,
    pub kind: ProfileKind,
    pub description: String,
}

/// Where a font comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FontSource {
    /// Installed on, or configured for, the host.
    Host,
    /// Shipped with a document (a document fonts folder).
    Document,
    /// The engine's fallback.
    Fallback,
}

/// A font documents can use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontInfo {
    pub family: String,
    pub style: String,
    pub postscript_name: Option<String>,
    pub source: FontSource,
}

/// The state of a document's link (engine ADR 1330).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkStatus {
    /// The file is where the link resolves and is what the document drew.
    Normal,
    /// No file answers the link.
    Missing,
    /// The file changed since the document read it, or appeared after the
    /// document drew it missing: `update` reads it again.
    OutOfDate,
    /// The document carries the file's bytes itself.
    Embedded,
}

/// A document's link: a placed file, by the frame that holds it (engine ADR
/// 1330).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkInfo {
    /// The link, by the address of the frame that holds it
    /// (`rectangle:u1f`): what `relink`, `update` and `embed` name.
    pub id: String,
    /// The linked file's name.
    pub name: String,
    /// The link as the document spells it (`LinkResourceURI`).
    pub uri: String,
    /// Where the link resolves now: a file-system path for the command
    /// line, a sandbox path in a script (`null` outside the sandbox and for
    /// a missing link).
    pub path: Option<String>,
    pub status: LinkStatus,
    /// The file's size in bytes, when it is found.
    pub size: Option<u64>,
    /// When the file was last modified, in milliseconds since 1970, when
    /// it is found.
    pub modified: Option<f64>,
    /// The file's kind by its name (`JPEG`, `PNG`, `TIFF`, `Photoshop`,
    /// `EPS`, `Illustrator`, `PDF`, `SVG`, …).
    pub format: String,
    /// Whether the document draws the file: `false` for a missing link and
    /// for a file no decoder reads.
    pub drawn: bool,
}

/// Whether a font a document uses is served (engine ADR 1331).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FontStatus {
    /// A face of the family in the asked style sets the text.
    Installed,
    /// Another face sets the text: the fallback, or the family's face in
    /// another style.
    Substituted,
    /// No face sets the text: it is not drawn.
    Missing,
}

/// Where a face that serves a document comes from (engine ADR 1331).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FontOrigin {
    /// Registered by the open's options (`fonts`, `fontFamily`, `font`).
    Registered,
    /// The document's own: a face its container carries (engine ADR 1535),
    /// or one of its `Document fonts/` folder.
    Document,
    /// A font folder of the options (`fontFolders`, a configuration
    /// home's `fonts/`).
    Folder,
    /// The system's font folders.
    System,
    /// The host's fallback face.
    Fallback,
}

/// One font a document's text is set in, and what serves it: a row of the
/// missing-font report (engine ADR 1331).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFont {
    pub family: String,
    /// The style the text asks for (`Regular` when it names none).
    pub style: String,
    pub status: FontStatus,
    /// Where the face that sets the text comes from; `null` when none does.
    pub origin: Option<FontOrigin>,
    /// The face's file: a file-system path for the command line, a sandbox
    /// path in a script (`null` outside the sandbox). `null` for the
    /// fallback face, and for a face registered as bytes.
    pub path: Option<String>,
    /// The face's PostScript name, when a face serves.
    pub postscript_name: Option<String>,
    /// How many runs of text ask for it.
    pub runs: u32,
}

/// Who a host is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
}

/// The channel of a console line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConsoleChannel {
    Log,
    Info,
    Warn,
    Error,
}

/// What went wrong in a host call.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HostErrorKind {
    /// No such document, file, profile or font.
    NotFound,
    /// The sandbox or the host's policy forbids it.
    Denied,
    /// The request does not make sense (an untitled document saved to its
    /// own path, a page range past the end).
    Invalid,
    /// The host does not do this.
    Unsupported,
    /// Storage failed.
    Io,
    /// The engine refused (a document that does not parse, an export that
    /// failed).
    Engine,
}

/// A failed host call: its kind and a sentence that says what failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostError {
    pub kind: HostErrorKind,
    pub message: String,
}

impl HostError {
    pub fn new(kind: HostErrorKind, message: impl Into<String>) -> HostError {
        HostError {
            kind,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for HostError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for HostError {}
