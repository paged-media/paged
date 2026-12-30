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

// The save's two questions, per editor (Direct Layout 13.11 and 13.12;
// editor ADR 1203, amended 2026-12-17).
//
//   Save a working copy (13.11). Where the bytes of a document go when it
//     has no `.paged` of its own yet: the first save of a new document or
//     of an imported source (an IDML package, a PDF, a Word file), and
//     File ▸ Save a copy…. The
//     answer is a file the person chose (`showSaveFilePicker`), this
//     browser's library, or, where the browser can only hand out a
//     download, a download it names. The destination becomes the one every
//     later save writes to only after the write landed (the save does
//     that, `writeToChosenFile`); a cancelled question changes nothing.
//
//   Couldn't update file (13.12). The file the document saves to did not
//     take the bytes: permission was refused, the file was moved, or it
//     changed on disk since this editor read or wrote it. The document
//     stays edited, nothing is downloaded behind the person's back, and the
//     question says where the work is: the library's revision, the
//     revision the file still holds, and a download, when one was asked
//     for. Its answers are the app's doors (`setSaveDoors`): Retry access
//     asks the file for access again, Save a copy writes a new file and
//     keeps the original as it is.
//
// The app (the canvas's File ▸ Save, `save-paged.ts`) asks and opens; the
// shell's `SaveWorkingCopyDialog` and `FileConflictDialog` render. With no
// dialog mounted (a unit test, a host that renders no shell) the working
// copy question is not asked here and the caller asks the platform's picker
// itself.

import type { SaveFailureCode, SaveState } from "@paged-media/repository";

import { documentScoped, scoped, type EditorScope } from "./editor-scope";
import {
  fileRevisionOf,
  getOpenFileHandle,
  importedSourceName,
  savesAsDownload,
  savesToLibraryOnly,
  type FileRevision,
  type WritableFileHandle,
} from "./open-file-handle";
import { saveStateOf } from "./save-status";

// ── Save a working copy ─────────────────────────────────────────────

/** Why the question is asked. */
export type WorkingCopyPurpose =
  /** The first save of a document with no destination yet. */
  | "first-save"
  /** File ▸ Save a copy…, or Save a copy in Couldn't update file. */
  | "copy";

export interface WorkingCopyRequest {
  readonly purpose: WorkingCopyPurpose;
  /** The imported file the document came from, when it did. */
  readonly source: string | null;
  /** The `.paged` name the picker suggests. */
  readonly suggestedName: string;
  /** Whether the copy becomes the destination of later saves, as the
   *  question starts. */
  readonly futureSaves: boolean;
}

/** Where the person said the bytes go. */
export type WorkingCopyAnswer =
  | {
      readonly kind: "file";
      readonly handle: WritableFileHandle;
      readonly futureSaves: boolean;
    }
  | { readonly kind: "library" }
  /** The browser can only download: a download of `name`, which is no
   *  file the editor can write to again. */
  | { readonly kind: "download"; readonly name: string }
  | { readonly kind: "cancelled" };

export interface PendingWorkingCopy extends WorkingCopyRequest {
  readonly id: number;
  /** Settle the question; the first answer wins. */
  answer(answer: WorkingCopyAnswer): void;
}

// ── Couldn't update file ────────────────────────────────────────────

/** What the app does for Couldn't update file's answers. */
export interface SaveDoors {
  /** Save again, asking the file for access first (Retry access). */
  retry(): Promise<void>;
  /** Save again over a file that changed on disk (Replace file). */
  overwrite(): Promise<void>;
  /** Save a copy: the working copy question, then the write. */
  saveCopy(): Promise<void>;
  /** An embedding host stores the document: a save hands it the bytes and
   *  asks nothing. */
  readonly hostStores?: boolean;
  /** Whether a first save asks where the document goes. False for who
   *  fills a template in or looks at a document: working copies, files and
   *  libraries are the author's, and their save is a download. */
  asksWhere?(): boolean;
  /** Save a document that is in no library yet to this browser's library
   *  as `name`, which later saves write to (18.10: a variant needs its
   *  publication there). */
  toLibrary(name: string): Promise<void>;
}

