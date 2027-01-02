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

//! What each bump of [`super::PROTOCOL_VERSION`] changed, oldest first: the
//! messages, fields and mutations an older worker cannot answer.

// - v27: NodeSpec carries item_transform (RemoveNode → undo keeps the
//   frame in place instead of snapping to the page origin).
// - v28 (W0.5/W0.6): the final wire-expansion bump. Covers
//   - W0.6 caret queries: `RequestCaretNav` / `RequestLineBounds`
//     requests + `CaretNavResult` / `LineBoundsResult` replies.
//   - W0.5 operations reachable via `Mutation` translation:
//     `LinkFrames` / `UnlinkFrames` (frame threading), `ApplyStyle`
//     (named para/char style over a story range), `InsertField`
//     (page-number marker), guide CRUD (`InsertGuide` / `MoveGuide` /
//     `DeleteGuide`), `SetConditionVisible` / `ActivateConditionSet`,
//     `ApplyMasterToPage`, `DuplicatePage`, section ops
//     (`InsertSection` / `EditSection` / `DeleteSection`), and the
//     `NodeSpec::Oval` insert kind. (The new `paged_mutate::Operation`
//     variants ride the existing `Mutate(Mutation)` envelope, so the
//     Mutation enum gains the variants below.)
// - v29 (W3.A1 — table NodeId surface): tables become addressable +
//   mutable through the wire. Covers:
//   - `HitResult.table_context` — `HitTest` into a table cell now
//     returns the `(tableId, row, col)` it landed in (new
//     `TableHitContext` payload).
//   - cell-scoped `PropertyPath`s on a `NodeId::TableCell`
//     (`cellFillColor` / `cellFillTint` / `cellInset{Top,Left,Bottom,
//     Right}` / `cellVerticalJustification`; plus the now-live
//     `appliedCellStyle`) and `appliedTableStyle` on a `NodeId::Table`
//     — reachable via `SetElementProperty` against the new
//     `ElementId::Table` / `ElementId::TableCell` addresses.
//   - table-structure `Mutation`s: `SetRowHeight` / `SetColumnWidth` /
//     `InsertTableRow` / `DeleteTableRow` / `InsertTableColumn` /
//     `DeleteTableColumn` (translate to the matching new
//     `paged_mutate::Operation` variants, with delete capturing the
//     removed line for undo).
// - v31 (Aftercare-A — editor read-surface fill-in): three read-only
//   additions found during the gap campaign.
//   - `RequestWordBounds` / `WordBoundsResult`: the word containing a
//     story byte offset, per Unicode word segmentation (UAX-29). The
//     editor flips double-click word-selection on this. Mirrors the
//     `RequestLineBounds` / `LineBoundsResult` wiring exactly.
//   - table dimension reads: `element_properties` on a
//     `NodeId::Table` now also returns `tableRowCount` /
//     `tableColumnCount` (the integer-as-`Length` convention used for
//     drop-cap counts). Read-only like `NextTextFrame` — no apply arm
//     (writes reject via `apply_table_property`'s non-`AppliedTableStyle`
//     guard).
//   - per-cell geometry: `RequestElementGeometry` on a
//     `ElementId::TableCell` now resolves against the BuiltPage's
//     `cell_rects` (page-local pt, `item_transform: None`) instead of
//     returning nothing.
// - v32 (B-04 — groups): `CreateGroup { member_ids }` /
//   `DissolveGroup { group_id }` mutations. Create is z-order-neutral
//   for members contiguous in paint order (scattered members collect
//   at the earliest member's slot, InDesign-style); the reply carries
//   the minted group id as `createdId`. Undo restores the exact
//   pre-group z-order via inverse-side `restore_slots` (internal —
//   not a wire field).
// - v34 (batch-created sentinel): inside a `Batch`, a child
//   `SetPluginMetadata` / `SetElementProperty` whose element id is
//   the literal `$created` addresses the element minted by the most
//   recent CREATING child of the same (flat) batch — create + attach
//   metadata/properties as ONE atomic, single-undo-step mutation.
//   Nested batches don't propagate the sentinel outward.
// - v33 (plugin-metadata carrier, decision 9 facility):
//   `SetPluginMetadata { element_id, key, value }` — set / replace /
//   delete (value: null) one `Properties/Label` `KeyValuePair` in the
//   reserved `x-paged:` namespace (engine-gated: key prefix, 64 KiB
//   cap, JSON envelope `{v, data, engine?}`). `element_properties` on
//   a leaf page item now also returns its `x-paged:*` entries as
//   `PropertyPath::PluginMetadata` / `Value::PluginMetadata` pairs.
// - v35 (W1.23 — paragraph-bounds read surface): new message kinds
//   `RequestParagraphBounds { story_id, offset }` →
//   `ParagraphBoundsResult { bounds }` — the `[start, end)` byte span
//   of the paragraph containing the offset (the caret's triple-click
//   wire). Mirrors `RequestWordBounds` / `WordBoundsResult` exactly.
//   New message kinds, so this bumps. Rides v35 (added before first
//   consumer sync): the additive `FontSummary.styles` field (W1.23 —
//   styles-per-family for the glyphs panel) — a `#[serde(default)]`
//   field that wouldn't bump on its own, but it ships in the same
//   mergeable unit as the new kinds.
//   - W1.22 (engine gap 22 — list definitions) also rides v35: the
//     `Mutation::{Create,Edit,Delete}NumberingList` variants (→ the
//     matching `paged_mutate::Operation` variants). New Mutation /
//     Operation variants would normally bump per rule 2, but v35 is
//     still unpublished (highest tag v0.34.0, no v0.35 tag), so per
//     governance rule 4 they ride the open number with this comment.
//     The additive read surface that ships with them does NOT bump on
//     its own (rule 1): the `NumberingLists` CollectionName +
//     `NumberingListSummary`, `ParagraphAppliedNumberingList` +
//     `ParagraphStyleNextStyle` PropertyPaths, and the
//     `ParagraphStyleSummary.next_style` `#[serde(default)]` field.
//   - W1.11b / W1.12a / W1.12b (tables v2) also ride v35 — same
//     unpublished-protocol posture (rule 4). New, additive:
//     - W1.11b: twelve per-cell edge-stroke `PropertyPath`s
//       (`cell{Top,Bottom,Left,Right}EdgeStroke{Color,Weight,Tint}`)
//       on a `NodeId::TableCell`, reachable via `SetElementProperty`;
//       `element_properties` reports them read-side.
//     - W1.12a: `Mutation::{Insert,Remove}{Header,Footer}Row` (→ the
//       matching `Operation` variants) growing / shrinking the
//       `HeaderRowCount` / `FooterRowCount` bands.
//     - W1.12b: `Mutation::SetCellSpan` (→ `Operation::SetCellSpan`)
//       setting a cell's `RowSpan` / `ColumnSpan` (merge / split),
//       inverse restoring the prior spans.
//   - W1.20 (groups v2) also rides v35 — same unpublished-protocol
//     posture (rule 4). New / extended, additive: `CreateGroup`'s
//     `member_ids` may now carry `Group` ids (nested create);
//     `DissolveGroup` of a nested group splices into the parent;
//     `Mutation::SetGroupTransform { group_id, transform }` (→
//     `Operation::SetGroupTransform`) moves/scales/rotates a group as
//     a unit (members' effective transforms + the hit-test follow).
//     The read surface that ships with it does NOT bump on its own
//     (rule 1): the Group `element_properties` now reports
//     `FrameBounds` (the union AABB) + `FrameTransform` (own group
//     transform); the scene-tree already nests group members.
//   - v36 (2026-06-08): two additive wire changes earn the bump.
//     B-08 — `OutlineStrokeVariable` (a new `PropertyPath` + `Value`
//     variant: the variable-width stroke outline op, so a bump, not a
//     ride). B-16 — an optional `caller` field on
//     `Value::PluginMetadata` (`serde(default)`); additive, bundled in
//     so the engine-side caller-identity gate pins to a protocol number.
//   - v37 — additive `InsertTable` (the missing table-CREATE
//     `Mutation` → `Operation::InsertNode { parent: NodeId::Story,
//     node: NodeSpec::Table }`; backs the paged.sheet plugin's
//     native-table lowering) + the `measure_text` font-metrics query
//     on the canvas-wasm surface (a READ, no wire change of its own,
//     ships in the same artifact). The new `Mutation` variant earns
//     the bump.
//   - v38 (Wave 2 — paged.sheet live pagination + font-metrics RPC):
//     three additive wire surfaces, each a new message kind, so the
//     bump.
//     - `RequestFrameChain { story_id }` → `FrameChainResult { links }`
//       (C-2 / S-05): read the `NextTextFrame` thread topology of a
//       story as `FrameChainLink { frame_id, next, overflow }`. Pure
//       READ over `paged_scene::Document::frame_chain`.
//     - `FrameReflow { frame_id, content_box }` (C-2 / S-05): a
//       content-box-geometry notification fired ONLY when a frame's
//       content box changes (`Mutation::ResizeFrame`), NEVER on a pure
//       transform (`MoveFrame` / `SetGroupTransform`). The §8.5
//       resize-vs-transform distinction: pagination reacts to a
//       content-box resize but not to scale/rotate/translate. Carried
//       additively on `MutationApplied.reflow` (the reply the editor
//       already correlates by seq) AND defined as a standalone
//       `WorkerToMainKind` so the worker glue can post it unsolicited.
//     - `RequestMeasureText { family, style, text, size_pt }` →
//       `MeasureTextResult { advance, ascender, descender }` (K-7 /
//       S-13): the wire round-trip for the v37 `measureText` method, so
//       the editor can route `host.text.measureString`. Reuses the
//       inner `CanvasModel::measure_text`; zero/None metrics when the
//       face can't resolve (but `measure_text` already falls back to
//       the default registered face).
//   - v39 (C-1 — plugin scene layers): `SubmitSceneLayer { element_id,
//     layer }` / `ClearSceneLayer { element_id }` requests +
//     `SceneLayerApplied { element_id }` reply. A plugin submits a vector
//     `paged_compose::SceneLayer` (display-list subset in frame-content
//     coords); the worker stores it keyed by frame `Self` id and rebuilds
//     so compose lowers it INSIDE that frame (transformed by the frame's
//     ItemTransform, clipped to the content box — §8.5). EPHEMERAL: kept
//     across gestures/undo, NOT a document mutation; it does not survive
//     a document reload (the plugin re-submits). Clearing or submitting
//     invalidates the page caches (`CacheEffect::ClearAll`).
//   - v40 (C-1.1 — scene-layer text): `SceneItem` gains a `Text` variant
//     (a single-line run in frame-content coords); the renderer shapes +
//     emits glyphs in the document default font. Additive to the
//     `SubmitSceneLayer` payload's `SceneLayer` — no new messages.
//   - v41 (C-1.2 — scene-layer image, the GPU-texture door's Stage A):
//     `SceneItem` gains an `Image` variant carrying tightly-packed RGBA8
//     pixels plus a destination rect in frame-content coords. The renderer
//     interns the pixels into the display-list image pool and lowers to same
//     `DisplayCommand::Image` lane placed assets use (rasterises through
//     Vello on either lane), inside the content-box clip. Additive to the
//     `SubmitSceneLayer` payload's `SceneLayer` — no new messages. This
//     is what lets paged.image composite in-frame (image M4); the
//     shared-`GPUDevice` zero-copy stage (Stage B) is a follow-on.
//   - v42 (C-5 / I-04 — placed-asset bytes read door): new
//     `RequestPlacedAssetBytes { element_id }` request +
//     `PlacedAssetBytes { found, uri, width, height, encoded }` reply. A
//     plugin reads the ORIGINAL encoded bytes of a document's placed
//     image (the input side of image M4 — read placed → process →
//     composite back via the v41 image scene layer). The worker resolves
//     the frame's `image_link` URI and returns the bytes the build
//     already decoded + cached. Pure READ, no mutation.
//   - v43 (the campaign's Wire Batch 1 — one bump for the batch):
//     D-01 tagged placeholders: `FieldKind` gains the plugin
//     `placeholder` kind on `InsertField`, new `setFieldValue`
//     mutation, new `RequestDocumentPlaceholders` request +
//     `DocumentPlaceholders { items }` reply. D-14 asset placement:
//     new `placeImage` mutation (`{ elementId, uri, fit? }`). W-06
//     font bytes: `RequestFontFaceBytes { family, style? }` →
//     `FontFaceBytes { found, family, style, postscript_name, format,
//     bytes }`. Arrowheads: `frame.strokeStartArrowhead` /
//     `frame.strokeEndArrowhead` SetProperty paths (GraphicLine,
//     InDesign ArrowHead vocabulary). Writer-side (no wire): C-8
//     new-entry emission (minted stories + InsertPage spreads survive
//     IDML export, designmap patched).
//   - v44 (the campaign's Wire Batch 2 — one bump for the batch). C-6
//     (I-06) image resource provider — pyramid-tile pull. New message
//     kinds (each a wire change, so the batch bump):
//     - `ClaimImageResource { image_id, levels, tile_size, base_width,
//       base_height, revision }` / `ReleaseImageResource { image_id }`
//       (main→worker): register / drop a frame's claim. The worker keys
//       the claim by the frame `Self` id parsed from the claim id's
//       `x-paged-image:<frame>` namespace and pulls tiles from its LRU
//       cache at build time. Reply: `ResourceClaimApplied`.
//     - `ResourceTilesNeeded { image_id, level, tiles, generation }`
//       (worker→main, UNSOLICITED): emitted during compose when a claimed
//       image lacked tiles at the chosen mip level — compose painted the
//       best cached level (or the whole-image fallback) and never blocked.
//       The host fetches the listed tile origins and submits them.
//     - `SubmitResourceTiles { image_id, level, tiles, generation }`
//       (main→worker): fill the worker-side budgeted LRU tile cache and
//       dirty the claimed image's pages. `generation` echoes the
//       `ResourceTilesNeeded` it answers so a stale reply can be dropped.
//       Reply: `ResourceClaimApplied`. `ProviderTileWire` carries one
//       tile's RGBA8 bytes + level-space px origin + dims.
// v45 (2026-06-13): the `SubmitSceneLayer` payload gains a
// `SceneItem::FillPathGradient` variant (C-1.3 — linear/radial gradient
// paints over the existing display-list gradient pool). A payload-only
// addition on the existing channel, exactly like v40's `SceneItem::Text`
// and v41's `SceneItem::Image` — no new message. Unblocks paged.web's CSS
// gradient fidelity (ADR-011) and paged.draw gradient sceneLayers.
// v46 (2026-06-13): the `SubmitSceneLayer` payload grows three more
// additive sceneItems/paints: `SceneGradient::Sweep` (conic gradient —
// new display-list `sweep_gradients` pool + `Paint::SweepGradient`),
// `SceneItem::FillPathBlend` (per-fill `SceneBlendMode` → the existing
// `DisplayCommand::FillPathBlend` offscreen-composite lane), and
// `SceneItem::DropShadow` (CSS box-shadow → the existing
// `DisplayCommand::DropShadow` stamp). All three lower to render support
// that already exists; like v40/v41/v45, payload-only on the existing
// channel — no new message. Unblocks paged.web `conic-gradient` /
// `mix-blend-mode` / `box-shadow` fidelity and paged.draw blend/shadow.
//
// v47 (2026-06-13): the `SubmitSceneLayer` payload gains
// `SceneItem::InnerShadow` (CSS `box-shadow: inset` → the existing
// `DisplayCommand::InnerShadow` lane, with a `choke` inset-spread control).
// Payload-only addition on the existing channel; outset spread was already
// handled (the lowering captures the spread-inflated shadow path).
//
// v48 (2026-06-13): the `SubmitSceneLayer` payload gains
// `SceneItem::StrokePathGradient` (gradient stroke) +
// `SceneItem::FillPathGradientBlend` (gradient fill under a blend mode) —
// both the gradient resolution of `FillPathGradient` on the existing
// `StrokePath` / `FillPathBlend` lanes (stroke + blend share the rasterizer's
// `paint_to_ts`, so no new render path). Payload-only. Unblocks paged.web CSS
// gradient borders / gradient-with-`mix-blend-mode`.
//
// v49 (2026-06-15): new `MainToWorkerKind::NewBlankDocument { width_pt,
// height_pt, font }` request — the engine-owned File ▸ New. Additive
// (no existing payload changed), but a new editor SENDS a message an
// older worker can't deserialise, so the minor bumps to keep the
// editor/wasm pair in lockstep (the handshake catches the mismatch).
//
// v50 (C-1 Stage B — per-drag pixel layer + pixel save-back): two new
// `MainToWorkerKind`s, `SubmitPixelLayer { element_id, layer }` /
// `ClearPixelLayer { element_id }` (the STREAMING sibling of
// `SubmitSceneLayer` — a set of independently-positioned RGBA8 tiles a
// drag re-streams, lowered to the SAME `SceneItem::Image` scene-layer lane
// via `PixelLayer::into_scene_layer`, so no new render path), plus the new
// `Mutation::ReplaceImageBytes` → `Operation::ReplaceImageBytes` (commit a
// processed result as a frame's inline `image_bytes` — one undoable
// document mutation, the save-back companion to the ephemeral preview). A
// new editor SENDS messages an older worker can't deserialise, so the
// minor bumps; the handshake catches a stale pair.
//
// v51 (.paged container — the host.parts door): four new
// `MainToWorkerKind`s — `WritePagedPart { path, bytes }` / `ReadPagedPart
// { path }` / `ListPagedParts { prefix }` / `ExportPaged {}` — the engine
// side of the SDK `host.parts` surface. A plugin persists namespaced
// `paged/<plugin>/<id>/…` parts INTO the document container (they travel
// with the `.paged` file, unlike per-browser OPFS blob storage); `ExportPaged`
// serialises the document as a `.paged` package (valid IDML + the paged/ parts
// + manifest.json). Additive — a new editor SENDS messages an older worker
// can't deserialise, so the minor bumps; the handshake catches a stale pair.
//
// v52–v55 (doc doors + cell styling): see the per-variant doc comments —
// v52 `InsertAnchoredFrame`, v53 `InsertHyperlink`, v54
// `RequestStoryContent`, v55 `ApplyStyle.cell`.
//
// v56 (Wave B — path topology): two new `Mutation`s — `ClosePath
// { elementId, subpath? }` (close an open subpath; the inverse gesture of
// the `PathOpenAt` scissors cut, merging coincident endpoints back) and
// `JoinPaths { elementId, otherId }` (weld two open single-contour path
// elements at their nearest endpoints and delete the other; both-pairs-
// coincident inputs close into a ring; rides `Operation::JoinPaths`, the
// PathfinderBoolean-style internal Batch whose single undo restores both
// elements). Additive — a new editor SENDS mutations an older worker can't
// deserialise, so the minor bumps; the handshake catches a stale pair.
//
// v56 also carries B-18 (nested content / paste-into, same unpublished
// batch — nothing shipped between, so no extra bump): `PasteInto
// { containerId, childId }` nests an existing top-level page item inside
// a container Rectangle / Oval / Polygon (the renderer clips it by the
// container's outline; geometry preserved in document space) and
// `ReleaseFrom { childId }` pops it back out, world transform preserved.
// Both ride the same-named `Operation`s; each is one undo step (exact
// z-slot / child-index restore).
//
// v57 (B-22 — planar regions / the region Pathfinder row): the engine
// gains the level BELOW element hit-testing — the faces of the planar
// arrangement overlapping paths divide the plane into (`paged_mutate::
// planar`). One new read door, `RequestPlanarRegions { elementIds,
// point? }` → `PlanarRegions { found, faces, inputCount, complete,
// reason }`: with `point` it answers the single face under it (Shape
// Builder's hover query), without it, every face. Seven new
// `Mutation`s ride it: `pathfinderDivide` / `pathfinderTrim` /
// `pathfinderMerge` / `pathfinderCrop` / `pathfinderOutline` /
// `pathfinderMinusBack` (Illustrator's Pathfinder row, all over one
// arrangement, `elementIds` top-to-bottom) plus `pathfinderFaces
// { elementIds, faces, mode }` (unite the named faces — Shape
// Builder's click/drag output). Additive — a new editor SENDS
// messages an older worker can't deserialise, so the minor bumps; the
// handshake catches a stale pair.
//
// NOT in v57 (named residual): Live Paint's PERSISTENT face/edge graph
// with gap detection. That needs a document-resident object type that
// survives edits, not a query.
//
// v57 also carries C-15 (batch composability) — it RIDES the open number
// under governance rule 4: v57 has never been tagged or published (the
// highest tag is v0.51.2 and npm carries `canvas-wasm@0.51.0`), so 57 is
// still the open, unshipped contract. Two additions, both additive:
//   - a new `Mutation::BindCreated { handle }`, legal only as a batch
//     child, plus the `$h:<handle>` REFERENCE convention it enables:
//     within-batch symbols, generalising the v34 `$created` sentinel from
//     "the last creation, understood by two mutation kinds" to "any
//     number of live names, addressable from any mutation kind" (see
//     `batch_handles`). Every existing payload deserialises byte-
//     identically and a batch that binds nothing takes the pre-C-15 path
//     unchanged — nothing an older worker already accepts changes shape.
//   - `setDocumentDefaults` INSIDE a batch now logs a reversible record
//     (`LoggedMutation::Defaults`), so the batch's single undo restores
//     the prior triple and a failing sibling rolls it back. Standalone it
//     is still app state: applied, not undoable, no log entry. No wire
//     field changed — same mutation, composable.
// A stale pair still fails LOUD, which is why riding is safe here: an
// older worker cannot deserialise `bindCreated` at all, and an engine
// that ignored handles would fail the referencing child with an unknown
// id rather than mis-apply it.
//
// v58 (C-28 opacity masks + C-29 type-on-a-path): two Illustrator
// "Phase 2" doors, deliberately riding ONE bump because both are new
// operations landing together.
//
// C-28 — `applyOpacityMask { targetId, maskId, maskType?, invert? }` /
// `releaseOpacityMask { targetId }`. The engine gains a REAL soft
// mask: a new `DisplayCommand` bracket (`BeginSoftMask` /
// `BeginMaskedContent` / `EndSoftMask`) carrying per-pixel coverage,
// not the hard binary `PushClip`. Both rasterizers resolve the
// artwork to a coverage mask — PDF's luminosity (the luma of the
// premultiplied colour) or alpha, optionally inverted, unpainted
// artwork hiding — that multiplies what the content draws; the PDF
// exporter lowers it onto the `PendingFormGroup::LuminosityGray`
// soft-mask path (plus an `AlphaGroup` for `/S /Alpha`).
//
// C-29 — `attachTextToPath { elementId, storyId, pathTypeAlignment?,
// flipPathEffect?, startBracket?, endBracket? }` /
// `detachTextFromPath { elementId }`. The renderer has drawn
// `<TextPath>` for a long time; nothing could CREATE one. These two
// ops close exactly that gap — no renderer change at all.
//
// Also additive on the reply side: `IdmlExported` grows a `lost:
// string[]` naming every paged-native construct the IDML writer could
// not carry (today: opacity masks — IDML has no such element). It is
// `#[serde(default)]`, so an older payload still deserialises.
//
// Additive in the minor sense the handshake already covers: a new
// editor SENDS mutations an older worker cannot deserialise, and the
// version handshake catches the stale pair LOUD rather than letting a
// mask silently not apply.
//
// v59 (Arrange — the z-order door): ONE new `Mutation`,
// `reorderElement { elementId, to }`, riding the new
// `Operation::ReorderNode`. Nothing on the wire could change an
// element's stacking position before this — not the editor (no
// bring-to-front / send-to-back anywhere), not a plugin (five plugin
// modules document "inserted items land on top of the z-order" as an
// accepted limit, and paged.draw's Live Paint v0 paints its face fills
// OVER the strokes bounding them for exactly this reason).
//
// `to` is `"front" | "back" | "forward" | "backward" | { index: n }`
// (`paged_mutate::ZOrderTarget`). The four RELATIVE verbs are the ones
// a UI and a plugin can actually express — read-modify-write against
// the order as the engine sees it at apply time, so there is no stale
// index to race a concurrent edit. `{ index }` is the absolute form:
// it is what the inverse uses (the apply layer echoes back the slot the
// item came from, so ONE undo restores the previous order bytewise —
// the same exact-slot property `RemoveNode`'s `z_slot` was built for),
// and it is the honest shape for a layers-panel drag. An out-of-range
// index is REJECTED, never clamped.
//
// Deliberately NOT on this door: reparenting. `Operation::MoveNode`'s
// `new_parent` stays off the wire — reorder derives its sibling list
// from where the element already is (top-level `frames_in_order`, a
// `Group::members`, or a B-18 `nested_children` entry), so it cannot
// move an item out of a group or into a container behind `PasteInto`'s
// validation. Containment is structural here, not a checked rule.
//
// Additive in the minor sense the handshake already covers: a new
// editor SENDS a mutation an older worker cannot deserialise, and the
// handshake catches the stale pair LOUD.
//
// ── v62 (C-35 — layer assignment) ────────────────────────────────────
//
// `PropertyPath::ItemLayer`, reachable through the `SetElementProperty`
// door that already existed. No new message: the vocabulary grew, not
// the wire shape, which is why this is a bump and not a redesign.
//
// It closes the half of the layer model that was missing. The seven
// `Layer*` mutations have always managed the layer LIST — insert,
// remove, reorder, rename, visible, locked, printable — while WHICH
// LAYER AN ITEM IS ON was written by no operation at all. Items could
// only be born onto a layer by a generated fixture, so a Layers panel
// could show the tree and toggle it but could never let you drag an
// item between rows, and `layers-z.idml` was the only document in the
// project with items on more than one layer.
//
// Addressed against a LEAF page item, never a `<Group>` — IDML puts no
// `ItemLayer` on a group, its members each carry their own. The value
// is a `<Layer>` self_id as `Value::Text`; the empty string clears the
// reference to the default layer. The inverse restores the previous
// reference, so one undo moves the item back.
//
// Note this is NOT `ReorderElement` with a different parent, and the
// two do not collapse into each other: reorder positions an item
// within the layer it is on, `ItemLayer` chooses the layer, and the
// renderer sorts by layer BEFORE it consults the z table (Q-10). A
// layers panel drives both.
// v63 — `ExecuteScript` carries an OPTIONAL per-run budget.
//
// The kind used to hardcode `ScriptBudget::default()` — a 2 s wall
// clock, right for the editor's REPL and wrong for a batch CLI where
// authoring a 134-page document is the job rather than a hang. So
// `paged script` reached past the wire and called `execute_script_with`
// directly, which made it the one command in that crate not going
// through `WorkerCore::dispatch` — a second door, for a parameter.
//
// The surface is shared now and only the parameter differs. Additive:
// serde defaults the field, an older worker ignores it and runs the
// default budget, and every existing caller is unchanged.
// v64 — `SetFlowGrowRule` (ADR 026): a story's frame chain may
// GROW. The renderer then adds generated pages after the last frame's page
// while the story oversets, as InDesign's Smart Text Reflow does (measured:
// end of story, the last page's master, a margin-box frame with default
// options), and drops them when empty. The pages are derived at layout, so
// the op carries only the rule and its inverse is the prior rule. A new op
// an older worker cannot apply, hence the bump.
// v65 — the paragraph-style editor's reads and writes:
//   - `paragraphComposer`, a new `PropertyPath` at paragraph and
//     paragraph-style level (`Value::Text`, the IDML composer name: "HL
//     Composer", "HL Single", "HL Composer Optyca", "HL Single Optyca";
//     "" clears). An unknown name is refused on the wire. An older worker
//     cannot deserialise the path, hence the bump.
//   - `RequestStyleProperties { collection, styleId }` → `StyleProperties
//     { result }`: a style definition's settable properties, in the
//     setter's shapes — the read a paragraph-style editor needs.
//   - `StorySummary.growRule: { grow, maxPages, copyFrameOptions } | null`
//     (the `stories` collection and `paged.stories()`): a story's ADR 026
//     grow rule, readable at last. Additive on a reply.
//   - `fontRegistered` / `fontRegistryCleared` report `pageIds` (and
//     `pageStructureChanged` / `pageSizesPt`): the pages a late font
//     re-laid out, so the host repaints exactly those. `fontRegistry
//     Cleared` becomes a struct variant (a payload where there was none).
// v65 also carries the drawing wave (RFI C-63 / C-24 / C-64), stacked on
// the same unpublished number:
//   - the effect paths, `frameOpacity` / `frameBlendMode` and
//     `frameStrokeAlignment` reach the kinds that draw them (Polygon,
//     Oval, TextFrame, Group) — no new path, more `(kind, path)` pairs
//     accepted, and the descriptor reads what it now writes;
//   - `DuplicateElements { elementIds, offset }`: a whole, translated
//     clone of each element directly above its source, one undo step,
//     the new ids in `mutationApplied.minted`. A new op an older worker
//     cannot apply.
// v66 — `RequestTextOutlines { id }` → `TextOutlines { result }` (RFI
// C-69): a text frame's composed glyphs as path outlines in page space,
// one run per fill colour — what "Create Outlines" inserts as compound
// paths. A new message kind an older worker cannot answer, hence the
// bump.
// v66 — the paged.image batch (binary lanes + part deletion):
//   - `DeletePagedPart { path, caller? }` → `PagedPartDeleted { existed }`:
//     a part the loaded container carries is tombstoned, so read/list stop
//     answering it and `ExportPaged` leaves it out. A new kind an older
//     worker cannot deserialise, hence the bump.
//   - `SceneItem::Image.rgba` / `PixelTile.rgba` are refcounted
//     (`bytes::Bytes`): a rebuild hands the display list the refcount, not
//     a copy. The JSON shape (`number[]`) is unchanged.
//   - Binary doors on the canvas-wasm surface (no JSON, `Uint8Array` in or
//     out; replies are the same `WorkerToMain` envelopes): `submitScene
//     ImageDirect` (a frame's scene layer becomes one image),
//     `submitSceneImageTilesDirect` (patch rectangles of that image in
//     place; only the pages showing it re-encode, not the whole cache),
//     `writePagedPartDirect`, `readPagedPartDirect`,
//     `placedAssetBytesDirect` and `mutateWithBytesDirect` (a mutation —
//     a `batch` too — whose first `replaceImageBytes` with empty `bytes`
//     takes the transferred buffer).
// v67 — snapping moves into the engine (RFI C-68):
//   - `RequestSnapPoint { query }` → `SnapPoint { result }`: snap one
//     page-local point to the points (anchors, frame corners, oval
//     quadrant points, centres, the page), the x / y lines through them,
//     ruler guides, the document grid and the nearest outline — one
//     resolver for the Pen, Direct Selection and any plugin tool.
//   - `SetSnapSettings { settings }` → `SnapSettingsApplied { settings }`:
//     the session's tolerance and target switches, which the translate,
//     resize and path-edit gestures obey too.
//   - Gestures: translate aligns with every visible leaf kind (it saw
//     text frames and rectangles only), resize snaps the edges it moves,
//     a path edit snaps the dragged point.
// Two new message kinds an older worker cannot answer, hence the bump.
// v68 — the paged.web batch: scene-layer text in its own face.
//   - `SceneItem::Text` honours `family` + `style` (reserved since v40 and
//     ignored — every run drew in the document default font) and gains
//     `weight` (CSS 100..900; the `wght` of a variable face, and the style
//     name when `style` is absent) and `italic`. A run resolves through the
//     faces the host registered; only an unresolvable family draws in the
//     default font, and that is reported: a `FontSubstituted` diagnostic
//     carrying the frame id and the face, and `SceneLayerApplied.
//     fontFallbacks`. Registering or clearing fonts rebuilds the frames
//     whose scene text names the family.
//   - All fields additive; the bump is for the BEHAVIOUR: a host cannot
//     tell a worker that draws `family` from one that ignores it by shape,
//     so it gates per-run faces on `protocol >= 68`.
// v69 — the paged.data batch.
//   - `insertField.contentOffset`: place a field at the CARET. The caret
//     (`ContentSelection`, `host.text.caret()`) counts UTF-8 bytes plus a
//     synthetic `\n` per paragraph; field ops count chars with no
//     separator. The engine converts at apply time, so a batch that types
//     first still lands right. Additive; an older worker ignores it.
//   - Behaviour: text typed at a field's edge lands beside the field, not
//     inside its run (a refresh used to overwrite it).
//   - `setDocumentMetadata`: a document-scoped, UNDOABLE plugin label
//     (`DesignMap::labels`), read back in `DocumentMeta.pluginMetadata`;
//     persisted in the `.paged` native model part (not yet in IDML).
// v70 — the presentation batch and the platform doors for plugin content.
//   - Pages and masters: `movePage` (reorder; `reorderSpreads` inverse),
//     `setPageMetadata` (a page's `x-paged:` plugin label, in its spread's
//     labels map; travels with duplicate, delete and undo),
//     `insertHyperlink.page` (a link to a page), `requestSnapshot.hideItems`
//     (a page drawn without some items), `onMaster` (edit a master's items
//     through the ordinary ops) and `createMaster` / `deleteMaster` /
//     `renameMaster`.
//   - Model fields with no op of their own: a radial gradient's
//     `GradientFillStart`, a cell / cell style's `…EdgeStrokeType`, and
//     `ParsedMasterSpread.name`.
//   - `RegisterFont.scope` (`"document"` default | `"sceneLayer"`) and an
//     optional `ClearFontRegistry` payload `{ scope }`: scene-scoped faces
//     resolve scene-layer text only, ahead of the document registry, and
//     never reach document layout, `FontSummary.isMissing` or substitution
//     tracing. A payload-less `clearFontRegistry` clears the document
//     registry, as before.
//   - Behaviour: a batch that translates whole (one `Operation::Batch`)
//     reports each mint's `bindCreated` handle in `minted[].handle`, as
//     the mixed lane always did (it reported `null`).
//   - Behaviour: the `frameDropShadow*` paths apply to ovals, polygons and
//     graphic lines (a line's shadow is cast by its stroke), and the IDML
//     adapter reads and writes them; the document's `setDocumentMetadata`
//     labels now round-trip through IDML (`<Document><Properties><Label>`).
//   - New operations an older worker cannot apply, hence the bump (v0.69.0
//     shipped the paged.data batch alone).
// v71 — the object model (ADR 131 one address grammar + selectors, ADR 132
//   typed property schemas + virtual paths), one batch:
//   - `Mutation::Set { address, path, value }`: set ANY property of ANY
//     object. `address` is an ADR 131 address STRING (`doc`, `page:#2`,
//     `swatch:Color/Red`, `style:object/<id>`, `cell:<table>/0,1`,
//     `textVariable:<id>`, …; `$h:` handles resolve in it); `path` is a
//     `PropertyPath` name or a virtual path from the catalog's new
//     `propertySchemas`. The engine resolves it to the ONE existing op that
//     writes that property, so undo is that op's. A `Set` that resolves to
//     an application-state op (colour settings, proof setup, an ink
//     setting, the standard-Lab flag, document defaults — unlogged when
//     sent alone) logs a reversible record: a `Set` is always one undo
//     step. A selector is not a target — `RequestQuery` first.
//   - `RequestQuery { selector }` → `QueryResult { addresses, error }` and
//     `RequestGet { address, path }` → `PropertyValue { value, error,
//     code?, mixed? }`, both pure reads. A mixed value (a range whose runs
//     disagree) answers `mixed: true`; a refusal carries `code`
//     (`badAddress` / `notFound` / `noSuchPath` / `noDocument`).
//   - `Value` gains `number`, `enum`, `ref`, `gradientStops` and
//     `swatchColor` (additive; the old `length`/`text` payloads coerce by
//     schema). `swatch.color` writes space + components (+ model, tint)
//     as one value.
//   - `createTextVariable` / `deleteTextVariable`, and `insertField`'s
//     `{ textVariable: { variableId } }` field kind: a custom text variable
//     made and instanced in text; a `Set` on `textVariableContents`
//     re-bakes every instance.
//   - New `PropertyPath`s for fields that were modelled and unsettable:
//     page margins and columns, document bleed and slug, text variables,
//     object/cell/table style definitions (`SetStyleProperty` accepts the
//     object, cell and table collections), and a page item's `Name`
//     (`item.name`, held in `Spread::item_names`; reading and writing it in
//     IDML is the plugin-publish adapter's `item-names` step).
//   - Behaviour: the remaining effect paths (beyond v70's drop shadow)
//     apply to graphic lines, cast from the stroke band.
//   - The catalog adds `propertySchemas` (one typed schema per (address
//     kind, path)) and generates `idGrammar` from `Address`.
//   - The script host bridge (ADR 323): `ExecuteScript.hostObjects`
//     (optional bool) says the host answers for `plugin:` addresses; such a
//     script's reply may be `RequestHostObjects { session, calls }`
//     (`HostObjectCall`: get / batch / query / schema / invoke /
//     commands — the last two the typed commands of SDK §21.12; a
//     batch takes `{ op: "invoke", id, args, handle? }` ops), answered by the
//     host with `HostObjectsResult { session, answers, committed? }`
//     (`HostObjectAnswer { value?, error?: { code, reason, index? } }`),
//     whose reply is again `ScriptResult` or `RequestHostObjects`. Boa
//     gains `paged.schema`; a script that wrote through the host undoes
//     as one step. `committed` lists the `appliedSeq`s of the engine
//     writes the host made answering the round: only those and the
//     script's own writes fold into the script's undo step — an edit
//     made while the script waited (a UI edit) is never folded, and the
//     script's records on either side of it stay separate steps.
// Additive on 71, no bump (governance rule 1), v0.71.13 — what a committed
//   change reports and where a page sits (ADR 159): `GestureCommitted.reflow`,
//   `ScriptResult.writes` / `page_ids`, `PageSummary.page_origin` /
//   `spread_id`, and the read-only `tableHeaderRowCount` /
//   `tableFooterRowCount` paths. All optional: a consumer detects them by
//   presence, and one that needs them requires `canvas-wasm >= 0.71.13`.
//   The same release carried insertFootnote / deleteFootnote (ADR 163),
//   deleteHyperlink / editHyperlink (ADR 164) and updateTableOfContents
//   (ADR 165) as new Mutation variants on 71.
// v72 — generated text, notes and bookmarks over the wire: generateIndex
//   (ADR 168), updateCrossReferences (ADR 169), insertNote / editNote /
//   deleteNote / convertNoteToText and the `notes` collection (ADR 172),
//   createBookmark / renameBookmark / moveBookmark / deleteBookmark and
//   `BookmarkSummary.parent` (ADR 173), and `ExportPdfWireOptions.bookmarks`
//   (ADR 171).
// v73 — endnotes edited (ADR 174): insertEndnote, deleteEndnote,
//   convertFootnoteToEndnote and the `endnotes` collection; the first
//   endnote makes the endnote story on a page of its own.
// v74 — tracked changes accepted and rejected (ADR 184):
//   acceptTrackedChange, rejectTrackedChange.
// Additive on 74, no bump (governance rule 1) — `MutationApplied.created_pages`:
//   the pages a mutation created, in creation order (an insertPage, a
//   duplicatePage's copy, each inside a batch). Optional: absent when no
//   page was created.
// rides v74 (added before first consumer sync; v0.74.0 was tagged, never
//   published) — ADR 193, page-item snippets: the `exportElements` request
//   (`ElementsExported` reply) and the `pasteElements` mutation
//   (`Operation::InsertSnippet` / `RemoveSnippet`). Alt+Translate commits
//   as an `InsertSnippet` (GF-2, GF-3).
// Additive on 74, no bump (governance rule 1) — ADR 205,
//   `RequestSnapshot.markers`: a snapshot is drawn as the exports draw the
//   page unless it asks for the canvas's markers. Optional, default false.
// v75 — template permissions (editor `docs/composable-editor.md` §7, engine
//   ADR 1000): `SetSessionPolicy { policy }` → `SessionPolicyApplied`; the
//   typed refusals `WorkerError::NotPermitted` and `WorkerError::Locked`
//   (a locked item's refusal was `NotImplemented` before); the gesture
//   failure `NotPermitted`. A filler session's hit test skips items it may
//   not select. A new message kind an older worker cannot answer, hence
//   the bump.
// v76 — XML tags carry template fields (engine ADR 1002): the XML structure
//   mutations createXmlTag, deleteXmlTag, tagItem, untagItem, tagRange,
//   untagRange and setXmlAttribute; `RequestDerivedTemplateFields { options }`
//   → `DerivedTemplateFields { derivation }`; `OpenAsTemplate { options,
//   only }` (replies as `SetTemplateFields` does); `XmlElementSummary.range`.
//   New message kinds an older worker cannot answer, hence the bump.
//   Rides v76 (unreleased) — engine ADR 1004: `AmendMutation { appliedSeq,
//   mutation }` applies a mutation INTO the undo step `appliedSeq` names
//   (the reply is a mutation's), refused with `WorkerError::NotAmendable`
//   once that step is no longer the last one or an undo/redo ran since.
//   Rides v76 too (ADR 1004 amendment): `ScriptResult.appliedSeq`, the one
//   undo step a script run ended in (a run is one step now), so its change
//   can be amended; the `mutateWithBytesDirect` lane's amending twin.
// Additive on 76, no bump (governance rule 1) — extensions ADR 338,
//   `render.snapshot@2`: `RequestSnapshot.only` / `clip` / `format` /
//   `background` / `trim`, and `SnapshotPng.format` / `rgba` / `region`,
//   all optional with v1 defaults; `SnapshotError::InvalidClip` /
//   `TooLarge` / `NothingDrawn`.
//   An older worker ignores the new fields and answers a whole-page PNG,
//   which a caller detects by the reply's missing `format` / `region`.
// Additive on 76, no bump (governance rule 1) — data ADR 564:
//   `RunContent.textVariable`, the text variable a run is an instance of.
// Additive on 77, no bump (governance rule 1) — data ADR 564:
//   `StorySummary.oversetCells`, the table cells whose text overflows.
// Additive on 76, no bump (governance rule 1) — engine ADR 1035,
//   `RequestSnapshot.story`: a story the document does not hold, laid out
//   and drawn alone (paged.image's type layers). Optional; an older worker
//   ignores it and draws the page, which a caller detects by the reply's
//   region (it covers the story's box only when the story was drawn).
// Rides v76 (unreleased; added before first consumer sync, governance rule
//   4) — engine ADRs 1018 and 1021: the mutations setStyleBasedOn,
//   setListLevel, restartNumbering and findReplace (Operations
//   SetStyleBasedOn, SetListLevel, RestartNumbering and the inverse-only
//   SetParagraphListState); `RequestFindText { spec }` → `FoundText { hits,
//   error? }`. Additive: twelve property paths (Word's character and
//   paragraph additions, `documentShowHiddenText`) and
//   `NumberingListSpec.levels`.
// v77 — named undo steps (engine ADR 1030): `LabelStep { appliedSeq, label
//   }` → `StepLabeled`; `RequestUndoLog { limit }` → `UndoLog
//   { undo, redo, undoLen, redoLen, depth }`; `UndoTo { appliedSeq }` /
//   `RedoTo { appliedSeq }` step the history several steps in one round trip
//   (reply `UndoApplied` / `RedoApplied` with `steps`); `RestoreTo {
//   appliedSeq, label }` goes back to a step as ONE new undo step (reply
//   `MutationApplied`); `SetHistoryDepth {
//   depth }` → `HistoryDepthApplied { depth }`. Additive on the same bump:
//   `AmendMutation.label`, `CommitGesture.label`. New message kinds an older
//   worker cannot answer, hence the bump.
// v77 (rider) — SVG in and out of the engine (engine ADR 1031, `paged-svg`):
//   `RequestSvgImport { pageId, bytes, options }` → `SvgImportPlanned`
//   (the one batch to apply, one undo step, and the report of what was
//   approximated or left out); `ExportSvg { pageId, elementIds, options }`
//   → `SvgExported { svg, report }` / `ExportSvgFailed { error }`. The
//   additive PropertyPath `frameGradientFillStart` rides it. New message
//   kinds an older worker cannot answer, hence the bump.
// v78 (rider) — "Place PSD layers as frames" (engine ADR 1099):
//   `RequestPsdLayersPlace { pageId, bytes, options }` → `PsdLayersPlanned`
//   (the one batch to apply, one undo step, and the losses). The effect
//   kind `patternOverlay` rides it. A new message kind an older worker
//   cannot answer.
// v77 (rider) — view modes and snapping v2 (editor ADR 287):
//   - `SetViewSettings { settings }` → `ViewSettingsApplied { settings }`:
//     the screen's mode (Preview, Outline, Overprint Preview, Pixel
//     Preview). Preview draws overprints as knockouts on both lanes (the
//     GPU screen always did; the CPU tiles simulated them), Overprint
//     Preview simulates them. A raster-time rewrite: no build depends on
//     it.
//   - `SnapSettings` gains `pixel`, `gridEvery` / `gridSubdivisions`,
//     `angleGuides` / `customAngle`, `spacing`, `rotate` and
//     `intersections` (serde-default fields); `SnapSource` gains `pixel`,
//     `angle`, `intersection` and `spacing`; `SnapLine` gains the optional
//     `kind`, `from`, `to`, `angle` and `distance`; `SnapPointResult` gains
//     `angleTarget`; `CameraSabLayout` gains `offsetRotation`.
//   - Gestures: translate snaps rotated members through their oriented
//     box, equal spacing and pixels; scale snaps the dragged handle;
//     rotate snaps to 0/45/90 and the neighbours' angles.
//   - The camera SAB's spare slot (offset 12) carries the view rotation.
//   A new message kind an older worker cannot answer, hence the bump.
// v77 (rider) — Word document structure (engine ADR 1022): the mutations
//   updateFields, insertTextAnchor, deleteTextAnchor, insertCrossReference,
//   insertTableOfContents and insertIndexMarker; `FieldKind::Word` on
//   insertField; `setFlowGrowRule` gains master / firstMaster / evenMaster
//   / sectionStart (additive); `StorySummary.growRule` and
//   `PageSummary.appliedMaster` (additive); the PropertyPath
//   `documentShowFieldCodes`. New mutations an older worker refuses.
// v77 (rider) — free page placement (engine ADR 1011): the `placePage { page,
//   originPt? }` mutation puts a page (an artboard) on the canvas. With it,
//   additive: `DocumentHandle.pageOriginsPt`, `pageOriginsPt` beside every
//   `pageSizesPt` (mutationApplied, undoApplied, redoApplied, fontRegistered,
//   fontRegistryCleared), `PageSummary.canvasOriginPt` / `canvasPlaced` /
//   `boundsPt`, the `pageInfo` tuple's `[x, y]`, and
//   the viewer session's `PageRect.xPt`. A new Mutation kind an older worker
//   cannot apply, hence the bump; it rides the unpublished v77 (added
//   before first consumer sync, governance rule 4).
// v78 — symbols (engine ADR 1039): the mutations createSymbol,
//   redefineSymbol, placeSymbolInstance, breakSymbolLink and deleteSymbol;
//   `FrameRef::Instance` page items. Additive with them: `ElementId::Instance`
//   (`instance:<id>`), the element paths `symbolInstanceTint` /
//   `symbolInstanceNineSlice`, the `symbols` collection. New Mutation kinds
//   an older worker cannot apply, hence the bump.
// v78 (rider) — direction and script slots (engine ADR 1051): the
//   PropertyPaths paragraphDirection, characterDirection,
//   characterEastAsianFont, characterComplexFont, characterComplexFontSize,
//   characterComplexBold, characterComplexItalic, characterComplexScript and
//   characterFontHint; `ParagraphContent.direction` and `RunContent.script`
//   (`RunScriptContent`) on the story read. All optional: an older worker
//   refuses only the new paths.
// v78 (rider) — content controls (engine ADR 1052): the mutations
//   setContentControlValue, toggleContentControl and
//   chooseContentControlItem; `RunContent.control` (`ContentControlContent`)
//   on the story read. New mutations an older worker refuses.
// v78 (rider) — Word's review (engine ADRs 1040 and 1020): the mutations
//   recordChange, acceptChange, rejectChange, insertComment, replyComment,
//   resolveComment, deleteComment and editComment; the PropertyPaths
//   documentTrackChanges, documentTrackChangesAuthor and documentMarkupView;
//   the `comments` collection; additive fields on TrackedChangeSummary
//   (id, kind, end, paragraph), RunContent (change, formatChange, comments),
//   ParagraphContent (markChange, propsChange) and StoryContent (comments).
//   While documentTrackChanges is on, insertText / deleteRange and range
//   formatting record changes. New mutations an older worker refuses.
// v78 (rider) — one loss report (capability register C18): `SvgReport`'s
//   rows are the shared `LossEntry` (`paged-loss`), under `losses` (was
//   `notes` of `SvgNote`); a row's `severity` may also be `info`. The
//   editor and its worker ship as one build.
// v78 (rider) — a cell's own text (engine ADR 1098): the `storyRange`
//   element id takes an optional `cell` (`TextCellAddr`), as `applyStyle`
//   and `insertText` already do, so `setElementProperty` writes direct
//   character and paragraph properties into a table cell and a property
//   read of the same id answers them. Absent ⇒ the body, byte-identical
//   to before; an older engine ignores the field and writes the body, so
//   the editor and its worker ship as one build.
// v78 (rider) — the IDML export's losses (engine ADR 1097):
//   `IdmlExported.lost` is `LossEntry[]` (an `idml.<area>.<what>` code, a
//   severity, the items and the sentence as the message; was `string[]`),
//   and `LossEntry` gains the optional `items`. A sentence from an older
//   worker reads as an `idml.legacy` entry; the editor and its worker ship
//   as one build.
// v78 (rider) — engine ADR 1098, amendment: a caret `storyRange` may name
//   its paragraph (`paragraph`), as `applyStyle` does, so a blank line and a
//   table's own paragraph take direct properties; `recordChange`'s spec
//   takes the look before as properties (`beforeCharacterProperties`,
//   `beforeParagraphProperties`). Additive; absent ⇒ as before.
// v79 — the engine's half of the editor's interaction contract (editor ADR
//   1200, tasks EN1–EN4):
//   - A gesture holds the document (engine ADR 1300): while one is active,
//     `Mutate` (and what lowers to it), `AmendMutation`, `Undo`, `Redo`,
//     `UndoTo`, `RedoTo`, `RestoreTo`, `ExecuteScript` and
//     `HostObjectsResult` are refused whole with the new
//     `WorkerError::GestureInProgress { handle }` (a `MutationFailed`, also
//     for a script). A behaviour an older worker does not have, hence the
//     bump.
//   - The marquee (engine ADR 1011, amendment 1): `RequestMarqueeHits`
//     gains the optional `mode` (`MarqueeMode`: intersect | contain) and
//     `scope` (`MarqueeScope`: document | group { id }), and its rectangle is
//     on the canvas, across pages and from the pasteboard.
//   - Snapping (engine ADR 125, amendment 2): `UpdateGesture` gains the
//     optional `cameraScale` (the wasm `updateGestureRaw` a sixth argument,
//     the camera scale); a held target until the release tolerance;
//     `SnapLine` gains the optional `targetKind` (`SnapTargetKind`);
//     `SnapSource` gains `margin` and `column`.
//   - Live modifiers (engine ADR 193, amendment 1): `BeginGesture` gains the
//     optional `modifiers`; an Alt-drag previews the copy it commits.
// v80 — the engine's second half of the interaction contract (editor ADR
//   1200, tasks EN5–EN8):
//   - The edit scope (engine ADR 1301): `RequestScopeContains { root, ids,
//     members }` answers `ScopeContains { found, contains, members?,
//     stories?, revision }` — whether items lie in an edit context's subtree
//     (`UXI-CTX-010`, `UXI-CTX-011`).
//   - Duplicates are all or nothing (engine ADR 1302): an Alt-drag of a
//     selection on several spreads copies spread by spread; one that cannot
//     be copied is refused at the press with the new
//     `GestureFailure::DuplicateRefused { id, reason }`, and Alt pressed
//     during the drag moves it with `GestureUpdated.duplicateRefused` saying
//     why. A resize of an item drawn from its path carries the path.
//   - The press (engine ADR 1303): `BeginGestureAt(GesturePress)` answers
//     `GestureBegunAt { hit, target, selection, selectionChanged, handle,
//     marquee, outOfScope, refused }` — hit test, selection and gesture
//     begin in one call (`UXI-OWN-006`, `UXI-OWN-007`).
//   - Coalesced writes (engine ADR 1304): `MutateCoalesced { coalesce,
//     mutation, label? }` joins consecutive writes with one key into one
//     undo step; `EndCoalesce { coalesce? }` answers `CoalesceEnded`.
//   - Import losses (engine ADR 1305): `DocumentHandle.losses` (additive,
//     `LossEntry[]`) on every `DocumentLoaded` (`UXI-FIL-002`).
//   New message kinds an older worker cannot answer, hence the bump.
// v81 — the engine's side of the editing aids and Proof view (editor ADR
//   1212, engine ADR 1306):
//   - Hidden characters: `RequestHiddenCharacters { pageIds }` answers
//     `HiddenCharacters { pages, revision }` — per page, per composed line,
//     where its spaces, tabs, returns, forced line breaks, break
//     characters and story end stand (`HiddenCharacterKind`), with the
//     line's baseline, text size and turn. The editor draws them as an
//     overlay.
//   - `ViewSettings` gains `hideNonprinting` (the live build leaves the
//     nonprinting items out, as the export does, and the hit test lands on
//     none) and `proof` (no page edge on either lane, no degraded-asset
//     markers): build options, so `ViewSettingsApplied` gains `rebuilt`.
//   - One screen rule for both lanes: a page draws out to its screen
//     extent (the trim grown to its bleed and pasteboard artwork, within a
//     page's size past each edge); the wasm `renderTilePng` draws that
//     extent on a transparent ground and the new `screenExtent(pageId)`
//     says where it goes.
//   - Per-frame baseline grids: `RequestFrameBaselineGrids { pageIds }`
//     answers `FrameBaselineGrids { grids, revision }`.
//   - Facing pages (engine ADR 1307): `NewBlankDocument` gains `pages` and
//     `facingPages` — page 1 a right-hand page, then left/right spreads,
//     `FacingPages="true"`.
//   - Relink (engine ADR 1308): the mutation `relinkImage { elementId, uri,
//     bytes? }` points a picture at a new source in one undo step, keeping
//     its frame, its fitting and its size.
//   New message kinds an older worker cannot answer, hence the bump.
// v82 — Document X-Ray and the Typography Debugger (editor ADRs 1237 and
//   1238, tasks PX1 and PX2 of the editor's interaction plan):
//   - X-Ray (engine ADR 1309): `RequestExplain { item, aspect?,
//     selection? }` answers
//     `Explained(Explanation)` — the provenance of an item's look and
//     behaviour from the model: the style cascade per property with the
//     winning source and the levels it shadows, the layer, why it is
//     locked or hidden, its link, its bindings, its thread and overset,
//     its object style and effects, what editing its styles changes, and
//     what the document does not store (`unknown`).
//   - Line evidence (engine ADR 1310): `RequestLineEvidence { story,
//     frame?, range?, preview? }` answers `LineEvidence(LineEvidenceReport)`
//     — per composed line the measure, the natural width, the ratio, the
//     word and letter spacing, why it broke, the hyphenation points, the
//     grid; with `preview`, a copy's, the document untouched.
//     `LineLayout` keeps the composer's record of each line
//     (`LineComposition`) on every build.
//   - The dry run (engine ADR 1310): `RequestPreview { mutation, items?,
//     story? }` answers `Previewed(PreviewReport)` — any write applied to a
//     sandbox (a copy of the document in a model of its own), answered as
//     what it creates and removes, the geometry and outlines it leaves and
//     the line evidence; the document untouched.
//   New message kinds an older worker cannot answer, hence the bump.
// v83 — facing pages on an existing document and embedded pictures:
//   - Facing pages (engine ADR 1312): the mutation `setFacingPages { facing
//     }` lays every page out again as facing spreads or single pages, each
//     page's items with it, in one undo step (`doc.facingPages` is its
//     virtual path); in a facing document `insertPage` and `deletePage`
//     keep page 1 on the right and the pairs after it. `DocumentMeta`
//     gains `facingPages`.
//   - Embedded pictures (engine ADR 1313): `LinkSummary` gains `embedded`,
//     and a picture whose bytes live in the document with no link source is
//     listed as `inline:<host id>`; an anchored picture relinks by bytes.
//   A mutation an older worker cannot apply, hence the bump.
// v84 — the first page first (engine ADR 1314): `LoadDocument` (and the binary
//   `loadDocumentDirect`) take `firstPages`, composing those pages first and answering a
//   provisional document (`DocumentHandle.provisional`, `composedPages`); `ComposeNext {
//   priority }` composes the pages in view, then the whole document, and answers
//   `CompositionProgress { pageIds, composed, pageCount, done, pageStructureChanged,
//   pageSizesPt?, pageOriginsPt? }`; the wasm `pageComposed(index)`. A new message kind an
//   older worker cannot answer, hence the bump.
// v85 — the document's rulers and paged's object model of page items (engine ADRs
//   1340-1342): the property paths `documentRulerOrigin`, `documentHorizontalUnits`,
//   `documentVerticalUnits` and `documentZeroPoint` set the document's `<ViewPreference>` and
//   zero point through `Set` on the document; the derived rows `frame.spread`, `frame.group`
//   and `frame.visibleBounds`. Paths an older worker cannot apply, hence the bump.
// v86 — text in paged's object model (engine ADRs 1345-1348): `FindSpec`
//   gains the `pattern` mode (an ECMAScript RegExp taken as written, empty
//   matches hits) and `range` (story characters of `storyId`); the derived
//   rows `frame.frameText` and `cell.cellText` take writes (the text a frame
//   shows, a cell's text), `table.story` and `cell.story` read; a story
//   range's `content` written at an insertion point honours the paragraph it
//   names. A mode, a field and writes an older worker refuses, hence the bump.
// v87 — `documentOverprintBlack` and the XML structure's paths and operations
//   (engine ADRs 1357, 1358): paths an older worker cannot apply, hence the bump.
// v90 — `documentPageWidth`, `documentPageHeight` (engine ADR 1378) and the PDF export's
//   `colorDestination`, `iccProfiles`, `effectCompression`, `richBlack` (1377), all new.
// v91 — revisions, provenance and dry-run reads (engine ADR 1389; Direct Layout EN-1):
//   - The document revision (engine ADR 1301's) with the document's id, `docId` and
//     `revision`, on `MutationApplied`, `UndoApplied`, `RedoApplied`, `GestureCommitted`,
//     `ScriptResult`, `ExportPdfBegun` and `PdfExported`, and the loaded one on
//     `DocumentHandle.revision`; `ExportPdfBegin` takes a `job` (`CheckJob`: what a check
//     checked) that `PdfExported` echoes.
//   - `PreflightFinding.item`: the page item a finding is about.
//   - The mutation `clearProperty { address, path }`: a local value removed, the
//     inherited one back, one undo step.
//   - `RequestProvenance { items }` answers `Provenance`: where each asked property's
//     value comes from (`PropertyFact.path`, per run of a mixed range `TextFacts.runs`).
//   - `RequestStyleImpact` answers `StyleImpact`: a style's uses and the uses that
//     override it, and the pages a change of it moves, from a dry run;
//     `PreviewReport.changedPages` and `pageCountDelta`.
//   - `FlowFacts.oversetLines` and `oversetPreview`.
//   - `FontSummary.faces`: each face the text asks of a family and the face that sets it.
//   - The mutation `setTextDefaults` and `DocumentMeta.textDefaults`, stored in the
//     document, undoable.
//   - `CancelLoad` answers `LoadCancelled`; `DocumentHandle.fontAlerts`, and
//     `CompositionProgress.docId` and `fontAlerts`.
//   New message kinds and mutations an older worker cannot answer, hence the bump.
// v92 — the package plan (engine ADR 1392; Direct Layout 13.22):
//   - `RequestPackagePlan { name, linkBase, noIdml, noPaged, noLinks, noFonts, noReport,
//     instructions, faces, linkSources, pdf }` answers `PackagePlan { name, files, report,
//     reportText }`: every file of the document's package by its path, the report as JSON
//     and as text. `paged package` writes it to disk, the editor into a folder.
//   A new message kind an older worker cannot answer, hence the bump.
//   Also in v92, the separations plate view (engine ADR 1391; Direct Layout EN-sep):
//   - `ViewSettings.plates` draws chosen plates as the press prints them,
//     `RequestSnapshot.plates` exports them (both additive);
//   - `RequestInkAt { pageId, point }` answers `InkAt`, the inks at a point: a new message
//     kind.
//   Riding v92 (Direct Layout FC-3, engine ADR 1393): the property path
//   `imageContentRotationAngle` (a graphic frame's picture turned about the centre of its
//   box), X-Ray's `LinkFacts.pixelSize` and the lock reason `master` (an item inherited
//   from a master); a move of an item on a locked layer is refused as `Locked`.
// v92, with it — lookups (engine ADR 1390; Direct Layout EN-2):
//   - `RequestLookup` answers `Lookup`: a glyph coverage, a range's numbering, a table's
//     shape (spans, header and footer rows, cell styles and overrides), condition,
//     swatch and gradient use, the text fields and variables set in the text.
//   - `RequestPageDeleteConsequences { pageIds }` answers `PageDeleteConsequences`: the
//     threads, frames, pictures, bookmarks and hyperlink destinations a page removal
//     takes.
//   - `StorySummary.excerpt`, `frames` and `pages`; `FindHit.pageId`, `frameId` and
//     `skip`.
//   Added under the same protocol number as the package plan (both land in v92).
// v92, with them — the Direct Layout panels' edits and reads (engine ADR 1394; EN-2b):
//   - Mutations `replaceFont`, `setBookmarkDestination`, `createArticle`,
//     `renameArticle`, `deleteArticle`, `addArticleMember`, `removeArticleMember`,
//     `moveArticleMember`, `anchorFrame` and `setStyleExportTag`; `insertHyperlink` and
//     `editHyperlink` take `anchor` (a text anchor).
//   - Lookups `wrapContour`, `crossReferences` and `exportTags`; a table cell's
//     `paragraphStyles`, `characterStyles` and `text`; a text field's `printed` (page by
//     page); `numbering` labels as printed, a list continued across stories counted on.
//   - `FontFaceResolution.pages` and `firstUse`; `UndoLogEntryWire.storyId`, `pageId`,
//     `snippet` and `at`.
//   - A cell style's `cellInsetTop` … `cellInsetRight` are settable style paths.
//   Additive, under the same protocol number.
// v93 — core gaps the Direct Layout editor tracks collected (engine ADR 1397; EN-3a):
//   - Mutations `removePicture` (a graphic frame emptied of its picture, kept), `fitFrame`
//     (the fit as a mutation of its own, so a batch places and fits in one step),
//     `setHiddenTextView` (the session's view of hidden text: not undone, never saved) and
//     `duplicateSpread` (a whole spread, every page of it).
//   - `setTextDefaults` takes `leading` and `textColumnCount`; `DocumentMeta.textDefaults`
//     reports them. `ViewSettings.showHiddenText`, honoured by the layout; the `doc` path
//     `hiddenTextShown` reads the session's view and writes it through `setHiddenTextView`.
//   - A group has its own text wrap (`frameTextWrap*` on a group, the `wrapContour`
//     lookup); a resize of an auto-fit frame refits its picture in the same step.
//   - `RequestStoryContent.cell` reads a table cell's content; `content` reads and writes a
//     range in a cell. Property paths `characterFillTint`, `frameTextFillColor` and
//     `frameTextFillTint`.
//   - `LinkSummary.master` and the Links list's master pictures; `effectivePpi` worked out
//     for a picture the document has no record for; the lookup `masterItems { pageId }`.
//   New mutations an older worker cannot apply, hence the bump.
// v93, with them — anchored objects, articles in a tagged PDF, declared fonts (engine
//   ADR 1500; EN-3d) and the wrap zone (engine ADR 1501):
//   - Mutation `releaseAnchoredFrame { frameId }`; an anchored object's `elementGeometry`
//     is the box it is drawn in.
//   - `ExportPdfWireOptions.articlesReadingOrder`.
//   - Lookup `declaredFonts`; `wrapContour` answers `holes`, `openHoles`, `contourType`,
//     `contourSource`, `insideEdges` and `invertApplies`.
//   - The property path `frameTextWrapSide`.
//   Additive, under the same protocol number.
// v93, with it — several documents in one worker (engine ADR 1396; editor ADR 1250; Direct
//   Layout EN-MD):
//   - `doc` on `MainToWorker` and `WorkerToMain`: the document a message addresses, a
//     reply or notice is about; absent addresses the active document, so a host that holds
//     one document sends what it always sent.
//   - `LoadDocument.open` and `NewBlankDocument.open` (`replace`, `add`); the binary load
//     takes `doc` and `open` too.
//   - `CloseDocument { doc }` answers `DocumentClosed { doc, active }`, `ActivateDocument
//     { doc }` answers `DocumentActivated`, `RequestDocuments` answers `Documents { docs,
//     active }`.
//   - `RegisterFont` and `ClearFontRegistry` with `doc` address that document's own faces;
//     without it the session's, in every open document (`FontRegistered.documents`,
//     `FontRegistryCleared.documents`). `SetSessionPolicy` and `SetViewSettings` with `doc`
//     set that document's.
//   - `WorkerError::UnknownDocument` answers a message for a document that is not open.
//   New message kinds an older worker cannot answer: they ride v93.
// v93 — a template field in several places (engine ADR 1399; Direct Layout EM-1), riding
// the v93 bump:
//   - Mutation `applyFieldRemedy { field, frameId, remedy? }`: an approved remedy put in
//     force on one of a field's targets, or taken away.
//   - `TemplateFieldSummary.targets` (each target's fit, lines, remedy, zoom, resolution,
//     frame, transform, pixel size and `canCrop`) and `fits`; `FieldDef.targets` and `place`;
//     `Constraints.remedies` and `zoom`.
//   - `Permission` `document.export`: a session that withholds it is refused
//     `exportPdfBegin`, `exportIdml` and `exportSvg`.
//   Additive.
// v93 — the pages of a spread side by side (engine ADR 1011, amendment 2; Direct Layout SP),
// riding the v93 bump:
//   - `pageOriginsPt`, `canvasOriginPt` and `pageInfo` say it: an unplaced page's slot is its
//     place in its spread, no longer one page under the other. No message changes.
//   - The wasm's `pageInfo` answers `[id, w, h, x, y, leftFrom, leftTo, rightFrom, rightTo]`:
//     the stretch of each side that another page of the spread touches (both 0: none).
// v93 — a Black & White has a tint (image ADR 495), riding the v93 bump:
//   - `RasterOp` `blackWhite` gains `tintColor`, absent when untinted, and
//     `brightnessContrast` gains `keepEnds` (Photoshop's curves), absent when off. Additive.
// v93 — an arrangement lists its edges (engine ADR 1508), riding the v93 bump:
//   - `RequestPlanarRegions.edges` asks for `PlanarRegionsResult.edges`. Additive.
// v93 — a cut keeps the appearance (engine ADR 1506), riding the v93 bump:
//   - Mutation `splitPath { elementId, pieces }`. `expandAppearance` takes an oval without
//     vector effects: it becomes its ellipse as a path.
// v93 — a text frame's outlines are its own (engine ADR 1503), riding the v93 bump:
//   - `TextOutlinesResult.overset` and `thread`: text the frame's story has that the
//     outlines do not. `runs` holds the frame's glyphs by ownership, not by position.
//   Additive.
// v93 — text is stepped, copied and undone as a writer sees it (engine ADR 1517), riding the
// v93 bump:
//   - `CaretDirection` gains `previousCharacter`, `nextCharacter`, `previousWord`, `nextWord`,
//     `previousParagraph`, `nextParagraph`, `storyStart` and `storyEnd`.
//   - `ExportText { storyId, start, end, cell }` answers `TextExported { text, formatting }`;
//     Mutation `formatInsertedText` puts the formatting on text just inserted.
//   - `UndoApplied.textSelection` and `RedoApplied.textSelection`: the text the step changed.
//   Additive.
// v93 — operations on a set of page items (engine ADR 1528), riding the v93 bump:
//   - Mutations `alignItems`, `transformItems`, `resizeItems`, `arrangeItems` and
//     `deleteItems`: the engine reads where the items are and works out the rest. Each is one
//     undo step, or none when it changes nothing. Additive.
// v93 — composite operations (engine ADR 1529), riding the v93 bump:
//   - Mutations `mergeCells`, `distributeColumns`, `createCellStyleFrom`, `createGuides`,
//     `moveSwatchesToGroup`, `replaceMaster`, `makeClippingMask`, `releaseClippingMask`,
//     `clearOverrides`, `insertPolygon`, `editAnchors`, `arrangeArtboards`, `resizeArtboard`,
//     `setTemplateField`, `makeAlternates`, `cutPathAt`, `insertBarcode`, `redefineStyle` and
//     `createParagraphStyleFrom`, and `moveGuide.page`. Each reads the document when it applies
//     and is one undo step, or none when it changes nothing. Additive.
//   - `NewBlankDocument.setup`: margins, columns, bleed and slug, with no edit. Additive.
// v93 — drawing operations (engine ADR 1550), riding the v93 bump:
//   - Mutations `reversePath`, `averageEndpoints`, `makeCompoundPath`, `releaseCompoundPath`,
//     `convertToPath`, `createOutlines`, `cutPathsAlong`, `erasePathsAlong`,
//     `joinPathsAlong`, `buildShapes` and `reshapePath`. Each reads the document when it
//     applies and is one undo step. Additive.
//   - Lookup `outlines`: what such an operation would draw, or why it would be refused.
//   - `minted[].pieceOf`: the item a cut took a new one from. Additive.
//   - A `framePath` write with an empty `subpathOpen` leaves the path without flags: every
//     contour is closed.
// v93 — recipes (engine ADR 1551), riding the v93 bump:
//   - Mutations `makeRepeat`, `makePattern`, `makeBlend`, `putObjectsOnPath`, `updateRecipe`,
//     `updateRecipes`, `releaseRecipe` and `savePatternSwatch`. Additive.
//   - Lookup `recipes`: every recipe with its sources, its settings and what it made.
//
// v93 — live paint (engine ADR 1552), envelopes (engine ADR 1553) and perspective (engine ADR
// 1554), riding the v93 bump:
//   - Mutations `makeLivePaint`, `paintLivePaint`, `closeLivePaintGap`, `makeEnvelope`,
//     `expandEnvelope`, `setPerspectiveGrid`, `putOnPerspective`, `moveOnPerspective`,
//     `drawOnPerspective` and `releaseFromPerspective`; `updateRecipe` takes `livePaint` and
//     `answers`. Additive.
//   - Lookups `livePaint` (the regions, edges and gaps of a group, and what an update would ask)
//     and `perspectiveGrids`.
//
// v93 — drawing from numbers and brushes (engine ADR 1555), distorting paths (engine ADR 1556),
// symbols (engine ADR 1557), colours (engine ADR 1558) and graphic styles (engine ADR 1559),
// riding the v93 bump:
//   - Mutations `insertArc`, `insertSpiral`, `insertRectGrid`, `insertPolarGrid`, `insertFlare`,
//     `paintStroke`, `eraseStroke`; `liquifyPaths`, `puppetWarp`; `replaceSymbol`, `spraySymbol`,
//     `brushSymbols`; `recolorArtwork`, `replaceWithPicture`; `saveGraphicStyle`,
//     `applyGraphicStyle`, `redefineGraphicStyle`, `breakGraphicStyleLink`, `renameGraphicStyle`,
//     `deleteGraphicStyle`, `mergeGraphicStyles`, `importGraphicStyles`. Additive.
//   - Lookups `artworkColors` (the colours of items and what they would become) and
//     `graphicStyles` (each with its look and what follows it, and a file of them).
//   - Mutations `setAppearance` and `convertAppearances`, and the lookup `appearances` (the fills
//     and strokes of items, each list the lowest first). Additive.
//
// v93 — pictures traced to paths, and the symbols of older versions (engine ADR 1560), riding the
// v93 bump:
//   - Mutations `traceImage`, `setTraceLive` and `convertSymbols`. Additive.
//   - Lookups `imageTraces` (what was traced, and what was edited since) and `tracePlan` (what
//     `traceImage` would read, for a surface that traces off the document).
//
// v93 — brushes and width profiles of strokes (engine ADR 1561), riding the v93 bump:
//   - Mutations `applyBrush`, `removeBrush`, `applyWidthProfile` and `saveBrush`. Additive.
//   - Lookup `brushes` (the brushes and width profiles of the program and of the document).
// v93 — text a selection covers, and one hit of a find (engine ADR 1530), riding the v93 bump:
//   - Mutation `formatText`: properties on the characters or the paragraphs of a selection, or
//     on the word a caret touches. `WordBounds.word`.
//   - `FindSpec.replace` and `FindHit.replacement`; `findReplace.at` and
//     `findReplace.eligibleOnly`. Additive.
// v93 — alternative text is an item property (engine ADR 1532), riding the v93 bump:
//   - Property path `itemAltText`. Additive.
// v93 — design constraints are measured by the engine (engine ADR 1533), riding the v93 bump:
//   - Lookup `constraints` and Mutation `repairConstraint`. Additive.
// v93 — operations on a slide deck (engine ADR 1580), riding the v93 bump:
//   - Mutations `insertSlide`, `deleteSlides`, `setSlideLayout`, `resetSlides`,
//     `setSlideSection`, `insertPlaceholder`, `deletePlaceholder`, `setPlaceholderStyle`,
//     `applySlideTheme` and `setSmartArtText`: the engine reads the deck's labels, its layouts
//     and placeholders. Each is one undo step, or none when it changes nothing. Additive.
// v93 — a document's structure, media and an item in another's place (engine ADR 1581), riding
//   the v93 bump:
//   - Mutations `insertBreak`, `setPageSetup`, `setSectionHeaders`, `insertMedia` (its empty
//     `poster` is a slot for the byte lane) and `replaceItem`; lookup `sectionHeaders`. Additive.
// v93 — a group carries its name (engine ADR 1030, amendment), riding the v93 bump:
//   - Mutation `batch { ops, label? }`: the name of its undo step, in the caller's words.
//     Without one the step is named after what the children do together. Additive.
//   - `WithdrawStep { appliedSeq }`: undo the caller's own last step and drop it from the
//     history. Reply `UndoApplied` or `MutationFailed { NotAmendable }`. Additive.
//   - `StartHistory`: the document as it is now is how it was made; every step is dropped.
//     Reply `UndoLog`, empty. Additive.
// v93 — artboards, and the pages of a PDF (draw ADR 385), riding the v93 bump:
//   - Mutations `nameArtboard`, `addArtboard` and `orderArtboard`: one undo step each, or
//     none when nothing changes. Additive.
//   - `ExportPdfWireOptions.pages`: the pages by index, in the place of `pageFrom` and
//     `pageTo`. Additive.
