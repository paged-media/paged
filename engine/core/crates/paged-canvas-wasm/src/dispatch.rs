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

//! Target-agnostic worker dispatch core.
//!
//! The wasm-bindgen surface in `lib.rs` is a thin shell over this
//! module: it owns the `js_sys::Date` clock, console logging, and the
//! GPU presenter / scene cache, and forwards every parsed message here.
//! Everything that is *pure over `paged-canvas` types* — the
//! parse → dispatch → serialise envelope handling, the per-kind arms,
//! `story_id_for_mutation`, the page-table diff, and the export-session
//! bookkeeping — lives here so it compiles on every target and is
//! exercised by `cargo test` (see `tests/it/dispatch.rs`).
//!
//! Behaviour is byte-identical to the pre-extraction wasm shell: the
//! wire replies these functions produce are the exact `WorkerToMain`
//! envelopes the old inline `dispatch` produced. The two seams the
//! shell still owns — timing and the GPU scene cache — are abstracted
//! out as a [`Clock`] closure and a returned [`CacheEffect`], neither
//! of which changes a single serialised field.

use paged_canvas::{
    channel::{FontScope, LayoutCacheStats},
    push_color_profile, push_font_entry, CanvasModel, CanvasOptions, ColorProfileEntry, FontEntry,
    MainToWorker, MainToWorkerKind, PageId, WorkerError, WorkerToMain, WorkerToMainKind,
    PROTOCOL_VERSION,
};

/// Wall-clock source for the `rebuild_ms` instrumentation. On wasm this
/// is `js_sys::Date::now`; native tests pass a deterministic stub. The
/// unit is milliseconds — same as `Date.now()` — so the arithmetic in
/// the dispatch arms is unchanged.
pub type Clock<'a> = dyn Fn() -> f64 + 'a;

/// Map the script crate's typed budget-exhaustion kind onto the wire
/// enum (B-09 / W-08). The two enums are deliberately mirrored — the
/// wire type lives in `paged-canvas` so the channel carries no
/// dependency on `paged-script` (which depends on `paged-canvas`).
fn map_budget_kind(
    kind: paged_script::ScriptBudgetKind,
) -> paged_canvas::channel::ScriptBudgetKind {
    use paged_canvas::channel::ScriptBudgetKind as Wire;
    use paged_script::ScriptBudgetKind as Src;
    match kind {
        Src::Iterations => Wire::Iterations,
        Src::Recursion => Wire::Recursion,
        Src::StackSize => Wire::StackSize,
        Src::WallClock => Wire::WallClock,
    }
}

/// What the GPU scene cache must do as a result of a dispatch. The
/// scene cache is `#[cfg(feature = "gpu")]`-gated and lives in the wasm
/// shell, so the cfg-agnostic dispatch can't touch it directly. Instead
/// it computes the *intent* here (using the model it already owns) and
/// returns it; the shell applies it. On a non-gpu build the shell
/// simply ignores the effect.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CacheEffect {
    /// Nothing to invalidate (read-only query, handshake, failed op).
    None,
    /// Drop every cached page scene (load, gesture, or a story with no
    /// on-page frames where per-page invalidation can't be scoped).
    ClearAll,
    /// Drop only the named page indices' cached scenes.
    InvalidatePages(Vec<usize>),
}

/// v71 — how many scripts may wait on the host at once (a host that never
/// answers leaks no more than this many Boa contexts).
pub const MAX_SCRIPT_SESSIONS: usize = 8;

/// Target-agnostic worker state holder. Mirrors the non-GPU fields of
/// the wasm `CanvasWorker`; the shell composes one of these alongside
/// its presenter + scene cache.
pub struct WorkerCore {
    pub model: Option<CanvasModel>,
    /// Faces registered with `RegisterFont`; they survive loads, so a
    /// suite preloads its faces once per worker.
    pub font_registry: Vec<FontEntry>,
    /// v70 — faces registered with `scope: "sceneLayer"` (scene-layer
    /// text only), kept like `font_registry` to seed every later load.
    pub scene_font_registry: Vec<FontEntry>,
    /// Named ICC profiles registered via `RegisterColorProfile`. Same
    /// lifecycle as the font registry: survives across loads.
    pub color_profiles: Vec<ColorProfileEntry>,
    /// In-flight PDF export sessions by their `ExportPdfBegun` id; a
    /// `LoadDocument` clears them (they own the previous scene's build).
    pub export_sessions: std::collections::HashMap<u32, paged_canvas::export::CanvasExportSession>,
    /// Monotone id source for export sessions.
    pub next_export_session: u32,
    /// v67 — the session's snapping preferences. Kept here as well as on
    /// the model so they survive `LoadDocument` / `NewBlankDocument`.
    pub snap_settings: paged_canvas::snap_point::SnapSettings,
    /// v77 — the screen's view settings (editor ADR 287); they survive
    /// document loads like the snap settings.
    pub view_settings: paged_canvas::view::ViewSettings,
    /// v75 — the session's role and overrides; like the snap settings it
    /// survives document loads (engine ADR 1000).
    pub session_policy: paged_template::SessionPolicy,
    /// v71 — scripts suspended on the host bridge (between their
    /// `RequestHostObjects` and the host's `HostObjectsResult`), by
    /// session id. Several may wait at once: the editor runs read-only
    /// helper scripts (`paged.stories()` for thread lines) whenever the
    /// document changes, and the host's own commit for a waiting script IS
    /// such a change. A document load drops them all; past
    /// [`MAX_SCRIPT_SESSIONS`] the oldest is abandoned.
    pub script_sessions: std::collections::BTreeMap<u32, paged_script::ScriptSession>,
    /// Monotone id source for script sessions.
    pub next_script_session: u32,
    /// v77 (engine ADR 1030) — the history depth a host set
    /// (`SetHistoryDepth`); like the snap settings it survives loads.
    pub history_depth: Option<usize>,
    /// The embedder's data door (core ADR 1014, amendment 2): when set,
    /// every message is dispatched inside `paged_script::with_data`, so a
    /// script's `paged.data.*` — in its first run and in every resumption
    /// after a host-objects round — reads through it. `None` leaves the
    /// interpreter's own refusal ("no data is attached").
    pub script_data: Option<Box<dyn paged_script::ScriptData>>,
    /// The bytes [`Self::handle_message_detached`] took out of its last
    /// reply, until [`Self::take_detached_bytes`] hands them on. One slot:
    /// the next detached reply replaces what was not taken.
    pub detached_bytes: Option<Vec<u8>>,
    /// A native host's source of linked files and faces (engine ADR 1330),
    /// every later load builds with; the editor's worker sets none.
    pub asset_source: Option<std::sync::Arc<dyn paged_canvas::AssetSource>>,
}

impl Default for WorkerCore {
    fn default() -> Self {
        Self::new()
    }
}

/// One row of [`page_table`], the page grid the editor mirrors: a page's
/// id, size and (engine ADR 1011) canvas origin, pt; a change in any is a
/// `page_structure_changed`, diffed across undo and redo too.
pub type PageRow = (PageId, (f32, f32), (f32, f32));

pub fn page_table(model: &CanvasModel) -> Vec<PageRow> {
    model
        .built()
        .pages
        .iter()
        .map(|p| (p.id.clone(), (p.width_pt, p.height_pt), p.canvas_origin))
        .collect()
}

/// The sizes and canvas origins of a page table, in its order.
type PageGrid = (Vec<(f32, f32)>, Vec<(f32, f32)>);

fn page_grid(table: Vec<PageRow>) -> PageGrid {
    table
        .into_iter()
        .map(|(_, size, origin)| (size, origin))
        .unzip()
}

/// Pluck the story id out of a `Mutation` so the caller can scope GPU
/// cache invalidation. Variants without a story id (frame moves, page
/// inserts) return `None`; the caller falls back to a full cache clear.
pub fn story_id_for_mutation(m: &paged_canvas::channel::Mutation) -> Option<String> {
    use paged_canvas::channel::Mutation as M;
    match m {
        M::InsertText { story_id, .. } => Some(story_id.clone()),
        M::DeleteRange { story_id, .. } => Some(story_id.clone()),
        M::ApplyStyle { story_id, .. } => Some(story_id.clone()),
        M::InsertField { story_id, .. } => Some(story_id.clone()),
        _ => None,
    }
}

/// Map an affected-story id to a `CacheEffect`. `None` story id (frame
/// move, page insert) or a story with no on-page frames (overflowed
/// chain) clears the whole cache; otherwise we invalidate just the
/// pages the story touches. Matches the gpu arms in the old shell.
fn cache_effect_for_story(model: &CanvasModel, story_id: Option<&str>) -> CacheEffect {
    // ADR 027 §7 — after a text edit the model knows the pages
    // whose display lists changed (the edited story's re-laid pages, and
    // any other story or master it moved); re-encode exactly those.
    if story_id.is_some() {
        if let Some(dirty) = model.narrowed_dirty_pages() {
            return CacheEffect::InvalidatePages(dirty.to_vec());
        }
    }
    match story_id {
        Some(sid) => {
            let dirty = model.page_indices_for_story(sid);
            if dirty.is_empty() {
                CacheEffect::ClearAll
            } else {
                CacheEffect::InvalidatePages(dirty)
            }
        }
        None => CacheEffect::ClearAll,
    }
}

/// Run a scene-layer change (submit or clear) for `element_id` and scope
/// the GPU cache effect to the pages that drew the frame's layer before
/// the change or draw it after: a layer is the frame's own content, so no
/// other page's display list moves. The whole cache goes only when the
/// page list itself changed (a pending relayout the rebuild picked up).
/// Nothing re-encodes for a frame that draws nowhere. Returns whether the
/// change applied.
fn scene_layer_change(
    model: &mut CanvasModel,
    element_id: &str,
    change: impl FnOnce(&mut CanvasModel) -> Result<(), paged_canvas::channel::LoadError>,
) -> (bool, CacheEffect) {
    let pages_before = page_table(model);
    let mut pages = model.pages_showing_scene_layer(element_id);
    if change(model).is_err() {
        return (false, CacheEffect::None);
    }
    if page_table(model) != pages_before {
        return (true, CacheEffect::ClearAll);
    }
    for p in model.pages_showing_scene_layer(element_id) {
        if !pages.contains(&p) {
            pages.push(p);
        }
    }
    pages.sort_unstable();
    let effect = if pages.is_empty() {
        CacheEffect::None
    } else {
        CacheEffect::InvalidatePages(pages)
    };
    (true, effect)
}

/// v65 — what a font registry change re-laid out, for the
/// `fontRegistered` / `fontRegistryCleared` replies.
#[derive(Default)]
struct FontChangeReport {
    page_ids: Vec<PageId>,
    page_structure_changed: bool,
    page_sizes_pt: Option<Vec<(f32, f32)>>,
    page_origins_pt: Option<Vec<(f32, f32)>>,
}

/// Run a registry change on the live model and report the pages it
/// changed, with the GPU cache effect: only those pages re-encode, unless
/// the page list itself moved (a growing story gained or lost pages) or the
/// relayout failed, which drop the whole cache.
fn font_change_report(
    model: &mut CanvasModel,
    change: impl FnOnce(&mut CanvasModel) -> Result<Vec<String>, paged_canvas::channel::LoadError>,
) -> (FontChangeReport, CacheEffect) {
    let pages_before = page_table(model);
    match change(model) {
        Ok(affected) if affected.is_empty() => (FontChangeReport::default(), CacheEffect::None),
        Ok(_) => {
            let pages_after = page_table(model);
            let page_structure_changed = pages_before != pages_after;
            let effect = match model.narrowed_dirty_pages() {
                Some(dirty) if !page_structure_changed => {
                    CacheEffect::InvalidatePages(dirty.to_vec())
                }
                _ => CacheEffect::ClearAll,
            };
            let (page_sizes_pt, page_origins_pt) = match page_structure_changed {
                true => {
                    let (sizes, origins) = page_grid(pages_after);
                    (Some(sizes), Some(origins))
                }
                false => (None, None),
            };
            let report = FontChangeReport {
                page_ids: model.dirty_page_ids(),
                page_structure_changed,
                page_sizes_pt,
                page_origins_pt,
            };
            (report, effect)
        }
        // The registry took the change; a failed relayout leaves the
        // previous build standing, so report every page.
        Err(_) => (
            FontChangeReport {
                page_ids: model.built().pages.iter().map(|p| p.id.clone()).collect(),
                ..FontChangeReport::default()
            },
            CacheEffect::ClearAll,
        ),
    }
}

