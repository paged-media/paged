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

//! The application host (engine ADR 1323): several documents open at once,
//! each in its own [`DocSession`], all on the thread that holds the `App`
//! (a `CanvasModel` is not `Send`).
//!
//! `App` is paged's [`DocumentHost`]: a script run on it opens, creates,
//! saves, exports, renders, packages and closes documents, through the same
//! functions the command line's commands call ([`crate::export`],
//! [`crate::render`], [`crate::package`], [`crate::link::place`],
//! [`crate::template::fill`]) with the same option types, so a command and
//! the script that does the same are one implementation. Files are reached
//! through a [`MountFs`]: native folders at sandbox paths, read-only or
//! read-write.

mod mounts;
mod xml;

use std::path::{Path, PathBuf};

pub use mounts::{Mount, MountFs};
use paged_canvas::channel::{HostObjectAnswer, HostObjectCall, MainToWorkerKind, WorkerToMainKind};
use paged_canvas::CanvasModel;
use paged_host_api::{
    ConsoleChannel, DataApplyOptions, DataComposeOptions, DataOverrideOptions, DocHandle,
    DocumentFont, DocumentHost, DocumentInfo, ExportProfile, ExportReport, ExportRequest,
    FieldFill, FontInfo, FontSource, HostError, HostErrorKind, HostInfo, HostState, LinkInfo,
    NewDocument, PageRange, ProfileKind, SandboxFs, SaveChoice, VPath,
};
use paged_script::{ScriptBudget, ScriptResult};

use crate::data::Proof;
use crate::error::{Error, ErrorKind, Result};
use crate::export::{ExportFormat, ExportFormatExt};
use crate::link::Placed;
use crate::package::Packaged;
use crate::render::RenderedPage;
use crate::session::{DocSession, MadeFrom, NoticeSink};
use crate::{OpenOptions, PackageOptions, PdfExportOptions, PlaceOptions, RenderOptions};

/// How an [`App`] is set up.
#[derive(Debug, Clone, Default)]
pub struct AppOptions {
    /// The folders scripts reach, at their sandbox paths.
    pub mounts: Vec<Mount>,
    /// The assets every document opens with (the host's fonts and colour
    /// profile); what a script's open options name is added to them.
    pub assets: OpenOptions,
    /// Where the documents' notices go.
    pub notices: NoticeSink,
    /// Where the lines scripts print through the host go.
    pub console: ConsoleSink,
    /// The operator's export profiles beside paged's (a configuration
    /// home's `profiles/`).
    pub profiles: Vec<crate::profiles::NamedProfile>,
}

/// Where the lines scripts print through the host
/// ([`DocumentHost::console`]) go.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ConsoleSink {
    /// Kept until [`App::take_console`]: a command's choice, which reports
    /// them when it ends.
    #[default]
    Keep,
    /// Written to standard error as they arise and kept nowhere: a server's
    /// choice with its console on (a server runs for long).
    Stderr,
    /// Dropped: a server's choice with its console off.
    Discard,
}

/// One open document.
struct AppDoc {
    handle: DocHandle,
    session: DocSession,
    name: String,
    /// Where it was opened from or last saved to; `None` while untitled.
    file: Option<PathBuf>,
    /// What it opened with: a package collects its fonts from them.
    assets: OpenOptions,
    /// `last_applied_seq` when it was opened or last saved.
    saved_seq: u64,
}

/// See the module documentation.
pub struct App {
    docs: Vec<AppDoc>,
    next: u32,
    untitled: u32,
    fs: MountFs,
    assets: OpenOptions,
    notices: NoticeSink,
    state: HostState,
    console_sink: ConsoleSink,
    console: Vec<(ConsoleChannel, String)>,
    started: std::time::Instant,
    profiles: Vec<crate::profiles::NamedProfile>,
    /// How a data apply fetches remote images; none: they are reported.
    fetch: Option<crate::data::FetchFactory>,
    role: paged_template::Role,
}

impl From<Error> for HostError {
    fn from(e: Error) -> HostError {
        let kind = match e.kind() {
            ErrorKind::Io => HostErrorKind::Io,
            ErrorKind::Engine => HostErrorKind::Engine,
            _ => HostErrorKind::Invalid,
        };
        HostError::new(kind, format!("{e:#}"))
    }
}

/// A data session's error as the host's.
fn data_error(e: anyhow::Error) -> HostError {
    e.downcast::<HostError>()
        .unwrap_or_else(|e| HostError::new(HostErrorKind::Invalid, format!("{e:#}")))
}

/// A script's files in a data run: the sandbox's, a relative picture beside
/// the sources, else at its root.
struct SandboxFiles {
    fs: MountFs,
    dirs: Vec<VPath>,
}

impl crate::data::RunFiles for SandboxFiles {
    fn source(&mut self, file: &str) -> anyhow::Result<Vec<u8>> {
        let at = VPath::root().join(file)?;
        let bytes = self.fs.read(&at)?;
        self.dirs.push(at.parent().unwrap_or_else(VPath::root));
        Ok(bytes)
    }

