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

// The names `@paged-media/client` exports beside `CanvasClient`: the option,
// result and wire-side types of its methods, and the helpers a caller reads a
// reply with. `../client.ts` re-exports every one of them.

import type {
  CheckJob,
  ElementId,
  GestureFailure,
  GestureHandle,
  HitResult,
  LossEntry,
  ExportedLinkWire,
  PageId,
  PreflightFinding,
  UndoLogEntryWire,
  WorkerToMain,
} from "../protocol";
import type { JournalEntry, UncapturedLedger } from "../journal";

/** What {@link CanvasClient.snapshotBackendInfo} reports. */
/** Engine ADR 1030 — the `undoLog` reply ({@link CanvasClient.undoLog}). */
export interface UndoLog {
  /** Oldest first; the last step is what an undo reverts. */
  undo: UndoLogEntryWire[];
  /** The next redo first. */
  redo: UndoLogEntryWire[];
  undoLen: number;
  redoLen: number;
  depth: number;
  /** Steps the depth evicted since the document opened. */
  evicted: number;
}

/**
 * A test seam ({@link CanvasClient.setReplyGate}): it sees the reply to
 * each request posted on the JSON channel, named by the REQUEST's kind,
 * before the caller awaiting it does, and the caller settles with what it
 * resolves to — at once, later, or after a reply that arrived after it.
 * Subscribers still see every reply when it arrives.
 */
export type ReplyGate = (
  requestKind: string,
  reply: WorkerToMain,
) => Promise<WorkerToMain>;

export interface SnapshotBackendInfo {
  /** The policy {@link CanvasClient.setSnapshotBackend} set. */
  requested: "auto" | "gpu" | "cpu";
  /** The worker has a WebGPU device (Vello can draw snapshots). */
  gpuReady: boolean;
  /** The rasterizer that drew the last snapshot; null before the first. */
  last: "gpu" | "cpu" | null;
}

/** What {@link CanvasClient.requestSnapshot} draws besides the page at a
 *  size (extensions ADR 338; editor ADR 288 for the file formats). */
export interface SnapshotOptions {
  /** Draw the canvas's editor-only markers (ADR 205). */
  markers?: boolean;
  /** Draw nothing but these items, on an otherwise empty page. */
  only?: readonly ElementId[];
  /** Draw this page region (page pt) alone; the reply's `region` is the
   *  region drawn, grown to whole pixels. */
  clip?: { x: number; y: number; width: number; height: number };
  /** `"png"` (the default, `pngBytes`), `"rgba"` (`rgba`), or a file
   *  `paged-raster` writes into `bytes`: `"jpeg"`, `"webp"` (lossless),
   *  `"tiff"`, `"gif"`, `"bmp"`, `"tga"`, `"jxl"` (lossless). */
  format?:
    "png" | "rgba" | "jpeg" | "webp" | "tiff" | "gif" | "bmp" | "tga" | "jxl";
  /** `"paper"` (white, the default) or `"transparent"`. A JPEG has no
   *  alpha: the engine flattens it onto white. */
  background?: "paper" | "transparent";
  /** On a transparent ground, crop to the pixels something was drawn on. */
  trim?: boolean;
  /** JPEG quality, 1 to 100 (the engine's default: 90). */
  quality?: number;
}

/** ADR 025 — what one worker-journal drain hands back. */
export interface JournalDrain {
  entries: JournalEntry[];
  ledger: UncapturedLedger;
  /** The worker ring's epoch, so the main thread can rebase relative
   *  timestamps onto its own. Rebasing is APPROXIMATE and the export says so
   *  (`clocks.skewNote`) rather than pretending the two clocks are one. */
  epochWallMs: number;
}

