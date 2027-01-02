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

// File-loading orchestration extracted from CanvasApp.tsx — the
// `onFile` flow that turns a dropped file into (a) loaded
// document handle, (b) per-page snapshots, (c) Tier 3 resolution.
//
// The loader takes the canvas client + the document/loading
// callbacks (typically the setters from DocumentContext). It does
// NOT depend on React; pass it the setters and it dispatches.

import { t } from "@paged-media/strings";
import { FEEDBACK_ACTIONS, LOAD } from "./messages";
import { operationFeedbackOf } from "./operation-feedback";
import type { CanvasClient } from "@paged-media/client";
import type {
  DocumentHandle,
  LossEntry,
  PageId,
  PageSetup,
} from "@paged-media/client";

import type { DocumentEntry } from "@paged-media/repository";

import type { LoadingState } from "./document-context";
import {
  createEmitter,
  documentScoped,
  documentScopeOf,
  scoped,
  type EditorScope,
} from "./editor-scope";
import { declareDocumentSource, sourceOfFile } from "./document-source";
import { commitOpenedFile } from "./open-file-handle";
import {
  rememberOpenedFile,
  setCurrentLibraryDocument,
} from "./library-document";

const SNAPSHOT_WIDTH_PX = 256;

/** What a document load could not carry: the file's name and the
 *  engine's loss entries (protocol 80). */
export interface DocumentLoadLosses {
  name: string;
  losses: readonly LossEntry[];
  /** The document that was opened (editor ADR 1250). */
  scope: EditorScope;
}

const LOAD_LOSSES = scoped("documentLoadLosses", () =>
  createEmitter<DocumentLoadLosses>(),
);

/** Hear every landed load's losses in `scope`; returns the unsubscribe. */
export function onDocumentLoadLosses(
  scope: EditorScope,
  listener: (loaded: DocumentLoadLosses) => void,
): () => void {
  return scope.get(LOAD_LOSSES).subscribe(listener);
}

/** The Problems entry of a failed open of `name`. */
export function openFailureKey(name: string): string {
  return `paged.open|${name}`;
}

/** The Problems entry of a File ▸ New that failed. */
const NEW_FAILURE_KEY = "paged.open|new";

export interface DocumentLoaderCallbacks {
  setHandle: (h: DocumentHandle | null) => void;
  setLoading: (l: LoadingState | null) => void;
  setStatus: (s: string) => void;
  setSnapshotsReady: (ready: boolean) => void;
  addSnapshot: (pageId: PageId, objectUrl: string) => void;
  resetForNewDocument: () => void;
  pushWarning: (w: string) => void;
  /** U14 — receives the loaded file's display name (extension
   * stripped) so the doc title bar / Save-As basename can fall back
   * to it when the document meta carries no `documentName`. Optional:
   * callers that don't surface a title may omit it. */
  setSourceName?: (name: string | null) => void;
  /** ADR 180 — the file is a projection of this library document (opened
   *  from the library), so it is not imported again. Absent: the file is
   *  new to the library and becomes a document in it. */
  libraryDocument?: DocumentEntry;
  /** False: the file is not taken into the library on open (a document
   *  restored from the recovery journal is no file the user opened; its
   *  first save makes it a library document, editor ADR 1204). */
  remember?: boolean;
  /** The document it opens as (editor ADR 1250): its library document, its
   *  file, its newest load; and, through it, the editor's identity store. */
  scope: EditorScope;
}

/** The newest load (open or New) of a document. Every step after an await
 *  checks it, so a load another one superseded stops where it is: its
 *  handle, its page thumbnails, its "loaded N pages" status and its ready
 *  flag never land on the document that replaced it (SH-105, ADR 248). One
 *  per open document (editor ADR 1250): a load beside it supersedes none. */
const LOADS = documentScoped("documentLoads", () => ({
  newest: 0,
  /** The running load's cancel, while its composition runs (09.02). */
  cancel: null as (() => Promise<boolean>) | null,
}));

/** Every load this editor began, in whichever document. */
const BEGUN = scoped("documentLoadsBegun", () => ({ count: 0 }));

function beginLoad(scope: EditorScope): number {
  scope.get(BEGUN).count += 1;
  return ++scope.get(LOADS).newest;
}

/**
 * How many loads (an open, File ▸ New) this editor has begun. A caller that
 * decides to open a document on its own (the start reopening the document
 * open last) reads it before and after its awaits: a higher count says
 * something else began to open a document meanwhile, and that one stays.
 * The document handle cannot say it: it is set when a load lands, not when
 * it begins.
 */