/** Where the work is when the file did not take it (13.12). */
export interface FileConflict {
  /** Why the file did not take the bytes. */
  readonly code: SaveFailureCode;
  readonly detail: string | null;
  /** The file the document saves to, and the revision it still holds
   *  (null: none of this session's saves reached it). */
  readonly file: {
    readonly name: string;
    readonly revision: number | null;
    readonly writtenAt: number | null;
  };
  /** The library's version, when the save kept one there. */
  readonly library: {
    readonly revision: number | null;
    readonly at: number;
  } | null;
  /** A download the browser was asked for in this session: on this
   *  device, perhaps, but never a file written. */
  readonly download: { readonly name: string; readonly at: number } | null;
  /** Edits the file does not hold (null: not known). */
  readonly unwritten: number | null;
}

/**
 * The conflict the save state and the file's record describe, or null when
 * the last save reached its file (or there is none). `revision` is the
 * document's revision now (edits since it was opened); `download` the last
 * download a save asked for.
 */
export function fileConflictOf(
  save: SaveState,
  file: FileRevision | null,
  revision: number | null,
  download: { name: string; at: number } | null = null,
): FileConflict | null {
  const problem = save.kind === "not-synced" ? save.missed : save.failure;
  if (!problem || problem.target?.kind !== "file") return null;
  const name = problem.target.name;
  const holds = file && file.name === name ? file : null;
  const library = save.saved?.where.some((d) => d.kind === "library")
    ? { revision: save.saved.revision, at: save.saved.at }
    : null;
  return {
    code: problem.code,
    detail: problem.detail,
    file: {
      name,
      revision: holds?.revision ?? null,
      writtenAt: holds?.at ?? null,
    },
    library,
    download,
    unwritten:
      revision === null ? null : Math.max(0, revision - (holds?.revision ?? 0)),
  };
}

// ── the store ───────────────────────────────────────────────────────

interface DialogsState {
  seq: number;
  surfaces: number;
  queue: PendingWorkingCopy[];
  doors: SaveDoors | null;
  readonly listeners: Set<() => void>;
}

/** What one open document's saves came to (editor ADR 1250). */
interface SaveFacts {
  /** Couldn't update file, as it was when it opened; null: closed. */
  conflict: FileConflict | null;
  /** The last download a save asked the browser for, in this session. */
  download: { name: string; at: number } | null;
  readonly listeners: Set<() => void>;
}

const FACTS = documentScoped("saveFacts", (): SaveFacts => ({
  conflict: null,
  download: null,
  listeners: new Set(),
}));

const DIALOGS = scoped("saveDialogs", (): DialogsState => ({
  seq: 0,
  surfaces: 0,
  queue: [],
  doors: null,
  listeners: new Set(),
}));

const notify = (st: { readonly listeners: ReadonlySet<() => void> }): void => {
  for (const l of [...st.listeners]) l();
};

/** Re-read on any change of `scope`'s save dialogs. */
export function subscribeSaveDialogs(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const heard = [scope.get(DIALOGS).listeners, scope.get(FACTS).listeners];
  for (const listeners of heard) listeners.add(listener);
  return () => {
    for (const listeners of heard) listeners.delete(listener);
  };
}

/** The working copy question waiting for its answer, oldest first. */
export function currentWorkingCopy(
  scope: EditorScope,
): PendingWorkingCopy | null {
  return scope.get(DIALOGS).queue[0] ?? null;
}

/** A dialog that renders the working copy question mounts itself here.
 *  Returns the detach; a surface going away answers its questions
 *  Cancel. */
export function attachWorkingCopySurface(scope: EditorScope): () => void {
  const st = scope.get(DIALOGS);
  st.surfaces += 1;
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    st.surfaces -= 1;
    if (st.surfaces === 0)
      for (const p of [...st.queue]) p.answer({ kind: "cancelled" });
  };
}

