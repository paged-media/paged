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

// File ▸ Save (.paged) — the native container, and what each of its steps
// did (editor ADR 1203). The steps, in order:
//
//   1. plugins with an edit session outside the document commit it
//      (`host.document.onWillSave`, bounded). When one cannot, the person
//      is asked and nothing is stored meanwhile (`prepare-document.ts`,
//      editor ADR 1259);
//   2. the engine writes the bytes;
//   3. an embedding host's `save` action takes them, and that is all;
//   4. otherwise a commit in the local library (ADR 180) — alongside,
//      never instead of, the file: a library failure is noted and the file
//      write goes on. When another tab saved the document since it was
//      opened here, the person is asked first (`library-save.ts`), and a
//      cancelled question writes nothing anywhere;
//   5. a write to the document's file: the one it was opened from (A5) or
//      the one just chosen (Save a working copy, Direct Layout 13.11);
//   6. otherwise — no file — a download, named as one, unless the library
//      is the document's destination. Where the browser can only download,
//      that answer holds for the later saves too.
//
// Before all of them, the first save of a document with no destination (a
// new one, a dropped file, an imported IDML package, PDF or Word file) asks
// where its `.paged` goes (editor ADRs 1203 and 1248; the Save a working
// copy dialog, 13.11): an imported file is never written. A document opened
// from the library saves there, and one an embedding host stores goes to
// the host, neither with a question. The file chosen becomes the destination of every later save only
// once the write landed; a cancelled question saves nothing and says so.
//
// A FAILED FILE WRITE IS A CONFLICT, NOT A DOWNLOAD (13.12). When the file
// does not take the bytes (permission refused, the file moved, or changed
// on disk since this editor read or wrote it), nothing is downloaded behind
// the person's back and the document stays edited: the header reads "Saved
// locally · Not synced" when the library holds the bytes, and Couldn't
// update file says where the work is and offers Retry access and Save a
// copy.
//
// Each step reports into the editor's save state, so the header says what
// happened: "Saved" only when the document's own target (the file, the
// host) holds the bytes, "Saved locally · Not synced" when the library
// holds them and the file did not take them (D-10), "Couldn't save" when
// nothing does. A save that throws still throws: the caller reports it in
// Problems.

