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

//! Typed message channel between the React main thread and the
//! canvas Web Worker.
//!
//! Envelopes are versioned serde structs with externally-tagged
//! enums (`kind`/`payload`) so the TS side can switch on `kind`
//! without knowing the Rust enum representation. Every message
//! carries a `seq` for ordering / acknowledgement bookkeeping;
//! the main thread is the source of `seq` for its outgoing
//! messages, the worker echoes `seq` back in the corresponding
//! `WorkerToMain`.
//!
//! Camera updates are NOT in this channel — they go through the
//! `SharedArrayBuffer` defined in `crate::camera` for sub-frame
//! latency.

use paged_renderer::PageId;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tsify_next::Tsify;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::model::{DocumentHandle, DocumentStats};

mod export_wire;
pub use export_wire::ExportPdfWireOptions;
mod story_grow;
pub use story_grow::StoryGrowRule;
pub mod protocol_history;

// MainToWorker / WorkerToMain are `#[serde(flatten)]`-style structs
// over a discriminated union (`MainToWorkerKind` / `WorkerToMainKind`).
// Tsify-next emits these as `interface MainToWorker extends
// MainToWorkerKind` which is invalid TypeScript — TS interfaces
// can't extend a type-alias union. Manual TS type aliases via
// intersection give consumers the discriminated-union view they need.
//
// Tsify derives stay off both outer envelope structs; they're
// JSON-serialized through `handleMessage(string) -> string`, so the
// only consumer of their TS shape is the worker-message marshalling
// on the main thread.
#[wasm_bindgen(typescript_custom_section)]
const TS_ENVELOPES: &'static str = r#"
export type MainToWorker = MainToWorkerKind & {
  seq: number;
  protocol: ProtocolVersion;
};

export type WorkerToMain = WorkerToMainKind & {
  seq: number | null;
  protocol: ProtocolVersion;
};
"#;

/// Bumped on any incompatible change to the channel envelopes.
/// Main thread compares this against its bundled value at worker
/// handshake and refuses to proceed on mismatch — better to fail
/// loud than to silently desync.
///
/// What each bump changed: [`protocol_history`].
pub const PROTOCOL_VERSION: ProtocolVersion = ProtocolVersion(91);

mod idml_losses;
use idml_losses::read_idml_losses;
pub use idml_losses::IDML_LEGACY_LOSS;

/// A per-run script budget on the wire (v63). Every field is optional
/// and falls back to the engine's default, so a caller overrides only
/// what it means to.
///
/// `wall_clock_ms: Some(0)` DISABLES the deadline — the loop, recursion
/// and stack guards still apply. Absent keeps the default 2 s. The zero
/// sentinel exists because a nested `Option<Option<u64>>` on the wire
/// distinguishes "unset" from "explicitly none" only by JSON `null`
/// nesting, which is not worth the ambiguity in a hand-written payload.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ScriptBudgetWire {
    #[serde(default)]
    pub loop_iterations: Option<u64>,
    #[serde(default)]
    pub recursion_depth: Option<usize>,
    #[serde(default)]
    pub stack_size: Option<usize>,
    /// Milliseconds; `0` disables the wall clock.
    #[serde(default)]
    pub wall_clock_ms: Option<u64>,
}

/// v71 — one call a suspended script makes on the host's object
/// registry (ADR 323 `host.objects`). Addresses, selectors and op values
/// are the registry's own spelling; core never interprets a `plugin:`
/// address.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum HostObjectCall {
    /// `objects.get(address, path)`. Answer: the `ObjectValue`.
    Get { address: String, path: String },
    /// `objects.batch(ops)` — `ObjectOp[]` (`{ op: "set", address, path,
    /// value }`, `create`, `delete`), committed as ONE undo step. Answer:
    /// the `ObjectWriteResult`; a refusal is the answer's `error` (with
    /// the failing op's `index`).
    Batch {
        #[tsify(type = "unknown[]")]
        ops: Vec<serde_json::Value>,
    },
    /// `objects.query(selector)`. Answer: `string[]`.
    Query { selector: String },
    /// `objects.schema(addressOrKind)`. Answer: `PropertySchema[]`.
    Schema { target: String },
    /// `objects.invoke(id, args)` — a typed command (`core.<op>` or a
    /// plugin's), run by the host's registry as ONE batch. Answer: the
    /// command's result (`{ created, undoSteps }` for a core command).
    /// Additive within v71.
    Invoke {
        id: String,
        #[serde(default)]
        #[tsify(type = "unknown")]
        args: serde_json::Value,
    },
    /// `objects.commands(owner?)` — the typed commands the host offers
    /// (core's first), optionally of one owner (`"core"`, a plugin id).
    /// Answer: `CommandInfo[]`. Additive within v71.
    Commands {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        owner: Option<String>,
    },
}

/// v71 — the host's answer to one `HostObjectCall`: `value` on success,
/// `error` when the registry refused (the script sees an exception
/// carrying `code`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HostObjectAnswer {
    #[serde(default)]
    #[tsify(optional, type = "unknown")]
    pub value: serde_json::Value,
    #[serde(default)]
    pub error: Option<HostObjectError>,
}

/// v71 — a refused host-object call: the registry's `ObjectErrorCode`
/// (`unknownAddress`, `unknownPath`, `invalidValue`, `readOnly`,
/// `denied`, `unmapped`, `failed`, …), its reason, and for a batch the
/// index of the op that failed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HostObjectError {
    pub code: String,
    pub reason: String,
    #[serde(default)]
    pub index: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct ProtocolVersion(pub u32);

/// One element a mutation minted, in the order it was minted.
///
/// A single mutation reports its one creation as
/// `MutationApplied::created_id`. A `Batch` mints as many as it has
/// creating children and used to report only the LAST — so a caller
/// authoring through batches could not learn what it had just made, and
/// had to either send one mutation per element (paying a full rebuild
/// each) or re-discover the ids with a scene walk. This is the list it
/// could not get.
///
/// A `DuplicateElements` fills it too (C-64): it is the one single
/// mutation that mints more than one element — a clone per source, in
/// the order the sources were named — so `created_id` (its LAST clone)
/// could not carry the answer. A group's clone is one entry, its group
/// id; a text frame's clone carries the story copied for it.
///
/// `handle` is the name a C-15 `BindCreated` child gave the element
/// (`None` when nothing named it); `story_id` is the story the creating
/// child minted alongside it — a text frame's `ParentStory` — which is
/// what a later `insertText` addresses.
///
/// Additive per governance rule 1 (`#[serde(default)]` on the reply
/// field): an older main thread that ignores it reads exactly what it
/// read before, so this is not a PROTOCOL_VERSION bump.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MintedElement {
    /// The C-15 handle bound to this element, if any.
    pub handle: Option<String>,
    /// The element the creating child minted.
    pub element: crate::element_selection::ElementId,
    /// The story minted with it, for the kinds that carry one.
    pub story_id: Option<String>,
}

/// v77 (engine ADR 1030) — one named undo step on the wire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct UndoLogEntryWire {
    /// What `UndoTo` / `RedoTo` name.
    pub applied_seq: u64,
    /// The step's name: the caller's words, or the engine's English
    /// default.
    pub label: String,
    /// The derivation key of an engine default (`moveFrame`,
    /// `set:fillColor`, `gesture:rotate`, `batch`, `script`), for a host
    /// that translates the defaults it knows; `None` when a caller named
    /// the step.
    #[serde(default)]
    pub key: Option<String>,
}

impl From<crate::model::UndoLogEntry> for UndoLogEntryWire {
    fn from(e: crate::model::UndoLogEntry) -> Self {
        Self {
            applied_seq: e.applied_seq,
            label: e.label.text,
            key: e.label.key,
        }
    }
}

/// Concept 3 — PDF export options as the dialog sends them. Every
/// field is optional/defaulted so the wire stays forward-compatible;
/// the worker maps it onto `paged_export_pdf::ExportOptions`.
/// One file an IDML export's image links point at — the wire form of
/// `idml_export::ExportedLink` (see `IdmlExported.links`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ExportedLinkWire {
    /// The basename the `<Link>` was written with (decoded: the name on
    /// disk).
    pub file_name: String,
    /// The URI the model held for the asset — empty for an image that
    /// existed only as bytes (its name was minted from the frame id).
    pub source_uri: String,
    /// Whether `bytes` carries the image's encoded file. `false` for a
    /// link-only frame: the host copies the file from `source_uri`.
    pub has_bytes: bool,
    #[tsify(type = "number[]")]
    pub bytes: ByteBuf,
}

/// panels.md gap 20 — one structured PDF-export preflight finding for
/// the export dialog's findings list. The wire mirror of
/// `paged_export_pdf::PreflightFinding`. `severity` is `"warning"` /
/// `"error"`; `code` is a stable machine tag (`"font_not_embeddable"`
/// / `"image_missing_bytes"`); `page_index` is the 0-based body-page
/// the finding was raised on (`None` for document-level findings).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PreflightFinding {
    pub code: String,
    pub severity: String,
    pub message: String,
    #[serde(default)]
    pub page_index: Option<u32>,
    /// v91 (engine ADR 1389) — the page item the finding is about (the
    /// frame of an overset story, of a missing or undecodable picture),
    /// so a host can select it and go to it. Absent when the finding is
    /// about no one item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub item: Option<crate::element_selection::ElementId>,
}

/// v91 (engine ADR 1389) — what a check checked: the job a preflight or an
/// export ran, sent with `ExportPdfBegin` and echoed on `PdfExported`, so a
/// host keeps a result with the job it answers and drops a late one whose
/// job is not the one it asked for. The engine reads none of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CheckJob {
    /// `pdf`, `layout`, `file`, … — the kind of check.
    pub kind: String,
    /// The output format or standard (`pdf17`, `pdfx4`, …).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub standard: Option<String>,
    /// The named profile, when one was used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub profile: Option<String>,
    /// The first and last page checked (1-based, inclusive); absent: all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub page_from: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub page_to: Option<u32>,
    /// The data set (or record) the check ran with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub dataset: Option<String>,
    /// The host's summary of the links' state when it ran.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub link_state: Option<String>,
}

/// v44 (C-6 / I-06) — one pyramid tile on the wire. `rgba` is tightly
/// packed RGBA8 (`width*height*4` bytes, row-major); `[x, y]` is the
/// tile's origin in level-space px (the provider's grid origin). The
/// worker interns these into its budgeted LRU tile cache; the renderer's
/// resource provider serves them back as `paged_renderer::ProviderTile`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTileWire {
    /// Tile origin x in level-space px.
    pub x: u32,
    /// Tile origin y in level-space px.
    pub y: u32,
    /// Pixel width of the buffer.
    pub width: u32,
    /// Pixel height of the buffer.
    pub height: u32,
    /// Tightly packed RGBA8, row-major. Length must be `width*height*4`.
    #[tsify(type = "number[]")]
    pub rgba: ByteBuf,
}

/// v44 (C-6 / I-06) — one image's tile-miss request: the tiles a claimed
/// image lacked at `level` during the last build. `tiles` are grid origins
/// `[x, y]` in level-space px; `generation` is the pyramid revision the
/// request was computed against (the host echoes it on submit so a stale
/// reply is dropped).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ResourceTilesNeededWire {
    pub image_id: String,
    pub level: u8,
    pub tiles: Vec<[u32; 2]>,
    pub generation: u64,
}

impl From<paged_renderer::ResourceTilesNeeded> for ResourceTilesNeededWire {
    fn from(n: paged_renderer::ResourceTilesNeeded) -> Self {
        Self {
            image_id: n.image_id,
            level: n.level,
            tiles: n.tiles,
            generation: n.generation,
        }
    }
}

/// One message from main → worker. (Tsify derive intentionally
/// omitted; see `TS_ENVELOPES` above for the TS-side declaration.)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MainToWorker {
    pub seq: u64,
    pub protocol: ProtocolVersion,
    #[serde(flatten)]
    pub kind: MainToWorkerKind,
}

/// v70 — which registry a `RegisterFont` / `ClearFontRegistry` addresses.
/// `document` is the registry document text lays out with (and the one
/// `FontSummary.isMissing` and substitution tracing read); `sceneLayer` is
/// consulted by plugin scene-layer text only, ahead of the document's.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum FontScope {
    #[default]
    Document,
    SceneLayer,
}

/// v70 — `ClearFontRegistry`'s optional payload.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ClearFontRegistryPayload {
    #[serde(default)]
    pub scope: FontScope,
}

