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
// back to the documents the user was working on. The library documents open
// last are remembered in the editor's settings (`paged.session.lastDocument
// .v1`; editor ADR 1250 for several); a closed document (File ▸ Close) is
// forgotten. At the next start, unless the recovery journal offers them (a
// crashed session's unsaved work comes first, editor ADR 1204) or something
// else opened a document, they open again. File ▸ Open recent lists the
// library's documents and the files opened lately, newest first.

import { useEffect, useSyncExternalStore } from "react";

import type { DocumentEntry } from "@paged-media/repository";
import {
  attachFileSource,
  createValueStore,
  currentLibraryDocument,
  documentLoadsBegun,
  documentSessionsOf,
  editorScopeOf,
  formatOfFile,
  getLibrary,
  holdsItsDocument,
  keepsKindFiles,
  libraryVersion,
  openFile,
  openLibraryDocument,
  sessionOfFileHandle,
  sessionOfLibraryDocument,
  parseStored,
  recoveryOffers,
  pendWriteBackHandle,
  bindStoredSetting,
  scoped,
  storedSetting,
  subscribeLibrary,
  useDocumentSessions,
  useOwnEditorScope,
  usePaged,
  writesBackTo,
  type EditorScope,
  type PagedEditor,
  type SettingCodec,
} from "@paged-media/shell";
import type { DocumentKindContribution } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import type { DocumentIdentity, RecentFile } from "./document-identity";

/** The library document open last (settings-inventory.json). */
export const LAST_DOCUMENT_KEY = "paged.session.lastDocument.v1";

const M = defineMessages("app.sessionContinuity", {
  reopening: "Reopening {name}",
  opening: "Opening {name}",
  noPermission: "the browser did not allow reading the file",
});

/** The library documents open when the editor was left: the one on screen,
 *  and all of them in the order of their tabs (editor ADR 1250). */
export interface LastDocuments {
  readonly id: string;
  readonly open: readonly string[];
}

const isId = (id: unknown): id is string =>
  typeof id === "string" && id.length > 0;

/** Kept as `{ "id": "<library id>", "open": ["<library id>", …] }`; `open`
 *  only where there are several, so an entry of one document reads as it
 *  always did. Nothing to reopen, by the key's absence. */
const LAST_DOCUMENT_CODEC: SettingCodec<LastDocuments | null> = {
  decode: (raw) => {
    const kept = parseStored(raw) as { id?: unknown; open?: unknown } | null;
    if (!isId(kept?.id)) return undefined;
    const open = Array.isArray(kept.open) ? kept.open.filter(isId) : [];
    return {
      id: kept.id,
      open: open.includes(kept.id) ? [...new Set(open)] : [kept.id],
    };
  },
  encode: (last) =>
    last === null
      ? null
      : JSON.stringify(
          last.open.length > 1
            ? { id: last.id, open: last.open }
            : { id: last.id },
        ),
};

/** The library documents open last, by a shape check (ADR 247): storage
 *  unreadable or the entry malformed, there is no document to reopen. */
export const LAST_DOCUMENT_SETTING = storedSetting<LastDocuments | null>(
  LAST_DOCUMENT_KEY,
  null,
  (last) => last === null || isId((last as LastDocuments | undefined)?.id),
  { codec: LAST_DOCUMENT_CODEC },
);

// Settings ▸ Stored choices lists it; a reset forgets it, so the next start
// reopens nothing.
bindStoredSetting(LAST_DOCUMENT_SETTING);

/** The library document stored as on screen last. */
export function readLastDocument(scope: EditorScope): string | null {
  return LAST_DOCUMENT_SETTING.read(scope)?.id ?? null;
}

/** Remember `last` (null forgets it); storage blocked, the next start opens
 *  nothing, as before. */
function writeLastDocuments(
  scope: EditorScope,
  last: LastDocuments | null,
): void {
  LAST_DOCUMENT_SETTING.write(scope, last);
}