impl WorkerCore {
    pub fn new() -> Self {
        Self {
            model: None,
            font_registry: Vec::new(),
            scene_font_registry: Vec::new(),
            color_profiles: Vec::new(),
            export_sessions: std::collections::HashMap::new(),
            next_export_session: 1,
            snap_settings: Default::default(),
            view_settings: Default::default(),
            session_policy: Default::default(),
            script_sessions: std::collections::BTreeMap::new(),
            next_script_session: 1,
            history_depth: None,
            script_data: None,
            detached_bytes: None,
            asset_source: None,
        }
    }

    /// Install (or, with `None`, remove) the data door script runs read.
    pub fn set_script_data(&mut self, data: Option<Box<dyn paged_script::ScriptData>>) {
        self.script_data = data;
    }

    /// Parse one main-thread message and dispatch it. Returns the JSON
    /// string the JS side posts back, plus the GPU cache effect the
    /// shell applies. The malformed-message seq-salvage path lives here
    /// so the wire-robustness behaviour is testable natively.
    pub fn handle_message(&mut self, input: &str, clock: &Clock<'_>) -> (String, CacheEffect) {
        let msg: MainToWorker = match serde_json::from_str(input) {
            Ok(m) => m,
            Err(e) => {
                // Salvage the seq so the caller's pending promise
                // RESOLVES (as a failure) instead of hanging — the
                // client correlates replies by seq, and a seq-less
                // warning leaves `mutate()` waiting forever.
                let seq = serde_json::from_str::<serde_json::Value>(input)
                    .ok()
                    .and_then(|v| v.get("seq").and_then(|s| s.as_u64()));
                let err = WorkerToMain {
                    seq,
                    protocol: PROTOCOL_VERSION,
                    kind: match seq {
                        Some(_) => WorkerToMainKind::MutationFailed {
                            error: WorkerError::NotImplemented {
                                what: format!("malformed message: {e}"),
                            },
                        },
                        None => WorkerToMainKind::Warning {
                            kind: "protocol".into(),
                            details: format!("malformed message: {e}"),
                        },
                    },
                };
                return (
                    serde_json::to_string(&err).unwrap_or_default(),
                    CacheEffect::None,
                );
            }
        };
        let (reply, effect) = match self.script_data.take() {
            // Taken out for the call so the door and the core are borrowed
            // apart, and put back after it.
            Some(mut data) => {
                let out = paged_script::with_data(data.as_mut(), || self.dispatch(msg, clock));
                self.script_data = Some(data);
                out
            }
            None => self.dispatch(msg, clock),
        };
        (serde_json::to_string(&reply).unwrap_or_default(), effect)
    }

    /// [`Self::handle_message`] for a caller that takes a reply's bytes as
    /// a byte buffer: an export (`pdfExported`, `idmlExported`,
    /// `pagedExported`, `swatchLibraryExported`) or a snapshot
    /// (`snapshotReady`) answers with its byte field EMPTY and a top-level
    /// `detached: { field, len }` naming the payload field and the byte
    /// count; the bytes wait in [`Self::take_detached_bytes`]. As a
    /// `number[]` a file costs several times its size in JSON text and can
    /// pass the host's string limit; this way the text stays a few hundred
    /// bytes. Every other reply is exactly `handle_message`'s.
    pub fn handle_message_detached(
        &mut self,
        input: &str,
        clock: &Clock<'_>,
    ) -> (String, CacheEffect) {
        let Ok(msg) = serde_json::from_str::<MainToWorker>(input) else {
            // The malformed-message answer has no bytes to detach.
            return self.handle_message(input, clock);
        };
        let (mut reply, effect) = match self.script_data.take() {
            Some(mut data) => {
                let out = paged_script::with_data(data.as_mut(), || self.dispatch(msg, clock));
                self.script_data = Some(data);
                out
            }
            None => self.dispatch(msg, clock),
        };
        let Some((field, bytes)) = detach_reply_bytes(&mut reply.kind) else {
            return (serde_json::to_string(&reply).unwrap_or_default(), effect);
        };
        let mut value = match serde_json::to_value(&reply) {
            Ok(serde_json::Value::Object(map)) => map,
            // Not reachable for an envelope; answer nothing rather than a
            // reply whose bytes would be lost.
            _ => return (String::new(), effect),
        };
        value.insert(
            "detached".into(),
            serde_json::json!({ "field": field, "len": bytes.len() }),
        );
        self.detached_bytes = Some(bytes);
        (serde_json::Value::Object(value).to_string(), effect)
    }

    /// The bytes of the last detached reply, once.
    pub fn take_detached_bytes(&mut self) -> Option<Vec<u8>> {
        self.detached_bytes.take()
    }

    /// Dispatch a parsed message to the right model call. Returns the
    /// reply envelope and the GPU cache effect.
    pub fn dispatch(
        &mut self,
        msg: MainToWorker,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        let (mut reply, effect) = self.dispatch_message(msg, clock);
        self.stamp_revision(&mut reply.kind);
        (reply, effect)
    }

    /// Engine ADR 1389 — every reply that answers a change of the document
    /// carries the document's id and its revision after it, filled here,
    /// in one place, from the model the change left.
    fn stamp_revision(&self, kind: &mut WorkerToMainKind) {
        let Some(model) = self.model.as_ref() else {
            return;
        };
        let (id, rev) = (model.doc_id(), model.document_revision());
        match kind {
            WorkerToMainKind::MutationApplied {
                doc_id, revision, ..
            }
            | WorkerToMainKind::UndoApplied {
                doc_id, revision, ..
            }
            | WorkerToMainKind::RedoApplied {
                doc_id, revision, ..
            }
            | WorkerToMainKind::GestureCommitted {
                doc_id, revision, ..
            } => {
                *doc_id = id.to_string();
                *revision = rev;
            }
            WorkerToMainKind::ScriptResult {
                doc_id, revision, ..
            } => {
                *doc_id = Some(id.to_string());
                *revision = Some(rev);
            }
            _ => {}
        }
    }