export function documentLoadsBegun(scope: EditorScope): number {
  return scope.get(BEGUN).count;
}

/**
 * Cancel the load whose composition is running (study 09.02): the engine
 * stops it and closes the document (`cancelLoad`, v91), and the editor
 * forgets it — its handle, its pages' pictures, its name and its loading
 * state, its font alerts with it. True when a load was cancelled; false
 * when none could be (nothing composing, or the engine had finished).
 * A step of the cancelled load that arrives late changes nothing: the
 * client drops a step of a document no longer open, and the loader one
 * of a document it did not open.
 */
export function cancelDocumentLoad(scope: EditorScope): Promise<boolean> {
  const cancel = scope.get(LOADS).cancel;
  return cancel ? cancel() : Promise.resolve(false);
}

/** The document the newest file load opened, and whether anything edited it
 *  while the load's tail ran (editor ADR 1203, amendment 2). */
const OPENED = documentScoped("documentOpened", () => ({
  docId: null as string | null,
  editedWhileLoading: false,
}));

/**
 * Did the user edit the document `docId` while its load was still running?
 *
 * The canvas is editable from the load's geometry stage (editor ADR 1208),
 * while the tail — the other pages composed and pictured — runs on, and an
 * open is not over until the tail is. An open that marks the file it opened
 * as saved (an importer's, UX audit F-08) must not mark an edit made in that
 * time as saved with it: the document is the user's edited copy, not the
 * file. Answers false for a document this editor's loader did not open.
 */
export function editedWhileLoading(
  scope: EditorScope,
  docId: string | null,
): boolean {
  const opened = scope.get(OPENED);
  return docId !== null && opened.docId === docId && opened.editedWhileLoading;
}

/**
 * Drives the load → snapshot → ready sequence for one IDML file.
 *
 * Order matters here: each step must complete before the next. The
 * worker is single-threaded; parallel requests would only queue.
 * Snapshot progress lands in the UI page-by-page (the navigator
 * shows the snapshot as soon as it lands), so the loop is
 * deliberately not Promise.all.
 *
 * Errors at the load step abort; per-page snapshot errors are
 * pushed as warnings and the loop continues — a missing snapshot
 * shouldn't block the rest of the document.
 */
