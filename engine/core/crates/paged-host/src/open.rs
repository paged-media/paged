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
//! * **A profile after the load needs telling.** The model binds its
//!   working space at load, matching the designmap's declared
//!   `CMYKProfile` against the registry, so a profile registered later
//!   is resolvable but not active until a `SetColorSettings` says so.
//!
//! Getting the second one wrong is not hypothetical: the annual's own
//! render harness registered a profile the document did not name and
//! painted 134 pages of CMYK with the naive `255·(1−ink)·(1−k)`
//! fallback — Slate 65/45/30/10 came out (80, 126, 161) against the
//! reference PDF's (101, 122, 144), the formula digit for digit.

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::{DocumentHandle, FontEntry};
use paged_color::profiles::CmykProfileChoice;

use crate::error::{Error, IoContext, Result};
use crate::expect_reply;
use crate::session::{DocSession, Notice};

pub use paged_host_api::options::{FontBinding, OpenOptions};

/// The face a document shapes with when no `font` names one: Inter (SIL
/// Open Font License 1.1, `corpus/fonts/OFL-inter.txt`), the face the
/// editor bundles as its default too. Core itself ships no fallback, so
/// before this a document naming a font the machine lacks rendered its
/// text blank unless the caller named a fallback.
pub const BUNDLED_FONT: &[u8] = include_bytes!("../../../corpus/fonts/Inter.ttf");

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

/// `(bytes to hand the load, profile to register under a name)`.
type ProfilePlan = (Option<Vec<u8>>, Option<(String, Vec<u8>)>);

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