    fn dispatch_message(
        &mut self,
        msg: MainToWorker,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        let seq = Some(msg.seq);
        let msg_seq = msg.seq;
        let mut effect = CacheEffect::None;
        // Helper to wrap an early-return reply with no cache effect.
        macro_rules! reply {
            ($kind:expr) => {
                return (
                    WorkerToMain {
                        seq,
                        protocol: PROTOCOL_VERSION,
                        kind: $kind,
                    },
                    CacheEffect::None,
                )
            };
        }

        let kind = match msg.kind {
            MainToWorkerKind::Hello => WorkerToMainKind::Ready {
                protocol: PROTOCOL_VERSION,
            },
            MainToWorkerKind::LoadDocument {
                bytes,
                font,
                cmyk_icc_profile,
                first_pages,
            } => {
                let opts = CanvasOptions {
                    fonts: font.map(|b| vec![b.into_vec()]).unwrap_or_default(),
                    font_registry: self.font_registry.clone(),
                    scene_font_registry: self.scene_font_registry.clone(),
                    cmyk_icc_profile: cmyk_icc_profile.map(|b| b.into_vec()),
                    color_profiles: self.color_profiles.clone(),
                    asset_source: self.asset_source.clone(),
                };
                let doc_id = format!("doc-{}", msg.seq);
                // v84 (engine ADR 1314) — `firstPages` composes those
                // pages first; the rest comes with `ComposeNext`.
                let loaded = match &first_pages {
                    Some(first) => {
                        let first: Vec<usize> = first.iter().map(|&i| i as usize).collect();
                        CanvasModel::load_progressive(doc_id, bytes.as_slice(), opts, &first)
                    }
                    None => CanvasModel::load(doc_id, bytes.as_slice(), opts),
                };
                match loaded {
                    Ok(mut model) => {
                        model.set_snap_settings(self.snap_settings);
                        // v81 — a build option the session holds rebuilds
                        // the fresh document under it; a build that fails
                        // under it keeps the load's.
                        let _ = model.set_view_settings(self.view_settings);
                        model.set_session_policy(self.session_policy.clone());
                        if let Some(depth) = self.history_depth {
                            model.set_history_depth(depth);
                        }
                        let handle = model.handle();
                        self.model = Some(model);
                        // Engine ADR 1311 — the replaced document's
                        // decoded pictures go with it.
                        paged_canvas::clear_decoded_images();
                        self.script_sessions.clear();
                        // Export sessions hold a build of the PREVIOUS
                        // document — drop them.
                        self.export_sessions.clear();
                        // The per-page Vello scene cache was keyed to
                        // the previous model's BuiltPages.
                        effect = CacheEffect::ClearAll;
                        WorkerToMainKind::DocumentLoaded(handle)
                    }
                    Err(e) => WorkerToMainKind::LoadFailed { error: e },
                }
            }
            MainToWorkerKind::NewBlankDocument {
                width_pt,
                height_pt,
                font,
                pages,
                facing_pages,
            } => {
                // Same install+reply contract as LoadDocument; only the
                // source differs (an engine-minted blank package vs the
                // caller's bytes).
                let opts = CanvasOptions {
                    fonts: font.map(|b| vec![b.into_vec()]).unwrap_or_default(),
                    font_registry: self.font_registry.clone(),
                    scene_font_registry: self.scene_font_registry.clone(),
                    cmyk_icc_profile: None,
                    color_profiles: self.color_profiles.clone(),
                    asset_source: self.asset_source.clone(),
                };
                let doc_id = format!("doc-{}", msg.seq);
                // v81 (engine ADR 1307) — the page count and the spreads.
                let pages = pages.unwrap_or(1).clamp(1, 999);
                match CanvasModel::new_blank_layout(
                    doc_id,
                    width_pt,
                    height_pt,
                    pages,
                    facing_pages,
                    opts,
                ) {
                    Ok(mut model) => {
                        model.set_snap_settings(self.snap_settings);
                        // v81 — a build option the session holds rebuilds
                        // the fresh document under it; a build that fails
                        // under it keeps the load's.
                        let _ = model.set_view_settings(self.view_settings);
                        model.set_session_policy(self.session_policy.clone());
                        if let Some(depth) = self.history_depth {
                            model.set_history_depth(depth);
                        }
                        let handle = model.handle();
                        self.model = Some(model);
                        // Engine ADR 1311 — the replaced document's
                        // decoded pictures go with it.
                        paged_canvas::clear_decoded_images();
                        self.script_sessions.clear();
                        self.export_sessions.clear();
                        effect = CacheEffect::ClearAll;
                        WorkerToMainKind::DocumentLoaded(handle)
                    }
                    Err(e) => WorkerToMainKind::LoadFailed { error: e },
                }
            }
            MainToWorkerKind::Mutate(m) => {
                if self.model.is_none() {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                }
                // Capture the affected story id BEFORE applying the
                // mutation; the post-rebuild story_pages map is the
                // right authority for which pages the story touches, so
                // we read it after.
                let affected_story = story_id_for_mutation(&m);
                let t0 = clock();
                let model = self.model.as_mut().expect("checked above");
                // Engine ADR 1300 — refused whole while a gesture holds the
                // document, before the review clock or anything else moves.
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                // Engine ADR 1304 — a write with no key ends the run of
                // coalescing writes (`MutateCoalesced` puts its own back).
                model.end_coalesce(None);
                // Engine ADR 1040 — a tracked change carries the date of
                // the edit that made it: the shell's clock stamps it (the
                // engine reads none). A stub clock (0) stamps nothing.
                if t0 > 0.0 {
                    model.set_review_clock(Some(paged_canvas::review::iso_date(t0)));
                }
                match model.apply_mutation(&m) {
                    Ok(outcome) => {
                        // Invalidate only the pages that contain the
                        // affected story. Other pages keep their cached
                        // Vello scenes so `presentFrame` after this
                        // mutation skips a per-page scene rebuild.
                        effect = cache_effect_for_story(model, affected_story.as_deref());
                        let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                        stats.rebuild_ms = (clock() - t0) as f32;
                        // W1.24 (audit B18) — fold the model's internal
                        // op-apply / pages / paragraphs / rebuild-count
                        // breakdown onto the wire stats (additive, rides
                        // v35). `rebuild_ms` above stays the end-to-end
                        // measure; these add the finer split.
                        stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                        // page-list mutations carry the refreshed sizes
                        // so the editor can rebuild its page grid
                        // without a document reload.
                        let (page_sizes_pt, page_origins_pt) = match outcome.page_structure_changed
                        {
                            true => {
                                let (sizes, origins) = page_grid(page_table(model));
                                (Some(sizes), Some(origins))
                            }
                            false => (None, None),
                        };
                        WorkerToMainKind::MutationApplied {
                            client_seq: msg.seq,
                            applied_seq: outcome.applied_seq,
                            page_ids: outcome.page_ids,
                            cache_stats: stats,
                            // Engine ADR 1389 — filled by `stamp_revision`.
                            doc_id: String::new(),
                            revision: 0,
                            created_id: outcome.created_id,
                            page_structure_changed: outcome.page_structure_changed,
                            page_sizes_pt,
                            page_origins_pt,
                            // v38 (Wave 2, C-2 / S-05) — content-box reflow,
                            // populated by the model ONLY for a ResizeFrame
                            // (§8.5 resize-vs-transform: never for a
                            // MoveFrame / transform-only edit).
                            reflow: outcome.reflow,
                            // Perf-Batch — every id a batch minted, in
                            // mint order. Empty for a single mutation,
                            // whose one mint `created_id` names.
                            minted: outcome.minted,
                            // The pages it created, in creation order
                            // (pages are not elements, so `minted` never
                            // names one).
                            created_pages: outcome.created_pages,
                            // The page items it wrote, when the engine
                            // can name them all.
                            changed_ids: outcome.changed_ids,
                        }
                    }
                    Err(error) => WorkerToMainKind::MutationFailed { error },
                }
            }
            // v77 (engine ADR 1030) — name the step a write just made.
            MainToWorkerKind::LabelStep { applied_seq, label } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let labeled = paged_canvas::undo_label::UndoLabel::explicit(&label)
                    .is_some_and(|l| model.set_step_label(applied_seq, l));
                WorkerToMainKind::StepLabeled {
                    applied_seq,
                    labeled,
                }
            }
            MainToWorkerKind::RequestUndoLog { limit } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let log = model.undo_log(limit.map_or(usize::MAX, |l| l as usize));
                WorkerToMainKind::UndoLog {
                    undo: log.undo.into_iter().map(Into::into).collect(),
                    redo: log.redo.into_iter().map(Into::into).collect(),
                    undo_len: log.undo_len as u32,
                    redo_len: log.redo_len as u32,
                    depth: log.depth as u32,
                    evicted: log.evicted.min(u32::MAX as usize) as u32,
                }
            }
            MainToWorkerKind::SetHistoryDepth { depth } => {
                let depth = (depth as usize).clamp(1, paged_canvas::MAX_APPLIED_LOG);
                self.history_depth = Some(depth);
                if let Some(model) = self.model.as_mut() {
                    model.set_history_depth(depth);
                }
                WorkerToMainKind::HistoryDepthApplied {
                    depth: depth as u32,
                }
            }
            MainToWorkerKind::UndoTo { applied_seq } => {
                let (kind, e) = self.history_jump(applied_seq, false, clock);
                effect = e;
                kind
            }
            MainToWorkerKind::RestoreTo { applied_seq, label } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let t0 = clock();
                let pages_before = page_table(model);
                match model.restore_to(applied_seq, label.as_deref()) {
                    Ok(outcomes) => {
                        effect = CacheEffect::ClearAll;
                        let mut page_ids: Vec<PageId> = Vec::new();
                        for o in &outcomes {
                            for p in &o.page_ids {
                                if !page_ids.contains(p) {
                                    page_ids.push(p.clone());
                                }
                            }
                        }
                        let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                        stats.rebuild_ms = (clock() - t0) as f32;
                        stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                        let pages_after = page_table(model);
                        let page_structure_changed = pages_before != pages_after;
                        let (page_sizes_pt, page_origins_pt) = if page_structure_changed {
                            let (sizes, origins) = page_grid(pages_after);
                            (Some(sizes), Some(origins))
                        } else {
                            (None, None)
                        };
                        WorkerToMainKind::MutationApplied {
                            client_seq: msg.seq,
                            applied_seq: model.applied_log_back().map_or(0, |r| r.applied_seq),
                            page_ids,
                            cache_stats: stats,
                            // Engine ADR 1389 — filled by `stamp_revision`.
                            doc_id: String::new(),
                            revision: 0,
                            created_id: None,
                            minted: Vec::new(),
                            created_pages: Vec::new(),
                            changed_ids: None,
                            page_structure_changed,
                            page_sizes_pt,
                            page_origins_pt,
                            reflow: None,
                        }
                    }
                    Err(error) => WorkerToMainKind::MutationFailed { error },
                }
            }
            MainToWorkerKind::RedoTo { applied_seq } => {
                let (kind, e) = self.history_jump(applied_seq, true, clock);
                effect = e;
                kind
            }
            MainToWorkerKind::AmendMutation {
                applied_seq,
                mutation,
                label,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                let base = match model.check_amend(applied_seq) {
                    Ok(base) => base,
                    Err(error) => reply!(WorkerToMainKind::MutationFailed { error }),
                };
                let (reply, effect) = self.dispatch(
                    MainToWorker {
                        seq: msg_seq,
                        protocol: PROTOCOL_VERSION,
                        kind: MainToWorkerKind::Mutate(mutation),
                    },
                    clock,
                );
                if let WorkerToMainKind::MutationApplied { applied_seq, .. } = &reply.kind {
                    if let Some(model) = self.model.as_mut() {
                        model.fold_amend(base, *applied_seq);
                        if let Some(label) = label
                            .as_deref()
                            .and_then(paged_canvas::undo_label::UndoLabel::explicit)
                        {
                            model.set_step_label(*applied_seq, label);
                        }
                    }
                }
                return (reply, effect);
            }
            MainToWorkerKind::RequestPage { page_id, lod } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let Some(page) = model.page(&page_id) else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::UnknownPage { page_id },
                    });
                };
                WorkerToMainKind::DisplayListReady {
                    page_id: page.id.clone(),
                    lod,
                    commands: page.list.commands.len(),
                    layout_generation: page.layout_generation,
                    numbering_generation: page.numbering_generation,
                }
            }
            MainToWorkerKind::HitTest {
                page_id,
                doc_point,
                filter,
            } => {
                let result = self
                    .model
                    .as_ref()
                    .map(|m| m.hit_test_filtered(&page_id, doc_point, filter))
                    .unwrap_or_default();
                WorkerToMainKind::HitResult(result.into())
            }
            MainToWorkerKind::RequestSnapshot {
                page_id,
                target_width_px,
                dpi,
                hide_items,
                markers,
                only,
                clip,
                format,
                background,
                trim,
                quality,
                story,
            } => {
                // v84 (engine ADR 1314) — a page a progressive load has
                // not composed yet is composed for its snapshot.
                if let Some(model) = self.model.as_mut() {
                    if let Ok(true) = model.ensure_composed(&page_id) {
                        if let Some(i) = model.page_position(&page_id) {
                            effect = CacheEffect::InvalidatePages(vec![i]);
                        }
                    }
                }
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::SnapshotFailed {
                        error: paged_canvas::SnapshotError::UnknownPage { page_id },
                    });
                };
                // An explicit `dpi` (> 0) wins over `target_width_px`:
                // the fidelity suite drives DPI directly so the PNG
                // matches `pdftoppm -r <dpi>` at the dimension boundary.
                let res = paged_canvas::render_snapshot_request(
                    model,
                    &paged_canvas::SnapshotRequest {
                        page_id: &page_id,
                        target_width_px,
                        dpi,
                        hide: &hide_items,
                        only: &only,
                        clip,
                        format,
                        background,
                        markers,
                        trim,
                        quality,
                        story: story.as_ref(),
                    },
                );
                match res {
                    Ok(snap) => WorkerToMainKind::SnapshotReady(snap),
                    Err(error) => WorkerToMainKind::SnapshotFailed { error },
                }
            }
            MainToWorkerKind::SetSelection { selection } => {
                if let Some(model) = self.model.as_mut() {
                    model.current_selection = selection;
                    WorkerToMainKind::Stats(model.handle().stats)
                } else {
                    WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    }
                }
            }
            MainToWorkerKind::RequestSelectionGeometry { selection } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let rects = paged_canvas::selection_geometry(model.built(), &selection);
                WorkerToMainKind::SelectionGeometry { rects }
            }
            MainToWorkerKind::RequestCaretGeometry { selection } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let caret = paged_canvas::caret_geometry(model.built(), &selection);
                WorkerToMainKind::CaretGeometry { caret }
            }
            MainToWorkerKind::RequestCaretNav {
                story_id,
                offset,
                direction,
                cell,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let offset =
                    paged_canvas::caret_nav(model.built(), &story_id, &cell, offset, direction);
                WorkerToMainKind::CaretNavResult { offset }
            }
            MainToWorkerKind::RequestLineBounds {
                story_id,
                offset,
                cell,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let bounds = paged_canvas::line_bounds(model.built(), &story_id, &cell, offset);
                WorkerToMainKind::LineBoundsResult { bounds }
            }
            MainToWorkerKind::RequestWordBounds {
                story_id,
                offset,
                cell,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let bounds = model.word_bounds(&story_id, cell.as_ref(), offset);
                WorkerToMainKind::WordBoundsResult { bounds }
            }
            MainToWorkerKind::RequestParagraphBounds {
                story_id,
                offset,
                cell,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let bounds = model.paragraph_bounds(&story_id, cell.as_ref(), offset);
                WorkerToMainKind::ParagraphBoundsResult { bounds }
            }
            MainToWorkerKind::RequestStoryContent { story_id } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let content = model.story_content(&story_id);
                WorkerToMainKind::StoryContentResult { content }
            }
            MainToWorkerKind::ExportElements { element_ids } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                match model.export_elements(&element_ids) {
                    Ok((snippet, text, count)) => WorkerToMainKind::ElementsExported {
                        snippet: Some(snippet),
                        text,
                        count,
                        refused: None,
                    },
                    Err(why) => WorkerToMainKind::ElementsExported {
                        snippet: None,
                        text: String::new(),
                        count: 0,
                        refused: Some(why),
                    },
                }
            }
            // Engine ADR 1031 — SVG in and out; both read only.
            MainToWorkerKind::RequestSvgImport {
                page_id,
                bytes,
                options,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::SvgImportPlanned(
                    model.svg_import_plan(&page_id, &bytes.0, &options),
                )
            }
            MainToWorkerKind::RequestPsdLayersPlace {
                page_id,
                bytes,
                options,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::PsdLayersPlanned(
                    model.psd_layers_place_plan(&page_id, &bytes.0, &options),
                )
            }
            MainToWorkerKind::ExportSvg {
                page_id,
                element_ids,
                options,
            } => match self.model.as_ref() {
                None => WorkerToMainKind::ExportSvgFailed {
                    error: "no document".into(),
                },
                Some(model) => match model.export_svg(&page_id, &element_ids, &options) {
                    Ok((svg, report)) => WorkerToMainKind::SvgExported { svg, report },
                    Err(e) => WorkerToMainKind::ExportSvgFailed {
                        error: e.to_string(),
                    },
                },
            },
            MainToWorkerKind::RequestStyleProperties {
                collection,
                style_id,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let result = model.style_properties(collection, &style_id);
                WorkerToMainKind::StyleProperties { result }
            }
            MainToWorkerKind::Undo => {
                if self.model.is_none() {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                }
                let t0 = clock();
                let model = self.model.as_mut().expect("checked above");
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                // Diff the built page table across the undo so
                // page-mutation undos refresh the editor's page grid
                // (same contract as MutationApplied).
                let pages_before = page_table(model);
                match model.undo() {
                    Some(outcome) => {
                        effect =
                            cache_effect_for_story(model, outcome.affected_story_id.as_deref());
                        let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                        stats.rebuild_ms = (clock() - t0) as f32;
                        // W1.24 (audit B18) — fold the model's internal
                        // op-apply / pages / paragraphs / rebuild-count
                        // breakdown onto the wire stats (additive, rides
                        // v35). `rebuild_ms` above stays the end-to-end
                        // measure; these add the finer split.
                        stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                        let pages_after = page_table(model);
                        let page_structure_changed = pages_before != pages_after;
                        let grid = page_structure_changed.then(|| page_grid(pages_after));
                        WorkerToMainKind::UndoApplied {
                            undone_seq: outcome.undone_seq,
                            applied_seq: outcome.applied_seq,
                            page_ids: outcome.page_ids,
                            cache_stats: stats,
                            // Engine ADR 1389 — filled by `stamp_revision`.
                            doc_id: String::new(),
                            revision: 0,
                            steps: None,
                            page_structure_changed,
                            page_sizes_pt: grid.as_ref().map(|g| g.0.clone()),
                            page_origins_pt: grid.map(|g| g.1),
                        }
                    }
                    None => WorkerToMainKind::MutationFailed {
                        error: WorkerError::NotImplemented {
                            what: "undo log empty".into(),
                        },
                    },
                }
            }
            MainToWorkerKind::RegisterFont {
                family,
                style,
                bytes,
                scope,
            } => {
                let entry = FontEntry {
                    family: family.clone(),
                    style,
                    bytes: bytes.into_vec().into(),
                };
                // The worker copy seeds future loads; the LIVE model gets
                // the face too and re-lays out the stories it changes (it
                // used to be ignored until the next load).
                let report = match self.model.as_mut() {
                    Some(model) => {
                        let (report, e) = font_change_report(model, |m| {
                            m.register_font_scoped(entry.clone(), scope)
                        });
                        effect = e;
                        report
                    }
                    None => FontChangeReport::default(),
                };
                match scope {
                    FontScope::Document => push_font_entry(&mut self.font_registry, entry),
                    FontScope::SceneLayer => push_font_entry(&mut self.scene_font_registry, entry),
                };
                WorkerToMainKind::FontRegistered {
                    family,
                    page_ids: report.page_ids,
                    page_structure_changed: report.page_structure_changed,
                    page_sizes_pt: report.page_sizes_pt,
                    page_origins_pt: report.page_origins_pt,
                }
            }
            MainToWorkerKind::ClearFontRegistry(payload) => {
                let scope = payload.unwrap_or_default().scope;
                match scope {
                    FontScope::Document => self.font_registry.clear(),
                    FontScope::SceneLayer => self.scene_font_registry.clear(),
                }
                let report = match self.model.as_mut() {
                    Some(model) => {
                        let (report, e) =
                            font_change_report(model, |m| m.clear_font_registry_scoped(scope));
                        effect = e;
                        report
                    }
                    None => FontChangeReport::default(),
                };
                WorkerToMainKind::FontRegistryCleared {
                    page_ids: report.page_ids,
                    page_structure_changed: report.page_structure_changed,
                    page_sizes_pt: report.page_sizes_pt,
                    page_origins_pt: report.page_origins_pt,
                }
            }
            MainToWorkerKind::RegisterColorProfile { name, bytes } => {
                let bytes = bytes.into_vec();
                push_color_profile(&mut self.color_profiles, name.clone(), bytes.clone());
                // Keep the LIVE model's registry in sync so a profile
                // registered after load is immediately resolvable by
                // SetColorSettings (the worker copy seeds future loads).
                if let Some(model) = self.model.as_mut() {
                    model.register_color_profile(name.clone(), bytes);
                }
                WorkerToMainKind::ColorProfileRegistered { name }
            }
            MainToWorkerKind::SetElementSelection { ids, mode } => {
                if let Some(model) = self.model.as_mut() {
                    model.element_selection.apply_mode(&ids, mode);
                    WorkerToMainKind::ElementSelectionApplied {
                        ids: model.element_selection.ids.clone(),
                    }
                } else {
                    WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    }
                }
            }
            MainToWorkerKind::RequestMarqueeHits {
                page_id,
                rect,
                mode,
                scope,
            } => {
                let ids = self
                    .model
                    .as_ref()
                    .map(|m| {
                        m.marquee_hits_with(
                            &page_id,
                            rect,
                            mode.unwrap_or_default(),
                            scope.as_ref(),
                        )
                    })
                    .unwrap_or_default();
                WorkerToMainKind::MarqueeHits { ids }
            }
            MainToWorkerKind::RequestElementGeometry { ids } => {
                let items = self
                    .model
                    .as_ref()
                    .map(|m| m.element_geometry(&ids))
                    .unwrap_or_default();
                WorkerToMainKind::ElementGeometry { items }
            }
            MainToWorkerKind::RequestGroupLeaves { group_id } => {
                let ids = self
                    .model
                    .as_ref()
                    .map(|m| m.group_leaves(&group_id))
                    .unwrap_or_default();
                WorkerToMainKind::GroupLeaves { ids }
            }
            MainToWorkerKind::RequestPathAnchors { id } => {
                let result = self.model.as_ref().and_then(|m| m.path_anchors(&id));
                WorkerToMainKind::PathAnchors { result }
            }
            MainToWorkerKind::RequestTextOutlines { id } => {
                let result = self.model.as_ref().and_then(|m| m.text_outlines(&id));
                WorkerToMainKind::TextOutlines { result }
            }
            MainToWorkerKind::RequestSnapPoint { query } => {
                let result = match self.model.as_mut() {
                    Some(m) => m.snap_point(&query),
                    None => paged_canvas::snap_point::SnapPointResult {
                        point: query.point,
                        snapped: false,
                        point_target: None,
                        x_target: None,
                        y_target: None,
                        segment_target: None,
                        angle_target: None,
                        lines: Vec::new(),
                        tolerance_pt: 0.0,
                    },
                };
                WorkerToMainKind::SnapPoint { result }
            }
            MainToWorkerKind::SetTemplateFields { values } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                match model.lower_template_fields(&values) {
                    // Applied as the mutation it lowers to, so the reply and
                    // the repaint are a mutation's.
                    Ok(mutation) => {
                        return self.dispatch(
                            MainToWorker {
                                seq: msg_seq,
                                protocol: PROTOCOL_VERSION,
                                kind: MainToWorkerKind::Mutate(mutation),
                            },
                            clock,
                        );
                    }
                    Err(problems) => WorkerToMainKind::TemplateFieldsRefused { problems },
                }
            }
            MainToWorkerKind::RequestFindText { spec } => match self.model.as_ref() {
                Some(m) => match m.find_text(&spec) {
                    Ok(hits) => WorkerToMainKind::FoundText { hits, error: None },
                    Err(e) => WorkerToMainKind::FoundText {
                        hits: Vec::new(),
                        error: Some(e),
                    },
                },
                None => WorkerToMainKind::FoundText {
                    hits: Vec::new(),
                    error: Some("no document".to_string()),
                },
            },
            MainToWorkerKind::RequestDerivedTemplateFields { options } => {
                WorkerToMainKind::DerivedTemplateFields {
                    derivation: self
                        .model
                        .as_ref()
                        .map(|m| m.derived_template_fields(options))
                        .unwrap_or_default(),
                }
            }
            MainToWorkerKind::OpenAsTemplate { options, only } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                match model.lower_open_as_template(options, only.as_deref()) {
                    Ok(mutation) => {
                        return self.dispatch(
                            MainToWorker {
                                seq: msg_seq,
                                protocol: PROTOCOL_VERSION,
                                kind: MainToWorkerKind::Mutate(mutation),
                            },
                            clock,
                        );
                    }
                    Err(problems) => WorkerToMainKind::TemplateFieldsRefused { problems },
                }
            }
            MainToWorkerKind::SetSessionPolicy { policy } => {
                self.session_policy = policy.clone();
                if let Some(m) = self.model.as_mut() {
                    m.set_session_policy(policy.clone());
                }
                WorkerToMainKind::SessionPolicyApplied { policy }
            }
            MainToWorkerKind::SetSnapSettings { settings } => {
                self.snap_settings = settings;
                if let Some(m) = self.model.as_mut() {
                    m.set_snap_settings(settings);
                }
                WorkerToMainKind::SnapSettingsApplied { settings }
            }
            MainToWorkerKind::SetViewSettings { settings } => {
                self.view_settings = settings;
                let mut rebuilt = false;
                if let Some(m) = self.model.as_mut() {
                    // v81 (engine ADR 1306) — a build option changed:
                    // every page was rebuilt, and every cached scene (the
                    // page edge is in it too) is stale.
                    match m.set_view_settings(settings) {
                        Ok(true) => {
                            rebuilt = true;
                            effect = CacheEffect::ClearAll;
                        }
                        Ok(false) => {}
                        Err(e) => reply!(WorkerToMainKind::MutationFailed {
                            error: WorkerError::NotImplemented {
                                what: format!("rebuild after SetViewSettings: {e}"),
                            },
                        }),
                    }
                }
                WorkerToMainKind::ViewSettingsApplied { settings, rebuilt }
            }
            // v81 (engine ADR 1306) — the hidden characters of the pages
            // in view.
            MainToWorkerKind::RequestHiddenCharacters { page_ids } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::HiddenCharacters {
                    pages: model.hidden_characters(&page_ids),
                    revision: model.document_revision(),
                }
            }
            // v81 (engine ADR 1306) — the text frames with a grid of their
            // own.
            MainToWorkerKind::RequestFrameBaselineGrids { page_ids } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::FrameBaselineGrids {
                    grids: model.frame_baseline_grids(&page_ids),
                    revision: model.document_revision(),
                }
            }
            MainToWorkerKind::RequestNearestPathPoint { id, point } => {
                let result = self
                    .model
                    .as_ref()
                    .and_then(|m| m.nearest_path_point(&id, point));
                WorkerToMainKind::NearestPathPoint { result }
            }
            MainToWorkerKind::RequestPlanarRegions { element_ids, point } => {
                // B-22 (v57) — pure READ. No document ⇒ an honest
                // `found: false` with a reason, never an empty face list
                // that reads as "these paths divide into nothing".
                let result = match self.model.as_ref() {
                    Some(m) => m.planar_regions(&element_ids, point),
                    None => paged_canvas::channel::PlanarRegionsResult {
                        found: false,
                        faces: Vec::new(),
                        input_count: 0,
                        complete: false,
                        reason: Some("no document loaded".to_string()),
                    },
                };
                WorkerToMainKind::PlanarRegions { result }
            }
            MainToWorkerKind::RequestLayers => {
                let items = self.model.as_ref().map(|m| m.layers()).unwrap_or_default();
                WorkerToMainKind::Layers { items }
            }
            MainToWorkerKind::RequestCollection { name } => {
                let items = self
                    .model
                    .as_ref()
                    .map(|m| m.collection(name))
                    .unwrap_or(serde_json::Value::Array(Vec::new()));
                WorkerToMainKind::CollectionReply { name, items }
            }
            MainToWorkerKind::RequestDocumentPlaceholders => {
                // v43 (D-01) — pure READ. No document ⇒ empty list
                // (same posture as RequestCollection).
                let items = self
                    .model
                    .as_ref()
                    .map(|m| m.document_placeholders())
                    .unwrap_or_default();
                WorkerToMainKind::DocumentPlaceholders { items }
            }
            MainToWorkerKind::RequestQuery { selector } => {
                // Object model (ADR 131) — pure READ. No document ⇒ empty
                // list (same posture as RequestCollection); a selector that
                // does not parse answers with the error, never a panic.
                match self.model.as_ref().map(|m| m.query(&selector)) {
                    None => WorkerToMainKind::QueryResult {
                        addresses: Vec::new(),
                        error: None,
                    },
                    Some(Ok(found)) => WorkerToMainKind::QueryResult {
                        addresses: found.iter().map(ToString::to_string).collect(),
                        error: None,
                    },
                    Some(Err(e)) => WorkerToMainKind::QueryResult {
                        addresses: Vec::new(),
                        error: Some(e),
                    },
                }
            }
            MainToWorkerKind::RequestGet { address, path } => {
                // Object model (ADR 132) — pure READ, the twin of `Set`.
                let read = match self.model.as_ref() {
                    None => Err(paged_canvas::ReadError::NoDocument),
                    Some(m) => m.read_property(&address, &path),
                };
                let (value, error, code, mixed) = match read {
                    Ok(v) => (Some(v), None, None, false),
                    // Mixed is an answer, not a refusal.
                    Err(paged_canvas::ReadError::Mixed) => (None, None, None, true),
                    Err(e) => (None, Some(e.to_string()), Some(e.code().to_string()), false),
                };
                WorkerToMainKind::PropertyValue {
                    address,
                    path,
                    value,
                    error,
                    code,
                    mixed,
                }
            }
            MainToWorkerKind::RequestFrameChain { story_id } => {
                // v38 (Wave 2, C-2 / S-05) — pure READ. No document ⇒
                // empty chain (same posture as RequestCollection).
                let links = self
                    .model
                    .as_ref()
                    .map(|m| m.frame_chain(&story_id))
                    .unwrap_or_default();
                WorkerToMainKind::FrameChainResult { links }
            }
            MainToWorkerKind::RequestPlacedAssetBytes { element_id } => {
                // v42 (C-5 / I-04) — pure READ. found:false when the
                // element isn't an image frame, the link doesn't resolve,
                // or the image hasn't rendered (no cache entry yet).
                match self
                    .model
                    .as_ref()
                    .and_then(|m| m.placed_asset_bytes(&element_id))
                {
                    Some((uri, width, height, bytes)) => WorkerToMainKind::PlacedAssetBytes {
                        element_id,
                        found: true,
                        uri,
                        width,
                        height,
                        encoded: paged_canvas::channel::ByteBuf(bytes),
                    },
                    None => WorkerToMainKind::PlacedAssetBytes {
                        element_id,
                        found: false,
                        uri: String::new(),
                        width: 0,
                        height: 0,
                        encoded: paged_canvas::channel::ByteBuf(Vec::new()),
                    },
                }
            }
            MainToWorkerKind::RequestFontFaceBytes { family, style } => {
                // v43 (W-06) — pure READ over the WORKER's font registry
                // (not the model's load-time copy: the worker list is the
                // superset — it persists across loads and includes faces
                // registered after LoadDocument). IDML packages carry no
                // font binaries, so registered faces are the only bytes
                // the engine can honestly serve.
                match paged_canvas::font_face_lookup(&self.font_registry, &family, style.as_deref())
                {
                    Some(entry) => WorkerToMainKind::FontFaceBytes {
                        found: true,
                        family: entry.family.clone(),
                        style: entry.style.clone(),
                        postscript_name: paged_canvas::font_postscript_name(&entry.bytes),
                        format: paged_canvas::sniff_font_format(&entry.bytes).to_string(),
                        bytes: paged_canvas::channel::ByteBuf(entry.bytes.to_vec()),
                    },
                    None => WorkerToMainKind::FontFaceBytes {
                        found: false,
                        family,
                        style,
                        postscript_name: None,
                        format: String::new(),
                        bytes: paged_canvas::channel::ByteBuf(Vec::new()),
                    },
                }
            }
            MainToWorkerKind::RequestMeasureText {
                family,
                style,
                text,
                size_pt,
            } => {
                // v38 (Wave 2, K-7 / S-13) — the wire round-trip for the
                // v37 `measureText` method. Reuse the inner
                // `CanvasModel::measure_text` (don't duplicate the shaping
                // logic). No document / unresolvable face ⇒ zero metrics;
                // measure_text itself already falls back to the default
                // registered face when the family is unknown.
                let metrics = self
                    .model
                    .as_ref()
                    .and_then(|m| m.measure_text(&family, style.as_deref(), &text, size_pt));
                let (advance, ascender, descender) = match metrics {
                    Some(m) => (m.advance, m.ascender, m.descender),
                    None => (0.0, 0.0, 0.0),
                };
                WorkerToMainKind::MeasureTextResult {
                    advance,
                    ascender,
                    descender,
                }
            }
            MainToWorkerKind::SubmitSceneLayer {
                element_id,
                layer,
                caller,
            } => {
                // v39 (C-1) — store the plugin scene layer + rebuild so the
                // next snapshot lowers it inside the frame. Re-encode only
                // the pages that drew the layer before or draw it now.
                let applied = match self.model.as_mut() {
                    Some(m) => {
                        // A rebuild failure must not poison the worker; the
                        // layer is stored and the next successful rebuild
                        // picks it up. Treat a build error as "not applied".
                        // C-34 — the caller-gated door. A foreign replace
                        // of another plugin's in-frame render is refused;
                        // `None` keeps the prior behaviour exactly.
                        let (ok, scoped) = scene_layer_change(m, &element_id, |m| {
                            m.set_scene_layer_as(caller.as_deref(), element_id.clone(), layer)
                        });
                        effect = scoped;
                        ok
                    }
                    None => false,
                };
                let font_fallbacks = self
                    .model
                    .as_ref()
                    .map(|m| m.scene_layer_font_fallbacks(&element_id))
                    .filter(|f| !f.is_empty());
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: None,
                    font_fallbacks,
                }
            }
            MainToWorkerKind::ClearSceneLayer { element_id } => {
                let applied = match self.model.as_mut() {
                    Some(m) => {
                        let (ok, scoped) = scene_layer_change(m, &element_id, |m| {
                            m.clear_scene_layer(&element_id)
                        });
                        effect = scoped;
                        ok
                    }
                    None => false,
                };
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: None,
                    font_fallbacks: None,
                }
            }
            MainToWorkerKind::SubmitPixelLayer { element_id, layer } => {
                // v50 (C-1 Stage B) — lower the pixel layer to a scene layer
                // (`set_pixel_layer` calls `into_scene_layer` for us) and
                // store it in the SAME registry SubmitSceneLayer uses, then
                // rebuild. Identical ack + ClearAll contract as
                // SubmitSceneLayer: the frame may sit on any page.
                let applied = match self.model.as_mut() {
                    Some(m) => m.set_pixel_layer(element_id.clone(), layer).is_ok(),
                    None => false,
                };
                if applied {
                    effect = CacheEffect::ClearAll;
                }
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: None,
                    font_fallbacks: None,
                }
            }
            MainToWorkerKind::ClearPixelLayer { element_id } => {
                let applied = match self.model.as_mut() {
                    Some(m) => m.clear_pixel_layer(&element_id).is_ok(),
                    None => false,
                };
                if applied {
                    effect = CacheEffect::ClearAll;
                }
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: None,
                    font_fallbacks: None,
                }
            }
            MainToWorkerKind::ClaimImageResource {
                image_id,
                levels,
                tile_size,
                base_width,
                base_height,
                revision,
            } => {
                // v44 (C-6) — register the claim + rebuild. A cold claim
                // emits ResourceTilesNeeded (carried additively on the ack);
                // the whole-image lane paints meanwhile. ClearAll: the
                // claimed frame may sit on any page.
                let (applied, needed) = match self.model.as_mut() {
                    Some(m) => {
                        let ok = m
                            .claim_image_resource(
                                image_id.clone(),
                                levels,
                                tile_size,
                                base_width,
                                base_height,
                                revision,
                            )
                            .is_ok();
                        let needed = if ok {
                            m.resource_tiles_needed()
                                .into_iter()
                                .map(Into::into)
                                .collect()
                        } else {
                            Vec::new()
                        };
                        (ok, needed)
                    }
                    None => (false, Vec::new()),
                };
                if applied {
                    effect = CacheEffect::ClearAll;
                }
                WorkerToMainKind::ResourceClaimApplied {
                    image_id,
                    applied,
                    needed,
                }
            }
            MainToWorkerKind::ReleaseImageResource { image_id } => {
                let applied = match self.model.as_mut() {
                    Some(m) => m.release_image_resource(&image_id).is_ok(),
                    None => false,
                };
                if applied {
                    effect = CacheEffect::ClearAll;
                }
                WorkerToMainKind::ResourceClaimApplied {
                    image_id,
                    applied,
                    needed: Vec::new(),
                }
            }
            MainToWorkerKind::SubmitResourceTiles {
                image_id,
                level,
                tiles,
                generation,
            } => {
                // v44 (C-6) — fill the LRU cache + rebuild so the next
                // snapshot consumes the tiles. Re-emit any STILL-missing
                // tiles (e.g. the host filled a partial set) on the ack.
                let (applied, needed) = match self.model.as_mut() {
                    Some(m) => {
                        let accepted = m
                            .submit_resource_tiles(&image_id, level, tiles, generation)
                            .unwrap_or(false);
                        let needed = if accepted {
                            m.resource_tiles_needed()
                                .into_iter()
                                .map(Into::into)
                                .collect()
                        } else {
                            Vec::new()
                        };
                        (accepted, needed)
                    }
                    None => (false, Vec::new()),
                };
                if applied {
                    effect = CacheEffect::ClearAll;
                }
                WorkerToMainKind::ResourceClaimApplied {
                    image_id,
                    applied,
                    needed,
                }
            }
            MainToWorkerKind::RequestDocumentMeta => {
                let meta = self.model.as_ref().map(|m| m.document_meta()).unwrap_or(
                    paged_canvas::channel::DocumentMeta {
                        page_count: 0,
                        active_page: None,
                        units: String::new(),
                        color_mode: String::new(),
                        document_name: String::new(),
                        dirty: false,
                        default_fill_color: None,
                        default_stroke_color: None,
                        default_stroke_weight: None,
                        cmyk_profile_name: None,
                        cmyk_profile_active: false,
                        rgb_policy: None,
                        rendering_intent: None,
                        black_point_compensation: None,
                        proof_profile_name: None,
                        proof_simulate_paper_white: None,
                        use_standard_lab_for_spots: None,
                        facing_pages: None,
                        baseline_grid_start: None,
                        baseline_grid_division: None,
                        baseline_grid_shown: None,
                        baseline_grid_relative_to: None,
                        baseline_grid_color: None,
                        plugin_metadata: None,
                        text_defaults: Default::default(),
                    },
                );
                WorkerToMainKind::DocumentMetaReply { meta }
            }
            MainToWorkerKind::RequestColorPreview { swatch_id } => {
                let result = self
                    .model
                    .as_ref()
                    .and_then(|m| m.color_preview(&swatch_id));
                WorkerToMainKind::ColorPreviewReply { result }
            }
            MainToWorkerKind::ExportSwatchLibrary { group_id } => match self.model.as_ref() {
                Some(m) => WorkerToMainKind::SwatchLibraryExported {
                    ase_bytes: m.export_ase(group_id.as_deref()).into(),
                },
                None => WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                },
            },
            MainToWorkerKind::ExportPdfBegin { options, job } => match self.model.as_ref() {
                Some(m) => match paged_canvas::export::CanvasExportSession::begin(m, &options) {
                    Ok((mut session, page_count)) => {
                        let id = self.next_export_session;
                        self.next_export_session += 1;
                        session.set_job(job);
                        let (doc_id, revision) = session.revision();
                        let (doc_id, revision) = (doc_id.to_string(), revision);
                        self.export_sessions.insert(id, session);
                        WorkerToMainKind::ExportPdfBegun {
                            session: id,
                            page_count: page_count as u32,
                            doc_id,
                            revision,
                        }
                    }
                    Err(error) => WorkerToMainKind::ExportPdfFailed { error },
                },
                None => WorkerToMainKind::ExportPdfFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::ExportPdfPage { session } => {
                match self.export_sessions.get_mut(&session) {
                    Some(s) => match s.export_next_page() {
                        Ok((done, total)) => WorkerToMainKind::ExportPdfProgress {
                            session,
                            done: done as u32,
                            total: total as u32,
                        },
                        Err(error) => {
                            // A failed page poisons the writer state —
                            // drop the session.
                            self.export_sessions.remove(&session);
                            WorkerToMainKind::ExportPdfFailed { error }
                        }
                    },
                    None => WorkerToMainKind::ExportPdfFailed {
                        error: format!("unknown export session: {session}"),
                    },
                }
            }
            MainToWorkerKind::ExportPdfFinish { session } => {
                match self.export_sessions.remove(&session) {
                    Some(s) => match s.finish() {
                        Ok(done) => WorkerToMainKind::PdfExported {
                            pdf_bytes: done.pdf_bytes.into(),
                            diagnostics: done.diagnostics,
                            findings: done.findings,
                            doc_id: done.doc_id,
                            revision: done.revision,
                            job: done.job,
                        },
                        Err(error) => WorkerToMainKind::ExportPdfFailed { error },
                    },
                    None => WorkerToMainKind::ExportPdfFailed {
                        error: format!("unknown export session: {session}"),
                    },
                }
            }
            MainToWorkerKind::ExportPdfCancel { session } => {
                // Removal IS the cancellation — the writer state and the
                // one-shot build drop here. Unknown ids reply success
                // (cancel must be idempotent).
                self.export_sessions.remove(&session);
                WorkerToMainKind::ExportPdfCancelled { session }
            }
            MainToWorkerKind::ExportIdml { link_base } => match self.model.as_ref() {
                // W3.B2 — one-shot IDML save-back. The carry-through
                // writer is cheap (patch the model-owned entries, copy
                // the rest verbatim) so there's no session loop like the
                // PDF export. With a `link_base` the placed images'
                // URIs are rebased under it and the files to write
                // there ride back in `links` (bytes inline).
                Some(m) => match m.export_idml_with_links(link_base.as_deref()) {
                    Ok((bytes, links)) => WorkerToMainKind::IdmlExported {
                        idml_bytes: bytes.into(),
                        // v58 (C-28) — a lossy IDML save is never
                        // silent: paged-native constructs the writer
                        // could not carry ride back with the bytes.
                        lost: m.idml_export_losses_with_links(link_base.as_deref()),
                        links: links
                            .into_iter()
                            .map(|l| paged_canvas::channel::ExportedLinkWire {
                                file_name: l.file_name,
                                source_uri: l.source_uri,
                                has_bytes: l.bytes.is_some(),
                                bytes: paged_canvas::channel::ByteBuf(l.bytes.unwrap_or_default()),
                            })
                            .collect(),
                    },
                    Err(e) => WorkerToMainKind::ExportIdmlFailed {
                        error: e.to_string(),
                    },
                },
                None => WorkerToMainKind::ExportIdmlFailed {
                    error: "no document loaded".into(),
                },
            },
            // v51 — the `.paged` container parts door (host.parts engine side).
            MainToWorkerKind::WritePagedPart {
                path,
                bytes,
                caller,
            } => match self.model.as_mut() {
                // C-34 — routed through the CALLER-GATED door. `None`
                // keeps the prior behaviour exactly, so this is additive
                // for every existing sender.
                Some(m) => match m.set_paged_part_as(caller.as_deref(), path, bytes.into_vec()) {
                    Ok(()) => WorkerToMainKind::PagedPartWritten {},
                    Err(e) => WorkerToMainKind::PagedPartFailed { error: e },
                },
                None => WorkerToMainKind::PagedPartFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::ReadPagedPart { path } => match self.model.as_ref() {
                Some(m) => match m.get_paged_part(&path) {
                    Some(b) => WorkerToMainKind::PagedPartRead {
                        found: true,
                        bytes: b.into(),
                    },
                    None => WorkerToMainKind::PagedPartRead {
                        found: false,
                        bytes: Vec::new().into(),
                    },
                },
                None => WorkerToMainKind::PagedPartFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::DeletePagedPart { path, caller } => match self.model.as_mut() {
                // v66 — the caller-gated delete; a part the loaded container
                // carries is tombstoned so `ExportPaged` drops it.
                Some(m) => match m.delete_paged_part_as(caller.as_deref(), &path) {
                    Ok(existed) => WorkerToMainKind::PagedPartDeleted { existed },
                    Err(e) => WorkerToMainKind::PagedPartFailed { error: e },
                },
                None => WorkerToMainKind::PagedPartFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::ListPagedParts { prefix } => match self.model.as_ref() {
                Some(m) => WorkerToMainKind::PagedPartList {
                    paths: m.list_paged_parts(&prefix),
                },
                None => WorkerToMainKind::PagedPartFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::ExportPaged {} => match self.model.as_ref() {
                Some(m) => match m.export_paged(PROTOCOL_VERSION.0) {
                    Ok(bytes) => WorkerToMainKind::PagedExported {
                        bytes: bytes.into(),
                    },
                    Err(e) => WorkerToMainKind::PagedPartFailed {
                        error: e.to_string(),
                    },
                },
                None => WorkerToMainKind::PagedPartFailed {
                    error: "no document loaded".into(),
                },
            },
            MainToWorkerKind::RequestGradientDetail { gradient_id } => {
                let result = self
                    .model
                    .as_ref()
                    .and_then(|m| m.gradient_detail(&gradient_id));
                WorkerToMainKind::GradientDetailReply { result }
            }
            MainToWorkerKind::RequestColorCompute {
                space,
                value,
                tint,
                model,
                alternate_space,
                alternate_value,
            } => match self.model.as_ref() {
                Some(m) => {
                    let (rgb_hex, cmyk, out_of_gamut) = m.color_compute(
                        &space,
                        &value,
                        tint,
                        model.as_deref(),
                        alternate_space.as_deref(),
                        alternate_value.as_deref(),
                    );
                    WorkerToMainKind::ColorComputeReply {
                        rgb_hex,
                        cmyk,
                        out_of_gamut,
                    }
                }
                None => WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                },
            },
            MainToWorkerKind::RequestElementProperties { id } => {
                let result = self.model.as_ref().and_then(|m| m.element_properties(&id));
                WorkerToMainKind::ElementProperties { result }
            }
            MainToWorkerKind::RequestSceneTree => {
                let roots = self
                    .model
                    .as_ref()
                    .map(|m| m.scene_tree())
                    .unwrap_or_default();
                WorkerToMainKind::SceneTree { roots }
            }
            MainToWorkerKind::ExecuteScript {
                source,
                budget,
                host_objects,
            } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::ScriptResult {
                        output: Vec::new(),
                        error: Some("no document loaded".to_string()),
                        budget_kind: None,
                        stats: None,
                        writes: None,
                        page_ids: None,
                        applied_seq: None,
                        doc_id: None,
                        revision: None,
                    });
                };
                // Engine ADR 1300 — a script never starts inside a gesture:
                // its writes would land between the preview and the commit.
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                // B-09 / W-08 — the worker's injected wall clock
                // (`js_sys::Date::now` on wasm) is what gives the deadline
                // teeth without `paged-script` ever touching `std::time`.
                //
                // v63: the budget is a WIRE PARAMETER, defaulting to the
                // engine's own. Before it, a host needing a different
                // ceiling had to call `execute_script_with` directly —
                // which `paged script` did, making it the one command in
                // that crate not going through this dispatcher. A second
                // door for a parameter is still a second door.
                let effective = paged_script::ScriptBudget::from_wire(budget.as_ref());
                let id = self.next_script_session;
                self.next_script_session = self.next_script_session.wrapping_add(1).max(1);
                let step =
                    paged_script::start_script(model, &source, effective, clock, host_objects, id);
                // A script may touch any page or story (or none). Its reply
                // names the pages its own writes changed (v0.71.13), but a host
                // may have written while it waited. Clear the GPU scene
                // cache wholesale so `present_frame` rebuilds the visible
                // pages — otherwise a
                // `paged.set`/insert mutation lands in the model but the stale
                // index-keyed Vello scene is reused and the canvas never
                // repaints. Visible pages rebuild lazily, so the cost is one
                // cheap rebuild of what's on screen.
                effect = CacheEffect::ClearAll;
                self.script_step(step)
            }
            MainToWorkerKind::HostObjectsResult {
                session,
                answers,
                committed,
            } => {
                // Engine ADR 1300 — a suspended script resumes only once no
                // gesture holds the document; the session waits, untouched,
                // for the host to send its answers again.
                if let Some(error) = self
                    .model
                    .as_ref()
                    .and_then(|m| m.refuse_during_gesture().err())
                {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                let live = self.script_sessions.remove(&session);
                let (Some(script), Some(model)) = (live, self.model.as_mut()) else {
                    reply!(WorkerToMainKind::ScriptResult {
                        output: Vec::new(),
                        error: Some(format!(
                            "no script session {session} is waiting on the host"
                        )),
                        budget_kind: None,
                        stats: None,
                        writes: None,
                        page_ids: None,
                        applied_seq: None,
                        doc_id: None,
                        revision: None,
                    });
                };
                let step = script.resume(model, &answers, &committed, clock);
                effect = CacheEffect::ClearAll;
                self.script_step(step)
            }
            MainToWorkerKind::BeginGesture {
                nodes,
                gesture,
                anchor,
                camera_scale,
                modifiers,
            } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::GestureFailed {
                        error: paged_canvas::channel::GestureFailure::NoDocument,
                    });
                };
                match model.begin_gesture_with(
                    nodes,
                    gesture,
                    anchor,
                    camera_scale,
                    modifiers.unwrap_or_default(),
                ) {
                    Ok(handle) => WorkerToMainKind::GestureBegun { handle },
                    Err(e) => WorkerToMainKind::GestureFailed { error: e.into() },
                }
            }
            MainToWorkerKind::UpdateGesture {
                handle,
                delta,
                modifiers,
                camera_scale,
            } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::GestureFailed {
                        error: paged_canvas::channel::GestureFailure::NoDocument,
                    });
                };
                match model.update_gesture_with_scale(handle, delta, modifiers, camera_scale) {
                    Ok(result) => {
                        // Phase B v1 — clear the GPU scene cache
                        // wholesale on every update. Per-page
                        // invalidation is a Phase B v2 perf knob once the
                        // rebuild path stops dominating.
                        effect = CacheEffect::ClearAll;
                        WorkerToMainKind::GestureUpdated {
                            handle,
                            page_ids: result.page_ids,
                            snap_lines: result.snap_lines,
                            duplicate_refused: result.duplicate_refused,
                        }
                    }
                    Err(e) => WorkerToMainKind::GestureFailed { error: e.into() },
                }
            }
            MainToWorkerKind::CommitGesture { handle, label } => {
                if self.model.is_none() {
                    reply!(WorkerToMainKind::GestureFailed {
                        error: paged_canvas::channel::GestureFailure::NoDocument,
                    });
                }
                let t0 = clock();
                let model = self.model.as_mut().expect("checked above");
                match model.commit_gesture(handle) {
                    Ok(outcome) => {
                        // v77 (engine ADR 1030) — a caller's name wins over
                        // the gesture's.
                        if let Some(label) = label
                            .as_deref()
                            .and_then(paged_canvas::undo_label::UndoLabel::explicit)
                        {
                            model.set_step_label(outcome.applied_seq, label);
                        }
                        effect = CacheEffect::ClearAll;
                        let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                        stats.rebuild_ms = (clock() - t0) as f32;
                        // W1.24 (audit B18) — fold the model's internal
                        // op-apply / pages / paragraphs / rebuild-count
                        // breakdown onto the wire stats (additive, rides
                        // v35). `rebuild_ms` above stays the end-to-end
                        // measure; these add the finer split.
                        stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                        WorkerToMainKind::GestureCommitted {
                            handle,
                            applied_seq: outcome.applied_seq,
                            page_ids: outcome.page_ids,
                            cache_stats: stats,
                            // Engine ADR 1389 — filled by `stamp_revision`.
                            doc_id: String::new(),
                            revision: 0,
                            // v0.71.13 — a handle resize of one frame reports
                            // the reflow its `resizeFrame` would.
                            reflow: outcome.reflow,
                        }
                    }
                    Err(e) => WorkerToMainKind::GestureFailed { error: e.into() },
                }
            }
            MainToWorkerKind::CancelGesture { handle } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::GestureFailed {
                        error: paged_canvas::channel::GestureFailure::NoDocument,
                    });
                };
                match model.cancel_gesture(handle) {
                    Ok(page_ids) => {
                        effect = CacheEffect::ClearAll;
                        WorkerToMainKind::GestureCancelled { handle, page_ids }
                    }
                    Err(e) => WorkerToMainKind::GestureFailed { error: e.into() },
                }
            }
            // v80 (engine ADR 1303) — the press: hit, selection and begin.
            MainToWorkerKind::BeginGestureAt(press) => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::GestureFailed {
                        error: paged_canvas::channel::GestureFailure::NoDocument,
                    });
                };
                let out = model.begin_gesture_at(&press);
                WorkerToMainKind::GestureBegunAt {
                    hit: out.hit.into(),
                    target: out.target,
                    selection: out.selection,
                    selection_changed: out.selection_changed,
                    handle: out.handle,
                    marquee: out.marquee,
                    out_of_scope: out.out_of_scope,
                    refused: out.refused.map(Into::into),
                }
            }
            // v80 (engine ADR 1301) — the edit scope of an element.
            MainToWorkerKind::RequestScopeContains { root, ids, members } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let scope = model.scope_subtree(&root);
                let contains = ids.iter().map(|id| scope.contains(&root, id)).collect();
                WorkerToMainKind::ScopeContains {
                    found: scope.found,
                    contains,
                    members: members.then(|| scope.members.clone()),
                    stories: members.then(|| scope.stories.clone()),
                    revision: model.document_revision(),
                    root,
                }
            }
            // v82 (engine ADR 1309) — Document X-Ray.
            MainToWorkerKind::RequestExplain {
                item,
                aspect,
                selection,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let aspect = aspect.unwrap_or_default();
                WorkerToMainKind::Explained(Box::new(match &selection {
                    Some(sel) => model.explain_selection(sel, aspect),
                    None => model.explain(&item, aspect),
                }))
            }
            // v82 (engine ADR 1310) — the Typography Debugger's evidence.
            MainToWorkerKind::RequestLineEvidence(query) => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::LineEvidence(model.line_evidence(&query))
            }
            // v82 (engine ADR 1310) — the dry run of any write.
            MainToWorkerKind::RequestPreview(query) => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::Previewed(model.preview(&query))
            }
            // v91 (engine ADR 1389) — where properties' values come from.
            MainToWorkerKind::RequestProvenance(query) => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::Provenance(model.provenance(&query))
            }
            // v91 (engine ADR 1389) — a style's reach and a change's dry run.
            MainToWorkerKind::RequestStyleImpact(query) => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                WorkerToMainKind::StyleImpact(Box::new(model.style_impact(&query)))
            }
            // v91 (engine ADR 1389) — a progressive load cancelled while it
            // composes: the provisional document goes, as a replaced one
            // does. A final document is not a load in progress.
            MainToWorkerKind::CancelLoad => match self.model.as_ref() {
                Some(model) if model.is_provisional() => {
                    let doc_id = model.doc_id().to_string();
                    self.model = None;
                    paged_canvas::clear_decoded_images();
                    self.script_sessions.clear();
                    self.export_sessions.clear();
                    effect = CacheEffect::ClearAll;
                    WorkerToMainKind::LoadCancelled {
                        cancelled: true,
                        doc_id: Some(doc_id),
                    }
                }
                _ => WorkerToMainKind::LoadCancelled {
                    cancelled: false,
                    doc_id: None,
                },
            },
            // v80 (engine ADR 1304) — a write that joins the run of its key.
            MainToWorkerKind::MutateCoalesced {
                coalesce,
                mutation,
                label,
            } => {
                let Some(model) = self.model.as_ref() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                let base = model.coalesce_base(&coalesce);
                let run = model.coalesce_run();
                let (reply, effect) = self.dispatch(
                    MainToWorker {
                        seq: msg_seq,
                        protocol: PROTOCOL_VERSION,
                        kind: MainToWorkerKind::Mutate(mutation),
                    },
                    clock,
                );
                if let WorkerToMainKind::MutationApplied { applied_seq, .. } = &reply.kind {
                    if let Some(model) = self.model.as_mut() {
                        if let Some(base) = base {
                            model.fold_amend(base, *applied_seq);
                        }
                        model.note_coalesced(&coalesce, *applied_seq);
                        if let Some(label) = label
                            .as_deref()
                            .and_then(paged_canvas::undo_label::UndoLabel::explicit)
                        {
                            model.set_step_label(*applied_seq, label);
                        }
                    }
                } else if let Some(model) = self.model.as_mut() {
                    // Refused: nothing changed, and the run stands.
                    model.restore_coalesce_run(run);
                }
                return (reply, effect);
            }
            // v84 (engine ADR 1314) — one step of a progressive composition.
            MainToWorkerKind::ComposeNext { priority } => {
                let Some(model) = self.model.as_mut() else {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                };
                let priority: Vec<usize> = priority.iter().map(|&i| i as usize).collect();
                // A model a write already made final builds nothing here.
                let was_provisional = model.is_provisional();
                match model.compose_next(&priority) {
                    Ok(step) => {
                        let indices: Vec<usize> = step
                            .pages
                            .iter()
                            .filter_map(|id| model.page_position(id))
                            .collect();
                        effect = if step.done && !was_provisional {
                            CacheEffect::None
                        } else if step.done {
                            CacheEffect::ClearAll
                        } else {
                            CacheEffect::InvalidatePages(indices)
                        };
                        let (page_sizes_pt, page_origins_pt) = if step.page_structure_changed {
                            let (sizes, origins) = page_grid(page_table(model));
                            (Some(sizes), Some(origins))
                        } else {
                            (None, None)
                        };
                        WorkerToMainKind::CompositionProgress {
                            page_ids: step.pages,
                            composed: model.composed_page_count() as u32,
                            page_count: model.built().pages.len() as u32,
                            done: step.done,
                            page_structure_changed: step.page_structure_changed,
                            page_sizes_pt,
                            page_origins_pt,
                            doc_id: model.doc_id().to_string(),
                            // Engine ADR 1389 — the load's missing faces,
                            // again with its last step.
                            font_alerts: if step.done {
                                model.font_alerts()
                            } else {
                                Vec::new()
                            },
                        }
                    }
                    Err(error) => WorkerToMainKind::LoadFailed { error },
                }
            }
            MainToWorkerKind::EndCoalesce { coalesce } => {
                let applied_seq = self
                    .model
                    .as_mut()
                    .and_then(|m| m.end_coalesce(coalesce.as_deref()));
                WorkerToMainKind::CoalesceEnded { applied_seq }
            }
            MainToWorkerKind::Redo => {
                if self.model.is_none() {
                    reply!(WorkerToMainKind::MutationFailed {
                        error: WorkerError::NoDocument,
                    });
                }
                let t0 = clock();
                let model = self.model.as_mut().expect("checked above");
                if let Err(error) = model.refuse_during_gesture() {
                    reply!(WorkerToMainKind::MutationFailed { error });
                }
                let pages_before = page_table(model);
                match model.redo() {
                    Some(outcome) => {
                        effect =
                            cache_effect_for_story(model, outcome.affected_story_id.as_deref());
                        let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                        stats.rebuild_ms = (clock() - t0) as f32;
                        // W1.24 (audit B18) — fold the model's internal
                        // op-apply / pages / paragraphs / rebuild-count
                        // breakdown onto the wire stats (additive, rides
                        // v35). `rebuild_ms` above stays the end-to-end
                        // measure; these add the finer split.
                        stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                        let pages_after = page_table(model);
                        let page_structure_changed = pages_before != pages_after;
                        let grid = page_structure_changed.then(|| page_grid(pages_after));
                        WorkerToMainKind::RedoApplied {
                            redone_seq: outcome.undone_seq,
                            applied_seq: outcome.applied_seq,
                            page_ids: outcome.page_ids,
                            cache_stats: stats,
                            // Engine ADR 1389 — filled by `stamp_revision`.
                            doc_id: String::new(),
                            revision: 0,
                            steps: None,
                            page_structure_changed,
                            page_sizes_pt: grid.as_ref().map(|g| g.0.clone()),
                            page_origins_pt: grid.map(|g| g.1),
                        }
                    }
                    None => WorkerToMainKind::MutationFailed {
                        error: WorkerError::NotImplemented {
                            what: "redo log empty".into(),
                        },
                    },
                }
            }
        };
        (
            WorkerToMain {
                seq,
                protocol: PROTOCOL_VERSION,
                kind,
            },
            effect,
        )
    }

    /// v77 (engine ADR 1030) — `UndoTo` / `RedoTo`: several steps in one
    /// round trip, answered as one `UndoApplied` / `RedoApplied` over the
    /// union of the pages they touched.
    fn history_jump(
        &mut self,
        applied_seq: u64,
        redo: bool,
        clock: &Clock<'_>,
    ) -> (WorkerToMainKind, CacheEffect) {
        let Some(model) = self.model.as_mut() else {
            return (
                WorkerToMainKind::MutationFailed {
                    error: WorkerError::NoDocument,
                },
                CacheEffect::None,
            );
        };
        let t0 = clock();
        let pages_before = page_table(model);
        let stepped = if redo {
            model.redo_to(applied_seq)
        } else {
            model.undo_to(applied_seq)
        };
        match stepped {
            Ok(outcomes) if !outcomes.is_empty() => {
                // Several steps may touch several stories: repaint
                // everything rather than one story's pages.
                let effect = if outcomes.len() == 1 {
                    cache_effect_for_story(model, outcomes[0].affected_story_id.as_deref())
                } else {
                    CacheEffect::ClearAll
                };
                let mut page_ids: Vec<PageId> = Vec::new();
                for o in &outcomes {
                    for p in &o.page_ids {
                        if !page_ids.contains(p) {
                            page_ids.push(p.clone());
                        }
                    }
                }
                let last = outcomes.last().expect("not empty");
                let mut stats: LayoutCacheStats = model.layout_cache_stats().into();
                stats.rebuild_ms = (clock() - t0) as f32;
                stats = stats.with_rebuild_stats(&model.last_rebuild_stats());
                let pages_after = page_table(model);
                let page_structure_changed = pages_before != pages_after;
                let (page_sizes_pt, page_origins_pt) = if page_structure_changed {
                    let (sizes, origins) = page_grid(pages_after);
                    (Some(sizes), Some(origins))
                } else {
                    (None, None)
                };
                let steps = Some(outcomes.len() as u32);
                let kind = if redo {
                    WorkerToMainKind::RedoApplied {
                        redone_seq: last.undone_seq,
                        applied_seq: last.applied_seq,
                        page_ids,
                        cache_stats: stats,
                        // Engine ADR 1389 — filled by `stamp_revision`.
                        doc_id: String::new(),
                        revision: 0,
                        steps,
                        page_structure_changed,
                        page_sizes_pt,
                        page_origins_pt,
                    }
                } else {
                    WorkerToMainKind::UndoApplied {
                        undone_seq: last.undone_seq,
                        applied_seq: last.applied_seq,
                        page_ids,
                        cache_stats: stats,
                        // Engine ADR 1389 — filled by `stamp_revision`.
                        doc_id: String::new(),
                        revision: 0,
                        steps,
                        page_structure_changed,
                        page_sizes_pt,
                        page_origins_pt,
                    }
                };
                (kind, effect)
            }
            Ok(_) => (
                WorkerToMainKind::MutationFailed {
                    error: WorkerError::NotImplemented {
                        what: format!(
                            "{}: no step could be {}",
                            if redo { "redoTo" } else { "undoTo" },
                            if redo { "redone" } else { "undone" }
                        ),
                    },
                },
                CacheEffect::None,
            ),
            Err(error) => (
                WorkerToMainKind::MutationFailed { error },
                CacheEffect::None,
            ),
        }
    }

    // ---- v66 binary doors -------------------------------------------
    //
    // The canvas-wasm shell exposes these as `…Direct` exports taking or
    // returning `Uint8Array`s, so pixels and part bytes never ride the JSON
    // channel as `number[]` (8x the bytes, plus a parse per element). They
    // live here, not in the shell, so they are tested natively; their
    // replies are the SAME `WorkerToMain` envelopes the JSON kinds produce.

    fn envelope(seq: u64, kind: WorkerToMainKind) -> WorkerToMain {
        WorkerToMain {
            seq: Some(seq),
            protocol: PROTOCOL_VERSION,
            kind,
        }
    }

    /// The GPU cache effect of a scene-image change: exactly the pages that
    /// showed the frame's image before or show it now. Nothing when neither
    /// set has a page (the frame draws nowhere).
    fn scene_image_effect(before: Vec<usize>, after: Vec<usize>) -> CacheEffect {
        let mut pages = before;
        for p in after {
            if !pages.contains(&p) {
                pages.push(p);
            }
        }
        if pages.is_empty() {
            CacheEffect::None
        } else {
            pages.sort_unstable();
            CacheEffect::InvalidatePages(pages)
        }
    }

    /// The page ids an `InvalidatePages` effect names (none for `None`).
    fn page_ids_of(&self, effect: &CacheEffect) -> Vec<PageId> {
        let (Some(m), CacheEffect::InvalidatePages(pages)) = (self.model.as_ref(), effect) else {
            return Vec::new();
        };
        pages
            .iter()
            .filter_map(|&i| m.built().pages.get(i).map(|p| p.id.clone()))
            .collect()
    }

    /// v71 — the reply for one script step: `ScriptResult`, or
    /// `RequestHostObjects` with the session parked until the host answers.
    fn script_step(
        &mut self,
        step: (
            paged_script::ScriptStep,
            Option<paged_script::ScriptSession>,
        ),
    ) -> WorkerToMainKind {
        match step {
            (paged_script::ScriptStep::Done(result), _) => WorkerToMainKind::ScriptResult {
                output: result.output,
                error: result.error,
                budget_kind: result.budget_kind.map(map_budget_kind),
                // The counts after the script: it wrote without the
                // round trip that refreshes the host's counters.
                stats: self.model.as_ref().map(|m| m.document_stats()),
                // v0.71.13 — whether it wrote, and the pages its writes changed.
                writes: result.writes,
                page_ids: result.page_ids,
                // ADR 1004 amendment — the one step the run ended in.
                applied_seq: result.applied_seq,
                // Engine ADR 1389 — filled by `stamp_revision`.
                doc_id: None,
                revision: None,
            },
            (paged_script::ScriptStep::Suspended { calls }, Some(session)) => {
                let id = session.id();
                self.script_sessions.insert(id, session);
                while self.script_sessions.len() > MAX_SCRIPT_SESSIONS {
                    self.script_sessions.pop_first();
                }
                WorkerToMainKind::RequestHostObjects { session: id, calls }
            }
            (paged_script::ScriptStep::Suspended { .. }, None) => WorkerToMainKind::ScriptResult {
                output: Vec::new(),
                error: Some("script suspended without a session".into()),
                budget_kind: None,
                stats: None,
                writes: None,
                page_ids: None,
                applied_seq: None,
                doc_id: None,
                revision: None,
            },
        }
    }

    /// v66 — `submitSceneImageDirect`: the frame's scene layer becomes ONE
    /// RGBA8 image, taking ownership of the transferred bytes. Reply:
    /// `sceneLayerApplied` (`applied: false` for a malformed buffer, a
    /// foreign owner or no document).
    #[allow(clippy::too_many_arguments)]
    pub fn submit_scene_image(
        &mut self,
        seq: u64,
        element_id: String,
        caller: Option<String>,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
        dest: (f32, f32, f32, f32),
    ) -> (WorkerToMain, CacheEffect) {
        let mut effect = CacheEffect::None;
        let applied = match self.model.as_mut() {
            Some(m) => {
                let before = m.pages_showing_scene_image(&element_id);
                let ok = m
                    .set_scene_image_as(
                        caller.as_deref(),
                        element_id.clone(),
                        bytes::Bytes::from(rgba),
                        width,
                        height,
                        dest,
                    )
                    .is_ok();
                if ok {
                    effect =
                        Self::scene_image_effect(before, m.pages_showing_scene_image(&element_id));
                }
                ok
            }
            None => false,
        };
        (
            Self::envelope(
                seq,
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: Some(self.page_ids_of(&effect)),
                    font_fallbacks: None,
                },
            ),
            effect,
        )
    }

    /// v66 — `submitSceneImageTilesDirect`: patch rectangles of the frame's
    /// retained scene image (`rects`: `x, y, w, h` image pixels per tile;
    /// `rgba`: the tiles' pixels back to back). Only the pages showing the
    /// frame re-encode. Reply: `sceneLayerApplied`.
    pub fn submit_scene_image_tiles(
        &mut self,
        seq: u64,
        element_id: String,
        caller: Option<String>,
        rects: &[u32],
        rgba: &[u8],
    ) -> (WorkerToMain, CacheEffect) {
        let mut effect = CacheEffect::None;
        let applied = match self.model.as_mut() {
            Some(m) => {
                let before = m.pages_showing_scene_image(&element_id);
                let ok = m
                    .patch_scene_image_as(caller.as_deref(), &element_id, rects, rgba)
                    .is_ok();
                if ok {
                    effect =
                        Self::scene_image_effect(before, m.pages_showing_scene_image(&element_id));
                }
                ok
            }
            None => false,
        };
        (
            Self::envelope(
                seq,
                WorkerToMainKind::SceneLayerApplied {
                    element_id,
                    applied,
                    page_ids: Some(self.page_ids_of(&effect)),
                    font_fallbacks: None,
                },
            ),
            effect,
        )
    }

    /// v66 — `writePagedPartDirect`: `WritePagedPart` with the bytes moved
    /// in, not parsed out of JSON. Reply: `pagedPartWritten` /
    /// `pagedPartFailed`.
    pub fn write_paged_part_bytes(
        &mut self,
        seq: u64,
        path: String,
        caller: Option<String>,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.dispatch(
            MainToWorker {
                seq,
                protocol: PROTOCOL_VERSION,
                kind: MainToWorkerKind::WritePagedPart {
                    path,
                    bytes: bytes.into(),
                    caller,
                },
            },
            clock,
        )
    }

    /// v66 — `readPagedPartDirect`: a part's bytes, or `None` when absent
    /// (or no document). The same read `ReadPagedPart` answers.
    pub fn read_paged_part_bytes(&self, path: &str) -> Option<Vec<u8>> {
        self.model.as_ref()?.get_paged_part(path)
    }

    /// v66 — `placedAssetBytesDirect`: `(uri, width, height, encoded)` of a
    /// frame's placed image, the same read `RequestPlacedAssetBytes`
    /// answers.
    pub fn placed_asset_bytes(&self, element_id: &str) -> Option<(String, u32, u32, Vec<u8>)> {
        self.model.as_ref()?.placed_asset_bytes(element_id)
    }

    /// v66 — `mutateWithBytesDirect`: apply `mutation_json` (one wire
    /// `Mutation`, a `batch` included) after handing `bytes` to its FIRST
    /// `replaceImageBytes` whose `bytes` is an empty array — the slot the
    /// caller leaves for the transferred buffer. A mutation with no such
    /// slot is refused rather than applied without the bytes it was sent
    /// with. Reply: the `Mutate` reply (`mutationApplied` /
    /// `mutationFailed`).
    pub fn mutate_with_bytes(
        &mut self,
        seq: u64,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.mutate_with_bytes_into(seq, None, mutation_json, bytes, clock)
    }

    /// v76 (engine ADR 1004, amendment 2026-10-23) —
    /// `amendWithBytesDirect`: [`Self::mutate_with_bytes`] applied INTO the
    /// undo step `applied_seq` names, as `AmendMutation` applies a JSON
    /// mutation: refused with `NotAmendable` (nothing applied) once that
    /// step is no longer the last one or an undo or a redo ran since.
    pub fn amend_with_bytes(
        &mut self,
        seq: u64,
        applied_seq: u64,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        self.mutate_with_bytes_into(seq, Some(applied_seq), mutation_json, bytes, clock)
    }

    fn mutate_with_bytes_into(
        &mut self,
        seq: u64,
        amend: Option<u64>,
        mutation_json: &str,
        bytes: Vec<u8>,
        clock: &Clock<'_>,
    ) -> (WorkerToMain, CacheEffect) {
        let fail = |what: String| {
            (
                Self::envelope(
                    seq,
                    WorkerToMainKind::MutationFailed {
                        error: WorkerError::NotImplemented { what },
                    },
                ),
                CacheEffect::None,
            )
        };
        let mut m: paged_canvas::channel::Mutation = match serde_json::from_str(mutation_json) {
            Ok(m) => m,
            Err(e) => return fail(format!("malformed mutation: {e}")),
        };
        let mut slot = Some(bytes);
        fill_bytes_slot(&mut m, &mut slot);
        if slot.is_some() {
            return fail(
                "mutateWithBytes: no replaceImageBytes with an empty `bytes` slot to fill".into(),
            );
        }
        let kind = match amend {
            Some(applied_seq) => MainToWorkerKind::AmendMutation {
                applied_seq,
                mutation: m,
                label: None,
            },
            None => MainToWorkerKind::Mutate(m),
        };
        self.dispatch(
            MainToWorker {
                seq,
                protocol: PROTOCOL_VERSION,
                kind,
            },
            clock,
        )
    }
}