export async function loadDocumentFile(
  client: CanvasClient,
  file: File,
  cb: DocumentLoaderCallbacks,
): Promise<void> {
  const loads = cb.scope.get(LOADS);
  const load = beginLoad(cb.scope);
  cb.setStatus(`loading ${file.name} (${file.size.toLocaleString()} bytes)…`);
  // UXI-PRF-003 — the stages of the load, each set when it is reached.
  const loading: LoadingState = { name: file.name, bytes: file.size };
  cb.setLoading({ ...loading, stage: "recognized" });

  let forLibrary: Uint8Array | "document" | null = null;
  let handle: DocumentHandle;
  try {
    // Inside the try: a file that was moved, is not downloaded yet or is
    // not permitted fails here, and that is a failed open like any other.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fontBytes = await fetchDefaultFont();
    if (!fontBytes) warnDefaultFontUnavailable(cb);
    // loadDocument TRANSFERS the buffer to the worker; the library keeps a
    // copy. Of a picture it keeps the document made for it.
    if (!cb.libraryDocument && cb.remember !== false)
      forLibrary = isPackage(bytes) ? bytes.slice() : "document";
    // v84 (engine ADR 1314) — the first page is composed first; the
    // worker composes the rest after it, the pages in view first.
    handle = await client.loadDocument(bytes, fontBytes, undefined, {
      firstPages: [0],
    });
  } catch (err) {
    if (load !== loads.newest) return;
    cb.setLoading(null);
    // UXI-FIL-001 — the open document stays as it was (the engine keeps
    // it; nothing here was reset), and the failure is said where it is
    // seen, not only in the status line's tooltip (UX audit F-02).
    const lost = unreadable(err);
    cb.pushWarning(
      t(lost ? LOAD.unreadable : LOAD.openFailed, { name: file.name }),
    );
    // ...and listed in Problems until that file opens or the entry is
    // dismissed (editor ADR "Operation feedback"; F-02).
    operationFeedbackOf(cb.scope).report({
      action: t(FEEDBACK_ACTIONS.open, { name: file.name }),
      outcome: "recoverable-failure",
      reason: t(
        lost ? FEEDBACK_ACTIONS.unreadableReason : FEEDBACK_ACTIONS.openReason,
      ),
      document: "unchanged",
      detail: String(err),
      key: openFailureKey(file.name),
      source: "paged.open",
      channel: "problem",
    });
    cb.setStatus(`load failed: ${String(err)}`);
    return;
  }
  if (load !== loads.newest) return;
  operationFeedbackOf(cb.scope).resolve(openFailureKey(file.name));
  // Protocol 80 (engine ADR 1305): what the opened file does not carry, for
  // the compatibility report (editor ADR 1222); an empty list says the
  // document opened whole.
  cb.scope.get(LOAD_LOSSES).emit({
    name: file.name,
    losses: handle.losses ?? [],
    scope: documentScopeOf(cb.scope),
  });
  // Only a load that landed replaces what the editor shows: its pages'
  // pictures and its name.
  cb.resetForNewDocument();
  // U14 — the file's name (extension stripped) is the document's
  // fallback display identity when its meta has no documentName.
  cb.setSourceName?.(nameOfFile(file.name));

  if (cb.libraryDocument)
    setCurrentLibraryDocument(cb.scope, cb.libraryDocument);
  else if (forLibrary)
    rememberOpenedFile(
      cb.scope,
      forLibrary === "document" ? client.exportPaged() : forLibrary,
      file.name,
    );
  else setCurrentLibraryDocument(cb.scope, null);
  // Editor ADR 264 — the source this document came from, which a grant
  // remembered for it is keyed by: the library document it is, the file
  // handle the picker attached to `file`, else nothing (transient).
  declareDocumentSource(
    cb.scope,
    handle.docId,
    cb.libraryDocument
      ? { kind: "library", documentId: cb.libraryDocument.id }
      : sourceOfFile(file),
  );
  // ...and the file its saves go to (Direct Layout R01, editor ADR 1248):
  // the handle the picker handed over with `file`, else none. Only here,
  // once the load landed: a cancelled, failed or superseded load leaves
  // the open document's destination as it was.
  commitOpenedFile(cb.scope, {
    file,
    library: cb.libraryDocument !== undefined,
  });
  // v84 (engine ADR 1314) — a small document's composition can be final
  // before this line; the handle then says so.
  if (handle.provisional === true) handle = client.composedHandle(handle);
  // v91 — the faces the document lacks, counted for the bar (09.02).
  loading.fontAlerts = handle.fontAlerts?.length ?? 0;
  cb.setHandle(handle);
  cb.setLoading({
    ...loading,
    stage: "geometry",
    pageCount: handle.pageCount,
    ...provisionalOf(handle),
  });
  cb.setStatus(
    `loaded ${handle.pageCount} page${handle.pageCount === 1 ? "" : "s"}; snapshotting…`,
  );
  const opened = cb.scope.get(OPENED);
  opened.docId = handle.docId;
  opened.editedWhileLoading = false;
  await snapshotAllPages(client, handle, cb, load, loading);
  if (load !== loads.newest) return;
  // The engine's flag counts the edits since the load (its undo log), and no
  // save has been marked since it landed, so it says whether the user edited
  // while the tail ran. A document that cannot say is taken as edited: the
  // flag errs on the side of asking.
  opened.editedWhileLoading = await engineReportsEdited(client);
}

/** Whether a file is a package (`.paged`, IDML), which the library reads
 *  itself: a Zip archive. */
function isPackage(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/** What a document opened from the file `fileName` is called: the file's
 *  name without its type. */
export function nameOfFile(fileName: string): string | null {
  return fileName.replace(/\.[^.]+$/, "") || null;
}

/** Did the platform refuse to hand over the file's bytes (it was moved, not
 *  permitted, or changed on disk since it was chosen)? */
function unreadable(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === "NotReadableError" ||
      err.name === "NotFoundError" ||
      err.name === "NotAllowedError")
  );
}

/** The engine's own dirty flag; true when it cannot answer. */
async function engineReportsEdited(client: CanvasClient): Promise<boolean> {
  try {
    return (await client.documentMeta()).dirty;
  } catch {
    return true;
  }
}

/** v84 (engine ADR 1314) — the loading state's provisional fields of a
 *  handle: nothing for a document composed whole. */
function provisionalOf(
  handle: DocumentHandle,
): Pick<LoadingState, "provisional" | "composedPageIds"> {
  return handle.provisional
    ? { provisional: true, composedPageIds: handle.composedPages ?? [] }
    : {};
}

