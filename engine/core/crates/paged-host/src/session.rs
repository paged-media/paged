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

//! One door to the engine, and it is the editor's own.
//!
//! `WorkerCore::dispatch` is the typed entry point the wasm shell's
//! `handleMessage` wraps: same match arms, same model calls, no JSON in
//! between. Driving a host through it means the host cannot apply a
//! mutation the editor cannot, or load a document with options the
//! editor cannot express — and it inherits fonts, colour profiles, PDF
//! export, the container-parts door, scripting and undo without
//! implementing any of them.
//!
//! The rule this module exists to hold: **anything that mutates state,
//! or that consumes session state (the font and colour registries,
//! export sessions, the undo stack, container parts), goes through
//! [`DocSession::send`]. Nothing calls `CanvasModel::load` or
//! `apply_mutation` itself.** Pure reads with no wire kind — the digest
//! oracle, page rasterisation — go through [`DocSession::model`]. Since
//! v63 that includes running a script: the per-run budget a batch run
//! needs is a wire parameter, not a reason to reach past the dispatcher.

use paged_canvas::channel::{
    HostObjectAnswer, HostObjectCall, MainToWorker, MainToWorkerKind, ProtocolVersion,
    ScriptBudgetWire, WorkerToMainKind, PROTOCOL_VERSION,
};
use paged_canvas_wasm::dispatch::WorkerCore;

use crate::error::{Error, Result};

/// Something the host has to say while it works, that is not an error:
/// the operation went on.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Notice {
    /// `PAGED_CMYK_PROFILE` replaced the CMYK profile the document
    /// declares.
    CmykProfileOverridden { declared: String },
    /// The document declares a CMYK profile no installed profile
    /// matches: colour converts with the naive formula.
    CmykProfileNotInstalled { name: String },
    /// Text runs shaped no glyph: no registered font answered for them
    /// and there is no fallback face, so the text does not appear.
    NothingShaped { runs: usize },
    /// One thing an IDML export could not carry.
    IdmlLoss { message: String },
    /// A line the PDF writer reported.
    PdfDiagnostic { line: String },
    /// One thing another application's file held that the document does not,
    /// or the document holds that its file cannot. `format` is that file's:
    /// an [`crate::ExportFormat`]'s name, or a picture format's.
    FileLoss {
        format: &'static str,
        message: String,
    },
    /// One thing an SVG export approximated or left out.
    SvgLoss { message: String },
    /// The PDF export's preflight found this many problems.
    PdfFindings { count: usize },
    /// These frames hold HTML, which only the editor renders (engine ADR
    /// 1521): what is drawn here is the native content last baked for
    /// them, nothing where none was.
    WebFrames { frames: Vec<String> },
}

impl std::fmt::Display for Notice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Notice::CmykProfileOverridden { declared } => write!(
                f,
                "colour: PAGED_CMYK_PROFILE overrides the document's declared {declared:?}"
            ),
            Notice::CmykProfileNotInstalled { name } => write!(
                f,
                "colour: no installed profile matches {name:?}; converting with naive CMYK math"
            ),
            // A page with text but no glyphs renders white, and nothing
            // else in the pipeline says why. Silence here is how a blank
            // render gets mistaken for a renderer bug — say it out loud.
            Notice::NothingShaped { runs } => write!(
                f,
                "warning: {runs} text run(s) shaped 0 glyphs — no registered font answered for \
                 them, so the text will not appear. Pass --fonts <dir> to register \
                 families, or --font <file> as a fallback face (without \
                 --no-default-font the bundled one stands in)."
            ),
            Notice::IdmlLoss { message } => write!(f, "lost in translation to IDML: {message}"),
            Notice::PdfDiagnostic { line } => write!(f, "pdf: {line}"),
            Notice::FileLoss { format, message } => write!(f, "{format}: {message}"),
            Notice::SvgLoss { message } => write!(f, "svg: {message}"),
            Notice::PdfFindings { count } => write!(f, "pdf: {count} preflight finding(s)"),
            Notice::WebFrames { frames } => write!(
                f,
                "warning: {} web frame(s) hold HTML, which only the editor renders ({}): drawn \
                 here is what was last baked for them, nothing where nothing was. Bake them in \
                 the editor and save.",
                frames.len(),
                frames.join(", ")
            ),
        }
    }
}