/** The library documents open in `scope`'s editor; null when none of them
 *  is one (an import that has not landed yet). */
function libraryDocumentsOpen(scope: EditorScope): LastDocuments | null {
  const { open, active } = documentSessionsOf(scope).snapshot();
  const ids = open.map((s) => currentLibraryDocument(s.scope)?.id).filter(isId);
  const shown = currentLibraryDocument(active.scope)?.id ?? ids.at(-1);
  return shown ? { id: shown, open: [...new Set(ids)] } : null;
}

/** Whether the start is decided: the recovery journal has said what it
 *  offers (or that it keeps none). Set by `mountEditor`. */
const START = scoped("sessionStart", () => createValueStore(false));

export function markStartDecided(scope: EditorScope): void {
  scope.get(START).set(true);
}

/** Remember the library documents open now; forget them when the editor's
 *  last document closes. Mounted once, by the canvas app. */
export function useRememberLastDocument(): void {
  const scope = useOwnEditorScope();
  const paged = usePaged();
  const version = useSyncExternalStore(
    (l) => subscribeLibrary(scope, l),
    () => libraryVersion(scope),
    () => libraryVersion(scope),
  );
  const documents = useDocumentSessions(scope);
  const docId = paged.document.handle?.docId ?? null;
  const ofKind = keepsKindFiles(scope);
  useEffect(() => {
    if (ofKind) return;
    const open = libraryDocumentsOpen(scope);
    if (open) writeLastDocuments(scope, open);
  }, [scope, version, documents, ofKind]);
  // A document that closed (File ▸ Close) is not reopened at the next
  // start; one replaced by another is remembered as the other above.
  useEffect(() => {
    if (ofKind) return;
    const opened = scope.get(OPENED);
    if (docId !== null) {
      opened.once = true;
      return;
    }
    if (opened.once) writeLastDocuments(scope, null);
  }, [scope, docId, ofKind]);
}

const OPENED = scoped("sessionOpenedOnce", () => ({ once: false }));

/** At the start: reopen the library document open last, when the
 *  recovery journal offers nothing and nothing else opened a document.
 *  Mounted once, by the canvas app. */