    fn image(&mut self, given: &str) -> std::result::Result<(Vec<u8>, String), String> {
        let tries: Vec<VPath> = if given.starts_with('/') {
            VPath::parse(given).into_iter().collect()
        } else {
            self.dirs
                .iter()
                .chain(std::iter::once(&VPath::root()))
                .filter_map(|d| d.join(given).ok())
                .collect()
        };
        tries
            .iter()
            .find_map(|p| self.fs.read(p).ok().map(|b| (b, p.to_string())))
            .ok_or_else(|| {
                format!("no image file {given} (relative paths are read next to the sources)")
            })
    }
}

/// A host error as the host's own (the command line reports these).
pub fn host_error(e: HostError) -> Error {
    let kind = match e.kind {
        HostErrorKind::Io => ErrorKind::Io,
        HostErrorKind::Engine => ErrorKind::Engine,
        _ => ErrorKind::Invalid,
    };
    Error::new(kind, e.message)
}

impl App {
    pub fn new(options: AppOptions) -> App {
        // Before the first script: its `paged.actions` starts with them.
        paged_script::provide_actions(crate::actions::builtin);
        App {
            docs: Vec::new(),
            next: 1,
            untitled: 0,
            fs: MountFs::new(options.mounts),
            assets: options.assets,
            notices: options.notices,
            state: HostState::default(),
            console_sink: options.console,
            console: Vec::new(),
            started: std::time::Instant::now(),
            profiles: options.profiles,
            fetch: None,
            role: paged_template::Role::default(),
        }
    }

    /// Give data applies a network client for the origins each consents
    /// to (the command line's); without one a remote image is reported.
    pub fn set_fetch(&mut self, fetch: Option<crate::data::FetchFactory>) {
        self.fetch = fetch;
    }

    /// The role every document opened or made from here on is worked on in
    /// (engine ADR 1001), a script's own included: whoever starts the host
    /// chooses it, and nothing a script reaches changes it. Without it, an
    /// editor's.
    pub fn set_role(&mut self, role: paged_template::Role) {
        self.role = role;
    }

    /// The role of [`App::set_role`].
    pub fn role(&self) -> paged_template::Role {
        self.role
    }

    /// The sandbox.
    pub fn mounts(&self) -> &MountFs {
        &self.fs
    }

    fn doc(&self, doc: DocHandle) -> Result<&AppDoc> {
        self.docs
            .iter()
            .find(|d| d.handle == doc)
            .ok_or_else(|| Error::invalid(format!("{doc} is not open")))
    }

    fn doc_mut(&mut self, doc: DocHandle) -> Result<&mut AppDoc> {
        self.docs
            .iter_mut()
            .find(|d| d.handle == doc)
            .ok_or_else(|| Error::invalid(format!("{doc} is not open")))
    }

    /// The session of an open document.
    pub fn session(&mut self, doc: DocHandle) -> Result<&mut DocSession> {
        Ok(&mut self.doc_mut(doc)?.session)
    }

    /// The host's assets with what `options` names added: listed fonts after
    /// the host's, a named face or profile instead of the host's.
    fn assets_with(&self, options: &OpenOptions) -> OpenOptions {
        let base = &self.assets;
        let chain = |a: &Vec<PathBuf>, b: &Vec<PathBuf>| a.iter().chain(b).cloned().collect();
        // A link spelled as a sandbox path is found through the mounts
        // (engine ADR 1330), after the maps the options name.
        let mounts = self
            .fs
            .mounts()
            .map(|m| format!("{}={}", m.at, m.dir.display()));
        OpenOptions {
            copy: options.copy,
            for_output: options.for_output,
            font_folders: chain(&base.font_folders, &options.font_folders),
            no_system_fonts: options.no_system_fonts || base.no_system_fonts,
            link_folders: chain(&base.link_folders, &options.link_folders),
            link_map: base
                .link_map
                .iter()
                .chain(&options.link_map)
                .cloned()
                .chain(mounts)
                .collect(),
            save_to: options.save_to.clone(),
            pdf: options.pdf.or(base.pdf),
            csv_locale: options
                .csv_locale
                .clone()
                .or_else(|| base.csv_locale.clone()),
            fonts: base.fonts.iter().chain(&options.fonts).cloned().collect(),
            font_family: base
                .font_family
                .iter()
                .chain(&options.font_family)
                .cloned()
                .collect(),
            font: options.font.clone().or_else(|| base.font.clone()),
            no_default_font: options.no_default_font || base.no_default_font,
            cmyk_profile: options
                .cmyk_profile
                .clone()
                .or_else(|| base.cmyk_profile.clone()),
            // A confined host's documents read links below its mounts and
            // the operator's link folders only (engine ADR 1366).
            link_roots: base.link_roots.as_ref().map(|extra| {
                extra
                    .iter()
                    .cloned()
                    .chain(self.fs.mounts().map(|m| m.dir.clone()))
                    .chain(base.link_folders.iter().cloned())
                    .collect()
            }),
        }
    }

    fn adopt(
        &mut self,
        mut session: DocSession,
        name: String,
        file: Option<PathBuf>,
        assets: OpenOptions,
    ) -> Result<DocHandle> {
        session.set_role(self.role)?;
        session.title.clone_from(&name);
        let handle = DocHandle(self.next);
        self.next += 1;
        let saved_seq = session
            .model()
            .map(CanvasModel::last_applied_seq)
            .unwrap_or(0);
        self.docs.push(AppDoc {
            handle,
            session,
            name,
            file,
            assets,
            saved_seq,
        });
        Ok(handle)
    }

