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

//! Worker-side canvas data model.
//!
//! `CanvasModel` is the single owner of parsed document state, the
//! built display lists, and (in later phases) the salsa database
//! that memoises Tiers 2–4. Phase-1 implementation is intentionally
//! synchronous and non-incremental: `load()` parses + builds the
//! whole document, and every mutation triggers a fresh rebuild.
//! The point of this phase is to nail down the **API surface** the
//! main thread depends on; incrementality is Phase 3's problem.

/// ADR 132 — `Mutation::Set` resolution and the property read twin.
#[path = "virtual_set.rs"]
pub mod virtual_set;
// Engine ADR 1389 — `ClearProperty`, beside the `Set` it resolves to.
#[path = "virtual_set/clear.rs"]
mod virtual_set_clear;
// The style definitions' reads, beside the `Set` they answer.
#[path = "virtual_set/style_read.rs"]
mod virtual_set_style_read;
/// Engine ADR 1022 — Word's fields, cross-references, tables of contents.
#[path = "word_structure.rs"]
pub(crate) mod word_structure;

mod apply;
pub(crate) use self::apply::page_item_element_id;
mod build;
mod collections;
mod color;
mod composite_ops;
pub(crate) mod content_span;
mod element_properties;
mod fonts;
mod frame_text_paint;
mod history;
mod item_ops;
mod load;
pub(crate) mod lowering;
mod object_rows;
mod package;
mod page_item_entries;
mod picture_ops;
mod plates;
mod properties;
mod property_entries;
mod query;
mod resources;
mod scene_geometry;
mod scene_layers;
mod session;
mod snippet_parts;
mod vector_ops;
pub use object_rows::ITEM_LABEL_KEY;
mod structure;
mod target_effects;
mod text_history;
pub mod text_units;
pub use text_units::{TextSpan, TextUnit};
#[cfg(test)]
mod tests;
mod translate;

use self::apply::*;
pub use self::build::*;
use self::color::*;
pub use self::fonts::*;
pub use self::history::*;
use self::property_entries::*;
pub(crate) use self::scene_geometry::*;
pub(crate) use self::translate::element_to_node_id;

use std::collections::HashMap;

use idml_export::{ExportedLink, FontFace};
use paged_model::report::{LossEntry, LossSeverity};

use paged_renderer::{
    pipeline, BuiltDocument, BuiltPage, BytesResolver, DisplayList, Document, PageId,
    PipelineOptions,
};
use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::channel::{LoadError, Mutation};

/// §21 advanced prepress — sampling resolution of the `inkCoverage`
/// analysis render, in dpi. 1 px per pt: coverage is an *area*
/// measurement, so a solid tint reads identically at any resolution
/// and the whole-document pass stays cheap enough to run inside a
/// collection fetch. The cost is that an anti-aliased edge dilutes its
/// ink with the paper it partly covers, so sub-pixel hairlines
/// under-report — check those against
/// `SwatchSummary::total_area_coverage_pct`, which is exact.
pub const INK_COVERAGE_DPI: f32 = 72.0;

/// §21 advanced prepress — the total-area-coverage limit the
/// `inkCoverage` collection counts violations against, in percent.
/// 300% is the common SWOP sheet-fed figure; web-offset and uncoated
/// stocks run 240–280%. The row carries a full TAC histogram so a
/// panel can re-threshold to the actual press without a re-render,
/// which is why this being a constant rather than a wire argument
/// costs nothing.
pub const INK_COVERAGE_LIMIT_PCT: f32 = 300.0;

/// Engine ADR 1037 — the least display density (device px per pt) a live
/// build evaluates an image filter stack for: a 2× (retina) screen at 100 %.
const LIVE_IMAGE_ADJUST_PX_PER_PT: f32 = 2.0;

/// Options that flow through to `paged-renderer::PipelineOptions`.
/// Mirrors the subset of the renderer's options the worker needs
/// to surface to the main thread on `LoadDocument`.
#[derive(Debug, Clone, Default)]
pub struct CanvasOptions {
    /// Default-font fallback. First-entry-still-wins semantics: the
    /// renderer's `PipelineOptions::font` receives this byte slice and
    /// uses it for any `AppliedFont` that doesn't resolve via the
    /// family registry. Kept as a `Vec<Vec<u8>>` so callers that don't
    /// know about the registry (e.g. the dev shell auto-loading
    /// Inter.ttf) can still drop bytes in here without naming them.
    pub fonts: Vec<Vec<u8>>,
    /// Named font registry. Each entry binds an `AppliedFont` family
    /// (and optionally a style like "Bold") to a font payload, mirroring
    /// `paged-inspect --font-family "Family=path"`. Translates 1:1 to
    /// `BytesResolver::add_font` entries on every build/rebuild.
    pub font_registry: Vec<FontEntry>,
    /// v70 — faces registered with `scope: "sceneLayer"`: scene-layer
    /// text resolves them (before `font_registry`); nothing else does.
    pub scene_font_registry: Vec<FontEntry>,
    /// CMYK ICC profile bytes for accurate colour. Optional; the
    /// renderer falls back to naive conversion when absent.
    pub cmyk_icc_profile: Option<Vec<u8>>,
    /// Concept 2 — named ICC profiles registered before load (the
    /// `RegisterColorProfile` registry, font-registry pattern).
    /// `SetColorSettings` resolves working-space names against
    /// these; a designmap naming one of them activates it at load
    /// when no explicit `cmyk_icc_profile` is supplied.
    pub color_profiles: Vec<ColorProfileEntry>,
    /// The host's source of linked files and faces (engine ADR 1330),
    /// which every build of the document asks for a link the document does
    /// not embed and a family no registered face serves. A native host
    /// sets it; the editor's worker leaves it out (`None`).
    pub asset_source: Option<std::sync::Arc<dyn paged_renderer::AssetSource>>,
    /// Engine ADR 1512 — the document is opened to be written out, not
    /// edited: every build is the exports' own (glyph tables, no editor
    /// markers, no nonprinting items, the working colour space), so an
    /// export writes from the load's build instead of making a second one.
    /// An edit is still allowed and lays the whole document out again.
    pub for_output: bool,
}

/// Concept 2 — one named ICC profile payload.
#[derive(Debug, Clone)]
pub struct ColorProfileEntry {
    /// Display / lookup name, e.g. "Coated FOGRA39 (ISO 12647-2:2004)".
    pub name: String,
    pub bytes: Vec<u8>,
}

