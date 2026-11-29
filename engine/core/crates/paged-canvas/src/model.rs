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
/// Engine ADR 1022 — Word's fields, cross-references, tables of contents.
#[path = "word_structure.rs"]
pub(crate) mod word_structure;

mod apply;
mod build;
mod collections;
mod color;
mod element_properties;
mod fonts;
mod history;
mod load;
mod lowering;
mod package;
mod properties;
mod property_entries;
mod query;
mod resources;
mod scene_geometry;
mod scene_layers;
mod session;
mod structure;
#[cfg(test)]
mod tests;

use self::apply::*;
pub use self::build::*;
use self::color::*;
pub use self::fonts::*;
pub use self::history::*;
use self::property_entries::*;
pub(crate) use self::resources::*;
pub(crate) use self::scene_geometry::*;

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
}

/// Concept 2 (Ink Manager) — one ink's output-time settings.
#[derive(Debug, Clone, Default)]
pub struct InkSetting {
    pub convert_to_process: bool,
    pub alias_to: Option<String>,
}

/// Concept 2 — resolved soft-proof condition. The bytes are cloned
/// out of the profile registry at SetProofSetup time so a later
/// re-registration doesn't silently change the active proof.
#[derive(Debug, Clone)]
struct ProofState {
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
    pub bytes: Vec<u8>,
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
    /// placed has its slot in the default vertical stack. Additive: an
    /// older worker omits it and the host stacks the pages itself.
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

/// Editor-ops — the element a structural-insert Operation created,
/// mapped to the channel's `ElementId` so the `MutationApplied` reply
/// can carry it (the editor selects the fresh element).
/// B-04 — leaf ElementId -> NodeId (groups and non-page-item ids map
/// to None and reject wire-side). Used by the plugin-metadata carrier,
/// which targets leaf page items only.
fn element_to_leaf_node_id(
    id: &crate::element_selection::ElementId,
) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    Some(match id {
        ElementId::TextFrame(s) => paged_mutate::NodeId::TextFrame(s.clone()),
        ElementId::Rectangle(s) => paged_mutate::NodeId::Rectangle(s.clone()),
        ElementId::Oval(s) => paged_mutate::NodeId::Oval(s.clone()),
        ElementId::GraphicLine(s) => paged_mutate::NodeId::GraphicLine(s.clone()),
        ElementId::Polygon(s) => paged_mutate::NodeId::Polygon(s.clone()),
        _ => return None,
    })
}

/// B-04 / W1.20 — group-member ElementId -> NodeId. Leaf page items
/// AND `Group`s (the v2 nested-create case) map through; non-page-item
/// ids (StoryRange / Table / TableCell) map to None and reject
/// wire-side.
fn element_to_member_node_id(
    id: &crate::element_selection::ElementId,
) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    Some(match id {
        ElementId::Group(s) => paged_mutate::NodeId::Group(s.clone()),
        other => return element_to_leaf_node_id(other),
    })
}

/// The append slots of a batch's spread inserts, kept true while earlier
/// children of the same batch remove page items.
///
/// A batch translates every child against the scene as it stood before
/// the batch, and a creating child appends to its kind's list on the
/// spread: its slot is that list's length there. A `deleteFrame` earlier
/// in the batch shortens the list before the insert applies, so the slot
/// pointed past the end and the apply refused the whole batch. This
/// counts what the batch removed and added per spread and kind, and pulls
/// an insert's slot back to the list's length at the moment it applies.
/// A batch that removes nothing keeps every slot it had.
#[derive(Default)]
struct AppendSlots {
    /// `(spread id, kind)` → page items the batch removed so far.
    removed: HashMap<(String, &'static str), usize>,
    /// `(spread id, kind)` → page items the batch inserted so far.
    added: HashMap<(String, &'static str), usize>,
    /// Ids the batch inserted, with their spread: a later removal of one
    /// of them shortens that list too.
    minted: HashMap<String, String>,
}

impl AppendSlots {
    fn kind(node: &paged_mutate::NodeId) -> Option<(&'static str, &str)> {
        use paged_mutate::NodeId;
        match node {
            NodeId::TextFrame(id) => Some(("textFrame", id)),
            NodeId::Rectangle(id) => Some(("rectangle", id)),
            NodeId::Oval(id) => Some(("oval", id)),
            NodeId::Polygon(id) => Some(("polygon", id)),
            NodeId::GraphicLine(id) => Some(("graphicLine", id)),
            _ => None,
        }
    }

    fn ids<'a>(
        spread: &'a paged_model::Spread,
        kind: &str,
    ) -> Box<dyn Iterator<Item = Option<&'a str>> + 'a> {
        match kind {
            "textFrame" => Box::new(spread.text_frames.iter().map(|f| f.self_id.as_deref())),
            "rectangle" => Box::new(spread.rectangles.iter().map(|f| f.self_id.as_deref())),
            "oval" => Box::new(spread.ovals.iter().map(|f| f.self_id.as_deref())),
            "polygon" => Box::new(spread.polygons.iter().map(|f| f.self_id.as_deref())),
            "graphicLine" => Box::new(spread.graphic_lines.iter().map(|f| f.self_id.as_deref())),
            _ => Box::new(std::iter::empty()),
        }
    }

    fn spread_id(parsed: &paged_scene::ParsedSpread) -> String {
        parsed
            .spread
            .self_id
            .clone()
            .unwrap_or_else(|| parsed.src.clone())
    }

    fn rebase(&mut self, scene: &Document, op: &mut paged_mutate::Operation) {
        use paged_mutate::{NodeId, Operation};
        match op {
            Operation::RemoveNode { node } => {
                let Some((kind, id)) = Self::kind(node) else {
                    return;
                };
                let spread = self.minted.get(id).cloned().or_else(|| {
                    scene
                        .spreads
                        .iter()
                        .find(|p| Self::ids(&p.spread, kind).any(|s| s == Some(id)))
                        .map(Self::spread_id)
                });
                if let Some(spread) = spread {
                    *self.removed.entry((spread, kind)).or_default() += 1;
                }
            }
            Operation::InsertNode {
                parent: NodeId::Spread(spread),
                position,
                node,
                ..
            } => {
                let node_id = node.node_id();
                let Some((kind, id)) = Self::kind(&node_id) else {
                    return;
                };
                let key = (spread.clone(), kind);
                let removed = self.removed.get(&key).copied().unwrap_or(0);
                if removed > 0 {
                    let before = scene
                        .spreads
                        .iter()
                        .find(|p| Self::spread_id(p) == *spread)
                        .map_or(0, |p| Self::ids(&p.spread, kind).count());
                    let added = self.added.get(&key).copied().unwrap_or(0);
                    let live = (before + added).saturating_sub(removed);
                    *position = (*position).min(live);
                }
                *self.added.entry(key).or_default() += 1;
                self.minted.insert(id.to_string(), spread.clone());
            }
            _ => {}
        }
    }
}

/// C-15 — the STORY a creating operation mints alongside its element,
/// read off the spec before apply (the translate path knows every id in
/// advance). `insertTextFrame` mints a `ParentStory`; `insertTable`
/// lives in the story it was inserted into. This is what lets a
/// `$h:frame` reference in a `storyId` position address the story of a
/// text frame the SAME batch created.
fn created_story_id(op: &paged_mutate::Operation) -> Option<String> {
    match op {
        paged_mutate::Operation::Batch { ops } => ops.iter().rev().find_map(created_story_id),
        paged_mutate::Operation::InsertNode { parent, node, .. } => match node {
            paged_mutate::NodeSpec::TextFrame { parent_story, .. } => parent_story.clone(),
            paged_mutate::NodeSpec::Table { .. } => match parent {
                paged_mutate::NodeId::Story(story_id) => Some(story_id.clone()),
                _ => None,
            },
            _ => None,
        },
        // Engine ADR 1050 — an anchored text frame's own story.
        paged_mutate::Operation::InsertAnchoredFrame { frame_story, .. } => frame_story.clone(),
        _ => None,
    }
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
}

/// Track J fan-out — map an `ElementId` carried on the wire to the
/// matching `paged_mutate::NodeId` for the apply layer. Ovals + Groups
/// don't carry editable PathPointArrays so they translate to `None`
/// and the calling Mutation falls through to the non-frame handler.
fn path_node_id_for(id: &crate::element_selection::ElementId) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    use paged_mutate::NodeId;
    match id {
        ElementId::Polygon(s) => Some(NodeId::Polygon(s.clone())),
        ElementId::TextFrame(s) => Some(NodeId::TextFrame(s.clone())),
        ElementId::Rectangle(s) => Some(NodeId::Rectangle(s.clone())),
        ElementId::GraphicLine(s) => Some(NodeId::GraphicLine(s.clone())),
        // Path-bearing only — Oval / Group / StoryRange / Table /
        // TableCell have no `<PathPointArray>`, so the path-edit
        // gestures never target them.
        ElementId::Oval(_)
        | ElementId::Group(_)
        | ElementId::Instance(_)
        | ElementId::StoryRange { .. }
        | ElementId::Table { .. }
        | ElementId::TableCell { .. } => None,
    }
}