import type { SaveStateStore } from "@paged-media/repository";
import {
  askWorkingCopy,
  changedSince,
  canChooseSaveLocation,
  documentInPlace,
  documentScopeOf,
  documentSessionOf,
  documentSessionsOf,
  documentTitleOf,
  getOpenFileHandle,
  importedSourceName,
  kindDocumentOf,
  noteDownloadRequested,
  openFileConflict,
  operationFeedbackOf,
  pickPagedDestination,
  saveStateOf,
  savesToLibraryOnly,
  savingDocument,
  saveTargetOf,
  setDownloadDestination,
  setLibraryDestination,
  showDocumentOf,
  writeBackToOpenFile,
  writeToChosenFile,
  type DestinationChoice,
  type EditorScope,
  type WorkingCopyAnswer,
  type WorkingCopyPurpose,
  type WritableFileHandle,
  type WriteBackResult,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { documentRevision } from "../embed/revision";
import { commitToLibrary, copyBaseName } from "./library-save";
import { prepareDocument, type Preparer } from "./prepare-document";
import { saveKindDocument } from "./save-kind";

const M = defineMessages("app.savePaged", {
  pagedDocument: "Paged document",
  save: "save",
  saveCopy: "save a copy",
  noLocation: "no location was chosen",
  newerKept: "the newer version in the library was kept",
  copySaved: "Saved a copy as {name}",
  copyDownload: "Download started: {name}",
  updateFile: "update {name}",
  notWritten:
    "the file did not take the save; this browser's library and the document still hold the work",
  review: "Review…",
  replaced: "another document was opened before it was written",
});

/** What the save needs of the engine client. */
export interface SaveClient {
  exportPaged(): Promise<Uint8Array>;
  readonly editMark: number;
  /** The document's revision (edits since it was opened), when the client
   *  counts it: the save records which revision each copy holds. */
  readonly editsSinceOpen?: number;
  markSaved(mark?: number): void;
  documentMeta(): Promise<{ documentName?: string | null }>;
}

/** How this save goes about the document's file (Couldn't update file's
 *  answers, 13.12). */
export type SaveMode =
  /** A save: the file as it is. */
  | "save"
  /** Retry access: ask the file for access again first. */
  | "retry"
  /** Replace file: write over a file that changed on disk. */
  | "overwrite";

export interface SavePagedContext {
  scope: EditorScope;
  client: SaveClient;
  /** `host.document.onWillSave`'s registry (v66). */
  willSave: Preparer;
  /** The embedding host's save action (concept §8.3), if it has one: the
   *  bytes and the revision they hold (editor ADR 1253). Only its
   *  resolution marks that revision saved. */
  hostSave?: (file: {
    bytes: Uint8Array;
    name: string;
    revision: number;
    document?: string;
    /** The file's format, of an application's own document (editor ADR
     *  1266). Absent: `.paged`. */
    format?: { id: string; extension: string; mimeType: string };
  }) => unknown;
  sourceName: string | null | undefined;
  /** Hands the bytes to the browser as a download (a DOM `<a download>`
   *  in the app). */
  download?: (bytes: Uint8Array, fileName: string, type?: string) => void;
  /** Asks where a document's first save goes when no Save a
   *  working copy dialog is mounted (the app: `chooseSaveDestination`).
   *  Absent: no way to ask, and that save downloads. */
  chooseDestination?: (suggestedName: string) => Promise<DestinationChoice>;
  mode?: SaveMode;
  now?: () => number;
}

/** The platform's save picker, for a `.paged` named `suggestedName`. */
export function chooseSaveDestination(
  suggestedName: string,
): Promise<DestinationChoice> {
  return pickPagedDestination(suggestedName, t(M.pagedDocument));
}

/** The `.paged` file name a document saves under. */
const pagedName = (baseName: string): string =>
  `${baseName.replace(/\.(paged|idml)$/i, "")}.paged`;

/** The name Save a copy suggests: `Annual-copy.paged`. */
export const copyName = (fileName: string): string =>
  `${copyBaseName(fileName)}.paged`;

const MIME = "application/x-paged+zip";

export function browserDownload(
  bytes: Uint8Array,
  fileName: string,
  type = MIME,
): void {
  const blob = new Blob([bytes.slice()], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export const detailOf = (err: unknown): string | null =>
  err instanceof Error ? err.message : err == null ? null : String(err);

/** Where this save writes, when it is not the document's own destination:
 *  a file just chosen (committed as the destination only once written),
 *  the library, or a named download. */
export type Chosen =
  | { kind: "file"; handle: WritableFileHandle; commit: boolean }
  | { kind: "library"; name?: string }
  | { kind: "download"; name: string };

/** Ask where the bytes go: the Save a working copy dialog when one is
 *  mounted, else the platform's picker (`chooseDestination`). */
async function askWhere(
  ctx: SavePagedContext,
  purpose: WorkingCopyPurpose,
  source: string | null,
  suggestedName: string,
): Promise<Chosen | "cancelled"> {
  const asked = askWorkingCopy(ctx.scope, {
    purpose,
    source,
    suggestedName,
    futureSaves: purpose === "first-save",
  });
  if (asked) return fromAnswer(await asked);
  if (!ctx.chooseDestination) return { kind: "download", name: suggestedName };
  const choice = await ctx.chooseDestination(suggestedName);
  if (choice.kind === "cancelled") return "cancelled";
  // Unavailable: no way to ask here; the save downloads, as one with no
  // destination does, and the imported file is still not written.
  return choice.kind === "picked"
    ? { kind: "file", handle: choice.handle, commit: true }
    : { kind: "download", name: suggestedName };
}

function fromAnswer(answer: WorkingCopyAnswer): Chosen | "cancelled" {
  switch (answer.kind) {
    case "cancelled":
      return "cancelled";
    case "file":
      return {
        kind: "file",
        handle: answer.handle,
        commit: answer.futureSaves,
      };
    case "library":
      return { kind: "library" };
    case "download":
      return { kind: "download", name: answer.name };
  }
}

/** The Activity entry of a file that did not take a save (13.12), one for
 *  each open document. */
const CONFLICT_KEY = "paged.save|file-conflict";
const conflictKeyOf = (scope: EditorScope): string => {
  const sessions = documentSessionsOf(scope);
  const key = documentSessionOf(scope)?.key;
  return sessions.snapshot().open.length > 1 && key
    ? `${CONFLICT_KEY}|${key}`
    : CONFLICT_KEY;
};

/** Open Couldn't update file and keep the failure in Activity, with the
 *  dialog as its remedy. */
function reportFileConflict(
  scope: EditorScope,
  name: string,
  revision: number | null,
): void {
  openFileConflict(scope, revision);
  operationFeedbackOf(scope).report({
    action: t(M.updateFile, { name }),
    outcome: "conflict",
    reason: t(M.notWritten),
    document: "unchanged",
    source: "paged.save",
    key: conflictKeyOf(scope),
    channel: "problem",
    persistent: true,
    remedy: {
      label: t(M.review),
      // Over the document it is about (editor ADR 1250).
      run: async () => {
        if (await showDocumentOf(scope)) openFileConflict(scope, revision);
      },
    },
  });
}

/** A save reached the file: the Activity entry is resolved. */
function resolveFileConflict(scope: EditorScope): void {
  const feedback = operationFeedbackOf(scope);
  feedback.resolve(CONFLICT_KEY);
  feedback.resolve(conflictKeyOf(scope));
}

/** A save the person called off: said once, the document unchanged (the
 *  open follow-up of A5: a cancelled question used to report nothing). */
export function reportCancelled(
  scope: EditorScope,
  action: string,
  reason = t(M.noLocation),
): void {
  operationFeedbackOf(scope).report({
    action,
    outcome: "canceled",
    reason,
    document: "unchanged",
    source: "paged.save",
    prominent: true,
  });
}

/** The base name the document saves under. */
async function baseNameOf(ctx: SavePagedContext): Promise<string> {
  return ctx.client.documentMeta().then(
    (meta) => documentTitleOf(meta.documentName, ctx.sourceName),
    // meta unavailable — the file's name, or the untitled one
    () => documentTitleOf(null, ctx.sourceName),
  );
}

/** The save of one document, whichever is on screen when a step of it
 *  answers (editor ADR 1250, decision 6). */
const ofItsDocument = (ctx: SavePagedContext): SavePagedContext => ({
  ...ctx,
  scope: documentScopeOf(ctx.scope),
});

/** A save a person asks for holds what they typed in a field and did not
 *  enter. */
function askedFor(ctx: SavePagedContext): SavePagedContext {
  documentSessionsOf(ctx.scope).enterTyped();
  return ofItsDocument(ctx);
}

/** Save the open document; resolves once every step has reported. A save
 *  whose destination question was cancelled stores nothing and says so. */
export function savePagedFile(asked: SavePagedContext): Promise<void> {
  const ctx = askedFor(asked);
  return savingDocument(ctx.scope, () => saveDocument(ctx));
}

async function saveDocument(ctx: SavePagedContext): Promise<void> {
  const own = kindDocumentOf(ctx.scope);
  if (own) return saveKindDocument(ctx, own, "save");
  const { scope } = ctx;
  // Editor ADRs 1203 and 1248 (A5) — the first save of a document with no
  // destination asks for one, which every later save writes to. An
  // embedding host stores the document itself and is never asked about.
  const target = ctx.hostSave ? null : saveTargetOf(scope);
  let chosen: Chosen | null = null;
  if (target?.kind === "ask") {
    const imported = target.source;
    const base =
      imported !== null
        ? ctx.sourceName ||
          documentTitleOf(null, imported.replace(/\.[^.]+$/, ""))
        : await baseNameOf(ctx);
    const where = await askWhere(ctx, "first-save", imported, pagedName(base));
    if (where === "cancelled") {
      reportCancelled(scope, t(M.save));
      return;
    }
    chosen = where;
  }
  const prepared = await prepareDocument(
    scope,
    ctx.willSave,
    ctx.hostSave ? "host" : "save",
  );
  if (prepared === "keep") return;
  if (prepared === "proceed") {
    // A copy of the last committed state: this document stays unsaved.
    await writeCopy(ctx);
    return;
  }
  await runReported(ctx, chosen);
}

/**
 * File ▸ Save a copy… and Couldn't update file's Save a copy (13.11,
 * 13.12): ask where, then write the copy. A copy made the destination of
 * later saves is a save (the state says so); one that is not changes no
 * state and says where it went. The original file is never written.
 */
export function savePagedCopy(asked: SavePagedContext): Promise<void> {
  const ctx = askedFor(asked);
  return savingDocument(ctx.scope, () => copyDocument(ctx));
}

async function copyDocument(ctx: SavePagedContext): Promise<void> {
  const own = kindDocumentOf(ctx.scope);
  if (own) return saveKindDocument(ctx, own, "copy");
  const prepared = await prepareDocument(ctx.scope, ctx.willSave, "copy");
  if (prepared !== "keep") await writeCopy(ctx, prepared === "ready");
}

/** Ask where, and write the document as it stands there. Only a `whole`
 *  one, with every module's work in it, may become the document's own
 *  destination and mark it saved. */
async function writeCopy(ctx: SavePagedContext, whole = false): Promise<void> {
  const { scope } = ctx;
  const handle = getOpenFileHandle(scope);
  const base = await baseNameOf(ctx);
  const suggested = copyName(handle?.name ?? pagedName(base));
  const where = await askWhere(
    ctx,
    "copy",
    importedSourceName(scope),
    suggested,
  );
  if (where === "cancelled") {
    reportCancelled(scope, t(M.saveCopy));
    return;
  }
  if (
    whole &&
    (where.kind === "library" || (where.kind === "file" && where.commit))
  ) {
    await runReported(ctx, where);
    return;
  }
  // A copy beside the document: its bytes, written or downloaded, and the
  // document's destination and state as they were.
  const bytes = await ctx.client.exportPaged();
  if (where.kind === "library") {
    if ((await commitToLibrary(scope, bytes, suggested)) === "canceled")
      reportCancelled(scope, t(M.saveCopy), t(M.newerKept));
    return;
  }
  const feedback = operationFeedbackOf(scope);
  if (where.kind === "download") {
    (ctx.download ?? browserDownload)(bytes, where.name);
    noteDownloadRequested(scope, where.name, (ctx.now ?? Date.now)());
    feedback.report({
      action: t(M.saveCopy),
      outcome: "success",
      title: t(M.copyDownload, { name: where.name }),
      source: "paged.save",
      prominent: true,
    });
    return;
  }
  const written = await writeToChosenFile(scope, where.handle, bytes, MIME, {
    commit: false,
  });
  if (written.kind === "written") {
    feedback.report({
      action: t(M.saveCopy),
      outcome: "success",
      title: t(M.copySaved, { name: written.name }),
      source: "paged.save",
      prominent: true,
    });
    return;
  }
  throw new Error(
    `${written.kind === "failed" ? written.code : "no-target"}: the copy was not written`,
  );
}

/**
 * File ▸ Save as…: ask where the document goes from now on. Of a Paged
 * document that is a copy the person makes its destination; an
 * application's own document also chooses its format.
 */
export function savePagedAs(asked: SavePagedContext): Promise<void> {
  const ctx = askedFor(asked);
  return savingDocument(ctx.scope, () => {
    const own = kindDocumentOf(ctx.scope);
    return own ? saveKindDocument(ctx, own, "save-as") : copyDocument(ctx);
  });
}

/** The first save of a document into this browser's library, as `name`
 *  (Direct Layout 18.10): the library is its destination from then on. */
export function savePagedToLibrary(
  asked: SavePagedContext,
  name: string,
): Promise<void> {
  const ctx = ofItsDocument(asked);
  return savingDocument(ctx.scope, async () => {
    if ((await prepareDocument(ctx.scope, ctx.willSave, "host")) === "ready")
      await runReported(ctx, { kind: "library", name });
  });
}

/** The save state of the document a save began with: once another is in its
 *  place, what becomes of the save is not said about that one. */
export function reportOf(
  scope: EditorScope,
  here: () => boolean,
): SaveStateStore {
  const store = saveStateOf(scope);
  return {
    ...store,
    dispatch: (event) => {
      if (here()) store.dispatch(event);
    },
  };
}

/** Another document took this one's place before it was written. Nothing is
 *  written then: what the editor holds is the other one. */
export const reportReplaced = (scope: EditorScope, action: string): void =>
  reportCancelled(scope, action, t(M.replaced));

async function runReported(
  ctx: SavePagedContext,
  chosen: Chosen | null,
): Promise<void> {
  const now = ctx.now ?? Date.now;
  const here = documentInPlace(ctx.scope);
  const report = reportOf(ctx.scope, here);
  report.dispatch({
    type: "save-started",
    at: now(),
    revision: ctx.client.editsSinceOpen ?? null,
  });
  try {
    await runSave(ctx, report, now, chosen, here);
  } catch (err) {
    // Closes the running save: nothing stored reads as failed, something
    // stored as saved locally and not synced.
    report.dispatch({
      type: "save-failed",
      code: "export-failed",
      detail: detailOf(err),
      at: now(),
    });
    throw err;
  }
}

async function runSave(
  ctx: SavePagedContext,
  report: SaveStateStore,
  now: () => number,
  chosen: Chosen | null,
  here: () => boolean,
): Promise<void> {
  const { scope, client } = ctx;
  const bytes = await client.exportPaged();
  if (!here()) return reportReplaced(scope, t(M.save));
  // What the bytes hold: an edit landing while they are written out is
  // not part of this save.
  const savedMark = client.editMark;
  const revision = client.editsSinceOpen ?? null;
  // The revision the host is told these bytes hold: the job tags' number
  // (editor ADR 1253), read at the same moment as the mark.
  const savedRevision = documentRevision(client);
  const baseName = await baseNameOf(ctx);
  const fileName = pagedName(baseName);
  /** The document is saved as of `savedMark`: clean unless an edit landed
   *  since (the client's own flag follows once the meta is read again). */
  const saved = () => {
    if (!here()) return;
    client.markSaved(savedMark);
    report.dispatch({
      type: "dirty",
      dirty: changedSince(scope, client, savedMark),
    });
  };
  const finished = () => report.dispatch({ type: "save-finished", at: now() });

  // An embedding host stores the document itself (concept §8.3): the
  // bytes go to its `save` action, not to the library, a file or a
  // download.
  if (ctx.hostSave) {
    report.dispatch({ type: "sync-started", target: { kind: "host" } });
    try {
      const several = documentSessionsOf(scope).multiple();
      const document = several ? documentSessionOf(scope)?.key : undefined;
      await ctx.hostSave({
        bytes,
        name: baseName,
        revision: savedRevision,
        ...(document !== undefined ? { document } : {}),
      });
    } catch (err) {
      report.dispatch({
        type: "sync-failed",
        target: { kind: "host" },
        code: "host-refused",
        detail: detailOf(err),
        at: now(),
      });
      finished();
      throw err;
    }
    report.dispatch({ type: "stored", destination: { kind: "host" } });
    saved();
    finished();
    return;
  }

  // ADR 180 — the save is a commit in the local library, alongside (never
  // instead of) the file write below. A library failure is noted and the
  // file still gets written.
  let inLibrary = false;
  try {
    const as = (chosen?.kind === "library" && chosen.name) || baseName;
    const kept = await commitToLibrary(scope, bytes, as);
    if (kept === "canceled") {
      // Nothing is written anywhere: the document stays as edited as it was.
      report.dispatch({ type: "save-canceled" });
      reportCancelled(scope, t(M.save), t(M.newerKept));
      return;
    }
    if (kept) {
      inLibrary = true;
      report.dispatch({ type: "stored", destination: { kind: "library" } });
    }
  } catch (err) {
    console.warn("Save (.paged): the library did not take this save:", err);
    report.dispatch({
      type: "note",
      note: { kind: "library-failed", detail: detailOf(err) },
    });
  }

  // 13.11 — the library is the destination: no file, no download. A library
  // just chosen that did not take the save is a save that failed; one the
  // document already saves to falls through to the download, so the work
  // is never kept nowhere (ADR 180).
  if (
    chosen?.kind === "library" ||
    (!chosen && inLibrary && savesToLibraryOnly(scope))
  ) {
    if (inLibrary) {
      if (chosen) setLibraryDestination(scope);
      saved();
    }
    finished();
    return;
  }

  // The library took its time: the file to write is the document's own.
  if (!here()) return reportReplaced(scope, t(M.save));
  await deliver(ctx, report, now, {
    bytes,
    fileName,
    mimeType: MIME,
    revision,
    chosen,
    saved,
  });
}

/** One document's bytes on their way out. */
export interface Delivery {
  readonly bytes: Uint8Array;
  /** The name a download gets. */
  readonly fileName: string;
  readonly mimeType: string;
  readonly revision: number | null;
  readonly chosen: Extract<Chosen, { kind: "file" | "download" }> | null;
  /** The bytes are where the document is kept: it is saved as of them. */
  saved(): void;
}

/** Write a running save's bytes to the document's file, or hand them to the
 *  browser as a download, and say which. Ends the running save. */
export async function deliver(
  ctx: Pick<SavePagedContext, "scope" | "download" | "mode">,
  report: SaveStateStore,
  now: () => number,
  { bytes, fileName, mimeType, revision, chosen, saved }: Delivery,
): Promise<void> {
  const { scope } = ctx;
  const finished = () => report.dispatch({ type: "save-finished", at: now() });
  // The document's file: the one just chosen (13.11), committed as the
  // destination only once it took the bytes, or the one it saves to (A5).
  // A save that did not reach the file must not look like one that did:
  // the result says which, and why.
  const target =
    chosen?.kind === "file" ? chosen.handle : getOpenFileHandle(scope);
  if (target && chosen?.kind !== "download") {
    report.dispatch({
      type: "sync-started",
      target: { kind: "file", name: target.name },
    });
    const mode = ctx.mode ?? "save";
    const options = {
      revision,
      ask: mode === "retry",
      overwrite: mode === "overwrite",
      now,
    };
    const written: WriteBackResult =
      chosen?.kind === "file"
        ? await writeToChosenFile(scope, chosen.handle, bytes, mimeType, {
            ...options,
            commit: chosen.commit,
          })
        : await writeBackToOpenFile(scope, bytes, mimeType, options);
    if (written.kind === "written") {
      report.dispatch({
        type: "stored",
        destination: { kind: "file", name: written.name },
      });
      saved();
      finished();
      resolveFileConflict(scope);
      return;
    }
    if (written.kind === "failed") {
      report.dispatch({
        type: "sync-failed",
        target: { kind: "file", name: written.name },
        code: written.code,
        detail: written.detail,
        at: now(),
      });
      // 13.12 — no download behind the person's back, and the document
      // stays edited: the file does not hold this revision. Couldn't
      // update file says where the work is, and the failure stays in
      // Activity until a save reaches the file.
      finished();
      reportFileConflict(scope, written.name, revision);
      return;
    }
  }

  // No file: a download, so the work is on this device either way. It is
  // a request to the browser, never a file written (ADR 1221, amended).
  const downloadName = chosen?.kind === "download" ? chosen.name : fileName;
  (ctx.download ?? browserDownload)(bytes, downloadName, mimeType);
  noteDownloadRequested(scope, downloadName, now());
  // Asked and answered: a browser that can only download is not asked
  // about on every save.
  if (chosen?.kind === "download" && !canChooseSaveLocation())
    setDownloadDestination(scope);
  report.dispatch({
    type: "stored",
    destination: { kind: "download", name: downloadName },
  });
  // ED-4 — the document is saved (in the library, a download), so the
  // edited flag clears until the next edit; the state still says no file
  // was written.
  saved();
  finished();
}
