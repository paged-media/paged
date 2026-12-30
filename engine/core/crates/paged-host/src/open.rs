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

//! Opening a document, in the one order that works.
//!
//! Both halves of this are load-bearing and neither is obvious from a
//! call site, which is why every surface opens documents through
//! [`DocSession::open`] and nothing else:
//!
//! * **Fonts before the load.** `RegisterFont` only appends to the
//!   worker's registry; `LoadDocument` clones that registry into the
//!   `CanvasOptions` it builds. Register after, and every styled run
//!   keeps the substitute it was shaped with.
//! * **The working space is the load's to choose.** The engine asks the
//!   host for the profiles a document names while it loads (engine ADR
//!   1525), so the first layout has its colours. A profile the options
//!   name instead is made the working space after the load.
//!
//! Getting the second one wrong is not hypothetical: the annual's own
//! render harness registered a profile the document did not name and
//! painted 134 pages of CMYK with the naive `255·(1−ink)·(1−k)`
//! fallback — Slate 65/45/30/10 came out (80, 126, 161) against the
//! reference PDF's (101, 122, 144), the formula digit for digit.

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::{DocumentHandle, FontEntry};
use paged_color::profiles::{given, GivenProfile};

use crate::error::{Error, IoContext, Result};
use crate::expect_reply;
use crate::link::Beside;
use crate::session::{DocSession, MadeFrom, Notice};

pub use paged_host_api::options::{FontBinding, OpenOptions};

pub use paged_renderer::BUNDLED_FONT;

/// An ICC profile whose data colour space is CMYK, or what it is
/// instead: the check the Node command line makes on `--cmyk-profile`.
/// Without it a file that is not a profile at all (an empty one, a
/// typo'd path to some other file) became a PDF/X-4 whose OutputIntent
/// carries a broken ICC stream — a file that looks fine until a RIP
/// reads it.
pub fn check_cmyk_icc(bytes: &[u8]) -> std::result::Result<(), String> {
    let tag = |at: usize| {
        String::from_utf8_lossy(&bytes[at..at + 4])
            .trim()
            .to_string()
    };
    if bytes.len() < 128 || &bytes[36..40] != b"acsp" {
        return Err(format!(
            "is not an ICC profile ({} bytes without the `acsp` signature)",
            bytes.len()
        ));
    }
    if &bytes[16..20] != b"CMYK" {
        return Err(format!("is a {} profile, not CMYK", tag(16)));
    }
    Ok(())
}

/// Read a profile file and hold it to [`check_cmyk_icc`].
fn read_cmyk_icc(path: &Path, what: &str) -> Result<Vec<u8>> {
    let bytes = std::fs::read(path).io_context(|| format!("read {}", path.display()))?;
    check_cmyk_icc(&bytes)
        .map_err(|e| Error::invalid(format!("{what} {}: {e}", path.display())))?;
    Ok(bytes)
}

/// The checks and reads of [`OpenOptions`] that touch the file system:
/// the option type is plain data in `paged-host-api`, these are the
/// host's.
pub trait OpenOptionsExt {
    /// Check the CMYK profile these options name before any document is
    /// opened with them, so a long-running host refuses to start with a
    /// bad one instead of failing, or worse writing a broken output
    /// intent, on every call. A file is held to [`check_cmyk_icc`]; a
    /// name must resolve to an installed CMYK profile.
    fn check_cmyk_profile(&self) -> Result<()>;
    /// The fallback face, read once, for the `font` field a load or a
    /// blank document carries: `font`, else the bundled face, unless
    /// `no_default_font`.
    fn fallback_font(&self) -> Result<Option<paged_canvas::channel::ByteBuf>>;
    /// The registry to install: the scan first, then `font_family`, so an
    /// explicit binding replaces a scanned one.
    fn font_entries(&self) -> Result<Vec<FontEntry>>;
}

impl OpenOptionsExt for OpenOptions {
    /// Check the CMYK profile these options name before any document is
    /// opened with them, so a long-running host refuses to start with a
    /// bad one instead of failing, or worse writing a broken output
    /// intent, on every call. A file is held to [`check_cmyk_icc`]; a
    /// name must resolve to an installed CMYK profile.
    fn check_cmyk_profile(&self) -> Result<()> {
        let Some(given) = &self.cmyk_profile else {
            return Ok(());
        };
        let path = PathBuf::from(given);
        if path.is_file() {
            read_cmyk_icc(&path, "--cmyk-profile")?;
            return Ok(());
        }
        match paged_color::profiles::resolve_by_name(given) {
            Some(bytes) => check_cmyk_icc(&bytes)
                .map_err(|e| Error::invalid(format!("--cmyk-profile {given:?} {e}"))),
            None => Err(Error::invalid(format!(
                "--cmyk-profile {given:?} is neither a file nor an installed profile"
            ))),
        }
    }