/// Concept 2 — the document's active colour-management settings
/// (mirrors InDesign's Color Settings). Written whole by
/// `Mutation::SetColorSettings`; surfaced through `DocumentMeta`.
/// `Default` reproduces the pre-Concept-2 hardcoded behaviour.
#[derive(Debug, Clone)]
pub struct ColorSettingsState {
    /// Name of the ACTIVE registered profile, `None` when running on
    /// the load-time bytes (or no profile at all).
    pub cmyk_profile_name: Option<String>,
    /// Concept-3 seam — "preserve" | "convertToWorkingSpace" | "off".
    pub rgb_policy: Option<String>,
    pub intent: paged_color::Intent,
    pub bpc: bool,
    /// Engine ADR 1398 — the document's output intent by name; `None`
    /// when it is the working space.
    pub output_intent: Option<String>,
    /// Engine ADR 1398 — the settings the document was given (by
    /// `SetColorSettings`, or by the `.paged` it was loaded from), which
    /// its next `.paged` save keeps. `None`: never set, none saved.
    pub kept: Option<paged_model::WorkingColorSettings>,
    /// Engine ADR 1525 — the working profile the document asked for when it
    /// was opened and nothing served; `None` once the settings are set.
    pub missing: Option<String>,
}

/// Concept 2 (Ink Manager) — one ink's output-time settings.
#[derive(Debug, Clone, Default)]
pub struct InkSetting {
    pub convert_to_process: bool,
    pub alias_to: Option<String>,
}

/// Concept 2 — resolved soft-proof condition. The bytes are cloned
/// out of the profile registry at SetProofSetup time so a later
/// re-registration doesn't silently change the active proof. The setup
/// stays while proofing is off, so on again is the same proof.
#[derive(Debug, Clone)]
struct ProofState {
    on: bool,
    name: String,
    bytes: Vec<u8>,
    intent: paged_color::Intent,
    simulate_paper_white: bool,
}

impl Default for ColorSettingsState {
    fn default() -> Self {
        Self {
            cmyk_profile_name: None,
            rgb_policy: None,
            intent: paged_color::Intent::RelativeColorimetric,
            bpc: true,
            output_intent: None,
            kept: None,
            missing: None,
        }
    }
}

/// Named font payload used to populate the renderer's per-family
/// asset resolver.
#[derive(Debug, Clone)]
pub struct FontEntry {
    /// IDML family name as it appears in `AppliedFont` (e.g.
    /// `"Poppins"`).
    pub family: String,
    /// IDML style string when known (`"Regular"`, `"Bold Italic"`).
    /// `None` registers the family bare and matches every style via
    /// the bare-family fall-through in `BytesResolver::resolve_font`.
    pub style: Option<String>,
    /// The face file, shared (engine ADR 1318): every registry, resolver
    /// and font table that holds this face holds this one buffer, so a
    /// font is one allocation however many loads and builds use it, and
    /// the renderer's font-id memo (keyed by buffer) names it once.
    pub bytes: bytes::Bytes,
}

/// Add `entry` to `registry` unless the latest registration of its
/// `(family, style)` is the same face (engine ADR 1318). Registering a
/// face again changes no lookup — the resolver keeps the last face per
/// key, `font_face_lookup` the first — so a host that registers its
/// fonts before every load (`paged-host`'s open does) no longer grows
/// the registry by a copy of every face per load. Returns whether the
/// entry was added.
pub fn push_font_entry(registry: &mut Vec<FontEntry>, entry: FontEntry) -> bool {
    let latest = registry
        .iter()
        .rev()
        .find(|e| e.family == entry.family && e.style == entry.style);
    if latest.is_some_and(|e| e.bytes == entry.bytes) {
        return false;
    }
    registry.push(entry);
    true
}

impl From<&paged_store::fonts::CarriedFace> for FontEntry {
    fn from(face: &paged_store::fonts::CarriedFace) -> Self {
        Self {
            family: face.family.clone(),
            style: face.style.clone(),
            bytes: face.bytes.clone(),
        }
    }
}

/// Whether two entries serve the same family and style; a face registered
/// for no style is the family's Regular.
fn same_face(a: &FontEntry, b: &FontEntry) -> bool {
    let style = |e: &FontEntry| e.style.clone().unwrap_or_else(|| "Regular".into());
    a.family == b.family && style(a) == style(b)
}

/// Engine ADR 1535 — `registry` and each face of `carried` it has none of
/// its own for: a font the host registered goes before the document's copy.
pub(crate) fn with_carried(mut registry: Vec<FontEntry>, carried: &[FontEntry]) -> Vec<FontEntry> {
    for face in carried {
        if !registry.iter().any(|e| same_face(e, face)) {
            registry.push(face.clone());
        }
    }
    registry
}

/// [`push_font_entry`]'s rule for colour profiles, by name: the profile
/// `bytes` is not added under `name` again when the registry already ends
/// with it there. Returns whether it was added.
pub fn push_color_profile(
    registry: &mut Vec<ColorProfileEntry>,
    name: String,
    bytes: Vec<u8>,
) -> bool {
    let latest = registry.iter().rev().find(|e| e.name == name);
    if latest.is_some_and(|e| e.bytes == bytes) {
        return false;
    }
    registry.push(ColorProfileEntry { name, bytes });
    true
}

/// One-time facts about a loaded document. Sent to the main thread
/// on a successful `LoadDocument` so the navigator + page count UI
/// can render before the first page is rasterised.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DocumentHandle {
    /// Stable id assigned by the worker; used by the main thread when
    /// addressing operations to a specific document (the worker may
    /// hold more than one document open in the future).
    pub doc_id: String,
    /// Total page count. Stable for the life of the document unless
    /// a mutation explicitly inserts / deletes pages.
    pub page_count: usize,
    /// Page ids in document order. The navigator displays them as
    /// "page N" with `N = 1 + index`; the canvas uses the ids
    /// directly for cache keys.
    pub page_ids: Vec<PageId>,
    /// Per-page dimensions in points. Same length as `page_ids`.
    /// The navigator needs these to size thumbnails before any
    /// rasterisation has happened.
    pub page_sizes_pt: Vec<(f32, f32)>,
    /// v77 (engine ADR 1011) — each page's top-left on the canvas (its
    /// artboard position), pt; same length as `page_ids`. A page nobody
    /// placed has its default slot: its spread's pages side by side, the
    /// spreads stacked down the canvas. Additive: an older worker omits it.
    #[serde(default)]
    pub page_origins_pt: Vec<(f32, f32)>,
    /// Aggregate counts for debugging / UI badges.
    pub stats: DocumentStats,
    /// Plan-2 §8.3 — ruler guides per page. The overlay renders
    /// these and the snap pass treats them as targets. Total volume
    /// is small (real docs ship a few dozen at most) so we ship them
    /// inline on the handle rather than paging via a separate
    /// request.
    #[serde(default)]
    pub ruler_guides: Vec<RulerGuideWire>,
    /// v80 (engine ADR 1305) — what the opened document does not carry or
    /// show as its source did (`CanvasModel::import_losses`): an import
    /// report's entries, `idml.import.<what>` codes with their items and
    /// pages. Empty for a document that keeps everything; additive.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(type = "LossEntry[]", optional)]
    pub losses: Vec<LossEntry>,
    /// v84 (engine ADR 1314) — the pages are a provisional composition (a
    /// progressive load): only `composedPages` are laid out, and those as a
    /// reduced document lays them out; `ComposeNext` steps until the whole
    /// document's build replaces them. Absent (false) for a final document.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub provisional: bool,
    /// v84 (engine ADR 1314) — while `provisional`, the pages composed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub composed_pages: Vec<PageId>,
    /// v91 (engine ADR 1389) — the faces the text asks for that no face
    /// serves, with the face that sets them instead: the load's font
    /// alerts, known before the first page is drawn.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub font_alerts: Vec<crate::channel::FontAlert>,
    /// v91 (engine ADR 1389) — the document's revision as loaded: what the
    /// revisions of the replies that change it count on from.
    #[serde(default)]
    #[tsify(optional)]
    pub revision: u64,
}

