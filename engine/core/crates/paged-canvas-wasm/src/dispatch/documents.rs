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

//! The document table (editor ADR 1250, engine ADR 1396): one worker holds
//! several documents by `docId`, each with its own model, history, export
//! and script sessions, faces and decoded pictures, and one of them active.
//!
//! The dispatch arms read the document a message addresses as
//! `WorkerCore::model` (and its sessions as `export_sessions` and
//! `script_sessions`): before a message the table *mounts* that document
//! there, and after it the active one again, so between messages — where
//! the raw wasm methods, the presenter and the gesture buffer act — the
//! mounted document is the active one. A message without `doc` addresses
//! the active document, which is what a host that holds one document has
//! always sent. A nested dispatch (a write an arm runs through the
//! dispatch again) stays on the document its message mounted.

use super::*;
use paged_canvas::channel::{DocumentEntry, OpenMode};

/// One open document's own state. While it is mounted its model and
/// sessions are on the `WorkerCore`, and these fields are empty.
pub(crate) struct DocSlot {
    /// Its key in the shared caches (page scenes, decoded pictures): never
    /// reused, so a replaced document's entries can never be read as its
    /// successor's, though both have the same page and element ids.
    pub(super) key: u32,
    pub(super) doc_id: String,
    model: Option<CanvasModel>,
    export_sessions: std::collections::HashMap<u32, paged_canvas::export::CanvasExportSession>,
    script_sessions: std::collections::BTreeMap<u32, paged_script::ScriptSession>,
    /// The faces registered for this document alone (`RegisterFont` with
    /// `doc`), by scope: they lay out its text and no other document's.
    pub(super) faces: Vec<FontEntry>,
    pub(super) scene_faces: Vec<FontEntry>,
}

/// The open documents, in the order they opened.
#[derive(Default)]
pub struct Documents {
    pub(super) slots: Vec<DocSlot>,
    /// The document doc-less messages and the screen address.
    pub(super) active: Option<u32>,
    /// The document whose model and sessions are on the `WorkerCore`.
    pub(super) mounted: Option<u32>,
    /// Above zero while a message is dispatched: a nested dispatch keeps
    /// the mounted document.
    pub(super) depth: u32,
    /// The document the last message addressed, for its cache effect.
    addressed: Option<u32>,
    /// The cache effects of documents other than the addressed one (a
    /// session face re-laid them out, or they closed).
    pub(super) effects: Vec<(u32, CacheEffect)>,
}

/// The last key minted. Per process (per wasm instance), not per table:
/// the decoded-picture store is per thread, and two engines in one
/// instance (two headless editors) must not evict each other's pictures.
static LAST_KEY: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

impl Documents {
    fn mint_key(&mut self) -> u32 {
        LAST_KEY.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
    }
}

/// Where a message goes.
pub(super) enum Target {
    /// The session's settings or registries (the active document mounted
    /// for what reaches it); the reply names no document.
    Session,
    /// One document, or none when no document is open or active.
    Doc(Option<u32>),
}

/// What a native host adds to a load.
#[derive(Default)]
pub struct HostLoad {
    /// Its source of linked files and faces (engine ADR 1330).
    pub asset_source: Option<std::sync::Arc<dyn paged_canvas::AssetSource>>,
    /// Documents load to be written out, not edited (engine ADR 1512,
    /// `CanvasOptions::for_output`).
    pub for_output: bool,
}

impl WorkerCore {
    fn slot_at(&self, key: u32) -> Option<usize> {
        self.docs.slots.iter().position(|s| s.key == key)
    }

    /// The key of the open document `doc`.
    pub fn document_key(&self, doc: &str) -> Option<u32> {
        self.docs
            .slots
            .iter()
            .find(|s| s.doc_id == doc)
            .map(|s| s.key)
    }

    /// The active document's id: the one doc-less messages, the raw wasm
    /// methods and the screen address.
    pub fn active_document(&self) -> Option<&str> {
        let key = self.docs.active?;
        self.docs
            .slots
            .iter()
            .find(|s| s.key == key)
            .map(|s| s.doc_id.as_str())
    }

    /// The active document's key in the shared caches.
    pub fn active_key(&self) -> Option<u32> {
        self.docs.active
    }

    /// How many documents are open.
    pub fn document_count(&self) -> usize {
        self.docs.slots.len()
    }