/// Take the file a reply carries out of it, leaving the field empty:
/// `(payload field name, bytes)`. `None` for a reply without one, or
/// whose bytes are empty (nothing to move). An IDML export's `links`
/// stay inline: they are several buffers, each a placed file.
fn detach_reply_bytes(kind: &mut WorkerToMainKind) -> Option<(&'static str, Vec<u8>)> {
    let (field, bytes) = match kind {
        WorkerToMainKind::PdfExported { pdf_bytes, .. } => {
            ("pdfBytes", std::mem::take(&mut pdf_bytes.0))
        }
        WorkerToMainKind::IdmlExported { idml_bytes, .. } => {
            ("idmlBytes", std::mem::take(&mut idml_bytes.0))
        }
        WorkerToMainKind::PagedExported { bytes } => ("bytes", std::mem::take(&mut bytes.0)),
        WorkerToMainKind::SwatchLibraryExported { ase_bytes } => {
            ("aseBytes", std::mem::take(&mut ase_bytes.0))
        }
        // A snapshot holds its image in exactly one of the three fields
        // (`format`): the first that has bytes is the one.
        WorkerToMainKind::SnapshotReady(snap) => {
            if !snap.png_bytes.is_empty() {
                ("pngBytes", std::mem::take(&mut snap.png_bytes))
            } else if !snap.rgba.is_empty() {
                ("rgba", std::mem::take(&mut snap.rgba))
            } else {
                ("bytes", std::mem::take(&mut snap.bytes))
            }
        }
        _ => return None,
    };
    (!bytes.is_empty()).then_some((field, bytes))
}

/// Hand `slot` to the first `ReplaceImageBytes` or (v81, engine ADR 1308)
/// `RelinkImage` (depth-first through batches) whose bytes are present and
/// empty. Leaves `slot` `Some` when there is none.
fn fill_bytes_slot(m: &mut paged_canvas::channel::Mutation, slot: &mut Option<Vec<u8>>) {
    use paged_canvas::channel::Mutation as M;
    if slot.is_none() {
        return;
    }
    match m {
        M::ReplaceImageBytes { bytes: Some(b), .. } | M::RelinkImage { bytes: Some(b), .. }
            if b.as_slice().is_empty() =>
        {
            if let Some(v) = slot.take() {
                *b = v.into();
            }
        }
        M::Batch { ops } => {
            for op in ops {
                fill_bytes_slot(op, slot);
                if slot.is_none() {
                    return;
                }
            }
        }
        _ => {}
    }
}
