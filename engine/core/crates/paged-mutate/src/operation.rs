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

//! `Operation` — the single typed primitive every committed mutation
//! flows through. The five variants match the scripting-layer briefing
//! (the original scripting-layer design, not published): `SetProperty`, `InsertNode`,
//! `RemoveNode`, `MoveNode`, `Batch`. Extensions require deliberation.
//!
//! Every Operation is `Serialize`/`Deserialize` so the same value can
//! cross the WASM/JS boundary, persist into an operation log, or
//! travel over a wire for future collaboration without changing shape.
//!
//! Note on `Value`: this is the *wire-format payload of a `SetProperty`
//! Op*, not the scene-graph `Value<T>` literal-or-binding scaffold in
//! [`paged_scene::Value`]. The two compose — a SetProperty whose value
//! is a `Computed { ... }` binding will encode that intent here and
//! the scene-graph property cell will lift it into its `Value<T>`
//! variant at apply time. For Stage 1 only literal values exist.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

mod anchored;
mod effects;
mod node_id;
mod node_spec;
mod paint;
mod path;
mod property_path;
mod property_path_methods;
mod review;
mod style;
mod table;
mod text;
mod theme;
mod transform;
mod value;

pub use anchored::*;
pub use effects::*;
pub use node_id::*;
pub use node_spec::*;
pub use paint::*;
pub use path::*;
pub use property_path::*;
pub use review::*;
pub use style::*;
pub use table::*;
pub use text::*;
pub use theme::*;
pub use transform::*;
pub use value::*;

/// Serde helper for `Option<Option<T>>` "tri-state" fields: a present
/// field (including `null`) deserialises to `Some(inner)`; an absent
/// field deserialises to `None`. Plain `#[serde(default)]` collapses a
/// `null` into the outer `None`, which would lose the "set to None"
/// signal `EditSection` relies on. Used with `default` so an omitted
/// key still yields the outer `None`.
mod double_option {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        // The field is present (serde only calls this when the key
        // exists), so wrap the inner `Option<T>` in `Some`.
        Deserialize::deserialize(deserializer).map(Some)
    }
}

/// W3.A1 — opaque JSON blob capturing a removed table row/column's
/// content for the `DeleteTable{Row,Column}` inverse. Carried on
/// `InsertTable{Row,Column} { restore }` so undo re-inserts the line
/// losslessly (within the v1 field set — see `TableCellSpec`).
///
/// A `String` rather than a typed wire struct because the parse-side
/// `TableRow` / `TableColumn` / `TableCell` are `Serialize`-only (no
/// `Deserialize` / `Tsify`); serialising the apply layer's own
/// `Deserialize`-able mirror to a string keeps the Op wire-shaped — the
/// `restore_spread_json` precedent on `InsertPage`. `None` on a forward
/// delete; the apply layer fills it on the inverse.
pub type TableLineRestoreJson = String;

// `Operation`'s Tsify names two types it cannot declare: the alias above
// (Tsify declares no aliases) and `paged_model::FlowGrowRule` (paged-model
// has no Tsify). Both are declared here so the wire declarations are closed.
#[wasm_bindgen::prelude::wasm_bindgen(typescript_custom_section)]
const TS_OPERATION_REFS: &'static str = r#"
export type TableLineRestoreJson = string;

export interface FlowGrowRule {
    max_pages?: number | null;
    copy_frame_options?: boolean;
    master?: string | null;
    first_master?: string | null;
    even_master?: string | null;
    section_start?: "newPage" | "oddPage" | "evenPage";
}
"#;

