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

//! The files a document is written as, and its pages' images (engine ADRs
//! 1534, 1535): one table each for the command line, scripts, jobs, `/run`,
//! MCP and, through the host tables, the editor's Asset Export.

use serde::{Deserialize, Serialize};

/// A format of [`crate::DocumentHost::render`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Png,
    Jpeg,
    Webp,
    Tiff,
    Gif,
    Bmp,
    Tga,
    Jxl,
    /// The one that is drawn instead of rasterised.
    Svg,
}

impl ImageFormat {
    /// Every format, in the order a menu lists them.
    pub const ALL: [ImageFormat; 9] = [
        ImageFormat::Png,
        ImageFormat::Jpeg,
        ImageFormat::Webp,
        ImageFormat::Tiff,
        ImageFormat::Gif,
        ImageFormat::Bmp,
        ImageFormat::Tga,
        ImageFormat::Jxl,
        ImageFormat::Svg,
    ];

    /// The name every surface spells it with, and `paged-raster` its encoder.
    pub fn name(self) -> &'static str {
        match self {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpeg",
            ImageFormat::Webp => "webp",
            ImageFormat::Tiff => "tiff",
            ImageFormat::Gif => "gif",
            ImageFormat::Bmp => "bmp",
            ImageFormat::Tga => "tga",
            ImageFormat::Jxl => "jxl",
            ImageFormat::Svg => "svg",
        }
    }

    /// Its name in a menu.
    pub fn label(self) -> &'static str {
        match self {
            ImageFormat::Png => "PNG",
            ImageFormat::Jpeg => "JPEG",
            ImageFormat::Webp => "WebP",
            ImageFormat::Tiff => "TIFF",
            ImageFormat::Gif => "GIF",
            ImageFormat::Bmp => "BMP",
            ImageFormat::Tga => "TGA",
            ImageFormat::Jxl => "JPEG XL",
            ImageFormat::Svg => "SVG",
        }
    }

    /// The extensions its files have, the one written first.
    pub fn extensions(self) -> &'static [&'static str] {
        match self {
            ImageFormat::Png => &["png"],
            ImageFormat::Jpeg => &["jpg", "jpeg"],
            ImageFormat::Webp => &["webp"],
            ImageFormat::Tiff => &["tif", "tiff"],
            ImageFormat::Gif => &["gif"],
            ImageFormat::Bmp => &["bmp"],
            ImageFormat::Tga => &["tga"],
            ImageFormat::Jxl => &["jxl"],
            ImageFormat::Svg => &["svg"],
        }
    }

    /// The extension its files are written with.
    pub fn extension(self) -> &'static str {
        self.extensions()[0]
    }

    /// The media type of its files.
    pub fn mime(self) -> &'static str {
        match self {
            ImageFormat::Png => "image/png",
            ImageFormat::Jpeg => "image/jpeg",
            ImageFormat::Webp => "image/webp",
            ImageFormat::Tiff => "image/tiff",
            ImageFormat::Gif => "image/gif",
            ImageFormat::Bmp => "image/bmp",
            ImageFormat::Tga => "image/x-tga",
            ImageFormat::Jxl => "image/jxl",
            ImageFormat::Svg => "image/svg+xml",
        }
    }

    /// Drawn as vectors: no resolution, no pixels.
    pub fn is_vector(self) -> bool {
        self == ImageFormat::Svg
    }

    /// What nothing covers can stay transparent.
    pub fn keeps_alpha(self) -> bool {
        self != ImageFormat::Jpeg
    }

    /// The format [`Self::name`] or one of its extensions names, letter case
    /// aside.
    pub fn parse(name: &str) -> Option<Self> {
        let name = name.to_ascii_lowercase();
        Self::ALL
            .into_iter()
            .find(|f| f.name() == name || f.extensions().contains(&name.as_str()))
    }

    /// Every name, as a refusal lists them.
    pub fn names() -> String {
        Self::ALL.map(Self::name).join(", ")
    }

    /// The extension of every format, as a refusal of a file name lists them.
    pub fn file_names() -> String {
        Self::ALL.map(|f| format!(".{}", f.extension())).join(", ")
    }
}

impl std::fmt::Display for ImageFormat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.name())
    }
}

/// A format a whole document is written in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Pdf,
    Idml,
    Paged,
    /// A PowerPoint presentation, of a document opened from one (slide ADR
    /// 728).
    Pptx,
    /// The same as a template.
    Potx,
    /// The same as a show: it opens playing.
    Ppsx,
    /// A Word document (doc ADR 631): the one the document was opened from
    /// with what changed since, or a new one of its text.
    Docx,
    /// The same with the macros its file came with.
    Docm,
    /// The Excel workbook a document was opened from or has placed in it
    /// (sheet ADR 538).
    Xlsx,
    /// The same with the macros its file came with.
    Xlsm,
    /// The first sheet of that workbook as text, its fields between commas.
    Csv,
    /// The same with tabs.
    Tsv,
}