    /// The fallback face, read once, for the `font` field a load or a
    /// blank document carries: `font`, else the bundled face, unless
    /// `no_default_font`.
    fn fallback_font(&self) -> Result<Option<paged_canvas::channel::ByteBuf>> {
        match &self.font {
            Some(p) => Ok(Some(
                std::fs::read(p)
                    .io_context(|| format!("read {}", p.display()))?
                    .into(),
            )),
            None if self.no_default_font => Ok(None),
            None => Ok(Some(BUNDLED_FONT.to_vec().into())),
        }
    }

    /// The registry to install: the scan first, then `font_family`, so an
    /// explicit binding replaces a scanned one.
    fn font_entries(&self) -> Result<Vec<FontEntry>> {
        // Each face read is the shared registry's one buffer of its file
        // (engine ADR 1331); the first file of a (family, style) wins.
        let registry = crate::fonts::shared();
        let mut entries: Vec<FontEntry> = Vec::new();
        for path in &self.fonts {
            std::fs::metadata(path).io_context(|| format!("read fonts {}", path.display()))?;
        }
        for path in listed_files(&self.fonts) {
            let Some((family, style, bytes)) = registry.named_face(&path) else {
                continue;
            };
            if entries
                .iter()
                .any(|e| e.family == family && e.style == style)
            {
                continue;
            }
            entries.push(FontEntry {
                family,
                style,
                bytes,
            });
        }
        for spec in &self.font_family {
            let FontBinding {
                family,
                style,
                path,
            } = FontBinding::parse(spec).ok_or_else(|| {
                Error::invalid(format!(
                    "--font-family wants NAME[/STYLE]=PATH, got {spec:?}"
                ))
            })?;
            let bytes =
                std::fs::read(&path).io_context(|| format!("read font {}", path.display()))?;
            entries.retain(|e| !(e.family == family && e.style == style));
            entries.push(FontEntry {
                family,
                style,
                bytes: registry.intern(&path, bytes.into()),
            });
        }
        Ok(entries)
    }
}

/// The files `paths` name, in the order `paged_canvas`'s
/// `font_files_from_paths` takes them: a folder's own, sorted.
fn listed_files(paths: &[PathBuf]) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for path in paths {
        if path.is_dir() {
            let Ok(dir) = std::fs::read_dir(path) else {
                continue;
            };
            let mut here: Vec<PathBuf> = dir.filter_map(|e| e.ok().map(|e| e.path())).collect();
            here.sort();
            files.extend(here.into_iter().filter(|p| p.is_file()));
        } else if path.is_file() {
            files.push(path.clone());
        }
    }
    files
}

/// The CMYK profile the options give, which outranks what the document
/// names: `cmyk_profile` as a file or as an installed profile's name, else
/// the file `PAGED_CMYK_PROFILE` names.
enum Given {
    File { bytes: Vec<u8>, from_env: bool },
    Name(String),
    Nothing,
}

fn given_profile(opts: &OpenOptions) -> Result<Given> {
    let as_path = opts.cmyk_profile.as_ref().map(PathBuf::from);
    let file = as_path.filter(|p| p.is_file());
    if let (None, Some(name)) = (&file, &opts.cmyk_profile) {
        opts.check_cmyk_profile()?;
        return Ok(Given::Name(name.clone()));
    }
    let env = std::env::var("PAGED_CMYK_PROFILE").ok();
    Ok(match given(file.as_deref(), env.as_deref()) {
        Some(GivenProfile::Explicit(path)) => Given::File {
            bytes: read_cmyk_icc(&path, "--cmyk-profile")?,
            from_env: false,
        },
        Some(GivenProfile::Env(path)) => Given::File {
            bytes: read_cmyk_icc(&path, "PAGED_CMYK_PROFILE")?,
            from_env: true,
        },
        None => Given::Nothing,
    })
}

impl DocSession {
    /// Register the assets, load `path`, and settle the working colour
    /// space — in that order, which is the whole point of
    /// [`OpenOptions`].
    ///
    /// The document reads its links from disk and its faces from the
    /// shared font registry as it builds (engine ADRs 1330, 1331): beside
    /// `path` (its `Links/` and `Document fonts/` folders), in the folders
    /// the options name, and in the system's font folders.
    ///
    /// Another application's file is told by its content and read into a
    /// document named after it (engine ADR 1535).
    pub fn open(&mut self, path: &Path, opts: &OpenOptions) -> Result<DocumentHandle> {
        self.register_fonts(opts)?;
        let bytes = std::fs::read(path).io_context(|| format!("read {}", path.display()))?;
        let assets = crate::assets::HostAssets::for_document(Some(path), opts)?;
        self.set_assets(Some(std::sync::Arc::new(assets)));
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let name = path.display().to_string();
        self.load_registered(bytes, &name, &stem, Some(path), opts)
    }