    fn untitled_name(&mut self) -> String {
        self.untitled += 1;
        format!("Untitled-{}", self.untitled)
    }

    /// Open the document at the native `path` with the host's assets and
    /// what `options` adds: what `paged script DOC` and every command's
    /// document argument open through.
    ///
    /// With [`OpenOptions::save_to`] the document is read from `path` but
    /// takes that file as its own (engine ADR 1332): its name, and where
    /// saving it in place writes. Its links and fonts are still found
    /// beside `path`, where it was read from.
    pub fn open_file(&mut self, path: &Path, options: &OpenOptions) -> Result<DocHandle> {
        let assets = self.assets_with(options);
        let mut session = DocSession::with_sink(self.notices);
        session.open(path, &assets)?;
        let own = assets.save_to.as_deref().unwrap_or(path);
        let made_from = session.made_from();
        let (name, file) = if assets.copy || made_from == MadeFrom::Template {
            (self.untitled_name(), None)
        } else if made_from == MadeFrom::File && assets.save_to.is_none() {
            // Another application's file is not written over: the document
            // has no file until it is saved to one (engine ADR 1535).
            let stem = path.file_stem().unwrap_or_default();
            (stem.to_string_lossy().into_owned(), None)
        } else {
            (
                own.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                Some(own.to_path_buf()),
            )
        };
        self.adopt(session, name, file, assets)
    }

    /// A new, untitled document: what `paged new` makes.
    pub fn create_document(&mut self, spec: &NewDocument) -> Result<DocHandle> {
        self.create_document_with(spec, &OpenOptions::default())
    }

    /// [`App::create_document`] with the faces and the colour profile
    /// `options` adds to the host's.
    pub fn create_document_with(
        &mut self,
        spec: &NewDocument,
        options: &OpenOptions,
    ) -> Result<DocHandle> {
        // Engine ADR 1357 — the profile it names, under it.
        let spec = &crate::profiles::resolve_document_with(spec, &self.profiles)?;
        let (width_pt, height_pt) = spec.page_size().map_err(host_error)?;
        let assets = self.assets_with(options);
        let mut session = DocSession::with_sink(self.notices);
        session.register_fonts(&assets)?;
        // A new document has no folder: its links are found in the link
        // folders, its faces in the font folders and the system's.
        let source = crate::assets::HostAssets::for_document(None, &assets)?;
        session.set_assets(Some(std::sync::Arc::new(source)));
        // The fallback face an opened document gets: a new one sets its
        // text in the same face.
        let font = crate::OpenOptionsExt::fallback_font(&assets)?;
        let reply = session.send(MainToWorkerKind::NewBlankDocument {
            width_pt,
            height_pt,
            font,
            pages: (spec.pages > 1).then_some(spec.pages),
            facing_pages: spec.facing,
            setup: Some(paged_canvas::blank::PageSetup {
                margins: spec.margins,
                columns: spec.columns,
                gutter: spec.gutter,
                bleed: spec.bleed,
                slug: spec.slug,
            }),
            open: None,
        })?;
        crate::expect_reply!(reply, WorkerToMainKind::DocumentLoaded(_) => (), "new blank document")?;
        let name = self.untitled_name();
        self.adopt(session, name, None, assets)
    }