/**
 * Construction options for `CanvasClient`. The consumer supplies the
 * Worker — `@paged-media/client` only drives it.
 *
 * Prefer `workerFactory`: a zero-arg function that returns a freshly
 * constructed `Worker`, built in the CONSUMER's module graph. The canvas
 * app uses Vite's `?worker` import (`import CanvasWorker from
 * "./worker/worker.ts?worker"; workerFactory: () => new CanvasWorker()`),
 * which makes Vite treat the worker as a real module-graph entry: it emits
 * the worker chunk AND follows the worker's transitive `?url` wasm import,
 * emitting the `.wasm` asset too.
 *
 * WHY a factory and not a `URL` here (the D6/E8 prod-build bug):
 *   Vite's worker plugin only recognises a worker when it sees
 *   `new Worker(new URL(...), ...)` with the `new URL` LITERALLY adjacent,
 *   or an explicit `?worker` import. The old shape built `new URL(...)` in
 *   the app but passed it as a variable into THIS module, where
 *   `new Worker(thatVariable)` is opaque to static analysis. Vite then
 *   treated the `new URL(...)` as a plain asset, copied the RAW `.ts`
 *   verbatim into dist (a browser can't run un-transpiled TS), and never
 *   followed the worker's wasm import — so prod dist shipped a dead worker
 *   and no `.wasm`. Constructing the worker in the consumer fixes it at the
 *   only place Vite can see the whole worker module graph.
 *
 * `workerUrl` is kept for back-compat / non-Vite bundlers that DO statically
 * resolve `new Worker(url)`. With Vite, use `workerFactory`.
 */
export interface CanvasClientOptions {
  /** Preferred: returns a freshly-constructed module Worker (e.g. from a
   *  Vite `?worker` import). Takes precedence over `workerUrl`. */
  workerFactory?: () => Worker;
  /** Back-compat: a URL to the worker module. Vite cannot fully bundle the
   *  worker from a URL passed across the package boundary — use
   *  `workerFactory` under Vite. */
  workerUrl?: URL;
  /**
   * U5/A7 — the default-font invariant. Invoked by `loadDocument` /
   * `newBlankDocument` when the caller passes NO font bytes, so every
   * load path shares one default-font door instead of each caller
   * remembering to fetch one. Without a default font the engine has no
   * fallback face for fonts the document declares but cannot resolve —
   * their text shapes to nothing and silently renders BLANK. Resolve
   * `undefined` when no font is available (the caller-visible behaviour
   * is then exactly the pre-provider one); a throw is treated as
   * `undefined`.
   */
  defaultFontProvider?: () => Promise<Uint8Array | undefined>;
  /**
   * The default family's OTHER faces — the editor bundles Inter roman
   * as the default face and Inter Italic beside it. A load carries one
   * font, the roman; a variable face covers its `wght` axis but not
   * italic, so an Inter Italic run drew upright. Each face this returns
   * is registered with the engine (`registerFont`) after every
   * `loadDocument` / `newBlankDocument`, before the handle is returned,
   * so the first paint already uses it. A throw, or a face the engine
   * refuses, leaves the load as it is.
   */
  defaultFontFaces?: () => Promise<readonly DefaultFontFace[]>;
  /**
   * A face of a family that stands in for one the document names and the
   * session lacks (engine ADR 1585): the engine asks by `family` and `style`
   * ("" is the regular) the first time text would be set in it, and the face
   * is registered for the session. Null: the host does not ship it.
   */
  standInFace?: (
    family: string,
    style: string,
  ) => Promise<DefaultFontFace | null>;
}

/** One face the host ships, for {@link CanvasClientOptions.defaultFontFaces}
 *  and {@link CanvasClientOptions.standInFace}. */
export interface DefaultFontFace {
  family: string;
  /** The style name the document's runs ask for (`"Italic"`). */
  style: string | null;
  bytes: Uint8Array;
}

/** From the worker: the stand-in faces the engine lacks, each named once
 *  ({@link CanvasClientOptions.standInFace}). */
export interface StandInsWanted {
  kind: "standInsWanted";
  faces: Array<{ family: string; style: string }>;
}