/// Plan-2 §8.3 — wire shape of a ruler guide. `page_id` matches one
/// of `DocumentHandle::page_ids`. `orientation` is "vertical" (snaps
/// on x) or "horizontal" (snaps on y); `location` is the page-local
/// coord on the perpendicular axis.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RulerGuideWire {
    pub page_id: PageId,
    pub orientation: GuideOrientationWire,
    pub location: f32,
    /// v93 (engine ADR 1398) — the guide is locked.
    #[serde(default)]
    pub locked: bool,
    /// v93 (engine ADR 1011, amendment 3) — a guide of the whole spread
    /// (IDML `FitToPage="false"`): drawn across every page of its spread
    /// and the pasteboard beside them; `pageId` is the page `location` is
    /// measured from. Additive; an older worker omits it (a page guide).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub spread: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Tsify, PartialEq, Eq)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum GuideOrientationWire {
    Vertical,
    Horizontal,
}

/// Structural counts. The main thread surfaces these in the debug
/// HUD. Mirrors `paged-renderer::PipelineStats` but lives in serde-
/// friendly form so it can cross the message channel.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct DocumentStats {
    pub spreads: usize,
    pub pages: usize,
    pub frames: usize,
    pub stories: usize,
    pub paragraphs: usize,
    pub runs: usize,
    pub glyphs: usize,
    pub lines: usize,
    /// panels.md gap 1 — number of distinct stories whose text
    /// overflows the last frame in its chain (overset). Derived from
    /// the build's `OversetTextDropped` diagnostics, not from
    /// `PipelineStats`, so `DocumentStats::from(&PipelineStats)`
    /// leaves this 0 and the `handle()` builder backfills it from the
    /// document's render diagnostics. Drives the Preflight panel's
    /// "N overset stories" badge.
    #[serde(default)]
    pub overset_stories: usize,
}

/// What `CanvasModel::apply_mutation` returns on success. The
/// `applied_seq` is the monotone id the worker assigns; `page_ids`
/// lists pages the caller must invalidate in its LOD cache; the
/// `inverse` is the op to push onto the undo log.
#[derive(Debug, Clone)]
pub struct MutationOutcome {
    pub applied_seq: u64,
    pub page_ids: Vec<PageId>,
    pub inverse: crate::mutate::TextOp,
    /// Editor-ops — the element a structural insert created; `None` for
    /// every other kind. A page is not an element: the pages a mutation
    /// created are [`Self::created_pages`]. Threaded into the
    /// `MutationApplied` reply so the editor can select the fresh element.
    pub created_id: Option<crate::element_selection::ElementId>,
    /// Editor-ops — `true` when the page LIST changed (insert /
    /// delete / resize page); the reply then carries the refreshed
    /// per-page sizes.
    pub page_structure_changed: bool,
    /// v38 (Wave 2, C-2 / S-05) — content-box reflow, populated ONLY
    /// when the applied mutation was a `Mutation::ResizeFrame` (a
    /// content-box change). `None` for every other mutation kind —
    /// crucially including `MoveFrame` / `SetGroupTransform` and any
    /// transform-only edit, which change display geometry but must NOT
    /// re-paginate (the §8.5 resize-vs-transform distinction). The
    /// dispatch threads this onto `MutationApplied.reflow`.
    pub reflow: Option<crate::channel::FrameReflowInfo>,
    /// Every element this mutation minted, in mint order, each with the
    /// C-15 handle that named it. A `Batch` fills it, and so does a
    /// `DuplicateElements` (one clone per source); any other single
    /// mutation leaves it empty, because `created_id` already names its
    /// one mint.
    /// Threaded onto `MutationApplied::minted` so a caller that authors
    /// through batches can address what it just made.
    pub minted: Vec<crate::channel::MintedElement>,
    /// The body pages this mutation created, in creation order: an
    /// `InsertPage`'s page and a `DuplicatePage`'s copy, alone or inside
    /// a `Batch`. A page the same batch deleted again is not listed.
    /// Threaded onto `MutationApplied::created_pages`.
    pub created_pages: Vec<PageId>,
    /// The page items whose own properties this mutation wrote, when the
    /// engine can name them all ([`changed_element_ids`]); `None` when it
    /// cannot (the caller then treats every item as possibly changed).
    /// Threaded onto `MutationApplied::changed_ids`.
    pub changed_ids: Option<Vec<crate::element_selection::ElementId>>,
}

/// S-13 — result of [`CanvasModel::measure_text`]. All fields in
/// POINTS. `advance` is the shaped horizontal advance of the run
/// (kerning and standard ligatures per the default feature set).
/// `ascender` and `descender` are the face's design metrics scaled to
/// `size_pt`; `descender` is negative per the OpenType convention (it
/// sits below the baseline). Backs the `measure_text` query on the wasm
/// surface, from which the paged.sheet plugin sizes native-table rows
/// and columns.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TextMetrics {
    pub advance: f32,
    pub ascender: f32,
    pub descender: f32,
}

/// Editor-ops — document defaults for newly-created objects. The
/// whole triple is replaced by `Mutation::SetDocumentDefaults`;
/// `None` means no fill / no stroke / engine-default weight.
#[derive(Debug, Clone, Default)]
pub struct DocumentDefaults {
    pub fill_color: Option<String>,
    pub stroke_color: Option<String>,
    pub stroke_weight: Option<f32>,
}