/// The discriminated payload of a `MainToWorker` message. Tagged so
/// TS can do `switch (msg.kind) { case "loadDocument": ... }` against
/// camelCase field names. `rename_all_fields` cascades to struct
/// variants so e.g. `cmyk_icc_profile` becomes `cmykIccProfile` on
/// the wire — the TS protocol mirror locks the camelCase contract.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind",
    content = "payload"
)]
pub enum MainToWorkerKind {
    /// Initial handshake. Worker replies with `WorkerToMainKind::Ready`
    /// once it has loaded its WASM and is ready for the first
    /// `LoadDocument`. Sent once per worker lifetime.
    Hello,
    /// Replace the active document with `bytes`. Returns
    /// `DocumentLoaded` (success) or `LoadFailed`.
    LoadDocument {
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        font: Option<ByteBuf>,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        cmyk_icc_profile: Option<ByteBuf>,
        /// v84 (engine ADR 1314) — compose these pages (indices) first and
        /// answer with a provisional document (`DocumentHandle.provisional`),
        /// the rest composed by `ComposeNext`. Absent: the whole document
        /// is built before the reply, as before.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        first_pages: Option<Vec<u32>>,
    },
    /// Replace the active document with a freshly-minted EMPTY one: a
    /// single page sized `width_pt` × `height_pt` (points), seeded with
    /// the default master / styles / swatches a parsed IDML carries.
    /// Backs the editor's File ▸ New — the engine synthesises the blank
    /// IDML package and loads it through the normal parse path, so the
    /// result is identical in shape to `LoadDocument` (and `source_idml`
    /// is populated for save-back). `font` is the optional default-font
    /// fallback (the editor's auto-loaded Inter) so text the user then
    /// types has glyph metrics, mirroring `LoadDocument`. Returns
    /// `DocumentLoaded` (success) or `LoadFailed`.
    NewBlankDocument {
        width_pt: f32,
        height_pt: f32,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        font: Option<ByteBuf>,
        /// v81 (engine ADR 1307) — how many pages (1 to 999; absent: one).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        pages: Option<u32>,
        /// v81 (engine ADR 1307) — lay the pages out as facing spreads
        /// (`FacingPages`): page 1 alone as a right-hand page, then
        /// left/right pairs. Absent: one page per spread.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[tsify(optional)]
        facing_pages: bool,
    },
    /// Register a named font with the worker's family resolver. Persists
    /// across loads so a fidelity test can preload Poppins/Roboto/etc
    /// once per worker. Sent while a document is open, it also reaches
    /// that document: the stories whose runs now resolve to the new face
    /// are re-laid out before the reply (no protocol change: the reply is
    /// still `FontRegistered`; re-render to see it).
    /// Reply: `FontRegistered`.
    ///
    /// v70 — `scope` (default `"document"`, today's behaviour). A
    /// `"sceneLayer"` face goes to a separate table that only scene-layer
    /// text resolves through (before the document registry): it never
    /// lays out document text, never clears `FontSummary.isMissing` and
    /// never enters substitution tracing — a plugin's face cannot stand in
    /// for a font the document lacks.
    RegisterFont {
        family: String,
        #[serde(default)]
        style: Option<String>,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
        #[serde(default)]
        scope: FontScope,
    },
    /// Drop every font previously registered via `RegisterFont` in one
    /// scope. Reply: `FontRegistryCleared`. Useful between two
    /// consecutive packs in a long-running worker, and for dropping a
    /// plugin's scene faces without touching the document's.
    ///
    /// v70 — the payload `{ scope }` is OPTIONAL: `{ kind:
    /// "clearFontRegistry" }` (no payload, the message every older host
    /// sends) clears the document registry, as before. It is a newtype
    /// over an `Option` because an adjacently tagged struct variant
    /// requires its `payload`, which would have refused that message.
    ClearFontRegistry(#[tsify(optional)] Option<ClearFontRegistryPayload>),
    /// Concept 2 — register a named ICC profile with the worker's
    /// colour-profile registry (the `RegisterFont` pattern: sent any
    /// time, persists across loads). Profiles are assets shipped by
    /// the editor and loaded over the wire — never baked into the
    /// wasm binary. `Mutation::SetColorSettings` resolves working-
    /// space names against this registry; a document whose designmap
    /// names a registered profile picks it up at load automatically.
    /// Reply: `ColorProfileRegistered`.
    RegisterColorProfile {
        name: String,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
    },
    /// Apply a content mutation. Phase 1 returns `MutationFailed`
    /// (NotImplemented). The message exists so the JS side can plumb
    /// it end-to-end now.
    Mutate(Mutation),
    /// v76 (engine ADR 1004) — apply `mutation` as part of the undo step
    /// `applied_seq` names (the `appliedSeq` of the `MutationApplied` /
    /// `GestureCommitted` reply that committed it) instead of as a step of
    /// its own: one undo reverts both, one redo replays both. The write a
    /// change provokes — a rebuild of what an edit invalidated — joins the
    /// edit. Allowed only while that step is the last in the undo history
    /// and no undo or redo has run since; otherwise the reply is
    /// `MutationFailed` with `NotAmendable` and nothing is applied. Reply as
    /// for `Mutate`; its `appliedSeq` names the amended step from then on.
    AmendMutation {
        applied_seq: u64,
        mutation: Mutation,
        /// v77 (engine ADR 1030) — rename the amended step. Absent keeps
        /// the name it had.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        label: Option<String>,
    },
    /// v77 (engine ADR 1030) — name the undo step `applied_seq` `label`
    /// (the caller's words, shown by the History panel and the Edit menu,
    /// instead of the engine's default), when it is still the top of the
    /// undo log: the step the caller's write just made (the `appliedSeq` of
    /// its `MutationApplied` / `GestureCommitted` reply). A separate message
    /// rather than a labelled `Mutate`, so a write's own message stays the
    /// one every recorder and lane already knows. A blank label keeps the
    /// default. Reply: `StepLabeled` (`labeled: false` when the step is no
    /// longer the top, or the write logged none).
    LabelStep { applied_seq: u64, label: String },
    /// v77 (engine ADR 1030) — read the named undo timeline: the newest
    /// `limit` undo steps (oldest first) and redo steps (next redo first);
    /// absent = all of them. Reply: `UndoLog`.
    RequestUndoLog {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        limit: Option<u32>,
    },
    /// v77 (engine ADR 1030) — undo every step down to and including the
    /// step `applied_seq` (an `UndoLog.undo` entry), in one round trip.
    /// Reply: `UndoApplied` (its `undoneSeq` is `applied_seq`, `steps` how
    /// many were undone, `pageIds` every page they touched), or
    /// `MutationFailed` when that step is not on the undo log.
    UndoTo { applied_seq: u64 },
    /// v77 (engine ADR 1030) — redo every step up to and including the
    /// step `applied_seq` (an `UndoLog.redo` entry). Reply: `RedoApplied`
    /// or `MutationFailed`, as for `UndoTo`.
    RedoTo { applied_seq: u64 },
    /// v77 (engine ADR 1030) — make the document what it was right after
    /// the step `applied_seq` (`0`: before the oldest step on the undo
    /// log), as ONE new undo step named `label` (default "Restore"): the
    /// History panel's snapshot restore. The steps it walked over stay
    /// recoverable — undoing the restore brings them back. Reply:
    /// `MutationApplied` (its `appliedSeq` names the new step), or
    /// `MutationFailed` when the step is on neither log or is current.
    RestoreTo {
        applied_seq: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        label: Option<String>,
    },
    /// v77 (engine ADR 1030) — keep at most `depth` undo steps (clamped to
    /// 1..=10,000, the cap of ADR 110); a shallower depth evicts the oldest
    /// steps now. Held by the worker across document loads. Reply:
    /// `HistoryDepthApplied` with the depth in force.
    SetHistoryDepth { depth: u32 },
    /// Request the per-page display list. Worker replies with
    /// `DisplayListReady` carrying a small descriptor (page id +
    /// command count + generation counters). Phase 1 does not stream
    /// the actual command buffer over `postMessage` — it stays in
    /// shared worker memory; the JS side calls into wasm directly
    /// for the bytes when it needs them.
    RequestPage { page_id: PageId, lod: LodTier },
    /// Hit-test a document-space point. Reply: `HitResult`.
    HitTest {
        page_id: PageId,
        doc_point: (f32, f32),
        filter: HitFilter,
    },
    /// Render a snapshot (low-resolution thumbnail) of a page.
    /// Reply: `SnapshotReady` with PNG bytes. Used by the navigator
    /// and the canvas at overview zoom. `dpi` is optional and wins
    /// over `target_width_px` when both are provided (the fidelity
    /// suite uses DPI directly so the resulting PNG matches
    /// `pdftoppm -r <dpi>` byte-for-byte at the dimension boundary).
    RequestSnapshot {
        page_id: PageId,
        target_width_px: u32,
        #[serde(default)]
        dpi: Option<f32>,
        /// v70 — draw the page without these items (a group: all its
        /// members): a slideshow build step, rendered without touching the
        /// document. Empty draws the page as it is.
        #[serde(default)]
        hide_items: Vec<crate::element_selection::ElementId>,
        /// ADR 205 — draw the canvas's editor-only markers (the pink
        /// highlight behind text in a substitute face, the ghost-cross over
        /// EPS/PDF content that cannot be drawn) and its soft proof. Off by
        /// default: a snapshot is drawn as the exports draw the page, so a
        /// PNG export, a test or a script never carries them. The page
        /// thumbnails, which show the canvas, ask for them.
        #[serde(default)]
        markers: bool,
        /// Extensions ADR 338 (`render.snapshot@2`) — draw nothing but
        /// these items, in their stacking order, on a page otherwise
        /// empty: a group draws its members, a container what is pasted
        /// into it, a `storyRange` every frame of the story's thread.
        /// Empty draws every item.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        only: Vec<crate::element_selection::ElementId>,
        /// Extensions ADR 338 — draw this page region (page pt) alone,
        /// grown outward to whole pixels (`SnapshotPng.region`);
        /// `target_width_px` then sizes the region. Absent: the page.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        clip: Option<crate::snapshot::SnapshotClip>,
        /// Extensions ADR 338 — `"png"` (the default) or `"rgba"`: raw
        /// straight-alpha RGBA8 in `SnapshotPng.rgba`. Editor ADR 288 adds
        /// `"jpeg"`, `"webp"` and `"tiff"`: the file in `SnapshotPng.bytes`,
        /// encoded by `paged-raster`, drawn on the CPU rasterizer.
        #[serde(
            default,
            skip_serializing_if = "crate::snapshot::SnapshotFormat::is_png"
        )]
        format: crate::snapshot::SnapshotFormat,
        /// Extensions ADR 338 — `"paper"` (white, the default) or
        /// `"transparent"`.
        #[serde(default, skip_serializing_if = "is_paper")]
        background: crate::snapshot::SnapshotBackground,
        /// Extensions ADR 338 — on a transparent ground, crop the image to
        /// the pixels something was drawn on (an item's stroke and
        /// effects included); `SnapshotPng.region` says where it sits.
        /// Nothing drawn answers `SnapshotError::NothingDrawn`.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        trim: bool,
        /// Editor ADR 288 (asset export) — `format: "jpeg"`: the quality,
        /// 1 to 100 (absent: 90). Other formats ignore it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        quality: Option<u8>,
        /// Engine ADR 1035 — draw this story alone, laid out by the
        /// engine in a frame at its bounds on `page_id`, in a copy of the
        /// document (which is not changed). `only` is then ignored; an
        /// absent `clip` draws the frame's box.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        story: Option<crate::snapshot::SnapshotStory>,
    },
    /// Replace the worker's current selection. Phase 3 Item 1 — the
    /// worker mirrors the main thread's `ContentSelection` so the
    /// caret / selection geometry queries have a stable state to
    /// read.
    SetSelection {
        selection: Option<crate::selection::ContentSelection>,
    },
    /// Compute selection geometry (rect-per-line). Reply:
    /// `SelectionGeometry`.
    RequestSelectionGeometry {
        selection: crate::selection::ContentSelection,
    },
    /// Compute caret geometry for a selection. Reply:
    /// `CaretGeometry`.
    RequestCaretGeometry {
        selection: crate::selection::ContentSelection,
    },
    /// panels.md (W0.6 caret queries) — vertical caret navigation:
    /// move the caret one visible line up/down from `offset`,
    /// targeting the column nearest the source caret's x. Reply:
    /// `CaretNavResult` whose `offset` is `None` when there's no line
    /// in that direction (caret already on the first/last line).
    RequestCaretNav {
        story_id: String,
        offset: u32,
        direction: crate::geometry::CaretDirection,
        /// W1.13 — cell qualifier (rides v35, additive). `None` ⇒
        /// `offset` is a story-local body offset; `Some` ⇒ cell-local.
        /// Navigation stays WITHIN the addressed stream (a cell's
        /// caret-up/down does not escape the cell). See `TextCellAddr`.
        #[serde(default)]
        cell: Option<crate::selection::TextCellAddr>,
    },
    /// panels.md (W0.6 caret queries) — the `[line_start, line_end]`
    /// story offsets of the visible line containing `offset` (Home /
    /// End targets). Reply: `LineBoundsResult`.
    RequestLineBounds {
        story_id: String,
        offset: u32,
        /// W1.13 — cell qualifier (rides v35, additive). See
        /// `RequestCaretNav::cell`.
        #[serde(default)]
        cell: Option<crate::selection::TextCellAddr>,
    },
    /// Aftercare-A (protocol v31) — the `[start, end]` story byte
    /// offsets of the word containing the character at `offset`, per
    /// Unicode word segmentation (UAX-29). The editor flips
    /// double-click word-selection on this. Reply: `WordBoundsResult`.
    /// Offsets are story-local *bytes* — the same address space
    /// `HitResult.offset_within_story` / `RequestLineBounds` /
    /// `RequestCaretNav` use. An offset that lands on a run of
    /// whitespace selects that whitespace span (documented in
    /// `word_bounds`); an offset past the story end clamps to the
    /// final word.
    RequestWordBounds {
        story_id: String,
        offset: u32,
        /// W1.13 — cell qualifier (rides v35, additive). When `Some`,
        /// offsets are cell-local and segmentation runs over the cell's
        /// text. See `RequestCaretNav::cell`.
        #[serde(default)]
        cell: Option<crate::selection::TextCellAddr>,
    },
    /// W1.23 (protocol v35) — the `[start, end)` story byte offsets of
    /// the paragraph containing the character at `offset`. The editor
    /// flips triple-click paragraph-selection on this. Reply:
    /// `ParagraphBoundsResult`. Offsets are story-local *bytes* — the
    /// same address space `HitResult.offset_within_story` /
    /// `RequestWordBounds` / `RequestLineBounds` use; a paragraph is a
    /// maximal run between the synthetic inter-paragraph `\n`
    /// separators (the boundary `\n` is excluded from the span). An
    /// offset past the story end clamps to the final paragraph. Mirrors
    /// `RequestWordBounds` exactly.
    RequestParagraphBounds {
        story_id: String,
        offset: u32,
        /// W1.13 — cell qualifier (rides v35, additive). See
        /// `RequestCaretNav::cell`.
        #[serde(default)]
        cell: Option<crate::selection::TextCellAddr>,
    },
    /// Undo the most recent applied mutation. Reply: `UndoApplied`
    /// or `MutationFailed` (when the log is empty).
    Undo,
    /// Re-apply the most recently undone mutation. Reply:
    /// `RedoApplied` or `MutationFailed`.
    Redo,
    /// Phase A — replace the worker's element selection. Selection is
    /// application state (not in the Operation log); the worker
    /// mirrors it so geometry queries have a stable read.
    /// Reply: `ElementSelectionApplied`.
    SetElementSelection {
        ids: Vec<crate::element_selection::ElementId>,
        mode: crate::element_selection::SelectionMode,
    },
    /// Phase A — return every selectable element whose oriented bounds
    /// intersect `rect` (page-local `[top, left, bottom, right]`).
    /// Reply: `MarqueeHits`.
    ///
    /// v79 (engine ADR 1011, amendment 1) — `rect` may leave the page: it
    /// is a rectangle on the canvas, measured from `page_id`, and takes
    /// from every page and the pasteboard under it. `mode` (absent ⇒
    /// `intersect`) and `scope` (absent ⇒ the leaves, as before) are
    /// `CanvasModel::marquee_hits_with`'s.
    RequestMarqueeHits {
        page_id: PageId,
        rect: [f32; 4],
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        mode: Option<crate::hit::MarqueeMode>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        scope: Option<crate::hit::MarqueeScope>,
    },
    /// Phase A — fetch oriented geometry (raw bounds + composed
    /// transform) for one or more elements so the overlay can draw
    /// selection chrome without re-deriving the math in TS.
    /// Reply: `ElementGeometry`.
    RequestElementGeometry {
        ids: Vec<crate::element_selection::ElementId>,
    },
    /// Phase H — return every leaf descendant of the named group.
    /// Used by the canvas's double-click-to-enter-group gesture.
    /// Reply: `GroupLeaves`.
    RequestGroupLeaves { group_id: String },
    /// Step 5 — request the path-anchor table for a single Polygon /
    /// Rectangle / Oval / TextFrame so the path-edit overlay can draw
    /// one dot per anchor + Bezier-handle pair. Reply: `PathAnchors`.
    /// Elements that don't carry an `anchors` array (rectangles
    /// declared via `GeometricBounds` only) come back with `anchors`
    /// empty.
    RequestPathAnchors {
        id: crate::element_selection::ElementId,
    },
    /// v66 (RFI C-69) — a text frame's composed glyphs as outlines.
    RequestTextOutlines {
        id: crate::element_selection::ElementId,
    },
    /// v67 (RFI C-68) — snap one page-local point. Reply: `SnapPoint`.
    RequestSnapPoint {
        query: crate::snap_point::SnapPointQuery,
    },
    /// v67 (RFI C-68) — replace the session's snapping preferences (all
    /// gestures and `RequestSnapPoint` obey them). Survives document
    /// loads; not saved, not undoable. Reply: `SnapSettingsApplied`.
    SetSnapSettings {
        settings: crate::snap_point::SnapSettings,
    },
    /// v77 (editor ADR 287) — how the screen draws the document: Preview,
    /// Outline, Overprint Preview or Pixel Preview; v81 (engine ADR 1306)
    /// also whether nonprinting items show and whether the screen is a
    /// proof. Survives document loads; not saved, not undoable; exports
    /// and separations never see it. The mode is drawn at raster time;
    /// the v81 flags are options of the live build, so changing one
    /// rebuilds every page (`ViewSettingsApplied.rebuilt`). Reply:
    /// `ViewSettingsApplied`.
    SetViewSettings { settings: crate::view::ViewSettings },
    /// v75 — the session's role and the host's overrides, against which
    /// the document's template policy is applied (editor
    /// `docs/composable-editor.md` §7). Survives document loads; not saved,
    /// not undoable. Reply: `SessionPolicyApplied`.
    SetSessionPolicy {
        policy: paged_template::SessionPolicy,
    },
    /// v75 — fill template fields: the values are checked against the
    /// fields' constraints and applied as ONE batch mutation (one undo step,
    /// checked against the session's policy). Reply: `MutationApplied` /
    /// `MutationFailed` as for `Mutate`, or `TemplateFieldsRefused` when a
    /// value does not fit its field (then nothing is applied).
    SetTemplateFields {
        values: Vec<crate::template::TemplateFieldValue>,
    },
    /// v76 (engine ADR 1002) — the fields the document's XML tags describe
    /// (and its item names and plugin placeholders, as `options` asks).
    /// Reads only. Reply: `DerivedTemplateFields`.
    RequestDerivedTemplateFields {
        #[serde(default)]
        options: paged_template::DeriveOptions,
    },
    /// Engine ADR 1021 — the hits of `spec` (story, caret and character
    /// ranges, context), for a results list. Reads only. Reply:
    /// `FoundText`. // rides v76 (added before first consumer sync).
    RequestFindText { spec: paged_wire::FindSpec },
    /// v76 — "Open as template": the derived fields (those named in
    /// `only`, when given) written as the template's policy, and each
    /// tagged range made a placeholder run, as ONE batch mutation (one undo
    /// step; writing the policy takes the author's role). Reply as for
    /// `SetTemplateFields`: `MutationApplied` / `MutationFailed`, or
    /// `TemplateFieldsRefused` when nothing is tagged as a field.
    OpenAsTemplate {
        #[serde(default)]
        options: paged_template::DeriveOptions,
        #[serde(default)]
        only: Option<Vec<String>>,
    },
    /// B-06 (protocol v30) — closest on-curve point on the element's
    /// path. `point` is in the element's LOCAL coordinate space (the
    /// same space `PathAnchors` reports — callers inverse-apply
    /// `item_transform` first, exactly like the anchor tools).
    /// Reply: `NearestPathPoint`.
    RequestNearestPathPoint {
        id: crate::element_selection::ElementId,
        point: [f32; 2],
    },
    /// B-22 (protocol v57) — the REGION read door: resolve the faces
    /// of the planar arrangement `element_ids` forms (the distinct
    /// areas overlapping paths divide the plane into, one level below
    /// element hit-testing). Reply: `PlanarRegions`.
    ///
    /// With `point` (element-local / raw path space, the space
    /// `PathAnchors` reports) it answers ONLY the face under that point
    /// — Shape Builder's hover query, which costs N point-in-path tests
    /// plus one region materialisation instead of a full enumeration.
    /// Without it, every face comes back.
    ///
    /// Pure READ. Face ids are stable for the same inputs, so a hovered
    /// id can be handed straight to the `pathfinderFaces` mutation.
    /// More than `paged_mutate::planar::MAX_PLANAR_INPUTS` ids is
    /// refused (`found: false`), never truncated.
    RequestPlanarRegions {
        element_ids: Vec<crate::element_selection::ElementId>,
        #[serde(default)]
        point: Option<[f32; 2]>,
    },
    /// Track M — list every `<Layer>` from the loaded document's
    /// designmap. Reply: `Layers`. The Layers panel polls this on
    /// mount and on every `MutationApplied` / `UndoApplied` /
    /// `RedoApplied` push (same pattern as the Inspector) — a
    /// dedicated `LayersChanged` notification is overkill given the
    /// small payload size and existing subscription wiring.
    RequestLayers,
    /// SDK Phase 5 (D1) — typed read of any document collection per
    /// `panel-catalog-and-sdk-extension.md` §5.1. Single envelope
    /// handles all 21 named collections; the dispatcher in
    /// `CanvasModel::collection(name)` routes to the underlying
    /// per-collection accessor. Reply: `CollectionReply` whose
    /// `items` is a `serde_json::Value` — the consumer deserializes
    /// to the typed `*Summary[]` it expects (matching the
    /// `documentCollection:<name>` ReadSpec it declared). Unknown /
    /// unimplemented collections come back with an empty array.
    RequestCollection { name: CollectionName },
    /// v38 (Wave 2, C-2 / S-05) — read the frame-chain topology of a
    /// story: the ordered `NextTextFrame` thread starting at the chain
    /// head. Pure READ over `paged_scene::Document::frame_chain`. Backs
    /// the paged.sheet plugin's live-pagination view (which frame a
    /// table/row lands in, where it overflows). Reply: `FrameChainResult`
    /// whose `links` is empty when the story doesn't resolve or hosts no
    /// frame.
    RequestFrameChain { story_id: String },
    /// DOC-03 (v54) — read a story's full CONTENT (paragraphs → runs → text +
    /// applied styles + direct character overrides). Pure READ over
    /// `CanvasModel::story_content`. Backs a content plugin reading an edited
    /// document back to diff + save (paged.doc edited save-back). Reply:
    /// `StoryContentResult` whose `content` is `None` when the story id doesn't
    /// resolve.
    RequestStoryContent { story_id: String },
    /// ADR 193 (rides v74, added before first consumer sync) — take a
    /// copy of page items for the clipboard (Copy, Cut). Pure READ:
    /// `snippet` is the JSON `Mutation::PasteElements` takes back, whole
    /// (every property, a group's members, pasted-in children, a copy of
    /// each story, and the swatches, styles and conditions the items
    /// name), so a paste works after the items are gone and in another
    /// document. Reply: `ElementsExported`; `refused` says why there is no
    /// snippet (an element a duplicate refuses too, or elements on
    /// different spreads).
    ExportElements {
        element_ids: Vec<crate::element_selection::ElementId>,
    },
    /// v77 (engine ADR 1031) — plan the import of an SVG (or SVGZ) file
    /// onto `page_id`: `paged-svg` reads it with usvg (`<use>`, `<defs>`,
    /// CSS, units and transforms resolved) and lowers it to ONE batch of
    /// native page items. Pure READ: the reply `SvgImportPlanned` carries
    /// the batch for the caller to apply with `Mutate` (one undo step,
    /// the ordinary mutation lane) and the report of what was
    /// approximated or left out.
    RequestSvgImport {
        page_id: PageId,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
        #[serde(default)]
        options: paged_svg::SvgImportOptions,
    },
    /// v78 rider (engine ADR 1099) — plan placing the layers of a PSD (or
    /// PSB) file onto `page_id` as frames: each pixel layer a frame with
    /// its pixels, blend mode, opacity, fill opacity and layer style (as
    /// the frame's effect stack, drawn by the layer-style evaluator). Pure
    /// READ: the reply `PsdLayersPlanned` carries the batch for the caller
    /// to apply with `Mutate` (one undo step) and what the frames could
    /// not carry.
    RequestPsdLayersPlace {
        page_id: PageId,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
        #[serde(default)]
        options: crate::psd_io::PsdPlaceOptions,
    },
    /// v77 (engine ADR 1031) — write the page `page_id` as an SVG
    /// document; with `element_ids`, nothing but those items, the view
    /// box fitted to what they draw. Pure READ. Reply: `SvgExported`, or
    /// `ExportSvgFailed`.
    ExportSvg {
        page_id: PageId,
        #[serde(default)]
        element_ids: Vec<crate::element_selection::ElementId>,
        #[serde(default)]
        options: paged_svg::SvgExportOptions,
    },
    /// v65 — read one style definition's settable properties: every path
    /// `Mutation::SetStyleProperty` accepts for that collection, with the
    /// style's OWN value in the shape the setter takes (`""` /
    /// `Length(None)` when it inherits through `BasedOn`), so a style
    /// editor can render and write back without re-deriving the schema.
    /// Pure READ. Reply: `StyleProperties` whose `result` is `None` when
    /// the style does not exist; object / cell / table styles, which have
    /// no settable path yet, answer with no entries.
    RequestStyleProperties {
        collection: paged_mutate::StyleCollection,
        style_id: String,
    },
    /// v42 (C-5 / I-04) — read the ORIGINAL encoded bytes (PSD / JPEG /
    /// PNG file) of the placed image hosted by the frame `element_id`, so
    /// a plugin (paged.image) can ingest a document's placed asset into
    /// its own pipeline. Pure READ. Reply: `PlacedAssetBytes`
    /// (`found:false` when the element isn't an image frame, its link
    /// doesn't resolve, or the image hasn't rendered yet).
    RequestPlacedAssetBytes { element_id: String },
    /// v43 (W-06) — read the raw face bytes of a font the worker can
    /// serve, so a plugin (`host.assets.getFontFace`) can ingest the
    /// face into its own pipeline. The engine holds bytes ONLY for
    /// faces registered over the wire (`RegisterFont`) — IDML packages
    /// reference fonts by name and carry no font binaries, so a
    /// document-declared face resolves here only when the editor has
    /// registered it. `style: None` matches the family's first
    /// registered face. Pure READ. Reply: `FontFaceBytes`
    /// (`found:false` when no registered face matches).
    RequestFontFaceBytes {
        family: String,
        #[serde(default)]
        style: Option<String>,
    },
    /// v38 (Wave 2, K-7 / S-13) — font-metrics RPC: the wire round-trip
    /// for the v37 `measureText` method, so the editor can route
    /// `host.text.measureString` across the worker boundary. `style` is
    /// IDML's `FontStyle` ("Bold" / "Italic" / …) or omitted; face
    /// resolution uses the renderer's styled → bare-family →
    /// document-default fallback. Reply: `MeasureTextResult`.
    RequestMeasureText {
        family: String,
        #[serde(default)]
        style: Option<String>,
        text: String,
        size_pt: f32,
    },
    /// v39 (C-1) — submit a plugin vector scene layer to render INSIDE the
    /// frame whose `Self` id is `element_id`. The worker stores it and
    /// rebuilds so compose lowers it inside that frame (clipped to the
    /// content box, transformed by the frame's ItemTransform). Ephemeral
    /// (re-submitted each session; not a document mutation). Reply:
    /// `SceneLayerApplied`.
    SubmitSceneLayer {
        element_id: String,
        layer: paged_compose::SceneLayer,
        /// C-34 — the plugin submitting. When present the engine
        /// records the frame's owner and refuses a foreign replace: a
        /// frame's in-frame render belongs to ONE content type, and this
        /// door used to be an unconditional insert. Optional, `None`
        /// bypasses — see `WritePagedPart::caller`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        caller: Option<String>,
    },
    /// v39 (C-1) — drop the scene layer previously submitted for
    /// `element_id` (no-op if none). Reply: `SceneLayerApplied`.
    ClearSceneLayer { element_id: String },
    /// v50 (C-1 Stage B) — submit a plugin PIXEL layer to composite INSIDE
    /// the frame whose `Self` id is `element_id`. The streaming sibling of
    /// `SubmitSceneLayer`: where that carries one whole-frame buffer, a
    /// `PixelLayer` carries a SET OF independently-positioned RGBA8 tiles —
    /// the granularity an interactive *drag* re-streams (only the dirtied
    /// tiles, every frame). The worker LOWERS it to an ordinary
    /// `SceneLayer` of `SceneItem::Image` tiles (`into_scene_layer`) and
    /// stores it in the SAME per-frame registry `SubmitSceneLayer` uses, so
    /// it composites through the EXISTING Stage-A image lane (CPU/GPU) with
    /// no new rasterizer path. Ephemeral (re-submitted each gesture; not a
    /// document mutation; does not survive a reload). Submitting invalidates
    /// the page caches (`CacheEffect::ClearAll`). Reply: `SceneLayerApplied`.
    SubmitPixelLayer {
        element_id: String,
        layer: paged_compose::PixelLayer,
    },
    /// v50 (C-1 Stage B) — drop the pixel (or scene) layer previously
    /// submitted for `element_id` (no-op if none). A pixel layer lowers into
    /// the same registry as a scene layer, so this clears either. Reply:
    /// `SceneLayerApplied`.
    ClearPixelLayer { element_id: String },
    /// v44 (C-6 / I-06) — register an image-resource claim for the frame
    /// whose `Self` id is encoded in `image_id`'s `x-paged-image:<frame>`
    /// namespace. The worker records the claim's pyramid geometry
    /// (`levels`, `tile_size`, base extent) and, on the next build, pulls
    /// tiles from its LRU cache to assemble inside that frame at the mip
    /// level matching the camera scale. A claimed image with no cached
    /// tiles emits `ResourceTilesNeeded` (the whole-image lane paints
    /// meanwhile). `revision` seeds the damage etag. Reply:
    /// `ResourceClaimApplied`.
    ClaimImageResource {
        image_id: String,
        levels: u8,
        tile_size: u32,
        base_width: u32,
        base_height: u32,
        revision: u64,
    },
    /// v44 (C-6 / I-06) — drop the claim for `image_id` (no-op if none):
    /// frees its cached tiles + restores the native whole-image fallback
    /// lane for the frame. Reply: `ResourceClaimApplied`.
    ReleaseImageResource { image_id: String },
    /// v44 (C-6 / I-06) — fill the worker-side LRU tile cache for
    /// `image_id` at `level` with `tiles` (the host's reply to a
    /// `ResourceTilesNeeded`). `generation` echoes the request's pyramid
    /// revision so a stale reply (the image moved on) is dropped. Dirties
    /// the claimed image's pages so the next snapshot consumes the new
    /// tiles. Reply: `ResourceClaimApplied`.
    SubmitResourceTiles {
        image_id: String,
        level: u8,
        tiles: Vec<ProviderTileWire>,
        generation: u64,
    },
    /// SDK Phase 5 (D1) — singleton document meta read per
    /// `panel-catalog-and-sdk-extension.md` §5.6. Backs the
    /// `documentMeta:<key>` ReadSpec form. The reply carries every
    /// field at once; the consumer picks the one it bound against.
    /// Volume is trivial so paging per-key isn't worth the round-
    /// trip cost. Reply: `DocumentMetaReply`.
    RequestDocumentMeta,
    /// v43 (D-01) — enumerate every plugin placeholder field in the
    /// document: the read door a data plugin's refresh loop walks to
    /// re-find its anchors (offsets are only valid until the next
    /// edit; re-read before each `SetFieldValue` pass). Pure READ.
    /// Reply: `DocumentPlaceholders`.
    RequestDocumentPlaceholders,
    /// Object model (ADR 131) — evaluate a SELECTOR (`page:#3 > frame`,
    /// `frame[name="price"]`, `[label.x-paged:oid=a1b2]`, unions with `,`)
    /// against the document and return the canonical address of every
    /// match, in document order. Pure READ. No document ⇒ empty list.
    /// The grammar is `paged_wire::selector`'s. Reply: `QueryResult`.
    RequestQuery { selector: String },
    /// Object model (ADR 132) — read ONE property of any object, the read
    /// twin of `Mutation::Set`: `address` is an ADR 131 address string,
    /// `path` a `PropertyPath` name or a virtual path from the catalog's
    /// `propertySchemas`. Pure READ. Reply: `PropertyValue`.
    RequestGet { address: String, path: String },
    /// SDK Phase 5 (v1 sweep) — resolved CMYK + RGB readout for a
    /// named swatch. Powers the Color panel's CMYK/RGB display.
    /// Editor sliders (which would mutate the swatch's channel
    /// values) are a v2 follow-up needing
    /// `Operation::SetSwatchValue` + a Color NodeId variant.
    RequestColorPreview { swatch_id: String },
    /// Concept 2 — resolve an ARBITRARY colour value (not a swatch
    /// ref) through the document's active colour management:
    /// display RGB + out-of-gamut verdict. Powers the mixer's live
    /// preview + warning triangle while the user drags sliders,
    /// BEFORE any swatch exists. `space` is the SwatchSpec
    /// vocabulary ("CMYK" | "RGB" | "LAB" | "Gray"); `value` its
    /// channels; `tint` 0..=100; spot alternates resolve like a
    /// swatch would. Reply: `ColorComputeReply`.
    RequestColorCompute {
        space: String,
        value: Vec<f32>,
        #[serde(default)]
        tint: Option<f32>,
        #[serde(default)]
        model: Option<String>,
        #[serde(default)]
        alternate_space: Option<String>,
        #[serde(default)]
        alternate_value: Option<Vec<f32>>,
    },
    /// Concept 2 — full stop detail for ONE gradient (the ramp
    /// editor + faithful gradient chips). The lightweight
    /// `GradientSummary` collection stays stop-free; detail is
    /// fetched per selected gradient. Reply: `GradientDetailReply`.
    RequestGradientDetail { gradient_id: String },
    /// Concept 2 — serialise swatches back to `.ase` (the Swatches
    /// panel's "Save .ase…"; lossless raw channel values, core owns
    /// the format both ways). `group_id: Some` exports one
    /// ColorGroup; `None` exports the whole palette grouped by the
    /// document's ColorGroups. Reply: `SwatchLibraryExported`.
    ExportSwatchLibrary {
        #[serde(default)]
        group_id: Option<String>,
    },
    /// Scripting Stage 2 — execute a JS source string against the
    /// loaded document. The script's mutations route through
    /// `Operation::SetProperty` (same channel as gestures + REPL)
    /// so undo/redo work identically. Reply: `ScriptResult`.
    ExecuteScript {
        source: String,
        /// v63 — optional per-run budget. Absent = the engine default
        /// (the editor's 2 s REPL guard). See [`ScriptBudgetWire`].
        #[serde(default)]
        budget: Option<ScriptBudgetWire>,
        /// v71 — the host answers `RequestHostObjects` (it has an ADR 323
        /// object registry). When true, a script touching a `plugin:`
        /// address SUSPENDS and the reply is `RequestHostObjects` instead
        /// of `ScriptResult`; the host answers with `HostObjectsResult`.
        /// Absent/false: such a call throws `noHost` in the script.
        #[serde(default)]
        host_objects: bool,
    },
    /// v71 — the host's answers to a suspended script's
    /// `RequestHostObjects`, one per call, in call order. `session` is
    /// the id the request carried. Reply: `ScriptResult` (the script
    /// finished) or another `RequestHostObjects` (it suspended again).
    HostObjectsResult {
        session: u32,
        answers: Vec<HostObjectAnswer>,
        /// The `appliedSeq`s (from their `MutationApplied` replies) of
        /// the engine writes the host committed while answering this
        /// round — a plugin write the registry turned into an engine
        /// batch. They fold into the script's ONE undo step; any other
        /// record logged while the script waited is a foreign edit and
        /// is left alone. Absent = none.
        #[serde(default)]
        committed: Vec<u64>,
    },
    /// Concept 3 — open a PDF export session. The worker re-runs the
    /// scene build one-shot (glyph side-channel on, splice caches
    /// off) and parks the writer state under a session id. Reply:
    /// `ExportPdfBegun` (or `ExportPdfFailed`).
    ExportPdfBegin {
        options: ExportPdfWireOptions,
        /// v91 (engine ADR 1389) — the check this export runs for, echoed
        /// on `PdfExported`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        job: Option<CheckJob>,
    },
    /// Concept 3 — export ONE page of the session. The main thread
    /// drives this loop, which is what makes progress + cancellation
    /// real on a synchronous worker. Reply: `ExportPdfProgress`.
    ExportPdfPage { session: u32 },
    /// Concept 3 — serialise the finished document and drop the
    /// session. Reply: `PdfExported`.
    ExportPdfFinish { session: u32 },
    /// Concept 3 — abandon an in-flight session (dialog Cancel /
    /// AbortSignal). Reply: `ExportPdfCancelled`.
    ExportPdfCancel { session: u32 },
    /// W3.B2 (rides v29 — added before first editor sync) — serialise
    /// the loaded (possibly-mutated) document back to an IDML package
    /// for save-back. Unlike the PDF export this is a single one-shot
    /// (the carry-through writer is cheap: it patches only the
    /// model-owned Spreads/Stories and copies every other entry
    /// verbatim), so there's no session/progress loop. Reply:
    /// `IdmlExported` (or `ExportIdmlFailed`).
    ///
    /// `link_base` (additive, governance rule 1 — `#[serde(default)]`,
    /// no bump): an ABSOLUTE directory the host will write the reply's
    /// `links` into. Every placed image's `LinkResourceURI` is then
    /// spelled `file:<link_base>/<basename>`, which InDesign resolves
    /// (measured on 20.0.1: the model's relative URI binds nothing).
    /// Omitted ⇒ URIs as the model holds them, no `links`.
    ExportIdml {
        #[serde(default)]
        link_base: Option<String>,
    },
    /// v51 (.paged container — the host.parts door) — write/overwrite a
    /// plugin-namespaced container part. `path` MUST be under `paged/`
    /// (the IDML parts + manifest are off-limits); the bytes are persisted
    /// INTO the document on the next `ExportPaged` (they travel with the
    /// file). Reply: `PagedPartWritten` / `PagedPartFailed`.
    WritePagedPart {
        path: String,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
        /// C-34 — the plugin making the request. When present the
        /// engine confines the write to `paged/<caller>/`, closing the
        /// hole where any holder of the canvas handle could clobber
        /// another plugin's content part — which is where a plugin
        /// content type's own model, including its own layers, lives.
        ///
        /// OPTIONAL, and `None` bypasses, exactly as
        /// `SetPluginMetadata.caller` does: the host's own writes and
        /// every sender that omits it keep the prior behaviour. It lets a
        /// correct caller PROVE it is correct; it is not a boundary
        /// against a hostile one, which needs the isolate/RPC host.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        caller: Option<String>,
    },
    /// v51 — read a `.paged` part's bytes (the live overlay, else the loaded
    /// container). Reply: `PagedPartRead` (or `PagedPartFailed`).
    ReadPagedPart { path: String },
    /// v51 — list `.paged` part paths under `prefix` (the `paged/` namespace
    /// only). Reply: `PagedPartList` (or `PagedPartFailed`).
    ListPagedParts { prefix: String },
    /// v66 — delete a `.paged` part. It leaves the live overlay and, when
    /// the loaded container carries it, is tombstoned so read/list stop
    /// answering it and the next `ExportPaged` leaves it out. Same
    /// `paged/` boundary and C-34 `caller` gate as `WritePagedPart`; not
    /// undoable, like the write. Reply: `PagedPartDeleted` (or
    /// `PagedPartFailed`).
    DeletePagedPart {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        caller: Option<String>,
    },
    /// v51 — serialise the document as a `.paged` container: a valid IDML
    /// package + the plugin `paged/` parts + a refreshed `manifest.json`.
    /// Reply: `PagedExported` / `PagedPartFailed`.
    ExportPaged {},
    /// Inspector P1 — return a property snapshot for one element so
    /// the Inspector panel can render typed editors. Reply:
    /// `ElementProperties`. Each entry carries the property path +
    /// its authored value tagged by kind so the UI picks the right
    /// editor without re-deriving the schema. `None` when the id
    /// doesn't resolve.
    RequestElementProperties {
        id: crate::element_selection::ElementId,
    },
    /// Inspector P1 — return the scene hierarchy
    /// (spread → page → group? → frame) so the Tree panel can render
    /// a navigable outline. The reply carries name + id + kind per
    /// node + nested children. Lightweight enough to send eagerly.
    RequestSceneTree,
    /// Phase B — start a gesture against the listed elements. Reply
    /// `GestureBegun { handle }` carrying the opaque handle the main
    /// thread sends back on every subsequent update / commit / cancel.
    /// Errors with `MutationFailed` when a gesture is already active.
    ///
    /// Phase D — `anchor` is required for Rotate / Scale (the pointer
    /// position at gesture start, in page-local coords + the page id).
    /// Optional for Translate / Resize. Phase G — `camera_scale`
    /// (px/pt) lets the snap pass keep its tolerance constant in
    /// screen px. Omitting it falls back to a 4 doc-space-pt
    /// tolerance.
    BeginGesture {
        nodes: Vec<crate::element_selection::ElementId>,
        gesture: crate::gesture::GestureType,
        #[serde(default)]
        anchor: Option<crate::gesture::GestureAnchor>,
        #[serde(default)]
        camera_scale: Option<f32>,
        /// v79 (engine ADR 193, amendment 1) — the modifiers held at the
        /// press; every update replaces them with the live ones. Absent ⇒
        /// none held.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        modifiers: Option<crate::gesture::GestureModifiers>,
    },
    /// Phase B — push a pointer-delta + modifier state into the
    /// active gesture. Worker rewrites the preview and replies
    /// `GestureUpdated { handle, page_ids }`.
    UpdateGesture {
        handle: crate::gesture::GestureHandle,
        /// Cumulative pointer delta since `BeginGesture`, in doc pt.
        delta: (f32, f32),
        modifiers: crate::gesture::GestureModifiers,
        /// v79 (engine ADR 125, amendment 2) — the camera scale (px/pt)
        /// the host shows now, so the snap tolerances follow a zoom made
        /// during the drag. Absent ⇒ the scale the gesture has.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        camera_scale: Option<f32>,
    },
    /// Phase B — commit the active gesture. Reply
    /// `GestureCommitted { handle, applied_seq, page_ids }`. The
    /// committed mutation lands on the unified undo log.
    CommitGesture {
        handle: crate::gesture::GestureHandle,
        /// v77 (engine ADR 1030) — the committed step's name. Absent names
        /// it after the gesture ("Move", "Resize", "Rotate", …).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        label: Option<String>,
    },
    /// Phase B — discard the active gesture. Reply
    /// `GestureCancelled { handle, page_ids }`; scene reverts to the
    /// pre-`BeginGesture` snapshot.
    CancelGesture {
        handle: crate::gesture::GestureHandle,
    },
    /// v80 (engine ADR 1303) — a press: the hit test at the press point,
    /// the selection changed as `select` says, and the gesture begun on the
    /// selection, anchored at the point, in one call against one document
    /// state (`UXI-OWN-006`, `UXI-OWN-007`). Reply: `GestureBegunAt`, also
    /// when nothing was hit (`marquee`) or the gesture was refused
    /// (`refused`). The legacy `HitTest` + `SetElementSelection` +
    /// `BeginGesture` keep working.
    BeginGestureAt(crate::press::GesturePress),
    /// v80 (engine ADR 1301) — the edit scope of `root`: for each of `ids`,
    /// whether it lies inside root's subtree (the root itself, a group's
    /// members, a container's pasted-in children, a text frame's story and
    /// the objects anchored in it, recursively); with `members`, every item
    /// and story in it. A read. Reply: `ScopeContains`, whose `revision`
    /// names the document state it holds for.
    RequestScopeContains {
        root: crate::element_selection::ElementId,
        #[serde(default)]
        ids: Vec<crate::element_selection::ElementId>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[tsify(optional)]
        members: bool,
    },
    /// v80 (engine ADR 1304) — apply `mutation` as part of the run of
    /// writes keyed `coalesce`: the first write of a run is a step of its
    /// own, and every following write with the same key joins that step
    /// (one undo returns to the state before the first, one redo to the
    /// state after the last) — until a write with another key or none, a
    /// gesture, an undo or a redo comes between, or `EndCoalesce`. An
    /// inspector scrub is one step however many previews it wrote. Refused
    /// while a gesture holds the document (ADR 1300). Reply as for
    /// `Mutate`; its `appliedSeq` names the run's step from then on.
    MutateCoalesced {
        coalesce: String,
        mutation: Mutation,
        /// The step's name (ADR 1030); absent keeps the default, and a
        /// later write of the run renames it only when it gives one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        label: Option<String>,
    },
    /// v80 (engine ADR 1304) — end the run of coalescing writes (only the
    /// run keyed `coalesce`, when given): the next keyed write starts a
    /// step. Reply: `CoalesceEnded`.
    EndCoalesce {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        coalesce: Option<String>,
    },
    /// v81 (engine ADR 1306) — where the composed lines on `page_ids` (the
    /// pages in view) hold their hidden characters: spaces, tabs,
    /// paragraph returns, forced line breaks, the end of a story and the
    /// other invisibles, line by line. A read of the current build. Reply:
    /// `HiddenCharacters`.
    RequestHiddenCharacters { page_ids: Vec<PageId> },
    /// v81 (engine ADR 1306) — the text frames on `page_ids` (every page
    /// when empty) that use a baseline grid of their own, each with the
    /// grid its aligned lines stand on. A read. Reply:
    /// `FrameBaselineGrids`.
    RequestFrameBaselineGrids {
        #[serde(default)]
        page_ids: Vec<PageId>,
    },
    /// v82 (engine ADR 1309) — Document X-Ray: why `item` (a page item or
    /// a story range) looks and behaves as it does, from the model alone.
    /// `aspect` `overview` answers only what the canvas's X-Ray mode
    /// colours by. A read. Reply: `Explained`.
    RequestExplain {
        item: crate::element_selection::ElementId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        aspect: Option<crate::explain::ExplainAspect>,
        /// Text the editor has selected, in its caret units (UTF-8 bytes,
        /// one separator per paragraph): when given, it is explained as
        /// the story range it covers, and `item` names its frame.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        selection: Option<crate::selection::ContentSelection>,
    },
    /// v82 (engine ADR 1310) — the Typography Debugger's evidence for a
    /// story's composed lines (one frame's, those touching a range); with
    /// `preview`, the evidence of a copy of the document with that write
    /// applied — the document, its history and its revision untouched. A
    /// read. Reply: `LineEvidence`.
    RequestLineEvidence(crate::line_evidence::LineEvidenceQuery),
    /// v82 (engine ADR 1310) — the dry run of any write: `mutation` (a
    /// batch, a Boolean, a region verb, a property, a text edit) applied
    /// through the whole write path to a copy of the document in a model
    /// of its own, answered as the items it would create and remove, the
    /// geometry and outlines it would leave for those and the asked
    /// `items`, and the asked `story`'s line evidence. A read: the
    /// document, its history and its revision are untouched. Reply:
    /// `Previewed`.
    RequestPreview(crate::preview::PreviewQuery),
    /// v84 (engine ADR 1314) — the next step of a progressive composition
    /// (a `LoadDocument` with `firstPages`): the first page of `priority`
    /// (page indices, the pages in view first) not yet composed is composed
    /// provisionally; with none left, the whole document is built and
    /// replaces every provisional page. Reply: `CompositionProgress`.
    ComposeNext {
        #[serde(default)]
        priority: Vec<u32>,
    },
    /// v91 (engine ADR 1389) — where the values of properties come from,
    /// for many objects at once: per `(address, paths)` the facts X-Ray
    /// reads (the winning level and the levels it shadows), keyed by the
    /// object-model path, and for a text range that mixes runs the facts
    /// of each run. A read. Reply: `Provenance`.
    RequestProvenance(crate::provenance::ProvenanceQuery),
    /// v91 (engine ADR 1389) — what a style reaches and what a change of it
    /// would move: its uses, the uses that override what it sets, and,
    /// with a `change`, the pages a dry run of the change lays out
    /// differently and how the page count moves. A read. Reply:
    /// `StyleImpact`.
    RequestStyleImpact(crate::provenance::StyleImpactQuery),
    /// v91 (engine ADR 1389) — cancel a progressive load (`LoadDocument`
    /// with `firstPages`) while it composes: the provisional document is
    /// closed and a later `ComposeNext` has nothing to compose. A load that
    /// finished, or no load, is left alone. Reply: `LoadCancelled`.
    CancelLoad,
}