    fn mounted_doc_id(&self) -> Option<String> {
        let key = self.docs.mounted?;
        self.slot_at(key).map(|i| self.docs.slots[i].doc_id.clone())
    }

    /// The mounted document's slot.
    pub(super) fn mounted_slot(&mut self) -> Option<&mut DocSlot> {
        let i = self.slot_at(self.docs.mounted?)?;
        Some(&mut self.docs.slots[i])
    }

    /// Put document `key`'s model and sessions where the arms read them,
    /// parking the mounted one's. Decoded pictures are tagged with it from
    /// now on. `None` leaves nothing mounted.
    pub(super) fn mount(&mut self, key: Option<u32>) {
        if self.docs.mounted != key {
            self.unmount();
            if let Some(i) = key.and_then(|k| self.slot_at(k)) {
                let slot = &mut self.docs.slots[i];
                self.model = slot.model.take();
                self.export_sessions = std::mem::take(&mut slot.export_sessions);
                self.script_sessions = std::mem::take(&mut slot.script_sessions);
                self.docs.mounted = Some(slot.key);
            }
        }
        // The picture store is the thread's: another engine in this wasm
        // instance may have tagged its decodes since.
        if let Some(key) = self.docs.mounted {
            paged_canvas::set_decoded_image_owner(key);
        }
    }

    fn unmount(&mut self) {
        let Some(key) = self.docs.mounted.take() else {
            return;
        };
        let Some(i) = self.slot_at(key) else {
            return;
        };
        let slot = &mut self.docs.slots[i];
        slot.model = self.model.take();
        slot.export_sessions = std::mem::take(&mut self.export_sessions);
        slot.script_sessions = std::mem::take(&mut self.script_sessions);
    }

    /// A model put on the `WorkerCore` from outside the table (a test, an
    /// embedder) joins it as an open document, active if none is.
    fn adopt_stray_model(&mut self) {
        if self.docs.mounted.is_some() {
            return;
        }
        let Some(model) = self.model.as_ref() else {
            return;
        };
        let key = self.docs.mint_key();
        let doc_id = model.doc_id().to_string();
        self.docs.slots.push(DocSlot::new(key, doc_id));
        self.docs.mounted = Some(key);
        self.docs.active.get_or_insert(key);
        paged_canvas::set_decoded_image_owner(key);
    }

    /// Where `msg` goes; `Err` names a document that is not open.
    pub(super) fn target_of(&self, msg: &MainToWorker) -> Result<Target, String> {
        use MainToWorkerKind as M;
        // Shared by every document whatever the message names (ADR 1250,
        // decision 1).
        if matches!(
            msg.kind,
            M::Hello
                | M::RegisterColorProfile { .. }
                | M::SetHistoryDepth { .. }
                | M::SetSnapSettings { .. }
                | M::RequestDocuments
        ) {
            return Ok(Target::Session);
        }
        let opens_beside = matches!(
            msg.kind,
            M::LoadDocument {
                open: Some(OpenMode::Add),
                ..
            } | M::NewBlankDocument {
                open: Some(OpenMode::Add),
                ..
            }
        );
        let named = match &msg.kind {
            M::CloseDocument { doc } | M::ActivateDocument { doc } => Some(doc.as_str()),
            _ if opens_beside => None,
            _ => msg.doc.as_deref(),
        };
        if let Some(doc) = named {
            return match self.document_key(doc) {
                Some(key) => Ok(Target::Doc(Some(key))),
                None => Err(doc.to_string()),
            };
        }
        // Without `doc`, the session's registries and settings.
        if matches!(
            msg.kind,
            M::RegisterFont { .. }
                | M::ClearFontRegistry(_)
                | M::SetSessionPolicy { .. }
                | M::SetViewSettings { .. }
        ) {
            return Ok(Target::Session);
        }
        // ADR 1250, decision 3 — a step of a session goes to the document
        // that started it, whichever is active now.
        let owner = match &msg.kind {
            M::ExportPdfPage { session }
            | M::ExportPdfFinish { session }
            | M::ExportPdfCancel { session } => self.owner_of(|core, slot| match slot {
                Some(s) => s.export_sessions.contains_key(session),
                None => core.export_sessions.contains_key(session),
            }),
            M::HostObjectsResult { session, .. } => self.owner_of(|core, slot| match slot {
                Some(s) => s.script_sessions.contains_key(session),
                None => core.script_sessions.contains_key(session),
            }),
            _ => None,
        };
        Ok(Target::Doc(owner.or(self.docs.active)))
    }