/**
 * Protocol 79 (engine ADR 1300) — a write the engine refused because a
 * gesture holds the document (`UXI-INV-008`, `UXI-MUT-012`). Nothing of it
 * was applied; it may be sent again once the gesture has committed or been
 * cancelled ({@link CanvasClient.whenGestureIdle}).
 */
export class GestureInProgressError extends Error {
  /** The gesture that holds the document. */
  readonly handle: GestureHandle;
  constructor(handle: GestureHandle, what = "the write") {
    super(
      `${what} was refused: a gesture is in progress (handle ${handle}) and holds the document until it commits or is cancelled`,
    );
    this.name = "GestureInProgressError";
    this.handle = handle;
  }
}

/** Protocol 79 — the gesture a reply says holds the document, when the
 *  reply is that refusal (`mutationFailed` with `gestureInProgress`). */
export function gestureInProgressOf(reply: WorkerToMain): GestureHandle | null {
  if (reply.kind !== "mutationFailed") return null;
  const error = reply.payload.error;
  return error.kind === "gestureInProgress" ? error.details.handle : null;
}

/** Editor ADR 1232 amendment (F-56) — how long after the last typed key its
 *  change reaches subscribers (the panels that re-read the document). */
export const TYPING_SETTLE_MS = 160;
/** ...and the longest a typed change is held while keys keep coming. */
export const TYPING_HOLD_MAX_MS = 600;

/** One call a suspended script makes on the host's object registry
 *  (engine protocol 71 `HostObjectCall`). */
export type HostObjectCallWire =
  | { op: "get"; address: string; path: string }
  | { op: "batch"; ops: unknown[] }
  | { op: "query"; selector: string }
  | { op: "schema"; target: string }
  /** `paged.invoke(id, args)` / an `{ op: "invoke" }` batch op's command:
   *  a typed command (`core.<op>` or a plugin's) run by the registry. */
  | { op: "invoke"; id: string; args?: unknown }
  /** `paged.commands(owner?)`: the typed commands on offer. */
  | { op: "commands"; owner?: string };

/** The answer to one call (`HostObjectAnswer`). */
export interface HostObjectAnswerWire {
  value?: unknown;
  error?: { code: string; reason: string; index?: number } | null;
}

/** One answered round: the answers, in call order, and `committed` — the
 *  engine `appliedSeq` of every write the host made ANSWERING these calls
 *  (the plugin SDK's `answerHostObjectsRound`). */
export interface HostObjectsRound {
  answers: HostObjectAnswerWire[];
  committed?: number[];
}

/** Answers every call, in order. Returning only the answers (the plugin
 *  SDK's `answerHostObjects`) reports no committed writes. */
export type HostObjectsAnswerer = (
  calls: HostObjectCallWire[],
) => Promise<HostObjectAnswerWire[] | HostObjectsRound>;

/**
 * Whether a worker message means the document may have changed, so a
 * view that READ something from it (a collection, the meta, the counts)
 * must read again (R15, editor ADR 248). One list for every reader: the
 * readers that kept their own missed a font registered (a missing font's
 * badge stayed), a gesture's commit, a part written by a plugin.
 */
export function changesTheDocument(msg: WorkerToMain): boolean {
  switch (msg.kind) {
    // A script writes without mutationApplied; one that says it wrote
    // nothing (a check, a read) changed nothing.
    case "scriptResult":
      return (msg.payload as { writes?: number } | undefined)?.writes !== 0;
    // v91 (engine ADR 1389) — a cancelled load closed the document.
    case "loadCancelled":
      return msg.payload.cancelled;
    // An operation with nothing to do (what is aligned already, a conversion
    // of older content where there is none) names no item: `changedIds` is
    // there and empty (engine ADR 1528). One that cannot name them has none.
    case "mutationApplied":
      return msg.payload?.changedIds?.length !== 0;
    case "documentLoaded":
    case "undoApplied":
    case "redoApplied":
    case "gestureCommitted":
    case "fontRegistered":
    case "fontRegistryCleared":
    case "pagedPartWritten":
    case "pagedPartDeleted":
      return true;
    default:
      return false;
  }
}

