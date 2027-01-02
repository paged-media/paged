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

// ADR 180 — the document is a repository in the local library; a file is a
// projection of it. This is the editor's side of that: which library
// document is open, and the two moments it changes — a file opened (an
// import) and a save (a commit).
//
// A STORE IN THE EDITOR'S SCOPE, like `open-file-handle.ts` and for its
// reasons: the writers are the shell's loader and the app's save command,
// the readers are a panel and that same save command, and none of them
// share a provider. Per editor (plan task E1) the library itself, and per
// open document (editor ADR 1250) which library document it is.
//
// The library is OPTIONAL by construction. Until the app hands one over
// (`setLibrary`) — or when the browser has no origin-private file system, or
// the worker fails — every function here is a no-op and the editor behaves
// exactly as it did: open loads, save writes the file. A library that fails
// must never cost the user the file save it rides alongside.

import type {
  DocumentEntry,
  LibraryClient,
  LibrarySave,
} from "@paged-media/repository";

import { documentScoped, scoped, type EditorScope } from "./editor-scope";

/** The library, the editor's, and what is heard of it. */
interface LibraryState {
  library: LibraryClient | null;
  version: number;
  readonly listeners: Set<() => void>;
}

const LIBRARY = scoped("libraryDocument", (): LibraryState => ({
  library: null,
  version: 0,
  listeners: new Set(),
}));

/** Which library document an open document is (editor ADR 1250, row 30). */
const CURRENT = documentScoped("libraryDocumentOpen", () => ({
  entry: null as DocumentEntry | null,
  /** The layout variant the open document is (its ref), or null for main
   *  (editor ADR 1235): a save commits there. */
  ref: null as string | null,
  /** The version of that ref the open document goes on from: the one it
   *  was opened at, then each of its own saves. Null: not known. A save
   *  finds another one there when another tab saved meanwhile (editor ADR
   *  1250, amendment 4). */
  head: null as string | null,
  /** The import of the file just opened, until it lands: a save that races
   *  it waits for it rather than minting a second document. */
  opening: null as Promise<void> | null,
}));

function changed(st: LibraryState): void {
  st.version++;
  for (const l of [...st.listeners]) l();
}

export function setLibrary(
  scope: EditorScope,
  client: LibraryClient | null,
): void {
  const st = scope.get(LIBRARY);
  st.library = client;
  changed(st);
}

export function getLibrary(scope: EditorScope): LibraryClient | null {
  return scope.get(LIBRARY).library;
}

/** For `useSyncExternalStore`: bumps whenever the library or the open document changes. */
export function subscribeLibrary(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const { listeners } = scope.get(LIBRARY);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function libraryVersion(scope: EditorScope): number {
  return scope.get(LIBRARY).version;
}

/** What is in the library changed beside the open document (a layout
 *  variant was made): whoever lists it reads it again. */
export const libraryChanged = (scope: EditorScope): void =>
  changed(scope.get(LIBRARY));

export function currentLibraryDocument(
  scope: EditorScope,
): DocumentEntry | null {
  return scope.get(CURRENT).entry;
}

/** The open document IS this library document (opened from the library), or
 *  none (File ▸ New: a library document is made on its first save). */
export function setCurrentLibraryDocument(
  scope: EditorScope,
  entry: DocumentEntry | null,
): void {
  const open = scope.get(CURRENT);
  open.opening = null;
  open.entry = entry;
  open.ref = null;
  open.head = null;
  changed(scope.get(LIBRARY));
}

/** The layout variant the open document is (its ref), or null for main. */
export function currentLibraryRef(scope: EditorScope): string | null {
  return scope.get(CURRENT).ref;
}

/** The open document is the layout variant `ref` of its library document
 *  (null: its main layout), opened while that ref stood at `head`. Set
 *  after it is opened. */
export function setCurrentLibraryRef(
  scope: EditorScope,
  ref: string | null,
  head: string | null = null,
): void {
  const open = scope.get(CURRENT);
  open.head = head;
  if (open.ref === ref) return;
  open.ref = ref;
  changed(scope.get(LIBRARY));
}

/** A file was opened: it becomes a library document, from its bytes or from
 *  those of the document made for it. Never throws. */
export function rememberOpenedFile(
  scope: EditorScope,
  bytes: Uint8Array | Promise<Uint8Array>,
  name: string,
): void {
  const st = scope.get(LIBRARY);
  // The document's own, whichever is on screen when the library answers.
  const open = scope.get(CURRENT);
  open.entry = null;
  open.ref = null;
  open.head = null;
  if (!st.library) return changed(st);
  const lib = st.library;
  const imported =
    bytes instanceof Promise
      ? bytes.then((made) => lib.importFile(made, name))
      : lib.importFile(bytes, name);
  const run: Promise<void> = imported
    .then((entry) => {
      if (open.opening !== run) return;
      open.entry = entry;
      open.head = entry.head;
    })
    .catch((err: unknown) =>
      console.warn(`library: could not keep ${name}:`, err),
    )
    .finally(() => {
      if (open.opening === run) open.opening = null;
      changed(st);
    });
  open.opening = run;
  changed(st);
}

/** How a save goes into the library. */
export interface LibraryCommit {
  /** What its version is called in the history. Default "Save". */
  message?: string;
  /** Go on from this version instead of the one the document was opened
   *  at: the person said to save over it. */
  onto?: string;
  /** Keep the bytes as a library document of their own, which the open
   *  document is from then on. */
  separate?: boolean;
}

/** A save: commits the saved bytes to the open document's repository (making
 *  one for a document that has none yet). Null when there is no library. A
 *  result with `moved` wrote nothing: the document has a newer version than
 *  the one that was opened, and the person decides. */
export async function commitSave(
  scope: EditorScope,
  bytes: Uint8Array,
  name: string,
  { message = "Save", onto, separate = false }: LibraryCommit = {},
): Promise<LibrarySave | null> {
  const st = scope.get(LIBRARY);
  const open = scope.get(CURRENT);
  if (!st.library) return null;
  if (open.opening) await open.opening;
  if (!open.entry || separate) {
    // A blank document's first save is no import: its timeline starts at
    // the first checkpoint the user keeps (editor ADR 1234).
    const entry = await st.library.importFile(bytes, name, {
      checkpoint: false,
    });
    open.entry = entry;
    open.ref = null;
    open.head = entry.head;
    changed(st);
    return { head: entry.head ?? "", changed: true };
  }
  // A layout variant saves on its own ref (editor ADR 1235); main's head
  // is what the entry records.
  const { entry, ref } = open;
  const result = await st.library.save(
    entry.id,
    bytes,
    message,
    ref ?? "main",
    onto ?? open.head,
  );
  if (result.moved) return result;
  open.head = result.head;
  open.entry = {
    ...entry,
    ...(ref ? {} : { head: result.head }),
    updatedAt: Date.now(),
  };
  changed(st);
  return result;
}