/// Which runtime budget a script exhausted (B-09 / W-08). The typed
/// half of a `ScriptResult`: lets the host distinguish a budget abort
/// from an ordinary script exception (e.g. show a "script hit its
/// time/iteration limit" banner). Mirrors `paged_script::
/// ScriptBudgetKind` — kept in this crate so the wire types carry no
/// dependency on `paged-script` (which depends on us). Additive on the
/// wire: rides protocol v35 as an optional field on `ScriptResult`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum ScriptBudgetKind {
    /// Loop-iteration limit tripped (runaway / pathological pure-JS
    /// loop). Enforced natively by Boa's bytecode loop opcode.
    Iterations,
    /// Recursion-depth limit tripped (unbounded / too-deep recursion).
    Recursion,
    /// VM value-stack overflow guard tripped.
    StackSize,
    /// Wall-clock deadline elapsed during a host call. The single-
    /// threaded wasm worker cannot preempt a host-call-free pure-JS
    /// loop, so this fires at the next `paged.*`/`console.*` boundary.
    WallClock,
}

/// Coarse LOD tiers requested by the navigator + canvas (per spec §4.4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum LodTier {
    /// Atlas thumbnail. Used by the navigator and overview zoom.
    Snapshot,
    /// Per-page bitmap. Used at page-fit-ish zoom.
    MidRes,
    /// Live Vello tiles at the current zoom.
    Live,
}

fn is_paper(b: &crate::snapshot::SnapshotBackground) -> bool {
    *b == crate::snapshot::SnapshotBackground::Paper
}

/// What to consider when hit-testing. The inspector + editor route
/// pointer events through this. Phase 1 only implements `Frame`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum HitFilter {
    Frame,
    Text,
    Any,
}

/// Hit-test result.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HitResult {
    pub frame_id: Option<String>,
    pub story_id: Option<String>,
    pub offset_within_story: Option<u32>,
    /// Selected frame's bounding box in page-local coordinates.
    /// AABB of the transformed corners. Returned for back-compat with
    /// callers that only want a quick rectangle.
    pub frame_bounds: Option<FrameBounds>,
    /// Phase A — typed element identifier, the new canonical handle.
    /// `frame_id` is kept as the raw-id alias for back-compat with
    /// callers that haven't migrated.
    #[serde(default)]
    pub element: Option<crate::element_selection::ElementId>,
    /// Phase A — the element's raw `GeometricBounds` (content-box
    /// space). Combine with `item_transform` to draw an oriented
    /// selection chrome on the main thread without re-deriving the
    /// math. `[top, left, bottom, right]`.
    #[serde(default)]
    pub bounds: Option<[f32; 4]>,
    /// Phase A — composed affine `[a, b, c, d, tx, ty]` on the hit
    /// element, into the hit page's space like `frame_bounds` (the
    /// page's origin inside its spread folded in). `None` for an item
    /// with no `ItemTransform` on a page at its spread's origin.
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// Phase A — containing group ancestry, outer-most first. Empty
    /// when the hit element is not nested in any group.
    #[serde(default)]
    pub group_chain: Vec<String>,
    /// W3.A1 — table cell context when the point landed inside a cell
    /// of the hit frame's story. `None` for non-table hits. Carries
    /// `(tableId, row, col)` so the canvas can select / mutate the cell
    /// without a second query.
    #[serde(default)]
    pub table_context: Option<TableHitContext>,
}

/// W3.A1 — wire shape of [`crate::hit::TableHitContext`]: the table
/// cell a `HitTest` landed in.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TableHitContext {
    pub table_id: String,
    pub row: u32,
    pub col: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FrameBounds {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

/// One message from worker → main.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerToMain {
    /// Echo of the corresponding `MainToWorker.seq` when this message
    /// is a reply; `None` for unsolicited messages (e.g. `PagesDirty`).
    #[serde(default)]
    pub seq: Option<u64>,
    pub protocol: ProtocolVersion,
    #[serde(flatten)]
    pub kind: WorkerToMainKind,
}