/**
 * One change of the document ({@link documentChangeOf}): the reply that
 * made it, and what it says it touched. A view that only needs to know
 * "the document changed, read again" listens through
 * {@link onDocumentChange} instead of listing reply kinds of its own: a
 * list of its own misses the change a script, a gesture, a plugin's part
 * or a font registration makes.
 */
export interface DocumentChange {
  /** The reply's kind (one {@link changesTheDocument} names). */
  readonly kind: WorkerToMain["kind"];
  /** A load, or a cancelled one: the document was replaced or closed,
   *  every read of the old one is stale. */
  readonly replaced: boolean;
  /** The pages the change touched, when the reply names them; null when
   *  it does not (a load, a written part, a script that reports none):
   *  then any page may have changed. */
  readonly pageIds: readonly PageId[] | null;
  /** The items the change touched, when the engine names them
   *  (`mutationApplied.changedIds`); null when it does not say. */
  readonly changedIds: readonly ElementId[] | null;
  /** A burst of typed keys, merged by the client (editor ADR 1232): text
   *  went into a story, and no item's own properties were written. */
  readonly typed: boolean;
  /** The reply itself, for a view that reads its payload. */
  readonly msg: WorkerToMain;
}

/** The change a worker message makes to the document, or null when it
 *  makes none (the replies {@link changesTheDocument} names). */
export function documentChangeOf(msg: WorkerToMain): DocumentChange | null {
  if (!changesTheDocument(msg)) return null;
  // Read defensively: a message relayed or faked without its payload still
  // says the document changed, only not where.
  const payload = (msg as { payload?: unknown }).payload as
    | {
        pageIds?: readonly PageId[];
        changedIds?: readonly ElementId[];
        typed?: boolean;
      }
    | undefined;
  const pageIds =
    msg.kind === "documentLoaded" ? null : (payload?.pageIds ?? null);
  const changedIds =
    msg.kind === "mutationApplied" ? (payload?.changedIds ?? null) : null;
  return {
    kind: msg.kind,
    // A cancelled load (v91) closed the document: every read of it is stale.
    replaced: msg.kind === "documentLoaded" || msg.kind === "loadCancelled",
    pageIds,
    changedIds,
    typed: payload?.typed === true,
    msg,
  };
}

/**
 * The one document-change signal: `listener` hears every change of the
 * document `source` reports — an edit from a panel, a gesture's commit,
 * a script, an undo or a redo, a load, a registered font, a written part —
 * with the pages and items it touched when the engine names them. A typed
 * change reaches it once the keys settle, as it reaches every subscriber.
 * Returns the unsubscribe.
 *
 * It takes anything with `subscribe` (a {@link CanvasClient}, or a test's
 * stand-in for one).
 */
export function onDocumentChange(
  source: { subscribe(listener: (msg: WorkerToMain) => void): () => void },
  listener: (change: DocumentChange) => void,
): () => void {
  return source.subscribe((msg) => {
    const change = documentChangeOf(msg);
    if (change) listener(change);
  });
}

/** What an undo group became (`CanvasClient.endUndoGroup`). */
export interface UndoGroupResult {
  /** Undo steps the group's writes ended in: 1 when nothing came between
   *  them, more when a gesture or an undo broke the chain, 0 when none of
   *  them applied. */
  steps: number;
  /** Writes that applied. */
  writes: number;
  /** Of those, the ones that joined an existing step. */
  joined: number;
  /** The step the group ended in (`appliedSeq`), or null. */
  lastSeq: number | null;
}