    /// The document whose sessions `holds` (the mounted one's are on the
    /// core: `None` is passed for its slot).
    fn owner_of(&self, holds: impl Fn(&Self, Option<&DocSlot>) -> bool) -> Option<u32> {
        self.docs.slots.iter().find_map(|s| {
            let mounted = self.docs.mounted == Some(s.key);
            holds(self, (!mounted).then_some(s)).then_some(s.key)
        })
    }

    /// Run `f` on document `doc` (the active one without it), mounted, and
    /// mount the active one again. `Err` names a document that is not
    /// open. Inside a dispatch it runs on the mounted document.
    pub fn with_document<R>(
        &mut self,
        doc: Option<&str>,
        f: impl FnOnce(&mut Self) -> R,
    ) -> Result<R, String> {
        if self.docs.depth > 0 {
            return Ok(f(self));
        }
        self.adopt_stray_model();
        let key = match doc {
            Some(doc) => Some(self.document_key(doc).ok_or_else(|| doc.to_string())?),
            None => self.docs.active,
        };
        self.mount(key);
        self.docs.depth += 1;
        let out = f(self);
        self.docs.depth -= 1;
        self.docs.addressed = self.docs.mounted;
        let active = self.docs.active;
        self.mount(active);
        Ok(out)
    }

    /// [`Self::with_document`] for a binary door: its reply names the
    /// document, and a door for a document that is not open is refused.
    pub fn door(
        &mut self,
        seq: u64,
        doc: Option<&str>,
        f: impl FnOnce(&mut Self) -> (WorkerToMain, CacheEffect),
    ) -> (WorkerToMain, CacheEffect) {
        let out = self.with_document(doc, |core| {
            let (mut reply, effect) = f(core);
            reply.doc = core.mounted_doc_id().or_else(|| doc.map(str::to_string));
            (reply, effect)
        });
        out.unwrap_or_else(|doc| (unknown_document(seq, doc), CacheEffect::None))
    }

    /// Route `msg` to its document, dispatch it there and mount the active
    /// document again (see the module comment).
    pub(super) fn dispatch_routed(
        &mut self,
        msg: MainToWorker,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        let seq = msg.seq;
        self.adopt_stray_model();
        let (session, key) = match self.target_of(&msg) {
            Ok(Target::Session) => (true, self.docs.active),
            Ok(Target::Doc(key)) => (false, key),
            Err(doc) => return (unknown_document(seq, doc), CacheEffect::None),
        };
        self.mount(key);
        let addressed = self.mounted_doc_id();
        self.docs.depth += 1;
        let (mut reply, effect) = self.dispatch_mounted(msg, clock);
        self.docs.depth -= 1;
        if !session {
            // A load names the document it opened, a close the one it closed.
            reply.doc = self.mounted_doc_id().or(addressed);
        }
        self.docs.addressed = self.docs.mounted;
        let active = self.docs.active;
        self.mount(active);
        (reply, effect)
    }

    /// The scene-cache effects of the last message, by document key: the
    /// addressed document's `main`, and those of the documents it touched
    /// besides (a session face re-laid them out, a close dropped them).
    /// The wasm shell applies them to its page-scene cache.
    pub fn scene_effects(&mut self, main: CacheEffect) -> Vec<(u32, CacheEffect)> {
        let mut out = std::mem::take(&mut self.docs.effects);
        if let (Some(key), false) = (self.docs.addressed, main == CacheEffect::None) {
            out.push((key, main));
        }
        out
    }

    /// The options a load builds with: the session's faces and profiles.
    pub fn load_options(&self, font: Option<Vec<u8>>, cmyk: Option<Vec<u8>>) -> CanvasOptions {
        CanvasOptions {
            fonts: font.map(|b| vec![b]).unwrap_or_default(),
            font_registry: self.font_registry.clone(),
            scene_font_registry: self.scene_font_registry.clone(),
            cmyk_icc_profile: cmyk,
            color_profiles: self.color_profiles.clone(),
            asset_source: self.host.asset_source.clone(),
            for_output: self.host.for_output,
        }
    }

