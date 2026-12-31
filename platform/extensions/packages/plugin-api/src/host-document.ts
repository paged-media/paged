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

// The document door, `host.document`: the one write door, undo, the
// document's reads (collections, properties, geometry, the scene tree,
// a story, a dry run, provenance, a style's impact, the lookups) and its
// events.
// Re-exported from host.ts, where the rest of the BundleHost lives.

import type {
  CollectionName,
  DocumentMeta,
  ElementGeometryItem,
  ElementId,
  ElementProperties,
  HitFilter,
  HitResult,
  LookupAnswer,
  LookupQuery,
  PageDeleteConsequences,
  PageId,
  PathAnchorsResult,
  PreviewQuery,
  PreviewReport,
  ProvenanceQuery,
  ProvenanceReport,
  SceneTreeNode,
  SnapPointQuery,
  SnapPointResult,
  StyleCollection,
  StyleImpactQuery,
  StyleImpactReport,
  StyleProperties,
} from "./wire.js";
import type {
  ActiveDocumentSurface,
  DocumentOpenedEvent,
} from "./open-documents.js";
import type {
  Disposable,
  DocumentChangeEvent,
  DocumentPlaceholder,
  FrameChainLink,
  MutateOptions,
  MutateWithBytesOptions,
  MutationOutcome,
  PlanarRegionsOptions,
  PlanarRegionsResult,
  PluginMetadataEnvelope,
  PsdLayersPlaceRequest,
  PsdLayersPlaceResult,
  StoryContent,
  SvgExportRequest,
  SvgExportResult,
  SvgImportRequest,
  SvgImportResult,
  SwatchDisplay,
  UndoLog,
  WillSaveEvent,
} from "./host.js";
import type { MutationInput } from "./mutations.js";
import type { DocumentPlateReads } from "./plates.js";