/// Discriminated payload of a `WorkerToMain` message.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind",
    content = "payload"
)]
pub enum WorkerToMainKind {
    /// Worker bootstrap complete; ready to accept `LoadDocument`.
    Ready { protocol: ProtocolVersion },
    /// `LoadDocument` succeeded. Carries the handle the main thread
    /// shows in the page navigator + structural debug HUD.
    DocumentLoaded(DocumentHandle),
    /// `LoadDocument` failed.
    LoadFailed { error: LoadError },
    /// `Mutate` failed (Phase 1: always).
    MutationFailed { error: WorkerError },
    /// `RequestPage` reply: page is renderable at the requested LOD.
    /// Carries the latest generation counters so the main thread can
    /// detect staleness.
    DisplayListReady {
        page_id: PageId,
        lod: LodTier,
        commands: usize,
        layout_generation: u64,
        numbering_generation: u64,
    },
    /// `HitTest` reply.
    HitResult(HitResult),
    /// Unsolicited: the listed pages have new display lists. If the
    /// main thread has any of them in its viewport, redraw.
    PagesDirty { page_ids: Vec<PageId> },
    /// Unsolicited: a story's content changed (used by inspector to
    /// update content views).
    StoryDirty { story_id: String },
    /// Unsolicited: convergence cap, missing font, overset text, etc.
    Warning { kind: String, details: String },
    /// Unsolicited: the worker's most recent operation produced
    /// metrics worth surfacing (initial document stats, post-build
    /// counts, etc.).
    Stats(DocumentStats),
    /// `RequestSnapshot` reply: PNG-encoded snapshot ready for the
    /// main thread to stash in an `<img>` / `ImageBitmap` / texture
    /// atlas. Carries the source page's generation counters so the
    /// main thread can detect staleness before drawing.
    SnapshotReady(crate::snapshot::SnapshotPng),
    /// v77 — `RequestSvgImport` reply: `mutation` is the batch to apply
    /// (absent when the file draws nothing or could not be read, `error`
    /// then says why), `report` what was approximated or left out.
    SvgImportPlanned(paged_svg::SvgImportPlan),
    /// v78 rider — `RequestPsdLayersPlace` reply: `mutation` is the batch
    /// to apply (absent when nothing could be placed, `error` then says
    /// why), `losses` what the frames could not carry.
    PsdLayersPlanned(crate::psd_io::PsdPlacePlan),
    /// v77 — `ExportSvg` reply: the document and its report.
    SvgExported {
        svg: String,
        report: paged_svg::SvgReport,
    },
    /// v77 — `ExportSvg` refused (no document, an unknown page).
    ExportSvgFailed { error: String },
    /// `RequestSnapshot` failed (e.g. unknown page id).
    SnapshotFailed {
        error: crate::snapshot::SnapshotError,
    },
    /// Phase 3 Item 6 — a mutation was successfully applied. The
    /// worker assigns `applied_seq` (monotone); the main thread
    /// matches against its own `client_seq` to ack pending sends.
    MutationApplied {
        client_seq: u64,
        applied_seq: u64,
        /// Pages whose display lists need re-rendering. The canvas
        /// invalidates their entries in the LOD cache. A text edit of one
        /// story names the pages laid out afresh; a paint write on page
        /// items that sit directly on a spread and carry no text names
        /// those spreads' pages; every other write names every page.
        page_ids: Vec<PageId>,
        /// Phase 4 Step 2 instrumentation — layout-cache stats for
        /// the rebuild that just finished. `hits + misses` equals the
        /// number of paragraphs that ran through the layout pass.
        cache_stats: LayoutCacheStats,
        /// Editor-ops — the element created by a structural insert
        /// (`InsertFrame` / `InsertLine` / `InsertPath`). The editor
        /// uses it to select the fresh element. `None` for every
        /// other mutation kind — including `InsertPage`: pages are
        /// not elements (`ElementId` has no Page variant); the new
        /// page is in `created_pages`.
        #[serde(default)]
        created_id: Option<crate::element_selection::ElementId>,
        /// Every element the mutation minted, in mint order, each with
        /// the C-15 handle that named it. Populated for a `Batch` —
        /// where `created_id` can only report the last — and empty for
        /// a single mutation, whose one mint `created_id` already
        /// names. Additive (governance rule 1): omitted by an older
        /// worker, deserialises to empty.
        #[serde(default)]
        minted: Vec<MintedElement>,
        /// The body pages the mutation created, in creation order: an
        /// `insertPage`'s page and a `duplicatePage`'s copy, alone or
        /// inside a `batch` (a page the same batch deleted again is not
        /// listed). Pages are not elements, so neither `created_id` nor
        /// `minted` names one, and a host used to find a new page by
        /// reading the page list before and after the mutation and
        /// diffing: two reads, and the new pages in DOCUMENT order, so
        /// two inserts in one batch could not be told apart. Additive
        /// (governance rule 1): omitted when the mutation created no
        /// page, and by an older worker.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        created_pages: Vec<PageId>,
        /// The page items whose own properties the mutation wrote, when
        /// the engine can name them all: a property write on a leaf page
        /// item (`setElementProperty`, `resizeFrame`, `moveFrame`, a `set`
        /// that resolves to one), a replaced or relinked image, and a
        /// batch of those. ABSENT when it cannot — an insert, a removal, a
        /// restack, a write on a group, a style or layer edit, a text
        /// edit, and every reply of an older worker: a host then assumes
        /// any item changed, as it did before. A host that keeps facts per
        /// item (the editor's Layers panel) reads only these again.
        /// Additive (governance rule 1).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        changed_ids: Option<Vec<crate::element_selection::ElementId>>,
        /// Editor-ops — `true` when the mutation changed the page
        /// LIST itself (insert/delete/resize page); the editor must
        /// refresh its page grid from `page_sizes_pt` + `page_ids`
        /// instead of only repainting.
        #[serde(default)]
        page_structure_changed: bool,
        /// Editor-ops — the post-mutation per-page sizes, populated
        /// only when `page_structure_changed` (ordered like
        /// `page_ids`).
        #[serde(default)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        /// v77 (engine ADR 1011) — each page's top-left on the canvas,
        /// pt, ordered like `page_sizes_pt` and present exactly when it
        /// is: the editor places its page grid here instead of stacking.
        /// Additive; an older worker omits it (the default stack).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_origins_pt: Option<Vec<(f32, f32)>>,
        /// v38 (Wave 2, C-2 / S-05) — content-box reflow, populated ONLY
        /// when the applied mutation was a `Mutation::ResizeFrame` (a
        /// content-box change). `None` for every other mutation kind —
        /// crucially including `MoveFrame` / `SetGroupTransform` and any
        /// transform-only edit, which change display geometry but must
        /// NOT re-paginate (the §8.5 resize-vs-transform distinction).
        /// The editor's paged.sheet pagination listens on this; the same
        /// data is also available as a standalone `FrameReflow`
        /// notification.
        #[serde(default)]
        reflow: Option<FrameReflowInfo>,
        /// v91 (engine ADR 1389) — the document (`DocumentHandle.docId`) and
        /// its revision after the write: it moves with every change, so a
        /// result kept under it is current while it stands.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
    },
    /// Phase 3 Item 4 — rect-per-line geometry for a selection range.
    SelectionGeometry { rects: Vec<crate::SelectionRect> },
    /// Phase 3 Item 3 — caret position for a selection.
    CaretGeometry {
        caret: Option<crate::geometry::CaretGeometry>,
    },
    /// panels.md (W0.6 caret queries) — `RequestCaretNav` reply.
    /// `offset` is the destination story offset, or `None` when there
    /// was no line in the requested direction.
    CaretNavResult {
        #[serde(default)]
        offset: Option<u32>,
    },
    /// panels.md (W0.6 caret queries) — `RequestLineBounds` reply.
    /// `None` when the offset doesn't fall on a visible line (story
    /// has no captured layout).
    LineBoundsResult {
        #[serde(default)]
        bounds: Option<crate::geometry::LineBounds>,
    },
    /// Aftercare-A (protocol v31) — `RequestWordBounds` reply. `None`
    /// when the story doesn't resolve or carries no text; otherwise
    /// the `[start, end)` byte span of the word (or whitespace run)
    /// containing the requested offset.
    WordBoundsResult {
        #[serde(default)]
        bounds: Option<crate::geometry::WordBounds>,
    },
    /// W1.23 (protocol v35) — `RequestParagraphBounds` reply. `None`
    /// when the story doesn't resolve or carries no text; otherwise the
    /// `[start, end)` byte span of the paragraph containing the
    /// requested offset.
    ParagraphBoundsResult {
        #[serde(default)]
        bounds: Option<crate::geometry::ParagraphBounds>,
    },
    /// DOC-03 (v54) — `RequestStoryContent` reply. `None` when the story id
    /// doesn't resolve.
    StoryContentResult {
        #[serde(default)]
        content: Option<StoryContent>,
    },
    /// ADR 193 — `ExportElements` reply. `snippet` is the copy's JSON, or
    /// `None` with `refused` saying why. `text` is the copied text frames'
    /// text, back to front, a blank line between frames (the plain-text
    /// form of the copy); `count` the copied roots.
    ElementsExported {
        #[serde(default)]
        snippet: Option<String>,
        #[serde(default)]
        text: String,
        #[serde(default)]
        count: u32,
        #[serde(default)]
        refused: Option<String>,
    },
    /// Phase 3 Item 7 — undo applied. `undone_seq` is the
    /// `applied_seq` of the mutation that was reversed.
    UndoApplied {
        undone_seq: u64,
        applied_seq: u64,
        page_ids: Vec<PageId>,
        cache_stats: LayoutCacheStats,
        /// v91 (engine ADR 1389) — the document (`DocumentHandle.docId`) and
        /// its revision after the write: it moves with every change, so a
        /// result kept under it is current while it stands.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
        /// v77 (engine ADR 1030) — how many steps an `UndoTo` undid
        /// (`undoneSeq` is the last, `pageIds` the union). Absent for `Undo`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        steps: Option<u32>,
        /// Editor-ops — same page-grid refresh contract as
        /// `MutationApplied`: undoing a page mutation changes the
        /// page list and the editor must not need a reload to see
        /// it. The worker diffs the built page table across the
        /// undo to populate these.
        #[serde(default)]
        page_structure_changed: bool,
        #[serde(default)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        /// v77 (engine ADR 1011) — each page's top-left on the canvas,
        /// pt, ordered like `page_sizes_pt` and present exactly when it
        /// is: the editor places its page grid here instead of stacking.
        /// Additive; an older worker omits it (the default stack).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_origins_pt: Option<Vec<(f32, f32)>>,
    },
    /// v77 (engine ADR 1030) — `RequestUndoLog` reply: the named undo
    /// timeline. `undo` is oldest first (its last entry is what an undo
    /// reverts), `redo` next-redo first; `undoLen` / `redoLen` are the
    /// whole logs' lengths (the lists may be cut to the limit), `depth` the
    /// history depth in force.
    UndoLog {
        undo: Vec<UndoLogEntryWire>,
        redo: Vec<UndoLogEntryWire>,
        undo_len: u32,
        redo_len: u32,
        depth: u32,
        /// Steps the depth evicted since the document opened: while `0`,
        /// `RestoreTo { appliedSeq: 0 }` reaches the opened document.
        evicted: u32,
    },
    /// v77 (engine ADR 1030) — `SetHistoryDepth` reply.
    HistoryDepthApplied { depth: u32 },
    /// v77 (engine ADR 1030) — `LabelStep` reply: whether the step took
    /// the name.
    StepLabeled { applied_seq: u64, labeled: bool },
    /// Phase 3 Item 7 — redo applied.
    RedoApplied {
        redone_seq: u64,
        applied_seq: u64,
        page_ids: Vec<PageId>,
        cache_stats: LayoutCacheStats,
        /// v91 (engine ADR 1389) — the document (`DocumentHandle.docId`) and
        /// its revision after the write: it moves with every change, so a
        /// result kept under it is current while it stands.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
        /// v77 (engine ADR 1030) — how many steps a `RedoTo` redid. Absent
        /// for `Redo`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        steps: Option<u32>,
        #[serde(default)]
        page_structure_changed: bool,
        #[serde(default)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        /// v77 (engine ADR 1011) — each page's top-left on the canvas,
        /// pt, ordered like `page_sizes_pt` and present exactly when it
        /// is: the editor places its page grid here instead of stacking.
        /// Additive; an older worker omits it (the default stack).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_origins_pt: Option<Vec<(f32, f32)>>,
    },
    /// `RegisterFont` reply: the font is now part of the worker's
    /// asset resolver.
    ///
    /// v65 — with a document open, the face re-lays out the stories whose
    /// runs now resolve to it (core 133f19b), and `page_ids` names the
    /// pages whose display lists that changed, so the host repaints them
    /// (empty: nothing changed, or no document). `page_structure_changed`
    /// / `page_sizes_pt` as on `MutationApplied`: a growing story can gain
    /// or lose generated pages when its face changes. All three are
    /// `#[serde(default)]`.
    FontRegistered {
        family: String,
        #[serde(default)]
        page_ids: Vec<PageId>,
        #[serde(default)]
        page_structure_changed: bool,
        #[serde(default)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        /// v77 (engine ADR 1011) — each page's top-left on the canvas,
        /// pt, ordered like `page_sizes_pt` and present exactly when it
        /// is: the editor places its page grid here instead of stacking.
        /// Additive; an older worker omits it (the default stack).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_origins_pt: Option<Vec<(f32, f32)>>,
    },
    /// `ClearFontRegistry` reply. v65 — the same page report as
    /// `FontRegistered`, for the stories that lost a face.
    FontRegistryCleared {
        #[serde(default)]
        page_ids: Vec<PageId>,
        #[serde(default)]
        page_structure_changed: bool,
        #[serde(default)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        /// v77 (engine ADR 1011) — each page's top-left on the canvas,
        /// pt, ordered like `page_sizes_pt` and present exactly when it
        /// is: the editor places its page grid here instead of stacking.
        /// Additive; an older worker omits it (the default stack).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_origins_pt: Option<Vec<(f32, f32)>>,
    },
    /// Concept 2 — `RegisterColorProfile` reply.
    ColorProfileRegistered { name: String },
    /// Phase A — `SetElementSelection` reply. Echoes the post-update
    /// selection so the main thread can reconcile if its optimistic
    /// update drifted.
    ElementSelectionApplied {
        ids: Vec<crate::element_selection::ElementId>,
    },
    /// Phase A — `RequestMarqueeHits` reply. Element ids in paint
    /// order, top-first.
    MarqueeHits {
        ids: Vec<crate::element_selection::ElementId>,
    },
    /// Phase A — `RequestElementGeometry` reply. One entry per id;
    /// elements that don't resolve (id missing or not on a body page)
    /// are dropped silently.
    ElementGeometry { items: Vec<ElementGeometryItem> },
    /// Phase H — `RequestGroupLeaves` reply. Empty when the group id
    /// doesn't resolve.
    GroupLeaves {
        ids: Vec<crate::element_selection::ElementId>,
    },
    /// Step 5 — `RequestPathAnchors` reply. `None` when the id doesn't
    /// resolve or sits on a master spread; `Some` even when the
    /// element's anchor list is empty (lets the caller distinguish
    /// "no path data" from "didn't resolve").
    PathAnchors { result: Option<PathAnchorsResult> },
    /// v66 — `RequestTextOutlines` reply. `None` when the id is not a
    /// text frame, does not resolve, or sits on no page.
    TextOutlines { result: Option<TextOutlinesResult> },
    /// v67 — `RequestSnapPoint` reply. With no document loaded the point
    /// comes back unsnapped.
    SnapPoint {
        result: crate::snap_point::SnapPointResult,
    },
    /// v67 — `SetSnapSettings` reply: the settings now in force.
    SnapSettingsApplied {
        settings: crate::snap_point::SnapSettings,
    },
    /// v77 — `SetViewSettings` reply: the settings now in force.
    ViewSettingsApplied {
        settings: crate::view::ViewSettings,
        /// v81 (engine ADR 1306) — the change rebuilt the document's pages
        /// (a build option changed): every page draws anew, and what was
        /// read of the layout may have moved.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[tsify(optional)]
        rebuilt: bool,
    },
    /// v75 — `SetSessionPolicy` reply: the policy now in force.
    SessionPolicyApplied {
        policy: paged_template::SessionPolicy,
    },
    /// v75 — `SetTemplateFields` refused before anything applied.
    TemplateFieldsRefused {
        problems: Vec<crate::template::TemplateFieldProblem>,
    },
    /// Engine ADR 1021 — `RequestFindText` reply: the hits in story order,
    /// or `error` (a bad pattern; no document) with none.
    FoundText {
        hits: Vec<paged_wire::FindHit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// v76 — `RequestDerivedTemplateFields` reply. Empty with no document.
    DerivedTemplateFields {
        derivation: paged_template::Derivation,
    },
    /// B-22 (protocol v57) — `RequestPlanarRegions` reply.
    PlanarRegions { result: PlanarRegionsResult },
    /// B-06 — `RequestNearestPathPoint` reply. `None` when the id
    /// doesn't resolve or carries no path data.
    NearestPathPoint {
        result: Option<NearestPathPointResult>,
    },
    /// Track M — `RequestLayers` reply. Documents without `<Layer>`
    /// elements (rare; the IDML container always emits at least a
    /// default layer) come back with an empty Vec.
    Layers { items: Vec<LayerSummary> },
    /// SDK Phase 5 (D1) — `RequestCollection` reply. `items` is a
    /// `serde_json::Value` (always an array on the wire) so a single
    /// envelope handles every collection's typed shape. The consumer
    /// deserializes against the typed `*Summary` it expects —
    /// `SwatchSummary[]` for `name: "swatches"`,
    /// `ParagraphStyleSummary[]` for `name: "paragraphStyles"`,
    /// etc. Per `panel-catalog-and-sdk-extension.md` §5.1. Unknown
    /// or not-yet-implemented collections come back with an empty
    /// array.
    CollectionReply {
        name: CollectionName,
        #[tsify(type = "any")]
        items: serde_json::Value,
    },
    /// v38 (Wave 2, C-2 / S-05) — `RequestFrameChain` reply. `links` is
    /// the ordered `NextTextFrame` thread, head-first; empty when the
    /// story doesn't resolve or hosts no frame.
    FrameChainResult { links: Vec<FrameChainLink> },
    /// v43 (D-01) — `RequestDocumentPlaceholders` reply: every
    /// placeholder field in the document, in story order.
    DocumentPlaceholders { items: Vec<PlaceholderItem> },
    /// `RequestQuery` reply. `addresses` are canonical address strings
    /// (`paged_wire::Address`); `error` is set — and `addresses` empty —
    /// when the selector does not parse, with the byte offset it failed at.
    QueryResult {
        addresses: Vec<String>,
        error: Option<paged_wire::GrammarError>,
    },
    /// `RequestGet` reply. `value` is the property's wire `Value`;
    /// `error` is set — and `value` absent — when the address does not
    /// parse or names nothing, the path is not readable on that kind, or
    /// no document is loaded, and `code` says which (`badAddress`,
    /// `notFound`, `noSuchPath`, `noDocument`). `mixed: true` — with
    /// neither `value` nor `error` — is an ANSWER: the object has the
    /// path but its value is not one value (a story range whose runs
    /// disagree). `code` and `mixed` are additive within v71.
    PropertyValue {
        address: String,
        path: String,
        value: Option<paged_mutate::Value>,
        error: Option<String>,
        #[serde(default)]
        code: Option<String>,
        #[serde(default)]
        mixed: bool,
    },
    /// v42 (C-5 / I-04) — `RequestPlacedAssetBytes` reply. `encoded` is the
    /// placed image's ORIGINAL file bytes (PSD / JPEG / PNG) with its
    /// natural pixel `width`/`height`; `found:false` (empty fields) when
    /// the element isn't an image frame, the link doesn't resolve, or the
    /// image has not rendered (so the worker hasn't decoded + cached it).
    PlacedAssetBytes {
        element_id: String,
        found: bool,
        uri: String,
        width: u32,
        height: u32,
        #[tsify(type = "number[]")]
        encoded: ByteBuf,
    },
    /// v43 (W-06) — `RequestFontFaceBytes` reply. `bytes` is the face's
    /// raw file exactly as registered; `format` is sniffed from its
    /// magic bytes (`"truetype"` / `"opentype"` / `"woff"` / `"woff2"`,
    /// empty when unrecognised); `postscript_name` comes from the
    /// face's `name` table (`None` for woff/woff2 payloads, which the
    /// sfnt parser doesn't read). On a hit `family`/`style` echo the
    /// MATCHED registry entry; `found:false` echoes the REQUESTED
    /// family/style with the remaining fields empty.
    FontFaceBytes {
        found: bool,
        family: String,
        style: Option<String>,
        postscript_name: Option<String>,
        format: String,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
    },
    /// v38 (Wave 2, K-7 / S-13) — `RequestMeasureText` reply. Advance /
    /// ascender / descender in POINTS (`descender` negative per the
    /// OpenType convention). All zero when no document is loaded or the
    /// face can't resolve — but `CanvasModel::measure_text` already
    /// falls back to the default registered face, so a zero advance with
    /// a loaded document means the run shaped to nothing (empty text) or
    /// no face is registered at all.
    MeasureTextResult {
        advance: f32,
        ascender: f32,
        descender: f32,
    },
    /// v39 (C-1) — ack for `SubmitSceneLayer` / `ClearSceneLayer`. Echoes
    /// the `element_id`; the page caches are invalidated so the next
    /// snapshot reflects the layer. `applied` is false only when there was
    /// no document loaded.
    SceneLayerApplied {
        element_id: String,
        applied: bool,
        /// v66 — the pages whose render the change touched, when the
        /// engine scoped it (the binary scene-image doors do); absent means
        /// unscoped, so a host repaints every page. Additive on the reply.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_ids: Option<Vec<PageId>>,
        /// v68 — the faces this frame's scene-layer text runs named that
        /// did not resolve, each drawn in the document default font
        /// (`"Family Style"`, report order). Absent when every named
        /// family resolved, on a clear, and from an older worker.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_fallbacks: Option<Vec<String>>,
    },
    /// v44 (C-6 / I-06) — ack for `ClaimImageResource` /
    /// `ReleaseImageResource` / `SubmitResourceTiles`. Echoes `image_id`;
    /// `applied` is false only when no document was loaded. The page caches
    /// are invalidated when tiles changed so the next snapshot consumes
    /// them. `needed` carries the tile-miss requests the rebuild produced
    /// (additively, so a single-reply transport delivers them alongside the
    /// ack the way `MutationApplied.reflow` rides its reply); the host
    /// fetches + submits them. The standalone `ResourceTilesNeeded` variant
    /// exists for worker glue that posts unsolicited.
    ResourceClaimApplied {
        image_id: String,
        applied: bool,
        #[serde(default)]
        needed: Vec<ResourceTilesNeededWire>,
    },
    /// v44 (C-6 / I-06) — UNSOLICITED: a claimed image lacked tiles at the
    /// chosen mip level during the last build. The host fetches the listed
    /// tile origins from the plugin's pyramid and replies with
    /// `SubmitResourceTiles`. Compose did NOT block: the frame painted the
    /// best cached level (or the native whole-image fallback) meanwhile.
    /// Mirrors `PagesDirty`'s unsolicited-post pattern. The same payload is
    /// also delivered additively on `ResourceClaimApplied.needed`.
    ResourceTilesNeeded(ResourceTilesNeededWire),
    /// v38 (Wave 2, C-2 / S-05) — content-box reflow notification. Fired
    /// ONLY when a frame's CONTENT BOX changes (a `Mutation::ResizeFrame`
    /// settles), NEVER on a pure transform (`MoveFrame` /
    /// `SetGroupTransform` / scale / rotate). The §8.5 resize-vs-transform
    /// ruling: pagination must react to a content-box resize but must NOT
    /// re-paginate on display-geometry transforms. `content_box` is the
    /// frame's post-resize `GeometricBounds` `[top, left, bottom, right]`
    /// in spread coords. Also carried additively on
    /// `MutationApplied.reflow` so it rides the reply the editor
    /// correlates by seq; this standalone variant lets the worker glue
    /// post it as an unsolicited notification (mirrors `PagesDirty`).
    FrameReflow {
        frame_id: String,
        /// `[top, left, bottom, right]`.
        content_box: [f32; 4],
    },
    /// SDK Phase 5 (D1) — `RequestDocumentMeta` reply. Per
    /// `panel-catalog-and-sdk-extension.md` §5.6.
    DocumentMetaReply { meta: DocumentMeta },
    /// SDK Phase 5 (v1 sweep) — `RequestColorPreview` reply.
    /// `result` is `None` when the swatch id doesn't resolve.
    ColorPreviewReply { result: Option<ColorPreview> },
    /// Concept 2 — `RequestColorCompute` reply.
    ColorComputeReply {
        rgb_hex: String,
        cmyk: Option<[f32; 4]>,
        out_of_gamut: bool,
    },
    /// Concept 2 — `RequestGradientDetail` reply. `None` when the
    /// id doesn't resolve to a gradient.
    GradientDetailReply { result: Option<GradientDetail> },
    /// Concept 2 — `ExportSwatchLibrary` reply.
    SwatchLibraryExported {
        #[tsify(type = "number[]")]
        ase_bytes: ByteBuf,
    },
    /// Concept 3 — `ExportPdfBegin` reply.
    ExportPdfBegun {
        session: u32,
        page_count: u32,
        /// v91 (engine ADR 1389) — the document and the revision the export
        /// was built from.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
    },
    /// Concept 3 — `ExportPdfPage` reply (one page exported).
    ExportPdfProgress { session: u32, done: u32, total: u32 },
    /// Concept 3 — `ExportPdfFinish` reply. `diagnostics` carries the
    /// human-readable summary lines; panels.md gap 20 — `findings`
    /// carries the SAME findings structured (code + severity + page)
    /// so the dialog can render a grouped, severity-coloured list and
    /// deep-link to the offending page.
    PdfExported {
        #[tsify(type = "number[]")]
        pdf_bytes: ByteBuf,
        diagnostics: Vec<String>,
        #[serde(default)]
        findings: Vec<PreflightFinding>,
        /// v91 (engine ADR 1389) — the document and the revision the
        /// export (and its findings) hold for: the revision at
        /// `ExportPdfBegin`, whatever moved after it.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
        /// v91 — the `job` `ExportPdfBegin` named, echoed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        job: Option<CheckJob>,
    },
    /// Concept 3 — `ExportPdfCancel` reply.
    ExportPdfCancelled { session: u32 },
    /// Concept 3 — any export request that could not be honoured
    /// (unknown session, bad options, build/write failure).
    ExportPdfFailed { error: String },
    /// W3.B2 (rides v29 — added before first editor sync) — `ExportIdml`
    /// reply. `idml_bytes` is the re-serialised package (mirrors how
    /// `PdfExported` carries `pdf_bytes` as a `ByteBuf` rendered as a
    /// `number[]` on the wire). The main thread offers it to the user
    /// as a `.idml` download / save target.
    IdmlExported {
        #[tsify(type = "number[]")]
        idml_bytes: ByteBuf,
        /// v58 (C-28) — what the IDML package does not carry, measured
        /// (`CanvasModel::idml_export_losses`). Empty for a document that
        /// uses only IDML-expressible features. The host is expected to
        /// SURFACE this — the whole point is that a lossy save is never
        /// silent; `.paged` is the lossless target.
        ///
        /// v78 rider (engine ADR 1097) — one `LossEntry` per loss: a
        /// stable `idml.<area>.<what>` code, its severity, the item it
        /// stood on (`items`) and the sentence as the `message` (was one
        /// sentence each). `#[serde(default)]` so a pre-v58 payload still
        /// deserialises, and a pre-rider list of sentences reads as
        /// `idml.legacy` entries.
        #[serde(default, deserialize_with = "read_idml_losses")]
        #[tsify(type = "LossEntry[]")]
        lost: Vec<paged_model::report::LossEntry>,
        /// The files the package's image links point at — one per
        /// distinct file, populated only when the request carried a
        /// `linkBase`. The host writes `bytes` (when `hasBytes`) as
        /// `<linkBase>/<fileName>`, or copies the file `sourceUri`
        /// names there. Bytes ride inline as `number[]` (the
        /// `pdfBytes` / `idmlBytes` shape) rather than on a second
        /// request kind, which would bump the protocol. Additive
        /// (governance rule 1): omitted by an older worker,
        /// deserialises to empty.
        #[serde(default)]
        links: Vec<ExportedLinkWire>,
    },
    /// W3.B2 (rides v29 — added before first editor sync) — `ExportIdml`
    /// failed (no document loaded, or the carry-through writer errored).
    /// Mirrors `ExportPdfFailed`'s flat-string error shape.
    ExportIdmlFailed { error: String },
    /// v51 — `WritePagedPart` ack.
    PagedPartWritten {},
    /// v51 — `ReadPagedPart` reply. `found: false` + empty `bytes` when the
    /// part is absent (mirrors the placed-asset-bytes found/empty shape).
    PagedPartRead {
        found: bool,
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
    },
    /// v51 — `ListPagedParts` reply (paths under the requested prefix).
    PagedPartList { paths: Vec<String> },
    /// v66 — `DeletePagedPart` ack. `existed: false` when there was no
    /// such part (deleting an absent part is not an error).
    PagedPartDeleted { existed: bool },
    /// v51 — `ExportPaged` reply: the `.paged` container bytes (mirrors how
    /// `IdmlExported` carries `idml_bytes` as a `number[]` on the wire).
    PagedExported {
        #[tsify(type = "number[]")]
        bytes: ByteBuf,
    },
    /// v51 — any `.paged` parts op failed (no document loaded, a path outside
    /// the `paged/` namespace, or the container writer errored).
    PagedPartFailed { error: String },
    /// Inspector P1 — `RequestElementProperties` reply. `None` when
    /// the id doesn't resolve.
    ElementProperties { result: Option<ElementProperties> },
    /// v65 — `RequestStyleProperties` reply. `None` when the style does
    /// not exist.
    StyleProperties { result: Option<StyleProperties> },
    /// Inspector P1 — `RequestSceneTree` reply.
    SceneTree { roots: Vec<SceneTreeNode> },
    /// Scripting Stage 2 — `ExecuteScript` reply. `output` is the
    /// concatenated console.* lines; `error` is non-null when the
    /// script threw an unhandled exception. `budget_kind` is set (with
    /// `error` also set) when the abort was a runtime-budget exhaustion
    /// (B-09 / W-08 typed-exhaustion contract). Additive on the wire —
    /// rides protocol v35; omitted from the JSON for ordinary results,
    /// so pre-existing consumers are unaffected.
    ScriptResult {
        output: Vec<String>,
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        budget_kind: Option<ScriptBudgetKind>,
        /// v0.71.5 — the document's counts after the script ran. A script
        /// writes through the model without the `MutationApplied` /
        /// selection round trip that refreshes a host's counters, so
        /// panels reading `Stats` (and an assistant's overset diagnosis)
        /// went stale after every script. Additive and optional: absent
        /// when no document is loaded; older hosts ignore it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stats: Option<crate::model::DocumentStats>,
        /// v0.71.13 — how many writes the run committed to the document
        /// itself: each one step the engine logged (a `paged.set`, an
        /// insert, a `paged.undo`, …). `0` for a read-only script. The
        /// engine writes a host made answering a suspended script are
        /// not counted: they answered as `MutationApplied` of their own.
        /// Absent with no document, and from older workers.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        writes: Option<u32>,
        /// v0.71.13 — the pages the run's writes changed, in document order:
        /// the pages the engine laid out afresh for them. A text edit
        /// narrows to its story's pages; any other write names every
        /// page, as `MutationApplied.page_ids` does for it. Empty when no
        /// write changed a page (`writes` is 0, or the writes touched
        /// nothing a page draws — the document still changed). Absent
        /// when the engine cannot say (no document; an older worker):
        /// treat every page as changed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_ids: Option<Vec<PageId>>,
        /// v76 (engine ADR 1004, amendment 2026-10-23) — the undo step the
        /// run's writes ended in, when they are ONE step a follow-up write
        /// may still join with `AmendMutation`: the script's own (its core
        /// writes and the host commits it reported fold into one), the last
        /// in the history, and no undo or redo ran during the run. Absent
        /// for a read-only run, a run that moved the history or that a
        /// foreign edit split, and from older workers.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        applied_seq: Option<u64>,
        /// v91 (engine ADR 1389) — the document and its revision after the
        /// run (a script's writes arrive with no other reply). Absent with
        /// no document.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        doc_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        revision: Option<u64>,
    },
    /// v71 — the `ExecuteScript` (or `HostObjectsResult`) reply when the
    /// script SUSPENDED on the host's object registry: it named a
    /// `plugin:` address in `paged.get/set/batch/query/schema`. `calls`
    /// is every call the script made since it last ran, batched (one
    /// round trip per script step; consecutive `paged.set`s fold into one
    /// `batch`). The host answers each through `host.objects` and sends
    /// `HostObjectsResult { session, answers }`.
    RequestHostObjects {
        session: u32,
        calls: Vec<HostObjectCall>,
    },
    /// Phase B — `BeginGesture` succeeded.
    GestureBegun {
        handle: crate::gesture::GestureHandle,
    },
    /// Phase B — `UpdateGesture` applied. `page_ids` is the dirty set
    /// so the canvas can scope its LOD-cache invalidation. Phase E —
    /// `snap_lines` is the active set of snap guides the overlay
    /// should render (one entry per axis that snapped this update).
    GestureUpdated {
        handle: crate::gesture::GestureHandle,
        page_ids: Vec<PageId>,
        #[serde(default)]
        snap_lines: Vec<crate::snap::SnapLine>,
        /// v80 (engine ADR 1302) — Alt is held but the selection cannot be
        /// copied: the drag moves it (and its commit will), and this says
        /// why no copy is made. Absent otherwise.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        duplicate_refused: Option<crate::gesture::DuplicateRefusal>,
    },
    /// Phase B — `CommitGesture` succeeded. Mirrors
    /// `MutationApplied`'s payload: the new applied_seq + dirty pages
    /// + layout-cache stats so the main thread can update its HUD.
    GestureCommitted {
        handle: crate::gesture::GestureHandle,
        applied_seq: u64,
        page_ids: Vec<PageId>,
        cache_stats: LayoutCacheStats,
        /// v0.71.13 — content-box reflow: what `MutationApplied.reflow`
        /// reports for the equivalent `resizeFrame`. Present when the
        /// gesture resized ONE frame by its handles; absent for a move,
        /// rotate, scale or shear (display geometry only, the §8.5
        /// resize-vs-transform ruling), for a gesture that did not move,
        /// and for a resize of several frames (a batch, which reports no
        /// reflow as a mutation either). Older workers omit it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reflow: Option<FrameReflowInfo>,
        /// v91 (engine ADR 1389) — the document (`DocumentHandle.docId`) and
        /// its revision after the write: it moves with every change, so a
        /// result kept under it is current while it stands.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        #[serde(default)]
        #[tsify(optional)]
        revision: u64,
    },
    /// Phase B — `CancelGesture` complete; scene was restored from the
    /// snapshot. `page_ids` covers the restored pages.
    GestureCancelled {
        handle: crate::gesture::GestureHandle,
        page_ids: Vec<PageId>,
    },
    /// Phase B — gesture-lifecycle error. Sent for any of
    /// `BeginGesture` / `UpdateGesture` / `CommitGesture` /
    /// `CancelGesture` that the worker can't fulfil (stale handle,
    /// rotated frame, already-active gesture).
    GestureFailed { error: GestureFailure },
    /// Sent by the JS-side worker glue (not by Rust) after the
    /// renderer attaches to the host canvas. Carries the GPU
    /// readiness flag + the configured scene-cache budget. The Rust
    /// variant exists so the TS contract is unified — emitting code
    /// lives in `apps/canvas/src/worker/worker.ts`.
    AttachReady {
        gpu_active: bool,
        scene_cache_budget: u32,
    },
    /// Step 5e — fired by the JS-side worker glue after a SAB-drain
    /// tick that ran `update_gesture_raw`. The SAB hot path bypasses
    /// the `GestureUpdated` JSON envelope, so this unsolicited notify
    /// is how the overlay still learns about the active snap guides.
    /// Always carries the latest snap-line set, including the empty
    /// vec when the gesture left a previously-snapped axis (so the
    /// overlay can clear stale guides). Emitting code lives in
    /// `apps/canvas/src/worker/worker.ts`.
    GestureSnapLines {
        snap_lines: Vec<crate::snap::SnapLine>,
        /// v80 (engine ADR 1302) — `GestureUpdated.duplicateRefused` on the
        /// shared-memory path.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        duplicate_refused: Option<crate::gesture::DuplicateRefusal>,
    },
    /// Sent by the JS-side worker glue (not by Rust) after `LoadDocument`
    /// succeeds, carrying the Tier 3 resolution result. The Rust variant
    /// exists so the TS contract is unified — emitting code lives in
    /// `apps/canvas/src/worker/worker.ts`.
    ResolutionDone(crate::resolve::ResolutionResult),
    /// v80 (engine ADR 1303) — `BeginGestureAt` reply.
    GestureBegunAt {
        /// The hit test at the press point.
        hit: HitResult,
        /// The item the press took; null when it hit nothing, kept the
        /// selection or hit outside the scope.
        target: Option<crate::element_selection::ElementId>,
        /// The selection after the press.
        selection: Vec<crate::element_selection::ElementId>,
        selection_changed: bool,
        /// The gesture begun, for `UpdateGesture` / `CommitGesture` /
        /// `CancelGesture`; null when none was.
        handle: Option<crate::gesture::GestureHandle>,
        /// Nothing was hit: the drag is a marquee (the selection is
        /// untouched).
        marquee: bool,
        /// The hit item lies outside the press's scope: nothing changed.
        out_of_scope: bool,
        /// Why no gesture began although the press took an item (locked,
        /// not permitted, a copy refused, another gesture active). The
        /// selection change stands.
        refused: Option<GestureFailure>,
    },
    /// v80 (engine ADR 1301) — `RequestScopeContains` reply.
    ScopeContains {
        root: crate::element_selection::ElementId,
        /// Whether `root` names something in the document.
        found: bool,
        /// One per requested id, in order.
        contains: Vec<bool>,
        /// Every page item below the root (the root left out), when asked.
        members: Option<Vec<crate::element_selection::ElementId>>,
        /// The stories inside the scope, when asked: a story range, a
        /// table or a cell of one is in scope.
        stories: Option<Vec<String>>,
        /// The document revision the answer holds for: it moves with every
        /// change, so an answer cached under it is current while it stands.
        revision: u64,
    },
    /// v80 (engine ADR 1304) — `EndCoalesce` reply: the step the run ended
    /// in, null when no run was open.
    CoalesceEnded { applied_seq: Option<u64> },
    /// v84 (engine ADR 1314) — `ComposeNext` reply: the pages the step
    /// composed (provisionally), or, when `done`, every page of the whole
    /// document's build, which replaced the provisional ones. `composed`
    /// of `page_count` pages are composed now. The final build can change
    /// the page list (a growing story's pages): `page_structure_changed`,
    /// with the sizes and places as `MutationApplied` carries them.
    CompositionProgress {
        page_ids: Vec<PageId>,
        composed: u32,
        page_count: u32,
        done: bool,
        #[serde(default)]
        page_structure_changed: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        page_sizes_pt: Option<Vec<(f32, f32)>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[tsify(optional)]
        page_origins_pt: Option<Vec<(f32, f32)>>,
        /// v91 (engine ADR 1389) — the document the step composed, so a
        /// host drops the progress of a load it cancelled or replaced.
        #[serde(default)]
        #[tsify(optional)]
        doc_id: String,
        /// v91 — the faces the text asks for that no face serves, with the
        /// face that sets them instead: what the load's alerts say. Sent
        /// with the last step (`done`); the load's own are on its handle.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[tsify(optional)]
        font_alerts: Vec<FontAlert>,
    },
    /// v81 (engine ADR 1306) — `RequestHiddenCharacters` reply: one entry
    /// per known page asked for, in order.
    HiddenCharacters {
        pages: Vec<crate::invisibles::PageHiddenCharacters>,
        /// The document revision the answer holds for.
        revision: u64,
    },
    /// v81 (engine ADR 1306) — `RequestFrameBaselineGrids` reply.
    FrameBaselineGrids {
        grids: Vec<crate::frame_grids::FrameBaselineGrid>,
        /// The document revision the answer holds for.
        revision: u64,
    },
    /// v82 (engine ADR 1309) — `RequestExplain` reply.
    Explained(Box<crate::explain::Explanation>),
    /// v82 (engine ADR 1310) — `RequestLineEvidence` reply.
    LineEvidence(crate::line_evidence::LineEvidenceReport),
    /// v82 (engine ADR 1310) — `RequestPreview` reply.
    Previewed(crate::preview::PreviewReport),
    /// v91 (engine ADR 1389) — `RequestProvenance` reply.
    Provenance(crate::provenance::ProvenanceReport),
    /// v91 (engine ADR 1389) — `RequestStyleImpact` reply.
    StyleImpact(Box<crate::provenance::StyleImpactReport>),
    /// v91 (engine ADR 1389) — `CancelLoad` reply: whether a composing
    /// load was cancelled, and which.
    LoadCancelled {
        cancelled: bool,
        doc_id: Option<String>,
    },
}

impl From<crate::hit::HitTestResult> for HitResult {
    fn from(result: crate::hit::HitTestResult) -> Self {
        HitResult {
            frame_id: result.frame_id,
            story_id: result.story_id,
            offset_within_story: result.offset_within_story,
            frame_bounds: result.frame_bounds.map(|b| FrameBounds {
                left: b[0],
                top: b[1],
                right: b[2],
                bottom: b[3],
            }),
            element: result.element,
            bounds: result.bounds,
            item_transform: result.item_transform,
            group_chain: result.group_chain,
            table_context: result.table_context.map(|t| TableHitContext {
                table_id: t.table_id,
                row: t.row,
                col: t.col,
            }),
        }
    }
}

/// Wire-format errors for the gesture envelope. Mirrors the variants
/// of `crate::gesture::GestureError` so the channel doesn't expose the
/// internal `thiserror` representation.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", tag = "kind", content = "details")]
pub enum GestureFailure {
    NoDocument,
    UnsupportedGesture {
        reason: String,
    },
    AlreadyActive {
        handle: crate::gesture::GestureHandle,
    },
    HandleMismatch,
    ElementNotFound {
        id: crate::element_selection::ElementId,
    },
    RotatedFrameUnsupported,
    EmptySelection,
    MissingAnchor,
    UnknownAnchorPage {
        page_id: PageId,
    },
    /// C-77 — the element (or a member of the dragged group) is locked.
    Locked {
        id: crate::element_selection::ElementId,
    },
    /// v75 — the session may not transform the element (template policy).
    NotPermitted {
        id: crate::element_selection::ElementId,
        permission: String,
    },
    /// v80 (engine ADR 1302) — a press with Alt held asked for a copy the
    /// selection cannot make: `id` stops it, `reason` says why. Nothing
    /// moved (`UXI-SEL-007`, D-16).
    DuplicateRefused {
        id: crate::element_selection::ElementId,
        reason: String,
    },
    Other {
        message: String,
    },
}

impl From<crate::gesture::GestureError> for GestureFailure {
    fn from(e: crate::gesture::GestureError) -> Self {
        use crate::gesture::GestureError::*;
        match e {
            NoDocument => GestureFailure::NoDocument,
            UnsupportedGesture(g) => GestureFailure::UnsupportedGesture {
                reason: format!("{g:?}"),
            },
            AlreadyActive(h) => GestureFailure::AlreadyActive { handle: h },
            HandleMismatch => GestureFailure::HandleMismatch,
            ElementNotFound(id) => GestureFailure::ElementNotFound { id },
            RotatedFrameUnsupported => GestureFailure::RotatedFrameUnsupported,
            EmptySelection => GestureFailure::EmptySelection,
            Mutate(msg) => GestureFailure::Other { message: msg },
            MissingAnchor => GestureFailure::MissingAnchor,
            UnknownAnchorPage(page_id) => GestureFailure::UnknownAnchorPage { page_id },
            Locked(id) => GestureFailure::Locked { id },
            NotPermitted(id, permission) => GestureFailure::NotPermitted { id, permission },
            DuplicateRefused(r) => GestureFailure::DuplicateRefused {
                id: r.id,
                reason: r.reason,
            },
        }
    }
}

/// Oriented geometry for one selected element. `bounds` is the raw
/// `GeometricBounds` (content-box space); `item_transform` is the
/// composed affine into the PAGE the element sits on (see
/// [`Self::item_transform`]). The overlay layer multiplies bounds
/// corners by the transform to draw the oriented selection chrome.
///
/// A GROUP answers the box InDesign draws around it: `bounds` is the
/// union of its members' outlines in the group's own coordinate space
/// and `item_transform` the group's composed transform, so a rotated
/// group reads as a rotated box, the same shape as a rotated frame's.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ElementGeometryItem {
    pub id: crate::element_selection::ElementId,
    /// C-23 — the page this element sits on, or `None` when it sits on
    /// the PASTEBOARD and belongs to no page.
    ///
    /// This used to be a plain `PageId`, and the door did not report a
    /// pageless element as pageless — it dropped it from the reply
    /// entirely, so a plugin that generated art off-page (paged.draw's
    /// pattern bake, stepping a tile past the page edge) created and
    /// grouped something it then could not read back.
    ///
    /// **The convention `None` carries:** `bounds` + `item_transform`
    /// compose against the SPREAD origin rather than a page origin (a
    /// page-owned item composes against its page's).
    /// `spread_id` names which spread, because without it the answer is
    /// unusable the moment a document has two.
    ///
    /// Runtime-safe to widen: every element of every existing document
    /// is on a page, so no existing reply changes shape. The `None`
    /// only appears for items this door used to omit.
    #[serde(default)]
    pub page_id: Option<PageId>,
    /// C-23 — the owning spread. Always populated; the page-owned case
    /// carries it too, so a consumer never has to ask a second door.
    #[serde(default)]
    pub spread_id: Option<String>,
    /// `[top, left, bottom, right]`.
    pub bounds: [f32; 4],
    /// `[a, b, c, d, tx, ty]`: `bounds` through it lands in the
    /// coordinates of `page_id`'s page, `(0, 0)` at its top-left — the
    /// space of the hit test's `frameBounds`, carets, selection rects and
    /// the inserts. It is the stored `ItemTransform` with the page's
    /// origin inside its spread folded in ([`Self::page_origin`]); the two
    /// differ wherever a page does not start at its spread's origin (a
    /// verso, every page of an InDesign document). `moveFrame` takes it
    /// back in the same space. A pageless item answers in spread space.
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// The page's origin inside its spread, `[x, y]` in spread
    /// coordinates; `None` for a pageless item and a table cell. The
    /// stored `ItemTransform` (what the `frameTransform` property reads
    /// and writes) is `translate(page_origin) ∘ item_transform`. Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_origin: Option<[f32; 2]>,
    /// Phase F — `true` when this element hosts a placed image
    /// (`Rectangle` with `<Image>` / `<EPSImage>` / `<PDF>` /
    /// `<ImportedPage>` nested). The TS overlay uses this to decide
    /// whether a Cmd-drag should kick off `TranslateContent` instead
    /// of `Translate`.
    #[serde(default)]
    pub has_image: bool,
    /// The story a TEXT FRAME shows (its `ParentStory`); `None` for every
    /// other kind. `hitTest` answers `storyId: null` for an EMPTY frame
    /// (the text hit path needs a laid-out line), so a frame's story was
    /// discoverable only by diffing the stories collection around its
    /// insert. Additive: absent from the JSON when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub story_id: Option<String>,
}