    /// [`Self::open`] for a document already in memory; `name` is what
    /// an error calls it. Its links are found in the options' link folders
    /// (it has no folder of its own).
    pub fn open_bytes(
        &mut self,
        bytes: Vec<u8>,
        name: &str,
        opts: &OpenOptions,
    ) -> Result<DocumentHandle> {
        self.register_fonts(opts)?;
        let assets = crate::assets::HostAssets::for_document(None, opts)?;
        self.set_assets(Some(std::sync::Arc::new(assets)));
        self.load_registered(bytes, name, name, None, opts)
    }

    /// The load and the colour settlement, once the fonts are in. A document
    /// read from another application's file is called `title`, and may name
    /// files `beside` it.
    fn load_registered(
        &mut self,
        bytes: Vec<u8>,
        name: &str,
        title: &str,
        beside: Option<&Path>,
        opts: &OpenOptions,
    ) -> Result<DocumentHandle> {
        let font = opts.fallback_font()?;
        let faces = || self.load_options(font.clone().map(|f| f.into_vec()));
        let beside = beside.map(|file| Beside::new(file, opts.link_roots.as_deref()));
        let read = crate::files::read(&bytes, (name, title), opts, faces, beside.as_ref())?;
        self.title = title.to_string();
        self.made_from = match &read {
            None => MadeFrom::Itself,
            Some(r) if r.template => MadeFrom::Template,
            Some(_) => MadeFrom::File,
        };
        let (bytes, uncarried) = match read {
            Some(read) => {
                read.lost.into_iter().for_each(|n| self.notice(n));
                (read.paged, Vec::new())
            }
            None => {
                let faces = crate::files::uncarried_faces(&bytes);
                (bytes, faces)
            }
        };
        self.set_for_output(opts.for_output);
        self.web_shown = None;

        // A profile given as a file is handed to the load; the ones the
        // document names the load finds itself, among the host's
        // (`HostAssets::cmyk_profile`).
        let given = given_profile(opts)?;
        let (file, from_env) = match &given {
            Given::File { bytes, from_env } => (Some(bytes.clone()), *from_env),
            _ => (None, false),
        };
        let reply = self.send(MainToWorkerKind::LoadDocument {
            bytes: bytes.into(),
            font,
            cmyk_icc_profile: file.map(Into::into),
            first_pages: None,
            open: None,
        })?;
        let handle = expect_reply!(reply, WorkerToMainKind::DocumentLoaded(h) => h,
            format!("load {name}"))?;

        if !uncarried.is_empty() {
            self.model_mut()?
                .carry_fonts(&uncarried)
                .map_err(|e| Error::engine(format!("set {name} in its own faces: {e:?}")))?;
        }
        self.carry_kept_faces()?;

        let color = self.model()?.color_settings_state();
        let (active, missing) = (color.cmyk_profile_name.clone(), color.missing.clone());
        match given {
            // One the document did not name is made its working space, as
            // part of opening it: nothing for an undo to take back.
            Given::Name(name) if active.as_ref() != Some(&name) => {
                let settings = paged_canvas::channel::Mutation::SetColorSettings {
                    cmyk_profile_name: Some(name.clone()),
                    rgb_policy: None,
                    // The calibrated default the fidelity gate
                    // converts with; both lanes must agree.
                    intent: Some("RelativeColorimetric".to_string()),
                    bpc: Some(true),
                    output_intent_profile_name: None,
                };
                self.model_mut()?
                    .apply_opening_setting(&settings)
                    .map_err(|e| {
                        Error::engine(format!("make {name:?} the working space: {e:?}"))
                    })?;
            }
            Given::Name(_) => {}
            Given::File { .. } if from_env => {
                if let Some(declared) = self.model()?.declared_cmyk_profile() {
                    self.notice(Notice::CmykProfileOverridden { declared });
                }
            }
            Given::File { .. } => {}
            Given::Nothing => {
                if let Some(name) = missing {
                    self.notice(Notice::CmykProfileNotInstalled { name });
                }
            }
        }

        crate::workbook::opened(self)?;
        self.warn_if_nothing_shaped(&handle.stats);
        Ok(handle)
    }