    /// A new document's id: `doc-<seq>`, kept apart from an open one a
    /// host gave the same sequence number.
    fn new_doc_id(&self, seq: u64) -> String {
        let id = format!("doc-{seq}");
        (1..)
            .map(|n| match n {
                1 => id.clone(),
                n => format!("{id}.{n}"),
            })
            .find(|candidate| self.document_key(candidate).is_none())
            .unwrap_or(id)
    }

    /// `LoadDocument` and the binary load: parse `bytes` (progressively
    /// with `first_pages`, engine ADR 1314) and install the document as
    /// `open` says.
    pub(super) fn load_document(
        &mut self,
        seq: u64,
        bytes: &[u8],
        fonts: (Option<Vec<u8>>, Option<Vec<u8>>),
        first_pages: Option<&[u32]>,
        open: OpenMode,
    ) -> WorkerToMainKind {
        let opts = self.load_options(fonts.0, fonts.1);
        let doc_id = self.new_doc_id(seq);
        let loaded = match first_pages {
            Some(first) => {
                let first: Vec<usize> = first.iter().map(|&i| i as usize).collect();
                CanvasModel::load_progressive(doc_id, bytes, opts, &first)
            }
            None => CanvasModel::load(doc_id, bytes, opts),
        };
        match loaded {
            Ok(model) => self.install(model, open),
            Err(error) => WorkerToMainKind::LoadFailed { error },
        }
    }

    /// The binary load (`loadDocumentDirect`): [`Self::load_document`] on
    /// the bytes as they came, without the JSON channel. `doc` names the
    /// document a replacing load replaces. Answers the `documentLoaded` /
    /// `loadFailed` envelope.
    pub fn load_document_bytes(
        &mut self,
        seq: u64,
        bytes: &[u8],
        fonts: (Option<Vec<u8>>, Option<Vec<u8>>),
        first_pages: Option<&[u32]>,
        doc: Option<&str>,
        open: OpenMode,
    ) -> (WorkerToMain, CacheEffect) {
        let doc = match open {
            OpenMode::Replace => doc,
            OpenMode::Add => None,
        };
        self.door(seq, doc, |core| {
            let kind = core.load_document(seq, bytes, fonts, first_pages, open);
            (Self::envelope(seq, kind), CacheEffect::ClearAll)
        })
    }

    /// `NewBlankDocument`: an engine-minted package, installed as a load is.
    pub(super) fn new_blank_document(
        &mut self,
        seq: u64,
        size: (f32, f32),
        (pages, facing): (u32, bool),
        setup: &paged_canvas::blank::PageSetup,
        font: Option<Vec<u8>>,
        open: OpenMode,
    ) -> WorkerToMainKind {
        if let Some(message) = setup.problem() {
            return WorkerToMainKind::LoadFailed {
                error: paged_canvas::channel::LoadError::Parse(message),
            };
        }
        let opts = self.load_options(font, None);
        let doc_id = self.new_doc_id(seq);
        let layout = (pages.clamp(1, 999), facing);
        match CanvasModel::new_document(doc_id, size, layout, setup, opts) {
            Ok(model) => self.install(model, open),
            Err(error) => WorkerToMainKind::LoadFailed { error },
        }
    }

    /// Install a freshly loaded `model` under the session's settings: in
    /// place of the mounted document (`Replace`; its history, sessions and
    /// pictures go with it), or beside the open ones (`Add`, or nothing to
    /// replace; active when none is). The new document is left mounted, so
    /// the reply names it. Answers its handle.
    pub(super) fn install(&mut self, mut model: CanvasModel, open: OpenMode) -> WorkerToMainKind {
        model.set_snap_settings(self.snap_settings);
        // v81 — a build option the session holds rebuilds the fresh document
        // under it; a build that fails under it keeps the load's.
        let _ = model.set_view_settings(self.view_settings.clone());
        model.set_session_policy(self.session_policy.clone());
        if let Some(depth) = self.history_depth {
            model.set_history_depth(depth);
        }
        let handle = model.handle();
        let key = self.docs.mint_key();
        let slot = DocSlot::new(key, model.doc_id().to_string());
        match (open, self.docs.mounted.and_then(|k| self.slot_at(k))) {
            (OpenMode::Replace, Some(i)) => {
                let old = self.docs.slots[i].key;
                // The replaced document's sessions hold a build of it.
                self.export_sessions.clear();
                self.script_sessions.clear();
                self.model = None;
                self.docs.slots[i] = slot;
                self.forget(old);
                if self.docs.active == Some(old) {
                    self.docs.active = Some(key);
                }
            }
            _ => {
                self.unmount();
                self.docs.slots.push(slot);
                self.docs.active.get_or_insert(key);
            }
        }
        self.model = Some(model);
        self.docs.mounted = Some(key);
        paged_canvas::set_decoded_image_owner(key);
        WorkerToMainKind::DocumentLoaded(handle)
    }