/// `(bytes to hand the load, profile to register under a name)`.
fn resolve_profile(
    opts: &OpenOptions,
    declared: Option<&str>,
    session: &mut DocSession,
) -> Result<ProfilePlan> {
    // A `cmyk_profile` that names a real file is an explicit
    // override; anything else is a profile NAME.
    let as_path = opts.cmyk_profile.as_ref().map(PathBuf::from);
    let cli_path = as_path.filter(|p| p.is_file());
    let env = std::env::var("PAGED_CMYK_PROFILE").ok();
    match paged_color::profiles::choose(cli_path.as_deref(), env.as_deref(), declared) {
        CmykProfileChoice::Explicit(path) => {
            let bytes = read_cmyk_icc(&path, "--cmyk-profile")?;
            Ok((Some(bytes), None))
        }
        CmykProfileChoice::Env { path, overrode } => {
            if let Some(declared) = overrode {
                session.notice(Notice::CmykProfileOverridden { declared });
            }
            let bytes = read_cmyk_icc(&path, "PAGED_CMYK_PROFILE")?;
            Ok((Some(bytes), None))
        }
        CmykProfileChoice::Declared(name) => match paged_color::profiles::resolve_by_name(&name) {
            Some(bytes) => Ok((None, Some((name, bytes)))),
            None => {
                session.notice(Notice::CmykProfileNotInstalled { name });
                Ok((None, None))
            }
        },
        CmykProfileChoice::Naive => {
            // A NAME was given but named no file and no install.
            if let Some(name) = &opts.cmyk_profile {
                match paged_color::profiles::resolve_by_name(name) {
                    Some(bytes) => return Ok((None, Some((name.clone(), bytes)))),
                    None => {
                        return Err(Error::invalid(format!(
                            "--cmyk-profile {name:?} is neither a file nor an installed profile"
                        )))
                    }
                }
            }
            Ok((None, None))
        }
    }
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
    pub fn open(&mut self, path: &Path, opts: &OpenOptions) -> Result<DocumentHandle> {
        self.register_fonts(opts)?;
        let bytes = std::fs::read(path).io_context(|| format!("read {}", path.display()))?;
        let assets = crate::assets::HostAssets::for_document(Some(path), opts)?;
        self.set_assets(Some(std::sync::Arc::new(assets)));
        self.load_registered(bytes, &path.display().to_string(), opts)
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
        self.load_registered(bytes, name, opts)
    }

    /// The load and the colour settlement, once the fonts are in.
    fn load_registered(
        &mut self,
        bytes: Vec<u8>,
        name: &str,
        opts: &OpenOptions,
    ) -> Result<DocumentHandle> {
        let font = opts.fallback_font()?;
        self.set_for_output(opts.for_output);

        // A profile given as a FILE is handed to the load directly —
        // that is the one input that outranks the registry.
        let declared = declared_cmyk_profile(&bytes);
        let (explicit_bytes, register_as) = resolve_profile(opts, declared.as_deref(), self)?;

        if let Some((name, bytes)) = &register_as {
            let reply = self.send(MainToWorkerKind::RegisterColorProfile {
                name: name.clone(),
                bytes: bytes.clone().into(),
            })?;
            expect_reply!(reply, WorkerToMainKind::ColorProfileRegistered { .. } => (),
                format!("register colour profile {name:?}"))?;
        }

        let reply = self.send(MainToWorkerKind::LoadDocument {
            bytes: bytes.into(),
            font,
            cmyk_icc_profile: explicit_bytes.map(Into::into),
            first_pages: None,
            open: None,
        })?;
        let handle = expect_reply!(reply, WorkerToMainKind::DocumentLoaded(h) => h,
            format!("load {name}"))?;

        // The load activates a registered profile only when the
        // document named it. When we registered one the document did
        // not name, say so explicitly.
        if let Some((name, _)) = register_as {
            let active = self
                .model()
                .ok()
                .and_then(|m| m.color_settings_state().cmyk_profile_name.clone());
            if active.as_deref() != Some(name.as_str()) {
                let reply = self.send(MainToWorkerKind::Mutate(
                    paged_canvas::channel::Mutation::SetColorSettings {
                        cmyk_profile_name: Some(name.clone()),
                        rgb_policy: None,
                        // The calibrated default the fidelity gate
                        // converts with; both lanes must agree.
                        intent: Some("RelativeColorimetric".to_string()),
                        bpc: Some(true),
                        output_intent_profile_name: None,
                    },
                ))?;
                expect_reply!(reply, WorkerToMainKind::MutationApplied { .. } => (),
                    format!("make {name:?} the working space"))?;
            }
        }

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

/// One entry of a package, read within the import's limits.
fn package_entry(bytes: &[u8], name: &str) -> Option<Vec<u8>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let entry = zip.by_name(name).ok()?;
    let declared = entry.size();
    idml_import::zip_budget::ReadBudget::for_entry()
        .read::<idml_import::ParseError>(name, declared, entry)
        .ok()
}

/// The `CMYKProfile` a package's designmap declares, if any. Read
/// straight off the container so it is known BEFORE the load that has
/// to be told about it, and the two entries alone: the load reads the rest.
fn declared_cmyk_profile(bytes: &[u8]) -> Option<String> {
    let mimetype = package_entry(bytes, "mimetype")?;
    if std::str::from_utf8(&mimetype).ok()?.trim() != "application/vnd.adobe.indesign-idml-package"
    {
        return None;
    }
    let designmap = package_entry(bytes, "designmap.xml")?;
    let text = String::from_utf8_lossy(&designmap);
    let at = text.find("CMYKProfile=\"")? + "CMYKProfile=\"".len();
    let rest = &text[at..];
    let end = rest.find('"')?;
    let name = rest[..end].trim();
    (!name.is_empty() && name != "$ID/").then(|| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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

    /// The declared profile is what the whole package read gave.
    #[test]
    fn the_declared_profile_is_read_from_the_package_alone() {
        use std::io::Write as _;
        let package = |mimetype: &str, designmap: Option<&str>| {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("mimetype", options).unwrap();
            zip.write_all(mimetype.as_bytes()).unwrap();
            if let Some(designmap) = designmap {
                zip.start_file("designmap.xml", options).unwrap();
                zip.write_all(designmap.as_bytes()).unwrap();
            }
            zip.finish().unwrap().into_inner()
        };
        const IDML: &str = "application/vnd.adobe.indesign-idml-package";
        let named = Some(r#"<Document CMYKProfile="Coated FOGRA39" />"#);
        let declared = declared_cmyk_profile(&package(IDML, named));
        assert_eq!(declared.as_deref(), Some("Coated FOGRA39"));
        let unnamed = Some(r#"<Document CMYKProfile="$ID/" />"#);
        assert_eq!(declared_cmyk_profile(&package(IDML, unnamed)), None);
        assert_eq!(declared_cmyk_profile(&package(IDML, None)), None);
        assert_eq!(declared_cmyk_profile(&package("other", named)), None);
        assert_eq!(declared_cmyk_profile(b"no package"), None);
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

    /// Opening a second document does not lay the first out in its fonts.
    #[test]
    fn fonts_for_the_next_document_leave_the_loaded_one() {
        let sample = paged_gen::fixtures::tagged_template_idml();
        let mut session = DocSession::with_sink(crate::NoticeSink::Keep);
        let opts = OpenOptions::default();
        session.open_bytes(sample, "sample", &opts).unwrap();
        let before = session.model().unwrap().fonts().len();
        let fonts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
        let more = OpenOptions {
            fonts: vec![fonts.join("Lora.ttf")],
            ..OpenOptions::default()
        };
        session.register_fonts(&more).unwrap();
        assert_eq!(session.model().unwrap().fonts().len(), before);
        let sample = paged_gen::fixtures::tagged_template_idml();
        session.open_bytes(sample, "sample", &more).unwrap();
        assert!(session
            .registered_fonts()
            .iter()
            .any(|e| e.family == "Lora"));
        assert_ne!(session.model().unwrap().fonts().len(), before);
    }

    #[test]
    #[ignore = "a measurement"]
    fn zz_measure() {
        let ms = |t: std::time::Instant| t.elapsed().as_secs_f64() * 1000.0;
        let fonts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
        let opts = OpenOptions {
            fonts: vec![fonts],
            ..OpenOptions::default()
        };
        let time = |name: &str, f: &mut dyn FnMut()| {
            let mut all: Vec<f64> = (0..15)
                .map(|_| {
                    let t = std::time::Instant::now();
                    f();
                    ms(t)
                })
                .collect();
            all.sort_by(f64::total_cmp);
            eprintln!("{name}: median {:.3} ms, min {:.3}", all[7], all[0]);
        };
        let _ = opts.font_entries().unwrap();
        time("fonts before", &mut || {
            for f in paged_canvas::font_files_from_paths(&opts.fonts) {
                crate::fonts::shared().intern(&f.path, f.bytes.into());
            }
        });
        time("fonts after", &mut || {
            opts.font_entries().unwrap();
        });
        let doc = std::fs::read(std::env::var("MEASURE_IDML").unwrap()).unwrap();
        time("profile before", &mut || {
            idml_import::open_source_archive(&doc).unwrap();
        });
        time("profile after", &mut || {
            declared_cmyk_profile(&doc);
        });
        for staged in [false, true] {
            let mut took = Vec::new();
            for _ in 0..5 {
                let mut session = DocSession::with_sink(crate::NoticeSink::Keep);
                session
                    .open_bytes(doc.clone(), "a", &OpenOptions::default())
                    .unwrap();
                let t = std::time::Instant::now();
                for e in opts.font_entries().unwrap() {
                    if staged {
                        session.stage_face(e);
                    } else {
                        session.register_face(e).unwrap();
                    }
                }
                took.push(ms(t));
            }
            took.sort_by(f64::total_cmp);
            eprintln!(
                "second load's fonts, staged {staged}: median {:.3} ms",
                took[2]
            );
        }
    }
}