/// Step 5 — one anchor's three control points, in the polygon's
/// inner coords (before `item_transform` + page-origin shift). The
/// overlay applies the same affine chain it already uses for selection
/// chrome.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PathAnchorTriple {
    pub anchor: [f32; 2],
    pub left: [f32; 2],
    pub right: [f32; 2],
}

/// Track M — wire-shape mirror of `paged_model::Layer`. Surfaces
/// everything the Layers panel needs without leaking parse-side
/// fields the wasm boundary doesn't understand.
///
/// `z` is the layer's zero-based index in `designmap.layers`, and
/// **`z == 0` is the BACKMOST layer** — the first declared, painted
/// first. The topmost layer has the HIGHEST z.
///
/// This comment previously said "top-first … designmap[0] = topmost",
/// which is the inversion `paged_scene::layer` records as a real bug
/// (its module doc: "Cycle 2's Q-10 commit had this inverted"), fixed
/// in the renderer and asserted by its own test. The wire comment kept
/// the wrong version, so a panel author sorting by `z` would have
/// stacked the list upside down. See `paged_scene::layer` for the
/// authority.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LayerSummary {
    pub self_id: String,
    pub name: Option<String>,
    pub visible: bool,
    pub locked: bool,
    pub printable: bool,
    pub z: u32,
    /// v60 — `Self` of the enclosing `<Layer>` when this layer is nested
    /// inside a layer GROUP (folder) in InDesign's Layers panel; `None`
    /// for a top-level layer, which is the overwhelmingly common case.
    ///
    /// Mirrors [`paged_model::Layer::parent_id`], which the model has
    /// carried all along — the summary simply dropped it, so every
    /// consumer of this wire type saw a FLAT layer list and a Layers
    /// panel could not render a tree. Added when ADR 023's shared-panel
    /// work hit exactly that wall.
    ///
    /// Note the renderer already resolves visibility and lock THROUGH
    /// ancestors (a visible child inside a hidden parent group is
    /// hidden), so `visible`/`locked` here are the layer's OWN flags,
    /// not the resolved ones. A panel showing effective state must walk
    /// the chain itself.
    #[serde(default)]
    pub parent_id: Option<String>,
}

/// v38 (Wave 2, C-2 / S-05) — one link in a story's `NextTextFrame`
/// thread, as `RequestFrameChain` reports it (head-first). `frame_id` is
/// the frame's `Self` id; `next` is its `NextTextFrame` target (`None`
/// at end-of-chain). `overflow` is `true` only on the LAST link when the
/// story's text overflowed the chain — InDesign drops overset past the
/// final frame, so the overset flag (derived from the build's
/// story-level `overset_story_ids`) lands on the tail. Interior links
/// always carry `overflow: false`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FrameChainLink {
    pub frame_id: String,
    pub next: Option<String>,
    pub overflow: bool,
}

/// v43 (D-01) — one plugin placeholder field, as
/// `RequestDocumentPlaceholders` reports it. `offset` is the char
/// offset of the field's run START in its story (the address
/// `SetFieldValue` / `DeleteField` take); it is only valid until the
/// next edit — re-enumerate, don't cache. `value` is the cached
/// resolved display (`null` = unresolved; the run shows `<key>`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlaceholderItem {
    pub story_id: String,
    pub offset: u32,
    pub plugin: String,
    pub key: String,
    pub value: Option<String>,
}

/// v38 (Wave 2, C-2 / S-05) — content-box reflow payload. Carried on
/// `MutationApplied.reflow` (and mirrored by the standalone
/// `WorkerToMainKind::FrameReflow`). `content_box` is the frame's
/// post-resize `GeometricBounds` `[top, left, bottom, right]` in spread
/// coords. Emitted ONLY for a `Mutation::ResizeFrame` — never for a
/// transform-only edit (the §8.5 resize-vs-transform distinction).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FrameReflowInfo {
    pub frame_id: String,
    /// `[top, left, bottom, right]`.
    pub content_box: [f32; 4],
}

/// Inspector P1 — typed property snapshot for one element. The
/// Inspector panel maps each entry to the right typed editor:
/// bounds → `BoundsInput`, transform → 6-cell matrix, colour ref →
/// `ColorPicker`, length → `LengthInput`, etc.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ElementProperties {
    pub id: crate::element_selection::ElementId,
    pub kind: String,
    /// Optional human-readable name (frame label, layer name, …) when
    /// the underlying type carries one.
    #[serde(default)]
    pub name: Option<String>,
    pub entries: Vec<PropertyEntry>,
}

/// v65 — one style definition's settable properties
/// (`RequestStyleProperties`). `entries` uses the inspector's row shape;
/// every value is `Some` (a style has one value per field, never "mixed").
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StyleProperties {
    pub collection: paged_mutate::StyleCollection,
    pub style_id: String,
    #[serde(default)]
    pub name: Option<String>,
    /// The style's `BasedOn` reference, verbatim.
    #[serde(default)]
    pub based_on: Option<String>,
    pub entries: Vec<PropertyEntry>,
}

/// Inspector P1 — one row of the inspector. `path` is the
/// `PropertyPath` discriminant (camelCase). `value` mirrors the
/// `Value` wire shape so the panel can pass it through to
/// `Mutation::SetElementProperty` without re-encoding.
///
/// SDK Phase 3 — `value` is `Option<Value>` (was `Value`). `None`
/// signals "mixed / indeterminate" — a `NodeId::StoryRange` whose
/// `CharacterRun`s carry conflicting values for this path returns
/// `None` so the binding renderer can show a placeholder (em-dash)
/// rather than picking an arbitrary winner. For frame-level reads
/// the value is always `Some(_)`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PropertyEntry {
    pub path: paged_mutate::PropertyPath,
    #[serde(default)]
    pub value: Option<paged_mutate::Value>,
}