    /// The document's bytes in the format `path` names: IDML for `.idml`,
    /// `.paged` for anything else.
    fn saved_bytes(&mut self, doc: DocHandle, path: &Path) -> Result<Vec<u8>> {
        let idml = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("idml"));
        let format = if idml {
            ExportFormat::Idml
        } else {
            ExportFormat::Paged
        };
        let session = self.session(doc)?;
        crate::export::export(session, format, &PdfExportOptions::default())
    }

    /// Save to the native `to`, or to the file the document was opened from
    /// or last saved to. With `copy` the document keeps its file and its
    /// unsaved state. A name another format's files have is refused (engine
    /// ADR 1526). Answers the file written.
    pub fn save_file(&mut self, doc: DocHandle, to: Option<&Path>, copy: bool) -> Result<PathBuf> {
        let d = self.doc(doc)?;
        let target = match to {
            Some(p) => {
                // An InDesign script saves under InDesign's names (PM-0022 §3).
                let own = ["paged", "idml", "indd", "indt"];
                crate::output::check_file(p, "paged", &own)?;
                p.to_path_buf()
            }
            None => d.file.clone().ok_or_else(|| {
                Error::invalid(format!(
                    "{} has no file yet: name a path to save it to",
                    d.name
                ))
            })?,
        };
        let bytes = self.saved_bytes(doc, &target)?;
        crate::write_whole(&target, &bytes)?;
        if !copy {
            let d = self.doc_mut(doc)?;
            d.name = target
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            d.file = Some(target.clone());
            d.saved_seq = d
                .session
                .model()
                .map(CanvasModel::last_applied_seq)
                .unwrap_or(0);
        }
        Ok(target)
    }

    /// Close a document, saving it first when `choice` says so.
    pub fn close_document(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<()> {
        if choice == SaveChoice::Save {
            self.save_file(doc, None, false)?;
        }
        self.doc(doc)?;
        self.docs.retain(|d| d.handle != doc);
        Ok(())
    }

    /// Export to the native `path` as `format` (`pdf` options read for a
    /// PDF only, a profile they name resolved first): what `paged export`
    /// writes. Answers the bytes written.
    pub fn export_file(
        &mut self,
        doc: DocHandle,
        path: &Path,
        format: ExportFormat,
        pdf: &PdfExportOptions,
    ) -> Result<u64> {
        format.check_name(path)?;
        let bytes = self.export_bytes(doc, format, pdf)?;
        crate::write_whole(path, &bytes)?;
        Ok(bytes.len() as u64)
    }

    /// [`App::export_file`]'s bytes, for a surface that answers them
    /// instead of writing a file.
    pub fn export_bytes(
        &mut self,
        doc: DocHandle,
        format: ExportFormat,
        pdf: &PdfExportOptions,
    ) -> Result<Vec<u8>> {
        let pdf = crate::profiles::resolve_pdf_with(pdf, &self.profiles)?;
        crate::export::export(self.session(doc)?, format, &pdf)
    }

    /// Render pages to PNG at the native `out`: what `paged render` writes.
    pub fn render_file(
        &mut self,
        doc: DocHandle,
        out: &Path,
        options: &RenderOptions,
        written: impl FnMut(&RenderedPage),
    ) -> Result<()> {
        let session = self.session(doc)?;
        let handle = session.model()?.handle();
        crate::render::render_pages(session, &handle, options, out, written)
    }

    /// Package the document into the native folder `out` (made, empty):
    /// what `paged package` writes.
    pub fn package_folder(
        &mut self,
        doc: DocHandle,
        out: &Path,
        options: &PackageOptions,
    ) -> Result<Packaged> {
        let profiles = self.profiles.clone();
        let d = self.doc_mut(doc)?;
        let file = d.file.clone().unwrap_or_else(|| PathBuf::from(&d.name));
        let assets = d.assets.clone();
        crate::package::into_folder(&mut d.session, &file, &assets, out, options, &profiles)
    }

    /// Place the native file `file` into the frame `frame`: what `paged
    /// place` does.
    pub fn place_file(
        &mut self,
        doc: DocHandle,
        frame: &str,
        file: &Path,
        options: &PlaceOptions,
    ) -> Result<Placed> {
        crate::link::place_file(self.session(doc)?, frame, file, options)
    }

    /// Fill a template's fields as a filler: what `paged template fill`
    /// does.
    ///
    /// The document's session keeps the role it had: a script that fills a
    /// template can go on editing it.
    pub fn fill(&mut self, doc: DocHandle, values: Vec<FieldFill>) -> Result<()> {
        let session = self.session(doc)?;
        let policy = session.model()?.session_policy().clone();
        let filled = crate::template::fill(session, values);
        session.send(MainToWorkerKind::SetSessionPolicy { policy })?;
        filled
    }

    /// The document a script's `paged.*` calls act on when no object
    /// reference names another.
    pub fn activate(&mut self, doc: Option<DocHandle>) {
        paged_script::set_active_document(self, doc);
    }

    /// The active document.
    pub fn active(&mut self) -> Option<DocHandle> {
        paged_script::active_document(self)
    }

    /// Run a script on this host: its documents, its sandbox, the active
    /// document as the one `paged.*` acts on (engine ADR 1323).
    pub fn run_script(&mut self, source: &str, budget: ScriptBudget) -> ScriptResult {
        self.run_script_in(None, source, budget)
    }

    /// [`App::run_script`] in the host's persistent engine `engine` (engine
    /// ADR 1328): what its earlier runs left in their globals is there.
    pub fn run_script_in(
        &mut self,
        engine: Option<&str>,
        source: &str,
        budget: ScriptBudget,
    ) -> ScriptResult {
        let started = self.started;
        let clock = move || started.elapsed().as_secs_f64() * 1000.0;
        paged_script::run_on_host_in(self, engine, source, budget, &clock)
    }

    /// Whether a document changed since it was opened or last saved.
    pub fn modified(&self, doc: DocHandle) -> Result<bool> {
        let d = self.doc(doc)?;
        Ok(d.session.model()?.last_applied_seq() != d.saved_seq)
    }

    /// The console lines scripts printed through the host, taken.
    pub fn take_console(&mut self) -> Vec<(ConsoleChannel, String)> {
        std::mem::take(&mut self.console)
    }

    fn readable(&self, path: &VPath) -> std::result::Result<PathBuf, HostError> {
        self.fs.native(path)
    }

    fn writable(&self, path: &VPath) -> std::result::Result<PathBuf, HostError> {
        let native = self.fs.native_writable(path)?;
        if let Some(parent) = native.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| HostError::new(HostErrorKind::Io, format!("{path}: {e}")))?;
        }
        Ok(native)
    }

    /// A script's open options with their paths mapped from the sandbox: a
    /// relative one starts at its root, as the document's own path does and
    /// as the command line's options do in its working folder. Fonts and
    /// folders that are not there are refused, as the command line's flags
    /// are: the document would open without them.
    fn native_options(&self, options: &OpenOptions) -> std::result::Result<OpenOptions, HostError> {
        let map = |p: &PathBuf| -> std::result::Result<PathBuf, HostError> {
            self.readable(&VPath::root().join(&p.to_string_lossy())?)
        };
        let existing = |p: &PathBuf| -> std::result::Result<PathBuf, HostError> {
            let native = map(p)?;
            if native.exists() {
                return Ok(native);
            }
            let missing = format!("{}: no such file or folder", p.display());
            Err(HostError::new(HostErrorKind::NotFound, missing))
        };
        let mut out = options.clone();
        out.fonts = options
            .fonts
            .iter()
            .map(existing)
            .collect::<std::result::Result<_, _>>()?;
        out.font = options.font.as_ref().map(map).transpose()?;
        out.font_family = options
            .font_family
            .iter()
            .map(|spec| match crate::FontBinding::parse(spec) {
                Some(b) => {
                    let native = map(&b.path)?;
                    let family = match b.style {
                        Some(style) => format!("{}/{style}", b.family),
                        None => b.family,
                    };
                    Ok(format!("{family}={}", native.display()))
                }
                None => Ok(spec.clone()),
            })
            .collect::<std::result::Result<_, HostError>>()?;
        out.font_folders = options
            .font_folders
            .iter()
            .map(existing)
            .collect::<std::result::Result<_, _>>()?;
        out.link_folders = options
            .link_folders
            .iter()
            .map(existing)
            .collect::<std::result::Result<_, _>>()?;
        // A map's FROM is how links are spelled (any machine's path); its
        // TO is a folder of the sandbox.
        out.link_map = options
            .link_map
            .iter()
            .map(|spec| match paged_host_api::options::parse_link_map(spec) {
                Some((from, to)) => Ok(format!("{from}={}", map(&to)?.display())),
                None => Ok(spec.clone()),
            })
            .collect::<std::result::Result<_, HostError>>()?;
        out.save_to = options
            .save_to
            .as_ref()
            .map(|p| -> std::result::Result<PathBuf, HostError> {
                self.fs.native(&VPath::root().join(&p.to_string_lossy())?)
            })
            .transpose()?;
        // The name of an installed profile stays a name; anything else is a
        // file of the sandbox, never one of the process's working folder
        // (engine ADR 1366).
        if let Some(profile) = &options.cmyk_profile {
            let named = !profile.contains(['/', '\\'])
                && paged_color::profiles::resolve_by_name(profile).is_some();
            if !named {
                let native = map(&PathBuf::from(profile))?;
                out.cmyk_profile = Some(native.to_string_lossy().into_owned());
            }
        }
        Ok(out)
    }
}

