/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Main-thread client for the canvas worker.
//
// Owns the worker handle, the next outgoing seq, the reply
// pending-promise table, and the camera SAB. UI code sends typed
// messages and awaits typed replies; the protocol envelope shape
// stays internal.
//
// SDK Phase 1 — this lives in `@paged-media/client`, framework-agnostic.
// No React imports. The worker URL is injected by the consumer
// (the canvas app constructs it via `new URL("./worker/worker.ts",
// import.meta.url)`) because `import.meta.url` here would resolve
// against this file's location in the package, not the app's
// worker.

import {
  type CaretDirection,
  type CaretGeometry,
  type CollectionName,
  type ColorPreview,
  type ContentSelection,
  type DocumentHandle,
  type DocumentMeta,
  type DocumentStats,
  type ExportPdfWireOptions,
  type PackagePlanQuery,
  type ElementGeometryItem,
  type FontScope,
  type ElementId,
  type GestureAnchor,
  type GestureHandle,
  type GestureModifiers,
  type ElementProperties,
  type FrameChainLink,
  type GestureType,
  type GesturePress,
  type PageHiddenCharacters,
  type FrameBaselineGrid,
  type ExplainAspect,
  type Explanation,
  type LineEvidenceQuery,
  type LineEvidenceReport,
  type PreviewQuery,
  type PreviewReport,
  type CheckJob,
  type LookupAnswer,
  type LookupQuery,
  type PageDeleteConsequences,
  type ProvenanceQuery,
  type ProvenanceReport,
  type StyleImpactQuery,
  type StyleImpactReport,
  type SessionPolicy,
  type TemplateFieldProblem,
  type TemplateFieldSummary,
  TemplateFinding,
  type TemplateFieldValue,
  type DeriveOptions,
  type Derivation,
  type GradientDetail,
  type LayerSummary,
  type LineBounds,
  type LodTier,
  type MarqueeMode,
  type MarqueeScope,
  type SceneLayer,
  type SceneTreeNode,
  type MainToWorkerKind,
  type Mutation,
  type PageId,
  type PageSetup,
  type ParagraphBounds,
  type PathAnchorsResult,
  type ProviderTileWire,
  type ResourceTilesNeededWire,
  type SelectionMode,
  type SelectionRect,
  type SnapLine,
  type SnapSettings,
  type SnapshotPng,
  type SvgExportOptions,
  type SvgImportOptions,
  type SvgImportPlan,
  type SvgReport,
  type ViewSettings,
  type TextCellAddr,
  type WordBounds,
  type WorkerToMain,
} from "./protocol";
import { CameraBuffer, type Camera } from "./sab/camera";
import { GestureBuffer } from "./sab/gesture";
import { type DataCallAnswerer } from "./sab/data-bridge";
import type {
  UndoLog,
  ReplyGate,
  SnapshotBackendInfo,
  SnapshotOptions,
  JournalDrain,
  CanvasClientOptions,
  HostObjectsAnswerer,
  UndoGroupResult,
  IdmlExport,
  GesturePressResult,
  EditScope,
  PdfExportResult,
  ColorComputeArgs,
} from "./client-impl/api";
import { ClientCore, detachedCore } from "./client-impl/core";
import { openView, type ViewSurfaceOptions } from "./client-impl/view";
import { openViewPdf, type ViewPdfOptions } from "./client-impl/view-pdf";
import {
  GESTURE_WAIT_MS,
  HISTORY_WAIT_MS,
  MOVES_THE_HISTORY,
  WAITS_FOR_GESTURE,
} from "./client-impl/support";
import { UndoGroupState, sendInUndoGroup } from "./client-impl/undo-group";
import { postNow } from "./client-impl/post";
import * as historyImpl from "./client-impl/history";
import * as gesturesImpl from "./client-impl/gestures";
import * as documentsImpl from "./client-impl/documents";
import * as exportsImpl from "./client-impl/exports";
import * as settingsImpl from "./client-impl/settings";
import * as readsImpl from "./client-impl/reads";
import * as bytesImpl from "./client-impl/bytes";
import * as scriptImpl from "./client-impl/script";
import * as fontsImpl from "./client-impl/fonts";

export {
  type UndoLog,
  type ReplyGate,
  type SnapshotBackendInfo,
  type SnapshotOptions,
  type JournalDrain,
  type CanvasClientOptions,
  type DefaultFontFace,
  type StandInsWanted,
  GestureInProgressError,
  gestureInProgressOf,
  TYPING_SETTLE_MS,
  TYPING_HOLD_MAX_MS,
  type HostObjectCallWire,
  type HostObjectAnswerWire,
  type HostObjectsRound,
  type HostObjectsAnswerer,
  changesTheDocument,
  documentChangeOf,
  onDocumentChange,
  type DocumentChange,
  type UndoGroupResult,
  type IdmlExport,
  type GesturePressResult,
  type EditScope,
  type PdfExportResult,
} from "./client-impl/api";

export class CanvasClient {
  /** The state and message plumbing behind the methods
   *  (`./client-impl/core`), set by the constructor. */
  private coreState: ClientCore | undefined;
  /** {@link coreState}. An object made from the prototype alone (a test's
   *  typed client over a `send` of its own) was never constructed: it gets
   *  a state with every field unset, as its own fields were. */
  private get core(): ClientCore {
    return (this.coreState ??= detachedCore(this));
  }
  /**
   * The view transform, in shared memory. Written by the host at input
   * rate and read by the render worker on its own schedule, so panning
   * and zooming never queue a message per frame.
   */
  readonly camera: CameraBuffer;
  /**
   * Pointer deltas for a live drag, in shared memory — the same trade
   * as {@link camera}: a drag emits far more samples than the channel
   * should carry, so the worker samples the buffer instead.
   */
  readonly gestureSab: GestureBuffer;

  constructor(options: CanvasClientOptions) {
    this.coreState = new ClientCore(this, options);
    this.camera = CameraBuffer.allocate();
    this.core.worker.postMessage({
      kind: "cameraSab",
      buffer: this.camera.buffer,
    });
    this.gestureSab = GestureBuffer.allocate();
    this.core.worker.postMessage({
      kind: "gestureSab",
      buffer: this.gestureSab.buffer,
    });
  }

  /**
   * Send a typed message and await the worker's reply. Replies are
   * matched on `seq`; messages with `seq === null` are unsolicited
   * notifications and flow through `subscribe(...)` instead.
   */
  async send(kind: MainToWorkerKind): Promise<WorkerToMain> {
    if (kind.kind === "exportPdfBegin") {
      // With nothing to wait for the export begins now, on this revision.
      const settling = this.settleForPdf();
      if (settling) await settling;
    }
    // Engine ADR 1300 — a gesture holds the document: a write this client
    // sends while its own gesture is live waits for it to settle, so it is
    // ordered after the gesture instead of refused inside it.
    if (this.gestureActive && WAITS_FOR_GESTURE.has(kind.kind)) {
      await this.whenGestureIdle({ timeoutMs: GESTURE_WAIT_MS });
    }
    // An undo or a redo waits for the writes that hold the history, so it
    // moves the history past them, not under them (holdHistory). Without a
    // hold it goes at once, in the order it was sent.
    if (MOVES_THE_HISTORY.has(kind.kind) && this.core.historyHolds.size > 0) {
      await historyImpl.historyReleased(this.core, HISTORY_WAIT_MS);
    }
    // In an open undo group a write joins the group's step.
    const grouped = sendInUndoGroup(this.core, kind);
    if (grouped) return grouped;
    return postNow(this.core, kind);
  }

  /**
   * Hold, delay or reorder the replies callers await, through `gate`
   * (null removes it): the interaction contract's slow-worker fixture.
   * For tests only — the editor's page entry installs one on a page
   * opened with `?debug=chaos`; an embedding never does.
   */
  setReplyGate(gate: ReplyGate | null): void {
    this.core.replyGate = gate;
  }

  /**
   * WP4.11 — group the document writes that follow into ONE undo step,
   * until {@link endUndoGroup}. The first `mutate` (or `mutateWithBytes`)
   * in the group commits as usual; every later one is sent as the engine's
   * `amendMutation` into that step (engine ADR 1004), so one Cmd-Z
   * reverts them all. The group's writes are serialised, which is what
   * lets each one name the step the previous one ended in.
   *
   * Something that makes its own undo step in between — a canvas gesture,
   * a script run, an undo — moves the step the group holds off the top of
   * the history; the engine then refuses the amend (`notAmendable`), and
   * the write starts a new step instead. Nothing is lost and nothing is
   * hidden: {@link endUndoGroup} reports how many steps the group became.
   *
   * `continueSeq` re-opens a chain a previous group ended in (a paused
   * action resuming): the first write tries to join it and, refused,
   * starts a step of its own. A group does not nest: beginning one while
   * one is open keeps the open one.
   */
  beginUndoGroup(options: { continueSeq?: number | null } = {}): void {
    if (this.core.undoGroup) return;
    this.core.undoGroup = new UndoGroupState(options.continueSeq ?? null);
  }

  /** Close the group once its writes have settled: what it became, or null. */
  async endUndoGroup(): Promise<UndoGroupResult | null> {
    return historyImpl.endUndoGroup(this.core);
  }

  /** Close the group {@link beginUndoGroup} opened and take back what it
   *  wrote, if anything: its action failed part-way ({@link withdrawStep}). */
  async abandonUndoGroup(): Promise<void> {
    return historyImpl.abandonUndoGroup(this.core);
  }

  /** Is an undo group open? */
  get undoGroupOpen(): boolean {
    return this.core.undoGroup !== null;
  }