/// Phase B — frame-mutation analogue of [`MutationOutcome`]. Carries
/// the full `AppliedOperation` (op + inverse + invalidation hint)
/// rather than just the inverse text op, since frame mutations come
/// from the canonical `paged_mutate` log.
#[derive(Debug, Clone)]
pub struct FrameMutationOutcome {
    pub applied_seq: u64,
    pub page_ids: Vec<PageId>,
    pub applied: paged_mutate::AppliedOperation,
    /// v0.71.13 — the content-box reflow a gesture commit reports
    /// (`GestureCommitted.reflow`): set by `commit_gesture` for a resize
    /// of one frame, `None` from every other path.
    pub reflow: Option<crate::channel::FrameReflowInfo>,
}

/// What `CanvasModel::undo` / `redo` return.
#[derive(Debug, Clone)]
pub struct UndoOutcome {
    /// `applied_seq` of the mutation being reversed (undo) or
    /// re-applied (redo).
    pub undone_seq: u64,
    /// Newly assigned `applied_seq` for the undo/redo operation
    /// itself.
    pub applied_seq: u64,
    pub page_ids: Vec<PageId>,
    /// Phase 4 Step 3 — story id touched by the undo/redo, used by
    /// the wasm dispatch to scope GPU cache invalidation. None when
    /// the op carries no story id (frame moves, page inserts) —
    /// reserved for later mutation types.
    pub affected_story_id: Option<String>,
    /// Engine ADR 1517 — the text the step changed, as it stands now: the
    /// text that came back, or the place of the text that went. The caret
    /// belongs at its end. `None` when the step holds no text edit.
    pub text_selection: Option<crate::selection::ContentSelection>,
}

/// A frame mutation the apply layer refused, as a worker error: a target
/// that is not in the document is `NotFound` (finding CLI-5), anything
/// else keeps the apply layer's words.
fn frame_mutation_error(e: paged_mutate::OperationError) -> crate::channel::WorkerError {
    use paged_mutate::OperationError as E;
    // A batch's refusal is its child's: unwrap to the cause.
    fn cause(e: &E) -> &E {
        match e {
            E::BatchFailed { source, .. } => cause(source),
            other => other,
        }
    }
    match cause(&e) {
        E::NodeNotFound(node) => crate::channel::WorkerError::NotFound {
            what: node_address(node),
        },
        E::NotPermitted { permission, target } => crate::channel::WorkerError::NotPermitted {
            permission: permission.clone(),
            target: target.clone(),
        },
        E::Locked { node, action } => crate::channel::WorkerError::Locked {
            node: node_address(node),
            action: action.clone(),
        },
        // Engine ADR 1393 — the same refusal; the layer is named in the
        // action, and X-Ray's lock facts carry it as a reason.
        E::LayerLocked {
            node,
            layer,
            action,
        } => crate::channel::WorkerError::Locked {
            node: node_address(node),
            action: format!("{action} (it is on the locked layer \"{layer}\")"),
        },
        E::NonFinite { field } => crate::channel::WorkerError::NonFinite {
            field: field.clone(),
        },
        _ => crate::channel::WorkerError::NotImplemented {
            what: format!("frame mutation failed: {e}"),
        },
    }
}

/// Which page items a session may select (see `CanvasModel::selectability`).
pub(crate) enum Selectability {
    All,
    None,
    ByItem(
        Box<paged_template::PolicyIndex>,
        paged_template::SessionPolicy,
    ),
}

impl Selectability {
    pub(crate) fn allows(&self, self_id: &str) -> bool {
        match self {
            Selectability::All => true,
            Selectability::None => false,
            Selectability::ByItem(index, session) => index
                .effective(session, Some(self_id))
                .has(paged_template::Permission::Select),
        }
    }
}

/// A node id spelled as the object model's `kind:id` address where it has
/// one (`oval:u99`), else its debug form.
fn node_address(node: &paged_mutate::NodeId) -> String {
    use paged_mutate::NodeId;
    match node {
        NodeId::TextFrame(id) => format!("textFrame:{id}"),
        NodeId::Rectangle(id) => format!("rectangle:{id}"),
        NodeId::Oval(id) => format!("oval:{id}"),
        NodeId::Polygon(id) => format!("polygon:{id}"),
        NodeId::GraphicLine(id) => format!("graphicLine:{id}"),
        NodeId::Group(id) => format!("group:{id}"),
        NodeId::Spread(id) => format!("spread:{id}"),
        NodeId::Page(id) => format!("page:{id}"),
        NodeId::Story(id) => format!("story:{id}"),
        NodeId::Layer(id) => format!("layer:{id}"),
        other => format!("{other:?}"),
    }
}

impl From<&pipeline::PipelineStats> for DocumentStats {
    fn from(s: &pipeline::PipelineStats) -> Self {
        Self {
            spreads: s.spreads,
            pages: s.pages,
            frames: s.frames,
            stories: s.stories,
            paragraphs: s.paragraphs,
            runs: s.runs,
            glyphs: s.glyphs,
            lines: s.lines,
            // Backfilled by `CanvasModel::handle()` from the build's
            // overset diagnostics (PipelineStats doesn't track which
            // *stories* overflowed, only the dropped-line count).
            overset_stories: 0,
        }
    }
}

/// Engine ADR 1343, amendment 1 — the plug-in a script run acts for
/// (`paged.runAs`): a label it writes in the plug-ins' namespace is its own
/// `x-paged:<plugin>`, never another plug-in's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptCaller {
    pub plugin: String,
}

/// Container parts by path, as a step leaves them.
pub(crate) type PendingParts = Vec<(String, Vec<u8>)>;

