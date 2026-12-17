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

// The state and message plumbing of `CanvasClient`.
// Internal to `@paged-media/client`: not exported from the package index.

import {
  PROTOCOL_VERSION,
  type ContentSelection,
  type DocumentHandle,
  type GestureHandle,
  type MainToWorker,
  type MainToWorkerKind,
  type PageId,
  type ResourceTilesNeededWire,
  type WorkerToMain,
} from "../protocol";
import { DataBridgeHost } from "../sab/data-bridge";
import type { CanvasClient } from "../client";
import {
  type ReplyGate,
  type SnapshotBackendInfo,
  type JournalDrain,
  type CanvasClientOptions,
  type DefaultFontFace,
  TYPING_SETTLE_MS,
  TYPING_HOLD_MAX_MS,
  type HostObjectsAnswerer,
  type EditScope,
} from "./api";
import {
  type PendingReply,
  CHANGES_THE_DOCUMENT,
  type RegistryFace,
  sameBytes,
} from "./support";
import { UndoGroupState } from "./undo-group";

/** The state behind a `CanvasClient` and the plumbing that moves its
 *  messages: the worker, the tables of requests awaiting a reply, the
 *  subscribers, and the bookkeeping the methods share. */
export class ClientCore {
  readonly worker: Worker;
  /** The selection last posted (`setSelection`); `documentStats` posts it
   *  again. A new document starts with none. */
  lastSelection: ContentSelection | null = null;
  /** `colorProfileNames` — every profile the worker confirmed. */
  readonly colorProfiles: string[] = [];
  nextSeq = 1;
  readonly pending = new Map<number, PendingReply>();
  readonly listeners = new Set<(msg: WorkerToMain) => void>();
  /** C-6 — the tile-fill subscribers (see {@link onResourceTilesNeeded}).
   *  Kept apart from {@link listeners} because the engine delivers the
   *  miss list on the CLAIM/SUBMIT ACK, not as an unsolicited event. */
  readonly tilesNeededListeners = new Set<
    (need: ResourceTilesNeededWire) => void
  >();
  /** See {@link CanvasClientOptions.defaultFontProvider}. */
  readonly defaultFontProvider?: () => Promise<Uint8Array | undefined>;
  /** See {@link CanvasClientOptions.defaultFontFaces}. */
  readonly defaultFontFaces?: () => Promise<readonly DefaultFontFace[]>;
  /** See {@link setActivePage}. Host-supplied, never engine-derived. */
  activePageHint: string | null = null;
  /** Set once the worker can no longer answer (boot failed, protocol or SAB
   *  layout mismatch, worker error, disposed). Every pending request was
   *  rejected with it, and every later request rejects with it at once. */
  fatal: Error | null = null;
  /** ADR 323 — answers a suspended script's `plugin:` calls. */
  hostObjects: HostObjectsAnswerer | null = null;
  /** Engine ADR 1014, amendment 2 — answers a script's `paged.data.*`. */
  dataBridge: DataBridgeHost | null = null;
  /** See {@link markSaved}: replies that may have changed the document,
   *  counted, and the count at the last save (`null`: never saved since
   *  the load). */
  editCount = 0;
  savedAtEdit: number | null = null;
  /** `editCount` when the open document landed. */
  openedAtEdit = 0;
  readonly savedListeners = new Set<() => void>();
  /** See {@link onFatal}. */
  readonly fatalListeners = new Set<(error: Error) => void>();
  /** The engine's document font registry as this client filled it, in
   *  order. The engine keeps ONE such registry, seeds every later load from
   *  it and can only empty it whole, so this is what lets a load drop the
   *  open document's faces and keep the session's (see
   *  {@link registerDocumentFont}). */
  readonly fontRegistry: RegistryFace[] = [];
  /** The open document's id (the last `documentLoaded`), or null. */
  openDocId: string | null = null;
  /** v91 (engine ADR 1389) — the open document's revision as the engine
   *  last said it: the load's, then the highest a change's reply carried
   *  for that document. Null with no document. */
  revision: { docId: string; revision: number } | null = null;
  /** v91 — the newest {@link CanvasClient.styleImpact} request; an older
   *  one's answer is dropped (the engine cannot stop a dry run it began). */
  styleImpactTicket = 0;
  /** The load in flight, if any. */
  loading: Promise<unknown> | null = null;
  /** WP4.11 — the open undo group, if any (see {@link beginUndoGroup}). */
  undoGroup: UndoGroupState | null = null;
  /** The writes in flight that hold the history ({@link holdHistory}),
   *  each settled when its write has. */
  readonly historyHolds = new Set<Promise<void>>();
  /** Protocol 79 — the gestures this client began whose commit or cancel
   *  has not answered yet, and the begins still in flight
   *  ({@link whenGestureIdle}). */
  readonly liveGestures = new Set<GestureHandle>();
  pendingGestureBegins = 0;
  gestureIdleWaiters: Array<() => void> = [];
  /** See {@link setReplyGate}. */
  replyGate: ReplyGate | null = null;
  /** Protocol 80 — {@link editScope}'s answers for the document state
   *  `scopeCacheEdit` names. */
  readonly scopeCache = new Map<string, EditScope>();
  scopeCacheEdit = -1;