export interface DocumentSurface
  extends DocumentPlateReads, ActiveDocumentSurface {
  /** The single write door. Accepts `MutationInput` — the vendored
   *  `Mutation` union PLUS the protocol-ahead ops the vendored wire
   *  hasn't absorbed yet (see mutations.ts). Widening an accepted
   *  input is additive: every `Mutation` still passes. */
  mutate(
    mutation: MutationInput,
    options?: MutateOptions,
  ): Promise<MutationOutcome>;
  /**
   * Protocol 66 — the same write door as {@link mutate}, with image bytes
   * that cross as a `Uint8Array` instead of a JSON `number[]`. `bytes` goes
   * to the FIRST slot in `mutation` that is `[]` (depth-first through a
   * `batch`): the `bytes` of a `replaceImageBytes` or a `relinkImage`, the
   * `poster` of an `insertMedia`. So a baked image and the
   * `setPluginMetadata` that describes it commit as one undoable step:
   *
   * ```ts
   * await host.document.mutateWithBytes(
   *   { op: "batch", args: { ops: [
   *     { op: "replaceImageBytes", args: { elementId, bytes: [] } },
   *     { op: "setPluginMetadata", args: { elementId, key, value } },
   *   ] } },
   *   png,
   *   { transfer: true },
   * );
   * ```
   *
   * A mutation with no such slot is refused (`applied: false`) rather
   * than applied without the bytes. Same gates and outcome as `mutate`:
   * `capabilities.document.write`, metadata only under this plugin's own
   * key, never a throw. `options.transfer: true` hands the buffer to the
   * host, which may detach it; the default copies. `options.amend` joins
   * the write to an existing undo step, as `mutate`'s does.
   *
   * Call it unconditionally. Where the host wires the binary lane,
   * `supports("document.mutateBinary@1")` is true and the bytes are not
   * converted; otherwise the SDK splices `Array.from(bytes)` into the slot
   * and takes the `mutate` path (the size limit of the JSON channel then
   * applies).
   */
  mutateWithBytes(
    mutation: MutationInput,
    bytes: Uint8Array,
    options?: MutateWithBytesOptions,
  ): Promise<MutationOutcome>;
  /**
   * Editor ADR 1203, amendment 3 — run `writes` as part of opening the
   * document: a module bringing what an older version saved up to date (a
   * migration), not an edit. When the document read as its file before,
   * and only this bundle's writes during `writes` changed it, it still
   * reads as its file afterwards: the editor does not say "Unsaved changes"
   * for it. Its steps stay in the undo history, and undoing one is an edit.
   * Scopes of several bundles that overlap count together. Resolves or
   * rejects as `writes` does. Probe `supports("document.opening@1")`; an
   * older host has no such member: run the writes plainly.
   */
  whileOpening?<T>(writes: () => Promise<T>): Promise<T>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /**
   * Engine ADR 1030 — the named undo timeline: the newest `limit` undo
   * steps (oldest first) and redo steps (next redo first); all of them
   * without a limit. A read: `capabilities.document.read`. Probe
   * `supports("document.undoLog@1")`; an older host rejects.
   */
  undoLog(options?: { limit?: number }): Promise<UndoLog>;
  /**
   * Engine ADR 1030 — undo every step down to and including the step
   * `appliedSeq` names (an {@link UndoLog.undo} entry), in one engine round
   * trip; the document is then as it was before that step. `false` when
   * that step is not on the undo log (nothing moved). A write door:
   * `capabilities.document.write`. Probe `supports("document.undoLog@1")`.
   */
  undoTo(appliedSeq: number): Promise<boolean>;
  /** Engine ADR 1030 — redo every step up to and including the step
   *  `appliedSeq` names (an {@link UndoLog.redo} entry), in one round
   *  trip. `false` when it is not on the redo log. */
  redoTo(appliedSeq: number): Promise<boolean>;
  collection<T>(name: CollectionName): Promise<readonly T[]>;
  meta(): Promise<DocumentMeta>;
  pathAnchors(id: ElementId): Promise<PathAnchorsResult | null>;
  /** B-19 — the typed element-properties read (every PropertyPath/Value
   *  entry the engine exposes for `id`, the same snapshot panels bind
   *  against). Retires the v0 `host.editor.client.send` escape hatch
   *  the draw fill panel used. `null` for an unknown element. */
  elementProperties(id: ElementId): Promise<ElementProperties | null>;
  /**
   * A document style's properties as the engine resolves them (extensions
   * ADR 336): its own entries plus what it inherits through `BasedOn`, the
   * same snapshot the host's style panels read. A bundle that shows
   * content in a document style draws with these. `null` for an unknown
   * style. Probe `supports("document.styleProperties@1")`.
   */
  styleProperties(
    collection: StyleCollection,
    styleId: string,
  ): Promise<StyleProperties | null>;
  /**
   * How document swatches look on screen (extensions ADR 336): each id's
   * display colour after the document's colour management, so CMYK, spot
   * and Lab swatches show as the canvas shows them, plus the out-of-gamut
   * verdict. Unknown ids are left out. Re-read after a `swatches` change
   * (`document.onDidChange`). Probe `supports("document.swatchDisplay@1")`.
   */
  swatchDisplay(swatchIds: readonly string[]): Promise<SwatchDisplay[]>;
  /**
   * B-22 (protocol v57) — the planar-REGION read door: resolve the faces
   * of the arrangement `elementIds` forms (the areas the overlapping
   * paths divide the plane into, one level below element hit-testing).
   * Retires the v0 `host.editor.client.send({ kind:
   * "requestPlanarRegions" })` escape hatch paged.draw's Shape Builder
   * used.
   *
   * With `point` (in the first element's own path space, the one
   * `pathAnchors` reports for it) it answers
   * ONLY the face under it — the hover query, which costs N
   * point-in-path tests plus one region materialisation instead of a
   * full enumeration. Without it, every face comes back.
   *
   * Pure READ, gated on `capabilities.document.read`. Face ids are stable
   * for the same inputs, so a hovered id is handed straight to the
   * `pathfinderFaces` mutation.
   *
   * Engine ADR 1395: each face lists the ids of its edges (`edgeIds`), and
   * where an open path leaves the boundary unclosed the answer names the
   * gap (`gaps`) and the faces it opens (a face's `gapIds`). An engine
   * before it leaves those fields out.
   *
   * Engine ADR 1508: `options.edges` lists the edges too (`edges`), the
   * parts of the paths between the places where they meet.
   *
   * Answers the FULL {@link PlanarRegionsResult} — never a bare face
   * array — because a refusal (`found: false` + `reason`: input cap,
   * unresolvable id, or a host whose engine predates the door) must not
   * be readable as "no regions". A host that cannot answer comes back as
   * a refusal with a reason — never a throw (the undeclared-capability
   * gate is the one exception, as on every read door). Probe
   * `supports("document.planarRegions@1")` for whether the facade
   * forwards at all.
   */
  planarRegions(
    elementIds: ElementId[],
    point?: [number, number],
    options?: PlanarRegionsOptions,
  ): Promise<PlanarRegionsResult>;
  /**
   * v67 (RFI C-68) — snap one page-local point the way the host's own
   * tools do: to the anchors, frame corners and centres of every visible
   * element, the page, the x / y lines through all of them (smart
   * guides), ruler guides, the document grid and the nearest outline,
   * with the session's tolerance and switches. One engine resolver
   * answers the Pen, Direct Selection, a move and this door, so a plugin
   * tool snaps exactly like the host.
   *
   * Leave the path being edited out with `exclude` (`anchors` names the
   * dragged ones; the element's outline is then skipped too, since the
   * host is previewing a shape the engine has not seen), and add the
   * points of a path still being drawn with `extraPoints`.
   *
   * Pure READ, gated on `capabilities.document.read`. Never throws: a
   * host whose engine predates v67 answers the point unsnapped
   * (`snapped: false`). Probe `supports("document.snapPoint@1")`.
   */
  snapPoint(query: SnapPointQuery): Promise<SnapPointResult>;
  /** D-01 (protocol v43) — enumerate every plugin-tagged placeholder
   *  field in the document, in story order. Offsets are FRESH-READ
   *  addresses (a placeholder is its own tagged run; re-enumerate
   *  before each write pass — the refresh loop's contract). Writes ride
   *  `mutate`: `insertField` with the `placeholder` FieldKind places
   *  one; `setFieldValue` re-resolves it (one undoable step). */
  placeholders(): Promise<readonly DocumentPlaceholder[]>;
  hitTest(
    pageId: PageId,
    point: [number, number],
    filter?: HitFilter,
  ): Promise<HitResult | null>;
  elementGeometry(ids: ElementId[]): Promise<ElementGeometryItem[]>;
  /**
   * The scene outline: spread → page → page items, a group's members as
   * its `children`. Engine ADR 1010 (`supports("document.clipGroups@1")`):
   * a frame's pasted-in (paste-into) content is listed as ITS `children`
   * too, so every page item of the document is reachable here — a bundle
   * no longer keeps its own index of what it pasted in — and a clip
   * group's row carries `clip: true` (its last child is the clipping
   * path). An older engine lists no pasted-in content.
   */
  tree(): Promise<SceneTreeNode[]>;
  /**
   * C-16 — the per-element PARENTAGE read: the nearest ANCESTOR that is
   * itself an addressable element (a group, or since engine ADR 1010 the
   * frame a page item is pasted into — the two element kinds that nest
   * page items), or `null` when there is none.
   *
   * Consumer: paged.draw's `selectParentGroup` command
   * (`draw-bundle/src/commands/select-parent-group.ts`), which climbs to
   * the containing group on every press. Without this door it re-read
   * `tree()` and walked the WHOLE scene tree per invocation — O(document)
   * per keystroke, a cost its own module header records as a named gap.
   *
   * `null` is the honest answer for three distinct cases a caller need
   * not distinguish: the element is top-level (its container is a Page /
   * Spread, which is NOT an element and never a selection target), the
   * id does not resolve, or the address is a story/table range (those
   * never nest in groups).
   *
   * A pure READ gated on `capabilities.document.read`, resolved from the
   * SAME scene-tree the `tree()` door reads — no extra engine query and
   * no wire op of its own. The host keeps a parent
   * index and rebuilds it when the document changes, so the O(document)
   * walk happens once per EDIT rather than once per press. It is
   * therefore exactly as fresh as `tree()` and no fresher.
   */
  parentOf(id: ElementId): Promise<ElementId | null>;
  /** Read a text frame's thread topology (protocol v38, C-2/S-05) — the
   *  ordered chain of frames a story flows through, tail-overflow flagged.
   *  Empty when the story has no frame or no document is loaded. A
   *  pagination consumer reads this to know the real host chain (rather
   *  than a caller-supplied one). */
  frameChain(storyId: string): Promise<FrameChainLink[]>;
  /** Try a write on a copy of the document (engine ADRs 1310, 1382): what
   *  it would create and remove, the geometry it would leave, the stories it
   *  would leave overset beside those overset now, and the page count. The
   *  document, its undo history and its revision are untouched, so it is a
   *  read (`capabilities.document.read`). Gated:
   *  `supports("document.dryRun@1")`. */
  dryRun(query: PreviewQuery): Promise<PreviewReport>;
  /** Where each asked property's value comes from (engine ADR 1389,
   *  protocol 91), for many objects in one round trip: per address (a text
   *  range, a story, a page item, a paragraph, character or object style)
   *  the facts of the asked `paths` (object-model paths such as
   *  `characterFontSize`, or X-Ray's names; none asks for all), the style
   *  chains that apply, and for a mixed text range each run's facts. Each
   *  fact names the `path` that writes it. Stamped with the document and
   *  revision it read. A read (`capabilities.document.read`). Gated:
   *  `supports("document.provenance@1")`. */
  provenance(query: ProvenanceQuery): Promise<ProvenanceReport>;
  /** What a style reaches (engine ADR 1389, protocol 91): its uses and
   *  those of the styles based on it, the uses whose own value wins for the
   *  changed property, their pages, and with a `change` the pages a dry run
   *  of it lays out differently and the page-count delta. The document is
   *  untouched. A newer call supersedes an older one, which resolves
   *  `null`. A read (`capabilities.document.read`). Gated:
   *  `supports("document.styleImpact@1")`. */
  styleImpact(
    query: Omit<StyleImpactQuery, "ticket">,
  ): Promise<StyleImpactReport | null>;
  /** One of the direct editor's lookups (engine ADR 1390, protocol 92):
   *  `query.kind` names it and the answer's `kind` says which — a face's
   *  glyph coverage, a range's numbering, a table's shape (spans, header
   *  and footer rows, cell styles and overrides), condition, swatch and
   *  gradient use, the text fields and variables in the text. A read
   *  (`capabilities.document.read`). Gated: `supports("document.lookup@1")`. */
  lookup(query: LookupQuery): Promise<LookupAnswer>;
  /** What deleting pages takes with it (engine ADR 1390, protocol 92): the
   *  pages left, the text frames and pictures on them, each thread the
   *  removal breaks (frames removed and left, the page its text goes on
   *  to, an excerpt), and the bookmarks and hyperlink destinations on the
   *  pages. Nothing is deleted. A read (`capabilities.document.read`).
   *  Gated: `supports("document.pageDeleteConsequences@1")`. */
  pageDeleteConsequences(pageIds: PageId[]): Promise<PageDeleteConsequences>;
  /** DOC-03 (protocol v54) — read a story's full content (paragraphs → runs →
   *  text + applied styles + direct overrides), or `null` when the story id
   *  doesn't resolve. Where `collection<StorySummary>("stories")` gives counts,
   *  this gives the decoded text + formatting needed to read an EDITED document
   *  back and diff it (paged.doc edited save-back). A host whose engine cannot
   *  read a story answers `null` too, and never throws for it: probe
   *  `supports("document.readStory@1")` to tell the two apart. */
  storyContent(storyId: string): Promise<StoryContent | null>;
  /**
   * Engine ADR 1031 (protocol v77) — import an SVG (or SVGZ) file as
   * native page items, as ONE undo step. The engine reads it with usvg
   * (`<use>`, `<defs>`, `<symbol>`, CSS, units and transforms resolved)
   * and lowers it to paths and compound paths, swatches, gradients,
   * groups, clips, opacity masks, placed pictures and text frames; the
   * batch is applied through `mutate` (gated on
   * `capabilities.document.write`). `report` names every construct that
   * was approximated or left out (a filter, an external image, text in a
   * font the document lacks, …).
   *
   * Lands on `options.pageId` (else the active page); `options.origin`
   * is where the drawing's top-left lands (page-local pt; else centred).
   * Never throws: a host or engine without the door answers
   * `{ applied: false, error }`. Probe `supports("document.importSvg@1")`.
   */
  importSvg(
    bytes: Uint8Array,
    options?: SvgImportRequest,
  ): Promise<SvgImportResult>;
  /**
   * Engine ADR 1099 (protocol v78) — place a PSD's (or PSB's) LAYERS as
   * frames, as ONE undo step: each pixel layer a frame at its place on the
   * canvas with its pixels (its layer mask applied), blend mode, opacity,
   * fill opacity (the frame's content opacity) and layer style — the
   * style as the frame's effect stack, drawn by the engine's layer-style
   * evaluator as Photoshop draws it and editable as effects. Several
   * frames are grouped (`options.group: false` keeps them apart). The
   * batch is applied through `mutate` (gated on
   * `capabilities.document.write`); `losses` names what a frame could not
   * carry.
   *
   * Lands on `options.pageId` (else the active page); `options.origin` is
   * where the canvas's top-left lands (page-local pt; else centred).
   * Never throws: a host or engine without the door answers
   * `{ applied: false, error }`. Probe `supports("document.placePsdLayers@1")`.
   */
  placePsdLayers(
    bytes: Uint8Array,
    options?: PsdLayersPlaceRequest,
  ): Promise<PsdLayersPlaceResult>;
  /**
   * Engine ADR 1031 (protocol v77) — a page, or some of its items, as an
   * SVG document: paths with their fills and strokes, linear and radial
   * gradients, opacity and blend modes, clips and masks, pictures as data
   * URIs, and text as outlines or (`options.text: "text"`) as `<text>`
   * naming its font. With `elementIds` the view box fits what they draw.
   * Pure READ, gated on `capabilities.document.read`. Never throws: an
   * engine without the door answers `{ svg: null, error }`. Probe
   * `supports("document.exportSvg@1")`.
   */
  exportSvg(request?: SvgExportRequest): Promise<SvgExportResult>;
  /**
   * Every committed change to the document, whatever committed it: a
   * mutation, an undo or redo, a canvas gesture's commit, a script run
   * (see {@link DocumentChangeEvent} for the kinds). A gesture still in
   * flight, a cancelled one and a script suspended on the host's objects
   * are not changes, nor (from engine 0.71.13) a script that only read,
   * nor an operation that had nothing to do (what is aligned already).
   * Gated on `capabilities.document.read`. Probe
   * `supports("document.onDidChange@2")`: a host without it reports
   * mutations, undos and redos only. `document.onDidChange@3`: the host
   * passes a gesture's `reflow` and a script's pages through when the
   * engine sends them.
   */
  onDidChange(listener: (e: DocumentChangeEvent) => void): Disposable;
  /**
   * W-22 — a document became the active one: opened from a file, created
   * with File ▸ New, loaded by a plugin through `host.nativeDocument`, or,
   * where the host holds several open, switched to (`returning` when it was
   * active before). Fires AFTER the engine holds the document and the doors
   * address it, so the listener can read it (parts, metadata, collections)
   * straight away.
   *
   * A bundle that keeps per-document state (a render cache, a parts
   * index) resets it here, or keys it by `activeId()`. What it still has to
   * write into the document being left it writes in `onWillSave`, which the
   * host calls and awaits first.
   *
   * Gated on `capabilities.document.read`, like `onDidChange`. Probe
   * `supports("document.onDidOpen@1")`. A document already open when the
   * bundle activates is NOT replayed: read it at activation.
   */
  onDidOpen(listener: (e: DocumentOpenedEvent) => void): Disposable;
  /**
   * Called before the host serialises the document to a file, and before
   * it shows another open document in its place; the save, or the switch,
   * WAITS for the returned promise, so a bundle can commit pending state
   * (write parts, bake pixels) first. Reject when that state could NOT be
   * put in the document: the host then asks the person whether to try
   * again, keep editing or go on without it, and shows the error's message
   * as the reason, so word it for them. The other bundles' listeners still
   * run. Probe `supports("document.onWillSave@1")`: without a
   * host backend the listener is held but never called.
   */
  onWillSave(listener: (e: WillSaveEvent) => void | Promise<void>): Disposable;
  /**
   * Plugin-metadata carrier (protocol v33) — read this plugin's
   * metadata envelope on a leaf page item, or `null` when absent.
   * The key is implicit: `x-paged:<manifest shortname>` — a bundle
   * can only see and write its OWN namespace (enforced by the host;
   * the engine additionally gates prefix/size/envelope).
   */
  getMetadata(id: ElementId): Promise<PluginMetadataEnvelope | null>;
  /**
   * Write (or clear, with `null`) this plugin's metadata on a leaf
   * page item. One ordinary mutation through the same door as
   * `mutate` — full undo/redo, engine-gated (64 KiB cap, JSON
   * envelope shape). IDML round-trips it as a `Properties/Label`
   * `KeyValuePair`, which InDesign preserves verbatim.
   */
  setMetadata(
    id: ElementId,
    envelope: PluginMetadataEnvelope | null,
  ): Promise<MutationOutcome>;
  /**
   * Protocol 69 — read this plugin's DOCUMENT-scoped metadata envelope
   * (the document's own Label, not a page item's), or `null` when absent
   * or when the engine predates protocol 69. Same implicit key as
   * {@link getMetadata}: `x-paged:<manifest id>`. Probe
   * `supports("document.documentMetadata@1")`.
   */
  getDocumentMetadata(): Promise<PluginMetadataEnvelope | null>;
  /**
   * Protocol 69 — write (or clear, with `null`) this plugin's
   * document-scoped metadata: state that belongs to no frame, such as a
   * data session or the version of this plugin's container parts that is
   * live. One undoable step through `mutate` (engine op
   * `setDocumentMetadata`, which also composes inside a `batch`), engine-
   * gated like {@link setMetadata}. Persisted in a `.paged` document; from
   * protocol 70 an `.idml` export keeps it as a `Properties/Label` entry
   * on the designmap's `Document` (InDesign preserves it verbatim). An
   * engine older than 69 answers `applied: false`.
   */
  setDocumentMetadata(
    envelope: PluginMetadataEnvelope | null,
  ): Promise<MutationOutcome>;
}