/// The worker's view of a single loaded document plus all derived
/// canvas state.
///
/// Today this is a thin wrapper: store the parsed scene + the most
/// recent `BuiltDocument`. Tomorrow (Phase 3) the `BuiltDocument`
/// becomes a salsa-tracked derived value and incremental Tier 2
/// runs against checkpoints stored alongside `scene`.
pub struct CanvasModel {
    doc_id: String,
    pub(crate) scene: Document,
    /// The raw IDML source archive this model was imported from (mimetype +
    /// decompressed entries), or `None` for a natively-created / native-only
    /// document. Held here rather than on the scene `Document` so the model
    /// stays IDML-free (N9); the parts door reads container parts from it.
    pub(crate) source_archive: Option<idml_import::SourceArchive>,
    /// What the import dropped or could not restore (engine ADR 1057: a
    /// theme link edited outside paged), one line each.
    pub(crate) import_notes: Vec<String>,
    /// W3.B2 — the IDML bytes this model was parsed from, retained so
    /// `export_idml` can hand them to `idml_export::write_idml` as the
    /// carry-through source package (it patches only the model-owned
    /// Spreads/Stories and copies every other entry verbatim, so it
    /// needs the original ZIP container, not just the parsed scene).
    /// Memory cost: one *compressed* IDML package copy — typically a
    /// few MB at most. Cleared/replaced on every `load` (a fresh
    /// `CanvasModel` ⇒ fresh bytes), so it never accumulates.
    pub(crate) source_idml: Vec<u8>,
    /// The highest `u<hex>` id any ENTRY NAME of the source package
    /// carries (`Stories/Story_u…`, `Spreads/Spread_u…`, …). A
    /// checkpoint keeps parts for stories the model no longer holds, and
    /// a minter that floored on the model alone reused their ids: the
    /// annual's sheet-chart table was minted as `Story/u937` beside a
    /// stale `Story_Story_u937.xml` holding a prose paragraph, and the
    /// exporter then patched that part as the table's source
    /// (2026-09-06). Every mint clears this floor too.
    pub(crate) source_id_floor: u64,
    /// `.paged` container — plugin-owned parts (`paged/<plugin>/<id>/…`)
    /// ADDED or UPDATED since load. The parts present in the loaded file
    /// already ride in `source_idml` and round-trip via the carry-through
    /// writer; this map is the new/updated overlay `export_paged` appends.
    /// Survives gestures/undo (outside the mutation channel); a reload
    /// re-seeds from the freshly-loaded container. The `host.parts` SDK
    /// door gates writes to a plugin's own `paged/<plugin-id>/…` namespace.
    paged_parts: std::collections::BTreeMap<String, Vec<u8>>,
    /// v66 — `paged/` parts DELETED since load (`DeletePagedPart`). A part
    /// the loaded container carries rides in `source_idml`, so deleting it
    /// from the overlay alone would resurrect it on the next save; the
    /// tombstone hides it from read/list and `export_paged` drops it. A
    /// later write of the same path lifts the tombstone.
    paged_part_tombstones: std::collections::BTreeSet<String>,
    /// Parts written and deleted since load: changes of the file outside the
    /// undo history ([`Self::saved_mark`]).
    part_writes: u64,
    /// v66 — tile patches that had to copy a shared scene image
    /// (`patch_scene_image_as`); a count for budgets and tests.
    scene_image_copies: u64,
    /// Shared with [`Self::export_build`]'s callers when the model is
    /// opened for output; this model's alone otherwise.
    pub(crate) built: std::rc::Rc<BuiltDocument>,
    /// [`CanvasOptions::for_output`].
    for_output: bool,
    /// Index from `PageId` to `BuiltDocument::pages` position. Built
    /// once at load and refreshed after every rebuild. Worker callers
    /// (display-list-for-page, snapshot rendering, hit-test) all key
    /// by id; the linear-scan fallback on `BuiltDocument::page` is
    /// fine in absolute terms but salsa-shaped lookups should be O(1).
    page_index: HashMap<PageId, usize>,
    /// C-1 — plugin scene layers keyed by frame `Self` id. Ephemeral
    /// render-time content (not part of the document / not in `source_idml`):
    /// a plugin submits a vector `SceneLayer` via `SubmitSceneLayer` and the
    /// next rebuild lowers it inside the matching frame. Survives gestures /
    /// undo (it's outside the mutation channel) but not a document reload.
    scene_layers: HashMap<String, paged_compose::SceneLayer>,
    /// The frames whose scene layer came through the binary scene-image
    /// door: one image that is the frame's picture as the module has it,
    /// so the placed picture is not painted under it (engine ADR 108).
    scene_pictures: std::collections::HashSet<String>,
    /// C-34 — which plugin submitted the scene layer on each frame, for
    /// the callers that name themselves. Populated only by
    /// `set_scene_layer_as`; a `None` caller records no ownership, so
    /// the gate degrades to today's behaviour rather than locking a
    /// frame nobody claimed.
    scene_layer_owner: HashMap<String, String>,
    /// C-6 (I-06) — image-resource claims + budgeted LRU tile cache.
    /// Ephemeral render-time content like `scene_layers`: a plugin claims
    /// a frame's image (`ClaimImageResource`), submits pyramid tiles
    /// (`SubmitResourceTiles`), and the next rebuild assembles the cached
    /// tiles inside the frame at the mip level matching the camera scale.
    /// Survives gestures / undo (outside the mutation channel) but not a
    /// document reload (the plugin re-claims).
    resource_tiles: crate::resource_tiles::ResourceTileStore,
    /// C-6 — the camera scale (px-per-pt) the next rebuild assembles
    /// resource tiles at, used only to pick the pyramid mip level. The
    /// editor pushes its live camera scale here before a build; `1.0`
    /// (full resolution) until set.
    resource_render_scale: f32,
    /// Owned option inputs. `PipelineOptions` borrows from these on
    /// every rebuild; storing them owned keeps the worker self-contained.
    /// The fallback face is shared with the resolver and the font table
    /// built over it (engine ADR 1318).
    font_bytes: Option<bytes::Bytes>,
    /// Named per-family payloads consulted via `BytesResolver` during
    /// every (re)build. Owned by the model so the assets resolver
    /// borrowed in `PipelineOptions` doesn't need lifetimes leaking out.
    font_registry: Vec<FontEntry>,
    /// Engine ADR 1535 — the faces the document's own container carries.
    /// The registry holds each one it has no face of its own for.
    carried_fonts: Vec<FontEntry>,
    /// v70 — the scene-scoped faces ([`CanvasOptions::scene_font_registry`])
    /// and the resolver built over them (no default font: a miss falls
    /// through to the document registry). Read by scene-layer text ONLY —
    /// never by the font table, `fonts()` (`isMissing`) or substitution
    /// tracing.
    scene_font_registry: Vec<FontEntry>,
    scene_font_resolver: Option<BytesResolver>,
    /// [`CanvasOptions::asset_source`].
    asset_source: Option<std::sync::Arc<dyn paged_renderer::AssetSource>>,
    icc_bytes: Option<Vec<u8>>,
    /// Concept 2 — the load-time profile bytes (explicit
    /// `CanvasOptions::cmyk_icc_profile` or the designmap-name
    /// registry hit). `SetColorSettings { cmyk_profile_name: None }`
    /// restores these.
    initial_icc_bytes: Option<Vec<u8>>,
    /// Concept 2 — named profile registry (name → ICC bytes).
    color_profiles: std::collections::BTreeMap<String, Vec<u8>>,
    /// Concept 2 — active colour-management settings.
    pub color_settings: ColorSettingsState,
    /// Concept 2 — active soft-proof state (`None` = proofing off).
    proof_state: Option<ProofState>,
    /// Concept 2 (Ink Manager) — per-spot output-time settings,
    /// keyed by the spot swatch's `Color/<id>`. Never edits the
    /// swatch (AC-8); consumed by Concept 3's separations encoding.
    ink_settings: std::collections::BTreeMap<String, InkSetting>,
    /// Concept 2 (Ink Manager) — prefer spot Lab primaries over
    /// CMYK alternates in preview resolution.
    use_standard_lab_for_spots: bool,
    /// Concept 2 — lazily-built CMM for preview/compute reads
    /// (transform creation is expensive; the SwatchPicker previews
    /// every swatch per refresh). Cleared by `SetColorSettings`.
    cmm_cache: std::cell::RefCell<Option<std::rc::Rc<paged_color::IccCmm>>>,
    /// Engine ADR 1551 — the container parts the composites of the step being
    /// applied leave behind; none while no step applies.
    pending_parts: std::cell::RefCell<Option<PendingParts>>,
    /// §21 advanced prepress — memoised `inkCoverage` collection,
    /// keyed on `rebuild_stats.rebuilds`. Producing it rasterises
    /// every page, so unlike every other collection it must not be
    /// recomputed on each re-fetch. Keying on the monotone rebuild
    /// counter means there is no invalidation site to remember: any
    /// path that reaches `rebuild_after_mutation` invalidates it.
    ink_coverage_cache: std::cell::RefCell<Option<(u64, Vec<crate::channel::InkCoverageSummary>)>>,
    /// ADR 205 — the document as the exports draw it (no editor-only
    /// markers, the working space, full-resolution resources), built on
    /// the first snapshot that asks for it and kept for the build
    /// generation it was made from. Dropped by every rebuild.
    export_build_cache: std::cell::RefCell<Option<(u64, std::rc::Rc<BuiltDocument>)>>,
    /// Phase 3 Item 6 — content hash of the scene at load time.
    /// Drives determinism tests: replaying the recorded mutation log
    /// against the same `initial_state_hash` must produce a matching
    /// post-state hash.
    initial_state_hash: [u8; 32],
    /// Monotone counter assigned by the worker for each successfully
    /// applied mutation. The main thread matches against its own
    /// `client_seq` via the `MutationApplied` reply.
    last_applied_seq: u64,
    /// Active text selection mirrored from the main thread.
    pub current_selection: Option<crate::selection::ContentSelection>,
    /// Editor-ops — document defaults for newly-created objects
    /// (`InsertFrame` / `InsertLine` / `InsertPath`). App-level state
    /// written by `Mutation::SetDocumentDefaults`: not undoable, never
    /// enters the Operation log, surfaced through `DocumentMeta`.
    pub document_defaults: DocumentDefaults,
    /// Phase A — active element selection (frames, images, vectors).
    /// Mirrored from the main thread, never enters the Operation log.
    /// Survives mutations and re-layout; the main thread is responsible
    /// for clearing entries whose target was removed.
    pub element_selection: crate::element_selection::ElementSelection,
    /// Phase B — in-flight gesture (translate / future resize / rotate).
    /// Only one gesture is active at a time; `begin_gesture` errors on
    /// re-entry. None when no drag is happening.
    pub(crate) active_gesture: Option<crate::gesture::GestureSession>,
    /// The scale the document is on screen at ([`Self::set_view_scale`]);
    /// `None` when it is on no screen.
    pub(crate) view_scale: Option<f32>,
    /// Monotone counter for `GestureHandle` allocation. Bumped on
    /// every successful `begin_gesture`. Persists across cancels so a
    /// stale handle from a previous gesture can never collide with a
    /// fresh one.
    pub(crate) next_gesture_handle: u64,
    /// Phase 3 Item 7 — undo log. Each entry holds the op + inverse
    /// + the applied_seq that was assigned at apply time.
    applied_log: Vec<AppliedRecord>,
    /// Phase 3 Item 7 — redo stack. Populated by `undo()`; consumed
    /// by `redo()`. Cleared when a new mutation lands (standard
    /// editor convention).
    redo_log: Vec<AppliedRecord>,
    /// Engine ADR 1004 — the `applied_seq` of the undo entry a follow-up
    /// write may still join (`amend_with`): set by every forward push onto
    /// `applied_log`, cleared by an undo and a redo. An entry a redo put
    /// back, or one an undo uncovered, is never amendable.
    amend_anchor: Option<u64>,
    /// v80 (engine ADR 1304) — the run of coalescing writes the last step
    /// belongs to: its key and the step's `applied_seq`.
    coalesce: Option<(String, u64)>,
    /// Engine ADR 1004 (amendment 2026-10-23) — `(folded, amended)`: the
    /// seq an amend gave a step, and the seq the step had before. A script
    /// session reported the seq of a host commit made while it waited; when
    /// a follow-up write amended that commit before the script resumed, the
    /// fold must still know the step for the script's own. Newest last,
    /// capped at [`AMEND_ORIGINS_CAP`].
    amend_origins: Vec<(u64, u64)>,
    /// How many undos and redos ran (engine ADR 1004 amendment): a run
    /// of writes that moved the history is not one step an amend may join.
    history_moves: u64,
    /// Phase 4 Step 1 — persistent per-paragraph layout cache.
    /// Installed on every rebuild via `paged_text::cache::with_layout_cache`
    /// so unchanged paragraphs short-circuit Knuth-Plass on
    /// mutation-driven rebuilds. Survives across mutations.
    layout_cache: paged_text::LayoutCache,
    /// Phase 4 Step 3 — map of story id → page ids the story's
    /// frame chain touches. Built after every rebuild. Used by
    /// `apply_mutation` to compute the dirty page set for the GPU
    /// scene cache invalidation hint.
    story_pages: HashMap<String, Vec<PageId>>,
    /// Perf-S — persistent `URI → DecodedImage` cache shared across
    /// rebuilds. Threaded into `PipelineOptions::image_decode_cache`
    /// on every `rebuild_after_mutation` so gesture-driven rebuilds
    /// don't re-decode placed images. Per the corrected perf
    /// investigation, image decoding isn't actually the bottleneck
    /// in the current test harness; this stays as forward-looking
    /// infra for when asset resolvers wire up.
    image_decode_cache: std::cell::RefCell<HashMap<String, paged_compose::DecodedImage>>,
    /// Engine ADR 1501 — the alpha outlines this document's contour wraps
    /// traced, kept across rebuilds.
    pub(crate) alpha_wrap_cache: paged_renderer::pipeline::geom::AlphaWrapCache,
    /// Engine ADR 1039 — built symbol definitions, per revision, kept
    /// across rebuilds.
    symbol_cache: paged_renderer::pipeline::SymbolCache,
    /// ADR 026 — generated-page counts per growing story, carried
    /// from one build to the next so an edit starts from the pages it had
    /// (usually one build) instead of growing from zero.
    grow_hint: std::cell::RefCell<HashMap<String, u32>>,
    /// Perf-FontTable — pre-built shaping table reused across every
    /// `rebuild_after_mutation`. The `FontTable::build` walk costs
    /// ~225ms on a multi-spread fixture (harvests every paragraph's
    /// cascade-resolved font key, then resolver-fetches bytes per
    /// key).
    ///
    /// It is a snapshot of the fonts the document asked for and the
    /// registry could serve when it was built, so it goes stale two
    /// ways: a font registered after load ([`Self::register_font`]),
    /// and an edit that brings in a (family, style) the table never saw
    /// (every family of a Word document poured into an empty skeleton).
    /// Either way the runs shaped in the fallback face.
    /// [`Self::refresh_font_table`] rebuilds it when either happens.
    font_table: paged_renderer::FontTable,
    /// ADR 027 plan step 2 — the CMYK display transform, rebuilt only
    /// when the profile, intent or black-point compensation changes.
    cmyk_transform_cache: paged_renderer::CmykTransformCache,
    /// Perf-MasterText — per-(master_frame_self_id, page_idx) cache
    /// of the DisplayList delta the master-text pass appends to a
    /// page. The COLD build populates this; every gesture-driven
    /// rebuild hits and skips the emit. Structural mutations clear
    /// it (handled in `apply_operation`) because the master+frame
    /// pass's path-buffer state changes when frames are added/
    /// removed and the cached relative-path-id rebase would
    /// produce visually-correct but order-divergent output. ~161ms
    /// savings per rebuild on a multi-spread fixture.
    master_text_emit_cache:
        std::cell::RefCell<HashMap<(String, usize), paged_renderer::MasterTextEmitDelta>>,
    /// Perf-BodyStory — per-(story_self_id, signature) cache of
    /// the multi-page body-story emission delta. Signature
    /// hashes the chain's frames + wrap_rects on chain pages, so
    /// a story whose chain doesn't see a change keeps hitting
    /// through a drag. Body-story emission is the largest single
    /// cost in `build_document` on a multi-spread fixture
    /// (~613ms); most stories are unaffected by any given gesture
    /// so the hit ratio is high. Cleared by `apply_operation` on
    /// structural commits.
    body_story_emit_cache:
        std::cell::RefCell<HashMap<(String, u64), paged_renderer::BodyStoryEmissionDelta>>,
    /// W1.24 (audit B18) — stats for the most recent rebuild. Refreshed
    /// by `rebuild_after_mutation` (build timing + sizes) and by the
    /// mutation entrypoints (op-apply timing). Read via
    /// `last_rebuild_stats`.
    rebuild_stats: RebuildStats,
    /// W1.24 (audit B18) — op-apply duration (ms) staged by a mutation
    /// entrypoint just before it calls `rebuild_after_mutation`, which
    /// folds it into `rebuild_stats`. Reset to 0 by every rebuild after
    /// it is consumed, so a view-state rebuild (no preceding edit) reads
    /// 0 rather than a stale value.
    pending_op_apply_ms: f64,
    /// Perf-Batch — while set, `rebuild_after_mutation` records that a
    /// rebuild is OWED and returns without building. The mixed-batch
    /// executor sets it so an N-child batch pays ONE
    /// `pipeline::build_document` instead of N.
    ///
    /// The rebuild is what a mutation actually costs: it walks the whole
    /// document, so it scales with content rather than with the edit
    /// (measured on a 134-page book: ~16 ms native, ~14 s in wasm, per
    /// operation). Every compound authoring gesture — insert a frame,
    /// pour its text, style it, put it on a layer — used to pay that
    /// per child.
    pub(crate) rebuild_deferred: bool,
    /// Engine ADR 1040 — set while a tracked text edit's lowered batch
    /// applies, so its own untracked children are not lowered again.
    tracked_lowering: bool,
    /// Set by a deferred `rebuild_after_mutation`; consumed by the one
    /// build the batch executor runs when its children are done. A batch
    /// whose children changed nothing owes nothing and builds nothing.
    rebuild_owed: bool,
    /// C-79 — while set, [`Self::push_applied`] does not evict. The
    /// mixed-batch executor holds the cap while its children log their
    /// records, then collapses them into ONE entry and applies the cap
    /// to that. Evicting mid-batch shifted the batch's own records under
    /// the `log_base` it collapses (and rolls back) from: against a full
    /// log a five-child batch became five undo steps, and a batch larger
    /// than the cap lost its first children to eviction outright, so no
    /// undo could remove them.
    applied_log_cap_held: bool,
    /// Engine ADR 1030 — how many undo steps the log keeps
    /// ([`Self::set_history_depth`]); `MAX_APPLIED_LOG` by default.
    history_depth: usize,
    /// Engine ADR 1030 — how many steps the depth has evicted since the
    /// document opened: while `0`, undoing every step reaches the opened
    /// document.
    evicted_steps: usize,
    /// ADR 027 §4 — when set, every rebuild is checked against a
    /// cold build ([`Self::digest_gate_check`]) and a difference panics.
    /// Seeded from `PAGED_DIGEST_GATE=1`; a CI / debug lane only.
    digest_gate: bool,
    /// ADR 027 plan step 3 — each story's settled keep-option
    /// breaks, seeding the next build's keeps fixpoint.
    keep_seeds: paged_renderer::KeepSeedStore,
    /// Story id → first paragraph a text edit changed since the last
    /// build: the part of a story whose keep breaks may be reused.
    /// Consumed by the rebuild.
    pending_keep_hints: HashMap<String, u32>,
    /// A committed edit may have changed which fonts the document asks
    /// for: the next real rebuild checks the font table against the
    /// scene first ([`Self::refresh_font_table`]). Gesture rebuilds
    /// (drags) never set it, so they never pay the walk.
    font_check_owed: bool,
    /// ADR 027 plan step 6 — each story's previous emission with a
    /// mark per paragraph, so an edited story resumes at the edit and stops
    /// early.
    story_resume: paged_renderer::StoryResumeStore,
    /// Story id → the paragraphs the ONE text edit since the last build
    /// changed. A second edit of the same story before the rebuild drops
    /// it (and the story's records). Consumed by the rebuild.
    pending_edit_spans: HashMap<String, paged_renderer::EditSpan>,
    /// Bumped by every rebuild; a resume record is never read back in the
    /// build that wrote it.
    build_generation: u64,
    /// v67 (RFI C-68) — the session's snapping preferences, shared by
    /// every gesture and by `RequestSnapPoint`.
    pub(crate) snap_settings: crate::snap_point::SnapSettings,
    /// v77 (editor ADR 287) — how the screen draws the document. Session
    /// state; no build reads it, only the screen's rasterization.
    pub(crate) view_settings: crate::view::ViewSettings,
    /// v75 — the session's role and overrides; the document's template
    /// policy applies through them (engine ADR 1000). Session state.
    pub(crate) session_policy: paged_template::SessionPolicy,
    /// Engine ADR 1343, amendment 1 — the plug-in a script run acts for
    /// (`paged.runAs`), set by the script runtime around each of its calls
    /// into the model: its label writes are held to its own namespace,
    /// whatever the mutation names as its caller.
    pub(crate) script_caller: Option<ScriptCaller>,
    /// v67 — every page's snap targets for one build, rebuilt lazily when
    /// `build_generation` moves on (and held still for a whole gesture,
    /// whose preview rebuilds on every tick).
    pub(crate) snap_index: Option<crate::snap_point::SnapIndex>,
    /// ADR 027 plan step 7 — the previous build's print of each
    /// master-text emission, so a re-emitted master with the same output
    /// leaves its page clean.
    emission_prints: paged_renderer::EmissionPrints,
    /// What the commits since the last build allow the dirty-page set to
    /// narrow to (see [`DirtyScope`]).
    pending_dirty_scope: DirtyScope,
    /// The pages the last build changed, by index ([`Self::dirty_page_ids`]).
    last_dirty_pages: Vec<usize>,
    /// Whether `last_dirty_pages` was narrowed below every page.
    last_dirty_narrowed: bool,
    /// v0.71.13 — while armed ([`Self::begin_page_change_tracking`]), the union
    /// of every build's dirty pages since: what a script run reports as
    /// `ScriptResult.page_ids`.
    page_changes: Option<std::collections::BTreeSet<PageId>>,
    /// Engine ADR 1314 — while the composition is provisional, which pages
    /// (by index) a provisional build has composed; `None` once the whole
    /// document's build is the model's (every load but a progressive one,
    /// and every rebuild).
    composed: Option<Vec<bool>>,
}