/// SDK Phase 5 (D1) — closed enumeration of every document
/// collection a panel may bind against. Per
/// `panel-catalog-and-sdk-extension.md` §5.1. The Rust enum and the
/// TS `CollectionName` union (in `packages/catalog/src/types.ts`)
/// stay in lockstep; tsify emits a string-tag enum at the boundary
/// so consumers can pass names verbatim.
///
/// Not every variant has a backing model accessor yet — the wire
/// surface lands here as the §5 binding ceiling, and the per-
/// collection accessors fill in as panels need them. The
/// `CanvasModel::collection(name)` dispatcher returns an empty
/// `serde_json::Value::Array` for unimplemented entries, surfacing
/// a runtime warning rather than a panic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum CollectionName {
    Swatches,
    Gradients,
    ColorGroups,
    ParagraphStyles,
    CharacterStyles,
    ObjectStyles,
    CellStyles,
    TableStyles,
    Layers,
    Spreads,
    Pages,
    MasterPages,
    Links,
    Articles,
    Hyperlinks,
    Bookmarks,
    CrossReferences,
    Conditions,
    ConditionSets,
    Fonts,
    IndexTopics,
    /// v0.71.13 (ADR 163) — the document's footnotes, one row per note: its id,
    /// story, the story offset of its reference, the label it prints and
    /// the page it is set on, and its text. Backs `paged.insertFootnote`
    /// / `deleteFootnote` callers and a Footnotes panel.
    Footnotes,
    /// ADR 174 — the document's endnotes, one row per note in reference
    /// order: its id, story, the story offset of its reference, the number
    /// it prints and its text. Backs `paged.insertEndnote` /
    /// `deleteEndnote` callers and an Endnotes panel.
    Endnotes,
    /// ADR 172 — the document's editorial notes, one row per note: its id,
    /// story, the story offset of its place, its text, author and dates.
    /// Backs `paged.insertNote` / `editNote` / `deleteNote` /
    /// `convertNoteToText` callers and a Notes panel.
    Notes,
    /// D-02 — the document's XML tags (`XML/Tags.xml`), one row per tag.
    XmlTags,
    /// v75 — the template's fields (engine ADR 1001), in form order, with
    /// their definitions and current values (`TemplateFieldSummary`).
    TemplateFields,
    /// v76 — the template's preflight (editor plan F3): what is wrong with
    /// its policy before anyone fills it, errors first
    /// (`paged_template::TemplateFinding`).
    TemplateFindings,
    /// D-02 — the document's XML structure depth-first, one row per
    /// element: its tag, depth, what it tags, its attributes. An element
    /// tagging a story is followed by the elements tagging its ranges.
    XmlElements,
    /// D-01 — the document's tracked changes, one row per change in story
    /// order: its story, the story offset of its place, its kind, author,
    /// date and text. Engine ADR 1040: Word's changes too (insertions,
    /// deletions, formatting and paragraph changes, paragraph marks), one
    /// row per story and change id with its range.
    TrackedChanges,
    /// Engine ADR 1020 — the document's comments, threads in story order
    /// (each root followed by its replies).
    Comments,
    /// Engine ADR 1056 — the document's theme: one row (the colour slots and
    /// the font scheme, `source` as its format and size only), or none.
    Theme,
    /// Engine ADR 1057 — the theme presets, read-only rows (id and theme).
    ThemePresets,
    /// Engine ADR 1057 — what opening the document dropped or could not
    /// restore (a swatch or font edited outside paged, a theme label that
    /// could not be read): one row `{ message }` per note, empty for a clean
    /// open and for a document made in the editor.
    ImportNotes,
    /// Concept 2 — the Ink Manager's ink list (one row per spot
    /// swatch, carrying its output-time settings).
    Inks,
    /// panels.md gaps 9/10/19 — `<Section>` numbering definitions
    /// (one row per section). Backs the Pages panel's section bands.
    Sections,
    /// W3.A0 — the document's stories (one row per `<Story>`, carrying
    /// character/paragraph counts + the overset flag). The same
    /// `StorySummary` list `paged.stories()` already builds. Backs
    /// link-panel / preflight surfaces that bind against the collection
    /// rather than the bespoke `stories()` accessor.
    Stories,
    /// W1.22 (engine gap 22) — the document's `<NumberingList>`
    /// resources (one row per list, carrying its continuity flags).
    /// Backs `documentCollection:numberingLists` — the editor's
    /// list-definitions surface. Additive read-only collection.
    NumberingLists,
    /// §21 advanced prepress — one row per page, carrying the ink
    /// separation read off the CPU rasterizer's plane state: which
    /// plates the page needs, how heavily each is inked, and the
    /// total-area-coverage distribution. Backs the Separations /
    /// ink-limit surface.
    ///
    /// **This one renders.** Every other collection is a cheap walk
    /// over parsed state; this rasterises every page once (72 dpi) to
    /// get per-pixel ink. The model memoises it against the rebuild
    /// counter so a re-fetch after an unrelated mutation is free, but
    /// a caller should still treat it as an on-demand analysis rather
    /// than something to poll.
    InkCoverage,
    /// Engine ADR 1039 — the document's symbol definitions
    /// ([`SymbolSummary`]), in creation order. Additive (rides v78).
    Symbols,
}

impl CollectionName {
    /// String form matching the TS `CollectionName` union — used by
    /// the script-host generic `paged.collection(name)` to round-trip
    /// from a JS string.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Swatches => "swatches",
            Self::Gradients => "gradients",
            Self::ColorGroups => "colorGroups",
            Self::ParagraphStyles => "paragraphStyles",
            Self::CharacterStyles => "characterStyles",
            Self::ObjectStyles => "objectStyles",
            Self::CellStyles => "cellStyles",
            Self::TableStyles => "tableStyles",
            Self::Layers => "layers",
            Self::Spreads => "spreads",
            Self::Pages => "pages",
            Self::MasterPages => "masterPages",
            Self::Links => "links",
            Self::Articles => "articles",
            Self::Hyperlinks => "hyperlinks",
            Self::Bookmarks => "bookmarks",
            Self::CrossReferences => "crossReferences",
            Self::Conditions => "conditions",
            Self::ConditionSets => "conditionSets",
            Self::Fonts => "fonts",
            Self::IndexTopics => "indexTopics",
            Self::Footnotes => "footnotes",
            Self::Notes => "notes",
            Self::XmlTags => "xmlTags",
            Self::TemplateFields => "templateFields",
            Self::TemplateFindings => "templateFindings",
            Self::XmlElements => "xmlElements",
            Self::TrackedChanges => "trackedChanges",
            Self::Comments => "comments",
            Self::Theme => "theme",
            Self::ThemePresets => "themePresets",
            Self::ImportNotes => "importNotes",
            Self::Endnotes => "endnotes",
            Self::Inks => "inks",
            Self::Sections => "sections",
            Self::Stories => "stories",
            Self::NumberingLists => "numberingLists",
            Self::InkCoverage => "inkCoverage",
            Self::Symbols => "symbols",
        }
    }

    // Inherent `from_str` returns `Option` (unknown name → `None`); the
    // `FromStr` trait would force a `Result`/`Err` type and change callers.
    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Option<Self> {
        Some(match s {
            "swatches" => Self::Swatches,
            "gradients" => Self::Gradients,
            "colorGroups" => Self::ColorGroups,
            "paragraphStyles" => Self::ParagraphStyles,
            "characterStyles" => Self::CharacterStyles,
            "objectStyles" => Self::ObjectStyles,
            "cellStyles" => Self::CellStyles,
            "tableStyles" => Self::TableStyles,
            "layers" => Self::Layers,
            "spreads" => Self::Spreads,
            "pages" => Self::Pages,
            "masterPages" => Self::MasterPages,
            "links" => Self::Links,
            "articles" => Self::Articles,
            "hyperlinks" => Self::Hyperlinks,
            "bookmarks" => Self::Bookmarks,
            "crossReferences" => Self::CrossReferences,
            "conditions" => Self::Conditions,
            "conditionSets" => Self::ConditionSets,
            "fonts" => Self::Fonts,
            "indexTopics" => Self::IndexTopics,
            "footnotes" => Self::Footnotes,
            "notes" => Self::Notes,
            "xmlTags" => Self::XmlTags,
            "templateFields" => Self::TemplateFields,
            "templateFindings" => Self::TemplateFindings,
            "xmlElements" => Self::XmlElements,
            "trackedChanges" => Self::TrackedChanges,
            "comments" => Self::Comments,
            "theme" => Self::Theme,
            "themePresets" => Self::ThemePresets,
            "importNotes" => Self::ImportNotes,
            "endnotes" => Self::Endnotes,
            "inks" => Self::Inks,
            "sections" => Self::Sections,
            "stories" => Self::Stories,
            "numberingLists" => Self::NumberingLists,
            "inkCoverage" => Self::InkCoverage,
            "symbols" => Self::Symbols,
            _ => return None,
        })
    }
}

/// SDK Phase 5 (D1) — singleton document-level state. Per
/// `panel-catalog-and-sdk-extension.md` §5.6. Powers the Info panel,
/// status bar, and any chrome that reflects whole-document state
/// (vs. selection state). Scalar reads of singleton properties; the
/// six fields cover the v1 panel needs.
///
/// `dirty` mirrors the Project's "has uncommitted edits since the
/// last save" flag (always `false` at v1 since there's no
/// save/export path through the worker yet — the flag exists so
/// the Info panel and tab title can react when one lands).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMeta {
    pub page_count: u32,
    pub active_page: Option<PageId>,
    /// User-facing measurement unit — `"pt"` / `"px"` / `"in"` /
    /// `"mm"` / `"cm"` / `"pica"` etc. Empty when the IDML doesn't
    /// declare a default and the renderer hasn't established one.
    pub units: String,
    /// IDML's document colour mode — `"cmyk"` / `"rgb"`. Empty when
    /// the source doesn't declare it.
    pub color_mode: String,
    /// Human-readable document name. Often the source `.idml`
    /// filename minus extension; empty for synthetic / in-memory
    /// documents.
    pub document_name: String,
    /// `true` when the worker has applied a mutation since
    /// `LoadDocument`. Reset on save/export when that path lands.
    pub dirty: bool,
    /// Editor-ops — document defaults for newly-created objects (the
    /// triple `SetDocumentDefaults` writes). `None` = no fill / no
    /// stroke / engine-default weight.
    #[serde(default)]
    pub default_fill_color: Option<String>,
    #[serde(default)]
    pub default_stroke_color: Option<String>,
    #[serde(default)]
    pub default_stroke_weight: Option<f32>,
    /// Concept 2 — active colour-management settings (the state
    /// `SetColorSettings` writes; seeded from the IDML designmap's
    /// `CMYKProfile`/`SolidColorIntent` at load). `cmyk_profile_name`
    /// is `None` until a registered profile is active by name.
    #[serde(default)]
    pub cmyk_profile_name: Option<String>,
    /// Concept 3 — true when ACTUAL profile bytes back the working
    /// space (explicit load bytes or a registry hit). The NAME above
    /// can be a designmap declaration with no bytes behind it — the
    /// export dialog's X-4 gate needs this, not the name.
    #[serde(default)]
    pub cmyk_profile_active: bool,
    #[serde(default)]
    pub rgb_policy: Option<String>,
    #[serde(default)]
    pub rendering_intent: Option<String>,
    #[serde(default)]
    pub black_point_compensation: Option<bool>,
    /// Concept 2 — active soft-proof condition (`None` = proofing
    /// off) + its paper-white flag.
    #[serde(default)]
    pub proof_profile_name: Option<String>,
    #[serde(default)]
    pub proof_simulate_paper_white: Option<bool>,
    /// Concept 2 (Ink Manager) — global "Use Standard Lab Values
    /// for Spots" toggle.
    #[serde(default)]
    pub use_standard_lab_for_spots: Option<bool>,
    /// Engine ADR 1312 — whether the pages are laid out in facing spreads
    /// (`FacingPages`; `None` when the document never said). Document
    /// Setup's Facing Pages writes it through `setFacingPages`.
    #[serde(default)]
    pub facing_pages: Option<bool>,
    /// W2.5 — document baseline-grid settings (read-only), parsed from
    /// `<GridPreference>`. `None` when the document carried no
    /// `<GridPreference>` element. The editor's baseline-grid panel
    /// shows these real values and the canvas overlay seats its grid
    /// lines on them. Snapping text to the grid is deferred (a
    /// layout-engine task — see the parse note). `baseline_division`
    /// drives the grid pitch; `baseline_start` its top offset; both in
    /// points.
    #[serde(default)]
    pub baseline_grid_start: Option<f32>,
    #[serde(default)]
    pub baseline_grid_division: Option<f32>,
    /// Default-shown flag for the baseline grid (`BaselineGridShown`).
    #[serde(default)]
    pub baseline_grid_shown: Option<bool>,
    /// `BaselineGridRelativeOption` — `"TopOfPage"` / `"TopMargin"`.
    #[serde(default)]
    pub baseline_grid_relative_to: Option<String>,
    /// `BaselineColor` — grid-line colour ref / named colour.
    #[serde(default)]
    pub baseline_grid_color: Option<String>,
    /// v69 — the document's own plugin metadata (`SetDocumentMetadata`
    /// entries, write order). PRESENT (possibly empty) from a v69 worker,
    /// absent from an older one, so a reader can tell "none" from "this
    /// engine has no document labels".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_metadata: Option<Vec<PluginMetadataEntry>>,
    /// v91 (engine ADR 1389) — the document's text defaults
    /// (`setTextDefaults`): what new text frames are set in.
    #[serde(default)]
    #[tsify(optional)]
    pub text_defaults: TextDefaults,
}

/// v91 (engine ADR 1389) — the document's text defaults, kept in the
/// document (`paged_mutate::text_defaults`).
pub use paged_mutate::text_defaults::TextDefaults;

/// SDK Phase 3 — one swatch's identity + display name + kind.
/// Surfaced by `CanvasModel::swatches()` and the `paged.swatches()`
/// host fn so collection-backed panels (Swatches, the color picker
/// dropdown, the Character/Stroke fill-color enum-select) can
/// enumerate the document's colour palette without re-parsing the
/// graphic resource.
///
/// `kind` is the IDML colour-model discriminant — `"process"` for
/// CMYK/RGB/Lab process colours, `"spot"` for named-ink swatches
/// (PANTONE etc.), `"mixedInk"` / `"mixedInkGroup"` for those
/// composites, and the literal labels `"none"` / `"paper"` /
/// `"black"` / `"registration"` for the four special swatches
/// IDML treats as built-ins. Renderers use this to badge the
/// swatch grid.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SwatchSummary {
    pub self_id: String,
    pub name: String,
    pub kind: String,
    /// §21 advanced prepress — the swatch's total area coverage in
    /// percent: how much ink every press plate lays down for it,
    /// summed. A process CMYK swatch sums its four channels (a 60/40/
    /// 40/100 rich black is 240%); a spot swatch is ONE plate, so it
    /// contributes its own tint (100% PANTONE 286 C is 100%, not the
    /// 175% its CMYK alternate would sum to).
    ///
    /// `None` — not `0.0` — when the swatch has no ink decomposition:
    /// RGB, Lab, mixed-ink and unknown swatches separate at the RIP,
    /// not here. The distinction is load-bearing; a UI must show a
    /// blank, never a zero.
    ///
    /// This is the EXACT reading, computed from the palette with no
    /// render involved, so it is resolution-free and catches an
    /// over-limit colour wherever it is used — including in hairlines
    /// that the rendered per-page coverage under-samples. Additive
    /// read-only field; no protocol bump on its own.
    #[serde(default)]
    pub total_area_coverage_pct: Option<f32>,
    /// Engine ADR 1057 — the colour space the swatch is written in
    /// (`"rgb"`, `"cmyk"`, `"lab"`, `"gray"`, `"unknown"`; absent on a pattern
    /// swatch). With `kind` it tells a host whether the swatch can follow a
    /// theme slot (process RGB and CMYK can, a spot swatch never does).
    /// Additive read-only field.
    #[serde(default)]
    pub space: Option<String>,
}

/// §21 advanced prepress — one ink plate's coverage on one page.
///
/// `area_pct` is the share of the WHOLE page this plate puts any ink
/// on — the "does this plate earn its pass on press" number.
/// `max_tint_pct` / `mean_tint_pct` describe how heavily, over the
/// inked pixels only.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlateCoverageSummary {
    /// `"cyan"` / `"magenta"` / `"yellow"` / `"black"` for the process
    /// inks; the spot swatch's `Color/<id>` for a named ink — the same
    /// id `InkSummary::spot_id` uses, so the Ink Manager and this
    /// surface address the same ink.
    pub ink_id: String,
    /// Display name: `"Cyan"` … `"Black"`, or the spot swatch's
    /// palette name (falling back to its id).
    pub name: String,
    pub is_spot: bool,
    pub area_pct: f32,
    pub max_tint_pct: f32,
    pub mean_tint_pct: f32,
}

/// §21 advanced prepress — one page's ink-coverage reading, produced
/// by rasterising the page and reading the CPU rasterizer's per-ink
/// plane state.
///
/// # Read `separated_pct` before quoting any other number
///
/// The raster lane only decomposes a pixel into inks when the draw
/// that made it carried a CMYK or spot swatch. Placed images, RGB and
/// Lab swatches, gradients, and anything inside a blend group carry no
/// ink decomposition — those pixels are **unknown**, not blank, and
/// every statistic below excludes them. `separatedPct` is how much of
/// the page was actually measured. A `maxTacPct` of 340 over a
/// `separatedPct` of 4 is a statement about 4% of the page.
///
/// Nothing here estimates the unknown pixels. The renderer's RGB→CMYK
/// map is 100%-GCR (a rich black inverts to K-only / 100% TAC where a
/// real coated profile gives ~300%), so folding it in would make the
/// headline figure confidently wrong exactly where operators check it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkCoverageSummary {
    pub page_id: PageId,
    pub page_index: u32,
    /// Whether the page has an ink lane. Always `true` since engine
    /// ADR 1380: a CMYK or spot swatch keeps its inks with or without a
    /// CMYK working profile, so the figures below are the document's
    /// numbers. An engine before it answered `false` without a profile,
    /// every figure then structurally zero, which a surface must not
    /// render as a page of RGB artwork.
    pub separation_available: bool,
    /// Sampling resolution of the analysis render, in dpi. An area
    /// measurement is dpi-independent for solid tints; anti-aliased
    /// edges dilute their ink with the paper they partly cover, so
    /// sub-pixel hairlines under-report. Check hairline rich blacks
    /// against `SwatchSummary::totalAreaCoveragePct`, which is exact.
    pub analysis_dpi: f32,
    /// The total-area-coverage limit `overLimitPixels` was counted
    /// against, in percent.
    pub limit_pct: f32,
    pub total_pixels: u32,
    pub separated_pixels: u32,
    /// `separatedPixels / totalPixels`, 0..=100. The honesty
    /// denominator — see the type docs.
    pub separated_pct: f32,
    pub max_tac_pct: f32,
    pub mean_tac_pct: f32,
    pub over_limit_pixels: u32,
    /// Share of the SEPARATED pixels over the limit, 0..=100.
    pub over_limit_pct: f32,
    /// Four process plates always, then one per spot ink used on the
    /// page. A blank process plate still appears — "Cyan: 0%" is
    /// itself a reading.
    pub plates: Vec<PlateCoverageSummary>,
    /// 81 counts over the separated pixels, bucket `i` covering
    /// `[i·10%, (i+1)·10%)` of total area coverage (so 0–800%, which
    /// leaves room for spot plates above the 400% process ceiling).
    /// Lets a panel re-threshold the ink limit with a slider and no
    /// re-render.
    pub histogram: Vec<u32>,
}

/// SDK Phase 3 — one paragraph style's identity + display name +
/// based-on link. Surfaced by `CanvasModel::paragraph_styles()`
/// (and `paged.paragraphStyles()`) so collection-backed Style
/// panels can render the hierarchy without re-parsing styles.xml.
/// The `based_on` field is the parent style's `selfId` (the cascade
/// root); `None` means this is a top-level style.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphStyleSummary {
    pub self_id: String,
    pub name: String,
    pub based_on: Option<String>,
    /// styles.next-style (W1.22) — the style's `NextStyle` reference
    /// (the style applied to the following paragraph when the user
    /// presses Enter at this paragraph's end). `None` ⇒ no chain
    /// declared. Additive `#[serde(default)]` field — the editor
    /// reads it to implement the typing-time next-style flow; the
    /// renderer never acts on it. No protocol bump on its own.
    #[serde(default)]
    pub next_style: Option<String>,
    /// Engine ADR 1057 — the theme font set the style follows, `"major"`
    /// (headings) or `"minor"` (body); `None` when its face is its own.
    /// Additive read-only field (set by `setStyleThemeFont`).
    #[serde(default)]
    pub font_ref: Option<String>,
}

/// SDK Phase 3 — one character style's summary. Same shape as
/// `ParagraphStyleSummary`; separate type so a future SwatchPicker
/// composition can disambiguate styles in its options source.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CharacterStyleSummary {
    pub self_id: String,
    pub name: String,
    pub based_on: Option<String>,
    /// Engine ADR 1057 — the theme font set the style follows, `"major"`
    /// or `"minor"`; `None` when its face is its own.
    #[serde(default)]
    pub font_ref: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one spread summary. Backs
/// `documentCollection:spreads`. `pageCount` is the number of
/// `<Page>` children in the spread; `label` is what InDesign's Pages
/// panel shows for it, its pages' folios (`"3"`, `"2–3"`, see
/// [`PageSummary::name`]) — the spread's `Self` id (or filename) only
/// when it has no built page.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SpreadSummary {
    pub self_id: String,
    pub label: String,
    pub page_count: u32,
    /// W3.A0 — the spread's live `<Guide>` set, refreshed on every
    /// `collection("spreads")` request. `DocumentHandle.ruler_guides`
    /// is load-time-only (it doesn't pick up `InsertGuide` /
    /// `MoveGuide` / `DeleteGuide` mutations), so the editor re-queries
    /// this collection after an undo/redo to re-sync its overlay
    /// mirror. Empty for spreads with no guides.
    #[serde(default)]
    pub guides: Vec<GuideSummary>,
    /// WP2.7 — the spread's pages, by id, in spread order (left to
    /// right): the `PageSummary.self_id`s whose `spread_id` names this
    /// spread. Additive; older workers omit it.
    #[serde(default)]
    pub page_ids: Vec<String>,
    /// WP2.7 — the spread's top-level page items (a group stands for its
    /// members) in paint order, each with the page it sits on by the
    /// rule `elementGeometry` applies: the page that holds the centre of
    /// the item's transformed box, `None` on the pasteboard. Additive;
    /// older workers omit it.
    #[serde(default)]
    pub members: Vec<SpreadMemberSummary>,
}

/// WP2.7 — one top-level page item of a spread and the page it sits on
/// (`None`: the pasteboard). Carried on [`SpreadSummary::members`].
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SpreadMemberSummary {
    pub id: crate::element_selection::ElementId,
    #[serde(default)]
    pub page_id: Option<String>,
}

/// WP2.7 — the edge of a page its binding (the spine) runs along, the
/// renderer's rule: a page whose centre lies left of the spread's
/// spine (spread x = 0) is a verso, bound on its right; every other
/// page (a recto, a page alone in its spread, a non-facing page centred
/// on the spine) is bound on its left.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Tsify, PartialEq, Eq)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum BindingEdgeWire {
    Left,
    Right,
}

/// W3.A0 — one live ruler guide on a spread, carried inline on
/// [`SpreadSummary`]. `id` is the positional id the guide-CRUD
/// mutations mint (`"Guide/<spreadSelf>/<index>"`), so the editor can
/// address a `MoveGuide` / `DeleteGuide` at it without a second
/// round-trip. `position` is the page-local coordinate on the
/// perpendicular axis (x for `Vertical`, y for `Horizontal`).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GuideSummary {
    /// Positional id — `"Guide/<spreadSelf>/<index>"`. Matches the id
    /// `Operation::InsertGuide` mints (see `apply::guide_id_for`).
    pub id: String,
    /// `"vertical"` (snaps on x) or `"horizontal"` (snaps on y).
    pub orientation: crate::model::GuideOrientationWire,
    /// Page-local coordinate on the perpendicular axis (pt).
    pub position: f32,
    /// Zero-based index into the spread's pages (IDML's `PageIndex`).
    pub page_index: u32,
}