  /**
   * Run `work`, a write that can be read before it is an undo step, while it
   * holds the history: an undo, a redo, an `undoTo` or a `redoTo` this client
   * sends meanwhile waits for it to settle (10 s at most, then goes as it
   * came), so it takes the write back instead of the step before it. An
   * object-model write is one (sheet ADR 534, amendment 2): its planner
   * applies it to the plugin's model at once, its commit lands after the
   * plugin's parts are written, and its page refresh joins that step after.
   * `work` must not itself wait for an undo or a redo of this client. Resolves
   * and rejects as `work` does.
   */
  holdHistory<T>(work: () => Promise<T>): Promise<T> {
    return historyImpl.holdHistory(this.core, work);
  }

  /** Protocol 79 (engine ADR 1300) — whether a gesture this client began
   *  may still hold the document: its begin is in flight, or it has begun
   *  and its commit or cancel has not answered. */
  get gestureActive(): boolean {
    return (
      this.core.pendingGestureBegins > 0 || this.core.liveGestures.size > 0
    );
  }

  /**
   * Protocol 79 (engine ADR 1300) — resolve once no gesture this client
   * began holds the document (at once when none does). The script runner
   * and the interaction coordinator wait here before a write, so it lands
   * after the gesture rather than being refused inside it (`UXI-MUT-012`).
   * Resolves `true` when idle, `false` when `timeoutMs` elapsed or
   * `signal` aborted first.
   */
  whenGestureIdle(
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<boolean> {
    return gesturesImpl.whenGestureIdle(this.core, options);
  }

  /** Subscribe to every worker → main message, replies included. A view
   *  that only re-reads when the document changed listens through
   *  `onDocumentChange(client, …)` instead of listing reply kinds. */
  subscribe(listener: (msg: WorkerToMain) => void): () => void {
    this.core.listeners.add(listener);
    return () => this.core.listeners.delete(listener);
  }

  /**
   * Convenience: type-narrow `documentLoaded` reply.
   *
   * Routes through a binary side-channel (transferable ArrayBuffers)
   * rather than the JSON envelope so multi-MB IDMLs don't pay the
   * ~8× cost of `Array.from(bytes)` → `JSON.stringify` →
   * `serde_json::from_str`. On wasm32 the JSON path trips a
   * `Vec::with_capacity` overflow above ~80 MB; the binary path is
   * effectively a memcpy.
   */
  async loadDocument(
    bytes: Uint8Array,
    font?: Uint8Array,
    cmykIccProfile?: Uint8Array,
    /** v84 (engine ADR 1314) — `firstPages` (page indices) loads
     *  progressively: those pages are composed first and the handle is
     *  `provisional`; the worker composes the rest, the pages in view
     *  first, and `compositionProgress` notifications report each step
     *  ({@link whenComposed}). */
    options: { firstPages?: readonly number[] } = {},
  ): Promise<DocumentHandle> {
    return documentsImpl.loadDocument(
      this.core,
      bytes,
      font,
      cmykIccProfile,
      options,
    );
  }

  /** v84 (engine ADR 1314) — whether the open document is a provisional
   *  composition (a progressive load before its last step). */
  isProvisional(): boolean {
    return this.core.composition.provisional;
  }

  /** v84 (engine ADR 1314) — resolves once the open document's
   *  composition is final (at once when it is; also when another
   *  document replaces it). */
  whenComposed(): Promise<void> {
    if (!this.core.composition.provisional) return Promise.resolve();
    return new Promise((resolve) =>
      this.core.composition.waiters.push(resolve),
    );
  }

  /**
   * v91 (engine ADR 1389) — stop a progressive load the user gave up on:
   * the engine closes a document that is still composing (as a replaced one
   * is closed) and answers whether it did; a final document is left as it
   * is. The cancelled document's late composition steps are dropped, and
   * {@link whenComposed} waiters wake.
   */
  async cancelLoad(): Promise<{ cancelled: boolean; docId: string | null }> {
    return documentsImpl.cancelLoad(this.core);
  }

  /** v84 (engine ADR 1314) — `handle` (the open document's, as
   *  {@link loadDocument} answered it) as its composition left it: once the
   *  composition is final, no longer `provisional`, with the final build's
   *  page list when that build changed it (a growing story added pages).
   *  A handle that is not provisional, or whose composition is still
   *  going, comes back as it is. However early the last step arrived, the
   *  handle this returns is the final one. */
  composedHandle(handle: DocumentHandle): DocumentHandle {
    return documentsImpl.composedHandle(this.core, handle);
  }

  /**
   * File ▸ New — replace the active document with a freshly-minted
   * EMPTY one at `widthPt` × `heightPt` (points). The engine synthesises
   * the blank IDML and loads it through the normal parse path, so the
   * returned handle is identical in shape to {@link loadDocument}.
   *
   * Unlike `loadDocument` this carries no large payload, so it rides the
   * regular JSON channel (`send`) rather than the binary side-channel.
   * `font` is the optional default-font fallback (the editor's Inter) so
   * text the user then types has glyph metrics. Protocol 81 (engine ADR
   * 1307): `layout.pages` makes that many pages (1 to 999), and
   * `layout.facingPages` lays them out as facing spreads — page 1 alone as
   * a right-hand page, then left/right pairs. `layout.setup` (engine ADR
   * 1529) gives every page its margins and columns, and the document its
   * bleed and slug, as it is made.
   */
  async newBlankDocument(
    widthPt: number,
    heightPt: number,
    font?: Uint8Array,
    layout?: { pages?: number; facingPages?: boolean; setup?: PageSetup },
  ): Promise<DocumentHandle> {
    return documentsImpl.newBlankDocument(
      this.core,
      widthPt,
      heightPt,
      font,
      layout,
    );
  }

  /**
   * Ask the worker to lay out and paint one page at a level of detail.
   * The reply carries the page's render; the LOD tier is a hint about
   * how much of the document's detail is worth resolving at the
   * current zoom.
   */
  async requestPage(pageId: PageId, lod: LodTier): Promise<WorkerToMain> {
    return this.send({ kind: "requestPage", payload: { pageId, lod } });
  }

  /**
   * Render one page to a PNG. Resolves to the PNG bytes; throws if the
   * worker errors. When `dpi` is provided it wins over `targetWidthPx` —
   * useful for the fidelity suite, which needs byte-exact dimensions vs
   * `pdftoppm`.
   *
   * The page is drawn as the exports draw it (engine ADR 205): without
   * the canvas's editor-only markers (the pink highlight behind text in a
   * substitute face, the cross over EPS/PDF content that cannot be drawn)
   * and without the soft proof. `{ markers: true }` draws the page as the
   * canvas shows it — for a view of the canvas, such as a page thumbnail.
   *
   * The other options are extensions ADR 338's (`only`, `clip`,
   * `background`, `trim`, `format: "rgba"`) and editor ADR 288's file
   * formats: `format: "jpeg" | "webp" | "tiff"` answers the file, encoded
   * by the engine's `paged-raster`, in `bytes` (`quality` 1–100 for JPEG).
   */
  async requestSnapshot(
    pageId: PageId,
    targetWidthPx: number,
    dpi?: number,
    options?: SnapshotOptions,
  ): Promise<SnapshotPng> {
    return exportsImpl.requestSnapshot(
      this,
      pageId,
      targetWidthPx,
      dpi,
      options,
    );
  }

  /**
   * Apply one mutation to the document — THE write door.
   *
   * Every authoring operation the engine has, all 117 of them, is a
   * variant of `Mutation`, and this method takes the type rather than
   * a per-operation method, so a mutation added to the engine is
   * reachable from this SDK the moment the types are re-vendored.
   * That is why the typed helpers below (`setSelection`,
   * `registerFont`, …) exist only where a call needs shaping — they
   * are conveniences over this, never the only way through.
   *
   * The reply is `mutationApplied` (carrying the ids the engine minted,
   * which is how a caller learns the id of a thing it just created) or
   * `mutationFailed` with the engine's own words. It does not throw on
   * a rejected mutation: a refusal is an answer, not an exception.
   *
   * Protocol 80 (engine ADR 1304) — `coalesce` names a run of writes that
   * is ONE undo step: the first write with a key is a step of its own, and
   * every following write with the same key joins it (one undo returns to
   * the state before the first, one redo to the state after the last). The
   * run ends at a write with another key or none, a gesture, an undo or a
   * redo, or {@link endCoalesce}. An inspector scrub sends each preview
   * with one key per scrub and ends the run on release. `label` names the
   * step ("Draw rectangle"; engine ADR 1030), with or without a key; the
   * engine names a write without one. Outside an undo group's amend chain.
   */
  async mutate(
    mutation: Mutation,
    options: {
      coalesce?: string;
      label?: string;
      /** Editor ADR 1232 amendment (F-56) — a typed insert: its reply
       *  resolves this call at once, but its broadcast to subscribers is
       *  held while keys keep coming and goes as one change when they
       *  stop ({@link TYPING_SETTLE_MS}), so the panels that re-read the
       *  document on every change read it once per burst, not once per
       *  key. */
      typing?: boolean;
    } = {},
  ): Promise<WorkerToMain> {
    return historyImpl.mutate(this.core, mutation, options);
  }

  /**
   * Protocol 80 (engine ADR 1304) — end the run of coalescing writes (only
   * the run keyed `coalesce`, when given), so the next keyed write starts a
   * step. Resolves to the `appliedSeq` of the step the run ended in, or
   * null when none was open.
   */
  async endCoalesce(coalesce?: string): Promise<number | null> {
    return historyImpl.endCoalesce(this, coalesce);
  }

  /**
   * v77 (editor ADR 287) — how the screen draws the document: Preview,
   * Outline, Overprint Preview or Pixel Preview; protocol 81 (engine ADR
   * 1306) also `hideNonprinting` (the screen leaves nonprinting items out,
   * as print does) and `proof` (no page edge, no degraded-asset markers).
   * Session state the worker keeps across document loads; no export or
   * undo step sees it, and it never changes the document. Resolves to the
   * settings now in force.
   */
  async setViewSettings(settings: ViewSettings): Promise<ViewSettings> {
    return settingsImpl.setViewSettings(this, settings);
  }

  /**
   * Protocol 81 (engine ADR 1306) — where the composed lines on `pageIds`
   * (the pages in view) hold their hidden characters: per page, per line,
   * the spaces, tabs, returns, forced line breaks, break characters and
   * the story's end, with the line's baseline, text size and turn. A read
   * of the current layout; one round trip.
   */
  async hiddenCharacters(
    pageIds: readonly PageId[],
  ): Promise<PageHiddenCharacters[]> {
    return readsImpl.hiddenCharacters(this, pageIds);
  }

  /**
   * Protocol 81 (engine ADR 1306) — the text frames on `pageIds` (every
   * page when empty) that use a baseline grid of their own (Text Frame
   * Options ▸ Baseline Options), each with the grid its aligned lines
   * stand on, in the frame's own coordinates. A read; one round trip.
   */
  async frameBaselineGrids(
    pageIds?: readonly PageId[],
  ): Promise<FrameBaselineGrid[]> {
    return readsImpl.frameBaselineGrids(this, pageIds);
  }

  /**
   * v67 — the session's snapping preferences (tolerance, targets, grid,
   * and since v77 pixel, spacing, angle and rotate snapping). Every
   * gesture and `requestSnapPoint` obeys them; they survive document
   * loads. Resolves to the settings now in force.
   */
  async setSnapSettings(settings: SnapSettings): Promise<SnapSettings> {
    return settingsImpl.setSnapSettings(this, settings);
  }

  /**
   * v75 (engine ADR 1000) — the session's role and the host's overrides,
   * against which a template's policy applies: a filler may change what the
   * template permits and nothing else, and refused writes come back as
   * `notPermitted`. Survives document loads; not saved, not undoable.
   * Resolves to the policy now in force.
   */
  async setSessionPolicy(policy: SessionPolicy): Promise<SessionPolicy> {
    return settingsImpl.setSessionPolicy(this, policy);
  }

  /**
   * v75 (engine ADR 1001) — the template's fields, in form order, with their
   * definitions and current values: the `templateFields` collection.
   */
  async templateFields(): Promise<readonly TemplateFieldSummary[]> {
    return this.collection<TemplateFieldSummary>("templateFields");
  }

  /**
   * v76 (editor plan F3) — the template's preflight: what is wrong with its
   * policy before anyone fills it, errors first. The `templateFindings`
   * collection.
   */
  async templateFindings(): Promise<readonly TemplateFinding[]> {
    return this.collection<TemplateFinding>("templateFindings");
  }

  /**
   * v75 (engine ADR 1001) — fill template fields. The values are checked
   * against the fields' constraints and applied as one batch: one undo
   * step, checked against the session's policy. Resolves to the reply: a
   * mutation's (`mutationApplied` / `mutationFailed`), or
   * `{ kind: "templateFieldsRefused", payload: { problems } }` when a value
   * does not fit its field, in which case nothing applied.
   */
  async setTemplateFields(
    values: readonly TemplateFieldValue[],
  ): Promise<
    | { ok: true; reply: WorkerToMain }
    | { ok: false; problems: readonly TemplateFieldProblem[] }
    | { ok: false; reply: WorkerToMain }
  > {
    return settingsImpl.setTemplateFields(this, values);
  }

  /**
   * v76 (engine ADR 1002) — the fields the document's XML tags describe
   * (and, as `options` asks, its named items and plugin placeholders), with
   * the tags that could not become fields and why. Reads only.
   */
  async derivedTemplateFields(
    options: DeriveOptions = {},
  ): Promise<Derivation> {
    return settingsImpl.derivedTemplateFields(this, options);
  }

  /**
   * v76 (engine ADR 1002) — "Open as template": the derived fields (those
   * named in `only`, when given) written as the template's policy, and each
   * tagged range made a placeholder run, as one batch (one undo step).
   * Writing the policy takes the author's role. Resolves like
   * `setTemplateFields`.
   */
  async openAsTemplate(
    options: DeriveOptions = {},
    only?: readonly string[],
  ): Promise<
    | { ok: true; reply: WorkerToMain }
    | { ok: false; problems: readonly TemplateFieldProblem[] }
    | { ok: false; reply: WorkerToMain }
  > {
    return settingsImpl.openAsTemplate(this, options, only);
  }

  /** Phase 3 — replace the worker's selection state. */
  async setSelection(
    selection: ContentSelection | null,
  ): Promise<WorkerToMain> {
    this.core.lastSelection = selection;
    return this.send({ kind: "setSelection", payload: { selection } });
  }

  /**
   * The document's counts now (spreads, pages, frames, stories, …), or
   * null without a document. The worker pushes them at load and answers
   * them to a selection post; there is no request of their own, so this
   * posts the selection last sent again, which changes nothing and is
   * answered with the current counts (PN-300, PN-304: views that kept the
   * load's counts after an edit).
   */
  async documentStats(): Promise<DocumentStats | null> {
    return documentsImpl.documentStats(this.core);
  }

  /**
   * Phase A — apply an element-selection update with the given mode.
   * Resolves to the post-update set (which may differ from the
   * request when mode is `add`/`toggle`).
   */
  async setElementSelection(
    ids: ElementId[],
    mode: SelectionMode,
  ): Promise<ElementId[]> {
    return readsImpl.setElementSelection(this, ids, mode);
  }

  /**
   * Phase A — return every selectable element whose oriented bounds
   * intersect `rect` (page-local `[top, left, bottom, right]`). Returns
   * ids in paint order, top-first.
   *
   * Protocol 79 (engine ADR 1011, amendment 1) — `rect` may leave the page
   * (a marquee started on the pasteboard, or one crossing pages): it is a
   * rectangle on the canvas measured from `pageId`. `mode: "contain"` takes
   * only what lies wholly inside it (default `"intersect"`); `scope` answers
   * as a click would — `{ kind: "document" }` the top-level items, `{ kind:
   * "group", id }` the children of the entered group — where no scope
   * answers the leaves, as before.
   */
  async marqueeHits(
    pageId: PageId,
    rect: [number, number, number, number],
    options: { mode?: MarqueeMode; scope?: MarqueeScope } = {},
  ): Promise<ElementId[]> {
    return readsImpl.marqueeHits(this, pageId, rect, options);
  }

  /**
   * Protocol 80 (engine ADR 1301) — for each of `ids`, whether it lies in
   * the edit scope of `root` (`UXI-CTX-010`, `UXI-CTX-011`): the root
   * itself, a group's members, a container's pasted-in children, a text
   * frame's story (a story range, a table or a cell in it) and the objects
   * anchored in it, recursively. A read; one round trip.
   */
  async scopeContains(
    root: ElementId,
    ids: readonly ElementId[],
  ): Promise<boolean[]> {
    return readsImpl.scopeContains(this, root, ids);
  }

  /**
   * Protocol 80 (engine ADR 1301) — the whole edit scope of `root`, with a
   * synchronous {@link EditScope.contains} for a selection guard that may
   * not wait (the context stack's `isInScope`). Cached per root until the
   * document changes (any reply {@link changesTheDocument} names, a load
   * included); `revision` is the engine's for the state it describes.
   */
  async editScope(root: ElementId): Promise<EditScope> {
    return documentsImpl.editScope(this.core, root);
  }

  /**
   * Protocol 82 (engine ADR 1309) — Document X-Ray: why `item` (a page
   * item, or a story range for text) looks and behaves as it does, from the
   * model alone: per text property the winning level of the style cascade
   * and the levels it shadows (a local override shows as one), the layer,
   * why it is locked or hidden, its link, its bindings, its thread and
   * overset, its object style and effects, what editing its styles changes,
   * and what the document does not store (`unknown`). `aspect: "overview"`
   * answers only what the canvas's X-Ray mode colours by; `selection` (a
   * content selection, in caret units) explains the text it covers, `item`
   * then naming its frame. A read.
   */
  async explain(
    item: ElementId,
    options: { aspect?: ExplainAspect; selection?: ContentSelection } = {},
  ): Promise<Explanation> {
    return readsImpl.explain(this, item, options);
  }

  /**
   * Protocol 82 (engine ADR 1310) — the Typography Debugger's evidence for
   * a story's composed lines (`frame`: one frame's; `range`: those touching
   * story character offsets `[start, end)`): the measure, the natural
   * width, the adjustment ratio, the word and letter spacing as set, why
   * the line broke, the hyphenation points, the baseline grid. With
   * `preview` (a property write), the evidence of a copy of the document
   * with that write applied: the document, its history and its revision
   * stay as they are, and applying it is an ordinary `mutate`.
   */
  async lineEvidence(query: LineEvidenceQuery): Promise<LineEvidenceReport> {
    return readsImpl.lineEvidence(this, query);
  }

  /**
   * Protocol 82 (engine ADR 1310) — the dry run of any write: `mutation`
   * (a batch, a Boolean, a region verb, a property, a text edit) applied
   * through the engine's whole write path to a copy of the document, and
   * answered as the items it would create and remove, the geometry and
   * outlines it would leave for those and the asked `items`, and the asked
   * `story`'s line evidence. A refused write answers `applied: false` with
   * the engine's reason. A read: the document, its history and its
   * revision are untouched; making the write is an ordinary `mutate`.
   */
  async preview(query: PreviewQuery): Promise<PreviewReport> {
    return readsImpl.preview(this, query);
  }

  /**
   * Protocol 91 (engine ADR 1389) — where each asked property's value comes
   * from, for many objects in one round trip: per address (a text range, a
   * story, a page item, a paragraph, character or object style) the X-Ray
   * facts of the asked `paths` (object-model paths, such as
   * `characterFontSize`, or X-Ray's names; none asks for all), the style
   * chains that apply, and for a mixed text range each run's facts. Each
   * fact names the `path` that writes it, so a "clear" or "set on the
   * style" action knows what to send. Stamped with the revision it read.
   */
  async provenance(query: ProvenanceQuery): Promise<ProvenanceReport> {
    return readsImpl.provenance(this, query);
  }

  /**
   * Protocol 91 (engine ADR 1389) — what a style reaches: its uses and
   * those of the styles based on it, the uses whose own value wins for the
   * changed property (`overridingUses`), their pages, and with a `change`
   * the pages a dry run of it lays out differently and the page-count
   * delta. A read. A newer request supersedes an older one: the older
   * resolves `null` (the engine answers in order and cannot stop a dry run
   * it began, so its answer is dropped here).
   */
  async styleImpact(
    query: Omit<StyleImpactQuery, "ticket">,
  ): Promise<StyleImpactReport | null> {
    return readsImpl.styleImpact(this, this.core, query);
  }

  /** Protocol 92 (engine ADR 1390) — a lookup; `query.kind` names it. */
  async lookup(query: LookupQuery): Promise<LookupAnswer> {
    return readsImpl.lookup(this, query);
  }

  /** Protocol 92 (engine ADR 1390) — what deleting the pages takes along. */
  pageDeleteConsequences(pageIds: string[]): Promise<PageDeleteConsequences> {
    return readsImpl.pageDeleteConsequences(this, pageIds);
  }

  /**
   * Phase A — fetch oriented geometry (raw bounds + composed transform
   * + host page) for one or more elements. Used by the overlay to
   * draw selection chrome without re-deriving the affine math in TS.
   */
  async elementGeometry(ids: ElementId[]): Promise<ElementGeometryItem[]> {
    return readsImpl.elementGeometry(this, ids);
  }

  /**
   * Phase H — return every leaf descendant of the named group (no
   * groups; nested groups are descended). The canvas selects this
   * list when the user double-clicks a frame whose hit `group_chain`
   * is non-empty.
   */
  async groupLeaves(groupId: string): Promise<ElementId[]> {
    return readsImpl.groupLeaves(this, groupId);
  }

  /**
   * Step 5 — fetch the path-anchor table for an element so the
   * path-edit overlay can draw one dot per anchor + Bezier-handle
   * pair. Returns `null` when the element doesn't resolve or sits
   * on a non-body page; returns a result with an empty `anchors`
   * vector when the element carries no `<PathGeometry>` (e.g. a
   * Rectangle declared via `GeometricBounds` only).
   */
  async pathAnchors(id: ElementId): Promise<PathAnchorsResult | null> {
    return readsImpl.pathAnchors(this, id);
  }

  /**
   * Track M — list every `<Layer>` from the loaded document. Used by
   * the Layers panel to seed its row list and re-query on every
   * `LayersChanged` notification. Returns an empty array when no
   * document is loaded.
   */
  async layers(): Promise<LayerSummary[]> {
    return readsImpl.layers(this);
  }

  /**
   * SDK Phase 5 (D1) — typed read of any document collection per
   * `docs/archive/editor/panel-catalog.md` §5.1. Generic
   * over the consumer's expected summary shape — e.g.
   * `client.collection<SwatchSummary>("swatches")` or
   * `client.collection<ParagraphStyleSummary>("paragraphStyles")`.
   *
   * The worker's `CollectionReply.items` is typed as `any` on the
   * wire (one envelope handles every collection's typed shape), so
   * the cast here is the deliberate boundary where the consumer
   * commits to a specific `*Summary` type. tsc protects the
   * `name` arg via the closed `CollectionName` union — typos fail
   * at compile time, not at runtime.
   *
   * Empty array for unknown / unimplemented collections — never
   * null, so consumer hooks can rely on the array invariant.
   */
  async collection<T>(name: CollectionName): Promise<readonly T[]> {
    return readsImpl.collection<T>(this, name);
  }

  /**
   * SDK Phase 5 (D1) — singleton document-meta snapshot per
   * `docs/archive/editor/panel-catalog.md` §5.6. The
   * `documentMeta:<key>` ReadSpec form binds against fields of
   * this object. Re-fetch on `mutationApplied` / `undoApplied` /
   * `redoApplied` to keep the panel reactive — same snapshot-
   * discipline pattern the existing `useBindings` uses.
   */
  async documentMeta(): Promise<DocumentMeta> {
    return documentsImpl.documentMeta(this.core);
  }

  /**
   * How many replies that may have changed the document have arrived.
   * A save reads it the moment its export settles, so an edit landing
   * while the bytes are being written does not count as saved.
   */
  get editMark(): number {
    return this.core.editCount;
  }

  /**
   * The open document's revision as the editor counts it: the replies
   * that may have changed it since it was opened (see {@link markSaved}
   * for what counts). The save dialogs name the revision a library
   * version and a file hold, and the edits between them (Direct Layout
   * 13.12).
   */
  get editsSinceOpen(): number {
    return this.core.editCount - this.core.openedAtEdit;
  }

  /**
   * v91 (engine ADR 1389) — the open document and its revision as the
   * engine last said them (`documentLoaded`, then each reply of a change:
   * mutations, undo, redo, committed gestures, scripts), or null with no
   * document. The revision only moves forward, an undo included: a result
   * kept with it (a preflight run, a provenance read, a style's impact) is
   * current while the open document and its revision are those it was
   * read at ({@link isCurrent}).
   */
  get documentRevision(): { docId: string; revision: number } | null {
    return this.core.revision;
  }

  /** v91 (engine ADR 1389) — whether a result read at `at` still describes
   *  the open document: the same document, and no change since. */
  isCurrent(
    at: { docId: string; revision: number } | null | undefined,
  ): boolean {
    const now = this.core.revision;
    return (
      !!at && !!now && at.docId === now.docId && at.revision === now.revision
    );
  }

  /**
   * Record a save: from now until the next edit, `documentMeta()`
   * answers `dirty: false`.
   *
   * The engine cannot do this itself. Its flag follows the undo log (an
   * applied mutation dirties, undoing every one reads clean) and there
   * is no save point on the wire, while whether the bytes reached a file
   * is only known here — after the write, or the download, succeeded. So
   * saving never cleared the flag: the next Open warned of unsaved edits
   * and closing the tab raised "leave page?".
   *
   * Edits are counted from the replies that can change the document:
   * mutations, undo, redo, committed gestures, plugin part writes, and
   * scripts that changed something. Undoing past a save is a change too:
   * the file still holds what was taken back.
   *
   * `mark` is {@link editMark} as read when the bytes were. Without one
   * nothing was written: what the editor did itself as the document opened
   * (a conversion of an older file) is no edit, and taking that back
   * neither.
   */
  markSaved(mark?: number): void {
    // A mark of the document before this one says nothing about it.
    if (mark !== undefined && mark < this.core.openedAtEdit) return;
    this.core.savedAtEdit = mark ?? this.core.editCount;
    this.core.written ||= mark !== undefined;
    for (const l of this.core.savedListeners) this.core.call(l, "saved");
  }

  /** Notified after {@link markSaved}: the dirty flag may have flipped
   *  without any worker message to say so. */
  onSaved(listener: () => void): () => void {
    this.core.savedListeners.add(listener);
    return () => this.core.savedListeners.delete(listener);
  }

  /** Why the worker can no longer answer (it failed, or the client was
   *  disposed), or null while it can. */
  get failure(): Error | null {
    return this.core.fatal;
  }

  /** True when {@link failure} is that the engine never ran: its worker or
   *  its wasm did not load, or does not fit this build. */
  get failedToStart(): boolean {
    return this.core.fatal !== null && !this.core.shared.answered;
  }

  /** Notified once, when the worker can no longer answer: every pending
   *  request has been rejected, and every later one rejects at once. The
   *  editor ends its gestures and says so (the interaction contract's
   *  `UXI-ASY-005`). */
  onFatal(listener: (error: Error) => void): () => void {
    this.core.fatalListeners.add(listener);
    return () => this.core.fatalListeners.delete(listener);
  }

  /**
   * Tell the client which page the user is working on, so
   * `documentMeta()` can answer `activePage` for plugins.
   *
   * The client cannot derive this: it is a fact about the CANVAS —
   * where the camera is pointed, what the Pages panel has selected —
   * and the client is deliberately UI-agnostic. So the app that owns
   * the viewport pushes it here. Passing `null` clears the hint and
   * restores the engine's own answer.
   */
  setActivePage(pageId: string | null): void {
    this.core.activePageHint = pageId;
  }

  /** The page most recently pushed by {@link setActivePage}. */
  get activePage(): string | null {
    return this.core.activePageHint;
  }

  /**
   * The engine's id of the open document (`DocumentHandle.docId`), or null
   * before the first load. Minted per load: opening the same file twice
   * gives two ids, so it names a load, not a document (editor ADR 264).
   */
  get openDocument(): string | null {
    return this.core.openDocId;
  }

  /**
   * SDK Phase 5 (v1 sweep) — resolved colour readout for a single
   * swatch. Powers the Color panel's CMYK/RGB display. Returns
   * `null` when the swatch id doesn't resolve.
   */
  async colorPreview(swatchId: string): Promise<ColorPreview | null> {
    return readsImpl.colorPreview(this, swatchId);
  }

  /**
   * Concept 2 — resolve an ARBITRARY colour value (mixer slider
   * state, not a swatch ref) through the document's active colour
   * management. Returns the display hex, the effective CMYK (when
   * the value routes through CMYK), and the out-of-gamut verdict
   * against the active CMYK working space.
   */
  async colorCompute(args: ColorComputeArgs): Promise<{
    rgbHex: string;
    cmyk: [number, number, number, number] | null;
    outOfGamut: boolean;
  }> {
    return readsImpl.colorCompute(this, args);
  }

  /**
   * Concept 2 — full stop detail for one gradient (the ramp editor
   * + faithful gradient chips). `null` when the id doesn't resolve.
   */
  async gradientDetail(gradientId: string): Promise<GradientDetail | null> {
    return readsImpl.gradientDetail(this, gradientId);
  }

  /** The names of the colour profiles registered with this worker, in
   *  registration order: a view that lists them seeds from here and
   *  follows `colorProfileRegistered` (PN-158: a list built only from the
   *  messages a panel saw while mounted missed the earlier ones). */
  colorProfileNames(): readonly string[] {
    return [...this.core.colorProfiles];
  }

  /**
   * Concept 2 — register a named ICC profile with the worker's
   * registry (the RegisterFont pattern; survives loads). Working-
   * space / proof names in `setColorSettings`/`setProofSetup`
   * resolve against it; a document whose designmap names a
   * registered profile activates it at load.
   */
  async registerColorProfile(name: string, bytes: Uint8Array): Promise<void> {
    return settingsImpl.registerColorProfile(this, name, bytes);
  }

  /**
   * Concept 2 — serialise swatches back to `.ase` ("Save .ase…").
   * `groupId` exports one ColorGroup; omitted exports the palette.
   */
  async exportSwatchLibrary(groupId?: string | null): Promise<Uint8Array> {
    return exportsImpl.exportSwatchLibrary(this, groupId);
  }

  /**
   * W3.B2 — serialise the loaded document back to an `.idml` package
   * ("Save As IDML"). One-shot, like `exportSwatchLibrary`: the worker
   * re-emits the parsed designmap + stories + resources as a ZIP and
   * replies `idmlExported` with the bytes (`exportIdmlFailed` on
   * error). The returned `bytes` are a complete IDML package
   * (starts with the `PK` zip magic) the caller hands to a browser
   * download, or feeds straight back into `loadDocument` to round-trip.
   *
   * Protocol 80 (`UXI-FIL-002`) — the reply's losses come with the bytes:
   * `lost` is one `LossEntry` per kind of thing the package does not carry
   * (an `idml.<area>.<what>` code, its severity, the items it stood on and
   * a sentence; engine ADR 1097), so a lossy save is never silent. `links`
   * are the files a `linkBase` export asks the host to write.
   */
  async exportIdml(
    options: { linkBase?: string | null } = {},
  ): Promise<IdmlExport> {
    return exportsImpl.exportIdml(this, options);
  }

  /**
   * v77 (engine ADR 1031) — plan the import of an SVG (or SVGZ) file onto
   * `pageId`: the engine reads it with usvg and lowers it to ONE batch of
   * native page items (paths, swatches, gradients, groups, clips, masks,
   * pictures, text frames). A pure read: apply `plan.mutation` with
   * {@link mutate} (one undo step). `plan.report` names what was
   * approximated or left out; `plan.error` says why nothing could be read.
   */
  async svgImportPlan(
    pageId: PageId,
    bytes: Uint8Array,
    options: SvgImportOptions = {},
  ): Promise<SvgImportPlan> {
    return exportsImpl.svgImportPlan(this, pageId, bytes, options);
  }

  /**
   * v77 (engine ADR 1031) — plan and apply an SVG import as one undo step.
   * Resolves to the plan and the mutation's reply (`null` when the file
   * draws nothing or could not be read).
   */
  async importSvg(
    pageId: PageId,
    bytes: Uint8Array,
    options: SvgImportOptions = {},
  ): Promise<{ plan: SvgImportPlan; reply: WorkerToMain | null }> {
    const plan = await this.svgImportPlan(pageId, bytes, options);
    if (!plan.mutation) return { plan, reply: null };
    return { plan, reply: await this.mutate(plan.mutation) };
  }

  /**
   * v77 (engine ADR 1031) — the page `pageId` as an SVG document; with
   * `elementIds`, nothing but those items, the view box fitted to what
   * they draw. Text is outlines unless `options.text` is `"text"`.
   */
  async exportSvg(
    pageId: PageId,
    elementIds: readonly ElementId[] = [],
    options: SvgExportOptions = {},
  ): Promise<{ svg: string; report: SvgReport }> {
    return exportsImpl.exportSvg(this, pageId, elementIds, options);
  }

  /**
   * Serialise the loaded document to a `.paged` container ("Save
   * (.paged)"). Same one-shot shape as `exportIdml`, and the bytes are
   * a superset: the engine carries every IDML entry through unchanged,
   * then appends `manifest.json`, a freshly re-serialised
   * `paged/core/model/document.pgm`, and every `paged/<plugin>/…` part
   * a bundle wrote through `host.parts` (protocol 51).
   *
   * So the result opens BOTH ways. InDesign and any IDML reader see a
   * valid UCF package and ignore the `paged/` namespace; this engine
   * sniffs `document.pgm` on load and reconstructs the model without
   * parsing the IDML projection at all. That is why the same bytes can
   * be handed to a download, fed back into `loadDocument`, or renamed
   * to `.idml` — and why a plugin's content survives a round-trip that
   * a plain IDML export would flatten away.
   *
   * The failure reply is `pagedPartFailed`, shared with the three
   * part-level doors rather than given an export-specific variant.
   */
  async exportPaged(): Promise<Uint8Array> {
    return exportsImpl.exportPaged(this);
  }

  /** v92 (engine ADR 1392) — the document's package, as `paged package` writes it. */
  async packagePlan(query: PackagePlanQuery) {
    return exportsImpl.packagePlan(this, query);
  }

  /** Put the modules' open work into the document, and its text in the
   *  faces on their way (`standInFace`), as a PDF export does
   *  before it begins (editor ADR 1259); rejects with the reason it cannot.
   *  Await it before judging whether an earlier PDF is still current;
   *  undefined when there is nothing to wait for. */
  settleForPdf(): Promise<void> | undefined {
    const { shared } = this.core;
    const settle = () => shared.beforePdfExport?.(this);
    return shared.standIns ? shared.standIns.then(settle) : settle();
  }

  /**
   * Concept 3 — open a PDF export session. The worker re-builds the
   * scene one-shot (text-as-text side-channel on) and parks the
   * writer state; drive it with `exportPdfPage` one page at a time.
   */
  async beginPdfExport(
    options: ExportPdfWireOptions,
    /** v91 (engine ADR 1389) — what the export checks for (kind, standard,
     *  profile, pages, data set, links), echoed on its finish. */
    job?: CheckJob,
  ): Promise<{
    session: number;
    pageCount: number;
    /** v91 — the document and revision the export's build was made from. */
    revision: { docId: string; revision: number } | null;
  }> {
    return exportsImpl.beginPdfExport(this, options, job);
  }

  /** Concept 3 — export ONE page; returns monotone progress. */
  async exportPdfPage(
    session: number,
  ): Promise<{ done: number; total: number }> {
    const reply = await this.send({
      kind: "exportPdfPage",
      payload: { session },
    });
    if (reply.kind === "exportPdfProgress") {
      return { done: reply.payload.done, total: reply.payload.total };
    }
    if (reply.kind === "exportPdfFailed") {
      throw new Error(reply.payload.error);
    }
    throw new Error(`unexpected reply: ${reply.kind}`);
  }

  /** Concept 3 — serialise the finished PDF and drop the session.
   *  W3.A2 — the `pdfExported` reply also carries STRUCTURED preflight
   *  `findings` (code/severity/message/pageIndex) alongside the legacy
   *  flat `diagnostics`; surface both off the typed return so callers
   *  no longer have to capture findings off the `subscribe` broadcast. */
  async finishPdfExport(session: number): Promise<PdfExportResult> {
    return exportsImpl.finishPdfExport(this, session);
  }

  /** Concept 3 — abandon an in-flight session (idempotent). */
  async cancelPdfExport(session: number): Promise<void> {
    return exportsImpl.cancelPdfExport(this, session);
  }

  /**
   * Concept 3 — the full export loop: begin → one page per call
   * (progress + abort checked at every page boundary) → finish. An
   * abort while the export is being prepared answers at once.
   * Always cancels the worker-side session on failure or abort so
   * no writer state leaks.
   */
  async exportPdf(
    options: ExportPdfWireOptions,
    hooks?: {
      onProgress?: (done: number, total: number) => void;
      signal?: AbortSignal;
      /** v91 (engine ADR 1389) — what the export checks for, echoed. */
      job?: CheckJob;
    },
  ): Promise<PdfExportResult> {
    return exportsImpl.exportPdf(this, options, hooks);
  }

  /**
   * Inspector P1 — typed property snapshot for the selected element.
   * The Inspector panel passes each entry's `path` + `value` directly
   * into the matching editor; on commit it dispatches a
   * `SetElementProperty` mutation carrying the edited value. `null`
   * when the id doesn't resolve.
   */
  async elementProperties(id: ElementId): Promise<ElementProperties | null> {
    return readsImpl.elementProperties(this, id);
  }

  /**
   * Inspector P1 — fetch the scene-tree outline (Spread → Page →
   * frame leaves). Lightweight; the Tree panel re-fetches on every
   * `mutationApplied` to stay in sync.
   */
  async sceneTree(): Promise<SceneTreeNode[]> {
    return readsImpl.sceneTree(this);
  }

  /**
   * S-13 (K-7) — measure a text run against the loaded document's
   * font registry. Routes to the worker's `CanvasWorker.measureText`
   * shaper; the editor exposes this through `PagedEditor.text.measure`,
   * which the plugin-sdk's `host.text.measureString` calls instead of
   * its estimate fallback. All values are in POINTS; `descender` is
   * negative per the OpenType convention. `style` is IDML's `FontStyle`
   * ("Bold", "Italic", …) or `null`. Resolves with zeroed metrics when
   * no document is loaded / the family resolves to no face (the worker
   * sends a `null` shaper result, which we normalise here).
   */
  async measureText(
    family: string,
    style: string | null,
    text: string,
    sizePt: number,
  ): Promise<{ advance: number; ascender: number; descender: number }> {
    return readsImpl.measureText(this, family, style, text, sizePt);
  }

  /**
   * D-27 — measure many strings in one face and size in ONE worker
   * round-trip; one entry per input, in order, each equal to what
   * {@link measureText} answers for that string. The worker loops the
   * same `CanvasWorker.measureText` shaper, so this is an editor-local
   * message (`requestMeasureTextBatch`), not an engine wire kind: no
   * protocol change. An empty input resolves `[]` without a message.
   */
  async measureTexts(
    family: string,
    style: string | null,
    texts: readonly string[],
    sizePt: number,
  ): Promise<Array<{ advance: number; ascender: number; descender: number }>> {
    return readsImpl.measureTexts(this, family, style, texts, sizePt);
  }

  /** C-1 — submit (replace) a plugin vector scene layer rendered inside
   *  the frame `elementId` (its `Self` id). The worker stores it + rebuilds
   *  so compose lowers it inside the frame; the next snapshot reflects it.
   *
   *  Protocol 68 — a text item draws in the face it names (`family` +
   *  `style`, or `weight` / `italic`), resolved through the fonts
   *  registered for the document. Resolves with `fontFallbacks`: the faces
   *  (`"Family Style"`) that did not resolve and drew in the default font
   *  instead; empty when every named face resolved. */
  async submitSceneLayer(
    elementId: string,
    layer: SceneLayer,
    caller?: string,
  ): Promise<{ fontFallbacks: string[] }> {
    return bytesImpl.submitSceneLayer(this, elementId, layer, caller);
  }

  /** C-1 — clear the scene layer for `elementId` (returns the frame to its
   *  native content). */
  async clearSceneLayer(elementId: string): Promise<void> {
    return bytesImpl.clearSceneLayer(this, elementId);
  }

  /**
   * v66 — make the frame `elementId`'s scene layer ONE RGBA8 image
   * (`width*height*4` bytes) drawn at `dest` (`[x, y, w, h]`,
   * frame-content points), as bytes rather than a `number[]` in the JSON
   * envelope. With `transfer` the buffer moves to the worker and is
   * detached here (only when the view spans its whole, non-shared
   * buffer; otherwise it is copied). Resolves with the pages the change
   * repainted; rejects when the engine refused it (malformed buffer,
   * another plugin's frame, no document).
   */
  async submitSceneImageBinary(
    elementId: string,
    image: {
      rgba: Uint8Array;
      width: number;
      height: number;
      dest: [number, number, number, number];
    },
    caller?: string,
    transfer = false,
  ): Promise<{ pageIds: PageId[] }> {
    return bytesImpl.submitSceneImageBinary(
      this.core,
      elementId,
      image,
      caller,
      transfer,
    );
  }

  /**
   * v66 — patch rectangles of the image {@link submitSceneImageBinary}
   * set: each tile is `x, y` (image pixels), `width × height` and its
   * tightly packed RGBA8. The worker packs them; only the pages showing
   * the frame repaint. All tiles are validated before any byte moves.
   */
  async submitSceneImageTilesBinary(
    elementId: string,
    tiles: ReadonlyArray<{
      x: number;
      y: number;
      width: number;
      height: number;
      rgba: Uint8Array;
    }>,
    caller?: string,
    transfer = false,
  ): Promise<{ pageIds: PageId[] }> {
    return bytesImpl.submitSceneImageTilesBinary(
      this.core,
      elementId,
      tiles,
      caller,
      transfer,
    );
  }

  /** v66 — write a `.paged` part (`paged/…` path) as bytes. `caller`
   *  confines the write to `paged/<caller>/` (C-34). */
  async writePagedPartBinary(
    path: string,
    bytes: Uint8Array,
    caller?: string,
    transfer = false,
  ): Promise<void> {
    return bytesImpl.writePagedPartBinary(
      this.core,
      path,
      bytes,
      caller,
      transfer,
    );
  }

  /** v66 — read a `.paged` part's bytes, or `null` when absent. */
  readPagedPartBinary(path: string): Promise<Uint8Array | null> {
    return this.core.postDirectBytes<Uint8Array | null>({
      op: "readPagedPart",
      path,
    });
  }

  /** v66 — delete a `.paged` part. Resolves whether it existed; a part
   *  the loaded container carries is left out of the next save. */
  async deletePagedPart(path: string, caller?: string): Promise<boolean> {
    return bytesImpl.deletePagedPart(this, path, caller);
  }

  /** v66 — a frame's placed image as bytes (`encoded`), or `null` when the
   *  element holds none. */
  placedAssetBytesBinary(elementId: string) {
    return bytesImpl.placedAssetBytes(this.core, elementId);
  }

  /** Extensions ADR 1105 — `bytes` decoded by the engine as it decodes a
   *  placed picture (straight-alpha sRGB RGBA8), no side above `maxDim`
   *  when given, of a PDF its 1-based `page`; `null` when they do not
   *  decode. The bytes are copied to
   *  the worker; the pixels come back as a transferred buffer. */
  decodeImageBinary(bytes: Uint8Array, maxDim?: number, page?: number) {
    return bytesImpl.decodeImage(this.core, bytes, maxDim, page);
  }

  /** Engine ADR 1537 — what `bytes` are as a picture, by their content, and
   *  their size in points (a pixel is one; of a PDF its 1-based `page`);
   *  `null` when the engine does not draw them. */
  pictureInfoBinary(bytes: Uint8Array, page?: number) {
    return bytesImpl.pictureInfo(this.core, bytes, page);
  }

  /**
   * v66 — apply `mutation` (a `batch` too) handing `bytes` to its first
   * `replaceImageBytes` (or, protocol 81, `relinkImage`) whose `bytes` is
   * `[]` — the commit lane for processed pixels or a relinked file without
   * a `number[]`. Resolves with the same reply `mutate` does.
   */
  async mutateWithBytes(
    mutation: Mutation,
    bytes: Uint8Array,
    transfer = false,
  ): Promise<WorkerToMain> {
    return bytesImpl.mutateWithBytes(this.core, mutation, bytes, transfer);
  }

  /**
   * Engine ADR 1004 amendment — {@link mutateWithBytes} applied INTO the
   * undo step `appliedSeq` names (as `amendMutation` applies a JSON
   * mutation): one undo reverts both. Refused with `notAmendable`, nothing
   * applied, once that step is no longer the last one or an undo or a redo
   * ran since. Resolves with the same reply `mutate` does.
   */
  async amendWithBytes(
    appliedSeq: number,
    mutation: Mutation,
    bytes: Uint8Array,
    transfer = false,
  ): Promise<WorkerToMain> {
    return bytesImpl.amendWithBytes(
      this.core,
      appliedSeq,
      mutation,
      bytes,
      transfer,
    );
  }

  /**
   * C-6 (I-06) — claim a placed image's tiled mip pyramid (the v44 wire).
   * The worker registers the claim, rebuilds, and answers with the tiles
   * that build LACKED — carried on the `resourceClaimApplied` ack as
   * `needed`. Routing that set to {@link onResourceTilesNeeded} is what
   * closes the fill loop; the plugin's provider sources those tiles and
   * posts them back through {@link submitResourceTiles}.
   *
   * THE ACK IS THE ONLY DELIVERY. The wire also declares an unsolicited
   * `resourceTilesNeeded` notification, and this client used to wait for
   * it alone — but nothing constructs it: `paged-canvas-wasm`'s dispatch
   * returns the miss list additively on the ack and never posts the
   * standalone kind. Waiting on it meant a claim EVICTED the frame's
   * cached tiles (the worker drops them when a claim is replaced) and
   * nothing ever refilled them, so every plugin-served frame rendered
   * BLANK — measured on the showcase's raster page, where `claimTiles`
   * turned a filled 228 × 240 pt frame into 0 px of content while the
   * panel reported "Claimed tile resource".
   */
  async claimImageResource(claim: {
    imageId: string;
    levels: number;
    tileSize: number;
    baseWidth: number;
    baseHeight: number;
    revision: number;
  }): Promise<void> {
    return bytesImpl.claimImageResource(this.core, claim);
  }

  /** C-6 — release a claimed image resource (the renderer drops to the
   *  whole-image fallback lane). */
  async releaseImageResource(imageId: string): Promise<void> {
    return bytesImpl.releaseImageResource(this, imageId);
  }

  /** C-6 — fill the worker-side tile cache for a claimed image at `level`.
   *  `generation` echoes the `resourceTilesNeeded` request so a stale reply
   *  is dropped worker-side. The ack re-states whatever is STILL missing
   *  (a partial fill, or a level the provider skipped), so it feeds the
   *  same loop the claim starts — which terminates because a provider that
   *  returns nothing for a tile submits nothing, and a submit that carries
   *  no tiles is never sent. */
  async submitResourceTiles(
    imageId: string,
    level: number,
    tiles: ProviderTileWire[],
    generation: number,
  ): Promise<void> {
    return bytesImpl.submitResourceTiles(
      this.core,
      imageId,
      level,
      tiles,
      generation,
    );
  }

  /** C-6 — subscribe to the tiles a build is missing. Fed by the
   *  claim/submit acks (the engine's only delivery — see
   *  {@link claimImageResource}) AND by the unsolicited
   *  `resourceTilesNeeded` notification, so a future engine that posts one
   *  needs no change here. The SDK adapter routes per-image and pulls +
   *  submits the tiles. The returned function unsubscribes. */
  onResourceTilesNeeded(
    listener: (need: ResourceTilesNeededWire) => void,
  ): () => void {
    return bytesImpl.onResourceTilesNeeded(this.core, listener);
  }

  /**
   * Scripting Stage 2 — run JS source against the loaded document.
   * The Paged JS API (paged.set / get / inspect / undo / redo,
   * frame Proxy, console.*) is available to the script; every
   * mutation routes through the standard Operation channel, so
   * undo/redo + the inspector + the canvas re-render all work
   * identically to UI-driven changes. Returns the captured
   * console.* output, any thrown error, and which runtime budget (if
   * any) stopped it.
   */
  async executeScript(source: string): Promise<{
    output: string[];
    error: string | null;
    budgetKind: string | null;
  }> {
    return scriptImpl.executeScript(this.core, source);
  }

  /**
   * Object model (ADR 323) — install the answerer for a script's
   * `plugin:` calls: the app passes the plugin SDK's `answerHostObjects`
   * over its ONE shared object registry. With one installed,
   * `executeScript` arms the engine's host bridge, so `paged.get/set/
   * batch/query/schema` reach plugin objects, `paged.invoke/commands`
   * reach typed commands (core's and plugins'), and a script's core and
   * plugin writes undo as one step. `null` uninstalls it (a `plugin:`
   * address then throws `noHost` in the script).
   */
  setHostObjects(answer: HostObjectsAnswerer | null): void {
    this.core.hostObjects = answer;
  }

  /**
   * Engine ADR 1014, amendment 2 — install the answerer for a script's
   * `paged.data.tables / records / query / evaluate`: `answer(method, args)`
   * is called with the interpreter's positional arguments and resolves to
   * the value the script gets (a throw is the script's error). The worker
   * blocks on shared memory while it waits, so this needs cross-origin
   * isolation; without `SharedArrayBuffer` it is a no-op and
   * `paged.data.*` keeps throwing "no data is attached". `null` removes
   * it. Returns whether the door is installed.
   */
  setScriptData(answer: DataCallAnswerer | null): boolean {
    return scriptImpl.setScriptData(this.core, answer);
  }

  /**
   * Phase B — begin a gesture against the listed elements. Resolves
   * to the worker's handle; pass it to subsequent
   * `updateGesture` / `commitGesture` / `cancelGesture` calls.
   * Rejects when the worker reports a `gestureFailed` envelope.
   */
  async beginGesture(
    nodes: ElementId[],
    gesture: GestureType,
    anchor: GestureAnchor | null = null,
    modifiers?: GestureModifiers,
  ): Promise<GestureHandle> {
    return gesturesImpl.beginGesture(
      this.core,
      nodes,
      gesture,
      anchor,
      modifiers,
    );
  }

  /**
   * Protocol 80 (engine ADR 1303) — a press in ONE round trip: the hit test
   * at `press.point` (page-local pt on `press.pageId`), the selection
   * changed as `press.select` says (`replace` | `toggle` | `keep`), and the
   * gesture (`translate` unless `press.gesture`) begun on the selection,
   * anchored at the press point (`UXI-OWN-006`, `UXI-OWN-007`). Moves that
   * come before the answer are deltas from the press point, so the drag
   * starts where the pointer went down (`UXI-T58`).
   *
   * Never throws on an engine answer: `marquee` says nothing was hit (no
   * gesture; the marquee's release decides the selection), `outOfScope`
   * that the hit lies outside `press.scope` (nothing changed), and
   * `refused` why no gesture began although the press took an item (a
   * lock, a copy refused, another gesture). The selection it reports is
   * the engine's after the press. A begun gesture holds the document
   * until its commit or cancel, like {@link beginGesture}'s.
   */
  async beginGestureAt(
    press: Omit<GesturePress, "cameraScale"> & { cameraScale?: number },
  ): Promise<GesturePressResult> {
    return gesturesImpl.beginGestureAt(this.core, press);
  }

  /**
   * Phase B — push a pointer delta into the active gesture. Worker
   * rewrites the preview + rebuilds. Phase E — the reply carries
   * the active snap lines so the overlay can render them.
   *
   * Step 5d — `mode: "sab"` routes the delta through the gesture
   * SAB instead of postMessage. Fire-and-forget (no reply): the
   * worker drains the SAB on its next tick and applies the latest
   * delta via `updateGestureRaw`. Returns an empty result: the snap
   * lines arrive as a `gestureSnapLines` notice, the targets' places
   * through {@link onGestureGeometry}; without shared memory too.
   */
  async updateGesture(
    handle: GestureHandle,
    delta: [number, number],
    modifiers: GestureModifiers,
    mode: "json" | "sab" = "json",
  ): Promise<{ pageIds: PageId[]; snapLines: SnapLine[] }> {
    const { core } = this;
    return gesturesImpl.updateGesture(core, handle, delta, modifiers, mode);
  }

  /**
   * Hear where a running gesture's targets lie after every pointer sample:
   * one item per target, as {@link elementGeometry} answers for it (an
   * Alt-drag's with its copy's place). Returns what stops it.
   */
  onGestureGeometry(
    listener: (items: readonly ElementGeometryItem[]) => void,
  ): () => void {
    return gesturesImpl.onGestureGeometry(this.core, listener);
  }

  /**
   * Phase B — commit the active gesture. Returns the new applied_seq
   * + dirty pages so the caller can update the HUD / undo state.
   */
  async commitGesture(handle: GestureHandle): Promise<{
    appliedSeq: number;
    pageIds: PageId[];
  }> {
    return gesturesImpl.commitGesture(this.core, handle);
  }

  /**
   * Phase B — discard the active gesture. Worker reverts the preview;
   * resolves to the dirty pages set so the overlay can clear.
   */
  async cancelGesture(handle: GestureHandle): Promise<PageId[]> {
    return gesturesImpl.cancelGesture(this.core, handle);
  }

  /** Phase 3 — fetch the caret rectangle for a selection. */
  async caretGeometry(
    selection: ContentSelection,
  ): Promise<CaretGeometry | null> {
    return readsImpl.caretGeometry(this, selection);
  }

  /** Phase 3 — fetch rect-per-line selection geometry. */
  async selectionGeometry(
    selection: ContentSelection,
  ): Promise<SelectionRect[]> {
    return readsImpl.selectionGeometry(this, selection);
  }

  /**
   * W2.11 — vertical caret navigation. The engine owns line metrics
   * (and the InDesign desired-x "goal column" so repeated Up/Down keep
   * the visual column); we hand it the current story + offset + a
   * direction and apply the returned offset. Resolves to `null` when
   * the move is a no-op (already at the first/last line) so callers can
   * leave the caret put.
   */
  async caretNav(
    storyId: string,
    offset: number,
    direction: CaretDirection,
    cell: TextCellAddr | null = null,
  ): Promise<number | null> {
    return readsImpl.caretNav(this, storyId, offset, direction, cell);
  }

  /**
   * W2.11 — line extent for the line containing `offset`: the story
   * offsets of the line's first character and one-past its last. Home /
   * End map the caret to `lineStart` / `lineEnd`; triple-click selects
   * `[lineStart, lineEnd)`. Resolves to `null` when the offset has no
   * resolvable line (empty / unbuilt story).
   */
  async lineBounds(
    storyId: string,
    offset: number,
    cell: TextCellAddr | null = null,
  ): Promise<LineBounds | null> {
    return readsImpl.lineBounds(this, storyId, offset, cell);
  }

  /**
   * Aftercare-A — word extent for the word containing `offset`: the
   * story-local BYTE offsets `[start, end)` of the UAX-29 word break the
   * engine resolves the offset into. Double-click selects this range.
   * A double-click that lands on a whitespace run resolves to that whole
   * whitespace run (the engine's UAX-29 segmentation contract). Resolves
   * to `null` when the offset has no resolvable word (empty / unbuilt
   * story).
   */
  async wordBounds(
    storyId: string,
    offset: number,
    cell: TextCellAddr | null = null,
  ): Promise<WordBounds | null> {
    return readsImpl.wordBounds(this, storyId, offset, cell);
  }

  /**
   * W2.9 — paragraph extent for the paragraph containing `offset`: the
   * story-local BYTE offsets `[start, end)` of the paragraph the engine
   * resolves the offset into (same address space as `wordBounds` /
   * `lineBounds` / `HitResult.offsetWithinStory`). The synthetic
   * inter-paragraph `\n` is the boundary and is NOT included in the span.
   * The span covers every wrapped line of the paragraph, so triple-click
   * selects `[start, end)` across line wraps. Resolves to `null` when the
   * offset has no resolvable paragraph (empty / unbuilt story). The
   * `cell` qualifier (v35) addresses a paragraph inside a table cell's
   * stream; `null` (the default) targets the body story.
   */
  async paragraphBounds(
    storyId: string,
    offset: number,
    cell: TextCellAddr | null = null,
  ): Promise<ParagraphBounds | null> {
    return readsImpl.paragraphBounds(this, storyId, offset, cell);
  }

  /**
   * v38 (Wave 2, C-2 / S-05) — the story's `NextTextFrame` thread,
   * head-first: one `FrameChainLink` per frame the story flows
   * through (`frameId` is the frame's `Self` id; `next` is its
   * `NextTextFrame` target, `null` at end-of-chain; `overflow` marks
   * the tail link of an overset story). Empty array when the story
   * owns no frames. This is the story→frame map the Stories panel
   * uses to select/reveal a story's first frame.
   */
  async frameChain(storyId: string): Promise<FrameChainLink[]> {
    return readsImpl.frameChain(this, storyId);
  }

  /**
   * Undo the last applied mutation. The undo stack lives in the
   * worker, so this is a message rather than a local replay — a host
   * with several clients over one worker shares one history.
   */
  async undo(): Promise<WorkerToMain> {
    return this.send({ kind: "undo" });
  }

  /**
   * Register a font in the worker's family resolver. Persists across
   * loadDocument calls; the renderer's `BytesResolver` will route any
   * `AppliedFont` matching `family` (+ optional `style`) to these
   * bytes. Mirrors `paged-inspect --font-family "Family=path"`.
   * `scope: "sceneLayer"` puts the face in the table only plugin
   * scene-layer text reads (document layout and the Fonts panel never
   * see it); the default is the document registry.
   */
  async registerFont(
    family: string,
    bytes: Uint8Array,
    style: string | null = null,
    options: { scope?: FontScope } = {},
  ): Promise<void> {
    return fontsImpl.registerFont(this.core, family, bytes, style, options);
  }

  /**
   * Put a face in the engine's DOCUMENT font registry for the document
   * open now (plugin-sdk ADR 330). Unlike {@link registerFont}, whose faces
   * stay for the session, this face belongs to that document: it is dropped
   * before the next document loads — File ▸ Open, File ▸ New, a plugin's
   * open, the same file again — so no other document lays out with it, and
   * a document that names the family without holding it reports it
   * missing. Whoever gave the face gives it again when the document opens
   * again. Resolves with the engine's reply (`fontRegistered`, with the
   * pages laid out again). Rejects when no document is open, or when the
   * document closed before the face could be registered.
   */
  async registerDocumentFont(
    family: string,
    bytes: Uint8Array,
    style: string | null = null,
  ): Promise<WorkerToMain> {
    return fontsImpl.registerDocumentFont(this.core, family, bytes, style);
  }

  /** Drop every previously-registered font of one registry: the
   *  document's by default, or the scene-layer faces with
   *  `scope: "sceneLayer"` (the other registry is left alone). */
  async clearFontRegistry(options: { scope?: FontScope } = {}): Promise<void> {
    return fontsImpl.clearFontRegistry(this, options);
  }

  /**
   * Sub-phase D — request a Vello/GPU readback PNG of one page.
   * Routes around the JSON channel because the underlying wasm
   * method is `Promise<Uint8Array>` and returning binary through
   * the seq-keyed envelope path serialises as a number array
   * (slow on large pages). Resolves to null when GPU is not
   * initialised (the caller falls back to `requestSnapshot`).
   */
  async requestVelloPng(
    pageId: PageId,
    dpi: number,
  ): Promise<Uint8Array | null> {
    return exportsImpl.requestVelloPng(this.core, pageId, dpi);
  }

  /**
   * ADR 025 — drain the render worker's journal ring into the caller.
   *
   * A TS-ONLY side-channel, exactly like `requestVelloPng` above: it never
   * touches the engine wire, so the whole worker->main journal path costs zero
   * protocol surface. Drained rather than streamed so the cost lands when
   * somebody looks (panel open, export), not on the render loop.
   *
   * Resolves to null if the worker does not answer within `timeoutMs` — a
   * drain that silently hangs would leave the merged view quietly incomplete,
   * so the caller counts the failure instead (`drainFailures`).
   */
  async drainJournal(timeoutMs = 2000): Promise<JournalDrain | null> {
    return exportsImpl.drainJournal(this.core, timeoutMs);
  }

  /**
   * Choose the rasterizer that answers {@link requestSnapshot} — the
   * eyedropper, PNG export, AI page images and document thumbnails all
   * read pixels through it. `auto` (the default) draws with Vello on the
   * worker's WebGPU device when it has one, which is exactly what the
   * screen shows, and with the CPU rasterizer otherwise; `gpu` and `cpu` force
   * one, so a test can compare the two. A worker-side host option: it
   * changes no document and no engine wire.
   */
  setSnapshotBackend(backend: "auto" | "gpu" | "cpu"): void {
    this.core.worker.postMessage({ kind: "setSnapshotBackend", backend });
  }

  /** The snapshot backend the worker was asked for, whether it has a
   *  WebGPU device, and which rasterizer drew the last snapshot (`null`
   *  before the first). Null if the worker does not answer in `timeoutMs`. */
  async snapshotBackendInfo(
    timeoutMs = 2000,
  ): Promise<SnapshotBackendInfo | null> {
    return exportsImpl.snapshotBackendInfo(this.core, timeoutMs);
  }

  /** Redo the last undone mutation. See {@link undo}. */
  async redo(): Promise<WorkerToMain> {
    return this.send({ kind: "redo" });
  }

  /** Engine ADR 1030 — the named undo timeline: the newest `limit` undo
   *  steps oldest first and the redo steps next-redo first (all of them
   *  without a limit), with the logs' lengths and the history depth. */
  async undoLog(limit?: number): Promise<UndoLog> {
    return historyImpl.undoLog(this, limit);
  }

  /** Engine ADR 1030 — name the undo step a write just made. Resolves whether
   *  it took the name: one no longer on top of the undo log keeps its own. */
  async labelStep(appliedSeq: number, label: string): Promise<boolean> {
    return historyImpl.labelStep(this, appliedSeq, label);
  }

  /** Engine ADR 1030 — undo down to and including the step `appliedSeq`, in
   *  one round trip (`mutationFailed`: the step is not on the undo log). */
  async undoTo(appliedSeq: number): Promise<WorkerToMain> {
    return this.send({ kind: "undoTo", payload: { appliedSeq } });
  }

  /** Engine ADR 1030 — take back the caller's own last step, which could not
   *  be finished: undone, and not offered to Redo. Refused (`mutationFailed`)
   *  once a newer step, an undo or a redo came after it. */
  async withdrawStep(appliedSeq: number): Promise<WorkerToMain> {
    return this.send({ kind: "withdrawStep", payload: { appliedSeq } });
  }

  /** Engine ADR 1030 — the document as it is now is how it was made: drop
   *  every undo and redo step. Resolves whether the engine did. */
  async startHistory(): Promise<boolean> {
    return historyImpl.startHistory(this);
  }

  /** Engine ADR 1030 — redo up to and including the step `appliedSeq`. */
  async redoTo(appliedSeq: number): Promise<WorkerToMain> {
    return this.send({ kind: "redoTo", payload: { appliedSeq } });
  }

  /** Engine ADR 1030 — make the document what it was right after the step
   *  `appliedSeq` (`0`: before the oldest step) as ONE new undo step named
   *  `label` (a snapshot restore). Reply: `mutationApplied`. */
  async restoreTo(appliedSeq: number, label?: string): Promise<WorkerToMain> {
    return this.send({
      kind: "restoreTo",
      payload: label ? { appliedSeq, label } : { appliedSeq },
    });
  }

  /** Engine ADR 1030 — keep at most `depth` undo steps (1..=10,000); the
   *  worker keeps the depth across loads. Resolves with the depth in force. */
  async setHistoryDepth(depth: number): Promise<number> {
    return historyImpl.setHistoryDepth(this, depth);
  }

  /** Write the camera transform. Worker reads it on the next frame. */
  setCamera(cam: Camera): void {
    this.camera.write(cam);
  }

  /** Give the worker a canvas to draw the pages on. Call once per canvas:
   *  nothing else draws on it afterwards. */
  attachCanvas(
    canvas: OffscreenCanvas,
    dpr: number,
    cssWidth: number,
    cssHeight: number,
  ): void {
    this.core.worker.postMessage(
      { kind: "attachCanvas", canvas, dpr, cssWidth, cssHeight },
      [canvas],
    );
  }

  /** The host canvas has another size. */
  resizeCanvas(dpr: number, cssWidth: number, cssHeight: number): void {
    const size = { dpr, cssWidth, cssHeight };
    this.core.worker.postMessage({ kind: "resizeCanvas", ...size });
  }

  /** A canvas for a module's own frames, beside the pages'. */
  openView(canvas: OffscreenCanvas, options: ViewSurfaceOptions) {
    return openView(this.core.worker, canvas, options);
  }

  /** A PDF of a module's own pages, given one by one (engine ADR 1586). */
  openViewPdf(options: ViewPdfOptions = {}) {
    return openViewPdf(this.core, options);
  }

  /** The pasteboard's tone, `#rrggbb` (the editor's `--canvas-surround`):
   *  on the screen only, in no page, snapshot or export. */
  setPasteboard(color: string): void {
    this.core.worker.postMessage({ kind: "setPasteboard", color });
  }

  /**
   * Tear the session down: stop listening and terminate the worker.
   * The wasm core, the loaded document and the undo history all live
   * in that worker, so this discards them — call it on unmount, and
   * not before an export has resolved.
   */
  dispose(): void {
    this.core.dispose();
  }
}
