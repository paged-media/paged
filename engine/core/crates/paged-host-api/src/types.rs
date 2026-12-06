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

use paged_canvas::channel::ExportPdfWireOptions;
use serde::{Deserialize, Serialize};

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

/// How to open a document.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOptions {
    /// Open an untitled copy: the document has no path until it is saved,
    /// so a template is never overwritten by accident.
    pub copy: bool,
}

/// A new document's layout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewDocument {
    /// Page width and height, in points.
    pub width_pt: f32,
    pub height_pt: f32,
    pub pages: u32,
    /// Facing spreads, page 1 a right-hand page.
    pub facing: bool,
}

impl Default for NewDocument {
    /// One A4 page.
    fn default() -> Self {
        NewDocument {
            width_pt: 595.276,
            height_pt: 841.89,
            pages: 1,
            facing: false,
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
/// or the engine's own export options.
#[derive(Debug, Clone)]
pub enum PdfSettings {
    Profile(String),
    Options(Box<ExportPdfWireOptions>),
}

/// An export.
#[derive(Debug, Clone)]
pub enum ExportRequest {
    Pdf {
        settings: PdfSettings,
        pages: PageRange,
        to: VPath,
    },
    /// Pages as JPEG images: one file per page, the host naming all but
    /// the first after `to`.
    Jpeg {
        pages: PageRange,
        /// Pixels per inch.
        resolution: f32,
        /// 1–100.
        quality: u8,
        to: VPath,
    },
    /// Pages as PNG images, named as [`ExportRequest::Jpeg`] names them.
    Png {
        pages: PageRange,
        resolution: f32,
        transparent: bool,
        to: VPath,
    },
    Idml {
        to: VPath,
    },
    Paged {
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