impl ExportFormat {
    /// Every format, the ones every document has first.
    pub const ALL: [ExportFormat; 12] = [
        ExportFormat::Pdf,
        ExportFormat::Idml,
        ExportFormat::Paged,
        ExportFormat::Pptx,
        ExportFormat::Potx,
        ExportFormat::Ppsx,
        ExportFormat::Docx,
        ExportFormat::Docm,
        ExportFormat::Xlsx,
        ExportFormat::Xlsm,
        ExportFormat::Csv,
        ExportFormat::Tsv,
    ];

    /// The name every surface spells it with, and its files' extension.
    pub fn as_str(self) -> &'static str {
        match self {
            ExportFormat::Pdf => "pdf",
            ExportFormat::Idml => "idml",
            ExportFormat::Paged => "paged",
            ExportFormat::Pptx => "pptx",
            ExportFormat::Potx => "potx",
            ExportFormat::Ppsx => "ppsx",
            ExportFormat::Docx => "docx",
            ExportFormat::Docm => "docm",
            ExportFormat::Xlsx => "xlsx",
            ExportFormat::Xlsm => "xlsm",
            ExportFormat::Csv => "csv",
            ExportFormat::Tsv => "tsv",
        }
    }

    /// The media type of its files.
    pub fn mime(self) -> &'static str {
        match self {
            ExportFormat::Pdf => "application/pdf",
            ExportFormat::Idml => "application/vnd.adobe.indesign-idml-package",
            ExportFormat::Paged => "application/x-paged+zip",
            ExportFormat::Pptx => {
                "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            }
            ExportFormat::Potx => {
                "application/vnd.openxmlformats-officedocument.presentationml.template"
            }
            ExportFormat::Ppsx => {
                "application/vnd.openxmlformats-officedocument.presentationml.slideshow"
            }
            ExportFormat::Docx => {
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            }
            ExportFormat::Docm => "application/vnd.ms-word.document.macroEnabled.12",
            ExportFormat::Xlsx => {
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            }
            ExportFormat::Xlsm => "application/vnd.ms-excel.sheet.macroEnabled.12",
            ExportFormat::Csv => "text/csv",
            ExportFormat::Tsv => "text/tab-separated-values",
        }
    }

    /// The format [`Self::as_str`] names, letter case aside.
    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|f| f.as_str().eq_ignore_ascii_case(name))
    }

    /// Every name, as a refusal lists them.
    pub fn names() -> String {
        Self::ALL.map(Self::as_str).join(", ")
    }

    /// The extension of every format, as a refusal of a file name lists them.
    pub fn file_names() -> String {
        Self::ALL.map(|f| format!(".{f}")).join(", ")
    }
}

impl std::fmt::Display for ExportFormat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The extensions of the documents the host opens, besides the pictures
/// (each a document of its size, engine ADR 1537).
pub const DOCUMENT_EXTENSIONS: [&str; 24] = [
    "paged", "idml", "pptx", "potx", "ppsx", "docx", "dotx", "docm", "dotm", "rtf", "odt", "ott",
    "xlsx", "xlsm", "xltx", "xltm", "ods", "ots", "csv", "tsv", "pdf", "ai", "html", "htm",
];

/// Whether `ext` is the extension of a file a person means as a document:
/// one the host opens, or InDesign's own (which it refuses, naming IDML).
pub fn names_a_document(ext: &str) -> bool {
    let mut known = DOCUMENT_EXTENSIONS.iter().chain(&["indd", "indt"]);
    known.any(|e| e.eq_ignore_ascii_case(ext))
        || paged_sniff::picture::picture_with_extension(ext).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_document_format_is_its_files_extension() {
        for f in ExportFormat::ALL {
            assert_eq!(ExportFormat::parse(&f.as_str().to_uppercase()), Some(f));
            assert_eq!(serde_json::json!(f), serde_json::json!(f.as_str()));
            assert_eq!(ImageFormat::parse(f.as_str()), None);
        }
        assert_eq!(ExportFormat::parse("dotx"), None);
    }

    #[test]
    fn a_name_and_every_extension_name_the_format() {
        for f in ImageFormat::ALL {
            assert_eq!(ImageFormat::parse(f.name()), Some(f));
            for ext in f.extensions() {
                assert_eq!(ImageFormat::parse(&ext.to_uppercase()), Some(f));
            }
            assert_eq!(serde_json::json!(f), serde_json::json!(f.name()));
        }
        for other in ["", "pdf", "avif", "psd"] {
            assert_eq!(ImageFormat::parse(other), None, "{other}");
        }
    }
}