/// The canonical mutation primitive. A closed set, extended only with
/// deliberation. Collection mutations (swatches, styles) operate on the
/// document's `BTreeMap` palettes/stylesheets rather than the scene
/// tree, so they're top-level variants rather than `InsertNode`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind")]
pub enum Operation {
    SetProperty {
        node: NodeId,
        path: PropertyPath,
        value: Value,
    },
    InsertNode {
        parent: NodeId,
        position: usize,
        node: NodeSpec,
        /// Editor-ops — slot in the spread's `frames_in_order` z-order
        /// table. `None` ⇒ on top (new creations). `Some(slot)` is set
        /// by the `RemoveNode` inverse so undo-of-delete restores the
        /// exact stacking position, not just the kind-vec position.
        /// Ignored on spreads whose `frames_in_order` is empty (the
        /// renderer's legacy vec-walk fallback covers those).
        #[serde(default)]
        z_slot: Option<usize>,
    },
    RemoveNode {
        node: NodeId,
    },
    MoveNode {
        node: NodeId,
        new_parent: NodeId,
        position: usize,
    },
    /// v59 — **Arrange**: restack a page item WITHIN the sibling list it
    /// already belongs to. The one z-order primitive; nothing else in
    /// the algebra could express "bring to front".
    ///
    /// # Why this is not `MoveNode`
    ///
    /// `MoveNode { new_parent, position }` moves a node between spreads
    /// and positions it in its KIND vec (`Spread::text_frames`,
    /// `::rectangles`, …). That vec is not paint order: the renderer,
    /// the hit-tester and the scene tree all walk
    /// [`paged_model::Spread::frames_in_order`] whenever it is
    /// non-empty, and `MoveNode`'s forward path re-registers the node
    /// with `z_slot: None` — i.e. **on top**, whatever `position` said.
    /// So on any parsed document `MoveNode` cannot express a z change
    /// at all, and on a synthesised one it can only permute within a
    /// single kind. `ReorderNode` operates on the z table itself.
    ///
    /// # Scope — the containment guarantee
    ///
    /// The op takes **no parent**. It locates the node's current
    /// sibling list and permutes that list in place:
    ///
    ///   * top-level page item → the spread's `frames_in_order`
    ///     (materialised first via the render-neutral
    ///     `ensure_frames_in_order` when the parse left it empty);
    ///   * group member → that `Group::members`;
    ///   * B-18 pasted-in child → that `Spread::nested_children` entry.
    ///
    /// Because the destination list is *derived* from where the node
    /// already is, a reorder can never move an item out of a group,
    /// into a container behind [`Operation::PasteInto`]'s validation,
    /// or across spreads. Containment is structural, not checked.
    /// Reparenting stays with the ops built for it — `PasteInto` /
    /// `ReleaseFrom`, `CreateGroup` / `DissolveGroup`, `MoveNode`.
    ///
    /// An item that is nobody's sibling — a C-28 opacity-mask artwork,
    /// which is consumed BY the mask and painted from no list — is
    /// rejected with an honest error rather than silently no-op'd.
    ///
    /// # Honest limit — Arrange is WITHIN a layer
    ///
    /// The renderer sorts `frames_in_order` by `ItemLayer` before it
    /// paints (Q-10, `paged_renderer::pipeline::build_engine`), so the
    /// z table is only the tiebreaker *within* a layer. Bring-to-front
    /// therefore cannot lift an item above one on a higher layer — the
    /// op applies and the table changes, but nothing moves on canvas.
    /// This is InDesign's model, where crossing layers is a different
    /// gesture, not an Arrange. Pinned by
    /// `a_layer_sort_outranks_arrange_within_the_spread`.
    ///
    /// **THAT GESTURE IS A DIFFERENT OP (C-35, closed at v62).** Moving
    /// an item ACROSS layers is `SetProperty(ItemLayer)`, not a
    /// reorder: `apply_move_node` still accepts only `NodeId::Spread`
    /// as a parent, because a layer is not a container in IDML — it is
    /// a reference each leaf item carries. Reorder positions an item
    /// within its layer; `ItemLayer` chooses the layer. Both are
    /// needed, and a Layers panel drives both.
    ///
    /// This comment used to say the gesture was INEXPRESSIBLE and that
    /// adding it was "a wire change tracked as its own decision". That
    /// decision was taken; the path exists and the note below is what
    /// replaced it.
    ///
    /// # Both save paths carry it
    ///
    /// The new order rides `Spread::frames_in_order`, so it survives a
    /// `.paged` save (the native model part). It now survives `.idml`
    /// too: the writer gained a z-reorder save-back lane
    /// (`idml-export`'s `reorder.rs`) that splices each page item's
    /// serialised BYTES into its new slot. Byte-splicing rather than
    /// re-minting is the load-bearing choice — the `write_new_*`
    /// emitters rebuild only what the model tracks, so a re-mint would
    /// silently strip `<Image>`, `<TextWrapPreference>`,
    /// `<ClippingPathSettings>` and every unparsed attribute the first
    /// time someone pressed bring-to-front. Pinned by
    /// `a_reorder_survives_both_paged_and_idml_export`.
    ///
    /// # Inverse
    ///
    /// Always `ReorderNode { node, target: Index(slot_it_came_from) }`,
    /// whichever verb was applied — the same "exact stacking slot"
    /// property `RemoveNode`'s `z_slot` was built to preserve. One undo
    /// restores the previous order bytewise. `Index` counts the node's
    /// FINAL slot in the resulting list (0 = backmost / painted first),
    /// so remove-at-`to` + insert-at-`from` is an exact reversal.
    ReorderNode {
        node: NodeId,
        target: ZOrderTarget,
    },
    Batch {
        ops: Vec<Operation>,
    },
    /// Inverse-only (internal; no wire mutation produces it) — remove
    /// the story `story_id` from the document. The inverse of an
    /// `InsertNode` text frame whose insert CREATED that story (the
    /// wire's `insertTextFrame` mints one), so undoing the insert leaves
    /// no empty, frameless story behind. Captures the story whole; its
    /// inverse is [`Operation::RestoreStory`].
    RemoveStory {
        story_id: String,
    },
    /// Inverse-only (internal) — put back a story [`Operation::RemoveStory`]
    /// captured: `story_json` is the serialized parsed story, re-inserted
    /// at index `position` of the document's story list (clamped), so
    /// the redo of an undone insert lands on the exact prior state.
    RestoreStory {
        position: usize,
        story_json: String,
    },
    /// v0.71.13 — set story `story_id`'s paragraphs to `paragraphs_json` (a
    /// JSON `Vec<Paragraph>`), whole: what Update Table of Contents writes
    /// into a TOC story (ADR 165). Inverse: itself, carrying the
    /// paragraphs it replaced.
    ReplaceStoryParagraphs {
        story_id: String,
        paragraphs_json: String,
    },
    /// Inverse-only (internal) — replace paragraphs `[first, first +
    /// count)` of story `story_id` (of `cell`'s paragraph stream when
    /// set) with `paragraphs_json` (a JSON `Vec<Paragraph>`). The inverse
    /// of a range edit that splits runs (a character property or style, a
    /// hyperlink): undo puts the touched paragraphs back as they were, run
    /// boundaries included, so the model equals its before-state (findings
    /// SCR-10, SH-204). Its own inverse carries the paragraphs it replaced.
    RestoreParagraphs {
        story_id: String,
        cell: Option<CellAddr>,
        first: u32,
        count: u32,
        paragraphs_json: String,
    },
    /// Editor-ops (Page tool) — insert a new SINGLE-PAGE SPREAD
    /// immediately after the spread hosting `after_page_id` (or at
    /// the end when `None`). Page size clones the reference page
    /// (Letter 612×792 fallback); `master_id` is applied when given.
    /// `spread_self_id` / `page_self_id` are normally `None` (the
    /// apply layer mints fresh ids) — they are filled on the op echo
    /// so redo re-creates the exact ids. `restore_spread_json` is
    /// inverse-only: the `RemovePage` undo carries the full captured
    /// spread (lossless, including every page item) and the apply
    /// layer reinserts it verbatim at its original index.
    ///
    /// Kept top-level (like the layer ops) rather than `InsertNode`:
    /// a new spread has no pre-existing parent `NodeId` to address.
    InsertPage {
        #[serde(default)]
        after_page_id: Option<String>,
        #[serde(default)]
        master_id: Option<String>,
        #[serde(default)]
        spread_self_id: Option<String>,
        #[serde(default)]
        page_self_id: Option<String>,
        #[serde(default)]
        restore_spread_json: Option<String>,
    },
    /// Editor-ops (Page tool) — remove the page `page_id`. v1
    /// supports single-page spreads only (the hosting spread is
    /// removed wholesale and captured for undo); deleting a page out
    /// of a multi-page spread, or the document's only page, is
    /// rejected with `InvalidValue`.
    RemovePage {
        page_id: String,
    },
    /// Engine ADR 1312 — lay every page out again as facing spreads (page
    /// 1 alone on the right of the spine, then left/right pairs; mirrored
    /// for a right-to-left binding) or as one page per spread, each page's
    /// items moving with it, and record `FacingPages`. Inverse:
    /// `RestoreSpreads`.
    SetFacingPages {
        facing: bool,
    },
    /// Inverse-only (engine ADR 1312) — put back the spreads from index
    /// `first` on, captured whole (`capture_json`: the spreads and, when a
    /// facing change set it, the document's facing flag). The undo of
    /// `SetFacingPages` and of a page inserted into or removed from a
    /// facing document. Its inverse is itself, carrying what it replaced.
    /// A capture can also carry page labels (`Page@Name`) alone: the undo
    /// of a section edit that renamed a page whose label the section
    /// rules do not derive.
    RestoreSpreads {
        first: usize,
        capture_json: String,
    },
    /// Track M — reorder a layer to a new zero-based index in
    /// `designmap.layers`. Inverse moves it back. Layer-affecting
    /// op kept top-level (rather than `MoveNode { node: Layer }`)
    /// because layers don't sit under a NodeId parent — they live
    /// in the DesignMap vec.
    MoveLayer {
        layer_id: String,
        new_index: usize,
    },
    /// Track M — insert a new layer at `position` with `name`. When
    /// `self_id` is `None` the apply layer assigns one
    /// deterministically (`Layer/u<seq>`); when `Some` it's used
    /// verbatim so the RemoveLayer inverse can restore an exact id
    /// (including the layer's original `visible/locked/printable`
    /// flags via a Batch).
    ///
    /// `restore` is the apply layer's own: the inverse of a `RemoveLayer`
    /// carries there (JSON) what no other op can put back — the layer's
    /// parent, the re-parented child layers, and the deleted items that
    /// have no `Self` id, captured whole. Callers leave it `None`.
    InsertLayer {
        position: usize,
        name: String,
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        restore: Option<String>,
    },
    /// Track M — remove a layer and every page item on it, on spreads and
    /// masters, as InDesign does (IDML gives every item a layer). Items go
    /// the way `RemoveNode` takes them, locked ones too; a frame's story
    /// stays. Child layers move up to its parent, with their items. The
    /// inverse is one batch: undo restores the layer's name, flags,
    /// position and parent, its child layers, and every item with its id,
    /// stacking slot and links.
    RemoveLayer {
        layer_id: String,
    },
    /// Collection mutation — create a `<Color>` swatch in the document
    /// palette. When `spec.self_id` is `None` the apply layer assigns a
    /// deterministic `Color/u<n>`. Inverse: `DeleteSwatch`.
    CreateSwatch {
        spec: SwatchSpec,
    },
    /// Collection mutation — replace a swatch's editable fields
    /// (colour, name, model, …) in place. `swatch_id` is the target's
    /// `Self`; `spec.self_id` is ignored. Covers rename (edit with a
    /// new name). Inverse: `EditSwatch` carrying the prior spec.
    EditSwatch {
        swatch_id: String,
        spec: SwatchSpec,
    },
    /// Collection mutation — delete a swatch. The apply layer captures
    /// the full entry so the inverse (`CreateSwatch`) restores it
    /// losslessly at its original id.
    DeleteSwatch {
        swatch_id: String,
    },
    /// Collection mutation — create a paragraph style. The editor sends
    /// `name` / `based_on` (the apply layer builds a default def, the
    /// rest inheriting via the cascade). `restore_json` is **inverse-
    /// only**: the `DeleteParagraphStyle` inverse fills it with the
    /// serialized captured def so undo is lossless; when present, the
    /// other fields are ignored. Inverse: `DeleteParagraphStyle`.
    CreateParagraphStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// Collection mutation — rename a paragraph style. Inverse restores
    /// the prior name.
    RenameParagraphStyle {
        style_id: String,
        name: String,
    },
    /// Collection mutation — delete a paragraph style. Inverse:
    /// `CreateParagraphStyle` carrying the captured def (`restore_json`).
    DeleteParagraphStyle {
        style_id: String,
    },
    /// Character-style analogue of `CreateParagraphStyle`.
    CreateCharacterStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// Character-style analogue of `RenameParagraphStyle`.
    RenameCharacterStyle {
        style_id: String,
        name: String,
    },
    /// Character-style analogue of `DeleteParagraphStyle`.
    DeleteCharacterStyle {
        style_id: String,
    },
    /// Object-style analogue of `CreateParagraphStyle`.
    CreateObjectStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameObjectStyle {
        style_id: String,
        name: String,
    },
    DeleteObjectStyle {
        style_id: String,
    },
    /// Cell-style analogue of `CreateParagraphStyle`.
    CreateCellStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameCellStyle {
        style_id: String,
        name: String,
    },
    DeleteCellStyle {
        style_id: String,
    },
    /// Table-style analogue of `CreateParagraphStyle`.
    CreateTableStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameTableStyle {
        style_id: String,
        name: String,
    },
    DeleteTableStyle {
        style_id: String,
    },
    /// Collection mutation — create a gradient swatch. `spec.self_id`
    /// `None` ⇒ assigned `Gradient/u<n>`. Inverse: `DeleteGradient`.
    /// B-04 — group LEAF page items on one spread. Reference-based:
    /// members stay in their per-kind vecs; a `Group` entry joins
    /// `spread.groups` and `frames_in_order` swaps the member entries
    /// for one `FrameRef::Group` at the earliest member's slot.
    /// Members CONTIGUOUS in z-order group paint-neutrally; scattered
    /// members deterministically collect at the earliest slot (the
    /// InDesign semantic). Inverse: `DissolveGroup` carrying the
    /// members' original slots so undo restores z-order exactly.
    CreateGroup {
        spec: GroupSpec,
    },
    /// B-04 — dissolve a group: members return to `frames_in_order`
    /// at the group's slot in stored order (or, when `restore_slots`
    /// is carried by an undo inverse, at their exact pre-group
    /// indices); the `Group` entry is removed (with a
    /// `FrameRef::Group` index fix-up across the spread). Inverse:
    /// `CreateGroup` with the captured spec.
    DissolveGroup {
        group_id: String,
        /// Snapshot-inverse data (cf. `prev_anchors`): the members'
        /// `frames_in_order` indices before grouping. Wire callers
        /// omit it.
        #[serde(default)]
        restore_slots: Option<Vec<u32>>,
    },
    /// C-64 — duplicate page items: a translated clone of each of
    /// `sources`, inserted DIRECTLY ABOVE its source in whichever list
    /// names the source (the spread's z-order, a group's members, a
    /// container's pasted-in children). A clone is the whole item: its
    /// struct verbatim, its label and image-metadata rows, a container's
    /// pasted-in children, a group's members (recursively), and — for a
    /// text frame — a copy of its story under a fresh id. `(dx, dy)` is
    /// the offset in spread space, applied through each clone's
    /// `ItemTransform`.
    ///
    /// Refused, by name and before anything is written: a node that is
    /// not a page item on a body spread; an object anchored in a story;
    /// an item serving as or carrying an opacity mask; a threaded text
    /// frame; a text frame whose story holds a table, an anchored
    /// object, a footnote or a hyperlink (each carries an id a plain
    /// copy would duplicate); a source that sits inside another source
    /// of the same op.
    ///
    /// `ids` / `story_ids` are the ids the clones take, in clone order
    /// (pre-order per source: a group before its members, a container
    /// before its children). A caller that mints ahead of the apply
    /// asks [`crate::duplicate_demand`] how many; both empty ⇒ the
    /// applier mints. The applied op echoes the resolved lists, so redo
    /// brings the clones back under the same ids. Inverse:
    /// `RemoveDuplicates`.
    DuplicateNodes {
        sources: Vec<NodeId>,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// C-64 — the inverse of `DuplicateNodes`: remove exactly the items
    /// and stories it minted (`ids`, `story_ids`), with the reference
    /// fix-up a removal needs in the z-table, in every group's members
    /// and in every container's children. Not a batch of `RemoveNode`s:
    /// that op cannot remove a group or a pasted-in child. The other
    /// fields ride along so ITS inverse is the original duplicate.
    /// Inverse-only; a wire caller has no use for it.
    RemoveDuplicates {
        sources: Vec<NodeId>,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// ADR 193 — paste page items: graft the copy `snippet` (the JSON of
    /// an `ItemSnippet`, what `extract_snippet` took at Copy or Cut) onto
    /// the spread `spread` (its `Self`), on top of its z-order, translated
    /// by `(dx, dy)` in spread space. A paste is the whole copy, as
    /// `DuplicateNodes` clones: every struct verbatim, side-map rows,
    /// pasted-in children, group members, and copies of the stories under
    /// fresh ids; the swatches, styles and conditions the items name are
    /// added where the document lacks them (`added`, `<kind>:<id>`, filled
    /// by the applier). An item whose layer the document lacks goes to the
    /// default layer.
    ///
    /// `ids` / `story_ids` are the ids the copies take, pre-order per root
    /// (a group before its members); both empty ⇒ the applier mints.
    /// Inverse: `RemoveSnippet`.
    InsertSnippet {
        snippet: String,
        spread: String,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        added: Vec<String>,
    },
    /// ADR 193 — the inverse of `InsertSnippet`: remove exactly the items,
    /// stories, hyperlinks and resources it added. The other fields ride
    /// along so ITS inverse is the original paste. Inverse-only.
    RemoveSnippet {
        snippet: String,
        spread: String,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        added: Vec<String>,
    },
    /// Engine ADR 1042 — Expand Appearance: the item becomes the item its
    /// live vector effects describe, for good — its path the effected
    /// outline, the vector entries gone from its stack, the paint moved
    /// where the effect says. An oval becomes a polygon; a group with a
    /// Pathfinder effect becomes one polygon in its place (its id). The
    /// other effects stay live. `restore` is inverse-only: the item's
    /// previous state, put back as it was.
    ExpandAppearance {
        node: NodeId,
        #[serde(default)]
        restore: Option<String>,
    },
    /// Engine ADR 1039 — make a symbol definition `symbol_id` named `name`
    /// from the page items `sources` (copied whole, as a snippet copies
    /// them, into definition space: the centre of their union box becomes
    /// the registration point). With `replace` the sources leave the page
    /// and an instance `instance_id` takes their place, drawn exactly where
    /// they were (Illustrator's New Symbol). `instance_id: None` ⇒ the
    /// applier mints one; the applied op carries it.
    /// Inverse: `RestoreSymbolState`.
    CreateSymbol {
        symbol_id: String,
        name: String,
        sources: Vec<NodeId>,
        #[serde(default)]
        replace: bool,
        #[serde(default)]
        instance_id: Option<String>,
        #[serde(default)]
        nine_slice: Option<[f32; 4]>,
    },
    /// Engine ADR 1039 — edit the definition `symbol_id`: new artwork from
    /// `sources` (when non-empty; the revision moves on and every instance
    /// draws the new artwork, its registration point where the old one
    /// was), a new `name`, new 9-slice guides (`Some([])` clears them). With
    /// `replace` the sources become an instance, as for `CreateSymbol`.
    /// Inverse: `RestoreSymbolState`.
    RedefineSymbol {
        symbol_id: String,
        #[serde(default)]
        sources: Vec<NodeId>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        nine_slice: Option<Vec<f32>>,
        #[serde(default)]
        replace: bool,
        #[serde(default)]
        instance_id: Option<String>,
    },
    /// Engine ADR 1039 — place an instance `instance_id` of `symbol_id` on
    /// the spread `spread` (its `Self`), on top of its z-order:
    /// `transform` maps definition space to spread space.
    /// Inverse: `RestoreSymbolState`.
    PlaceSymbolInstance {
        symbol_id: String,
        spread: String,
        transform: [f32; 6],
        #[serde(default)]
        instance_id: Option<String>,
        #[serde(default)]
        nine_slice: Option<[f32; 4]>,
    },
    /// Engine ADR 1039 — Break Link to Symbol: the instance `instance`
    /// becomes the definition's artwork as native page items at the
    /// instance's place in the z-order (one group when there is more than
    /// one root or the instance overrides opacity or blending), under the
    /// ids `ids` / `story_ids` (pre-order: the wrapping group first, then
    /// each root's subtree; empty ⇒ minted).
    /// Inverse: `RestoreSymbolState`.
    BreakSymbolLink {
        instance: String,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// Engine ADR 1039 — remove the definition `symbol_id`; every instance
    /// of it is broken into native items first (so nothing disappears).
    /// Inverse: `RestoreSymbolState`.
    DeleteSymbol {
        symbol_id: String,
    },
    /// Engine ADR 1039, inverse-only — put back the symbol store, the
    /// spreads and the stories a symbol op changed. `state` is the JSON of
    /// the captured state (`apply/symbol.rs`); its inverse is the state it
    /// replaced.
    RestoreSymbolState {
        state: String,
    },
    /// W1.20 (groups v2) — move/scale/rotate a group AS A UNIT. Unlike
    /// the v1 `SetProperty(Group, FrameTransform)` arm (which stores
    /// only the group's own `ItemTransform` and relies on the editor to
    /// pair it with per-leaf rebase ops in a Batch), this op does the
    /// whole composition atomically: it sets the group's own stored
    /// transform to `transform` AND rebases every descendant leaf's
    /// EFFECTIVE `item_transform` by the spread-space delta
    /// `P * transform * inv(prev) * inv(P)` (`P` the frame of the groups
    /// holding this one; the identity for a top-level group), so the
    /// members follow the group rigidly (renderer + hit-test agree —
    /// both read each leaf's pre-baked effective transform). Nested
    /// groups keep their own transforms: they are stored relative to
    /// this group, as IDML stores them, and move with it. Inverse: the
    /// same op carrying the captured `prev` as the new transform.
    SetGroupTransform {
        group: String,
        /// New `ItemTransform` `[a, b, c, d, tx, ty]`, relative to the
        /// group holding this one (spread space for a top-level group);
        /// `None` ⇒ identity.
        #[serde(default)]
        transform: Option<[f32; 6]>,
        /// Inverse-only: the group's transform before this op. Wire
        /// callers omit it; the apply layer captures it for the
        /// inverse so undo restores the prior geometry exactly.
        #[serde(default)]
        prev: Option<[f32; 6]>,
        /// Inverse-only: every descendant leaf's stored `ItemTransform`
        /// as it was before the op this one undoes, in walk order. Put
        /// back verbatim instead of rebased, so an undo restores the model
        /// exactly — an explicit identity stays explicit, and no rounding
        /// creeps in (finding SH-203). Wire callers omit it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        leaves: Option<Vec<Option<[f32; 6]>>>,
    },
    CreateGradient {
        spec: GradientSpec,
    },
    /// Replace a gradient's stops / kind / name in place. Inverse:
    /// `EditGradient` carrying the prior spec.
    EditGradient {
        gradient_id: String,
        spec: GradientSpec,
    },
    /// Delete a gradient; inverse `CreateGradient` restores it.
    DeleteGradient {
        gradient_id: String,
    },
    /// Collection mutation — create a colour group. Inverse:
    /// `DeleteColorGroup`.
    CreateColorGroup {
        spec: ColorGroupSpec,
    },
    /// Replace a colour group's name / members in place. Inverse:
    /// `EditColorGroup` carrying the prior spec.
    EditColorGroup {
        group_id: String,
        spec: ColorGroupSpec,
    },
    /// Delete a colour group; inverse `CreateColorGroup` restores it.
    DeleteColorGroup {
        group_id: String,
    },
    /// W1.22 (engine gap 22) — create a `<NumberingList>` resource.
    /// Inverse: `DeleteNumberingList`. // rides v35 (added before first
    /// consumer sync — v35 bumped in W1.23 but is not yet tagged /
    /// published; highest tag is v0.34.0).
    CreateNumberingList {
        spec: NumberingListSpec,
    },
    /// W1.22 — replace a numbering list's name / continuity flags in
    /// place. Inverse: `EditNumberingList` carrying the prior spec.
    /// // rides v35.
    EditNumberingList {
        list_id: String,
        spec: NumberingListSpec,
    },
    /// W1.22 — delete a numbering list; inverse `CreateNumberingList`
    /// restores it. // rides v35.
    DeleteNumberingList {
        list_id: String,
    },
    /// Style-options editing — set one property on a *style definition*
    /// (not the selection). Reuses the `PropertyPath` + `Value`
    /// vocabulary of `SetProperty`, so the style-editor panel renders
    /// with the same primitive leaves as the Character / Paragraph
    /// panels (per the panel-catalog plan §5.3). `collection` picks the
    /// target stylesheet; `style_id` the entry. Inverse carries the
    /// prior value. Paragraph + character defs are covered; object /
    /// cell / table style property editing is a follow-up.
    SetStyleProperty {
        collection: StyleCollection,
        style_id: String,
        path: PropertyPath,
        value: Value,
    },
    /// Engine ADR 1018 — re-parent a style: `based_on` is the new parent's
    /// self id in the same collection, `None` the collection's root (no
    /// parent). Refused when the parent is missing, is the style itself,
    /// or inherits from it (a cycle). Inverse: the same op with the prior
    /// parent. // rides v76 (added before first consumer sync).
    SetStyleBasedOn {
        collection: StyleCollection,
        style_id: String,
        #[serde(default)]
        based_on: Option<String>,
    },
    /// Engine ADR 1018 — move the paragraphs touching story chars
    /// `[start, end)` (the caret's paragraph when `start == end`) to list
    /// level `level`, or by `delta` levels from where each stands (Word's
    /// Tab / Shift+Tab in a list), clamped to 1..=9. Inverse:
    /// `SetParagraphListState`. // rides v76.
    SetListLevel {
        story_id: String,
        start: u32,
        end: u32,
        #[serde(default)]
        level: Option<u32>,
        #[serde(default)]
        delta: Option<i32>,
    },
    /// Engine ADR 1018 — Word's Restart Numbering on the paragraphs
    /// touching `[start, end)`: their count starts again
    /// (`NumberingContinue` false), at `start_at` when given. With
    /// `continue_numbering`, the reverse (Continue Numbering: the count
    /// goes on). Inverse: `SetParagraphListState`. // rides v76.
    RestartNumbering {
        story_id: String,
        start: u32,
        end: u32,
        #[serde(default)]
        start_at: Option<i32>,
        #[serde(default)]
        continue_numbering: bool,
    },
    /// Engine ADR 1018 — inverse-only: put each listed paragraph's list
    /// level, `NumberingContinue` and `NumberingStartAt` back exactly.
    /// Inverse: the same op with the values it replaced.
    SetParagraphListState {
        story_id: String,
        entries: Vec<ParagraphListState>,
    },
    /// Engine ADR 1022 — a Word bookmark: text destination `self_id`
    /// (`HyperlinkTextDestination/<id>`) named `name`, standing at char
    /// `offset` of paragraph `paragraph` of story `story_id`, at position
    /// `index` of the story's destinations (the end when absent). `REF` and
    /// `PAGEREF` fields and cross-references find it by name. Inverse:
    /// `DeleteTextAnchor`. // rides v77.
    InsertTextAnchor {
        story_id: String,
        paragraph: u32,
        offset: u32,
        self_id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        index: Option<u32>,
    },
    /// Engine ADR 1022 — delete the text destination `anchor_id` from the
    /// story that holds it, and the bookmarks going to it. Inverse:
    /// `InsertTextAnchor` at its old position (restoring the bookmarks
    /// through a batch). // rides v77.
    DeleteTextAnchor {
        anchor_id: String,
    },
    /// Engine ADR 1022 — inverse-only: story `story_id`'s destinations,
    /// whole (a JSON `Vec<StoryDestination>`), as an edit that moved
    /// paragraphs left them. Inverse: itself with the prior list.
    SetStoryDestinations {
        story_id: String,
        destinations_json: String,
    },
    /// Engine ADR 1022 — an index marker in paragraph `paragraph` of story
    /// `story_id` for the topic path `topic` (level 1 first, up to four
    /// levels), sorted by `sort_order` when given. Topics the document
    /// lacks are created, nested under their parents, as InDesign's New
    /// Page Reference makes them. Inverse: `RestoreIndexMarkers`. // rides v77.
    InsertIndexMarker {
        story_id: String,
        paragraph: u32,
        topic: Vec<String>,
        #[serde(default)]
        sort_order: Option<String>,
    },
    /// Engine ADR 1022 — inverse-only: the index markers of one paragraph
    /// and the document's topics and their nesting, whole, as they were.
    RestoreIndexMarkers {
        story_id: String,
        paragraph: u32,
        markers_json: String,
        topics_json: String,
        parents_json: String,
    },
    /// Engine ADR 1052 — set content control `control_id` of story
    /// `story_id` to `value`: free text, a list item's value or display
    /// text, a date (`YYYY-MM-DD`) or a checkbox state (`true` / `false`).
    /// The control's runs become one run with the value's text. Inverse:
    /// `RestoreContentControl`. // rides v78.
    SetContentControlValue {
        story_id: String,
        control_id: String,
        value: String,
    },
    /// Engine ADR 1052 — inverse-only: content control `control_id`'s runs
    /// replaced by `runs_json` (a JSON `CharacterRun` list, each carrying
    /// the control). Inverse: the same op with the runs it replaced.
    /// // rides v78.
    RestoreContentControl {
        story_id: String,
        control_id: String,
        runs_json: String,
    },
    /// Engine ADR 1022 — create, replace (`def_json`: a JSON `TOCStyleDef`)
    /// or delete (`None`) TOC style `toc_style_id`. Inverse: the same op
    /// with the prior definition. // rides v77.
    SetTocStyle {
        toc_style_id: String,
        #[serde(default)]
        def_json: Option<String>,
    },
    /// SDK Phase 5 (v1 sweep) — multi-target Bezier boolean op.
    /// `kept` is the survivor (its path is replaced with the
    /// result); `others` are the inputs that disappear. For
    /// Subtract, `kept` is the "top" path being subtracted from;
    /// `others` are subtracted. The apply layer:
    ///   1. Reads each input's path (anchors + subpath_starts).
    ///   2. Runs `pathfinder::pathfinder_boolean` (flo_curves
    ///      curve-preserving CSG; output is real Bezier curves).
    ///   3. Builds an internal Batch:
    ///      `SetProperty(kept, FramePath, result)` +
    ///      `RemoveNode(other)` per other.
    ///   4. Applies the Batch; returns it as the AppliedOperation
    ///      so undo reverses the whole pathfinder in one Cmd-Z.
    PathfinderBoolean {
        kept: NodeId,
        others: Vec<NodeId>,
        // `kind` is reserved by serde for the enum discriminator
        // tag (`#[serde(tag = "kind")]` above) — use `opKind` on
        // the wire to disambiguate.
        #[serde(rename = "opKind")]
        op_kind: PathfinderKind,
    },
    /// B-22 — the REGION-level Pathfinder verbs, all six over one
    /// planar arrangement of `elements` (see [`crate::planar`]).
    /// `elements` is in TOP-TO-BOTTOM stacking order — index 0 is the
    /// frontmost object, the same convention `PathfinderBoolean`'s
    /// `kept`-is-top already uses.
    ///
    /// The apply layer resolves the arrangement's faces once, maps them
    /// to result regions per the verb, then builds an internal Batch —
    /// `SetProperty(ClosePath restore-branch)` on each input that
    /// carries a result, `InsertNode(Polygon)` for every extra region,
    /// `RemoveNode` for inputs left with nothing — and returns that
    /// Batch's inverse. One Cmd-Z restores every original.
    PathfinderRegion {
        elements: Vec<NodeId>,
        verb: PathfinderRegionVerb,
    },
    /// B-22 — Shape Builder's click/drag output: ONE element built from
    /// the selected faces of the arrangement of `elements`, united.
    /// `faces` carries the stable ids `requestPlanarRegions` reported.
    /// `mode` selects the named faces (`Keep`) or every other face
    /// (`Remove`; with no face named that is every face, so the op unites
    /// its inputs). The result is written onto the topmost input covering
    /// a selected face; every other input is removed — a face outside the
    /// selection is not kept. A Shape Builder that leaves the faces its
    /// gesture did not cross assembles those pieces itself and unites
    /// only the crossed faces through this op. Rides the same Batch
    /// machinery as `PathfinderRegion`.
    PathfinderFaces {
        elements: Vec<NodeId>,
        faces: Vec<String>,
        mode: FaceSelectMode,
    },
    /// Wave B — weld two OPEN single-contour path elements into one
    /// (InDesign's Join). The nearest endpoint pair of `kept` and
    /// `other` connects; `other`'s anchors are appended onto `kept`'s
    /// contour in the matching orientation and `other` is deleted.
    /// Coincident weld endpoints merge into one anchor; if BOTH
    /// endpoint pairs are coincident the result is a closed ring.
    ///
    /// Mirrors `PathfinderBoolean`'s machinery: the apply layer builds
    /// an internal Batch — `SetProperty(kept, ClosePath restore-branch,
    /// joined triple)` + `RemoveNode(other)` — and returns the Batch's
    /// inverse, so one Cmd-Z restores BOTH elements (the kept path's
    /// prior `(anchors, subpath_starts, subpath_open)` triple verbatim,
    /// the other element through the same `NodeSpec` capture RemoveNode
    /// always takes). Non-path, closed, or multi-contour inputs are
    /// rejected with an honest error and mutate nothing.
    JoinPaths {
        kept: NodeId,
        other: NodeId,
    },
    /// B-18 nested content (InDesign **paste-into**) — nest an
    /// existing TOP-LEVEL page item inside a container Rectangle /
    /// Oval / Polygon. The child leaves `frames_in_order` (its z slot
    /// is captured into the inverse) and joins the container's
    /// `Spread::nested_children` entry; the renderer then paints it
    /// clipped by the container's outline. **Geometry is preserved in
    /// document (spread) space**: the child's `item_transform` is not
    /// touched — the model stores nested transforms composed into
    /// spread space (the group-member convention), and the writer
    /// derives IDML's parent-relative form on export. `child_index`
    /// is the slot within the container's child list — inverse-only
    /// (redo restores the exact slot); `None` appends on top,
    /// InDesign's paste order. Validation (apply): container and
    /// child exist in the SAME spread, the container kind is
    /// Rectangle/Oval/Polygon, the child is a leaf page item
    /// (groups stay top-level — B-18 residual), the child is
    /// currently top-level (not grouped, not already nested), and
    /// nesting introduces no cycle. Inverse:
    /// `ReleaseFrom { child, restore_slot }` — one Cmd-Z pops the
    /// child back to its exact stacking position.
    PasteInto {
        container: NodeId,
        child: NodeId,
        #[serde(default)]
        child_index: Option<usize>,
    },
    /// B-18 — the inverse gesture: pop a nested child out of its
    /// container back to top level, world transform preserved (the
    /// stored transform is already spread-space, so the release is
    /// pure bookkeeping — the item does not move on canvas).
    /// `restore_slot` is the `frames_in_order` slot to re-insert at —
    /// inverse-only (undo-of-pasteInto restores the exact stacking
    /// position); `None` appends on top. Inverse:
    /// `PasteInto { container, child, child_index }` with the host
    /// and slot captured at apply time.
    ReleaseFrom {
        child: NodeId,
        #[serde(default)]
        restore_slot: Option<usize>,
    },
    /// C-28 — make an existing TOP-LEVEL page item the OPACITY MASK of
    /// another item on the same spread. The mask item leaves
    /// `frames_in_order` (its z slot is captured into the inverse) and
    /// joins the target's `Spread::opacity_masks` entry; the renderer
    /// then paints the target under a soft mask whose coverage comes
    /// from the mask item's artwork. Unlike `PasteInto` — a hard
    /// binary clip — this is CONTINUOUS coverage, so a black→white
    /// gradient fades the target out.
    ///
    /// **Geometry is untouched on both sides** (same convention as
    /// `PasteInto`): the mask covers what it geometrically overlaps.
    /// Validation (apply): both items exist on the SAME spread; both
    /// are Rectangle / Oval / GraphicLine / Polygon (a TextFrame's
    /// glyphs are emitted outside the mask bracket, so it is rejected
    /// with an error saying so); they are not the same item; the mask
    /// item is currently top-level (not grouped, not pasted-in, not
    /// already a mask); and the target carries no mask yet. Inverse:
    /// `ReleaseOpacityMask { target, restore_slot }` — one Cmd-Z pops
    /// the artwork back to its exact stacking position.
    ApplyOpacityMask {
        target: NodeId,
        mask: NodeId,
        #[serde(default)]
        mask_type: OpacityMaskMode,
        #[serde(default)]
        invert: bool,
        /// Illustrator's Clip (`paged_model::OpacityMask::clip`); on by
        /// default.
        #[serde(default = "crate::operation::default_true")]
        clip: bool,
    },
    /// C-28 — the inverse gesture: drop the mask relation and pop the
    /// artwork back to top level, world transform preserved (the
    /// stored transform was never touched, so nothing moves on
    /// canvas — the artwork simply becomes its own visible object
    /// again, exactly like Illustrator's Release Opacity Mask).
    /// `restore_slot` is **inverse-only**; `None` stacks on top.
    /// Inverse: `ApplyOpacityMask` with the mask id, mode and invert
    /// flag captured at apply time.
    ReleaseOpacityMask {
        target: NodeId,
        #[serde(default)]
        restore_slot: Option<usize>,
    },
    /// C-29 — attach an EXISTING story to an EXISTING path element,
    /// producing the `<TextPath>` the renderer already consumes
    /// (InDesign's Type on a Path). `host` must be a Rectangle /
    /// GraphicLine / Polygon — the kinds that carry `text_paths` and
    /// that the renderer's text-path pass walks. Validation (apply):
    /// the host exists and is one of those kinds; the story exists;
    /// the story is not already flowing into a text frame or onto
    /// another path (one story, one flow). Inverse:
    /// `DetachTextFromPath { host, index, restore }`.
    AttachTextToPath {
        host: NodeId,
        story_id: String,
        #[serde(default)]
        spec: TextPathSpec,
    },
    /// C-29 — remove a `<TextPath>` link from its host. **The story
    /// survives**: `AttachTextToPath` only ever *linked* an existing
    /// story, so unlinking is its exact inverse (InDesign's "Delete
    /// Type from Path" also deletes the text — the right gesture, but
    /// the wrong inverse, since it would destroy content the apply
    /// never created). `index` and `restore` are **inverse-only**:
    /// `index` names the slot on hosts carrying more than one
    /// `<TextPath>`, `restore` carries the removed entry's knobs so
    /// redo re-creates it identically. A user-initiated detach passes
    /// `None` for both and takes slot 0. Inverse:
    /// `AttachTextToPath` with the story id + knobs captured at apply
    /// time — or, for an entry those knobs do not rebuild (an imported
    /// one holding its `Self`, `PathEffect` or `PathAlignment`, or one
    /// that is not the host's last), the host's snapshot
    /// (`ExpandAppearance { restore }`).
    DetachTextFromPath {
        host: NodeId,
        #[serde(default)]
        index: Option<usize>,
        #[serde(default)]
        restore: Option<TextPathSpec>,
    },
    /// W0.5 — thread two text frames: rewrite `from`'s
    /// `NextTextFrame` to point at `to` so the story reflows into
    /// `to` on overflow. Validation (apply): both frames exist; `to`
    /// owns no story content of its own (InDesign only threads into
    /// empty frames); the link must not create a cycle (walk the
    /// existing chain). Invalidation: the story reflows. Inverse:
    /// `UnlinkFrames { frame: from }` (with the prior `next_text_frame`
    /// captured so undo restores any pre-existing link target).
    LinkFrames {
        from: String,
        to: String,
    },
    /// W0.5 — break the thread leaving `frame`: clear its
    /// `NextTextFrame`. Inverse re-links to the captured prior target
    /// via `LinkFrames`. The `prev_next` field is **inverse-only** —
    /// when set, `apply` restores `frame.next_text_frame` to it
    /// instead of clearing (so `UnlinkFrames` can serve as
    /// `LinkFrames`'s undo without a separate variant).
    UnlinkFrames {
        frame: String,
        #[serde(default)]
        prev_next: Option<String>,
        /// Inverse-only, and the other half of undoing a link.
        ///
        /// Threading is two facts, not one: the source points forward
        /// AND the target joins the source's story. Undo therefore has
        /// to put the target back on its own story, or the frame keeps
        /// rendering content it is no longer threaded to.
        ///
        /// `(target, parent_story, reserved)` — the story the target
        /// carried BEFORE the link. Absent on a user-initiated unlink,
        /// which has nothing to restore.
        #[serde(default)]
        restore_target: Option<(String, Option<String>, Option<String>)>,
    },
    /// W0.5 — apply a named paragraph or character style to a story
    /// range. Delegates to the same run/paragraph splitter as
    /// `SetProperty(AppliedCharacterStyle / AppliedParagraphStyle)`;
    /// the inverse is a `Batch` of per-segment style restorations the
    /// splitter captures. `scope` picks character- vs paragraph-level.
    ApplyStyle {
        story_id: String,
        start: u32,
        end: u32,
        /// `ParagraphStyle/<id>` or `CharacterStyle/<id>` ref.
        style: String,
        scope: StyleScope,
        /// v55 — cell qualifier. `None` ⇒ `[start, end)` addresses the story's
        /// BODY paragraphs; `Some` ⇒ it addresses the named table cell's own
        /// paragraph stream (cell-local offsets), mirroring `InsertText.cell`.
        /// Closes the "cell text can only pour at the default formatting" gap.
        #[serde(default)]
        cell: Option<CellAddr>,
        /// v65 — paragraph address (RFI C-53). `Some(i)` at paragraph scope
        /// styles exactly paragraph `i` of the stream (body, or `cell`'s own)
        /// and ignores `[start, end)`. It is the only way to name ONE empty
        /// paragraph: in the contiguous character space consecutive empty
        /// paragraphs share an offset.
        #[serde(default)]
        paragraph: Option<u32>,
    },
    /// W0.5 — insert a field marker (e.g. the auto current-page-number
    /// marker, U+E018) into a story at a character offset. v1 supports
    /// `PageNumber` only; `field` is extensible. Implemented as a
    /// single-character text insertion, so the inverse is a
    /// `DeleteRange` of that one character.
    InsertField {
        story_id: String,
        offset: u32,
        field: FieldKind,
        /// v69 — the insertion point in the `ContentSelection` unit
        /// (UTF-8 bytes plus one synthetic `\n` per paragraph boundary —
        /// the unit `insertText` and the editor's text caret use). When
        /// present it REPLACES `offset`: the engine converts it against the
        /// story as it is at apply time (so a batch that typed first still
        /// lands right) and echoes the resolved char `offset`. Lets a caller
        /// holding a caret place a field without converting units itself.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content_offset: Option<u32>,
    },
    /// W0.5 — inverse-only companion to `InsertField`: remove the
    /// single field-marker character at `offset` (for a
    /// `FieldKind::Placeholder`, remove the whole tagged run starting
    /// at `offset`). Inverse re-inserts it via `InsertField`; for a
    /// placeholder the inverse captures the run's CURRENT value so a
    /// delete after re-resolution undoes faithfully.
    DeleteField {
        story_id: String,
        offset: u32,
        field: FieldKind,
    },
    /// v52 — insert an image-bearing anchored Rectangle into a story,
    /// anchored at the paragraph containing character `offset`. Sizes the
    /// frame `width`×`height` pt and sets `image_uri` as the frame's image
    /// link (the renderer's existing anchored-Rectangle image path, see
    /// `paged-renderer` `anchored.rs`, draws it inline). `self_id` is minted
    /// by the wire layer so the outcome can report a `createdId`. The inverse
    /// is a `RemoveAnchoredFrame` of that id. This is the CREATE door the
    /// anchored-object model always lacked (parse + render + property edits
    /// already existed).
    InsertAnchoredFrame {
        story_id: String,
        offset: u32,
        width: f32,
        height: f32,
        #[serde(default)]
        image_uri: Option<String>,
        self_id: String,
        /// v65 — paragraph address (RFI C-53). `Some(i)` anchors the frame
        /// in paragraph `i` of the story; `offset` stays the story offset
        /// and is clamped into that paragraph. An empty paragraph (a
        /// picture alone on its line) has no offset of its own otherwise.
        #[serde(default)]
        paragraph: Option<u32>,
        /// Engine ADR 1050 — a graphic frame (the v52 default) or a TEXT
        /// frame holding its own story, `frame_story`.
        #[serde(default)]
        frame_kind: AnchoredFrameInsertKind,
        /// Engine ADR 1050 — the story a text frame holds, minted by the
        /// wire layer. Created empty when it does not exist (the insert's
        /// inverse then removes it again); an existing story is attached,
        /// which is how the undo of a removal gets its text back.
        #[serde(default)]
        frame_story: Option<String>,
        /// Engine ADR 1050 — wrap, z-order, overlap and a text frame's
        /// insets. `None`: none of them (the v52 frame).
        #[serde(default)]
        layout: Option<AnchoredLayoutSpec>,
        /// Inverse-only: the whole frame a `RemoveAnchoredFrame` took out
        /// (JSON of `paged_model::AnchoredFrame`), put back verbatim — its
        /// anchoring settings, look and layout included. Wins over the
        /// fields above.
        #[serde(default)]
        restore: Option<String>,
        /// Engine ADR 1050 — the table cell whose paragraphs `paragraph`
        /// and `offset` address (a picture in a cell); `None`: the story's
        /// body.
        #[serde(default)]
        cell: Option<CellAddr>,
    },
    /// v52 — inverse-only companion to `InsertAnchoredFrame`: remove the
    /// anchored frame `self_id` from whichever paragraph of `story_id` holds
    /// it. The inverse re-inserts it (carrying its size + image link).
    RemoveAnchoredFrame {
        story_id: String,
        self_id: String,
    },
    /// v53 — the hyperlink CREATE door. Tag the runs of `story_id` in
    /// `[start, end)` (contiguous char offsets — the `apply::character`
    /// address space) with `source_id`, and register the two designmap
    /// resources a native clickable link needs: a `Hyperlink` (whose
    /// `source` is `source_id`, `destination` is `dest_id`) and a
    /// `HyperlinkDestination::Url(url)` under `dest_id`. All three ids are
    /// minted by the wire layer (mirroring `InsertAnchoredFrame`); the
    /// renderer's existing `links.rs` resolution (run → `Hyperlink.source`
    /// → `destination` → URL) then makes the span clickable. The
    /// hyperlink-object model (parse + render) already existed; this is the
    /// CREATE mutation it lacked. Inverse: `RemoveHyperlink`.
    InsertHyperlink {
        story_id: String,
        start: u32,
        end: u32,
        url: String,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
        /// v70 — a link to this page (its `Self` id) rather than `url`.
        #[serde(default)]
        page: Option<String>,
    },
    /// v0.71.13 — insert a footnote (ADR 163): its reference at contiguous
    /// story char `offset` (a reference marker character) and the note,
    /// whose text opens with its number and the document's separator,
    /// then `text`. `footnote_id` is the note's `Self`. `restore` is
    /// inverse-only: the removed note's paragraphs (JSON), put back as
    /// they were. Inverse: `RemoveFootnote`.
    InsertFootnote {
        story_id: String,
        offset: u32,
        /// The paragraph `offset` stands in, when it names one: the end of
        /// a paragraph and the start of the next share an offset.
        #[serde(default)]
        paragraph: Option<u32>,
        footnote_id: String,
        text: String,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v0.71.13 — remove a footnote: its reference marker and the note.
    /// Inverse: `InsertFootnote` carrying the note's paragraphs.
    RemoveFootnote {
        story_id: String,
        footnote_id: String,
    },
    /// v72 — insert an editorial note (ADR 172): its place, a
    /// [`paged_model::NOTE_MARKER`] character, at contiguous story char
    /// `offset` (the `InsertFootnote` address space), and note `note_id`
    /// with `text` (paragraphs separated by U+000D), `user` as its
    /// `UserName` and `date` as its creation and modification dates.
    /// `restore` is inverse-only: the deleted note (JSON), put back as it
    /// was. Inverse: `DeleteNote`.
    InsertNote {
        story_id: String,
        offset: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        note_id: String,
        text: String,
        #[serde(default)]
        user: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v72 — set note `note_id`'s text and its modification date, both
    /// verbatim (`None` clears the date). Inverse: `EditNote` with what it
    /// replaced.
    EditNote {
        note_id: String,
        text: String,
        #[serde(default)]
        modification_date: Option<String>,
    },
    /// v72 — delete note `note_id` and its place. Inverse: `InsertNote`
    /// carrying the note.
    DeleteNote {
        note_id: String,
    },
    /// v74 — accept the tracked deletion whose place stands at contiguous
    /// story char `offset` (D-01): the text stays deleted, the change goes.
    /// Inverse: `RestoreTrackedChange`.
    AcceptTrackedChange {
        story_id: String,
        offset: u32,
    },
    /// v74 — reject the tracked deletion at `offset` (D-01): its text comes
    /// back where its place stood. Inverse: `RestoreTrackedChange`.
    RejectTrackedChange {
        story_id: String,
        offset: u32,
    },
    /// v74 — inverse-only: take out the `remove` chars at `offset` and put
    /// tracked deletion `change` (JSON) and its place back there. Inverse:
    /// the accept or reject it undoes.
    RestoreTrackedChange {
        story_id: String,
        offset: u32,
        remove: u32,
        change: String,
    },
    /// Engine ADR 1040 — record tracked change `change` over story chars
    /// `[start, end)` (of `cell`'s stream when set), or on paragraph
    /// `paragraph` for the paragraph kinds. What an importer writes for
    /// Word's `w:ins` / `w:del` / `w:rPrChange` / `w:pPrChange`, and what a
    /// tracked edit lowers to. Inverse: `RestoreParagraphs`.
    RecordChange {
        story_id: String,
        #[serde(default)]
        cell: Option<CellAddr>,
        start: u32,
        end: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        change: ChangeSpec,
    },
    /// Engine ADR 1040 — accept tracked change `id` (all its runs and
    /// marks), every change by `author`, or every change; in story
    /// `story_id` only when set. An insertion's text stays, a deletion's
    /// goes, a formatting change keeps the new formatting. Inverse: the
    /// stories restored (`RestoreStoryReview`).
    AcceptChange {
        #[serde(default)]
        story_id: Option<String>,
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        author: Option<String>,
    },
    /// Engine ADR 1040 — reject: an insertion's text goes, a deletion's
    /// stays, a formatting change puts the formatting before it back.
    /// Scoped as `AcceptChange`.
    RejectChange {
        #[serde(default)]
        story_id: Option<String>,
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        author: Option<String>,
    },
    /// Engine ADR 1020 — a comment on story chars `[start, end)`; with
    /// `comment.parentId` a reply (the range is the thread's). The id is
    /// `comment.id` (the canvas mints one when absent). Inverse:
    /// `RestoreStoryReview`.
    InsertComment {
        story_id: String,
        #[serde(default)]
        cell: Option<CellAddr>,
        start: u32,
        end: u32,
        comment: CommentSpec,
    },
    /// Engine ADR 1020 — Resolve (or reopen) comment `comment_id`'s
    /// thread. Inverse: `RestoreStoryReview`.
    ResolveComment {
        comment_id: String,
        resolved: bool,
    },
    /// Engine ADR 1020 — delete comment `comment_id`: a root takes its
    /// replies and its range. Inverse: `RestoreStoryReview`.
    DeleteComment {
        comment_id: String,
    },
    /// Engine ADR 1020 — rewrite comment `comment_id`'s text (and date).
    /// Inverse: `RestoreStoryReview`.
    EditComment {
        comment_id: String,
        text: String,
        #[serde(default)]
        date: Option<String>,
    },
    // rides v78 (added before first consumer sync): the ADR 1055 comment threads.
    /// Engine ADR 1055 — a comment thread on something other than a text
    /// range: a page item, a page point, a region or a module address. The
    /// root is `comment`; its id is the thread's. Inverse:
    /// `RestoreCommentThreads`.
    InsertCommentThread {
        anchor: CommentAnchorSpec,
        /// `"comment"` (default) or `"note"`.
        #[serde(default)]
        thread_kind: Option<String>,
        comment: CommentSpec,
    },
    /// Engine ADR 1055 — a reply in thread `thread_id` (a document thread;
    /// a text thread is replied to with `InsertComment` and a `parentId`).
    /// A note takes no replies. Inverse: `RestoreCommentThreads`.
    ReplyCommentThread {
        thread_id: String,
        comment: CommentSpec,
    },
    /// Engine ADR 1055 — move thread `thread_id` to a new anchor (also how a
    /// thread whose target was deleted is re-anchored). Inverse:
    /// `RestoreCommentThreads`.
    SetCommentAnchor {
        thread_id: String,
        anchor: CommentAnchorSpec,
    },
    /// Engine ADR 1055 — add or update an author of the people list.
    /// Inverse: `RestoreCommentThreads`.
    SetPerson {
        person: PersonSpec,
    },
    /// Engine ADR 1056 — replace the document's theme (colour slots, font
    /// scheme) with `theme`, keeping the source part of the theme it replaces
    /// (the format scheme lives there) and marking the theme edited. The
    /// swatches that follow a theme slot take their new colours in the same
    /// step. Inverse: `RestoreTheme`.
    SetTheme {
        theme: ThemeSpec,
    },
    /// Engine ADR 1056 — set the colour of theme slot `slot` (`dk1` …
    /// `folHlink`) to `value` (`RRGGBB`). Needs a theme. Inverse: `RestoreTheme`.
    SetThemeColor {
        slot: String,
        value: String,
    },
    /// Engine ADR 1056 — set the `major` (headings) or `minor` (body) font
    /// set of the theme. Needs a theme. Inverse: `RestoreTheme`.
    SetThemeFonts {
        which: String,
        fonts: ThemeFontsSpec,
    },
    /// Inverse-only (engine ADR 1056) — set the document's theme to what it
    /// was (`None`: no theme). Its inverse carries what it replaced.
    RestoreTheme {
        #[serde(default)]
        theme_json: Option<String>,
        /// The `[id, value]` pairs of the swatches that follow a theme slot,
        /// as they were (JSON); `None` leaves the swatches alone.
        #[serde(default)]
        swatches_json: Option<String>,
        /// Engine ADR 1057 — every swatch's `[id, themeRef, value]` as it was
        /// (JSON); `None` leaves the swatches' references alone.
        #[serde(default)]
        refs_json: Option<String>,
        /// Engine ADR 1057 — the styles' `[kind, id, font, fontRef]` as they
        /// were (JSON); `None` leaves the styles alone.
        #[serde(default)]
        styles_json: Option<String>,
    },
    /// Engine ADR 1057 — make a theme from swatches: each `slots` entry sets
    /// a slot to its (plain RGB) swatch's colour and the swatch follows it;
    /// with `relink`, every other plain RGB swatch that is an exact Office
    /// tint of a slot follows that slot with the tint. Refused when the
    /// document has a theme. Inverse: `RestoreTheme`.
    CreateThemeFromSwatches {
        #[serde(default)]
        name: String,
        slots: Vec<ThemeSlotSwatchSpec>,
        #[serde(default)]
        relink: bool,
    },
    /// Engine ADR 1057 — make a paragraph or character style follow the
    /// theme's `major` or `minor` font (its face becomes that set's Latin
    /// face now and after every theme change), or with `which` absent stop
    /// following (the face stays). Inverse: `RestoreTheme`.
    SetStyleThemeFont {
        collection: StyleCollection,
        style_id: String,
        #[serde(default)]
        which: Option<String>,
    },
    /// Inverse-only (engine ADR 1055) — set the document's comment threads
    /// and people list to what they were. Its inverse carries what it replaced.
    RestoreCommentThreads {
        threads_json: String,
        people_json: String,
    },
    /// Inverse-only (engines ADR 1040 / 1020) — set story `story_id`'s
    /// paragraphs (when `paragraphs_json` is set) and comment threads to
    /// what they were. Its inverse carries what it replaced.
    RestoreStoryReview {
        story_id: String,
        #[serde(default)]
        paragraphs_json: Option<String>,
        comments_json: String,
    },
    /// v72 — create bookmark `bookmark_id` named `name` (ADR 173) under
    /// `parent` (the top level when `None`) at `index` among its children
    /// (the end when `None`), going to destination `destination` or else
    /// to page `page` through a new page destination `dest_id`. Inverse:
    /// `RestoreBookmarks`.
    CreateBookmark {
        bookmark_id: String,
        name: String,
        #[serde(default)]
        parent: Option<String>,
        #[serde(default)]
        index: Option<u32>,
        #[serde(default)]
        destination: Option<String>,
        #[serde(default)]
        page: Option<String>,
        dest_id: String,
    },
    /// v72 — delete bookmark `bookmark_id`, the bookmarks under it and the
    /// page destinations nothing else goes to. Inverse: `RestoreBookmarks`.
    DeleteBookmark {
        bookmark_id: String,
    },
    /// v72 — rename bookmark `bookmark_id`. Inverse: `RestoreBookmarks`.
    RenameBookmark {
        bookmark_id: String,
        name: String,
    },
    /// v72 — move bookmark `bookmark_id` and the bookmarks under it under
    /// `parent` (the top level when `None`) at `index` among its children
    /// (the end when `None`). Inverse: `RestoreBookmarks`.
    MoveBookmark {
        bookmark_id: String,
        #[serde(default)]
        parent: Option<String>,
        #[serde(default)]
        index: Option<u32>,
    },
    /// v73 — insert an endnote (ADR 174): its reference at contiguous
    /// story char `offset` (an endnote reference character) and its range
    /// `range_id` in the endnote story, after the range of the reference
    /// before it (the opening mark, its number, the separator, `text`, the
    /// closing mark). `restore` is inverse-only: the deleted note (JSON),
    /// put back as it was. The document must hold an endnote story
    /// (`CreateEndnoteStory`). Inverse: `DeleteEndnote`.
    InsertEndnote {
        story_id: String,
        offset: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        endnote_id: String,
        range_id: String,
        text: String,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v73 — delete endnote `endnote_id`: its reference and its range, with
    /// the break before it. Inverse: `InsertEndnote` carrying the note.
    DeleteEndnote {
        endnote_id: String,
    },
    /// v73 — the endnote story a first endnote makes (ADR 174): a page at
    /// the end (`spread_id` / `page_id`, minted when `None`), text frame
    /// `frame_id` over its margin box as the `<EndnoteTextFrame>`, and story
    /// `story_id` in it, the endnote story, holding the title. Inverse: the
    /// frame's and the page's removal.
    CreateEndnoteStory {
        #[serde(default)]
        spread_id: Option<String>,
        #[serde(default)]
        page_id: Option<String>,
        frame_id: String,
        story_id: String,
    },
    /// v72 — inverse-only: put the bookmarks, their nesting and the
    /// hyperlink destinations back as captured (`state`, JSON). Inverse:
    /// another `RestoreBookmarks`.
    RestoreBookmarks {
        state: String,
    },
    /// v53 — inverse-only companion to `InsertHyperlink`: clear the
    /// `hyperlink_source == source_id` tag from every run of `story_id` and
    /// drop the `Hyperlink`/`HyperlinkDestination` addressed by
    /// `hyperlink_id`/`dest_id`. The inverse re-creates the link (carrying
    /// the span it was tagged over + the URL).
    RemoveHyperlink {
        story_id: String,
        start: u32,
        end: u32,
        url: String,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
        /// v70 — the page the link went to, so the inverse recreates it.
        #[serde(default)]
        page: Option<String>,
    },
    /// Engine ADR 1026 — make page item `item_id` the source of a new
    /// hyperlink (a `HyperlinkPageItemSource`) to `url`, or to page `page`
    /// when given: a clickable shape, a PowerPoint shape's click action.
    /// Inverse: `DeleteHyperlink`, which removes the source with the link.
    InsertItemHyperlink {
        item_id: String,
        url: String,
        #[serde(default)]
        page: Option<String>,
        #[serde(default)]
        name: Option<String>,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
    },
    /// v0.71.13 — delete hyperlink `hyperlink_id` of any origin (ADR 164):
    /// every run its source tags stops linking, the record goes, and so
    /// does its URL or page destination when nothing else points at it.
    /// Inverse: `RestoreHyperlink`.
    DeleteHyperlink {
        hyperlink_id: String,
    },
    /// v0.71.13 — edit hyperlink `hyperlink_id` (ADR 164): `name` renames it
    /// (empty clears it); `page` or else `url` sends it somewhere new,
    /// rewriting its own destination of that kind in place, or moving it to
    /// a new destination `dest_id` when its destination is shared, a text
    /// anchor or of the other kind. Inverse: `RestoreHyperlink`.
    EditHyperlink {
        hyperlink_id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        url: Option<String>,
        #[serde(default)]
        page: Option<String>,
        dest_id: String,
    },
    /// v0.71.13 — inverse-only: put a hyperlink back as captured (`state`, JSON):
    /// the record where it stood, its destinations as they were, and its
    /// source tag over the same runs. Inverse: another `RestoreHyperlink`.
    RestoreHyperlink {
        state: String,
    },
    /// v43 (D-01) — update the cached display value of the
    /// `FieldKind::Placeholder` run containing the story char
    /// `offset` (offsets come fresh from the
    /// `RequestDocumentPlaceholders` read door; the echoed op and its
    /// inverse are normalised to the run's START offset). `value:
    /// None` returns the field to its unresolved `<key>` display.
    /// Re-resolving is ONE undoable step: the inverse carries the
    /// prior value. The hosting story reflows.
    SetFieldValue {
        story_id: String,
        offset: u32,
        #[serde(default)]
        value: Option<String>,
    },
    /// v43 (D-14) — place (or clear) an image asset on a graphic
    /// frame. `frame` must be a Rectangle / Oval / Polygon. Sets the
    /// frame's `image_link` (the same `LinkResourceURI` lane parsed
    /// placed images use — the renderer resolves it through
    /// `AssetResolver::resolve_image` and renders the image iff the
    /// resolver serves the uri; an unreachable uri leaves the frame
    /// rendering exactly as before). `image_uri: None` clears the
    /// link (the inverse lane for place-onto-empty). `fit` writes the
    /// IDML `FittingOnEmptyFrame` vocabulary (`Proportionally` |
    /// `FillProportionally` | `FitContentToFrame` | `ContentAwareFit`;
    /// the same strings `PropertyPath::FrameFittingType` reads/writes,
    /// Rectangle-only — IDML nests `<FrameFittingOption>` only there):
    /// `Some("")` clears, `None` leaves the fitting untouched. Inverse
    /// restores the prior link/fit.
    PlaceImage {
        frame: NodeId,
        #[serde(default)]
        image_uri: Option<String>,
        #[serde(default)]
        fit: Option<String>,
    },
    /// C-1 Stage B (pixel save-back) — replace a placed graphic frame's
    /// INLINE image bytes (the decoded `image_bytes` lane the renderer
    /// prefers over a `<Link>` uri). The companion to the per-drag
    /// `SubmitPixelLayer` preview: where that ephemerally composites tiles
    /// over the frame during a gesture, this COMMITS the processed result
    /// as a single undoable document mutation. `frame` must be a Rectangle
    /// / Oval / Polygon. `bytes: Some(_)` installs the new inline payload
    /// (typically a freshly-encoded PNG/JPEG from the plugin pipeline) and
    /// marks the frame an image element (`has_image_element = true`) so it
    /// renders even when no `<Image>` was parsed; `bytes: None` clears the
    /// inline payload (the save-back-of-a-delete lane). The apply layer
    /// captures the prior bytes + prior `has_image_element` so the inverse
    /// (another `ReplaceImageBytes`, carrying `prior_has_image_element`)
    /// restores them losslessly — was-absent restores to absent. Does NOT
    /// touch `image_link` / `image_item_transform`: bytes outrank the link
    /// in the renderer (the same precedence parsed inline-CDATA images
    /// get), and the transform stays so the bytes land in the same place.
    ReplaceImageBytes {
        frame: NodeId,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        bytes: Option<Vec<u8>>,
        /// Inverse-only: the frame's `has_image_element` flag BEFORE the
        /// op, restored by the inverse. `None` on a forward op (the apply
        /// layer always sets it true; the inverse carries the captured
        /// prior). A forward op MAY also set it explicitly — the apply
        /// layer treats `None` as "true" for the forward direction.
        #[serde(default)]
        prior_has_image_element: Option<bool>,
    },
    /// Engine ADR 1308 — relink a placed picture: SET the graphic frame's
    /// link source (`image_uri`, IDML `LinkResourceURI`), its embedded
    /// bytes (`bytes`, the inline lane the renderer prefers over the link:
    /// the new source's contents when the host has them, absent to let the
    /// link draw), the picture's transform inside the frame
    /// (`image_transform`, IDML `<Image ItemTransform>`) and the link's
    /// recorded metadata (`metadata_json`, an `ImageMetadata` as JSON;
    /// absent drops the old source's colour space and ppi), in one step.
    /// Every field is set as given (absent clears), so the inverse is the
    /// same op with the values it replaced. The frame's box, path and
    /// fitting are untouched. `frame` is a Rectangle / Oval / Polygon.
    RelinkImage {
        frame: NodeId,
        #[serde(default)]
        image_uri: Option<String>,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        bytes: Option<Vec<u8>>,
        #[serde(default)]
        image_transform: Option<[f32; 6]>,
        #[serde(default)]
        metadata_json: Option<String>,
        /// Inverse-only: the frame's `has_image_element` to restore;
        /// absent (a forward relink) makes it an image frame.
        #[serde(default)]
        has_image_element: Option<bool>,
    },
    /// W0.5 — insert a ruler guide on the spread `spread_id`.
    /// `position` is the page-local coordinate on the perpendicular
    /// axis (x for Vertical, y for Horizontal); `page_index` is the
    /// zero-based page within the spread. `guide_id` is normally
    /// `None` (apply mints a deterministic `Guide/u<n>` recorded on
    /// the op echo); set verbatim by the inverse so redo re-creates
    /// the same id. Inverse: `DeleteGuide`.
    InsertGuide {
        spread_id: String,
        orientation: GuideOrientationSpec,
        position: f32,
        #[serde(default)]
        page_index: u32,
        #[serde(default)]
        guide_id: Option<String>,
    },
    /// W0.5 — move an existing guide to a new perpendicular-axis
    /// position. Inverse carries the prior position.
    MoveGuide {
        guide_id: String,
        position: f32,
    },
    /// W0.5 — delete a guide. Apply captures the full guide for the
    /// inverse (`InsertGuide` restores it at its original id/spread).
    DeleteGuide {
        guide_id: String,
    },
    /// W0.5 — flip a `<Condition>`'s `Visible` flag in the document
    /// condition table. Conditional text changes layout, so the whole
    /// document reflows. Inverse carries the prior visibility.
    SetConditionVisible {
        condition: String,
        visible: bool,
    },
    /// ADR 026 — set or clear (`None`) a story's grow rule: the
    /// chain gets generated pages while it oversets. The pages are derived
    /// at layout, so the inverse is simply the prior rule.
    SetFlowGrowRule {
        story_id: String,
        rule: Option<paged_model::FlowGrowRule>,
    },
    /// W0.5 — make every condition referenced by the named
    /// `<ConditionSet>` visible and every other condition hidden (the
    /// "show only this set" affordance). Apply captures the full prior
    /// visibility map so the inverse (`RestoreConditionVisibility`)
    /// can undo it in one step.
    ActivateConditionSet {
        set: String,
    },
    /// W0.5 — inverse-only companion to `ActivateConditionSet`:
    /// restore each listed condition's prior `Visible` flag.
    RestoreConditionVisibility {
        /// `(condition_id, prior_visible)` pairs.
        states: Vec<(String, bool)>,
    },
    /// W0.5 — set a page's `AppliedMaster` ref. `None` detaches the
    /// master ([None]). Inverse carries the prior master ref.
    ApplyMasterToPage {
        page: String,
        #[serde(default)]
        master: Option<String>,
    },
    /// v70 — a new master spread `master_id`: one page of the given size,
    /// or (with `duplicate_of`) a copy of that master with fresh ids for
    /// its pages and items. `restore_json` is echo/redo-only (the created
    /// master, so redo recreates its exact ids). Inverse: `DeleteMaster`.
    CreateMaster {
        master_id: String,
        #[serde(default)]
        name: Option<String>,
        width_pt: f32,
        height_pt: f32,
        #[serde(default)]
        duplicate_of: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// v70 — remove a master no page applies (refused otherwise).
    /// Inverse: `RestoreMaster` with the removed master.
    DeleteMaster {
        master_id: String,
    },
    /// v70 — `DeleteMaster`'s inverse: put back a removed master exactly.
    RestoreMaster {
        master_json: String,
    },
    /// v70 — set (or with `None` clear) a master's name. Inverse: the
    /// previous name.
    RenameMaster {
        master_id: String,
        #[serde(default)]
        name: Option<String>,
    },
    /// Engine ADR 1026 — set page `page`'s `OverrideList` (a body page's or
    /// a master page's): the master items it hides, because the page holds
    /// its own copies of them or does not show them. Duplicates are
    /// dropped. Inverse: the previous list.
    SetPageOverrides {
        page: String,
        overrides: Vec<String>,
    },
    /// Engine ADR 1026 — override master items on body page `page`
    /// (InDesign's Override; a PowerPoint slide's placeholder): copy
    /// `items`, all on one master the page shows, onto the page's spread
    /// where the master draws them, with their stories, labels and styles,
    /// and add them to the page's `OverrideList`. `ids` / `story_ids` are
    /// the copies' ids as `InsertSnippet` takes them (both empty: minted).
    /// `empty_text` empties the copies' stories, keeping the first
    /// paragraph's and first run's formatting (a new slide's placeholders,
    /// whose master text is a prompt). Inverse: the paste's
    /// `RemoveSnippet` and the previous list.
    OverrideMasterItems {
        page: String,
        items: Vec<String>,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        empty_text: bool,
    },
    /// v70 — apply `op` to the items of master spread `master_id` (its
    /// `Self` id): the master is the only spread `op` sees, so every item,
    /// text and style operation edits a layout's logo or footer as it
    /// would a page's. Page- and spread-structure ops are refused inside
    /// it. Inverse: `OnMaster` around the inner inverse.
    OnMaster {
        master_id: String,
        op: Box<Operation>,
    },
    /// v70 — move a page (its single-page spread) to follow
    /// `after_page_id`, or to the front when `None`: the slide sorter's
    /// reorder. The spreads restack in their new order when they were
    /// stacked; spreads that share one position keep it. Inverse:
    /// `SetSpreadOrder` with the previous order and transforms. In a
    /// facing document (engine ADR 1312, amendment 2026-11-14) any page
    /// moves with what sits on it and the pages re-pair; inverse
    /// `RestoreSpreads`.
    MovePage {
        page_id: String,
        #[serde(default)]
        after_page_id: Option<String>,
    },
    /// v70 — put the document's spreads in exactly this order, each with
    /// the transform given. `MovePage`'s inverse (and this op's own); every
    /// spread must be named once.
    SetSpreadOrder {
        spreads: Vec<SpreadPlacement>,
    },
    /// W0.5 — duplicate a single-page spread (the page plus every page
    /// item) immediately after the source, minting fresh self ids for
    /// the clone. Each text frame's story is COPIED (D-23), and every
    /// side map keyed by `Self` (margins, labels, …) follows the clone.
    /// Inverse: `RemovePageClone`. In a facing document (engine ADR 1312,
    /// amendment 2026-11-14) any page is copied, with what sits on it, and
    /// the pages re-pair; inverse `RestoreSpreads` then `RemovePageClone`.
    /// `clone_spread_json` is **echo/redo-only** — the apply layer
    /// fills it with the materialised clone so redo re-creates the
    /// exact ids and geometry.
    DuplicatePage {
        page: String,
        #[serde(default)]
        clone_spread_json: Option<String>,
    },
    /// Inverse-only (internal; paged.data D-23) — the undo of a
    /// `DuplicatePage`: remove the cloned page's spread (`cloned_page`),
    /// the story copies its frames own (`story_ids`) and the hyperlinks
    /// minted for their sources (`hyperlink_ids`). Its inverse is the
    /// `DuplicatePage` of `page` carrying the capture, so redo re-creates
    /// the exact ids.
    RemovePageClone {
        page: String,
        cloned_page: String,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        hyperlink_ids: Vec<String>,
    },
    /// W0.5 — insert a `<Section>` anchored at `at_page`. Inverse:
    /// `DeleteSection`. `self_id` is minted when `None` and echoed.
    InsertSection {
        at_page: String,
        #[serde(default)]
        prefix: Option<String>,
        #[serde(default)]
        numbering_style: Option<String>,
        #[serde(default)]
        start_at: Option<u32>,
        #[serde(default)]
        self_id: Option<String>,
    },
    /// W0.5 — edit fields of an existing `<Section>`. Each `Some`
    /// field overwrites; `None` leaves the field unchanged. Inverse
    /// carries the prior values as a full `EditSection`.
    EditSection {
        section_id: String,
        /// `Some(_)` overwrites `section_prefix` (inner `None` clears
        /// it); outer `None` leaves the prefix unchanged. The
        /// `double_option` deserialiser preserves the `Some(None)` vs
        /// `None` distinction a plain `#[serde(default)]` would lose.
        #[serde(default, deserialize_with = "double_option::deserialize")]
        prefix: Option<Option<String>>,
        #[serde(default)]
        numbering_style: Option<String>,
        /// Same double-option semantics as `prefix`.
        #[serde(default, deserialize_with = "double_option::deserialize")]
        start_at: Option<Option<u32>>,
    },
    /// v69 — document-scoped plugin metadata: set / replace / delete
    /// (`value: None`) one Label `KeyValuePair` on the DOCUMENT
    /// (`DesignMap::labels`). Same gates as the page-item carrier
    /// (`PropertyPath::PluginMetadata`): `x-paged:` key namespace, the
    /// optional `caller` namespace gate, 64 KiB, the JSON envelope. The
    /// inverse restores the prior value exactly (including "was absent"),
    /// so a plugin can name the live version of its container parts in a
    /// label that undo and redo keep true.
    SetDocumentMetadata {
        key: String,
        #[serde(default)]
        value: Option<String>,
        #[serde(default)]
        caller: Option<String>,
    },
    /// v71 — define a `<TextVariable>` (a CUSTOM text variable unless
    /// `variable_type` says otherwise). `self_id` is minted by the caller
    /// layer (`dTextVariablen<name>`, InDesign's own spelling) and must be
    /// free, and `name` unique. Inverse: `DeleteTextVariable`.
    CreateTextVariable {
        self_id: String,
        name: String,
        #[serde(default)]
        variable_type: Option<String>,
        #[serde(default)]
        contents: Option<String>,
        #[serde(default)]
        text_before: Option<String>,
        #[serde(default)]
        text_after: Option<String>,
    },
    /// v71 — remove a `<TextVariable>` definition. Refused while any
    /// story still holds an instance of it. Inverse: `CreateTextVariable`
    /// with the captured fields (the definition's other fields — date
    /// format, running-header style — are restored verbatim too).
    DeleteTextVariable {
        variable_id: String,
    },
    /// Engine ADR 1002 — define the XML tag `XMLTag/<name>` (`color`: its
    /// `TagColor`, an enumeration such as `Red`). Refused when the tag
    /// exists or the name is not an XML name. Inverse: `DeleteXmlTag`.
    CreateXmlTag {
        name: String,
        #[serde(default)]
        color: Option<String>,
    },
    /// Engine ADR 1002 — remove the definition of the XML tag `name`.
    /// Refused while an element uses it. Inverse: `RestoreXmlStructure`.
    DeleteXmlTag {
        name: String,
    },
    /// Engine ADR 1002 — tag a page item, or a story, with `tag`: a new
    /// element `self_id` under the structure's root. A text frame's element
    /// tags its story (InDesign's own rule). The tag is defined, and the
    /// root made (tagged `Root`), when missing. An item tagged already is
    /// retagged: its element keeps its id, attributes and ranges. `self_id`
    /// is minted by the caller layer. Inverse: `RestoreXmlStructure`.
    TagItem {
        item: String,
        tag: String,
        self_id: String,
    },
    /// Engine ADR 1002 — remove the element tagging a page item or a story
    /// (a text frame's: its story's), with the elements tagging the story's
    /// ranges. Inverse: `RestoreXmlStructure`.
    UntagItem {
        item: String,
    },
    /// Engine ADR 1002 — tag the story characters `[start, end)` with `tag`:
    /// a new element `self_id` inside the innermost tagged range holding
    /// them, taking in the tagged ranges they hold; one it would cut across
    /// is refused. An untagged story is tagged `Story` first, as InDesign
    /// does. Inverse: `RestoreXmlStructure`.
    TagRange {
        story_id: String,
        start: u32,
        end: u32,
        tag: String,
        self_id: String,
    },
    /// Engine ADR 1002 — remove the element `element` tagging a text range;
    /// the ranges it held stay tagged. Inverse: `RestoreXmlStructure`.
    UntagRange {
        element: String,
    },
    /// Engine ADR 1002 — set (`value: None`: remove) the attribute `name` of
    /// the XML element `element` (its id, or the page item or story it
    /// tags). Inverse: `RestoreXmlStructure`.
    SetXmlAttribute {
        element: String,
        name: String,
        #[serde(default)]
        value: Option<String>,
    },
    /// Engine ADRs 1002, 1358 — put the XML structure back as captured
    /// (`state`, JSON: tags, root, the named stories' elements, edited); an
    /// XML edit or import writes its structure with it too
    /// (`apply::xml::structure_state`). Inverse: another `RestoreXmlStructure`.
    RestoreXmlStructure {
        state: String,
    },
    /// W0.5 — inverse-only companion to `InsertSection`: remove the
    /// section by id. Inverse re-inserts it via `InsertSection` with
    /// the captured fields.
    DeleteSection {
        section_id: String,
    },

    // ---- W3.A1 — table structure --------------------------------
    // Indexed, structural table edits. Kept as top-level Operations
    // (not `SetProperty`) because `PropertyPath` is a fieldless enum
    // that can't carry a row/col index, and because row/column
    // insert/delete reshapes the cell grid (every higher row index
    // shifts) — the LinkFrames / InsertGuide precedent for
    // index-carrying structural ops. All address the table by
    // `(story_id, table_id)`; all reflow the host story.
    /// W3.A1 — set row `row`'s `SingleRowHeight` to `height` pt.
    /// `None` clears the per-row override (the row grows to fit
    /// content). Inverse carries the prior height.
    SetRowHeight {
        story_id: String,
        table_id: String,
        row: u32,
        #[serde(default)]
        height: Option<f32>,
        /// Engine ADR 1025 — `Some(false)` holds the row at exactly
        /// `height` (InDesign's `AutoGrow="false"`, Word's `hRule="exact"`),
        /// `Some(true)` lets it grow from it; `None` leaves it.
        #[serde(default)]
        auto_grow: Option<bool>,
        /// Inverse-only: put `AutoGrow` back to unset.
        #[serde(default)]
        clear_auto_grow: bool,
    },
    /// W3.A1 — set column `col`'s `SingleColumnWidth` to `width` pt.
    /// `None` clears the override. Inverse carries the prior width.
    SetColumnWidth {
        story_id: String,
        table_id: String,
        col: u32,
        #[serde(default)]
        width: Option<f32>,
    },
    /// W3.A1 — insert an empty body row at index `at` (0-based,
    /// clamped to `[0, body_row_count]`). Cells in rows ≥ `at` shift
    /// down by one; `body_row_count` increments; a fresh empty cell
    /// is minted per column. `restore` is **inverse-only**: the
    /// `DeleteTableRow` undo fills it with the captured removed row so
    /// re-insertion is byte-identical. Inverse: `DeleteTableRow` at
    /// the same index.
    InsertTableRow {
        story_id: String,
        table_id: String,
        at: u32,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W3.A1 — delete the row at index `at`. Apply captures the row's
    /// declaration + every cell originating in it into the inverse's
    /// `restore` blob so undo (`InsertTableRow { restore }`) is
    /// lossless. Cells in rows > `at` shift up by one. Rejected when
    /// `at` is out of range or the table has only one row.
    DeleteTableRow {
        story_id: String,
        table_id: String,
        at: u32,
    },
    /// W3.A1 — insert an empty column at index `at`. Cells in columns
    /// ≥ `at` shift right; `column_count` increments. `restore` is
    /// inverse-only (see `InsertTableRow`).
    InsertTableColumn {
        story_id: String,
        table_id: String,
        at: u32,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W3.A1 — delete the column at index `at`. Captures the column +
    /// its cells for the inverse, like `DeleteTableRow`.
    DeleteTableColumn {
        story_id: String,
        table_id: String,
        at: u32,
    },

    // ── W1.12a — header / footer row inserts (ride v35) ─────────────
    // IDML's `<Table HeaderRowCount="…" FooterRowCount="…">` carves the
    // row sequence into a header band (the first N rows), the body, and
    // a footer band (the last M rows). Header / footer rows replay
    // across NextTextFrame breaks (see `pipeline/tables.rs`). These ops
    // grow / shrink those bands. Insert mints an empty row at the band
    // boundary and bumps the band count; the inverse removes it. All
    // ride v35 — additive `Operation` variants on the unpublished
    // protocol (the W1.22 list-definition precedent).
    /// W1.12a — insert an empty row at the TOP of the header band
    /// (header index 0; existing header rows + the whole body shift
    /// down by one). `header_row_count` increments. Inverse:
    /// `RemoveHeaderRow`. `restore` is inverse-only (the `RemoveHeaderRow`
    /// undo re-inserts the captured row, like `InsertTableRow`).
    InsertHeaderRow {
        story_id: String,
        table_id: String,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W1.12a — remove the FIRST header row (the top of the table).
    /// Captures it for the inverse (`InsertHeaderRow { restore }`).
    /// `header_row_count` decrements. Rejected when the table has no
    /// header rows.
    RemoveHeaderRow {
        story_id: String,
        table_id: String,
    },
    /// W1.12a — insert an empty row at the BOTTOM of the footer band
    /// (after the last existing row). `footer_row_count` increments.
    /// Inverse: `RemoveFooterRow`.
    InsertFooterRow {
        story_id: String,
        table_id: String,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W1.12a — remove the LAST footer row (the bottom of the table).
    /// Captures it for the inverse. `footer_row_count` decrements.
    /// Rejected when the table has no footer rows.
    RemoveFooterRow {
        story_id: String,
        table_id: String,
    },

    // ── W1.12b — merge / split spans (ride v35) ─────────────────────
    /// W1.12b — set the `RowSpan` / `ColumnSpan` of the cell originating
    /// at `(row, col)`. Merging (`row_span` / `column_span` > 1) makes
    /// the cell cover the slots below / to the right of it — InDesign's
    /// "Merge Cells". Splitting back to `(1, 1)` is "Unmerge". The
    /// inverse carries the prior `(row_span, column_span)` so undo
    /// restores the exact prior spans. The renderer already widens /
    /// lengthens a cell's rect by its spans (`pipeline/tables.rs`), so a
    /// span change is immediately visible once the host story reflows.
    /// Cells the new span newly covers are NOT removed from the cell
    /// list (the renderer skips slots a span already painted); pruning
    /// covered cells is a future-fidelity follow-up.
    SetCellSpan {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
        row_span: u32,
        column_span: u32,
    },
}

/// Hint to downstream caches about what the apply touched. Lists
/// instead of a single enum so a Batch aggregates by union without
/// losing per-node detail. Consumers (renderer, glyph cache, layout
/// cache) decide which lists to honour. Stays advisory — nothing in
/// `paged-mutate` invalidates anything itself.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InvalidationHint {
    pub frame_geometry: Vec<NodeId>,
    pub frame_style: Vec<NodeId>,
    pub text_reflow: Vec<NodeId>,
    /// Set when the tree shape changed (any Insert/Remove/Move).
    pub structural: bool,
}

impl InvalidationHint {
    pub fn merge(&mut self, other: InvalidationHint) {
        self.frame_geometry.extend(other.frame_geometry);
        self.frame_style.extend(other.frame_style);
        self.text_reflow.extend(other.text_reflow);
        self.structural |= other.structural;
    }
}

/// Result of a successful `apply`. Holds the original op, the
/// pre-computed inverse op (ready to push onto an undo stack), and
/// the invalidation hint.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct AppliedOperation {
    pub op: Operation,
    pub inverse: Operation,
    pub invalidation: InvalidationHint,
}

/// Serde default for a switch that is on unless a payload says otherwise.
pub(crate) fn default_true() -> bool {
    true
}