/// W1.24 (audit B18) — per-rebuild timing + size instrumentation.
///
/// Captured by `rebuild_after_mutation` (and the initial `load`) on every
/// pipeline run so native callers can read "the last relayout took X ms
/// over N pages" without wiring a `Clock` of their own, and the wasm
/// dispatch can fold the breakdown onto the wire `LayoutCacheStats`
/// additively. Timing uses the same monotonic-on-native /
/// `js_sys::Date::now`-on-wasm source the crate's `phase_*` helpers use,
/// so it compiles and runs on `wasm32` (no `std::time::Instant`, which
/// panics there).
///
/// `op_apply_ms` is filled by the mutation entrypoints (`apply_mutation`
/// / `apply_operation` / `undo` / `redo`) which own the scene edit that
/// precedes the rebuild; `rebuild_after_mutation` only knows `build_ms`,
/// so it leaves `op_apply_ms` at its prior value. Read the pair together
/// via `last_rebuild_stats`.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct RebuildStats {
    /// Wall-clock of the `pipeline::build_document` call inside the most
    /// recent rebuild, in milliseconds.
    pub build_ms: f64,
    /// Wall-clock of the scene-edit (`paged_mutate::apply` /
    /// `crate::mutate::apply`) that preceded the rebuild, in
    /// milliseconds. 0.0 for the initial `load` (no edit) and for
    /// rebuilds triggered by view-state changes (colour settings).
    pub op_apply_ms: f64,
    /// Pages in the freshly built document.
    pub pages: usize,
    /// `PipelineStats::paragraphs` — relayout cost scales with this.
    pub paragraphs: usize,
    /// Monotone count of rebuilds this model has run (initial load = 1).
    /// Lets a HUD show "rebuild #K" and tests assert monotonicity.
    pub rebuilds: u64,
    /// Undo-log depth right after this rebuild (the B19 cap is visible
    /// here: it never exceeds `MAX_APPLIED_LOG`).
    pub applied_log_len: usize,
}

