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
  type ElementGeometryItem,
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
  type StandInsWanted,
  TYPING_SETTLE_MS,
  TYPING_HOLD_MAX_MS,
  type HostObjectsAnswerer,
  type EditScope,
  changesTheDocument,
} from "./api";
import {
  type PendingReply,
  CHANGES_THE_DOCUMENT,
  type RegistryFace,
  sameBytes,
} from "./support";
import { UndoGroupState } from "./undo-group";
import { registerStandIns } from "./fonts";
import type { GestureGeometryNotice } from "./gestures";

/** Messages about the session rather than one document (editor ADR 1250,
 *  decisions 1 and 5): a document's client sends them without `doc`, and
 *  every open document hears their replies. */
const SESSION_KINDS: ReadonlySet<string> = new Set([
  "hello",
  "registerFont",
  "clearFontRegistry",
  "registerColorProfile",
  "setHistoryDepth",
  "setSnapSettings",
  "setViewSettings",
  "setSessionPolicy",
  "requestDocuments",
  "closeDocument",
  "activateDocument",
  "decodeImage",
  "pictureInfo",
]);

/** What an editor's clients share (editor ADR 1250, decision 4): the one
 *  worker, the sequence and the tables of requests awaiting a reply, the
 *  fatal state, the bridges, the session's faces and profiles, and the
 *  open documents' clients ({@link DocumentClient}). A `CanvasClient`'s
 *  constructor makes one; each document's client shares it. */
export class EditorShared {
  worker!: Worker;
  /** The editor's own client's core. */
  root!: ClientCore;
  nextSeq = 1;
  readonly pending = new Map<number, PendingReply>();
  /** Who sent each request awaiting a reply: it hears the reply whatever
   *  document it names. */
  readonly requester = new Map<number, ClientCore>();
  /** The cores of the documents' clients, beside the editor's own. */
  readonly documents = new Set<ClientCore>();
  /** Set once a document's client was made: from then on the editor's own
   *  client names its document too. */
  several = false;
  /** `colorProfileNames` — every profile the worker confirmed. */
  readonly colorProfiles: string[] = [];
  defaultFontProvider?: () => Promise<Uint8Array | undefined>;
  defaultFontFaces?: () => Promise<readonly DefaultFontFace[]>;
  standInFace?: CanvasClientOptions["standInFace"];
  /** While stand-in faces asked for are on their way: settles once each is
   *  registered, or could not be had. */
  standIns: Promise<void> | null = null;
  fatal: Error | null = null;
  /** The worker answered something other than a warning: its engine ran. */
  answered = false;
  /** How many messages came from the worker (`engineAnswers`). */
  answers = 0;
  readonly fatalListeners = new Set<(error: Error) => void>();
  hostObjects: HostObjectsAnswerer | null = null;
  /** Awaited before a PDF export begins (`setBeforePdfExport`). */
  beforePdfExport: ((client: CanvasClient) => Promise<void>) | null = null;
  dataBridge: DataBridgeHost | null = null;
  /** The engine's session font registry as the clients filled it. */
  readonly fontRegistry: RegistryFace[] = [];
  readonly loadDocPending = new Map<
    number,
    { resolve: (h: DocumentHandle) => void; reject: (e: Error) => void }
  >();
  readonly bytesPending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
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
}

/** The state behind a `CanvasClient` and the plumbing that moves its
 *  messages: the worker, the tables of requests awaiting a reply, the
 *  subscribers, and the bookkeeping the methods share. A document's client
 *  ({@link DocumentClient}) has a core of its own over the editor's
 *  {@link EditorShared}. */