/// SDK Phase 5 (v1 sweep) — one page summary. Backs
/// `documentCollection:pages`. Mirrors `DocumentHandle.page_ids` plus
/// `page_sizes_pt` so a Pages-as-collection panel can render a
/// thumbnail/label list. The Navigator (existing legacy panel)
/// uses the same data through a different surface.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PageSummary {
    /// Stable id (matches `PageId` everywhere else).
    pub self_id: String,
    /// 1-based index — what the user types in "Go to page #".
    pub index: u32,
    /// The page's name as InDesign gives it: its folio, the label a
    /// page-number marker on it prints (`"3"`, `"iv"`, `"A-2"`) — the
    /// baked `Name` of a page InDesign wrote, else the number the section
    /// rules give it where it stands. Never the page's id. Additive.
    #[serde(default)]
    pub name: String,
    /// `[width, height]` in points.
    pub size_pt: [f32; 2],
    /// panels.md gap 10 — page margins in pt (from the page's
    /// `<MarginPreference>`). All four default to 0 when the page
    /// declared no margins. The editor's margin-box overlay insets
    /// the page rect by these.
    #[serde(default)]
    pub margin_top_pt: f32,
    #[serde(default)]
    pub margin_left_pt: f32,
    #[serde(default)]
    pub margin_bottom_pt: f32,
    #[serde(default)]
    pub margin_right_pt: f32,
    /// panels.md gap 10 — column grid inside the margin box.
    /// `column_count` defaults to 1, `column_gutter_pt` to 0.
    #[serde(default)]
    pub column_count: u32,
    #[serde(default)]
    pub column_gutter_pt: f32,
    /// panels.md gap 10 — document bleed in pt (top, left, bottom,
    /// right), from `<DocumentPreference>`. Document-level (the same
    /// values on every page); carried per-page so the overlay can
    /// draw the bleed box without a second round-trip. All 0 when the
    /// document declares no bleed.
    #[serde(default)]
    pub bleed_top_pt: f32,
    #[serde(default)]
    pub bleed_left_pt: f32,
    #[serde(default)]
    pub bleed_bottom_pt: f32,
    #[serde(default)]
    pub bleed_right_pt: f32,
    /// v70 — the page's own `x-paged:` plugin-metadata entries
    /// (`SetPageMetadata`): a slide's notes, transition, hidden flag. Empty
    /// when it has none.
    #[serde(default)]
    pub plugin_metadata: Vec<PluginMetadataEntry>,
    /// v0.71.13 — the page's origin (its top-left) in its spread's
    /// coordinates, `[x, y]`: the same value `ElementGeometryItem.page_origin`
    /// carries for an item on this page. Page 2 of a two-page spread whose
    /// first page starts at the spread's origin sits at `[width of page 1,
    /// 0]`. Older workers omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_origin: Option<[f32; 2]>,
    /// v0.71.13 — the spread the page belongs to: `SpreadSummary.self_id` and
    /// `ElementGeometryItem.spread_id` name the same spread. Older workers
    /// omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spread_id: Option<String>,
    /// WP2.7 — the page's position in its spread, 0-based, left to right
    /// (`SpreadSummary.page_ids[index_in_spread]` is this page). Older
    /// workers omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index_in_spread: Option<u32>,
    /// WP2.7 — the edge the spine runs along ([`BindingEdgeWire`]):
    /// `right` on a verso, `left` on a recto and on a single page. Older
    /// workers omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binding_edge: Option<BindingEdgeWire>,
    /// WP2.7 — the margins on the spine side (inside) and away from it
    /// (outside), pt: `margin_left_pt` / `margin_right_pt` (the page's
    /// physical left and right) resolved through `binding_edge`. Inside
    /// is the left margin on a recto, the right one on a verso.
    #[serde(default)]
    pub margin_inside_pt: f32,
    #[serde(default)]
    pub margin_outside_pt: f32,
    /// Engine ADR 1022 — the master the page shows (`Page@AppliedMaster`), as
    /// the build applied it: a generated page's, and a Word section's
    /// first / odd / even choice. Where a header or footer on the page is
    /// edited: in that master's frames. `None`: no master. Older workers
    /// omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub applied_master: Option<String>,
    /// v77 (engine ADR 1011) — the page's top-left on the canvas (its
    /// artboard position), `[x, y]` pt: where it was placed, else its
    /// slot in the default vertical stack. `DocumentHandle.pageOriginsPt`
    /// carries the same values. Older workers omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canvas_origin_pt: Option<[f32; 2]>,
    /// v77 (engine ADR 1011) — whether the page was placed on the canvas
    /// (`placePage`); `false` when it sits in its default slot. Additive.
    #[serde(default)]
    pub canvas_placed: bool,
    /// v77 (engine ADR 1011) — the page's `GeometricBounds` in its own
    /// coordinates, `[top, left, bottom, right]` pt: what `resizePage`
    /// writes, so a host resizing an artboard from any edge moves the
    /// edges it means. Absent for a generated page and from older workers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds_pt: Option<[f32; 4]>,
    /// v78 rider (engine ADR 1026) — the master items the page hides
    /// (`Page@OverrideList`): those it holds its own copies of, or does not
    /// show. Empty when none; older workers omit it.
    #[serde(default)]
    pub override_list: Vec<String>,
}

/// panels.md gaps 9/10/19 — one `<Section>` definition. Backs
/// `documentCollection:sections`. The Pages panel groups page
/// thumbnails by section and labels each group with its prefix +
/// numbering style; `start_page_index` + `page_count` let it draw
/// the section bands. `page_count` is computed by walking the body
/// pages between this section's start and the next section's start
/// (or the document end).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SectionSummary {
    /// IDML `Self` id of the `<Section>`.
    pub self_id: String,
    /// `SectionPrefix` (e.g. `"A-"`); empty when the section has no
    /// prefix or doesn't include it in labels.
    pub prefix: String,
    /// Page-number style — `"arabic"` / `"upperRoman"` /
    /// `"lowerRoman"` / `"upperAlpha"` / `"lowerAlpha"`. The label a
    /// panel renders next to the section band.
    pub label_style: String,
    /// 0-based flat body-page index where this section begins (the
    /// page whose `Self` matches `PageStart`). `None` when the
    /// section's start page can't be located in the built document.
    #[serde(default)]
    pub start_page_index: Option<u32>,
    /// Number of body pages this section spans (up to the next
    /// section's start, or the document end).
    pub page_count: u32,
}

/// SDK Phase 5 (v1 sweep) — one master-spread summary. Backs
/// `documentCollection:masterPages`. Documents typically ship 1–3
/// master spreads (A-Master, B-Master, …) that pages reference
/// via `AppliedMaster`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MasterPageSummary {
    pub self_id: String,
    pub label: String,
    pub page_count: u32,
    /// v78 rider (engine ADR 1026) — the master's pages: each page's id,
    /// size, the master it is based on (its `AppliedMaster`), its override
    /// list and its plugin metadata. Older workers omit it.
    #[serde(default)]
    pub pages: Vec<MasterPageEntry>,
    /// v78 rider (engine ADR 1026) — the master's items as scene-tree rows,
    /// in stacking order, with their plugin metadata: what `tree` gives
    /// for a page. Older workers omit it.
    #[serde(default)]
    pub items: Vec<SceneTreeNode>,
}

/// v78 rider (engine ADR 1026) — one page of a master spread.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MasterPageEntry {
    pub self_id: String,
    /// `[width, height]` in points.
    pub size_pt: [f32; 2],
    /// The master this master is based on (the page's `AppliedMaster`).
    #[serde(default)]
    pub applied_master: Option<String>,
    /// The items of the masters below it that this master hides.
    #[serde(default)]
    pub override_list: Vec<String>,
    /// The page's `x-paged:` plugin metadata (a layout's name, type and
    /// preserve flag in a deck).
    #[serde(default)]
    pub plugin_metadata: Vec<PluginMetadataEntry>,
}

/// SDK Phase 5 (v1 sweep) — one cell-style summary. Backs
/// `documentCollection:cellStyles`. Apply-an-entity via
/// `AppliedCellStyle` is wire-shape-only (UnsupportedProperty
/// until the Table NodeId surface lands); the panel can still
/// list defined styles today.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CellStyleSummary {
    pub self_id: String,
    pub name: String,
    pub based_on: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one table-style summary. Backs
/// `documentCollection:tableStyles`. Same shape + apply-an-entity
/// pattern as `CellStyleSummary`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TableStyleSummary {
    pub self_id: String,
    pub name: String,
    pub based_on: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one font family/style entry derived
/// from the document's content. The parse layer doesn't carry a
/// font registry — fonts are referenced from runs + paragraph
/// styles. The accessor walks them and dedups; the result is the
/// set of typefaces *used* by the document.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontSummary {
    /// Family name (`"Open Sans"`, `"Helvetica Neue"`, …). Used as
    /// the row react-key.
    pub family: String,
    /// Number of runs/styles that reference this family. Surfaces
    /// "this font is used N times" without a full audit pass.
    pub reference_count: u32,
    /// panels.md gap 4 — `true` when the family can't be resolved to
    /// face bytes by the worker's font registry (`BytesResolver`),
    /// so the renderer substituted a fallback. The Fonts/Preflight
    /// panel flags these in red. `false` means at least one style of
    /// the family resolved.
    ///
    /// `embedded` is intentionally omitted: IDML packages reference
    /// fonts by name (the `Fonts/Font_*.xml` resource carries no face
    /// bytes), so the engine can't honestly say whether a font is
    /// "embedded" — only whether it's installed/registered. Surfacing
    /// a fabricated `embedded` flag would mislead the panel.
    #[serde(default)]
    pub is_missing: bool,
    /// W1.23 — the distinct style strings observed for this family,
    /// sorted. Populated from the document's own `FontStyle` strings
    /// (character runs + paragraph/character style defaults) unioned
    /// with the styles registered for the family via `RegisterFont`.
    /// The glyphs / fonts panel renders these as the per-family style
    /// list. Additive field (rides v35) — `#[serde(default)]` keeps the
    /// wire backward-compatible, so an older consumer that doesn't know
    /// the field reads an empty list.
    #[serde(default)]
    pub styles: Vec<String>,
    /// v91 (engine ADR 1389) — each face the text asks of the family (its
    /// style, `None` for unstyled runs) and the face that sets it: the
    /// family's own, or, for a missing family, the fallback face's family
    /// and style.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[tsify(optional)]
    pub faces: Vec<FontFaceResolution>,
}

/// v91 (engine ADR 1389) — a face the text asks for and the face that sets
/// it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontFaceResolution {
    /// The style the runs ask for (`Bold`, `Italic`, …); `None` unstyled.
    pub requested_style: Option<String>,
    /// The family and style of the face that sets them; `None` when no
    /// face does (no fallback face either) or its name cannot be read.
    pub resolved_family: Option<String>,
    pub resolved_style: Option<String>,
    /// The face is not the family's own: a substitute sets the text.
    pub substituted: bool,
    /// Runs set in this face.
    pub runs: u32,
}

/// v91 (engine ADR 1389) — a missing face, as a load reports it: the family
/// and style the text asks for, the face that sets it instead, and how
/// many runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FontAlert {
    pub family: String,
    pub requested_style: Option<String>,
    pub resolved_family: Option<String>,
    pub resolved_style: Option<String>,
    pub runs: u32,
}

/// SDK Phase 5 (v1 sweep) — resolved colour readout for a single
/// swatch. The Color panel uses this to surface "what does this
/// swatch actually look like" — CMYK percentages for spot / CMYK
/// process inks, and an RGB hex string for the display fallback
/// the renderer paints with. Editor sliders are v2.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ColorPreview {
    pub self_id: String,
    pub name: String,
    /// IDML colour model — `"process"` / `"spot"` / `"mixedInk"`
    /// / `"none"` / `"paper"` / `"black"` / `"registration"`.
    pub model: String,
    /// CMYK percent values (0..=100). `None` for non-CMYK swatches
    /// (e.g. RGB / Lab process colours; spots whose alternate
    /// isn't CMYK).
    pub cmyk: Option<[f32; 4]>,
    /// Display RGB as `#rrggbb`. Always present (the renderer
    /// computes a fallback RGB for every swatch).
    pub rgb_hex: String,
    /// Concept 2 — out-of-gamut against the document's active CMYK
    /// working space (false when no working profile is configured).
    #[serde(default)]
    pub out_of_gamut: bool,
    /// Concept 2 — the RAW authored space + channels (IDML units),
    /// so the swatch editor seeds losslessly (a Lab swatch edits in
    /// Lab, not via its display RGB).
    #[serde(default)]
    pub space: Option<String>,
    #[serde(default)]
    pub value: Option<Vec<f32>>,
}

/// Concept 2 — full gradient detail: the stop table the ramp
/// editor mutates and the chips render. Stops carry the swatch REF
/// (edits to a component swatch propagate, spot stops survive to
/// Separation at export) or, since engine ADR 1007, an inline colour,
/// plus a display-resolved hex for painting the ramp and the stop's
/// opacity.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientDetail {
    pub self_id: String,
    pub name: String,
    /// "linear" | "radial" | "conic" | "unknown".
    pub kind: String,
    pub stops: Vec<GradientStopWire>,
}

/// Concept 2 — one resolved gradient stop.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientStopWire {
    /// `Color/<id>` reference — the model identity.
    pub stop_color_ref: String,
    /// Display-resolved `#rrggbb` via the active CMM (ramp render).
    pub resolved_rgb_hex: String,
    /// 0..=100 position along the ramp.
    pub location_pct: f32,
    /// 0..=100 blend midpoint toward the NEXT stop; `None` = 50.
    pub midpoint_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's opacity, 0..=100; `None` = 100.
    #[serde(default)]
    pub opacity_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's own colour, when it names no
    /// swatch (`stop_color_ref` is then `""`).
    #[serde(default)]
    pub color: Option<paged_mutate::StopColorSpec>,
}

/// Concept 2 — one ink row for the Ink Manager: a spot swatch's
/// identity + its OUTPUT-TIME settings. Converting to process or
/// aliasing never edits the swatch itself (AC-8) — these are
/// separations decisions consumed by Concept 3's export encoding
/// (and, for `useStandardLabForSpots`, by the preview resolver).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InkSummary {
    /// The spot swatch's `Color/<id>`.
    pub spot_id: String,
    /// The ink/colourant name (the swatch name — for spots this IS
    /// the colourant identity).
    pub name: String,
    pub convert_to_process: bool,
    /// Output as another ink's plate (`Color/<id>` of the alias
    /// target). `None` = own plate.
    pub alias_to: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<Article>` summary. Backs
/// `documentCollection:articles`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ArticleSummary {
    pub self_id: String,
    pub name: String,
    pub members: Vec<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<Hyperlink>` summary. Backs
/// `documentCollection:hyperlinks`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HyperlinkSummary {
    pub self_id: String,
    pub name: String,
    pub source: String,
    pub destination: String,
    /// v70 — where the destination goes: a URL, or a page (its `Self`
    /// id). Both absent for a text-anchor destination.
    #[serde(default)]
    pub destination_url: Option<String>,
    #[serde(default)]
    pub destination_page: Option<String>,
    /// v78 rider (engine ADR 1026) — the page item the link starts from,
    /// when its source is an item (`insertItemHyperlink`) rather than text.
    #[serde(default)]
    pub source_item: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<Bookmark>` summary. Backs
/// `documentCollection:bookmarks`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkSummary {
    pub self_id: String,
    pub name: String,
    pub destination: String,
    /// The page a page destination goes to (its `Self` id), so a panel
    /// can say "Page 3" rather than the destination's id. Absent for a
    /// text-anchor or URL destination. Additive.
    #[serde(default)]
    pub destination_page: Option<String>,
    /// The bookmark it stands under (ADR 173); `None` at the top level.
    /// The collection lists the bookmarks in document order, a parent
    /// before its children.
    pub parent: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<CrossReferenceSource>` summary.
/// Backs `documentCollection:crossReferences`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CrossReferenceSummary {
    pub self_id: String,
    pub name: String,
    pub format: String,
    /// The format's own name ("Page Number"), so a panel never shows the
    /// format's id. Absent when the format is unnamed or not found.
    /// Additive.
    #[serde(default)]
    pub format_name: Option<String>,
    pub destination: String,
}

/// SDK Phase 5 (v1 sweep) — one `<Topic>` summary. Backs
/// `documentCollection:indexTopics`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct IndexTopicSummary {
    pub self_id: String,
    pub name: String,
    pub sort_order: String,
}

/// v0.71.13 (ADR 163) — one footnote. Backs `documentCollection:footnotes`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FootnoteSummary {
    /// The note's `Self` id (`DeleteFootnote.footnoteId`).
    pub self_id: String,
    pub story_id: String,
    /// The story char offset (contiguous) of its reference.
    pub offset: u32,
    /// What its reference prints (`[3]`, `iv`, …), once laid out.
    pub label: Option<String>,
    /// The page its note is set on, once laid out.
    pub page_index: Option<u32>,
    /// The note's text, without its number and separator.
    pub text: String,
}

/// ADR 174 — one endnote. Backs `documentCollection:endnotes`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct EndnoteSummary {
    /// The `<Endnote>` `Self` id (`DeleteEndnote.endnoteId`).
    pub id: String,
    pub story_id: String,
    /// The story char offset (contiguous) of its reference.
    pub offset: u32,
    /// Its `<EndnoteRange>` in the endnote story.
    pub range_id: Option<String>,
    /// What its reference prints (`3`, `iv`, …).
    pub label: Option<String>,
    /// Its text, without its number and separator.
    pub text: String,
}

/// D-02 — one XML element of the document's structure. Backs
/// `documentCollection:xmlElements`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct XmlElementSummary {
    pub self_id: String,
    /// The tag's name (`Article`).
    pub tag: String,
    /// 0 for the root.
    pub depth: u32,
    /// The story or page item it tags, when it tags one.
    pub content: Option<String>,
    /// The story its text range stands in, when it tags a range.
    pub story_id: Option<String>,
    pub attributes: Vec<(String, String)>,
    /// v76 — where its range stands, `[start, end)` in story characters,
    /// when it tags a range.
    pub range: Option<[u32; 2]>,
}

/// ADR 172 — one editorial note. Backs `documentCollection:notes`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    /// The note's id (`EditNote.noteId` and the rest).
    pub id: String,
    pub story_id: String,
    /// The story char offset (contiguous) of its place.
    pub offset: u32,
    /// Its text, paragraphs separated by U+000D.
    pub text: String,
    pub user_name: Option<String>,
    pub creation_date: Option<String>,
    pub modification_date: Option<String>,
    pub collapsed: bool,
}

/// D-01 — one tracked change. Backs `documentCollection:trackedChanges`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TrackedChangeSummary {
    pub story_id: String,
    /// The story char offset (contiguous) of its place.
    pub offset: u32,
    /// `InsertedText`, `DeletedText` or `MovedText`.
    pub change_type: String,
    pub user_name: Option<String>,
    pub date: Option<String>,
    /// The text it inserted or deleted, paragraphs separated by U+000D.
    pub text: String,
    /// Engine ADR 1040 — the change's id (absent for an InDesign deletion,
    /// which is addressed by its offset). Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Engine ADR 1040 — `insert`, `delete`, `format`, `paraProps`,
    /// `insertMark` or `deleteMark`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Engine ADR 1040 — the story char offset past the change's last
    /// character (`offset` is its first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<u32>,
    /// Engine ADR 1040 — the paragraph a paragraph or mark change is on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph: Option<u32>,
}

/// Engine ADR 1020 — one comment. Backs `documentCollection:comments`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CommentSummary {
    pub id: String,
    pub story_id: String,
    /// The thread's root, for a reply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// The story char range the thread covers (a root's; a reply reports
    /// its root's). Absent when the commented text is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<u32>,
    /// The commented text.
    pub anchor_text: String,
    /// The comment's text, paragraphs separated by `\n`.
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initials: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    pub resolved: bool,
    /// Engine ADR 1055 — the thread this comment belongs to, when the thread
    /// is not on a text range (then `storyId` is empty and `anchor` says
    /// what it is attached to).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<paged_mutate::operation::CommentAnchorSpec>,
    /// `"comment"` or `"note"` (document threads).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_kind: Option<String>,
    /// The author's id in the people list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub person: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified: Option<String>,
    /// True while the thread's anchor target is gone and the thread waits to
    /// be re-anchored or deleted.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub orphaned: bool,
    /// What the format this comment was read from wrote for it (engine ADR
    /// 1055), when it kept one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<paged_mutate::SourceBlobSpec>,
    /// The page a document thread is on and the point of it on that page
    /// (points from the page's top-left), resolved from the anchor: a page
    /// point as given, an item at its top-left (or the anchor's own point in
    /// the item), a page id used as an address at the page's origin.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<[f64; 2]>,
}

/// Engine ADR 1040 — a tracked change as the content read names it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ChangeContent {
    pub id: String,
    /// `insert`, `delete`, `format` or `paraProps`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
}

/// Engine ADR 1040 — a run's tracked formatting change: the change and the
/// run's formatting before it (`before.text` is empty).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FormatChangeContent {
    pub change: ChangeContent,
    pub before: Box<RunContent>,
}

/// Engine ADR 1040 — a paragraph's tracked formatting change: the change
/// and the paragraph style it had before.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PropsChangeContent {
    pub change: ChangeContent,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_paragraph_style: Option<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<ConditionSet>` definition. Backs
/// `documentCollection:conditionSets` per §5.1. Each entry is a
/// named grouping of Condition self_ids; the editor's Conditions
/// panel can use this to toggle a set as a unit (v2 affordance).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ConditionSetSummary {
    pub self_id: String,
    pub name: String,
    /// Member Condition self_ids the set wraps.
    pub conditions: Vec<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<ColorGroup>` definition. Backs
/// `documentCollection:colorGroups` per §5.1. A user-defined
/// grouping of `Color` self_ids the document organises its
/// palette into.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ColorGroupSummary {
    pub self_id: String,
    pub name: String,
    /// Member color/swatch self_ids the group wraps.
    pub members: Vec<String>,
}

/// SDK Phase 5 (v1 sweep) — one `<Condition>` definition. Backs
/// `documentCollection:conditions` per `panel-catalog-and-sdk-
/// extension.md` §5.1. The Conditions panel renders this for
/// inspection; per-condition visibility toggling requires a new
/// `Operation::SetConditionVisible` that v1 doesn't ship yet.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ConditionSummary {
    pub self_id: String,
    pub name: String,
    /// Default `true` when the IDML doesn't specify (`Visible`
    /// attribute is optional).
    pub visible: bool,
    /// `"Underline"` / `"Highlight"` / `"None"` (or empty).
    pub indicator_method: String,
}

/// W1.22 (engine gap 22) — one `<NumberingList>` resource. Backs
/// `documentCollection:numberingLists`. The editor's list-definitions
/// surface renders this; `continue_across_stories` is the flag that
/// drives cross-story numbering continuity in the renderer.
/// Engine ADR 1039 — one symbol definition, as the `symbols` collection
/// lists it.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SymbolSummary {
    /// The id the symbol ops take (`Symbol/u1`).
    pub id: String,
    pub name: String,
    /// Bumped by every redefinition of its artwork.
    pub revision: u64,
    /// The artwork's box in symbol space, `[top, left, bottom, right]`
    /// pt (the registration point is the origin).
    pub bounds: [f32; 4],
    /// Its 9-slice guides, `[left, top, right, bottom]`, when set.
    #[serde(default)]
    pub nine_slice: Option<[f32; 4]>,
    /// How many page items the artwork holds (roots).
    pub item_count: u32,
    /// The instances on the document's spreads, as `instance:<id>`.
    pub instances: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NumberingListSummary {
    pub self_id: String,
    pub name: String,
    /// `ContinueNumbersAcrossStories`. Default `false` when the IDML
    /// doesn't specify.
    pub continue_across_stories: bool,
    /// `ContinueNumbersAcrossDocuments` (round-trip only). Default
    /// `false`.
    pub continue_across_documents: bool,
}