impl App {
    /// Set up a data run of `options` on document `doc` (its sources read
    /// from the host's file system, pictures beside them, remote images under
    /// the run's origins) and hand it to `run_on`: the apply or a candidate.
    fn data_run(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
        run_on: impl FnOnce(
            &mut crate::session::DocSession,
            &mut crate::data::ApplyRun<'_>,
        ) -> anyhow::Result<serde_json::Value>,
    ) -> std::result::Result<serde_json::Value, HostError> {
        let mut files = SandboxFiles {
            fs: self.fs.clone(),
            dirs: Vec::new(),
        };
        let fetch: Box<dyn crate::data::Fetch> = match &self.fetch {
            Some(factory) => factory(&options.allow_origins)
                .map_err(|e| HostError::new(HostErrorKind::Invalid, e))?,
            None => Box::new(crate::data::NoFetch),
        };
        let d = self.doc_mut(doc)?;
        let container = crate::data::is_container(d.file.as_deref());
        crate::data::run_with(
            &mut d.session,
            container,
            options,
            &mut files,
            fetch.as_ref(),
            run_on,
        )
        .map_err(data_error)
    }
}

impl DocumentHost for App {
    fn documents(&self) -> Vec<DocHandle> {
        self.docs.iter().map(|d| d.handle).collect()
    }

    fn open(
        &mut self,
        path: &VPath,
        options: &OpenOptions,
    ) -> std::result::Result<DocHandle, HostError> {
        let native = self.readable(path)?;
        if !native.is_file() {
            return Err(HostError::new(
                HostErrorKind::NotFound,
                format!("{path} does not exist"),
            ));
        }
        let options = self.native_options(options)?;
        Ok(self.open_file(&native, &options)?)
    }

    fn create(&mut self, spec: &NewDocument) -> std::result::Result<DocHandle, HostError> {
        Ok(self.create_document(spec)?)
    }

    fn model(&mut self, doc: DocHandle) -> std::result::Result<&mut CanvasModel, HostError> {
        Ok(self.doc_mut(doc)?.session.model_mut()?)
    }

    fn has_objects(&self) -> bool {
        true
    }

    fn object_call(&mut self, doc: DocHandle, call: &HostObjectCall) -> HostObjectAnswer {
        match self.doc_mut(doc) {
            Ok(d) => crate::modules::answer(&mut d.session, call),
            Err(e) => HostObjectAnswer {
                value: serde_json::Value::Null,
                error: Some(crate::modules::failed(e)),
            },
        }
    }

    fn info(&self, doc: DocHandle) -> std::result::Result<DocumentInfo, HostError> {
        let d = self.doc(doc)?;
        let model = d.session.model()?;
        Ok(DocumentInfo {
            handle: d.handle,
            name: d.name.clone(),
            path: d.file.as_deref().and_then(|f| self.fs.virtual_path(f)),
            modified: model.last_applied_seq() != d.saved_seq,
            pages: model.page_count() as u32,
        })
    }