export class ClientCore {
  /** What this core shares with the editor's other clients. */
  shared!: EditorShared;
  /** A document's client: it names its document on every request, and
   *  hears only that document's replies and notices. */
  document = false;
  /** Set once this document's client closed its document: its requests
   *  were rejected with it, and later ones reject at once. */
  closed: Error | null = null;
  get worker(): Worker {
    return this.shared.worker;
  }
  /** The selection last posted (`setSelection`); `documentStats` posts it
   *  again. A new document starts with none. */
  lastSelection: ContentSelection | null = null;
  get colorProfiles(): string[] {
    return this.shared.colorProfiles;
  }
  get nextSeq(): number {
    return this.shared.nextSeq;
  }
  set nextSeq(seq: number) {
    this.shared.nextSeq = seq;
  }
  get pending(): Map<number, PendingReply> {
    return this.shared.pending;
  }
  readonly listeners = new Set<(msg: WorkerToMain) => void>();
  /** C-6 — the tile-fill subscribers (see {@link onResourceTilesNeeded}).
   *  Kept apart from {@link listeners} because the engine delivers the
   *  miss list on the CLAIM/SUBMIT ACK, not as an unsolicited event. */
  readonly tilesNeededListeners = new Set<
    (need: ResourceTilesNeededWire) => void
  >();
  /** See {@link CanvasClientOptions.defaultFontProvider}. */
  get defaultFontProvider() {
    return this.shared.defaultFontProvider;
  }
  /** See {@link CanvasClientOptions.defaultFontFaces}. */
  get defaultFontFaces() {
    return this.shared.defaultFontFaces;
  }
  /** See {@link setActivePage}. Host-supplied, never engine-derived. */
  activePageHint: string | null = null;
  /** Set once the worker can no longer answer (boot failed, protocol or SAB
   *  layout mismatch, worker error, disposed). Every pending request was
   *  rejected with it, and every later request rejects with it at once. */
  get fatal(): Error | null {
    return this.shared.fatal;
  }
  set fatal(err: Error | null) {
    this.shared.fatal = err;
  }
  /** ADR 323 — answers a suspended script's `plugin:` calls. */
  get hostObjects(): HostObjectsAnswerer | null {
    return this.shared.hostObjects;
  }
  set hostObjects(answer: HostObjectsAnswerer | null) {
    this.shared.hostObjects = answer;
  }
  /** Engine ADR 1014, amendment 2 — answers a script's `paged.data.*`. */
  get dataBridge(): DataBridgeHost | null {
    return this.shared.dataBridge;
  }
  set dataBridge(bridge: DataBridgeHost | null) {
    this.shared.dataBridge = bridge;
  }
  /** See {@link markSaved}: replies that may have changed the document,
   *  counted, and the count at the last save (`null`: never saved since
   *  the load). */
  editCount = 0;
  savedAtEdit: number | null = null;
  /** Whether that save wrote the document somewhere (it named a mark). */
  written = false;
  /** `editCount` when the open document landed. */
  openedAtEdit = 0;
  readonly savedListeners = new Set<() => void>();
  /** See {@link onFatal}. */
  get fatalListeners(): Set<(error: Error) => void> {
    return this.shared.fatalListeners;
  }
  /** The engine's session font registry (its faces of document scope) as
   *  the editor's clients filled it, in order: a face asked for again is
   *  not sent twice. A document's own faces are the engine's to keep
   *  (engine ADR 1396; {@link registerDocumentFont}). */
  get fontRegistry(): RegistryFace[] {
    return this.shared.fontRegistry;
  }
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
  /** Who hears where a running gesture's targets lie. */
  readonly gestureGeometryListeners = new Set<
    (items: readonly ElementGeometryItem[]) => void
  >();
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
    /** The editor's options, or the shared state of the editor whose
     *  document this core's client is. */
    options: CanvasClientOptions | EditorShared,
  ) {
    if (options instanceof EditorShared) {
      this.shared = options;
      this.document = true;
      options.documents.add(this);
      options.several = true;
      return;
    }
    this.shared = new EditorShared();
    this.shared.root = this;
    this.shared.defaultFontProvider = options.defaultFontProvider;
    this.shared.defaultFontFaces = options.defaultFontFaces;
    this.shared.standInFace = options.standInFace;
    if (options.workerFactory) {
      this.shared.worker = options.workerFactory();
    } else if (options.workerUrl) {
      this.shared.worker = new Worker(options.workerUrl, { type: "module" });
    } else {
      throw new Error(
        "CanvasClient: provide workerFactory (preferred, Vite `?worker`) or workerUrl.",
      );
    }
    this.worker.addEventListener("message", this.onMessage);
    this.worker.addEventListener("error", this.onWorkerError);
    this.worker.addEventListener("messageerror", this.onMessageError);
  }

  /**
   * The document a request of `kind` names (editor ADR 1250, decision 2):
   * a document's client names its own; the editor's client names the one
   * it opened once a document's client was made, and none before (the
   * active one). A session message names none.
   */
  address(kind: string): string | undefined {
    if (SESSION_KINDS.has(kind) || this.openDocId === null) return undefined;
    return this.document || this.shared.several ? this.openDocId : undefined;
  }

  /** A document's client with no document yet opens one beside the open
   *  ones; any other load replaces the document it names. */
  get opensBeside(): boolean {
    return this.document && this.openDocId === null;
  }

  /** Why a request cannot be sent now, if it cannot. */
  refused(): Error | null {
    return this.fatal ?? this.closed;
  }

  /** Record `seq` as this core's request. */
  claim(seq: number): void {
    this.shared.requester?.set(seq, this);
  }

  /** Post one message on the JSON channel. Synchronous up to the post, so
   *  messages reach the worker in call order (and it answers in order). */
  post(
    kind: MainToWorkerKind,
    options: { typing?: boolean; doc?: string } = {},
  ): Promise<WorkerToMain> {
    const refused = this.refused();
    if (refused) return Promise.reject(refused);
    const seq = this.nextSeq++;
    if (options.typing) this.typingSeqs.add(seq);
    const doc = options.doc ?? this.address(kind.kind);
    // A document's client with no document yet opens one beside the others.
    const sent =
      (kind.kind === "loadDocument" || kind.kind === "newBlankDocument") &&
      this.opensBeside
        ? { ...kind, payload: { ...kind.payload, open: "add" as const } }
        : kind;
    const envelope = {
      seq,
      protocol: PROTOCOL_VERSION,
      ...(doc ? { doc } : {}),
      ...sent,
    } as MainToWorker;
    const promise = new Promise<WorkerToMain>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
    });
    this.claim(seq);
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

  /** See `CanvasClient.markSaved`. */
  markSaved(mark?: number): void {
    // A mark of the document before this one says nothing about it.
    if (mark !== undefined && mark < this.openedAtEdit) return;
    this.savedAtEdit = mark ?? this.editCount;
    this.written ||= mark !== undefined;
    for (const l of this.savedListeners) this.call(l, "saved");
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
   *  every page the held keys changed (the last reply's step and stats)
   *  and marked `typed`, the one thing the worker's replies do not say. */
  releaseTyping(): void {
    const held = this.heldTyping;
    if (!held) return;
    this.heldTyping = null;
    clearTimeout(held.timer);
    const merged = {
      ...held.msg,
      payload: {
        ...held.msg.payload,
        pageIds: [...held.pageIds],
        typed: true,
      },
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

  get loadDocPending(): EditorShared["loadDocPending"] {
    return this.shared.loadDocPending;
  }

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
        this.written = false;
        this.openedAtEdit = this.editCount;
        this.lastSelection = null;
        this.openDocId = msg.payload.docId;
        this.revision = {
          docId: msg.payload.docId,
          revision: msg.payload.revision ?? 0,
        };
        return;
      case "undoApplied":
      case "redoApplied":
      case "gestureCommitted":
        this.editCount += 1;
        this.noteRevision(msg.payload.docId, msg.payload.revision);
        return;
      case "mutationApplied":
      case "scriptResult":
        // A script that only read (a check), or an operation with nothing to
        // do, leaves a saved document saved.
        if (changesTheDocument(msg)) this.editCount += 1;
        this.noteRevision(msg.payload.docId, msg.payload.revision);
        return;
      case "pagedPartWritten":
      case "pagedPartDeleted":
        this.editCount += 1;
        return;
      case "documentClosed":
      case "loadCancelled":
        // v91 (engine ADR 1389) — the composing document was closed; v93
        // (engine ADR 1396) — or any document, by its close.
        if (
          msg.kind === "documentClosed"
            ? msg.payload.doc === this.openDocId
            : msg.payload.cancelled && msg.payload.docId === this.openDocId
        ) {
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
    const refused = this.refused();
    if (refused) return Promise.reject(refused);
    const seq = this.nextSeq++;
    const promise = new Promise<WorkerToMain>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
    });
    this.claim(seq);
    const doc = "doc" in msg ? msg["doc"] : (this.address(msg.op) ?? null);
    this.worker.postMessage({ kind: "direct", seq, ...msg, doc }, transfer);
    return promise;
  }

  /** v66 — a byte READ on the binary doors (`directBytesReply`). */
  postDirectBytes<T>(
    msg: Record<string, unknown> & { op: string },
  ): Promise<T> {
    const refused = this.refused();
    if (refused) return Promise.reject(refused);
    const seq = this.nextSeq++;
    const promise = new Promise<T>((resolve, reject) => {
      this.bytesPending.set(seq, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
    });
    this.claim(seq);
    const doc = this.address(msg.op) ?? null;
    this.worker.postMessage({ kind: "direct", seq, ...msg, doc });
    return promise;
  }

  get bytesPending(): EditorShared["bytesPending"] {
    return this.shared.bytesPending;
  }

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
        f.family === family && f.style === style && sameBytes(f.bytes, bytes),
    );
    if (held) return null;
    const face: RegistryFace = {
      family,
      style,
      bytes: bytes.slice(),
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

  /**
   * Every load that replaces the open document goes through here. The
   * engine drops the open document's own faces with it (engine ADR 1396):
   * the next document lays out with the session's faces only. A load that
   * fails leaves the document open, faces and all.
   */
  async replacingDocument<T>(
    start: () => Promise<T>,
    loaded: (result: T) => boolean,
  ): Promise<T> {
    const pending = start();
    this.loading = pending;
    try {
      const result = await pending;
      if (loaded(result)) {
        // The engine's gesture went with the document it held.
        this.liveGestures.clear();
        this.noteGestureSettled();
        // So did its composition: whoever waited for it is woken.
        this.settleComposition();
      }
      return result;
    } finally {
      if (this.loading === pending) this.loading = null;
    }
  }

  get nextBackendInfoSeq(): number {
    return this.shared.nextBackendInfoSeq;
  }
  set nextBackendInfoSeq(seq: number) {
    this.shared.nextBackendInfoSeq = seq;
  }
  get backendInfoPending(): EditorShared["backendInfoPending"] {
    return this.shared.backendInfoPending;
  }
  get nextJournalSeq(): number {
    return this.shared.nextJournalSeq;
  }
  set nextJournalSeq(seq: number) {
    this.shared.nextJournalSeq = seq;
  }
  get journalPending(): EditorShared["journalPending"] {
    return this.shared.journalPending;
  }
  get nextVelloSeq(): number {
    return this.shared.nextVelloSeq;
  }
  set nextVelloSeq(seq: number) {
    this.shared.nextVelloSeq = seq;
  }
  get velloPending(): EditorShared["velloPending"] {
    return this.shared.velloPending;
  }

  /** `CanvasClient.dispose`. A document's client lets its document go
   *  ({@link forget}); the editor's ends the worker. */
  dispose(): void {
    if (this.document) {
      this.forget(new Error("DocumentClient disposed"));
      return;
    }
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
    this.shared.requester?.clear();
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
        this.shared.answered = false;
        this.failAll(
          new Error(`canvas engine failed to start: ${details}`),
          true,
        );
        return;
      // Engine and bundle disagree on the wire or on the shared-memory
      // layout. Carrying on would read wrong bytes as camera/selection
      // state, so refuse every request (ADR 031).
      case "protocolMismatch":
        this.shared.answered = false;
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
    this.shared.answers += 1;
    if (raw?.kind && raw.kind !== "warning") this.shared.answered = true;
    // A script's `paged.data` call, while the worker blocks on its answer.
    if (this.dataBridge?.handle(raw)) return;
    if (raw && raw.kind === "loadDocumentBinaryReply") {
      const r = event.data as { seq: number; replyJson: string };
      const pending = this.loadDocPending.get(r.seq);
      const requester = this.shared.requester.get(r.seq);
      this.shared.requester.delete(r.seq);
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
        this.route(JSON.parse(r.replyJson) as WorkerToMain, requester);
      } catch {
        // already handled
      }
      return;
    }
    if (raw && raw.kind === "standInsWanted") {
      registerStandIns(this.shared, (event.data as StandInsWanted).faces);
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
      this.shared.requester.delete(r.seq);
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
    if (raw && raw.kind === "gestureGeometry") {
      const { handle, items } = event.data as GestureGeometryNotice;
      for (const core of [this, ...this.shared.documents])
        if (core.liveGestures.has(handle))
          for (const l of core.gestureGeometryListeners)
            core.call(l, raw.kind, items);
      return;
    }
    const msg = event.data as WorkerToMain;
    // Settle callers a lifecycle warning strands; the warning still fans
    // out below (the shell journals it).
    if (msg.kind === "warning") this.settleFromWarning(msg);
    let requester: ClientCore | undefined;
    if (msg.seq !== null) {
      requester = this.shared.requester.get(msg.seq);
      this.shared.requester.delete(msg.seq);
      // Resolve the matching `send(...)` promise first so the
      // request-reply path stays the lowest-latency one.
      const p = this.pending.get(msg.seq);
      if (p) {
        this.pending.delete(msg.seq);
        p.resolve(msg);
      }
    }
    this.route(msg, requester);
  };

  /**
   * Editor ADR 1250, decision 2 — hand `msg` to the clients that hear it:
   * the one that asked, and every client of the document it names (all of
   * them when it names none: a session message). Until a document's client
   * is made the editor's hears everything, as it always has.
   */
  route(msg: WorkerToMain, requester: ClientCore | undefined): void {
    const doc = msg.doc ?? null;
    const alone = !this.shared.several;
    for (const core of [this, ...(this.shared.documents ?? [])]) {
      if (core === requester || doc === null || core.openDocId === doc)
        core.hear(msg);
      else if (core === this && alone) core.hear(msg);
    }
  }

  /** What one client does with a message it hears. */
  hear(heard: WorkerToMain): void {
    const msg = ownRelayout(heard, this.openDocId);
    // v91 (engine ADR 1389) — a composition step of a document no longer
    // open (a load cancelled or replaced, its step late) is dropped.
    if (
      msg.kind === "compositionProgress" &&
      msg.payload.docId &&
      msg.payload.docId !== this.openDocId
    )
      return;
    const closes =
      msg.kind === "documentClosed" && msg.payload.doc === this.openDocId;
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
    // Its document closed elsewhere: this document's client is done.
    if (closes && this.document) this.forget(documentClosed(msg.payload.doc));
  }

  /** This document's client is done (its document closed): its requests
   *  in flight are rejected with `err`, and nothing reaches it again, a
   *  late answer included (editor ADR 1250, decision 3). */
  forget(err: Error): void {
    if (this.closed) return;
    this.closed = err;
    this.releaseTyping();
    this.shared.documents.delete(this);
    for (const [seq, core] of this.shared.requester) {
      if (core !== this) continue;
      this.shared.requester.delete(seq);
      const p =
        this.pending.get(seq) ??
        this.bytesPending.get(seq) ??
        this.loadDocPending.get(seq);
      this.pending.delete(seq);
      this.bytesPending.delete(seq);
      this.loadDocPending.delete(seq);
      p?.reject(err);
    }
    this.liveGestures.clear();
    this.noteGestureSettled();
    this.settleComposition(null);
    this.openDocId = null;
    this.revision = null;
  }
}

/** The error a closed document's requests reject with. */
export function documentClosed(doc: string | null): Error {
  return new Error(`document ${doc ?? "(none)"} was closed`);
}

/**
 * A session face's reply re-lays out every open document, and names each
 * one's pages in `documents` (engine ADR 1396). A document's client hears
 * its own pages there, or none; the top-level fields are the active
 * document's.
 */
function ownRelayout(msg: WorkerToMain, docId: string | null): WorkerToMain {
  if (msg.kind !== "fontRegistered" && msg.kind !== "fontRegistryCleared")
    return msg;
  const documents = msg.payload.documents ?? [];
  if (msg.doc || docId === null || documents.length === 0) return msg;
  const mine = documents.find((d) => d.docId === docId);
  return {
    ...msg,
    payload: {
      ...msg.payload,
      pageIds: mine?.pageIds ?? [],
      pageStructureChanged: mine?.pageStructureChanged ?? false,
      pageSizesPt: mine?.pageSizesPt ?? null,
      pageOriginsPt: mine?.pageOriginsPt ?? null,
    },
  } as WorkerToMain;
}

/** The state of a client made from `CanvasClient.prototype` without its
 *  constructor (a test's typed client over a `send` of its own): every
 *  field unset, as that object's own fields were while the state lived on
 *  it, so what such a client could do it still can. */
export function detachedCore(client: CanvasClient): ClientCore {
  const core = Object.create(ClientCore.prototype) as {
    client: CanvasClient;
    shared: EditorShared;
  };
  core.client = client;
  core.shared = Object.create(EditorShared.prototype) as EditorShared;
  return core as ClientCore;
}
