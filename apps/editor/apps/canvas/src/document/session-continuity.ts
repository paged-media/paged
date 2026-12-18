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

// Session continuity (UX audit F-06; editor ADR 1224): the editor comes
// back to the document the user was working on. The library document open
// last is remembered in the editor's settings (`paged.session.lastDocument
// .v1`); a closed document (File ▸ Close) is forgotten. At the next start,
// when the recovery journal offers nothing (a crashed session's unsaved
// work comes first, editor ADR 1204) and nothing else opened a document,
// that library document opens again. File ▸ Open recent lists the
// library's documents and the files opened lately, newest first.

import { useEffect, useSyncExternalStore } from "react";

import type { DocumentEntry } from "@paged-media/repository";
import {
  attachFileSource,
  createValueStore,
  currentLibraryDocument,
  documentLoadsBegun,
  getLibrary,
  libraryVersion,
  openFile,
  openLibraryDocument,
  parseStored,
  recoveryOffers,
  pendWriteBackHandle,
  bindStoredSetting,
  scoped,
  storedSetting,
  subscribeLibrary,
  useEditorScope,
  usePaged,
  type EditorScope,
  type PagedEditor,
  type SettingCodec,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import type { DocumentIdentity, RecentFile } from "./document-identity";

/** The library document open last (settings-inventory.json). */
export const LAST_DOCUMENT_KEY = "paged.session.lastDocument.v1";

const M = defineMessages("app.sessionContinuity", {
  reopening: "Reopening {name}",
  opening: "Opening {name}",
  noPermission: "the browser did not allow reading the file",
});

/** Kept as `{ "id": "<library id>" }`; nothing to reopen, by the key's
 *  absence. */
const LAST_DOCUMENT_CODEC: SettingCodec<string | null> = {
  decode: (raw) => (parseStored(raw) as { id?: unknown } | null)?.id,
  encode: (id) => (id === null ? null : JSON.stringify({ id })),
};

/** The library document open last, by a shape check (ADR 247): storage
 *  unreadable or the entry malformed, there is no document to reopen. */
export const LAST_DOCUMENT_SETTING = storedSetting<string | null>(
  LAST_DOCUMENT_KEY,
  null,
  (id) => typeof id === "string" && id.length > 0,
  { codec: LAST_DOCUMENT_CODEC },
);

// Settings ▸ Stored choices lists it; a reset forgets it, so the next start
// reopens nothing.
bindStoredSetting(LAST_DOCUMENT_SETTING);

/** The library document stored as open last. */
export function readLastDocument(scope: EditorScope): string | null {
  return LAST_DOCUMENT_SETTING.read(scope);
}

/** Remember `id` (null forgets it); storage blocked, the next start opens
 *  nothing, as before. */
function writeLastDocument(scope: EditorScope, id: string | null): void {
  LAST_DOCUMENT_SETTING.write(scope, id);
}

/** Whether the start is decided: the recovery journal has said what it
 *  offers (or that it keeps none). Set by `mountEditor`. */
const START = scoped("sessionStart", () => createValueStore(false));

export function markStartDecided(scope: EditorScope): void {
  scope.get(START).set(true);
}

/** Remember the library document open now; forget it when the editor's
 *  document closes. Mounted once, by the canvas app. */
export function useRememberLastDocument(): void {
  const scope = useEditorScope();
  const paged = usePaged();
  const version = useSyncExternalStore(
    (l) => subscribeLibrary(scope, l),
    () => libraryVersion(scope),
    () => libraryVersion(scope),
  );
  const docId = paged.document.handle?.docId ?? null;
  useEffect(() => {
    const current = currentLibraryDocument(scope);
    if (current) writeLastDocument(scope, current.id);
  }, [scope, version]);
  // A document that closed (File ▸ Close) is not reopened at the next
  // start; one replaced by another is remembered as the other above.
  useEffect(() => {
    const opened = scope.get(OPENED);
    if (docId !== null) {
      opened.once = true;
      return;
    }
    if (opened.once) writeLastDocument(scope, null);
  }, [scope, docId]);
}

const OPENED = scoped("sessionOpenedOnce", () => ({ once: false }));

/** At the start: reopen the library document open last, when the
 *  recovery journal offers nothing and nothing else opened a document.
 *  Mounted once, by the canvas app. */
export function useReopenLastDocument(): void {
  const scope = useEditorScope();
  const paged = usePaged();
  const start = scope.get(START);
  const decided = useSyncExternalStore(start.subscribe, start.get, start.get);
  const libraryReady = useSyncExternalStore(
    (l) => subscribeLibrary(scope, l),
    () => getLibrary(scope) !== null,
    () => false,
  );
  useEffect(() => {
    if (!decided || !libraryReady) return;
    if (scope.get(REOPEN).tried) return;
    scope.get(REOPEN).tried = true;
    void reopenLastDocument(paged);
  }, [decided, libraryReady, scope, paged]);
}

const REOPEN = scoped("sessionReopen", () => ({ tried: false }));

/** Open the library document stored as open last, if the editor shows
 *  none and the journal offers nothing. Resolves whether it opened. */
export async function reopenLastDocument(paged: PagedEditor): Promise<boolean> {
  const scope = paged.scope;
  if (paged.document.handle) return false;
  // A load that has begun is a document on its way: the handle is set only
  // when it lands. Reopening over it would take the newest load's place
  // and the file the user opened at the start would never show.
  const loads = documentLoadsBegun(scope);
  if (loads > 0) return false;
  if (recoveryOffers(scope).current()) return false;
  const id = readLastDocument(scope);
  const library = getLibrary(scope);
  if (!id || !library) return false;
  const entry = (await library.list().catch(() => [] as DocumentEntry[])).find(
    (d) => d.id === id,
  );
  if (!entry) {
    writeLastDocument(scope, null);
    return false;
  }
  // Something opened, or began to, while the library answered: that one
  // stays. Asked again when the library has read the document's bytes.
  const untouched = () =>
    !paged.document.handle && documentLoadsBegun(scope) === loads;
  if (!untouched()) return false;
  return openLibraryDocument(paged, entry, {
    action: t(M.reopening, { name: entry.name }),
    stillWanted: untouched,
  });
}

/** One row of File ▸ Open recent. A file's `access` says whether the
 *  browser still lets the editor read it (`expired`: it must be selected
 *  again, Locate file; Direct Layout 13.02). */
export type RecentDocument =
  | {
      kind: "library";
      id: string;
      name: string;
      at: number;
      entry: DocumentEntry;
    }
  | {
      kind: "file";
      id: string;
      name: string;
      at: number;
      file: RecentFile;
      access: "granted" | "expired";
    };

/** The library's documents and the files opened lately, newest first. */
export async function recentDocuments(
  scope: EditorScope,
  identity: Pick<DocumentIdentity, "recentFiles"> | null,
  limit = 10,
): Promise<RecentDocument[]> {
  const library = getLibrary(scope);
  const docs = library
    ? await library.list().catch(() => [] as DocumentEntry[])
    : [];
  const files = identity ? await identity.recentFiles(limit) : [];
  // Whether each file may still be read, asked without a prompt: one the
  // browser would ask about again is to be located (13.02).
  const access = await Promise.all(
    files.map((f) => canRead(f.handle as unknown as ReadableHandle)),
  );
  return [
    ...docs
      .filter((d) => d.kind !== "data")
      .map((entry): RecentDocument => ({
        kind: "library",
        id: `lib:${entry.id}`,
        name: entry.name,
        at: entry.updatedAt,
        entry,
      })),
    ...files.map((file, i): RecentDocument => ({
      kind: "file",
      id: file.key,
      name: file.name,
      at: file.seenAt,
      file,
      access: access[i] ? "granted" : "expired",
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}

/** A file handle the browser can read again (the File System Access API). */
interface ReadableHandle {
  name: string;
  getFile(): Promise<File>;
  queryPermission?(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(o: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

/** Open a row of File ▸ Open recent: a library document as the Library
 *  panel opens it, a file through File ▸ Open's own path (its replace
 *  question, its importers), its handle kept so Save writes back. */
export async function openRecent(
  paged: PagedEditor,
  row: RecentDocument,
  sinks: { setStatus: (s: string) => void; pushWarning: (w: string) => void },
): Promise<boolean> {
  if (row.kind === "library")
    return openLibraryDocument(paged, row.entry, {
      action: t(M.opening, { name: row.name }),
      ...sinks,
    });
  const handle = row.file.handle as unknown as ReadableHandle;
  const granted = await readPermission(handle);
  if (!granted) {
    sinks.pushWarning(`${row.name}: ${t(M.noPermission)}`);
    return false;
  }
  // The handle rides with the file: Save writes back to it once the file's
  // load lands, and only to a `.paged` (Direct Layout R01, editor ADR 1248).
  const file = pendWriteBackHandle(
    attachFileSource(await handle.getFile(), row.file.handle),
    handle as never,
  );
  await openFile(paged, file, sinks);
  return true;
}

/**
 * Open recent's Locate file (Direct Layout 13.02): a file whose access
 * expired is chosen again in the browser's picker, which `pick` opens (in
 * that file's folder, where it can). A cancelled picker changes nothing
 * and answers `cancelled`: the open document, its zoom and its selection
 * stay, and the dialog stays with the row. A chosen file opens through File
 * ▸ Open's own path, with its replace question; the open publication stays
 * until the new one is ready.
 */
export async function locateRecent(
  paged: PagedEditor,
  pick: () => Promise<File | null>,
  sinks: { setStatus: (s: string) => void; pushWarning: (w: string) => void },
): Promise<"cancelled" | "opened"> {
  const file = await pick();
  if (!file) return "cancelled";
  await openFile(paged, file, sinks);
  return "opened";
}

/** Whether the browser lets the editor read `handle` now, asked without a
 *  prompt. */
async function canRead(handle: ReadableHandle): Promise<boolean> {
  if (typeof handle?.getFile !== "function") return false;
  try {
    return (
      ((await handle.queryPermission?.({ mode: "read" })) ?? "granted") ===
      "granted"
    );
  } catch {
    return false;
  }
}

async function readPermission(handle: ReadableHandle): Promise<boolean> {
  if (typeof handle.getFile !== "function") return false;
  try {
    const state =
      (await handle.queryPermission?.({ mode: "read" })) ?? "granted";
    if (state === "granted") return true;
    return (await handle.requestPermission?.({ mode: "read" })) === "granted";
  } catch {
    // The browser would not ask: false, and the caller says it did not allow
    // reading the file.
    return false;
  }
}