/// Phase 4 Step 3 — build `story_id → Vec<PageId>` from the freshly
/// built document by walking every page's `story_layout` and grouping
/// LineLayout entries by story. Pages preserve their order; each
/// story's `Vec<PageId>` is in first-appearance order without
/// duplicates.
/// Cheap-but-coarse perf instrumentation. On wasm32 we use
/// `js_sys::Date::now()` because std::time::Instant panics. On native
/// we use Instant. Output goes to `tracing::info!` (web console on
/// wasm via `tracing-subscriber`'s wasm hook) and to a `console.log`
/// fallback so the line is also visible in DevTools.
#[cfg(target_arch = "wasm32")]
fn phase_now() -> f64 {
    js_sys::Date::now()
}
#[cfg(not(target_arch = "wasm32"))]
fn phase_now() -> std::time::Instant {
    std::time::Instant::now()
}

#[cfg(target_arch = "wasm32")]
fn phase_log(label: &str, start: f64) {
    let ms = js_sys::Date::now() - start;
    web_sys::console::log_1(&format!("[paged-canvas perf] {label}: {ms:.0} ms").into());
}
#[cfg(not(target_arch = "wasm32"))]
fn phase_log(label: &str, start: std::time::Instant) {
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    tracing::info!("[paged-canvas perf] {label}: {ms:.0} ms");
}