export function useReopenLastDocument(): void {
  const scope = useOwnEditorScope();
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

/**
 * Open the library documents stored as open last, if the editor shows none:
 * the one that was on screen, then, where the editor holds several, the
 * others behind it, each in its tab's place. What the recovery journal
 * offers comes first: an editor of one document reopens nothing while it
 * offers something, one of several reopens the documents it does not offer.
 * Resolves whether one opened. An application with files of its own starts
 * with a new document (editor ADR 1266): what it had open is under Open
 * recent, and it neither reads nor changes what the editor remembers.
 */
export async function reopenLastDocument(paged: PagedEditor): Promise<boolean> {
  const scope = editorScopeOf(paged.scope);
  if (paged.document.handle || keepsKindFiles(scope)) return false;
  // A load that has begun is a document on its way: the handle is set only
  // when it lands. Reopening over it would take the newest load's place
  // and the file the user opened at the start would never show.
  const loads = documentLoadsBegun(scope);
  if (loads > 0) return false;
  const sessions = documentSessionsOf(scope);
  const several = sessions.multiple();
  const offered = recoveryOffers(scope).list();
  if (offered.length > 0 && !several) return false;
  const last = LAST_DOCUMENT_SETTING.read(scope);
  const library = getLibrary(scope);
  if (!last || !library) return false;
  const known = new Map(
    (await library.list().catch(() => [] as DocumentEntry[])).map((d) => [
      d.id,
      d,
    ]),
  );
  // The one the journal offers comes back through its question.
  const waits = (entry: DocumentEntry) =>
    offered.some(({ document: { source, name } }) =>
      source.kind === "library"
        ? source.documentId === entry.id
        : name === entry.name,
    );
  const wanted = (several ? last.open : [last.id])
    .map((id) => known.get(id))
    .filter((d) => d !== undefined);
  if (wanted.length === 0) {
    writeLastDocuments(scope, null);
    return false;
  }
  const entries = wanted.filter((d) => !waits(d));
  const first = entries.find((d) => d.id === last.id) ?? entries[0];
  if (!first) return false;
  // Something opened, or began to, while the library answered: that one
  // stays. Asked again when the library has read the document's bytes.
  const untouched = () =>
    !paged.document.handle && documentLoadsBegun(scope) === loads;
  if (!untouched()) return false;
  const opened = await openLibraryDocument(paged, first, {
    action: t(M.reopening, { name: first.name }),
    stillWanted: untouched,
  });
  if (!opened) return false;
  for (const entry of entries) {
    if (entry === first) continue;
    await openLibraryDocument(paged, entry, {
      action: t(M.reopening, { name: entry.name }),
      background: true,
      confirmed: true,
    });
  }
  // In the order their tabs had; what opened meanwhile stays behind them.
  entries.forEach((entry, index) => {
    const tab = sessions
      .snapshot()
      .open.find((s) => currentLibraryDocument(s.scope)?.id === entry.id);
    if (tab && entries.length > 1) sessions.move(tab.key, index);
  });
  return true;
}

/** One row of File ▸ Open recent. A file's `access` says whether the
 *  browser still lets the editor read it (`expired`: it must be selected
 *  again, Locate file; Direct Layout 13.02). */
export type RecentDocument = {
  /** The tab it is open in (its session's key; editor ADR 1250), null when
   *  it is not open. */
  tab: string | null;
} & (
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
    }
);

/** What Open recent lists in an application of `kind`: the files it opens,
 *  and the library's documents unless its own are no Paged documents. Every
 *  editor of this browser keeps one list. */
function ownRecents(kind: DocumentKindContribution | null): {
  file(name: string): boolean;
  library: boolean;
} {
  if (!kind) return { file: () => true, library: true };
  const pages = !holdsItsDocument(kind);
  return {
    file: (name) =>
      formatOfFile(kind, name) !== null || (pages && writesBackTo(name)),
    library: pages,
  };
}

/** The library's documents and the files opened lately, newest first;
 *  `kind`: an application's, of its own sort. */
export async function recentDocuments(
  scope: EditorScope,
  identity: Pick<DocumentIdentity, "recentFiles"> | null,
  kind: DocumentKindContribution | null = null,
  limit = 10,
): Promise<RecentDocument[]> {
  const own = ownRecents(kind);
  const library = own.library ? getLibrary(scope) : null;
  const docs = library
    ? await library.list().catch(() => [] as DocumentEntry[])
    : [];
  const files = (identity ? await identity.recentFiles(Infinity) : [])
    .filter((f) => own.file(f.name))
    .slice(0, limit);
  // Whether each file may still be read, asked without a prompt: one the
  // browser would ask about again is to be located (13.02).
  const access = await Promise.all(
    files.map((f) => canRead(f.handle as unknown as ReadableHandle)),
  );
  const tabs = await Promise.all(
    files.map((f) =>
      sessionOfFileHandle(
        scope,
        f.handle as Parameters<typeof sessionOfFileHandle>[1],
      ),
    ),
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
        tab: sessionOfLibraryDocument(scope, entry.id, null)?.key ?? null,
      })),
    ...files.map((file, i): RecentDocument => ({
      kind: "file",
      id: file.key,
      name: file.name,
      at: file.seenAt,
      file,
      access: access[i] ? "granted" : "expired",
      tab: tabs[i]?.key ?? null,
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
  // Open already: its tab, whatever the browser says of the file now.
  const shown = documentSessionsOf(paged.scope);
  if (row.tab !== null && shown.byKey(row.tab)) return shown.activate(row.tab);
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