/** Protocol 80 — what {@link CanvasClient.exportIdml} answers. */
export interface IdmlExport {
  /** The `.idml` package. */
  bytes: Uint8Array;
  /** What the package does not carry, one entry per kind (engine ADR
   *  1097); empty for a lossless save. */
  lost: LossEntry[];
  /** The files a `linkBase` export asks the host to write. */
  links: ExportedLinkWire[];
}

/** v92 (engine ADR 1392) — what {@link CanvasClient.packagePlan} answers:
 *  the package of the open document, as the engine decides it for every
 *  host (`paged package` writes the same files to disk). */
export interface PackageContents {
  /** The document's name, the files are named after. */
  name: string;
  /** Every file, in the order they are written: its path in the folder
   *  (`/`-separated, `Links/logo.png`) and its bytes. `copyFrom` names a
   *  file a host on a disk copies instead (never set for the editor). */
  files: { path: string; bytes: Uint8Array; copyFrom: string | null }[];
  report: PackageReport;
  /** The report as `<name> Report.txt` holds it. */
  reportText: string;
}

/** A package's report: what was collected and what was not. */
export interface PackageReport {
  /** The package's files of the document, by their path in it. */
  document: string | null;
  pdf: string | null;
  paged: string | null;
  links: {
    fileName: string;
    sourceUri: string;
    /** `written` (the document's bytes), `copied` (the host's file),
     *  `missing` or `notCollected`. */
    status: string;
    from: string | null;
  }[];
  fonts: {
    family: string;
    /** `copied`, `restricted` (a face's licence keeps it out),
     *  `missing` (no face offered) or `notCollected`. */
    status: string;
    files: {
      file: string;
      style: string | null;
      embedding: string | null;
      copied: boolean;
    }[];
  }[];
  inks: { name: string; convertToProcess?: boolean }[];
  lost: LossEntry[];
  moduleParts: string[];
}

/** What {@link CanvasClient.finishPdfExport} and
 *  {@link CanvasClient.exportPdf} answer. */
export interface PdfExportResult {
  bytes: Uint8Array;
  diagnostics: string[];
  /** W3.A2 — the structured preflight findings; v91 (engine ADR 1389):
   *  each names its page item (`item`) where it is about one. */
  findings: PreflightFinding[];
  /** v91 — the document and revision the export (and its findings) hold
   *  for: those at its begin, whatever changed while the pages were
   *  written. Null from an engine that does not say. */
  revision: { docId: string; revision: number } | null;
  /** v91 — the check the export ran for, as its begin named it. */
  job: CheckJob | null;
}

/** Protocol 80 — what {@link CanvasClient.beginGestureAt} answers. */
export interface GesturePressResult {
  hit: HitResult;
  /** The item the press took; null when it hit nothing, kept the
   *  selection or hit outside the scope. */
  target: ElementId | null;
  /** The engine's selection after the press. */
  selection: ElementId[];
  selectionChanged: boolean;
  /** The gesture begun; null when none was. */
  handle: GestureHandle | null;
  /** Nothing was hit: the drag is a marquee. */
  marquee: boolean;
  /** The hit lies outside the press's scope: nothing changed. */
  outOfScope: boolean;
  /** Why no gesture began although the press took an item. */
  refused: GestureFailure | null;
}

/** Protocol 80 — an edit context's scope ({@link CanvasClient.editScope}). */
export interface EditScope {
  root: ElementId;
  /** Whether the root names something in the document. */
  found: boolean;
  /** Every page item below the root, the root left out. */
  members: readonly ElementId[];
  /** The stories whose text is in scope. */
  stories: readonly string[];
  /** The engine's document revision the scope describes. */
  revision: number;
  /** Whether `id` lies in the scope: the root, a member, or a story range,
   *  table or cell of one of its stories. */
  contains(id: ElementId): boolean;
}

/** A colour as the mixer holds it, for `CanvasClient.colorCompute`. */
export interface ColorComputeArgs {
  space: string;
  value: number[];
  tint?: number | null;
  model?: string | null;
  alternateSpace?: string | null;
  alternateValue?: number[] | null;
}