/// Where a session's [`Notice`]s go.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum NoticeSink {
    /// Written to standard error the moment they arise, between the
    /// engine's own lines: a command line's choice.
    #[default]
    Stderr,
    /// Kept on the session until [`DocSession::take_notices`]: a
    /// service's choice, which answers them with its result.
    Keep,
}

/// A live engine session: one `WorkerCore` for one document at a time,
/// exactly as the editor holds one per worker.
pub struct DocSession {
    core: WorkerCore,
    seq: u64,
    started: std::time::Instant,
    sink: NoticeSink,
    kept: Vec<Notice>,
    /// What the session reads links and faces through (engine ADRs 1330, 1331).
    assets: Option<std::sync::Arc<crate::assets::HostAssets>>,
    /// What the modules keep of the document between two calls (engine ADR
    /// 1539): a workbook that is read, say.
    #[allow(dead_code, reason = "no module that keeps anything answers here yet")]
    pub(crate) modules: paged_host_api::HostState,
    pub(crate) made_from: MadeFrom,
    /// What the document is called; empty for one without a name.
    pub(crate) title: String,
}

/// What the document of a session was opened from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MadeFrom {
    /// A Paged or IDML package: its own file.
    #[default]
    Itself,
    /// Another application's file (engine ADR 1535): the document has no
    /// file of its own yet.
    File,
    /// Another application's template: a new document.
    Template,
}

impl Default for DocSession {
    fn default() -> Self {
        Self::new()
    }
}

impl DocSession {
    /// A session whose notices go to standard error.
    pub fn new() -> Self {
        Self::with_sink(NoticeSink::default())
    }

    /// A session whose notices go to `sink`.
    pub fn with_sink(sink: NoticeSink) -> Self {
        Self {
            core: WorkerCore::new(),
            seq: 0,
            started: std::time::Instant::now(),
            sink,
            kept: Vec::new(),
            assets: None,
            modules: paged_host_api::HostState::default(),
            made_from: MadeFrom::default(),
            title: String::new(),
        }
    }

    /// What the loaded document was opened from.
    pub fn made_from(&self) -> MadeFrom {
        self.made_from
    }

    /// Say `notice`, through the session's sink.
    pub fn notice(&mut self, notice: Notice) {
        if self.sink == NoticeSink::Stderr {
            eprintln!("{notice}");
            // Kept as well, each once: an export's report names them on
            // every host.
            if self.kept.contains(&notice) {
                return;
            }
        }
        self.kept.push(notice);
    }

    /// Say which of the document's frames are web frames: called by
    /// whatever draws its pages.
    pub(crate) fn notice_web_frames(&mut self) {
        let Ok(model) = self.model() else { return };
        let frames = paged_renderer::import_losses::web_frames(model.scene());
        if !frames.is_empty() {
            self.notice(Notice::WebFrames { frames });
        }
    }

    /// The notices since the last call, those written to standard error
    /// included.
    pub fn take_notices(&mut self) -> Vec<Notice> {
        std::mem::take(&mut self.kept)
    }

    /// Milliseconds since the session started — the clock the wasm
    /// shell serves from `js_sys::Date::now`. Only the script budget's
    /// deadline reads it, and that only needs to advance monotonically.
    fn clock_ms(&self) -> f64 {
        self.started.elapsed().as_secs_f64() * 1000.0
    }

    /// Send one message and take the reply's payload.
    ///
    /// The `CacheEffect` the dispatcher returns steers the GPU scene
    /// cache, which a headless session does not have; it is read and
    /// dropped rather than ignored silently.
    pub fn send(&mut self, kind: MainToWorkerKind) -> Result<WorkerToMainKind> {
        self.seq += 1;
        let msg = MainToWorker {
            seq: self.seq,
            protocol: PROTOCOL_VERSION,
            doc: None,
            kind,
        };
        let started = self.started;
        let clock = move || started.elapsed().as_secs_f64() * 1000.0;
        let (reply, _no_gpu_cache_to_invalidate) = self.core.dispatch(msg, &clock);
        Ok(reply.kind)
    }

    /// The role the session works in from here on, whatever document it
    /// loads (engine ADR 1001). Without it, an editor.
    pub fn set_role(&mut self, role: paged_template::Role) -> Result<()> {
        let policy = paged_template::SessionPolicy {
            role,
            overrides: vec![],
        };
        match self.send(MainToWorkerKind::SetSessionPolicy { policy })? {
            WorkerToMainKind::SessionPolicyApplied { .. } => Ok(()),
            other => Err(Error::engine(format!(
                "the engine did not take the role: {other:?}"
            ))),
        }
    }