    fn save(
        &mut self,
        doc: DocHandle,
        to: Option<&VPath>,
        copy: bool,
    ) -> std::result::Result<VPath, HostError> {
        let native = to.map(|p| self.writable(p)).transpose()?;
        if native.is_none() {
            // Saving in place writes where it was opened: inside the
            // sandbox only.
            let d = self.doc(doc)?;
            if let Some(file) = &d.file {
                let v = self.fs.virtual_path(file).ok_or_else(|| {
                    HostError::new(
                        HostErrorKind::Denied,
                        format!("{} was opened from outside the sandbox", d.name),
                    )
                })?;
                self.writable(&v)?;
            }
        }
        let written = self.save_file(doc, native.as_deref(), copy)?;
        self.fs.virtual_path(&written).ok_or_else(|| {
            HostError::new(
                HostErrorKind::Denied,
                format!("{} is outside the sandbox", written.display()),
            )
        })
    }

    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> std::result::Result<(), HostError> {
        if choice == SaveChoice::Save {
            DocumentHost::save(self, doc, None, false)?;
        }
        Ok(self.close_document(doc, SaveChoice::Discard)?)
    }

    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> std::result::Result<ExportReport, HostError> {
        let pages = self.info(doc)?.pages;
        let (to, format, pdf) = match request {
            ExportRequest::Pdf {
                settings,
                pages,
                to,
            } => {
                let mut pdf = settings.options();
                if let PageRange::Span { first, last } = pages {
                    pdf.page_from = Some(*first);
                    pdf.page_to = Some(*last);
                }
                (to, ExportFormat::Pdf, pdf)
            }
            ExportRequest::File { format, to } => (to, *format, PdfExportOptions::default()),
            ExportRequest::Image { options, to } => {
                return DocumentHost::render(self, doc, to, options);
            }
            ExportRequest::Xml { options, to } => {
                return self.xml_export(doc, to, options, pages);
            }
        };
        let native = self.writable(to)?;
        let bytes = self.export_file(doc, &native, format, &pdf)?;
        let d = self.doc_mut(doc)?;
        let diagnostics = d
            .session
            .take_notices()
            .into_iter()
            .map(|n| n.to_string())
            .collect();
        Ok(ExportReport {
            files: vec![to.clone()],
            pages,
            bytes,
            diagnostics,
        })
    }

    fn render(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &RenderOptions,
    ) -> std::result::Result<ExportReport, HostError> {
        let native = self.writable(to)?;
        if options.all {
            std::fs::create_dir_all(&native)
                .map_err(|e| HostError::new(HostErrorKind::Io, format!("{to}: {e}")))?;
        }
        let mut written = Vec::new();
        self.render_file(doc, &native, options, |page| {
            written.push(page.path.clone());
        })?;
        let mut report = ExportReport {
            pages: written.len() as u32,
            ..ExportReport::default()
        };
        for file in written {
            report.bytes += std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
            if let Some(v) = self.fs.virtual_path(&file) {
                report.files.push(v);
            }
        }
        Ok(report)
    }

    fn package(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &PackageOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        let native = self.writable(to)?;
        let mut report = self.package_folder(doc, &native, options)?.report;
        // Where a face is outside the sandbox is not a script's to know, as
        // `document_fonts` has it.
        let fonts = report["fonts"].as_array_mut().into_iter().flatten();
        for file in fonts.flat_map(|f| f["files"].as_array_mut().into_iter().flatten()) {
            let from = file["from"].as_str().and_then(|p| self.sandbox_path(p));
            file["from"] = from.into();
        }
        Ok(report)
    }

    fn place(
        &mut self,
        doc: DocHandle,
        frame: &str,
        file: &VPath,
        options: &PlaceOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        let native = self.readable(file)?;
        Ok(self.place_file(doc, frame, &native, options)?.report())
    }

    fn show_module_content(&mut self, doc: DocHandle) -> std::result::Result<(), HostError> {
        Ok(self.session(doc)?.show_web_frames()?)
    }

    fn bake_web_frame(
        &mut self,
        doc: DocHandle,
        frame: &str,
    ) -> std::result::Result<serde_json::Value, HostError> {
        Ok(self.session(doc)?.bake_web_frame(frame)?)
    }

    fn import_xml(
        &mut self,
        doc: DocHandle,
        source: &paged_host_api::XmlSource,
        options: &paged_host_api::XmlImportOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        self.xml_import(doc, source, options)
    }

    fn place_xml(
        &mut self,
        doc: DocHandle,
        element: &str,
        frame: &str,
    ) -> std::result::Result<serde_json::Value, HostError> {
        self.xml_place(doc, element, frame)
    }

    fn evaluate_xpath(
        &mut self,
        doc: DocHandle,
        expression: &str,
        context: Option<&str>,
    ) -> std::result::Result<Vec<paged_host_api::XPathHit>, HostError> {
        Ok(crate::xml::evaluate_xpath(
            self.doc(doc)?.session.model()?,
            expression,
            context,
        )?)
    }