    /// A document that went: its decoded pictures and its page scenes.
    fn forget(&mut self, key: u32) {
        paged_canvas::evict_decoded_images_of(key);
        self.docs.effects.push((key, CacheEffect::ClearAll));
    }

    /// Close the mounted document: its model, history, sessions, faces,
    /// pictures and scenes go. Answers its id.
    pub(super) fn close_mounted(&mut self) -> Option<String> {
        let key = self.docs.mounted.take()?;
        let i = self.slot_at(key)?;
        self.model = None;
        self.export_sessions.clear();
        self.script_sessions.clear();
        let slot = self.docs.slots.remove(i);
        self.forget(key);
        if self.docs.active == Some(key) {
            self.docs.active = None;
        }
        Some(slot.doc_id)
    }

    /// `CloseDocument` (the document is mounted by its routing).
    pub(super) fn close_document(&mut self) -> WorkerToMainKind {
        match self.close_mounted() {
            Some(doc) => WorkerToMainKind::DocumentClosed {
                doc,
                active: self.active_document().map(str::to_string),
            },
            None => WorkerToMainKind::MutationFailed {
                error: WorkerError::NoDocument,
            },
        }
    }

    /// `ActivateDocument` (the document is mounted by its routing).
    pub(super) fn activate_document(&mut self) -> WorkerToMainKind {
        match (self.docs.mounted, self.mounted_doc_id()) {
            (Some(key), Some(doc)) => {
                self.docs.active = Some(key);
                WorkerToMainKind::DocumentActivated { doc }
            }
            _ => WorkerToMainKind::MutationFailed {
                error: WorkerError::NoDocument,
            },
        }
    }

    /// `RequestDocuments`.
    pub(super) fn documents(&self) -> WorkerToMainKind {
        let docs = self
            .docs
            .slots
            .iter()
            .filter_map(|s| {
                let model = match self.docs.mounted == Some(s.key) {
                    true => self.model.as_ref(),
                    false => s.model.as_ref(),
                }?;
                Some(DocumentEntry {
                    doc_id: s.doc_id.clone(),
                    page_count: model.page_count() as u32,
                    revision: model.document_revision(),
                    provisional: model.is_provisional(),
                })
            })
            .collect();
        WorkerToMainKind::Documents {
            docs,
            active: self.active_document().map(str::to_string),
        }
    }

    /// Run `f` on every open document in turn, mounted, and mount again
    /// what was. Answers each document's key and result, in table order.
    pub(super) fn each_document<R>(&mut self, mut f: impl FnMut(&mut Self) -> R) -> Vec<(u32, R)> {
        let before = self.docs.mounted;
        let keys: Vec<u32> = self.docs.slots.iter().map(|s| s.key).collect();
        let out = keys
            .into_iter()
            .map(|key| {
                self.mount(Some(key));
                (key, f(self))
            })
            .collect();
        self.mount(before);
        out
    }
}

impl DocSlot {
    fn new(key: u32, doc_id: String) -> Self {
        Self {
            key,
            doc_id,
            model: None,
            export_sessions: Default::default(),
            script_sessions: Default::default(),
            faces: Vec::new(),
            scene_faces: Vec::new(),
        }
    }
}

/// The answer to a message for a document that is not open.
pub(super) fn unknown_document(seq: u64, doc: String) -> WorkerToMain {
    WorkerToMain {
        seq: Some(seq),
        protocol: PROTOCOL_VERSION,
        doc: Some(doc.clone()),
        kind: WorkerToMainKind::MutationFailed {
            error: WorkerError::UnknownDocument { doc },
        },
    }
}