/// B-22 (v57) — the shared translation for the six region-Pathfinder
/// mutations: they differ only in the verb.
fn region_op(
    element_ids: &[crate::element_selection::ElementId],
    verb: paged_mutate::PathfinderRegionVerb,
) -> Option<paged_mutate::Operation> {
    Some(paged_mutate::Operation::PathfinderRegion {
        elements: element_ids.iter().map(element_to_node_id).collect(),
        verb,
    })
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

/// Inspector P1 — map a wire `ElementId` to the apply layer's
/// `NodeId`. Unlike `path_node_id_for`, this version handles every
/// element kind including Oval / Group; the apply layer may refuse
/// some `(NodeId, PropertyPath)` combinations, but routing decides
/// that at apply time.
pub(crate) fn element_to_node_id(id: &crate::element_selection::ElementId) -> paged_mutate::NodeId {
    use crate::element_selection::ElementId;
    use paged_mutate::NodeId;
    match id {
        ElementId::TextFrame(s) => NodeId::TextFrame(s.clone()),
        ElementId::Rectangle(s) => NodeId::Rectangle(s.clone()),
        ElementId::Oval(s) => NodeId::Oval(s.clone()),
        ElementId::Polygon(s) => NodeId::Polygon(s.clone()),
        ElementId::GraphicLine(s) => NodeId::GraphicLine(s.clone()),
        ElementId::Group(s) => NodeId::Group(s.clone()),
        ElementId::Instance(s) => NodeId::Instance(s.clone()),
        ElementId::StoryRange {
            story_id,
            start,
            end,
            cell,
            paragraph,
        } => NodeId::StoryRange {
            story_id: story_id.clone(),
            start: *start,
            end: *end,
            cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                table_id: c.table_id.clone(),
                row: c.row,
                col: c.col,
            }),
            paragraph: *paragraph,
        },
        ElementId::Table { story_id, table_id } => NodeId::Table {
            story_id: story_id.clone(),
            table_id: table_id.clone(),
        },
        ElementId::TableCell {
            story_id,
            table_id,
            row,
            col,
        } => NodeId::TableCell {
            story_id: story_id.clone(),
            table_id: table_id.clone(),
            row: *row,
            col: *col,
        },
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
    /// v66 — tile patches that had to copy a shared scene image
    /// (`patch_scene_image_as`); a count for budgets and tests.
    scene_image_copies: u64,
    pub(crate) built: BuiltDocument,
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
    font_bytes: Option<Vec<u8>>,
    /// Named per-family payloads consulted via `BytesResolver` during
    /// every (re)build. Owned by the model so the assets resolver
    /// borrowed in `PipelineOptions` doesn't need lifetimes leaking out.
    font_registry: Vec<FontEntry>,
    /// v70 — the scene-scoped faces ([`CanvasOptions::scene_font_registry`])
    /// and the resolver built over them (no default font: a miss falls
    /// through to the document registry). Read by scene-layer text ONLY —
    /// never by the font table, `fonts()` (`isMissing`) or substitution
    /// tracing.
    scene_font_registry: Vec<FontEntry>,
    scene_font_resolver: Option<BytesResolver>,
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
    rebuild_deferred: bool,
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

impl CanvasModel {
    fn try_translate_frame_mutation_to_operation(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        match mutation {
            Mutation::ResizeFrame { frame_id, bounds } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::SetProperty {
                    node,
                    path: PropertyPath::FrameBounds,
                    // Channel carries `(top, left, bottom, right)`;
                    // `Value::Bounds` is `[top, left, bottom, right]`.
                    value: Value::Bounds([bounds.0, bounds.1, bounds.2, bounds.3]),
                })
            }
            // W1.2 — un-stub `MoveFrame`. The stub deferred to "use the
            // translate gesture"; the translate gesture commits its move
            // by SETTING the frame's `ItemTransform` (the Phase D
            // `FrameTransform` path), so `moveFrame` is semantically a
            // whole-`ItemTransform` write to the same matrix the gesture
            // would land. The Phase D apply arm captures the prior
            // transform as the inverse, so apply→invert→reapply
            // round-trips without any new inverse machinery.
            Mutation::MoveFrame {
                frame_id,
                transform,
            } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::SetProperty {
                    node,
                    path: PropertyPath::FrameTransform,
                    value: Value::Transform(Some(
                        self.spread_space_transform(frame_id, *transform),
                    )),
                })
            }
            Mutation::InsertFrame { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                // Append to the kind vec = top of the z-order.
                let position = sp.rectangles.len();
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Rectangle {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        // Page-local (top, left, bottom, right) →
                        // spread coords (the marquee_hits rule: y axes
                        // shift by origin.y, x axes by origin.x).
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        fill_color: d.fill_color.clone(),
                        stroke_color: d.stroke_color.clone(),
                        stroke_weight: d.stroke_weight,
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertTextFrame { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.text_frames.len();
                // Mint the frame's ParentStory id here (the apply layer
                // creates the story for an unknown id) — every wire-
                // inserted text frame is immediately pour-able/hit-able.
                let story_id = {
                    // FINDING #6's sibling (found closing C-15): the
                    // frame's own `Self` id is offset by the batch's
                    // mint counter, but the STORY id was not — so two
                    // `insertTextFrame` children of ONE batch both
                    // minted `Story/u<stories.len()>` and the second
                    // frame silently adopted the first frame's story
                    // (they read as threaded). Offsetting by the same
                    // counter makes every mint in a batch distinct; the
                    // scan below still guards against collisions with
                    // ids already in the document.
                    //
                    // The offset alone was not enough. `stories.len()`
                    // is a COUNT, not a ceiling: once the document's
                    // minted ids run past it (a deleted story, a rolled-
                    // back mint, a story minted by another path) the
                    // guard walks EVERY offset up to the same first free
                    // number — it can only see stories already in the
                    // document, and on the translatable lane no sibling
                    // has applied yet. Four frames minted in one batch
                    // then all named one story; the first apply created
                    // it and the other three ADOPTED it (`insert_node`
                    // reuses an existing `ParentStory`), so the annual's
                    // flagship spread was born "threaded" before a link
                    // was sent. Start past every minted id instead
                    // (`story_id_floor`), so each offset has its own
                    // number.
                    let mut n = self.story_id_floor() + *mint_offset as usize;
                    let mut id = format!("Story/u{n}");
                    while self.scene.stories.iter().any(|s| s.self_id == id) {
                        n += 1;
                        id = format!("Story/u{n}");
                    }
                    id
                };
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::TextFrame {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        // Text frames carry no fill/stroke by default —
                        // an empty threading/Type-tool target.
                        fill_color: None,
                        stroke_color: None,
                        stroke_weight: None,
                        item_transform: None,
                        parent_story: Some(story_id),
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertLine {
                page_id,
                start,
                end,
            } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.graphic_lines.len();
                let s = [start.0 + ox, start.1 + oy];
                let e = [end.0 + ox, end.1 + oy];
                let corner = |p: [f32; 2]| paged_mutate::operation::PathAnchorSpec {
                    anchor: p,
                    left: p,
                    right: p,
                };
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::GraphicLine {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [
                            s[1].min(e[1]),
                            s[0].min(e[0]),
                            s[1].max(e[1]),
                            s[0].max(e[0]),
                        ],
                        anchors: vec![corner(s), corner(e)],
                        subpath_starts: vec![0],
                        subpath_open: vec![true],
                        // A strokeless line is invisible — fall back to
                        // a 1pt black stroke when no default is set.
                        stroke_color: d
                            .stroke_color
                            .clone()
                            .or_else(|| Some("Color/Black".to_string())),
                        stroke_weight: d.stroke_weight.or(Some(1.0)),
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertPath {
                page_id,
                anchors,
                open,
                smooth,
            } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.polygons.len();
                let mut conv: Vec<paged_mutate::operation::PathAnchorSpec> = anchors
                    .iter()
                    .map(|a| paged_mutate::operation::PathAnchorSpec {
                        anchor: [a.anchor[0] + ox, a.anchor[1] + oy],
                        left: [a.left[0] + ox, a.left[1] + oy],
                        right: [a.right[0] + ox, a.right[1] + oy],
                    })
                    .collect();
                if *smooth {
                    conv = paged_mutate::fit_polyline_to_anchors(&conv);
                }
                if conv.is_empty() {
                    return None;
                }
                // Bounding box over anchors + handles (handles cover
                // the curve's extent after smoothing).
                let mut top = f32::MAX;
                let mut left = f32::MAX;
                let mut bottom = f32::MIN;
                let mut right = f32::MIN;
                for a in &conv {
                    for p in [a.anchor, a.left, a.right] {
                        left = left.min(p[0]);
                        right = right.max(p[0]);
                        top = top.min(p[1]);
                        bottom = bottom.max(p[1]);
                    }
                }
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Polygon {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        bounds: [top, left, bottom, right],
                        anchors: conv,
                        subpath_starts: vec![0],
                        subpath_open: vec![*open],
                        fill_color: d.fill_color.clone(),
                        // Pencil strokes need a visible stroke too.
                        stroke_color: d
                            .stroke_color
                            .clone()
                            .or_else(|| Some("Color/Black".to_string())),
                        stroke_weight: d.stroke_weight.or(Some(1.0)),
                        // fresh creations carry no transform
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            Mutation::InsertPage {
                after_page_id,
                master_id,
            } => Some(Operation::InsertPage {
                after_page_id: after_page_id.as_ref().map(|p| p.0.clone()),
                master_id: master_id.clone(),
                spread_self_id: None,
                page_self_id: None,
                restore_spread_json: None,
            }),
            Mutation::DeletePage { page_id } => Some(Operation::RemovePage {
                page_id: page_id.0.clone(),
            }),
            Mutation::SetFacingPages { facing } => {
                Some(Operation::SetFacingPages { facing: *facing })
            }
            Mutation::ResizePage { page_id, bounds } => Some(Operation::SetProperty {
                node: NodeId::Page(page_id.0.clone()),
                path: PropertyPath::PageBounds,
                value: Value::Bounds([bounds.0, bounds.1, bounds.2, bounds.3]),
            }),
            // `with_story` rides beside the op: `apply_operation_with`.
            Mutation::DeleteFrame { frame_id, .. } => {
                let node = self.resolve_frame_node_id(frame_id)?;
                Some(Operation::RemoveNode { node })
            }
            Mutation::PathfinderBoolean { kept, others, kind } => {
                let kept_node = path_node_id_for(kept)?;
                let other_nodes: Vec<NodeId> = others
                    .iter()
                    .map(path_node_id_for)
                    .collect::<Option<Vec<_>>>()?;
                Some(Operation::PathfinderBoolean {
                    kept: kept_node,
                    others: other_nodes,
                    op_kind: *kind,
                })
            }
            // B-22 (v57) — the region Pathfinder row. Every verb takes
            // the SAME payload (`elementIds`, top-to-bottom) and differs
            // only in the verb it hands the apply layer, so the six map
            // through one helper. Ovals are accepted as inputs (the
            // arrangement falls back to their bounds rectangle, exactly
            // as `pathfinderBoolean` does) even though they cannot carry
            // a result — the apply layer replaces them instead.
            Mutation::PathfinderDivide { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Divide)
            }
            Mutation::PathfinderTrim { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Trim)
            }
            Mutation::PathfinderMerge { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Merge)
            }
            Mutation::PathfinderCrop { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Crop)
            }
            Mutation::PathfinderOutline { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Outline)
            }
            Mutation::PathfinderMinusBack { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::MinusBack)
            }
            Mutation::PathfinderFaces {
                element_ids,
                faces,
                mode,
            } => Some(Operation::PathfinderFaces {
                elements: element_ids.iter().map(element_to_node_id).collect(),
                faces: faces.clone(),
                mode: *mode,
            }),
            Mutation::PathPointInsert {
                element_id,
                index,
                anchor,
                prev_subpath_starts,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointInsert,
                value: Value::PathPointInsert {
                    index: *index as usize,
                    anchor: *anchor,
                    prev_subpath_starts: prev_subpath_starts
                        .as_ref()
                        .map(|v| v.iter().map(|&n| n as usize).collect()),
                },
            }),
            Mutation::PathPointRemove { element_id, index } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointRemove,
                value: Value::PathPointRemove {
                    index: *index as usize,
                    prev_subpath_starts: None,
                },
            }),
            Mutation::PathOpenAt { element_id, index } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathOpenAt,
                value: Value::PathOpenAt {
                    index: *index as usize,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::OutlineStroke {
                element_id,
                width,
                cap,
                join,
                miter_limit,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::OutlineStroke,
                value: Value::OutlineStroke {
                    width: *width,
                    cap: cap.clone(),
                    join: join.clone(),
                    miter_limit: *miter_limit,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::OffsetPath {
                element_id,
                delta,
                join,
                miter_limit,
                side,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::OffsetPath,
                value: Value::OffsetPath {
                    delta: *delta,
                    join: join.clone(),
                    miter_limit: *miter_limit,
                    side: side.clone(),
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::SimplifyPath {
                element_id,
                tolerance,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::SimplifyPath,
                value: Value::SimplifyPath {
                    tolerance: *tolerance,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            // v56 (Wave B) — close an open subpath; the inverse
            // gesture of PathOpenAt. `subpath: None` = the default
            // (single/last open contour).
            Mutation::ClosePath {
                element_id,
                subpath,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::ClosePath,
                value: Value::ClosePath {
                    subpath: subpath.map(|n| n as usize),
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            // v56 (Wave B) — weld two open path elements; rides the
            // PathfinderBoolean-style multi-node Operation (the apply
            // layer removes `other` and the Batch inverse restores it).
            Mutation::JoinPaths {
                element_id,
                other_id,
            } => Some(Operation::JoinPaths {
                kept: path_node_id_for(element_id)?,
                other: path_node_id_for(other_id)?,
            }),
            // v56 (B-18) — paste-into / release. Leaf node ids on both
            // sides; the apply layer gates the container kind
            // (Rectangle / Oval / Polygon) and every structural
            // precondition, so the bridge stays a thin translation.
            // `child_index` / `restore_slot` are inverse-only and never
            // ride the wire.
            Mutation::PasteInto {
                container_id,
                child_id,
            } => Some(Operation::PasteInto {
                container: element_to_leaf_node_id(container_id)?,
                // Engine ADR 1010: a group pastes in too.
                child: element_to_member_node_id(child_id)?,
                child_index: None,
            }),
            Mutation::ReleaseFrom { child_id } => Some(Operation::ReleaseFrom {
                child: element_to_member_node_id(child_id)?,
                restore_slot: None,
            }),
            // v59 (Arrange) — z-order. `element_to_member_node_id`
            // because a Group is a first-class z-table entry and must
            // restack like any leaf. No parent rides the wire: the
            // apply layer derives the sibling list from where the item
            // already is, which is what makes "a reorder can't leave
            // its group / can't sneak into a B-18 container" structural
            // rather than a rule to keep in sync with PasteInto's.
            Mutation::ReorderElement { element_id, to } => Some(Operation::ReorderNode {
                node: element_to_member_node_id(element_id)?,
                target: *to,
            }),
            // v58 (C-28) — opacity masks. `maskType` is a free string
            // on the wire (the editor sends what a dropdown produced);
            // anything that isn't "alpha" is Luminosity, Illustrator's
            // default. `restore_slot` is inverse-only and never rides
            // the wire, exactly like `ReleaseFrom`'s.
            Mutation::ApplyOpacityMask {
                target_id,
                mask_id,
                mask_type,
                invert,
                clip,
            } => Some(Operation::ApplyOpacityMask {
                target: element_to_leaf_node_id(target_id)?,
                mask: element_to_leaf_node_id(mask_id)?,
                mask_type: match mask_type.as_deref() {
                    Some("alpha") | Some("Alpha") => paged_mutate::OpacityMaskMode::Alpha,
                    _ => paged_mutate::OpacityMaskMode::Luminosity,
                },
                invert: invert.unwrap_or(false),
                clip: clip.unwrap_or(true),
            }),
            Mutation::ReleaseOpacityMask { target_id } => Some(Operation::ReleaseOpacityMask {
                target: element_to_leaf_node_id(target_id)?,
                restore_slot: None,
            }),
            // v58 (C-29) — type on a path. The apply layer gates the
            // host kind and every structural precondition, so the
            // bridge stays a thin translation.
            Mutation::AttachTextToPath {
                element_id,
                story_id,
                path_type_alignment,
                flip_path_effect,
                start_bracket,
                end_bracket,
            } => Some(Operation::AttachTextToPath {
                host: element_to_leaf_node_id(element_id)?,
                story_id: story_id.clone(),
                spec: paged_mutate::TextPathSpec {
                    path_type_alignment: path_type_alignment.clone(),
                    flip_path_effect: flip_path_effect.clone(),
                    start_bracket: *start_bracket,
                    end_bracket: *end_bracket,
                },
            }),
            Mutation::DetachTextFromPath { element_id } => Some(Operation::DetachTextFromPath {
                host: element_to_leaf_node_id(element_id)?,
                index: None,
                restore: None,
            }),
            // W1.20 (groups v2) — members may include existing groups
            // (group-of-groups); `element_to_member_node_id` resolves
            // Group ids too. Fresh top-level create carries no parent /
            // own-transform (those are inverse-only).
            // C-15 / RFI #72 — MINT THE GROUP'S ID HERE, not in the
            // applier. This used to send `self_id: None` and let
            // `apply_create_group` mint, which reads correctly for a
            // lone mutation and is WRONG inside a handle-using batch:
            // that path translates every child BEFORE applying any of
            // them, so it can only learn a created id from the
            // translated op. A `None` there meant `created_element_id`
            // answered nothing, `scope.set_created` was never called,
            // and the next `bindCreated` silently re-bound the PREVIOUS
            // creation — `dissolveGroup { groupId: "$h:g" }` then failed
            // with "node not found: Group(<the earlier insert's id>)".
            //
            // The minted value is IDENTICAL either way: this helper and
            // `mint_group_id` read the same floor
            // (`paged_mutate::ids::highest_u_hex_id`), and threading
            // `mint_offset` gives the same answer the applier would
            // reach after the batch's earlier inserts had landed. The applier still validates it
            // (a duplicate is `DuplicateNodeId`), so nothing is trusted
            // blindly — the id is merely known one step sooner.
            Mutation::CreateGroup { member_ids, clip } => Some(Operation::CreateGroup {
                spec: paged_mutate::GroupSpec {
                    self_id: Some(self.mint_page_item_id_with_offset(mint_offset)),
                    members: member_ids
                        .iter()
                        .map(element_to_member_node_id)
                        .collect::<Option<Vec<_>>>()?,
                    parent: None,
                    item_transform: None,
                    opacity: None,
                    blend_mode: None,
                    clip: *clip,
                },
            }),
            Mutation::SetGroupTransform {
                group_id,
                transform,
            } => Some(Operation::SetGroupTransform {
                group: group_id.clone(),
                transform: *transform,
                prev: None,
                leaves: None,
            }),
            Mutation::DissolveGroup { group_id } => Some(Operation::DissolveGroup {
                group_id: group_id.clone(),
                restore_slots: None,
            }),
            Mutation::SetPluginMetadata {
                element_id,
                key,
                value,
                caller,
            } => Some(Operation::SetProperty {
                // A symbol instance carries labels too (its template
                // field's mark); the other carriers are the leaf items.
                node: match element_id {
                    crate::element_selection::ElementId::Instance(s) => {
                        paged_mutate::NodeId::Instance(s.clone())
                    }
                    other => element_to_leaf_node_id(other)?,
                },
                path: PropertyPath::PluginMetadata,
                value: Value::PluginMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                    prev: None,
                },
            }),
            Mutation::SetPageMetadata {
                page,
                key,
                value,
                caller,
            } => Some(Operation::SetProperty {
                node: NodeId::Page(page.0.clone()),
                path: PropertyPath::PluginMetadata,
                value: Value::PluginMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                    prev: None,
                },
            }),
            Mutation::SetDocumentMetadata { key, value, caller } => {
                Some(Operation::SetDocumentMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                })
            }
            Mutation::CreateTextVariable {
                name,
                contents,
                text_before,
                text_after,
            } => Some(Operation::CreateTextVariable {
                self_id: format!("dTextVariablen{name}"),
                name: name.clone(),
                variable_type: None,
                contents: contents.clone(),
                text_before: text_before.clone(),
                text_after: text_after.clone(),
            }),
            Mutation::DeleteTextVariable { variable_id } => Some(Operation::DeleteTextVariable {
                variable_id: variable_id.clone(),
            }),
            Mutation::CreateXmlTag { name, color } => Some(Operation::CreateXmlTag {
                name: name.clone(),
                color: color.clone(),
            }),
            Mutation::DeleteXmlTag { name } => Some(Operation::DeleteXmlTag { name: name.clone() }),
            Mutation::TagItem { item, tag, self_id } => Some(Operation::TagItem {
                item: item.clone(),
                tag: tag.clone(),
                self_id: self_id
                    .clone()
                    .unwrap_or_else(|| self.mint_xml_element_id(mint_offset)),
            }),
            Mutation::UntagItem { item } => Some(Operation::UntagItem { item: item.clone() }),
            Mutation::TagRange {
                story_id,
                start,
                end,
                tag,
                self_id,
            } => Some(Operation::TagRange {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                tag: tag.clone(),
                self_id: self_id
                    .clone()
                    .unwrap_or_else(|| self.mint_xml_element_id(mint_offset)),
            }),
            Mutation::UntagRange { element } => Some(Operation::UntagRange {
                element: element.clone(),
            }),
            Mutation::SetXmlAttribute {
                element,
                name,
                value,
            } => Some(Operation::SetXmlAttribute {
                element: element.clone(),
                name: name.clone(),
                value: value.clone(),
            }),
            Mutation::PathPointCurveType {
                element_id,
                index,
                smooth,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointCurveType,
                value: Value::PathPointCurveType {
                    index: *index as usize,
                    smooth: *smooth,
                    prev: None,
                },
            }),
            Mutation::PathPointSet {
                element_id,
                index,
                role,
                position,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::FramePathPoint,
                value: Value::PathPoint {
                    address: paged_mutate::PathPointAddress {
                        index: *index as usize,
                        role: *role,
                    },
                    position: *position,
                },
            }),
            Mutation::Batch { ops } => {
                // Recursive: every child mutation must translate
                // through this same dispatch. If any child fails
                // (text mutation, unimplemented variant) the whole
                // batch falls through to the non-frame handler so
                // the worker can return a coherent error.
                let mut translated = Vec::with_capacity(ops.len());
                // Protocol v34 — the batch-created sentinel: a child
                // whose element id is `$created` addresses the element
                // minted by the most recent CREATING child of this
                // same (flat) batch. This is what lets a plugin
                // create an object and attach metadata/properties in
                // ONE undo step (apply_batch is atomic + rolls back).
                let mut last_created: Option<crate::element_selection::ElementId> = None;
                // C-15 — within-batch handles. Ids are known BEFORE
                // apply here (each insert's spec carries the id it will
                // mint), which is what lets a handle-using batch still
                // collapse to ONE `Operation::Batch` — one apply, one
                // rebuild, one undo step. Off unless a child binds a
                // name: a batch without `bindCreated` translates exactly
                // as it did pre-C-15.
                let uses_handles = ops
                    .iter()
                    .any(|op| matches!(op, Mutation::BindCreated { .. }));
                let mut scope = crate::batch_handles::HandleScope::default();
                let mut slots = AppendSlots::default();
                for child in ops {
                    // D-22 — a page's id is minted by the applier, so this
                    // lane cannot know it before apply. A handle-using batch
                    // that creates a page takes the sequential (mixed) lane,
                    // which reads the minted page back after each child.
                    if uses_handles
                        && matches!(
                            child,
                            Mutation::InsertPage { .. } | Mutation::DuplicatePage { .. }
                        )
                    {
                        return None;
                    }
                    if let Mutation::BindCreated { handle } = child {
                        // Nothing to name ⇒ the whole translation bails
                        // and `apply_mixed_batch` reports which child
                        // and why. `bindCreated` itself translates to no
                        // operation, so the batch stays one undo step.
                        let bound = scope.created().cloned()?;
                        scope.bind(handle.clone(), bound);
                        continue;
                    }
                    let handle_resolved;
                    let child: &Mutation = if uses_handles {
                        // An unresolvable reference bails the same way —
                        // never a literal `"$h:a"` id reaching apply.
                        handle_resolved = crate::batch_handles::substitute(child, &scope).ok()?;
                        &handle_resolved
                    } else {
                        child
                    };
                    let substituted;
                    let child = match (child, last_created.as_ref()) {
                        (
                            Mutation::SetPluginMetadata {
                                element_id,
                                key,
                                value,
                                caller,
                            },
                            Some(created),
                        ) if element_id.raw_id() == "$created" => {
                            substituted = Mutation::SetPluginMetadata {
                                element_id: created.clone(),
                                key: key.clone(),
                                value: value.clone(),
                                caller: caller.clone(),
                            };
                            &substituted
                        }
                        (
                            Mutation::SetElementProperty {
                                element_id,
                                path,
                                value,
                            },
                            Some(created),
                        ) if element_id.raw_id() == "$created" => {
                            substituted = Mutation::SetElementProperty {
                                element_id: created.clone(),
                                path: *path,
                                value: value.clone(),
                            };
                            &substituted
                        }
                        _ => child,
                    };
                    // FINDING #6 — thread the SAME mint counter so each
                    // child insert in the batch mints a distinct self_id.
                    let mut op =
                        self.try_translate_frame_mutation_to_operation(child, mint_offset)?;
                    slots.rebase(&self.scene, &mut op);
                    if let Some(id) = created_element_id(&self.scene, &op) {
                        if uses_handles {
                            scope.set_created(Some(crate::batch_handles::BoundHandle {
                                element: id.clone(),
                                story_id: created_story_id(&op),
                            }));
                        }
                        last_created = Some(id);
                    }
                    translated.push(op);
                }
                Some(Operation::Batch { ops: translated })
            }
            Mutation::LayerSetVisible { layer_id, visible } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerVisible,
                value: Value::Bool(*visible),
            }),
            Mutation::LayerSetLocked { layer_id, locked } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerLocked,
                value: Value::Bool(*locked),
            }),
            Mutation::LayerSetPrintable {
                layer_id,
                printable,
            } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerPrintable,
                value: Value::Bool(*printable),
            }),
            Mutation::SetElementProperty {
                element_id,
                path,
                value,
            } => Some(Operation::SetProperty {
                node: element_to_node_id(element_id),
                path: *path,
                value: value.clone(),
            }),
            Mutation::LayerSetName { layer_id, name } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerName,
                value: Value::Text(name.clone()),
            }),
            Mutation::LayerMove {
                layer_id,
                new_index,
            } => Some(Operation::MoveLayer {
                layer_id: layer_id.clone(),
                new_index: *new_index as usize,
            }),
            Mutation::LayerInsert { position, name } => Some(Operation::InsertLayer {
                position: *position as usize,
                name: name.clone(),
                self_id: None,
                restore: None,
            }),
            Mutation::LayerRemove { layer_id } => Some(Operation::RemoveLayer {
                layer_id: layer_id.clone(),
            }),
            // ── Collection mutations — 1:1 with the matching Operation
            //    (no NodeId resolution; they target collections by id).
            Mutation::CreateSwatch { spec } => Some(Operation::CreateSwatch { spec: spec.clone() }),
            // Concept 2 — one undoable Batch: every .ase colour as a
            // CreateSwatch (+ one CreateColorGroup per .ase group).
            // Ids are minted HERE (translate time) so the group
            // member lists are known before apply; the Batch's
            // inverse removes the whole import in one Cmd-Z.
            Mutation::ImportSwatchLibrary { bytes, group_name } => {
                let lib = match paged_color::ase::parse_ase(bytes.as_slice()) {
                    Ok(lib) => lib,
                    Err(e) => {
                        tracing::warn!(error = %e, "ImportSwatchLibrary: bad .ase payload");
                        return None;
                    }
                };
                let mut ops: Vec<Operation> = Vec::new();
                let mut next_n = self.scene.palette.colors.len();
                let mut mint = |taken: &mut std::collections::HashSet<String>| -> String {
                    let mut id = format!("Color/u{next_n}");
                    while self.scene.palette.colors.contains_key(&id) || taken.contains(&id) {
                        next_n += 1;
                        id = format!("Color/u{next_n}");
                    }
                    taken.insert(id.clone());
                    id
                };
                let mut taken: std::collections::HashSet<String> = Default::default();
                let spec_of = |entry: &paged_color::ase::AseEntry, id: String| {
                    use paged_color::ase::{AseKind, AseSpace};
                    paged_mutate::operation::SwatchSpec {
                        self_id: Some(id),
                        name: Some(entry.name.clone()),
                        space: match entry.space {
                            AseSpace::Rgb => "RGB".into(),
                            AseSpace::Cmyk => "CMYK".into(),
                            AseSpace::Lab => "LAB".into(),
                            AseSpace::Gray => "Gray".into(),
                        },
                        value: entry.value.clone(),
                        model: Some(match entry.kind {
                            AseKind::Spot => "Spot".into(),
                            _ => "Process".into(),
                        }),
                        alternate_space: None,
                        alternate_value: Vec::new(),
                        tint: None,
                        alpha: None,
                        pattern: None,
                        theme_ref: None,
                    }
                };
                let mut groups: Vec<(String, Vec<String>)> = Vec::new();
                for g in &lib.groups {
                    let mut members = Vec::new();
                    for entry in &g.entries {
                        let id = mint(&mut taken);
                        members.push(id.clone());
                        ops.push(Operation::CreateSwatch {
                            spec: spec_of(entry, id),
                        });
                    }
                    groups.push((g.name.clone(), members));
                }
                let mut loose_members = Vec::new();
                for entry in &lib.loose {
                    let id = mint(&mut taken);
                    loose_members.push(id.clone());
                    ops.push(Operation::CreateSwatch {
                        spec: spec_of(entry, id),
                    });
                }
                if let (Some(name), false) = (group_name.as_ref(), loose_members.is_empty()) {
                    groups.push((name.clone(), loose_members));
                }
                for (name, members) in groups {
                    ops.push(Operation::CreateColorGroup {
                        spec: paged_mutate::operation::ColorGroupSpec {
                            self_id: None,
                            name: Some(name),
                            members,
                        },
                    });
                }
                if ops.is_empty() {
                    return None;
                }
                Some(Operation::Batch { ops })
            }
            Mutation::EditSwatch { swatch_id, spec } => Some(Operation::EditSwatch {
                swatch_id: swatch_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteSwatch { swatch_id } => Some(Operation::DeleteSwatch {
                swatch_id: swatch_id.clone(),
            }),
            Mutation::CreateGradient { spec } => {
                Some(Operation::CreateGradient { spec: spec.clone() })
            }
            Mutation::EditGradient { gradient_id, spec } => Some(Operation::EditGradient {
                gradient_id: gradient_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteGradient { gradient_id } => Some(Operation::DeleteGradient {
                gradient_id: gradient_id.clone(),
            }),
            Mutation::CreateColorGroup { spec } => {
                Some(Operation::CreateColorGroup { spec: spec.clone() })
            }
            Mutation::EditColorGroup { group_id, spec } => Some(Operation::EditColorGroup {
                group_id: group_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteColorGroup { group_id } => Some(Operation::DeleteColorGroup {
                group_id: group_id.clone(),
            }),
            // W1.22 (engine gap 22) — numbering-list CRUD, 1:1 with the
            // matching Operation (collection-by-id, no NodeId resolve).
            Mutation::CreateNumberingList { spec } => {
                Some(Operation::CreateNumberingList { spec: spec.clone() })
            }
            Mutation::EditNumberingList { list_id, spec } => Some(Operation::EditNumberingList {
                list_id: list_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteNumberingList { list_id } => Some(Operation::DeleteNumberingList {
                list_id: list_id.clone(),
            }),
            Mutation::CreateParagraphStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateParagraphStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameParagraphStyle { style_id, name } => {
                Some(Operation::RenameParagraphStyle {
                    style_id: style_id.clone(),
                    name: name.clone(),
                })
            }
            Mutation::DeleteParagraphStyle { style_id } => Some(Operation::DeleteParagraphStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateCharacterStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateCharacterStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameCharacterStyle { style_id, name } => {
                Some(Operation::RenameCharacterStyle {
                    style_id: style_id.clone(),
                    name: name.clone(),
                })
            }
            Mutation::DeleteCharacterStyle { style_id } => Some(Operation::DeleteCharacterStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateObjectStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateObjectStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameObjectStyle { style_id, name } => Some(Operation::RenameObjectStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteObjectStyle { style_id } => Some(Operation::DeleteObjectStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateCellStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateCellStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameCellStyle { style_id, name } => Some(Operation::RenameCellStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteCellStyle { style_id } => Some(Operation::DeleteCellStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateTableStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateTableStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameTableStyle { style_id, name } => Some(Operation::RenameTableStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteTableStyle { style_id } => Some(Operation::DeleteTableStyle {
                style_id: style_id.clone(),
            }),
            Mutation::SetStyleProperty {
                collection,
                style_id,
                path,
                value,
            } => Some(Operation::SetStyleProperty {
                collection: *collection,
                style_id: style_id.clone(),
                path: *path,
                value: value.clone(),
            }),
            // Engine ADR 1018.
            Mutation::SetStyleBasedOn {
                collection,
                style_id,
                based_on,
            } => Some(Operation::SetStyleBasedOn {
                collection: *collection,
                style_id: style_id.clone(),
                based_on: based_on.clone(),
            }),
            Mutation::SetListLevel {
                story_id,
                start,
                end,
                level,
                delta,
            } => Some(Operation::SetListLevel {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                level: *level,
                delta: *delta,
            }),
            Mutation::RestartNumbering {
                story_id,
                start,
                end,
                start_at,
                continue_numbering,
            } => Some(Operation::RestartNumbering {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                start_at: *start_at,
                continue_numbering: *continue_numbering,
            }),
            // ── W0.5 wire-expansion ─────────────────────────────────
            Mutation::InsertOval { page_id, bounds } => {
                let (spread_id, (ox, oy), sp) = self.page_insert_context(page_id)?;
                let position = sp.ovals.len();
                let d = &self.document_defaults;
                Some(Operation::InsertNode {
                    parent: NodeId::Spread(spread_id),
                    position,
                    node: paged_mutate::NodeSpec::Oval {
                        self_id: self.mint_page_item_id_with_offset(mint_offset),
                        // Page-local (top, left, bottom, right) → spread
                        // coords (same rule as InsertFrame).
                        bounds: [bounds.0 + oy, bounds.1 + ox, bounds.2 + oy, bounds.3 + ox],
                        fill_color: d.fill_color.clone(),
                        stroke_color: d.stroke_color.clone(),
                        stroke_weight: d.stroke_weight,
                        item_transform: None,
                    },
                    z_slot: None,
                })
            }
            // S-03 — table CREATE. Mirrors `InsertOval` (mint id →
            // InsertNode) but story-scoped: the parent is the host
            // story, and the node is a `NodeSpec::Table`. The minted
            // `self_id` becomes the table_id, surfaced as the outcome's
            // `created_id` (see `created_element_id`) so the caller can
            // address cells next.
            Mutation::InsertTable {
                story_id,
                rows,
                cols,
                header_rows,
                footer_rows,
                column_widths,
                row_heights,
                cell,
                paragraph,
                word,
            } => Some(Operation::InsertNode {
                parent: NodeId::Story(story_id.clone()),
                position: 0,
                node: paged_mutate::NodeSpec::Table {
                    self_id: self.mint_page_item_id_with_offset(mint_offset),
                    rows: *rows,
                    cols: *cols,
                    header_rows: *header_rows,
                    footer_rows: *footer_rows,
                    column_widths: column_widths.clone(),
                    row_heights: row_heights.clone(),
                    cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                        table_id: c.table_id.clone(),
                        row: c.row,
                        col: c.col,
                    }),
                    cell_paragraph: *paragraph,
                    word: word.clone(),
                },
                z_slot: None,
            }),
            // v52 — inline anchored image. Mints the frame self id (mirrors
            // InsertTable) so the outcome's `created_id` addresses it for a
            // follow-up (e.g. AnchoredXOffset). The renderer draws its
            // `image_uri` inline via the existing anchored-Rectangle path.
            Mutation::InsertAnchoredFrame {
                story_id,
                offset,
                width,
                height,
                image_uri,
                paragraph,
                kind,
                layout,
                cell,
            } => {
                let kind = kind.unwrap_or_default();
                // Engine ADR 1050 — a text frame's story, numbered past
                // every minted story at this child's offset (as
                // `insertTextFrame` does), before the frame takes its id.
                let frame_story = (kind == paged_mutate::operation::AnchoredFrameInsertKind::Text)
                    .then(|| self.mint_story_ids(1, *mint_offset).remove(0));
                let self_id = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertAnchoredFrame {
                    paragraph: *paragraph,
                    story_id: story_id.clone(),
                    offset: *offset,
                    width: *width,
                    height: *height,
                    image_uri: image_uri.clone(),
                    self_id,
                    frame_kind: kind,
                    frame_story,
                    layout: layout.clone(),
                    restore: None,
                    cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                        table_id: c.table_id.clone(),
                        row: c.row,
                        col: c.col,
                    }),
                })
            }
            Mutation::InsertHyperlink {
                story_id,
                start,
                end,
                url,
                page,
            } => {
                // A native link needs three cross-referencing ids. One minted
                // suffix keyed under three distinct designmap namespaces keeps
                // them collision-free (the run tag, the Hyperlink, and its URL
                // destination), mirroring how IDML names the trio. The base
                // comes off the shared `u<hex>` line, and the scan behind it
                // SEES the trio once applied — a link minted a moment earlier
                // is what the next base must start past.
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertHyperlink {
                    story_id: story_id.clone(),
                    start: *start,
                    end: *end,
                    url: url.clone(),
                    source_id: format!("HyperlinkTextSource/{base}"),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                    hyperlink_id: format!("Hyperlink/{base}"),
                    page: page.as_ref().map(|p| p.0.clone()),
                })
            }
            // Engine ADR 1026 — a clickable item: the source, link and
            // destination share one minted suffix, as a text link's do.
            Mutation::InsertItemHyperlink {
                item,
                url,
                page,
                name,
            } => {
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertItemHyperlink {
                    item_id: item.clone(),
                    url: url.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    name: name.clone(),
                    source_id: format!("HyperlinkPageItemSource/{base}"),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                    hyperlink_id: format!("Hyperlink/{base}"),
                })
            }
            Mutation::InsertFootnote {
                story_id,
                offset,
                paragraph,
                text,
            } => Some(Operation::InsertFootnote {
                story_id: story_id.clone(),
                offset: *offset,
                paragraph: *paragraph,
                footnote_id: self.mint_page_item_id_with_offset(mint_offset),
                text: text.clone(),
                restore: None,
            }),
            Mutation::DeleteFootnote {
                story_id,
                footnote_id,
            } => Some(Operation::RemoveFootnote {
                story_id: story_id.clone(),
                footnote_id: footnote_id.clone(),
            }),
            Mutation::InsertNote {
                story_id,
                offset,
                paragraph,
                text,
                user,
                date,
            } => Some(Operation::InsertNote {
                story_id: story_id.clone(),
                offset: *offset,
                paragraph: *paragraph,
                note_id: self.mint_page_item_id_with_offset(mint_offset),
                text: text.clone(),
                user: user.clone(),
                date: date.clone(),
                restore: None,
            }),
            Mutation::EditNote {
                note_id,
                text,
                date,
            } => Some(Operation::EditNote {
                note_id: note_id.clone(),
                text: text.clone(),
                // No date passed: the note keeps the one it has.
                modification_date: date.clone().or_else(|| {
                    let (si, pi, k) = self.find_note(note_id)?;
                    self.scene.stories[si].story.paragraphs[pi].notes[k]
                        .modification_date
                        .clone()
                }),
            }),
            Mutation::DeleteNote { note_id } => Some(Operation::DeleteNote {
                note_id: note_id.clone(),
            }),
            Mutation::AcceptTrackedChange { story_id, offset } => {
                Some(Operation::AcceptTrackedChange {
                    story_id: story_id.clone(),
                    offset: *offset,
                })
            }
            Mutation::RejectTrackedChange { story_id, offset } => {
                Some(Operation::RejectTrackedChange {
                    story_id: story_id.clone(),
                    offset: *offset,
                })
            }
            // Engine ADR 1040 — tracked changes recorded and resolved.
            Mutation::RecordChange {
                story_id,
                start,
                end,
                cell,
                paragraph,
                change,
            } => Some(Operation::RecordChange {
                story_id: story_id.clone(),
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
                start: *start,
                end: *end,
                paragraph: *paragraph,
                change: paged_mutate::ChangeSpec {
                    // The engine names a new change before it applies, so
                    // the redo of an undone record lands on the same id.
                    id: change.id.clone().or_else(|| {
                        (!matches!(
                            change.kind,
                            paged_mutate::ChangeSpecKind::Insert
                                | paged_mutate::ChangeSpecKind::Delete
                        ))
                        .then(|| paged_mutate::next_change_id(&self.scene))
                    }),
                    ..change.clone()
                },
            }),
            Mutation::AcceptChange {
                story_id,
                id,
                author,
            } => Some(Operation::AcceptChange {
                story_id: story_id.clone(),
                id: id.clone(),
                author: author.clone(),
            }),
            Mutation::RejectChange {
                story_id,
                id,
                author,
            } => Some(Operation::RejectChange {
                story_id: story_id.clone(),
                id: id.clone(),
                author: author.clone(),
            }),
            // Engine ADR 1020 — comments.
            Mutation::InsertComment {
                story_id,
                start,
                end,
                cell,
                comment,
            } => Some(Operation::InsertComment {
                story_id: story_id.clone(),
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
                start: *start,
                end: *end,
                comment: paged_mutate::CommentSpec {
                    id: comment
                        .id
                        .clone()
                        .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                    // A comment inserted on a range is a thread's root.
                    parent_id: None,
                    ..comment.clone()
                },
            }),
            Mutation::ReplyComment { parent_id, comment } => {
                // A reply into a document thread (engine ADR 1055): the thread
                // is the parent's, whichever comment of it was replied to.
                if let Some((ti, _)) = paged_mutate::thread_comment(&self.scene, parent_id) {
                    return Some(Operation::ReplyCommentThread {
                        thread_id: self.scene.comment_threads[ti].id.clone(),
                        comment: paged_mutate::CommentSpec {
                            id: comment.id.clone(),
                            parent_id: None,
                            ..comment.clone()
                        },
                    });
                }
                let story_id = paged_mutate::comment_story(&self.scene, parent_id)?;
                // A reply to a reply joins its thread's root, as Word's do.
                let root = self
                    .scene
                    .stories
                    .iter()
                    .flat_map(|s| s.story.comments.iter())
                    .find(|c| &c.id == parent_id)
                    .and_then(|c| c.parent.clone())
                    .unwrap_or_else(|| parent_id.clone());
                Some(Operation::InsertComment {
                    story_id,
                    cell: None,
                    start: 0,
                    end: 0,
                    comment: paged_mutate::CommentSpec {
                        id: comment
                            .id
                            .clone()
                            .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                        parent_id: Some(root),
                        ..comment.clone()
                    },
                })
            }
            Mutation::InsertCommentThread {
                anchor,
                thread_kind,
                comment,
            } => Some(Operation::InsertCommentThread {
                anchor: anchor.clone(),
                thread_kind: thread_kind.clone(),
                comment: paged_mutate::CommentSpec {
                    id: comment
                        .id
                        .clone()
                        .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                    parent_id: None,
                    ..comment.clone()
                },
            }),
            Mutation::SetCommentAnchor { thread_id, anchor } => Some(Operation::SetCommentAnchor {
                thread_id: thread_id.clone(),
                anchor: anchor.clone(),
            }),
            Mutation::SetPerson { person } => Some(Operation::SetPerson {
                person: person.clone(),
            }),
            Mutation::SetTheme { theme } => Some(Operation::SetTheme {
                theme: theme.clone(),
            }),
            Mutation::SetThemeColor { slot, value } => Some(Operation::SetThemeColor {
                slot: slot.clone(),
                value: value.clone(),
            }),
            Mutation::SetThemeFonts { which, fonts } => Some(Operation::SetThemeFonts {
                which: which.clone(),
                fonts: fonts.clone(),
            }),
            Mutation::CreateThemeFromSwatches {
                name,
                slots,
                relink,
            } => Some(Operation::CreateThemeFromSwatches {
                name: name.clone(),
                slots: slots.clone(),
                relink: *relink,
            }),
            Mutation::SetStyleThemeFont {
                collection,
                style_id,
                which,
            } => Some(Operation::SetStyleThemeFont {
                collection: *collection,
                style_id: style_id.clone(),
                which: which.clone(),
            }),
            Mutation::ResolveComment {
                comment_id,
                resolved,
            } => Some(Operation::ResolveComment {
                comment_id: comment_id.clone(),
                resolved: *resolved,
            }),
            Mutation::DeleteComment { comment_id } => Some(Operation::DeleteComment {
                comment_id: comment_id.clone(),
            }),
            Mutation::EditComment {
                comment_id,
                text,
                date,
            } => Some(Operation::EditComment {
                comment_id: comment_id.clone(),
                text: text.clone(),
                date: date.clone(),
            }),
            Mutation::InsertEndnote {
                story_id,
                offset,
                paragraph,
                text,
            } => Some(self.lower_insert_endnote(story_id, *offset, *paragraph, text, mint_offset)),
            Mutation::DeleteEndnote { endnote_id } => Some(Operation::DeleteEndnote {
                endnote_id: endnote_id.clone(),
            }),
            Mutation::ConvertFootnoteToEndnote {
                story_id,
                footnote_id,
            } => {
                // The footnote's text (after its number and separator) and its
                // reference's place: the endnote takes both.
                let note = self
                    .footnotes()
                    .into_iter()
                    .find(|f| f.self_id == *footnote_id && f.story_id == *story_id)?;
                let insert =
                    self.lower_insert_endnote(story_id, note.offset, None, &note.text, mint_offset);
                let mut ops = vec![Operation::RemoveFootnote {
                    story_id: story_id.clone(),
                    footnote_id: footnote_id.clone(),
                }];
                match insert {
                    Operation::Batch { ops: more } => ops.extend(more),
                    one => ops.push(one),
                }
                Some(Operation::Batch { ops })
            }
            Mutation::CreateBookmark {
                name,
                page,
                destination,
                parent,
                index,
            } => {
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::CreateBookmark {
                    bookmark_id: base.clone(),
                    name: name.clone(),
                    parent: parent.clone(),
                    index: *index,
                    destination: destination.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    dest_id: format!("HyperlinkPageDestination/{base}"),
                })
            }
            Mutation::DeleteBookmark { bookmark_id } => Some(Operation::DeleteBookmark {
                bookmark_id: bookmark_id.clone(),
            }),
            // Engine ADR 1022 — Word's bookmarks and index markers.
            Mutation::InsertTextAnchor {
                story_id,
                offset,
                content_offset,
                name,
            } => {
                let (paragraph, local) = self.paragraph_at(story_id, *offset, *content_offset)?;
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertTextAnchor {
                    story_id: story_id.clone(),
                    paragraph,
                    offset: local,
                    self_id: format!("HyperlinkTextDestination/{base}"),
                    name: Some(name.clone()),
                    index: None,
                })
            }
            Mutation::DeleteTextAnchor { anchor_id } => Some(Operation::DeleteTextAnchor {
                anchor_id: anchor_id.clone(),
            }),
            Mutation::InsertIndexMarker {
                story_id,
                offset,
                content_offset,
                topic,
                sort_order,
            } => {
                let (paragraph, _) = self.paragraph_at(story_id, *offset, *content_offset)?;
                Some(Operation::InsertIndexMarker {
                    story_id: story_id.clone(),
                    paragraph,
                    topic: topic.clone(),
                    sort_order: sort_order.clone(),
                })
            }
            Mutation::RenameBookmark { bookmark_id, name } => Some(Operation::RenameBookmark {
                bookmark_id: bookmark_id.clone(),
                name: name.clone(),
            }),
            Mutation::MoveBookmark {
                bookmark_id,
                parent,
                index,
            } => Some(Operation::MoveBookmark {
                bookmark_id: bookmark_id.clone(),
                parent: parent.clone(),
                index: *index,
            }),
            Mutation::DeleteHyperlink { hyperlink_id } => Some(Operation::DeleteHyperlink {
                hyperlink_id: hyperlink_id.clone(),
            }),
            Mutation::EditHyperlink {
                hyperlink_id,
                name,
                url,
                page,
            } => {
                // Minted whether or not the edit needs a new destination:
                // the apply decides, and redo must land on the same id.
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::EditHyperlink {
                    hyperlink_id: hyperlink_id.clone(),
                    name: name.clone(),
                    url: url.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                })
            }
            Mutation::LinkFrames { from, to } => Some(Operation::LinkFrames {
                from: from.clone(),
                to: to.clone(),
            }),
            Mutation::UnlinkFrames { frame } => Some(Operation::UnlinkFrames {
                frame: frame.clone(),
                prev_next: None,
                // A user-initiated unlink has nothing to restore; the
                // field carries the target's pre-link story only when
                // the op is serving as `LinkFrames`'s inverse.
                restore_target: None,
            }),
            Mutation::ApplyStyle {
                story_id,
                start,
                end,
                style,
                scope,
                cell,
                paragraph,
            } => Some(Operation::ApplyStyle {
                paragraph: *paragraph,
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                style: style.clone(),
                scope: *scope,
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
            }),
            Mutation::InsertField {
                story_id,
                offset,
                field,
                content_offset,
            } => Some(Operation::InsertField {
                story_id: story_id.clone(),
                offset: *offset,
                field: field.clone(),
                content_offset: *content_offset,
            }),
            // v43 (D-01) — re-resolve a placeholder's cached display.
            Mutation::SetFieldValue {
                story_id,
                offset,
                value,
            } => Some(Operation::SetFieldValue {
                story_id: story_id.clone(),
                offset: *offset,
                value: value.clone(),
            }),
            // v43 (D-14) — asset placement. Resolves the element id to
            // its frame kind; the apply layer rejects non-graphic
            // frames (TextFrame / GraphicLine).
            Mutation::PlaceImage {
                element_id,
                uri,
                fit,
            } => {
                let node = self.resolve_frame_node_id(element_id)?;
                Some(Operation::PlaceImage {
                    frame: node,
                    image_uri: Some(uri.clone()),
                    fit: fit.clone(),
                })
            }
            // v50 (C-1 Stage B) — pixel save-back. Resolves the element id
            // to its frame kind; the apply layer rejects non-graphic frames
            // and captures the prior bytes/flag for the inverse.
            Mutation::ReplaceImageBytes { element_id, bytes } => {
                let node = self.resolve_frame_node_id(element_id)?;
                Some(Operation::ReplaceImageBytes {
                    frame: node,
                    bytes: bytes.as_ref().map(|b| b.0.clone()),
                    // Forward op — the apply layer captures the prior flag.
                    prior_has_image_element: None,
                })
            }
            // v81 (engine ADR 1308) — relink: the new source, its bytes
            // when the host has them, the picture's transform kept at the
            // size it had, the old source's metadata dropped.
            Mutation::RelinkImage {
                element_id,
                uri,
                bytes,
            } => {
                // A picture anchored in the text (ADR 208) is a Rectangle the
                // page-item lookup does not reach.
                let anchored = || {
                    self.scene
                        .stories
                        .iter()
                        .any(|s| {
                            paged_model::anchored_frame_in(&s.story.paragraphs, element_id)
                                .is_some()
                        })
                        .then(|| paged_mutate::NodeId::Rectangle(element_id.clone()))
                };
                let node = self.resolve_frame_node_id(element_id).or_else(anchored)?;
                let id = match &node {
                    paged_mutate::NodeId::Rectangle(id)
                    | paged_mutate::NodeId::Oval(id)
                    | paged_mutate::NodeId::Polygon(id) => id.clone(),
                    _ => String::new(),
                };
                let bytes = bytes.as_ref().map(|b| b.0.clone());
                let new_size = match &bytes {
                    Some(b) => paged_raster::probe(b).ok().map(|i| (i.width, i.height)),
                    None => self
                        .image_decode_cache
                        .borrow()
                        .get(uri)
                        .map(|img| (img.width, img.height)),
                };
                Some(Operation::RelinkImage {
                    image_transform: self.relinked_image_transform(&id, new_size),
                    frame: node,
                    image_uri: Some(uri.clone()),
                    bytes,
                    metadata_json: None,
                    has_image_element: None,
                })
            }
            Mutation::InsertGuide {
                spread_id,
                orientation,
                position,
                page_index,
            } => Some(Operation::InsertGuide {
                spread_id: spread_id.clone(),
                orientation: *orientation,
                position: *position,
                page_index: *page_index,
                guide_id: None,
            }),
            Mutation::MoveGuide { guide_id, position } => Some(Operation::MoveGuide {
                guide_id: guide_id.clone(),
                position: *position,
            }),
            Mutation::DeleteGuide { guide_id } => Some(Operation::DeleteGuide {
                guide_id: guide_id.clone(),
            }),
            Mutation::SetConditionVisible { condition, visible } => {
                Some(Operation::SetConditionVisible {
                    condition: condition.clone(),
                    visible: *visible,
                })
            }
            // C-64 — duplicate. Every id the clones take is minted HERE,
            // from the same two number lines the inserts use, so a batch
            // that duplicates and then inserts cannot hand one id out
            // twice (the canvas floor also covers ids that live only in
            // the source package, which the kernel's own minter cannot
            // see). How many is the kernel's answer — it is the op's own
            // validation, run without writing.
            //
            // `None` when that validation refuses: the caller reports the
            // kernel's reason (see `apply_mutation`), and inside a batch
            // the whole batch falls to the child-by-child lane, where a
            // source minted by an EARLIER child of the same batch exists
            // by the time this child is translated.
            Mutation::DuplicateElements {
                element_ids,
                offset,
            } => {
                let sources: Vec<NodeId> = element_ids.iter().map(element_to_node_id).collect();
                let demand = paged_mutate::duplicate_demand(&self.scene, &sources).ok()?;
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                Some(Operation::DuplicateNodes {
                    sources,
                    dx: offset.0,
                    dy: offset.1,
                    ids,
                    story_ids,
                })
            }
            // ADR 193 — paste. The ids are minted here, from the same
            // number lines as the inserts (see DuplicateElements above).
            // `None` when the snippet or the page refuses; the caller then
            // reports why (`apply_mutation`).
            Mutation::PasteElements {
                snippet,
                page_id,
                center,
            } => self
                .lower_paste(snippet, page_id, *center, mint_offset)
                .ok(),
            // Engine ADR 1039 — symbols. The ids are minted here, on the
            // inserts' number lines; the kernel validates.
            Mutation::CreateSymbol {
                name,
                element_ids,
                symbol_id,
                replace,
                nine_slice,
            } => {
                let replace = replace.unwrap_or(true);
                Some(Operation::CreateSymbol {
                    symbol_id: symbol_id
                        .clone()
                        .unwrap_or_else(|| self.mint_symbol_id(*mint_offset)),
                    name: name.clone(),
                    sources: element_ids.iter().map(element_to_node_id).collect(),
                    replace,
                    instance_id: replace.then(|| self.mint_page_item_id_with_offset(mint_offset)),
                    nine_slice: *nine_slice,
                })
            }
            // Engine ADR 1042 — the item becomes what its vector effects
            // describe; the kernel bakes and refuses.
            Mutation::ExpandAppearance { element_id } => Some(Operation::ExpandAppearance {
                node: element_to_node_id(element_id),
                restore: None,
            }),
            Mutation::RedefineSymbol {
                symbol_id,
                element_ids,
                name,
                nine_slice,
                replace,
            } => {
                let replace = !element_ids.is_empty() && replace.unwrap_or(true);
                Some(Operation::RedefineSymbol {
                    symbol_id: symbol_id.clone(),
                    sources: element_ids.iter().map(element_to_node_id).collect(),
                    name: name.clone(),
                    nine_slice: nine_slice.clone(),
                    replace,
                    instance_id: replace.then(|| self.mint_page_item_id_with_offset(mint_offset)),
                })
            }
            Mutation::PlaceSymbolInstance {
                symbol_id,
                page_id,
                at,
                linear,
                nine_slice,
            } => {
                let (spread_id, (ox, oy), _) = self.page_insert_context(page_id)?;
                let (x, y) = match at {
                    Some(p) => *p,
                    None => {
                        let page = self
                            .scene
                            .spreads
                            .iter()
                            .flat_map(|s| s.spread.pages.iter())
                            .find(|p| p.self_id.as_deref() == Some(page_id.as_str()))?;
                        (page.bounds.width() / 2.0, page.bounds.height() / 2.0)
                    }
                };
                let [a, b, c, d] = linear.unwrap_or([1.0, 0.0, 0.0, 1.0]);
                Some(Operation::PlaceSymbolInstance {
                    symbol_id: symbol_id.clone(),
                    spread: spread_id,
                    transform: [a, b, c, d, x + ox, y + oy],
                    instance_id: Some(self.mint_page_item_id_with_offset(mint_offset)),
                    nine_slice: *nine_slice,
                })
            }
            Mutation::BreakSymbolLink { element_id } => {
                let instance = element_id.raw_id().to_string();
                let demand = paged_mutate::symbol_break_demand(&self.scene, &instance)?;
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                Some(Operation::BreakSymbolLink {
                    instance,
                    ids,
                    story_ids,
                })
            }
            Mutation::DeleteSymbol { symbol_id } => Some(Operation::DeleteSymbol {
                symbol_id: symbol_id.clone(),
            }),
            Mutation::SetFlowGrowRule {
                story_id,
                grow,
                max_pages,
                copy_frame_options,
                master,
                first_master,
                even_master,
                section_start,
            } => Some(Operation::SetFlowGrowRule {
                story_id: story_id.clone(),
                rule: grow.then(|| paged_model::FlowGrowRule {
                    max_pages: *max_pages,
                    copy_frame_options: copy_frame_options.unwrap_or(false),
                    master: master.clone(),
                    first_master: first_master.clone(),
                    even_master: even_master.clone(),
                    section_start: match section_start.unwrap_or_default() {
                        paged_wire::SectionStartSpec::NewPage => paged_model::SectionStart::NewPage,
                        paged_wire::SectionStartSpec::OddPage => paged_model::SectionStart::OddPage,
                        paged_wire::SectionStartSpec::EvenPage => {
                            paged_model::SectionStart::EvenPage
                        }
                    },
                }),
            }),
            Mutation::ActivateConditionSet { set } => {
                Some(Operation::ActivateConditionSet { set: set.clone() })
            }
            Mutation::ApplyMasterToPage { page, master } => Some(Operation::ApplyMasterToPage {
                page: page.0.clone(),
                master: master.clone(),
            }),
            Mutation::OnMaster { master, mutation } => {
                let inner =
                    self.try_translate_frame_mutation_to_operation(mutation, mint_offset)?;
                Some(Operation::OnMaster {
                    master_id: master.clone(),
                    op: Box::new(inner),
                })
            }
            Mutation::CreateMaster {
                master,
                name,
                width_pt,
                height_pt,
                duplicate_of,
            } => Some(Operation::CreateMaster {
                master_id: master.clone(),
                name: name.clone(),
                width_pt: *width_pt,
                height_pt: *height_pt,
                duplicate_of: duplicate_of.clone(),
                restore_json: None,
            }),
            Mutation::DeleteMaster { master } => Some(Operation::DeleteMaster {
                master_id: master.clone(),
            }),
            Mutation::RenameMaster { master, name } => Some(Operation::RenameMaster {
                master_id: master.clone(),
                name: name.clone(),
            }),
            Mutation::SetPageOverrides { page, overrides } => Some(Operation::SetPageOverrides {
                page: page.0.clone(),
                overrides: overrides.clone(),
            }),
            // Engine ADR 1026 — the copies' ids are minted here, from the
            // same number lines as a paste's.
            Mutation::OverrideMasterItems {
                page,
                items,
                empty_text,
            } => {
                let copy =
                    paged_mutate::override_copy(&self.scene, page.as_str(), items, *empty_text)
                        .ok()?;
                let demand = paged_mutate::snippet_demand(&copy.snippet);
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                Some(Operation::OverrideMasterItems {
                    page: page.0.clone(),
                    items: items.clone(),
                    ids,
                    story_ids,
                    empty_text: *empty_text,
                })
            }
            Mutation::MovePage { page, after } => Some(Operation::MovePage {
                page_id: page.0.clone(),
                after_page_id: after.as_ref().map(|a| a.0.clone()),
            }),
            Mutation::PlacePage { page, origin_pt } => Some(Operation::SetProperty {
                node: NodeId::Page(page.0.clone()),
                path: PropertyPath::PageCanvasOrigin,
                value: Value::Lengths(origin_pt.map(|(x, y)| vec![x, y]).unwrap_or_default()),
            }),
            Mutation::DuplicatePage { page } => Some(Operation::DuplicatePage {
                page: page.0.clone(),
                clone_spread_json: None,
            }),
            Mutation::InsertSection {
                at_page,
                prefix,
                numbering_style,
                start_at,
            } => Some(Operation::InsertSection {
                at_page: at_page.0.clone(),
                prefix: prefix.clone(),
                numbering_style: numbering_style.clone(),
                start_at: *start_at,
                self_id: None,
            }),
            Mutation::EditSection {
                section_id,
                prefix,
                numbering_style,
                start_at,
            } => Some(Operation::EditSection {
                section_id: section_id.clone(),
                prefix: prefix.clone(),
                numbering_style: numbering_style.clone(),
                start_at: *start_at,
            }),
            Mutation::DeleteSection { section_id } => Some(Operation::DeleteSection {
                section_id: section_id.clone(),
            }),
            // ── W3.A1 table structure — 1:1 with the Operation. ──────
            Mutation::SetRowHeight {
                story_id,
                table_id,
                row,
                height,
                auto_grow,
            } => Some(Operation::SetRowHeight {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                row: *row,
                height: *height,
                auto_grow: *auto_grow,
                clear_auto_grow: false,
            }),
            Mutation::SetColumnWidth {
                story_id,
                table_id,
                col,
                width,
            } => Some(Operation::SetColumnWidth {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                col: *col,
                width: *width,
            }),
            Mutation::InsertTableRow {
                story_id,
                table_id,
                at,
            } => Some(Operation::InsertTableRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
                restore: None,
            }),
            // Engine ADR 1052 — content controls: each one value set.
            Mutation::SetContentControlValue {
                story_id,
                control_id,
                value,
            } => Some(Operation::SetContentControlValue {
                story_id: story_id.clone(),
                control_id: control_id.clone(),
                value: value.clone(),
            }),
            Mutation::ToggleContentControl {
                story_id,
                control_id,
            } => Some(Operation::SetContentControlValue {
                story_id: story_id.clone(),
                control_id: control_id.clone(),
                value: "toggle".to_string(),
            }),
            Mutation::ChooseContentControlItem {
                story_id,
                control_id,
                index,
            } => {
                let item =
                    self.content_control(story_id, control_id)
                        .and_then(|c| match c.kind {
                            paged_model::ContentControlKind::DropDown { items, .. } => {
                                items.get(*index as usize).map(|i| i.value.clone())
                            }
                            _ => None,
                        })?;
                Some(Operation::SetContentControlValue {
                    story_id: story_id.clone(),
                    control_id: control_id.clone(),
                    value: item,
                })
            }
            Mutation::DeleteTable { story_id, table_id } => Some(Operation::RemoveNode {
                node: NodeId::Table {
                    story_id: story_id.clone(),
                    table_id: table_id.clone(),
                },
            }),
            Mutation::DeleteTableRow {
                story_id,
                table_id,
                at,
            } => Some(Operation::DeleteTableRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
            }),
            Mutation::InsertTableColumn {
                story_id,
                table_id,
                at,
            } => Some(Operation::InsertTableColumn {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
                restore: None,
            }),
            Mutation::DeleteTableColumn {
                story_id,
                table_id,
                at,
            } => Some(Operation::DeleteTableColumn {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
            }),
            // W1.12a — header / footer row inserts. The `restore` blob is
            // engine-internal (the Remove* inverse fills it); wire callers
            // always insert empties, so `restore: None`.
            Mutation::InsertHeaderRow { story_id, table_id } => Some(Operation::InsertHeaderRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                restore: None,
            }),
            Mutation::RemoveHeaderRow { story_id, table_id } => Some(Operation::RemoveHeaderRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
            }),
            Mutation::InsertFooterRow { story_id, table_id } => Some(Operation::InsertFooterRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                restore: None,
            }),
            Mutation::RemoveFooterRow { story_id, table_id } => Some(Operation::RemoveFooterRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
            }),
            // W1.12b — merge / split spans.
            Mutation::SetCellSpan {
                story_id,
                table_id,
                row,
                col,
                row_span,
                column_span,
            } => Some(Operation::SetCellSpan {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                row: *row,
                col: *col,
                row_span: *row_span,
                column_span: *column_span,
            }),
            _ => None,
        }
    }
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