    fn fill_template(
        &mut self,
        doc: DocHandle,
        values: &[FieldFill],
    ) -> std::result::Result<(), HostError> {
        Ok(self.fill(doc, values.to_vec())?)
    }

    fn template_fields(
        &mut self,
        doc: DocHandle,
    ) -> std::result::Result<Option<serde_json::Value>, HostError> {
        let rows = crate::template::fields(self.session(doc)?)?;
        Ok(Some(serde_json::Value::Array(rows)))
    }

    fn template_field_kinds(&self) -> Vec<serde_json::Value> {
        crate::modules::fields::kinds()
    }

    fn data_bindings(
        &mut self,
        doc: DocHandle,
    ) -> std::result::Result<serde_json::Value, HostError> {
        crate::data::bindings(self.session(doc)?).map_err(data_error)
    }

    fn data_apply(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        if options.records.is_some() {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a range of records is checked by a candidate (dataCandidate): a document shows one record",
            ));
        }
        if options.proof.is_some() || options.approved {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a proof is reproduced by a production run (dataPublish), not an apply",
            ));
        }
        self.data_run(doc, options, crate::data::apply)
    }

    fn data_override(
        &mut self,
        doc: DocHandle,
        options: &DataOverrideOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        use data_session::core::overrides::OnSourceChange;
        let invalid = |m: &str| HostError::new(HostErrorKind::Invalid, m.to_string());
        let value = match (&options.value, options.clear) {
            (Some(v), false) => Some(v.clone()),
            (None, true) => None,
            (Some(_), true) => return Err(invalid("give a value or clear, not both")),
            (None, false) => return Err(invalid("give the value to keep, or clear")),
        };
        let on_source_change = match options.on_source_change.as_deref().unwrap_or("review") {
            "review" => OnSourceChange::Review,
            "keep" => OnSourceChange::Keep,
            "follow" => OnSourceChange::Follow,
            other => {
                return Err(invalid(&format!(
                    "no source-change policy {other:?} (review, keep or follow)"
                )))
            }
        };
        let spec = crate::data::OverrideSpec {
            binding: options.binding.clone(),
            field: options.field.clone(),
            value,
            on_source_change,
        };
        self.data_run(doc, &options.run(), |session, run| {
            crate::data::set_override(session, run, &spec)
        })
    }

    fn data_compose(
        &mut self,
        doc: DocHandle,
        options: &DataComposeOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        let invalid = |m: String| HostError::new(HostErrorKind::Invalid, m);
        if options.records.is_some() || options.plan.is_some() || options.flow.is_some() {
            return Err(invalid(
                "records, a catalogue's plan and a paginated flow are written on the \
                 document itself (doc.dataCompose), not read here; `paged data apply` \
                 writes the recipe's record flows"
                    .into(),
            ));
        }
        let what = if !options.page.is_empty() {
            if !options.group.is_empty() {
                return Err(invalid(
                    "name a group or a catalogue's page, not both".into(),
                ));
            }
            crate::data::Compose::Page {
                page: options.page.clone(),
                query: options.query.clone(),
                fields: options.fields.clone(),
                by: options.by.clone(),
                preview: options.preview,
            }
        } else if !options.fields.is_empty() || !options.by.is_empty() {
            return Err(invalid(
                "fields and a grouping are a catalogue's: name its page".into(),
            ));
        } else if options.group.is_empty() && options.query.is_empty() {
            crate::data::Compose::Kept {
                preview: options.preview,
                image_base: options.image_base.clone(),
            }
        } else {
            crate::data::Compose::One(options.spec().map_err(invalid)?)
        };
        self.data_run(doc, &options.run(), |session, run| {
            crate::data::compose(session, run, &what)
        })
    }

    fn data_publish(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        if options.records.is_some() {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a production run publishes one document: give a record or a key, not a range",
            ));
        }
        if options.proof.is_some() && options.approved {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a production run reproduces a proof or the signed pages (approved), not both",
            ));
        }
        let proof = match &options.proof {
            Some(path) => {
                let bytes = self.fs.read(&VPath::root().join(path)?)?;
                let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| {
                    HostError::new(
                        HostErrorKind::Invalid,
                        format!("the proof {path} is not a candidate's JSON: {e}"),
                    )
                })?;
                Some((value, crate::data::sha256_hex(&bytes)))
            }
            None => None,
        };
        let mut report = self.data_run(doc, options, |session, run| {
            let proof = match &proof {
                Some((value, _)) => Some(Proof::Candidate(value)),
                None => options.approved.then_some(Proof::Signed {
                    dated: options.evaluation_date.is_some(),
                }),
            };
            crate::data::publish(session, run, proof)
        })?;
        if let Some((_, sha)) = proof {
            report["proofSha256"] = sha.into();
        }
        Ok(report)
    }

    fn data_candidate(
        &mut self,
        doc: DocHandle,
        options: &DataApplyOptions,
    ) -> std::result::Result<serde_json::Value, HostError> {
        if options.proof.is_some() || options.approved {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a proof is reproduced by a production run (dataPublish), not a candidate",
            ));
        }
        let records = options.records.clone();
        self.data_run(doc, options, |session, run| match &records {
            Some(spec) => crate::data::check(session, run, spec),
            None => crate::data::candidate(session, run).map(|(report, _)| report),
        })
    }

    fn data_batch(
        &mut self,
        job: &serde_json::Value,
    ) -> std::result::Result<serde_json::Value, HostError> {
        crate::data::run_batch(job.clone(), crate::data::clock_day()).map_err(data_error)
    }

    fn read(
        &mut self,
        doc: DocHandle,
        request: &serde_json::Value,
    ) -> std::result::Result<String, HostError> {
        let request: MainToWorkerKind = serde_json::from_value(request.clone()).map_err(|e| {
            HostError::new(
                HostErrorKind::Invalid,
                format!("a read is {{ kind, payload }}: {e}"),
            )
        })?;
        let engine = |message: String| HostError::new(HostErrorKind::Engine, message);
        match crate::reads::read(self.session(doc)?, request)? {
            WorkerToMainKind::MutationFailed { error } => {
                Err(engine(serde_json::to_string(&error).unwrap_or_default()))
            }
            WorkerToMainKind::PagedPartFailed { error } => Err(engine(error)),
            // The text `paged read --compact` prints (paged-cli's `emit`).
            reply => serde_json::to_string(&reply).map_err(|e| engine(e.to_string())),
        }
    }

    fn asset(&mut self, path: &VPath) -> std::result::Result<Vec<u8>, HostError> {
        self.fs.read(path)
    }

    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile> {
        let mut out = crate::profiles::export_profiles(kind);
        out.extend(
            self.profiles
                .iter()
                .filter(|p| match kind {
                    ProfileKind::Pdf => p.pdf().is_some(),
                    ProfileKind::NewDocument => p.document().is_some(),
                    ProfileKind::Image => false,
                })
                .map(|p| ExportProfile {
                    name: p.name.clone(),
                    kind,
                    description: "the operator's profile (a configuration home's profiles/)".into(),
                }),
        );
        out
    }

    fn fonts(&self) -> Vec<FontInfo> {
        let mut seen = std::collections::BTreeSet::new();
        self.docs
            .iter()
            .flat_map(|d| d.session.registered_fonts())
            .filter(|f| seen.insert((f.family.clone(), f.style.clone())))
            .map(|f| FontInfo {
                family: f.family.clone(),
                style: f.style.clone().unwrap_or_default(),
                postscript_name: None,
                source: FontSource::Host,
            })
            .collect()
    }

    fn fs(&mut self) -> &mut dyn SandboxFs {
        &mut self.fs
    }

    fn console(&mut self, channel: ConsoleChannel, line: &str) {
        match self.console_sink {
            ConsoleSink::Keep => self.console.push((channel, line.to_string())),
            ConsoleSink::Stderr => eprintln!("{line}"),
            ConsoleSink::Discard => {}
        }
    }

    fn state(&mut self) -> &mut HostState {
        &mut self.state
    }

    fn host_info(&self) -> HostInfo {
        HostInfo {
            name: "paged".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            platform: std::env::consts::OS.to_string(),
        }
    }

    fn now_ms(&self) -> f64 {
        self.started.elapsed().as_secs_f64() * 1000.0
    }

    fn unix_ms(&self) -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
    }

    fn links(&mut self, doc: DocHandle) -> std::result::Result<Vec<LinkInfo>, HostError> {
        let rows = crate::links::list(self.session(doc)?)?;
        Ok(rows.into_iter().map(|r| self.sandboxed_link(r)).collect())
    }

    fn relink(
        &mut self,
        doc: DocHandle,
        link: &str,
        file: &VPath,
    ) -> std::result::Result<LinkInfo, HostError> {
        let native = self.readable(file)?;
        let row = crate::links::relink(self.session(doc)?, link, &native)?;
        Ok(self.sandboxed_link(row))
    }

    fn update_link(
        &mut self,
        doc: DocHandle,
        link: &str,
    ) -> std::result::Result<LinkInfo, HostError> {
        let row = crate::links::update(self.session(doc)?, link)?;
        Ok(self.sandboxed_link(row))
    }

    fn embed_link(
        &mut self,
        doc: DocHandle,
        link: &str,
    ) -> std::result::Result<LinkInfo, HostError> {
        let row = crate::links::embed(self.session(doc)?, link)?;
        Ok(self.sandboxed_link(row))
    }

    fn document_fonts(
        &mut self,
        doc: DocHandle,
    ) -> std::result::Result<Vec<DocumentFont>, HostError> {
        let rows = crate::links::fonts(self.session(doc)?)?;
        Ok(rows
            .into_iter()
            .map(|mut r| {
                r.path = r.path.and_then(|p| self.sandbox_path(&p));
                r
            })
            .collect())
    }
}

impl App {
    /// A native path as the sandbox spells it, `None` outside it: a script
    /// sees the sandbox alone.
    fn sandbox_path(&self, native: &str) -> Option<String> {
        let path = Path::new(native);
        let absolute = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        self.fs
            .virtual_path(&absolute)
            .or_else(|| self.fs.virtual_path(path))
            .map(|v| v.as_str().to_string())
    }

    /// A link row with its path as the sandbox spells it.
    fn sandboxed_link(&self, mut row: LinkInfo) -> LinkInfo {
        row.path = row.path.and_then(|p| self.sandbox_path(&p));
        row
    }
}
