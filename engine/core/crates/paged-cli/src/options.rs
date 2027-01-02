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

//! The document flags, and the one door every subcommand opens through.
//!
//! The flags are clap's spelling of the host's [`OpenOptions`] (engine
//! ADR 1317); [`DocumentOptions::open`] hands them to
//! `paged_host::DocSession::open`, which registers the fonts before the
//! load and settles the CMYK working space after it — the order that
//! works, and the reason no subcommand loads a document itself.

use std::path::PathBuf;

use anyhow::Result;
use paged_canvas::DocumentHandle;
use paged_host::{OpenOptions, OpenOptionsExt};
use paged_host_api::options::{PdfOpenMode, PdfOpenOptions};

use crate::engine::Session;

/// The role of the commands whose caller writes through a session: chosen by
/// whoever starts the command, never by the script, the request or the tool
/// call it runs.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct RoleOption {
    /// The session's role (engine ADR 1001): `author` may write a
    /// template's policy, `filler` is bound by it. Default: `editor`.
    #[arg(long, value_parser = ["author", "editor", "filler", "viewer"])]
    pub role: Option<String>,
}

impl RoleOption {
    /// The role the flag names; `None` without it.
    pub fn role(&self) -> Result<Option<paged_template::Role>> {
        let role = self.role.as_ref();
        Ok(role
            .map(|r| serde_json::from_value(serde_json::json!(r)))
            .transpose()?)
    }
}

/// The asset flags every document subcommand shares.
#[derive(Debug, Clone, clap::Args)]
pub struct DocumentOptions {
    /// Font file or directory to make available, repeatable.
    ///
    /// A directory is read one level deep and each face is asked for
    /// its own family name, so a corpus directory needs no mapping.
    #[arg(long = "fonts", value_name = "DIR|FILE", value_parser = existing)]
    pub fonts: Vec<PathBuf>,

    /// Bind one family (and optionally a style) to a file, repeatable:
    /// `--font-family "Fraunces/Italic=/path/Fraunces-Italic.ttf"`.
    ///
    /// Wins over `--fonts` for the same family and style — a scan is a
    /// convenience, this is the instrument.
    #[arg(long = "font-family", value_name = "NAME[/STYLE]=PATH")]
    pub font_family: Vec<String>,

    /// Fallback face for text no registered family answers for. Absent,
    /// the face the CLI bundles (Inter) stands in.
    #[arg(long = "font", value_name = "FILE")]
    pub font: Option<PathBuf>,

    /// No fallback face: text no registered family answers for is not
    /// set, and the run says so (to see what a document is missing).
    #[arg(long = "no-default-font", conflicts_with = "font")]
    pub no_default_font: bool,

    /// CMYK profile: a file path, or a name to resolve against the
    /// host's installed profiles (e.g. "Coated FOGRA39").
    ///
    /// Absent, the profile the document was saved with, else the one it
    /// declares, is resolved by name and made the working space. Absent
    /// that too, colour is naive math and the run says so.
    #[arg(long = "cmyk-profile", value_name = "NAME|FILE")]
    pub cmyk_profile: Option<String>,

    /// Folder of faces read when the document asks for their family,
    /// repeatable: searched after the document's own `Document fonts/`
    /// and before the system's fonts.
    #[arg(long = "font-folder", value_name = "DIR", value_parser = existing)]
    pub font_folders: Vec<PathBuf>,

    /// Leave the system's font folders out: only the faces the flags name
    /// and the document's `Document fonts/` serve.
    #[arg(long = "no-system-fonts")]
    pub no_system_fonts: bool,

    /// Folder a link is looked for in when its file is not where it says,
    /// repeatable: its relative path below it, then its file name.
    #[arg(long = "link-folder", value_name = "DIR", value_parser = existing)]
    pub link_folders: Vec<PathBuf>,

    /// Look for a link whose path starts with FROM with TO in its place,
    /// repeatable: `--link-map "S:/Jobs=/srv/jobs"`.
    #[arg(long = "link-map", value_name = "FROM=TO")]
    pub link_map: Vec<String>,

    /// How a PDF opens: `editable` (live text, pictures and drawing, the
    /// default) or `image` (every page as a picture of itself).
    #[arg(long = "pdf-mode", value_name = "MODE", value_enum)]
    pub pdf_mode: Option<PdfMode>,

    /// Open only the first N pages of a PDF.
    #[arg(long = "pdf-max-pages", value_name = "N")]
    pub pdf_max_pages: Option<std::num::NonZeroU32>,

    /// Leave a PDF's review comments out of the document it opens as.
    #[arg(long = "no-pdf-comments")]
    pub no_pdf_comments: bool,

    /// The language the numbers and dates of a CSV file are read in, e.g.
    /// `de-DE` (default: the one the file shows).
    #[arg(long = "csv-locale", value_name = "LANG")]
    pub csv_locale: Option<String>,
}

/// A file or folder a flag names: one that is not there is a mistake, and
/// the document would open without what it was to hold.
fn existing(path: &str) -> std::result::Result<PathBuf, String> {
    std::fs::metadata(path).map_err(|e| e.to_string())?;
    Ok(path.into())
}

/// `--pdf-mode`: the host's [`PdfOpenMode`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum PdfMode {
    Editable,
    Image,
}

impl DocumentOptions {
    /// The host's options these flags spell.
    pub fn host(&self) -> OpenOptions {
        OpenOptions {
            // A command opens its document to read or to write `-o`; it
            // never saves over it, so it has no use for an untitled copy,
            // nor for another file to save to.
            copy: false,
            save_to: None,
            fonts: self.fonts.clone(),
            font_family: self.font_family.clone(),
            font: self.font.clone(),
            no_default_font: self.no_default_font,
            cmyk_profile: self.cmyk_profile.clone(),
            font_folders: self.font_folders.clone(),
            no_system_fonts: self.no_system_fonts,
            link_folders: self.link_folders.clone(),
            link_map: self.link_map.clone(),
            pdf: PdfOpenOptions {
                mode: self.pdf_mode.map(|mode| match mode {
                    PdfMode::Editable => PdfOpenMode::Editable,
                    PdfMode::Image => PdfOpenMode::Image,
                }),
                max_pages: self.pdf_max_pages,
                comments: self.no_pdf_comments.then_some(false),
            },
            csv_locale: self.csv_locale.clone(),
            link_roots: None,
            for_output: false,
        }
    }

    /// Check the CMYK profile these flags name before any document is
    /// opened with them ([`OpenOptions::check_cmyk_profile`]).
    pub fn check_cmyk_profile(&self) -> Result<()> {
        Ok(self.host().check_cmyk_profile()?)
    }

    /// [`Self::open`] for a command that only writes `path` out (a PDF,
    /// pages, a check of either): laid out once, as the exports draw it.
    pub fn open_for_output(
        &self,
        session: &mut Session,
        path: &std::path::Path,
    ) -> Result<DocumentHandle> {
        let opts = OpenOptions {
            for_output: true,
            ..self.host()
        };
        Ok(session.open(path, &opts)?)
    }

    /// Register the assets, load `path`, and settle the working colour
    /// space — in that order ([`paged_host::DocSession::open`]).
    pub fn open(&self, session: &mut Session, path: &std::path::Path) -> Result<DocumentHandle> {
        Ok(session.open(path, &self.host())?)
    }
}