/// SDK Phase 5 (v1 sweep) — one placed-image link summary. Backs
/// `documentCollection:links` per `panel-catalog-and-sdk-extension.md`
/// §5.1. Each entry is a `(frame, image_link)` pair derived from
/// the parse layer's `Rectangle::image_link` / `Oval::image_link` /
/// `Polygon::image_link` fields. The Links panel renders this list
/// for inspection; the per-link "relocate" / "update" actions land
/// when those Operations ship.
///
/// `host_kind` lets a future panel disambiguate "this link sits on
/// a Rectangle vs. an Oval". `host_self_id` is the host frame's
/// IDML `Self` id; the panel uses it as the row react-key.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LinkSummary {
    pub host_self_id: String,
    pub host_kind: String,
    pub uri: String,
    /// panels.md gap 2 — `"ok"` when the build resolved + decoded the
    /// link, `"missing"` when the link resolved to nothing and the
    /// renderer drew the grey missing-image placeholder
    /// (`ImageLinkMissing`), `"undecoded"` when the link resolved but no
    /// decoder reads its bytes (`ImageDecodeFailed` — an EPS; the frame
    /// paints its own fill, engine ADR 207). Derived from the build's
    /// render diagnostics, so it reflects the SAME resolution outcome
    /// the rendered page shows.
    #[serde(default)]
    pub status: String,
    /// panels.md gap 3 — placed-image colour space (`"CMYK"` /
    /// `"RGB"` / `"Gray"` / `"LAB"`), from the `<Image Space>`
    /// attribute InDesign baked at export. `None` when the IDML
    /// omits it (synthetic fixtures, vector placements).
    #[serde(default)]
    pub colorspace: Option<String>,
    /// panels.md gap 3 — effective ppi at print size (native ppi ÷
    /// placement scale), from the `<Image EffectivePpi>` attribute.
    /// The number a preflight resolution check compares against a
    /// 300-ppi floor. `None` when the IDML omits it.
    #[serde(default)]
    pub effective_ppi: Option<f32>,
    /// C-27 — the placed image's OWN `<Image ItemTransform>`: how the
    /// pixels sit inside the frame. `elementGeometry` reports the frame
    /// and nothing reported this, so a plugin deriving geometry from the
    /// pixels (Image Trace today; any measure or annotate tool later)
    /// had to assume the image fills the frame — and quietly mis-placed
    /// its output on every cropped or fitted placement.
    ///
    /// Row-major `[a, b, c, d, tx, ty]`, mapping the image's natural
    /// pixel rect `(0, 0, width, height)` into the frame's INNER
    /// coordinate space — the same matrix the renderer composes with
    /// the frame's own transform. Compose it the same way and generated
    /// geometry lands where the pixels do.
    ///
    /// `None` for synthetic IDMLs that omit the inner transform, which
    /// is the case the renderer handles by stretching the image to the
    /// frame bounds; a consumer seeing `None` may assume that fill.
    #[serde(default)]
    pub image_transform: Option<[f32; 6]>,
    /// The picture's bytes live in the document (InDesign's "Embedded"):
    /// placed from bytes, pixel-edited, or relinked to a picked file. With
    /// no link source of its own the entry's `uri` is `inline:<host id>`
    /// (engine ADR 1313; UX audit F-43).
    #[serde(default)]
    pub embedded: bool,
}

/// SDK Phase 5 (v1 sweep) — one object style's summary. Backs
/// `documentCollection:objectStyles` per `panel-catalog-and-sdk-
/// extension.md` §5.1; consumed by the Object Styles panel via
/// the `collection-select` primitive to drive an
/// `appliedObjectStyle` write on the selected frame.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ObjectStyleSummary {
    pub self_id: String,
    pub name: String,
    pub based_on: Option<String>,
}

/// SDK Phase 3 — one gradient swatch's summary. `kind` is the
/// IDML `Type` attribute — `"linear"` / `"radial"` — so a picker
/// composition can icon-badge linear vs radial.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientSummary {
    pub self_id: String,
    pub name: String,
    pub kind: String,
}

/// Where a story's flow overran its frame chain — the first-class overset
/// **continuation** the engine records (`paged_flow::Overset::Remains`, via
/// `RenderDiagnostics::overset_continuations()`). Lets the editor jump the
/// caret to the first clipped line / show "overset at ¶N line M" instead of
/// only a boolean overset badge. Addresses match the layout stream
/// (`paragraph` within the story's body flow, `line` within that paragraph).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct OversetAt {
    pub paragraph: u32,
    pub line: u32,
}

/// SDK Phase 3 — one story's identity + total character length.
/// Surfaced by `CanvasModel::stories()` and the `paged.stories()`
/// script host function so consumers can pick valid character
/// ranges (e.g. `[0, length)` is always a well-formed StoryRange).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StorySummary {
    /// IDML `Self` id (`Story/u123`).
    pub self_id: String,
    /// Total character count across every `CharacterRun.text` in
    /// every paragraph. The largest valid `StoryRange.end`.
    pub character_count: u32,
    /// Number of paragraphs. Useful for binding-renderer fallbacks
    /// that want to address "the whole story" without computing
    /// the character count.
    pub paragraph_count: u32,
    /// panels.md gap 1 — `true` when this story's text overflowed the
    /// last frame in its chain at build time (overset). Derived from
    /// the build's `OversetTextDropped` diagnostics; drives the
    /// Preflight panel + the red "+" overset badge on the frame.
    #[serde(default)]
    pub overset: bool,
    /// When `overset`, *where* the flow overran — the continuation cursor
    /// (`OversetAt`). `None` when the story fits. Additive/optional, so an
    /// older client that ignores it still reads the `overset` flag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overset_at: Option<OversetAt>,
    /// The table cells in this story whose text does not fit their row, each
    /// by its table and template row and column (data ADR 564). Empty when
    /// none does. Additive on 77 (governance rule 1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overset_cells: Vec<OversetCellAt>,
    /// v65 (thoughts ADR 026) — the story's grow rule, in the shape
    /// `Mutation::SetFlowGrowRule` takes (`grow` is always `true` here:
    /// a cleared rule reads as `None`). `None` = a fixed chain.
    #[serde(default)]
    pub grow_rule: Option<StoryGrowRule>,
}

/// One table cell whose text does not fit its row ([`StorySummary::overset_cells`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct OversetCellAt {
    /// The table's `Self`.
    pub table: String,
    pub row: u32,
    pub column: u32,
}

/// DOC-03 (v54) — a story's full CONTENT: its paragraphs, each with its runs'
/// text + applied styles + direct character overrides. Where `StorySummary` gives
/// counts, this gives the text and formatting a content plugin needs to read an
/// edited document back (e.g. paged.doc diffs it against its import baseline to
/// drive edited save-back). Surfaced by `CanvasModel::story_content()`; read via
/// `RequestStoryContent { story_id }` → `StoryContentResult`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StoryContent {
    /// IDML `Self` id (`Story/u123`).
    pub self_id: String,
    /// Paragraphs in body order.
    pub paragraphs: Vec<ParagraphContent>,
    /// Engine ADR 1022 — the story's named text anchors (Word's
    /// bookmarks), each at its paragraph and character offset in it. A
    /// content plugin writes them back as its own format's bookmarks.
    /// Additive on 77.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_anchors: Vec<TextAnchorContent>,
    /// Engine ADR 1020 — the story's comments (`storyId` is this story).
    /// Additive on 77.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub comments: Vec<CommentSummary>,
}

/// Engine ADR 1022 — one named text anchor of a story (a
/// `HyperlinkTextDestination` in its text).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextAnchorContent {
    pub self_id: String,
    pub name: String,
    /// Index of the paragraph it stands in.
    pub paragraph: u32,
    /// Its character offset in that paragraph.
    pub offset: u32,
}

/// DOC-03 — one paragraph's applied style + its runs.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphContent {
    /// The applied paragraph style id, if any (`w:pStyle` equivalent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_style: Option<String>,
    pub runs: Vec<RunContent>,
    /// Engine ADR 1022 — the table of contents style this paragraph is an
    /// entry of (`Paragraph.toc`), when it is one. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toc: Option<String>,
    /// Engine ADR 1040 — the paragraph mark's tracked insertion or
    /// deletion. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark_change: Option<ChangeContent>,
    /// Engine ADR 1040 — the paragraph's tracked formatting change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub props_change: Option<PropsChangeContent>,
    /// Engine ADR 1051 — the paragraph's own base direction (`ltr`, `rtl`,
    /// `auto`), when it sets one. Additive on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    /// Engine ADR 1045 (amendment 2026-11-02) — the pictures anchored in this
    /// paragraph (anchored frames that hold an image), in the order of their
    /// anchor characters, each with the placement of its image in the frame. A
    /// content plugin reads a crop back from it. Additive on 78.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<PictureContent>,
}

/// Engine ADR 1045 (amendment 2026-11-02) — one picture anchored in a
/// paragraph, as the content read gives it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PictureContent {
    /// The anchored frame's own id (the id `imageContentTransform` and the
    /// anchored-object paths address it by).
    pub frame_id: String,
    /// The character offset of its anchor in the paragraph (Unicode scalars,
    /// counted contiguously over the paragraph's runs).
    pub offset: u32,
    /// The inner image transform `[a, b, c, d, e, f]` of the frame
    /// (`imageContentTransform`), in the frame's own box; absent while the
    /// picture fills its frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<[f32; 6]>,
    /// Engine ADR 1037 (amendment 2026-11-11) — the picture's filter stack
    /// (`frameImageAdjustments`), always listed, so a save path tells a
    /// cleared stack from a host that does not read one.
    #[serde(default)]
    pub adjustments: Vec<paged_model::RasterOp>,
}

/// Engine ADR 1051 — a run's own script slots and direction, as the
/// property paths spell them. Each field absent = inherit.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RunScriptContent {
    /// `ltr` or `rtl`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub east_asian_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_point_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex_italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complex: Option<bool>,
    /// `default`, `eastAsia` or `cs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

/// DOC-03 — one run's text + its applied character style + its DIRECT character
/// overrides (each `None` = inherit). A run styled only through an applied style
/// carries just `character_style`; direct editor formatting shows in the override
/// fields. Field names mirror `paged_model::CharacterRun`.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RunContent {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strikethru: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capitalization: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_shift: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracking: Option<f32>,
    /// The text variable this run is an instance of (`TextVariable/<id>`),
    /// when it is one; the run's `text` is the variable's current value.
    /// Additive on 76 (governance rule 1): data ADR 564 finds every story a
    /// data field's text variable is in, a copy pasted by hand included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_variable: Option<String>,
    /// Engine ADR 1022 — the Word field this run is the result of (its
    /// instruction, `PAGEREF _Ref1 \h`), when it is one; the run's `text`
    /// is the field's result. Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field_code: Option<String>,
    /// Engine ADR 1040 — the tracked insertion or deletion this run is.
    /// Additive on 77.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<ChangeContent>,
    /// Engine ADR 1040 — the run's tracked formatting change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format_change: Option<FormatChangeContent>,
    /// Engine ADR 1020 — the comment threads whose range covers the run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub comments: Vec<String>,
    /// Engine ADR 1051 — the run's own script slots and direction, when it
    /// sets any. Additive on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script: Option<RunScriptContent>,
    /// Engine ADR 1052 — the content control this run is text of. Additive
    /// on 78.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control: Option<ContentControlContent>,
}

/// Engine ADR 1052 — a content control as the story read gives it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ContentControlContent {
    pub id: String,
    /// `plainText`, `richText`, `checkbox`, `dropDown`, `comboBox`, `date`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock: Option<String>,
    #[serde(default)]
    pub showing_placeholder: bool,
    /// A checkbox's state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    /// A drop-down's or combo box's items.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<ContentControlItem>,
    /// The chosen item's value, or a date's `YYYY-MM-DD`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    /// A date's Word picture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_format: Option<String>,
}

/// Engine ADR 1052 — one item of a drop-down or combo box.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ContentControlItem {
    pub display: String,
    pub value: String,
}

/// Inspector P1 — one node in the scene tree. Children are nested
/// (Spread → Page → Group? → frame leaf). `kind` is a short label
/// the panel renders ("Spread", "Page", "TextFrame", "Group", …).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SceneTreeNode {
    /// Element id when the node is selectable (frames, groups). For
    /// Spread / Page rows that don't address into the gesture spine,
    /// `None`.
    #[serde(default)]
    pub id: Option<crate::element_selection::ElementId>,
    pub kind: String,
    /// Human-readable label. For frames falls back to the kind + raw
    /// id; for pages uses the parsed `<Page Name>`.
    pub label: String,
    /// A group's members, bottom first. Engine ADR 1010: a container
    /// frame's pasted-in (B-18) children too, so every page item of the
    /// document is reachable from the tree.
    #[serde(default)]
    pub children: Vec<SceneTreeNode>,
    /// C-65 — the item's plugin metadata (its reserved-namespace
    /// `x-paged:` Label entries, the same rows `RequestElementProperties`
    /// reports as `pluginMetadata`), so one tree read answers what used to
    /// take one property read PER LEAF: paged.draw's link discovery cost
    /// 1 403 round trips on a 1 403-leaf document. PRESENT on every page
    /// ITEM row — empty when the item carries none — and omitted only for
    /// spread / page rows, so a reader can tell "this engine reports
    /// metadata here and there is none" from "this engine predates the
    /// field" (an older engine omits it everywhere). Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_metadata: Option<Vec<PluginMetadataEntry>>,
    /// Engine ADR 1010 — `true` on a CLIP GROUP's row: its last child
    /// (the top-most member) is the clipping path and paints nothing of
    /// its own. Absent everywhere else. Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub clip: Option<bool>,
}

/// C-65 — one plugin-metadata Label entry on a scene-tree node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PluginMetadataEntry {
    pub key: String,
    pub value: String,
}

/// Step 5 — `RequestPathAnchors` reply payload. `anchors.len()` may
/// be zero (e.g. a Rectangle with no `<PathGeometry>`); the overlay
/// treats that as "nothing to draw" without surfacing an error.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PathAnchorsResult {
    pub id: crate::element_selection::ElementId,
    /// C-23 — see [`ElementGeometryItem::page_id`]; same convention,
    /// same reason. Anchors are in the element's own space either way.
    #[serde(default)]
    pub page_id: Option<PageId>,
    /// C-23 — the owning spread; see [`ElementGeometryItem::spread_id`].
    #[serde(default)]
    pub spread_id: Option<String>,
    pub anchors: Vec<PathAnchorTriple>,
    /// Per-contour boundaries. Empty for the common single-contour
    /// case so callers can iterate a single subpath without special-
    /// casing the empty `subpath_starts` vector.
    pub subpath_starts: Vec<u32>,
    /// Parallel to `subpath_starts` (or, when `subpath_starts` is
    /// empty, a single entry for the single contour). `true` ⇒ the
    /// contour is open. Lets the overlay emit closing-edge insert
    /// hit-zones for closed subpaths only.
    #[serde(default)]
    pub subpath_open: Vec<bool>,
    /// `[a, b, c, d, tx, ty]`. None ⇒ identity. Into the PAGE the path
    /// sits on, the page's origin folded in, exactly as
    /// [`ElementGeometryItem::item_transform`].
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// See [`ElementGeometryItem::page_origin`]. Additive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_origin: Option<[f32; 2]>,
}

/// B-06 — `RequestNearestPathPoint` reply payload. Coordinates are
/// in the element's local space (the `PathAnchors` space).
/// v66 (RFI C-69) — `RequestTextOutlines` reply payload: the frame's
/// composed glyphs as closed outlines, in PAGE space (the space
/// `insertPath` takes), grouped into one run per fill colour so each
/// becomes one compound path. Outlines are exactly the shapes the
/// renderer fills (the same `FillPath` commands), so what is inserted
/// looks like what was on screen. Stroked text, gradients on text and
/// overset text are not included.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextOutlinesResult {
    pub id: crate::element_selection::ElementId,
    pub page_id: PageId,
    pub runs: Vec<TextOutlineRun>,
    /// Glyphs left out (stroked, or a non-solid paint).
    #[serde(default)]
    pub skipped_glyphs: u32,
}

/// One fill colour's glyph outlines (see [`TextOutlinesResult`]).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextOutlineRun {
    /// sRGB, 0..1 — the colour the renderer filled with.
    pub rgb: [f32; 3],
    /// The CMYK the paint carried, 0..1, when it was a process colour.
    #[serde(default)]
    pub cmyk: Option<[f32; 4]>,
    pub anchors: Vec<PathAnchorTriple>,
    pub subpath_starts: Vec<u32>,
    pub glyphs: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NearestPathPointResult {
    /// Flat index of the segment's START anchor.
    pub seg_start: u32,
    /// Flat index of the segment's END anchor (wraps to the subpath
    /// start on a closing segment).
    pub seg_end: u32,
    /// Curve parameter on that segment, 0..=1.
    pub t: f32,
    pub point: [f32; 2],
    pub distance: f32,
}

/// B-22 (protocol v57) — one face of a planar arrangement: a connected
/// region of the plane whose containment signature is constant.
///
/// Coordinates are in the same RAW path space `PathAnchors` reports
/// (per-element `ItemTransform`s are not composed in — the arrangement
/// runs on the anchors as stored, exactly like `pathfinderBoolean`).
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarFaceWire {
    /// Stable id — `"<signature>#<component>"`, e.g. `"0-1#0"`. Stable
    /// across calls with the same inputs, which is what lets a hover
    /// query's id ride straight into `pathfinderFaces`.
    pub id: String,
    /// Indices into the REQUEST's `element_ids` whose interior contains
    /// this face.
    pub signature: Vec<u32>,
    /// The face outline (closed). A face with holes carries them as
    /// extra contours.
    pub anchors: Vec<PathAnchorTriple>,
    /// Per-contour boundaries into `anchors`.
    pub subpath_starts: Vec<u32>,
    /// Unsigned area, outer contour minus holes.
    pub area: f32,
    /// A point strictly inside the face — what a hover highlight or a
    /// fill drop can key off without re-deriving containment.
    pub inside: [f32; 2],
}

/// B-22 (protocol v57) — `RequestPlanarRegions` reply.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarRegionsResult {
    /// `false` when the request could not be answered at all — no
    /// document, an id that doesn't resolve, or more inputs than the
    /// kernel's cap. `reason` says which. Never a truncated answer.
    pub found: bool,
    /// Populated when `found`. With a `point` in the request this holds
    /// at most one face (empty means the point is outside every input).
    pub faces: Vec<PlanarFaceWire>,
    /// How many inputs the arrangement was built from.
    pub input_count: u32,
    /// `true` when the resolved faces tile the union of the inputs.
    /// `false` flags that the enumeration missed a sliver — the faces
    /// listed are all real, the list just isn't exhaustive. Always
    /// `true` for a point query (one face is not a tiling claim).
    pub complete: bool,
    /// Why `found` is false. `None` on success.
    #[serde(default)]
    pub reason: Option<String>,
}

/// Phase 4 Step 2 — per-rebuild layout cache statistics.
///
/// Sent piggyback on `MutationApplied` / `UndoApplied` / `RedoApplied`
/// so the main thread's HUD can show the incremental-layout win.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct LayoutCacheStats {
    pub hits: u64,
    pub misses: u64,
    pub len: usize,
    pub capacity: usize,
    /// Phase 4 instrumentation — wall-clock duration of the rebuild
    /// that produced these stats, in milliseconds. Lets the HUD
    /// compare cache wins against the underlying budget (AC-E-1
    /// requires < 32 ms).
    pub rebuild_ms: f32,
    // ---- W1.24 (audit B18) — additive RebuildStats breakdown. -------
    // These ride v35 (additive, `#[serde(default)]`): the existing
    // `rebuild_ms` already shipped on this struct, so a richer
    // breakdown is a back-compatible field add, not a new message kind
    // — no PROTOCOL_VERSION bump (governance rule 1). A pre-W1.24 main
    // thread that omits them deserialises to 0; the editor HUD reads
    // them to show "build X ms / op Y ms over N pages" instead of one
    // opaque number.
    /// Wall-clock of the scene edit that preceded the rebuild, ms.
    #[serde(default)]
    pub op_apply_ms: f32,
    /// Pages in the freshly built document.
    #[serde(default)]
    pub pages: u32,
    /// Paragraphs laid out (relayout cost scales with this).
    #[serde(default)]
    pub paragraphs: u32,
    /// Monotone rebuild counter (initial load = 1).
    #[serde(default)]
    pub rebuilds: u64,
    /// Undo-log depth after this rebuild (B19 cap visible here — never
    /// exceeds `paged_canvas::MAX_APPLIED_LOG`).
    #[serde(default)]
    pub applied_log_len: u32,
}

impl From<paged_text::CacheStats> for LayoutCacheStats {
    fn from(s: paged_text::CacheStats) -> Self {
        Self {
            hits: s.hits,
            misses: s.misses,
            len: s.len,
            capacity: s.capacity,
            rebuild_ms: 0.0,
            op_apply_ms: 0.0,
            pages: 0,
            paragraphs: 0,
            rebuilds: 0,
            applied_log_len: 0,
        }
    }
}

impl LayoutCacheStats {
    /// W1.24 (audit B18) — fold a model's `RebuildStats` breakdown onto
    /// the wire stats. The dispatch layer calls this after a mutation /
    /// undo / redo so the main thread gets the op-apply / pages /
    /// paragraphs / rebuild-count detail alongside the cache hit ratio.
    /// `rebuild_ms` stays whatever the caller measured end-to-end (it
    /// already includes op-apply + build); the added fields are the
    /// finer split the model captured internally.
    pub fn with_rebuild_stats(mut self, s: &crate::RebuildStats) -> Self {
        self.op_apply_ms = s.op_apply_ms as f32;
        self.pages = s.pages as u32;
        self.paragraphs = s.paragraphs as u32;
        self.rebuilds = s.rebuilds;
        self.applied_log_len = s.applied_log_len as u32;
        self
    }
}

/// The wire vocabulary lives in `paged-wire` now — a leaf crate the
/// light, published `paged-introspect` can depend on to carry the op
/// roster in the capability catalog, which it could not do while these
/// types sat inside the canvas model. Re-exported here so every
/// `paged_canvas::channel::Mutation` call site is unchanged.
pub use paged_wire::{wire_tag_of, ByteBuf, Mutation, MUTATION_NAMES};

/// Typed `LoadDocument` failure. Each variant maps to a specific UI
/// recovery in the main thread (corrupted file → "try another file";
/// missing font → "install or substitute"; etc.).
#[derive(Debug, Clone, Error, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", tag = "kind", content = "message")]
pub enum LoadError {
    /// paged-parse failed (zip / xml structural problem).
    #[error("idml parse error: {0}")]
    Parse(String),
    /// paged-scene resolution failed (missing master, broken
    /// cross-reference, etc.).
    #[error("idml scene error: {0}")]
    Scene(String),
    /// pipeline::build_document failed.
    #[error("idml build error: {0}")]
    Build(String),
}

/// Typed worker-side error for non-load operations. Mutations,
/// hit-tests, page requests all report through this. Variants are
/// kept stable across protocol versions.
#[derive(Debug, Clone, Error, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind",
    content = "details"
)]
pub enum WorkerError {
    /// Feature not yet implemented in this phase. `what` carries a
    /// short identifier (e.g. `"Mutation::InsertText"`).
    #[error("not implemented: {what}")]
    NotImplemented { what: String },
    /// The mutation's target is not in the document (finding CLI-5): a
    /// frame id or address that resolves to nothing. `what` names it as
    /// it was asked for.
    #[error("{what}: the target does not exist (notFound)")]
    NotFound { what: String },
    /// Requested page id is unknown — caller is using a stale id
    /// from before a page was deleted, or a typo.
    #[error("unknown page id: {page_id}")]
    UnknownPage { page_id: PageId },
    /// Worker has no document loaded — `LoadDocument` must come first.
    #[error("no document loaded")]
    NoDocument,
    /// v75 — the session's role and the document's template policy do not
    /// permit the write: `permission` is its name (`text.edit`), `target`
    /// what it was asked of.
    #[error("not permitted: {permission} on {target}")]
    NotPermitted { permission: String, target: String },
    /// v75 — the item is locked (C-77); it used to arrive as
    /// `NotImplemented` with the apply layer's sentence.
    #[error("{node} is locked — unlock it to {action}")]
    Locked { node: String, action: String },
    /// v76 (engine ADR 1004) — an `amendMutation` named an undo entry it
    /// may no longer join: `applied_seq` is the entry asked for, `reason`
    /// why (a newer step, an undo or a redo came after it). Nothing was
    /// applied.
    #[error("cannot amend step {applied_seq}: {reason}")]
    NotAmendable { applied_seq: u64, reason: String },
    /// v79 (engine ADR 1300) — a gesture holds the document: a write, an
    /// undo or redo, or a script that arrives while the gesture `handle` is
    /// active is refused whole, before anything runs. It may be sent again
    /// once the gesture has committed or been cancelled.
    #[error("a gesture is in progress (handle {}): the document is held until it commits or is cancelled", .handle.0)]
    GestureInProgress {
        handle: crate::gesture::GestureHandle,
    },
    /// A number in the mutation is NaN or infinite (a geometry, a size, an
    /// opacity, any numeric field): refused whole, before anything
    /// applies. `field` names where it stood (empty when in no named
    /// field). A new member of an existing payload: additive.
    #[error("a number in {field:?} is not finite (NaN or infinity): nothing was applied")]
    NonFinite { field: String },
}

#[cfg(test)]
mod tests;