    /// Install the font registry, which a load or a blank document both
    /// need and neither can do for itself. Separate from [`Self::open`]
    /// so a blank document is seeded from the same options a load would
    /// use. The faces are the next document's: one loaded already, about to
    /// be replaced, is not laid out in them ([`Self::register_face`] does
    /// that).
    pub fn register_fonts(&mut self, opts: &OpenOptions) -> Result<()> {
        for entry in opts.font_entries()? {
            self.stage_face(entry);
        }
        Ok(())
    }

    /// Say [`Notice::NothingShaped`] when `stats` counts text runs but
    /// no glyph. Checked after loading AND after a script authors text,
    /// because a document born blank has no runs to complain about until
    /// the script has added some.
    pub fn warn_if_nothing_shaped(&mut self, stats: &paged_canvas::DocumentStats) {
        if stats.runs > 0 && stats.glyphs == 0 {
            self.notice(Notice::NothingShaped { runs: stats.runs });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read as _, Write as _};

    #[test]
    fn a_profile_that_is_not_cmyk_says_what_it_is() {
        let mut rgb = vec![0u8; 128];
        rgb[36..40].copy_from_slice(b"acsp");
        rgb[16..20].copy_from_slice(b"RGB ");
        assert_eq!(
            check_cmyk_icc(&rgb),
            Err("is a RGB profile, not CMYK".into())
        );
        assert!(check_cmyk_icc(b"").unwrap_err().contains("0 bytes"));
    }

    /// The faces registered are those the scan finds, and a changed file is
    /// read again.
    #[test]
    fn a_folder_of_fonts_is_read_as_the_scan_reads_it() {
        let fonts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
        let opts = |dir: &std::path::Path| OpenOptions {
            fonts: vec![dir.to_path_buf()],
            ..OpenOptions::default()
        };
        let of = |entries: Vec<FontEntry>| -> Vec<_> {
            entries
                .into_iter()
                .map(|e| (e.family, e.style, e.bytes))
                .collect()
        };
        let scanned = of(paged_canvas::font_registry_from_paths(
            std::slice::from_ref(&fonts),
        ));
        assert!(scanned.len() > 5);
        for _ in 0..2 {
            assert!(of(opts(&fonts).font_entries().unwrap()) == scanned);
        }
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.ttf");
        let family = || of(opts(dir.path()).font_entries().unwrap());
        std::fs::copy(fonts.join("Lora.ttf"), &file).unwrap();
        assert_eq!(family()[0].0, "Lora");
        std::fs::write(&file, b"no font").unwrap();
        assert!(family().is_empty());
        std::fs::copy(fonts.join("Inter.ttf"), &file).unwrap();
        assert_eq!(family()[0].0, "Inter");
    }

    /// The tagged template, its text set in Lora.
    fn set_in_lora() -> Vec<u8> {
        let sample = paged_gen::fixtures::tagged_template_idml();
        let mut from = zip::ZipArchive::new(std::io::Cursor::new(sample)).unwrap();
        let mut to = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for i in 0..from.len() {
            let mut entry = from.by_index(i).unwrap();
            let mut body = String::new();
            entry.read_to_string(&mut body).unwrap();
            let options =
                zip::write::SimpleFileOptions::default().compression_method(entry.compression());
            to.start_file(entry.name().unwrap(), options).unwrap();
            let named = r#"<CharacterStyleRange AppliedFont="Lora" "#;
            let body = body.replace("<CharacterStyleRange ", named);
            to.write_all(body.as_bytes()).unwrap();
        }
        to.finish().unwrap().into_inner()
    }

    /// Opening a second document does not lay the first out in its fonts.
    #[test]
    fn fonts_for_the_next_document_leave_the_loaded_one() {
        let missing = |session: &DocSession| {
            let fonts = session.model().unwrap().fonts();
            let lora = fonts.iter().find(|f| f.family == "Lora");
            lora.expect("the document asks for Lora").is_missing
        };
        let mut session = DocSession::with_sink(crate::NoticeSink::Keep);
        // The machine may have the family itself.
        let opts = OpenOptions {
            no_system_fonts: true,
            ..OpenOptions::default()
        };
        session.open_bytes(set_in_lora(), "sample", &opts).unwrap();
        assert!(missing(&session));
        let fonts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
        let more = OpenOptions {
            fonts: vec![fonts.join("Lora.ttf")],
            ..opts.clone()
        };
        session.register_fonts(&more).unwrap();
        assert!(missing(&session), "the loaded document stays as it was");
        session.open_bytes(set_in_lora(), "sample", &more).unwrap();
        assert!(!missing(&session));
    }
}