/** v84 (engine ADR 1314) — wait until a provisional document's composition
 *  is final, each step reported in the loading state (the pages composed,
 *  in real counts). The handle as the composition left it, or null when
 *  another load replaced the document meanwhile. The shell's own handle
 *  turns final with the last step (PagedShell). */
async function composeWhole(
  client: CanvasClient,
  handle: DocumentHandle,
  cb: DocumentLoaderCallbacks,
  load: number,
  loading: LoadingState,
): Promise<DocumentHandle | null> {
  const loads = cb.scope.get(LOADS);
  const composed = new Set<PageId>(handle.composedPages ?? []);
  let ready = composed.size;
  const report = (pagesReady: number) => {
    ready = pagesReady;
    cb.setLoading({
      ...loading,
      stage: "refining",
      pageCount: handle.pageIds.length,
      pagesReady,
      provisional: true,
      composedPageIds: [...composed],
      cancellable: loads.cancel === cancel,
    });
  };
  // While the composition runs, the load can be cancelled (09.02). The
  // engine's reply wakes the wait below before the cancel's own reply is
  // handled, so the wait asks how a cancel in flight ended.
  let cancelling: Promise<boolean> | null = null;
  const cancel = (): Promise<boolean> => {
    if (load !== loads.newest) return Promise.resolve(false);
    cancelling ??= (async () => {
      const reply = await client.cancelLoad().catch(() => null);
      if (!reply?.cancelled || load !== loads.newest) return false;
      // This load's steps stop where they are (each checks `newest`).
      loads.newest++;
      loads.cancel = null;
      cb.resetForNewDocument();
      cb.setHandle(null);
      cb.setSourceName?.(null);
      setCurrentLibraryDocument(cb.scope, null);
      cb.setLoading(null);
      cb.setStatus(`open of ${loading.name} cancelled`);
      return true;
    })();
    return cancelling;
  };
  const off = client.subscribe((msg) => {
    if (msg.kind !== "compositionProgress" || msg.payload.done) return;
    if (load !== loads.newest) return;
    // A step of another document (one cancelled or replaced, late) is
    // not this load's.
    if (msg.payload.docId && msg.payload.docId !== handle.docId) return;
    if (msg.payload.fontAlerts)
      loading.fontAlerts = msg.payload.fontAlerts.length;
    for (const id of msg.payload.pageIds) composed.add(id);
    report(msg.payload.composed);
  });
  try {
    if (client.isProvisional()) {
      loads.cancel = cancel;
      report(ready);
    }
    await client.whenComposed();
    if (cancelling) await cancelling;
  } finally {
    off();
    if (loads.cancel === cancel) loads.cancel = null;
  }
  if (load !== loads.newest) return null;
  return client.composedHandle(handle);
}

/** Size of a new blank document in points, [width, height]. */
export interface BlankDocumentOptions {
  widthPt: number;
  heightPt: number;
  /** Engine ADR 1307 — how many pages the engine makes (default one). */
  pages?: number;
  /** Engine ADR 1307 — facing spreads: page 1 a right-hand page, then
   *  left/right pairs. */
  facingPages?: boolean;
  /** Engine ADR 1529 — every page's margins, columns, bleed and slug. */
  setup?: PageSetup;
}

/**
 * File ▸ New — create an empty single-page document and run the same
 * post-load orchestration as {@link loadDocumentFile} (reset, snapshot,
 * ready). The blank package is minted by the engine
 * ([`CanvasClient.newBlankDocument`]); the editor only orchestrates the
 * surrounding UI state, exactly like opening a file. Resolves to the new
 * document's handle, or null when the engine refused or a later load took
 * over.
 */