    /// The loaded model, for the reads that have no wire kind.
    pub fn model(&self) -> Result<&paged_canvas::CanvasModel> {
        self.core
            .model
            .as_ref()
            .ok_or_else(|| Error::invalid("no document loaded"))
    }

    /// The loaded model, to read and write in place: what a script's
    /// `paged.*` calls reach through the host (engine ADR 1323).
    pub fn model_mut(&mut self) -> Result<&mut paged_canvas::CanvasModel> {
        self.core
            .model
            .as_mut()
            .ok_or_else(|| Error::invalid("no document loaded"))
    }

    /// A session over a copy of this one's document (engine ADRs 1310, 1382):
    /// the model's sandbox, with this session's faces, profiles and assets.
    /// Whatever is written to it touches nothing of this session's document:
    /// not its content, undo history, revision nor labels. Its notices are
    /// kept, not printed.
    pub fn sandbox(&self) -> Result<DocSession> {
        let copy = self
            .model()?
            .sandbox()
            .map_err(|e| Error::invalid(format!("copy the document: {e:?}")))?;
        let mut s = DocSession::with_sink(NoticeSink::Keep);
        s.core.font_registry = self.core.font_registry.clone();
        s.core.scene_font_registry = self.core.scene_font_registry.clone();
        s.core.color_profiles = self.core.color_profiles.clone();
        s.core.model = Some(copy);
        s.assets = self.assets.clone();
        s.seq = self.seq;
        Ok(s)
    }

    /// Make everything written since `mark` (the model's last applied seq)
    /// one undo step.
    pub fn group_since(&mut self, mark: u64) -> Result<()> {
        self.model_mut()?.group_undo_runs_since(mark, |_| true);
        Ok(())
    }

    /// Undo what was written since `mark`, as one step: a host operation
    /// that stopped on an error leaves nothing partial.
    pub fn take_back(&mut self, mark: u64) {
        if let Ok(model) = self.model_mut() {
            model.group_undo_runs_since(mark, |_| true);
            if model.last_applied_seq() != mark {
                model.undo();
            }
        }
    }

    /// What a load of this session builds with, `font` its fallback face.
    pub(crate) fn load_options(&self, font: Option<Vec<u8>>) -> paged_canvas::CanvasOptions {
        self.core.load_options(font, None)
    }

    /// The face registry the session seeds every load with: what
    /// `RegisterFont` has given it.
    pub fn registered_fonts(&self) -> &[paged_canvas::FontEntry] {
        &self.core.font_registry
    }

    /// Register a face before the session's first load: pushed into the
    /// worker's registry as `RegisterFont` pushes it, without the wire's
    /// copy, so the face stays the shared registry's one buffer (engine
    /// ADRs 1318, 1331). With a document loaded it goes through the wire,
    /// which lays the document out again. Answers whether it was added.
    pub fn register_face(&mut self, entry: paged_canvas::FontEntry) -> Result<bool> {
        if self.core.model.is_none() {
            return Ok(self.stage_face(entry));
        }
        let family = entry.family.clone();
        let reply = self.send(MainToWorkerKind::RegisterFont {
            family: family.clone(),
            style: entry.style,
            bytes: Vec::from(entry.bytes).into(),
            // A headless host lays out documents; it has no plugin scene
            // layers for a scene-scoped face to serve.
            scope: paged_canvas::channel::FontScope::Document,
        })?;
        crate::expect_reply!(reply, WorkerToMainKind::FontRegistered { .. } => true,
            format!("register font {family:?}"))
    }

    /// Register a face for the session's next document, leaving the one
    /// loaded as it is. Answers whether it was added.
    pub fn stage_face(&mut self, entry: paged_canvas::FontEntry) -> bool {
        paged_canvas::push_font_entry(&mut self.core.font_registry, entry)
    }

    /// The source of links and faces the session's next load builds with
    /// (engine ADRs 1330, 1331), and the loaded document too: a document
    /// loaded with one keeps it.
    pub fn set_assets(&mut self, assets: Option<std::sync::Arc<crate::assets::HostAssets>>) {
        self.core.host.asset_source = assets
            .clone()
            .map(|a| a as std::sync::Arc<dyn paged_canvas::AssetSource>);
        self.assets = assets;
    }