  constructor(
    /** The client this state belongs to: its public methods are called
     *  through it, as they were when this state lived in the class. */
    readonly client: CanvasClient,
    options: CanvasClientOptions,
  ) {
    this.defaultFontProvider = options.defaultFontProvider;
    this.defaultFontFaces = options.defaultFontFaces;
    if (options.workerFactory) {
      this.worker = options.workerFactory();
    } else if (options.workerUrl) {
      this.worker = new Worker(options.workerUrl, { type: "module" });
    } else {
      throw new Error(
        "CanvasClient: provide workerFactory (preferred, Vite `?worker`) or workerUrl.",
      );
    }
    this.worker.addEventListener("message", this.onMessage);
    this.worker.addEventListener("error", this.onWorkerError);
    this.worker.addEventListener("messageerror", this.onMessageError);
  }

  /** Post one message on the JSON channel. Synchronous up to the post, so
   *  messages reach the worker in call order (and it answers in order). */
  post(
    kind: MainToWorkerKind,
    options: { typing?: boolean } = {},
  ): Promise<WorkerToMain> {
    if (this.fatal) return Promise.reject(this.fatal);
    const seq = this.nextSeq++;
    if (options.typing) this.typingSeqs.add(seq);
    const envelope: MainToWorker = {
      seq,
      protocol: PROTOCOL_VERSION,
      ...kind,
    };
    const promise = new Promise<WorkerToMain>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
    });
    this.worker.postMessage({ kind: "channel", msg: envelope });
    const gate = this.replyGate;
    return gate ? promise.then((reply) => gate(kind.kind, reply)) : promise;
  }

  /** Wake {@link whenGestureIdle}'s waiters, in the order they came, once
   *  no gesture of this client is live. */
  noteGestureSettled(): void {
    if (this.client.gestureActive) return;
    const waiters = this.gestureIdleWaiters;
    this.gestureIdleWaiters = [];
    for (const wake of waiters) wake();
  }

  /** The subscribers that threw, so each is reported once. */
  readonly threw = new WeakSet<object>();

  /** Call one subscriber. A subscriber that throws is its own failure:
   *  the ones after it still hear the message (a panel that throws on
   *  `mutationApplied` must not keep the recovery journal, the dirty flag
   *  or the page thumbnails from hearing it). Reported once per
   *  subscriber, not once per message. */
  call<A extends unknown[]>(
    listener: (...args: A) => void,
    what: string,
    ...args: A
  ): void {
    try {
      listener(...args);
    } catch (err) {
      if (this.threw.has(listener)) return;
      this.threw.add(listener);
      // eslint-disable-next-line no-console
      console.error(
        `[client] a subscriber threw on "${what}"; later messages to it are not reported again:`,
        err,
      );
    }
  }

  /** Broadcast a worker message to every subscriber. */
  emit(msg: WorkerToMain): void {
    for (const l of this.listeners) this.call(l, msg.kind, msg);
  }

  /** Editor ADR 1232 amendment (F-56) — the seqs of typed inserts in
   *  flight, and the typed changes held from subscribers. */
  readonly typingSeqs = new Set<number>();
  heldTyping: {
    msg: Extract<WorkerToMain, { kind: "mutationApplied" }>;
    pageIds: Set<PageId>;
    since: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  /** Merge a typed insert's change into the one held; it goes out when no
   *  key has followed for {@link TYPING_SETTLE_MS}, and at least every
   *  {@link TYPING_HOLD_MAX_MS} while keys keep coming. */
  holdTyping(msg: Extract<WorkerToMain, { kind: "mutationApplied" }>): void {
    const now = Date.now();
    const held = this.heldTyping;
    if (held) clearTimeout(held.timer);
    const pageIds = held?.pageIds ?? new Set<PageId>();
    for (const id of msg.payload.pageIds) pageIds.add(id);
    const since = held?.since ?? now;
    const wait = Math.max(
      0,
      Math.min(TYPING_SETTLE_MS, since + TYPING_HOLD_MAX_MS - now),
    );
    this.heldTyping = {
      msg,
      pageIds,
      since,
      timer: setTimeout(() => this.releaseTyping(), wait),
    };
  }

  /** Broadcast the held typed change, as one `mutationApplied` naming
   *  every page the held keys changed (the last reply's step and stats). */
  releaseTyping(): void {
    const held = this.heldTyping;
    if (!held) return;
    this.heldTyping = null;
    clearTimeout(held.timer);
    const merged = {
      ...held.msg,
      payload: { ...held.msg.payload, pageIds: [...held.pageIds] },
    } as WorkerToMain;
    this.emit(merged);
  }

  /** v84 (engine ADR 1314) — the open document's composition: whether it
   *  is still provisional, who waits for it to be final, and the last step
   *  that made it final (null for a document loaded whole). */
  readonly composition: {
    provisional: boolean;
    waiters: Array<() => void>;
    final:
      Extract<WorkerToMain, { kind: "compositionProgress" }>["payload"] | null;
  } = { provisional: false, waiters: [], final: null };

  settleComposition(
    final:
      | Extract<WorkerToMain, { kind: "compositionProgress" }>["payload"]
      | null = null,
  ): void {
    this.composition.provisional = false;
    this.composition.final = final;
    const waiters = this.composition.waiters.splice(0);
    for (const wake of waiters) wake();
  }

  readonly loadDocPending = new Map<
    number,
    { resolve: (h: DocumentHandle) => void; reject: (e: Error) => void }
  >();

  /** Register the default family's other faces (see
   *  {@link CanvasClientOptions.defaultFontFaces}). Never fails the load
   *  it follows. */
  async registerDefaultFontFaces(): Promise<void> {
    if (!this.defaultFontFaces) return;
    let faces: readonly DefaultFontFace[];
    try {
      faces = await this.defaultFontFaces();
    } catch {
      return;
    }
    for (const face of faces) {
      try {
        await this.client.registerFont(face.family, face.bytes, face.style);
      } catch {
        // The face is an improvement, not a precondition.
      }
    }
  }

  /** The provider's answer, or `undefined` with no provider / on a
   *  provider failure — the load itself must never fail because the
   *  fallback font could not be fetched. */
  async resolveDefaultFont(): Promise<Uint8Array | undefined> {
    if (!this.defaultFontProvider) return undefined;
    try {
      return await this.defaultFontProvider();
    } catch {
      return undefined;
    }
  }

  trackEdits(msg: WorkerToMain): void {
    switch (msg.kind) {
      case "documentLoaded":
        // A fresh document starts clean in the engine; forget the old save.
        this.savedAtEdit = null;
        this.openedAtEdit = this.editCount;
        this.lastSelection = null;
        this.openDocId = msg.payload.docId;
        this.revision = {
          docId: msg.payload.docId,
          revision: msg.payload.revision ?? 0,
        };
        return;
      case "mutationApplied":
      case "undoApplied":
      case "redoApplied":
      case "gestureCommitted":
      case "scriptResult":
        this.editCount += 1;
        this.noteRevision(msg.payload.docId, msg.payload.revision);
        return;
      case "pagedPartWritten":
      case "pagedPartDeleted":
        this.editCount += 1;
        return;
      case "loadCancelled":
        // v91 (engine ADR 1389) — the composing document was closed.
        if (msg.payload.cancelled && msg.payload.docId === this.openDocId) {
          this.openDocId = null;
          this.revision = null;
          this.lastSelection = null;
          this.settleComposition(null);
        }
        return;
      case "colorProfileRegistered":
        if (!this.colorProfiles.includes(msg.payload.name))
          this.colorProfiles.push(msg.payload.name);
        return;
      default:
        return;
    }
  }

  /** v91 (engine ADR 1389) — a change's reply moves the open document's
   *  revision forward; one for another document, or an older one, does not. */
  noteRevision(
    docId: string | null | undefined,
    revision: number | null | undefined,
  ): void {
    if (docId == null || revision == null) return;
    if (docId !== this.openDocId) return;
    if (this.revision?.docId === docId && this.revision.revision >= revision)
      return;
    this.revision = { docId, revision };
  }

  /** v66 — post one binary-door request and await its envelope reply.
   *  Rides the same seq table as `send`, so a `dispatchError` warning
   *  rejects it exactly like a JSON request. */
  postDirect(
    msg: Record<string, unknown> & { op: string },
    transfer: Transferable[],
  ): Promise<WorkerToMain> {
    if (this.fatal) return Promise.reject(this.fatal);
    const seq = this.nextSeq++;
    const promise = new Promise<WorkerToMain>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
    });
    this.worker.postMessage({ kind: "direct", seq, ...msg }, transfer);
    return promise;
  }

  /** v66 — a byte READ on the binary doors (`directBytesReply`). */
  postDirectBytes<T>(
    msg: Record<string, unknown> & { op: string },
  ): Promise<T> {
    if (this.fatal) return Promise.reject(this.fatal);
    const seq = this.nextSeq++;
    const promise = new Promise<T>((resolve, reject) => {
      this.bytesPending.set(seq, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
    });
    this.worker.postMessage({ kind: "direct", seq, ...msg });
    return promise;
  }

  readonly bytesPending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();

  /** Hand one ack's miss list to the tile-fill subscribers. A listener
   *  that throws must not strand the rest of the fill (or the ack's
   *  caller), so each is called defensively. */
  emitTilesNeeded(needed?: ResourceTilesNeededWire[]): void {
    if (!needed || needed.length === 0) return;
    for (const need of needed) {
      for (const listener of [...this.tilesNeededListeners]) {
        try {
          listener(need);
        } catch {
          // a subscriber's failure is its own; the loop continues
        }
      }
    }
  }

  /** Record a session face; a face the registry already holds byte for
   *  byte (the default family's other faces, registered after every load)
   *  is not recorded twice. Answers the record, or null. */
  addSessionFace(
    family: string,
    style: string | null,
    bytes: Uint8Array,
  ): RegistryFace | null {
    const held = this.fontRegistry.some(
      (f) =>
        f.owner === null &&
        f.family === family &&
        f.style === style &&
        sameBytes(f.bytes, bytes),
    );
    if (held) return null;
    const face: RegistryFace = {
      family,
      style,
      bytes: bytes.slice(),
      owner: null,
    };
    this.fontRegistry.push(face);
    return face;
  }

  forgetFace(face: RegistryFace): void {
    const i = this.fontRegistry.indexOf(face);
    if (i >= 0) this.fontRegistry.splice(i, 1);
  }

  /** Keep {@link fontRegistry} in step with a message about to be posted
   *  through {@link send}. Answers the face a document-scope
   *  `registerFont` adds, so a refusal can take it out again. */
  noteFontRegistry(kind: MainToWorkerKind): RegistryFace | null {
    if (kind.kind === "registerFont") {
      const p = kind.payload;
      if ((p.scope ?? "document") !== "document") return null;
      return this.addSessionFace(
        p.family,
        p.style ?? null,
        Uint8Array.from(p.bytes),
      );
    }
    if (kind.kind === "clearFontRegistry") {
      if ((kind.payload?.scope ?? "document") === "document") {
        this.fontRegistry.length = 0;
      }
    }
    return null;
  }

  /** Register a recorded face again (posted, not awaited). */
  repostFace(face: RegistryFace): void {
    this.fontRegistry.push(face);
    this.post({
      kind: "registerFont",
      payload: {
        family: face.family,
        style: face.style,
        bytes: Array.from(face.bytes),
        scope: "document",
      },
    }).then(
      (reply) => {
        if (reply.kind !== "fontRegistered") this.forgetFace(face);
      },
      () => this.forgetFace(face),
    );
  }

  /**
   * Every load that replaces the open document goes through here. The
   * open document's faces are dropped BEFORE the load is posted: the
   * registry is emptied and the session's faces registered again, and the
   * worker answers in order, so the next document never lays out with
   * them. Each of those changes re-lays out the outgoing document's text
   * that names the families, and the worker repaints the pages the replies
   * name. A load that fails leaves the document open, so its faces come
   * back.
   */
  async replacingDocument<T>(
    start: () => Promise<T>,
    loaded: (result: T) => boolean,
  ): Promise<T> {
    const dropped = this.fontRegistry.filter((f) => f.owner !== null);
    if (dropped.length > 0) {
      const keep = this.fontRegistry.filter((f) => f.owner === null);
      this.fontRegistry.length = 0;
      this.post({ kind: "clearFontRegistry", payload: null }).catch(
        () => undefined,
      );
      for (const face of keep) this.repostFace(face);
    }
    const pending = start();
    this.loading = pending;
    try {
      const result = await pending;
      if (!loaded(result)) for (const face of dropped) this.repostFace(face);
      else {
        // The engine's gesture went with the document it held.
        this.liveGestures.clear();
        this.noteGestureSettled();
        // So did its composition: whoever waited for it is woken.
        this.settleComposition();
      }
      return result;
    } catch (err) {
      for (const face of dropped) this.repostFace(face);
      throw err;
    } finally {
      if (this.loading === pending) this.loading = null;
    }
  }

  nextBackendInfoSeq = 1;
  readonly backendInfoPending = new Map<
    number,
    (info: SnapshotBackendInfo | null) => void
  >();

  nextJournalSeq = 1;
  readonly journalPending = new Map<
    number,
    (drain: JournalDrain | null) => void
  >();

  nextVelloSeq = 1;
  readonly velloPending = new Map<number, (bytes: Uint8Array | null) => void>();

  /** `CanvasClient.dispose`. */
  dispose(): void {
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.removeEventListener("error", this.onWorkerError);
    this.worker.removeEventListener("messageerror", this.onMessageError);
    this.worker.terminate();
    this.failAll(new Error("CanvasClient disposed"), true);
  }

  /**
   * Settle everything still waiting: `send` and `loadDocument` callers are
   * rejected; journal, Vello readbacks and backend queries resolve `null`, which is their
   * documented failure value. With `fatal`, later requests reject at once.
   */
  failAll(err: Error, fatal: boolean): void {
    const becameFatal = fatal && !this.fatal;
    if (becameFatal) this.fatal = err;
    const sends = [...this.pending.values()];
    const loads = [...this.loadDocPending.values()];
    const journals = [...this.journalPending.values()];
    const vellos = [...this.velloPending.values()];
    const backendInfos = [...this.backendInfoPending.values()];
    const byteReads = [...this.bytesPending.values()];
    this.bytesPending.clear();
    for (const p of byteReads) p.reject(err);
    this.pending.clear();
    this.loadDocPending.clear();
    this.journalPending.clear();
    this.velloPending.clear();
    this.backendInfoPending.clear();
    for (const p of sends) p.reject(err);
    for (const p of loads) p.reject(err);
    for (const cb of journals) cb(null);
    for (const cb of vellos) cb(null);
    for (const cb of backendInfos) cb(null);
    if (becameFatal)
      for (const l of [...this.fatalListeners]) this.call(l, "fatal", err);
  }

  /** An uncaught error in the worker scope, or the worker script failing to
   *  load. The worker catches every dispatch itself, so reaching here means
   *  it cannot be trusted to answer anything still pending. */
  readonly onWorkerError = (event: ErrorEvent) => {
    this.failAll(
      new Error(`canvas worker failed: ${event.message || "unknown error"}`),
      true,
    );
  };

  /** A reply that could not be deserialised. We cannot tell which request it
   *  answered, so reject what is pending; the worker itself is still alive. */
  readonly onMessageError = () => {
    this.failAll(
      new Error("canvas worker reply could not be deserialised"),
      false,
    );
  };

  /** The worker's lifecycle warnings that mean a request will never be
   *  answered: settle the callers they strand. */
  settleFromWarning(msg: WorkerToMain): void {
    if (msg.kind !== "warning") return;
    const w = msg.payload as { kind?: string; details?: string };
    const details = w.details ?? "";
    switch (w.kind) {
      // The wasm never loaded: nothing will ever answer.
      case "initFailed":
        this.failAll(
          new Error(`canvas engine failed to start: ${details}`),
          true,
        );
        return;
      // Engine and bundle disagree on the wire or on the shared-memory
      // layout. Carrying on would read wrong bytes as camera/selection
      // state, so refuse every request (ADR 031).
      case "protocolMismatch":
        this.failAll(
          new Error(`canvas engine/bundle mismatch: ${details}`),
          true,
        );
        return;
      // A WebAssembly trap (a panic, an out-of-bounds access): the engine
      // instance is in an unknown state and the worker no longer calls
      // it. Nothing will be answered again, so this is fatal: every
      // caller is rejected and the editor says the engine stopped.
      case "engineTrapped":
        this.failAll(new Error(`canvas engine stopped: ${details}`), true);
        return;
      // One request's dispatch threw; the worker reports it with that
      // request's seq. Only that caller is rejected — a binary load
      // included (finding WRK-2: a throwing load used to stay pending,
      // and every later font registration waited on it).
      case "dispatchError":
        if (msg.seq !== null) {
          const p =
            this.pending.get(msg.seq) ??
            this.bytesPending.get(msg.seq) ??
            this.loadDocPending.get(msg.seq);
          if (p) {
            this.pending.delete(msg.seq);
            this.bytesPending.delete(msg.seq);
            this.loadDocPending.delete(msg.seq);
            p.reject(new Error(`canvas worker dispatch failed: ${details}`));
          }
        }
        return;
    }
  }

  readonly onMessage = (event: MessageEvent) => {
    // Side-channel: binary loadDocument reply (skip the JSON envelope
    // because the request payload was binary, see `loadDocument`).
    const raw = event.data as { kind?: string };
    // A script's `paged.data` call, while the worker blocks on its answer.
    if (this.dataBridge?.handle(raw)) return;
    if (raw && raw.kind === "loadDocumentBinaryReply") {
      const r = event.data as { seq: number; replyJson: string };
      const pending = this.loadDocPending.get(r.seq);
      if (!pending) return;
      this.loadDocPending.delete(r.seq);
      try {
        const reply = JSON.parse(r.replyJson) as WorkerToMain;
        if (reply.kind === "documentLoaded") {
          pending.resolve(reply.payload);
        } else if (reply.kind === "loadFailed") {
          const e = reply.payload.error;
          pending.reject(
            new Error(
              `load failed (${e.kind}): ${"message" in e ? e.message : ""}`,
            ),
          );
        } else {
          pending.reject(new Error(`unexpected reply kind: ${reply.kind}`));
        }
      } catch (err) {
        pending.reject(new Error(`malformed reply: ${String(err)}`));
      }
      // Fan out to listeners that care (e.g. the renderer's
      // documentLoaded → refreshLayout side-effect already runs on
      // the worker side; main-thread listeners that want to know
      // can subscribe).
      try {
        const parsed = JSON.parse(r.replyJson) as WorkerToMain;
        this.trackEdits(parsed);
        this.emit(parsed);
      } catch {
        // already handled
      }
      return;
    }
    // Sub-phase D side-channel: vello PNG readback replies bypass
    // the typed JSON envelope (transferable bytes ride directly).
    if (raw && raw.kind === "directBytesReply") {
      const r = event.data as {
        seq: number;
        bytes?: Uint8Array | null;
        asset?: unknown;
      };
      const p = this.bytesPending.get(r.seq);
      if (p) {
        this.bytesPending.delete(r.seq);
        p.resolve("asset" in r ? (r.asset ?? null) : (r.bytes ?? null));
      }
      return;
    }
    if (raw && raw.kind === "snapshotBackendInfoReply") {
      const reply = event.data as SnapshotBackendInfo & { seq: number };
      const cb = this.backendInfoPending.get(reply.seq);
      if (cb) {
        this.backendInfoPending.delete(reply.seq);
        cb({
          requested: reply.requested,
          gpuReady: reply.gpuReady,
          last: reply.last,
        });
      }
      return;
    }
    if (raw && raw.kind === "journalDrainReply") {
      const reply = event.data as JournalDrain & { seq: number };
      const cb = this.journalPending.get(reply.seq);
      if (cb) {
        this.journalPending.delete(reply.seq);
        cb(reply);
      }
      return;
    }
    if (raw && raw.kind === "velloPngReply") {
      const reply = event.data as {
        kind: "velloPngReply";
        seq: number;
        pngBytes: Uint8Array | number[] | null;
      };
      const cb = this.velloPending.get(reply.seq);
      if (cb) {
        this.velloPending.delete(reply.seq);
        // The worker transfers the PNG as a `Uint8Array`; a `number[]`
        // (a worker that predates the transfer) is still read.
        const png = reply.pngBytes;
        cb(png instanceof Uint8Array ? png : png ? Uint8Array.from(png) : null);
      }
      return;
    }
    const msg = event.data as WorkerToMain;
    // v91 (engine ADR 1389) — a composition step of a document no longer
    // open (a load cancelled or replaced, its step late) is dropped.
    if (
      msg.kind === "compositionProgress" &&
      msg.payload.docId &&
      msg.payload.docId !== this.openDocId
    )
      return;
    // Settle callers a lifecycle warning strands; the warning still fans
    // out below (the shell journals it).
    if (msg.kind === "warning") this.settleFromWarning(msg);
    if (msg.seq !== null) {
      // Resolve the matching `send(...)` promise first so the
      // request-reply path stays the lowest-latency one.
      const p = this.pending.get(msg.seq);
      if (p) {
        this.pending.delete(msg.seq);
        p.resolve(msg);
      }
    }
    this.trackEdits(msg);
    if (msg.kind === "compositionProgress" && msg.payload.done) {
      this.settleComposition(msg.payload);
    }
    // Editor ADR 1232 amendment (F-56) — a typed insert's change is held
    // and merged with the keys behind it; another change of the document
    // first lets out what is held, so subscribers see the changes in the
    // order they were made (a read's reply changes nothing and waits for
    // nothing).
    if (msg.seq !== null && this.typingSeqs.delete(msg.seq)) {
      if (msg.kind === "mutationApplied") {
        this.holdTyping(msg);
        return;
      }
    }
    if (CHANGES_THE_DOCUMENT.has(msg.kind)) this.releaseTyping();
    // Fan out to subscribers regardless of seq. Lets multiple parts
    // of the UI react to the same reply (e.g. CanvasApp updates the
    // cache-stats HUD on `mutationApplied` while the original
    // `client.mutate(...)` caller awaits the promise). Without this
    // broadcast, only the awaiter sees the reply.
    this.emit(msg);
  };
}

/** The state of a client made from `CanvasClient.prototype` without its
 *  constructor (a test's typed client over a `send` of its own): every
 *  field unset, as that object's own fields were while the state lived on
 *  it, so what such a client could do it still can. */
export function detachedCore(client: CanvasClient): ClientCore {
  const core = Object.create(ClientCore.prototype) as { client: CanvasClient };
  core.client = client;
  return core as ClientCore;
}