export async function createBlankDocument(
  client: CanvasClient,
  opts: BlankDocumentOptions,
  cb: DocumentLoaderCallbacks,
): Promise<DocumentHandle | null> {
  const loads = cb.scope.get(LOADS);
  const load = beginLoad(cb.scope);
  cb.setStatus("creating new document…");
  const loading: LoadingState = { name: "", bytes: 0 };
  cb.setLoading({ ...loading, stage: "recognized" });

  const fontBytes = await fetchDefaultFont();
  if (!fontBytes) warnDefaultFontUnavailable(cb);

  let handle: DocumentHandle;
  try {
    handle = await client.newBlankDocument(
      opts.widthPt,
      opts.heightPt,
      fontBytes,
      {
        pages: opts.pages,
        facingPages: opts.facingPages,
        setup: opts.setup,
      },
    );
  } catch (err) {
    if (load !== loads.newest) return null;
    // As a failed open: the open document stays as it was, and the failure
    // is said where it is seen and kept in Problems.
    cb.setLoading(null);
    cb.pushWarning(t(LOAD.newFailed));
    operationFeedbackOf(cb.scope).report({
      action: t(FEEDBACK_ACTIONS.createDocument),
      outcome: "recoverable-failure",
      document: "unchanged",
      detail: String(err),
      key: NEW_FAILURE_KEY,
      source: "paged.open",
      channel: "problem",
    });
    cb.setStatus(`new document failed: ${String(err)}`);
    return null;
  }
  if (load !== loads.newest) return null;
  operationFeedbackOf(cb.scope).resolve(NEW_FAILURE_KEY);
  // Only a document that was made replaces what the editor shows.
  cb.resetForNewDocument();
  // U14 — a blank document has no source file; the title bar's
  // "Untitled document" fallback is the honest name.
  cb.setSourceName?.(null);
  // A blank document is no library document until its first save.
  setCurrentLibraryDocument(cb.scope, null);

  declareDocumentSource(cb.scope, handle.docId, { kind: "transient" });
  // A blank document is not the file the last one came from: it saves to
  // no file until it is given one.
  commitOpenedFile(cb.scope, { file: null });
  cb.setHandle(handle);
  cb.setLoading({ ...loading, stage: "geometry", pageCount: handle.pageCount });
  cb.setStatus(`new ${handle.pageCount}-page document; snapshotting…`);
  await snapshotAllPages(client, handle, cb, load, loading);
  return handle;
}

/**
 * Auto-fetch a default font so text is shaped + the captured StoryLayout
 * has real glyph positions. Without this the caret + selection rendering
 * has nothing to position against (glyphs vec empty → no clusters
 * captured) — and, worse, fonts the document declares but cannot resolve
 * have NO fallback face, so their text renders blank (U5/A7). Inter is
 * checked in under corpus/fonts/. Best-effort in that the load proceeds
 * without it, but callers must be LOUD about the gap (see
 * `warnDefaultFontUnavailable`).
 *
 * Exported (U5/A7) so the app can hand the SAME fetch to
 * `CanvasClient`'s `defaultFontProvider` — one default-font door for
 * shell loads and bare client loads alike.
 */
export function fetchDefaultFont(): Promise<Uint8Array | undefined> {
  return fetchFont(defaultFontUrls.roman);
}

/** A font file the editor serves; undefined when it could not be had. */
export async function fetchFont(url: string): Promise<Uint8Array | undefined> {
  try {
    const fontResp = await fetch(url);
    if (fontResp.ok) {
      const bytes = new Uint8Array(await fontResp.arrayBuffer());
      // A static host answers a missing file with its SPA index.html and a
      // 200 — the playground did, and every new document laid its text out
      // with "HTML" as the font: nothing drew. Accept only sfnt bytes.
      if (isFontFile(bytes)) return bytes;
    }
  } catch {
    // fall through to undefined — the caller warns.
  }
  return undefined;
}

/**
 * Where the default faces are served: the editor app's own `/fonts/`. An
 * embedding build that ships them elsewhere (the `@paged-media/editor`
 * package, beside its modules) says so once, before the first load.
 */
let defaultFontUrls: FontUrls = {
  roman: "/fonts/Inter.ttf",
  italic: "/fonts/Inter-Italic.ttf",
};

export interface FontUrls {
  roman: string;
  italic: string;
  /** The stand-ins (`stand-in-fonts.ts`) by file name; a file it does not
   *  name is beside the roman. */
  standIns?: Readonly<Record<string, string>>;
}

/** Where the editor serves the stand-in file `name`. */
export const fontUrl = (name: string): string =>
  defaultFontUrls.standIns?.[name] ??
  defaultFontUrls.roman.replace(/[^/]*$/, name);

export function setDefaultFontUrls(urls: FontUrls): void {
  defaultFontUrls = { ...urls };
  defaultItalic = null;
}

/** The family the editor's bundled default face (`/fonts/Inter.ttf`)
 *  belongs to: what text no style gives a font is set in, so what the
 *  Character panel shows for it (PN-20). */
export const DEFAULT_FONT_FAMILY = "Inter";

/** The bundled default family's italic, beside its roman (`Inter.ttf`):
 *  the variable roman covers weights, not italic, so the client
 *  registers this as Inter's "Italic" after every load
 *  (`CanvasClient`'s `defaultFontFaces`). Fetched once per session. */