/**
 * Ask where the bytes go (13.11). Null when no dialog is mounted: the
 * caller asks the platform's picker itself.
 */
export function askWorkingCopy(
  scope: EditorScope,
  request: WorkingCopyRequest,
): Promise<WorkingCopyAnswer> | null {
  const st = scope.get(DIALOGS);
  if (st.surfaces === 0) return null;
  return new Promise<WorkingCopyAnswer>((resolve) => {
    const id = ++st.seq;
    st.queue.push({
      ...request,
      id,
      answer(answer) {
        const at = st.queue.findIndex((p) => p.id === id);
        if (at === -1) return;
        st.queue.splice(at, 1);
        resolve(answer);
        notify(st);
      },
    });
    notify(st);
  });
}

/** Register the app's answers to Couldn't update file. Returns the
 *  unregister. */
export function setSaveDoors(scope: EditorScope, doors: SaveDoors): () => void {
  const st = scope.get(DIALOGS);
  st.doors = doors;
  notify(st);
  return () => {
    if (st.doors !== doors) return;
    st.doors = null;
    notify(st);
  };
}

/** The app's answers to Couldn't update file, if it registered them. */
export function saveDoorsOf(scope: EditorScope): SaveDoors | null {
  return scope.get(DIALOGS).doors;
}

/**
 * Show Couldn't update file (a save's file write failed, or the save
 * status's Review…): the conflict as the save state, the file's record and
 * the last download describe it now, with `revision` the document's
 * revision (edits since it was opened; null: not known). False when there
 * is no conflict to show.
 */
export function openFileConflict(
  scope: EditorScope,
  revision: number | null,
): boolean {
  const st = scope.get(FACTS);
  const conflict = fileConflictOf(
    saveStateOf(scope).get(),
    fileRevisionOf(scope),
    revision,
    st.download,
  );
  st.conflict = conflict;
  notify(st);
  return conflict !== null;
}

export function closeFileConflict(scope: EditorScope): void {
  const st = scope.get(FACTS);
  if (st.conflict === null) return;
  st.conflict = null;
  notify(st);
}

/** Couldn't update file as it opened, or null while it is closed. */
export function currentFileConflict(scope: EditorScope): FileConflict | null {
  return scope.get(FACTS).conflict;
}

/** A save asked the browser for a download of `name`: a request, not a
 *  file written (Direct Layout 13.12, 13.19). */
export function noteDownloadRequested(
  scope: EditorScope,
  name: string,
  at: number = Date.now(),
): void {
  const st = scope.get(FACTS);
  st.download = { name, at };
  notify(st);
}

/** The last download this document's saves asked for, if any. */
export function lastDownloadRequest(
  scope: EditorScope,
): { name: string; at: number } | null {
  return scope.get(FACTS).download;
}

// ── where a save goes ───────────────────────────────────────────────

/** Where the next save of `scope`'s document writes (Save before
 *  opening? names it, 13.14). */
export type SaveTarget =
  /** The file it was opened from, or the one chosen for it. */
  | { readonly kind: "file"; readonly name: string }
  /** No destination yet: the save asks for one first. `source` is the
   *  imported file the document came from, or null. */
  | { readonly kind: "ask"; readonly source: string | null }
  /** This browser's library alone. */
  | { readonly kind: "library" }
  /** The embedding host's save. */
  | { readonly kind: "host" }
  /** The browser can only hand out downloads, and the question was
   *  answered; or the session is not asked (`SaveDoors.asksWhere`): this
   *  browser's library, and a download. */
  | { readonly kind: "download" };

export function saveTargetOf(scope: EditorScope): SaveTarget {
  if (saveDoorsOf(scope)?.hostStores) return { kind: "host" };
  const handle = getOpenFileHandle(scope);
  if (handle) return { kind: "file", name: handle.name };
  if (savesToLibraryOnly(scope)) return { kind: "library" };
  if (savesAsDownload(scope) || saveDoorsOf(scope)?.asksWhere?.() === false)
    return { kind: "download" };
  return { kind: "ask", source: importedSourceName(scope) };
}