/// W1.24 (audit B18) — milliseconds elapsed since `start`, read from the
/// same monotone source as `phase_log` but RETURNED (not logged) so the
/// `RebuildStats` capture can store it. Wasm uses `js_sys::Date::now`
/// (sub-ms resolution is fine for HUD-grade timing); native uses the
/// monotonic `Instant`. Never panics on `wasm32`.
#[cfg(target_arch = "wasm32")]
fn phase_elapsed_ms(start: f64) -> f64 {
    js_sys::Date::now() - start
}
#[cfg(not(target_arch = "wasm32"))]
fn phase_elapsed_ms(start: std::time::Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.0
}

/// The highest `u<hex>` id spelled by an entry name of `package`
/// (`Stories/Story_u12.xml`, `Stories/Story_Story_u12.xml`,
/// `Spreads/Spread_u12.xml`, `MasterSpreads/MasterSpread_u12.xml`), or 0
/// when the bytes are not a readable package. See
/// `CanvasModel::source_id_floor`.
pub(crate) fn source_id_floor(package: &[u8]) -> u64 {
    let Ok(mut zip) = zip::ZipArchive::new(std::io::Cursor::new(package)) else {
        return 0;
    };
    let mut max = 0u64;
    for i in 0..zip.len() {
        let Ok(entry) = zip.by_index(i) else {
            continue;
        };
        let Ok(name) = entry.name() else {
            continue;
        };
        let stem = match name.rsplit_once('/') {
            Some((_, stem)) => stem,
            None => continue,
        };
        let stem = stem.strip_suffix(".xml").unwrap_or(stem);
        // The id is the last `_`-separated piece (`Story_Story_u12` → `u12`).
        let id = stem.rsplit('_').next().unwrap_or(stem);
        if let Some(n) = paged_mutate::ids::u_hex_number(id) {
            max = max.max(n);
        }
    }
    max
}