let defaultItalic: Promise<Uint8Array | undefined> | null = null;

export async function fetchDefaultFontFaces(): Promise<
  Array<{ family: string; style: string; bytes: Uint8Array }>
> {
  defaultItalic ??= fetchFont(defaultFontUrls.italic);
  const italic = await defaultItalic;
  // A failed fetch is not cached: the next load tries again.
  if (!italic) defaultItalic = null;
  return italic
    ? [{ family: DEFAULT_FONT_FAMILY, style: "Italic", bytes: italic }]
    : [];
}

/** TrueType / OpenType / collection magic: 0x00010000, "OTTO", "true", "ttcf". */
function isFontFile(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  return (
    (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
    tag === "OTTO" ||
    tag === "true" ||
    tag === "ttcf"
  );
}

/** U5/A7 — a missing default font is the "blank text" precondition;
 *  say so where the user can see it instead of failing silently. */
function warnDefaultFontUnavailable(cb: DocumentLoaderCallbacks): void {
  cb.pushWarning(t(LOAD.fontUnavailable));
}

/** One page's thumbnail as an object URL (the caller revokes it). The
 *  load pass and the thumbnail keeper (`usePageThumbnails`) both take
 *  them here, so a re-taken thumbnail matches the one it replaces. */
export async function requestPageThumbnail(
  client: CanvasClient,
  pageId: PageId,
): Promise<string> {
  // A thumbnail shows the canvas, so it keeps the canvas's markers
  // (engine ADR 205); every other snapshot is drawn as the exports draw it.
  const snap = await client.requestSnapshot(
    pageId,
    SNAPSHOT_WIDTH_PX,
    undefined,
    {
      markers: true,
    },
  );
  const blob = new Blob([new Uint8Array(snap.pngBytes)], { type: "image/png" });
  return URL.createObjectURL(blob);
}

/**
 * Sequential per-page snapshot requests + ready flag, shared by the
 * open-file and new-document paths. `load` is the pass's load; a newer
 * one stops it between pages. Sequential because the worker is
 * single-threaded; parallel requests would only queue. A missing
 * snapshot is a warning, not a hard failure.
 *
 * The pass is also the load's last two stages (UXI-PRF-003): the first
 * page's snapshot is the first page composed — the first useful paint —
 * and each one after it a page prepared while the user already works.
 * Pages go first to last, so the opening view (the first page) is the
 * first one ready.
 */
async function snapshotAllPages(
  client: CanvasClient,
  handle: DocumentHandle,
  cb: DocumentLoaderCallbacks,
  load: number,
  loading: LoadingState,
): Promise<void> {
  const loads = cb.scope.get(LOADS);
  let pageIds = handle.pageIds;
  let pageCount = pageIds.length;
  let provisional = handle.provisional === true;
  for (let i = 0; i < pageIds.length; i++) {
    if (load !== loads.newest) return;
    // v84 (engine ADR 1314) — after the first page, a provisional document
    // is composed whole before the other pages' thumbnails are taken, and
    // the thumbnails show final pages.
    if (i === 1 && provisional) {
      const final = await composeWhole(client, handle, cb, load, loading);
      if (final === null) return;
      provisional = false;
      // The whole document's build may have added pages (a growing story).
      pageIds = final.pageIds;
      pageCount = pageIds.length;
      if (i >= pageIds.length) break;
    }
    const pageId = pageIds[i]!;
    try {
      const url = await requestPageThumbnail(client, pageId);
      if (load !== loads.newest) {
        URL.revokeObjectURL(url);
        return;
      }
      cb.addSnapshot(pageId, url);
    } catch (err) {
      if (load !== loads.newest) return;
      cb.pushWarning(`snapshot ${pageId}: ${String(err)}`);
    }
    if (i + 1 < pageCount) {
      cb.setLoading({
        ...loading,
        stage: i === 0 ? "firstPaint" : "refining",
        pageCount,
        pagesReady: i + 1,
        ...(i === 0 ? provisionalOf(handle) : {}),
      });
    }
  }
  // A one-page document is provisional only while a story of it grows: its
  // composition ends before the load does.
  if (
    provisional &&
    (await composeWhole(client, handle, cb, load, loading)) === null
  ) {
    return;
  }
  if (load !== loads.newest) return;

  cb.setLoading(null);
  cb.setStatus(
    `loaded ${handle.pageCount} page${handle.pageCount === 1 ? "" : "s"}`,
  );
  cb.setSnapshotsReady(true);
}