    /// Whether the session's next load is written out, not edited (engine
    /// ADR 1512, `CanvasOptions::for_output`).
    pub fn set_for_output(&mut self, for_output: bool) {
        self.core.host.for_output = for_output;
    }

    /// The source of links and faces the session builds with.
    pub fn assets(&self) -> Option<&std::sync::Arc<crate::assets::HostAssets>> {
        self.assets.as_ref()
    }

    /// Run a script against the loaded model THROUGH THE WIRE.
    ///
    /// `budget` is `None` for the engine's own ceilings (the editor's
    /// 2 s REPL guard) and `Some` to override them per run — a v63 wire
    /// parameter. Until v63 there was no such parameter, so a host that
    /// needed a different ceiling had to call `execute_script_with`
    /// itself; `paged script` did, and was the one command not going
    /// through `WorkerCore::dispatch`. A second door for a parameter is
    /// still a second door, so the parameter moved to the wire and the
    /// door closed.
    ///
    /// The reply's budget kind is mapped back to `paged-script`'s own
    /// enum so the JSON a caller prints keeps the shape `paged-cli`'s
    /// `session_compat` pins.
    pub fn run_script(
        &mut self,
        source: &str,
        budget: Option<ScriptBudgetWire>,
    ) -> Result<paged_script::ScriptResult> {
        let reply = self.send(MainToWorkerKind::ExecuteScript {
            source: source.to_string(),
            budget,
            // The script asks nobody; `App::run_script` answers its calls on
            // a module's objects.
            host_objects: false,
        })?;
        let (output, error, budget_kind, writes, page_ids, applied_seq, selection) = crate::expect_reply!(
            reply,
            WorkerToMainKind::ScriptResult {
                output,
                error,
                budget_kind,
                writes,
                page_ids,
                applied_seq,
                selection,
                ..
            } => (output, error, budget_kind, writes, page_ids, applied_seq, selection),
            "run script"
        )?;
        Ok(paged_script::ScriptResult {
            output,
            error,
            budget_kind: budget_kind.map(|kind| {
                use paged_canvas::channel::ScriptBudgetKind as Wire;
                use paged_script::ScriptBudgetKind as Src;
                match kind {
                    Wire::Iterations => Src::Iterations,
                    Wire::Recursion => Src::Recursion,
                    Wire::StackSize => Src::StackSize,
                    Wire::WallClock => Src::WallClock,
                }
            }),
            writes,
            page_ids,
            applied_seq,
            selection,
        })
    }

    /// Answer a call on the document's named objects or commands, a module's
    /// or the engine's (engine ADR 1539): what a script's `paged.invoke` and
    /// `paged.get` of a `plugin:` address reach.
    pub fn object_call(&mut self, call: &HostObjectCall) -> HostObjectAnswer {
        crate::modules::answer(self, call)
    }

    pub fn protocol(&self) -> ProtocolVersion {
        PROTOCOL_VERSION
    }

    /// Read the clock once so the field is not dead on non-script paths.
    pub fn elapsed_ms(&self) -> f64 {
        self.clock_ms()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The command line's stderr lines are this text, word for word: its
    /// golden transcripts pin them.
    #[test]
    fn a_notice_reads_as_the_command_line_has_always_printed_it() {
        assert_eq!(
            Notice::CmykProfileNotInstalled {
                name: "Coated FOGRA39".into()
            }
            .to_string(),
            "colour: no installed profile matches \"Coated FOGRA39\"; \
             converting with naive CMYK math"
        );
        assert!(Notice::NothingShaped { runs: 2 }
            .to_string()
            .starts_with("warning: 2 text run(s) shaped 0 glyphs — no registered font"));
        assert_eq!(
            Notice::PdfFindings { count: 3 }.to_string(),
            "pdf: 3 preflight finding(s)"
        );
    }

    #[test]
    fn a_kept_notice_waits_for_its_reader() {
        let mut session = DocSession::with_sink(NoticeSink::Keep);
        session.notice(Notice::PdfDiagnostic { line: "x".into() });
        assert_eq!(
            session.take_notices(),
            vec![Notice::PdfDiagnostic { line: "x".into() }]
        );
        assert!(session.take_notices().is_empty());
        // Written to standard error, it is in the report too, once.
        let mut session = DocSession::with_sink(NoticeSink::Stderr);
        session.notice(Notice::PdfFindings { count: 1 });
        session.notice(Notice::PdfFindings { count: 1 });
        assert_eq!(session.take_notices().len(), 1);
    }
}
