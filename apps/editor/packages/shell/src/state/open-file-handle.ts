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

// A5 — the handle of the file the document was opened from, so Save can
// write back to it.
//
// Until now every save minted a Blob and clicked an `<a download>`. That
// is a save-AS, dressed as a save: the second `Cmd+S` produced
// "document (1).paged", the third "document (2).paged", and the file the
// user opened was never touched. Combined with there being no autosave,
// "Save" was the one word in the app that did not mean what it says.
//
// The File System Access API gives a real handle, and the app already
// requires a Chromium-class browser (WebGPU + SharedArrayBuffer +
// OffscreenCanvas), so this is not a portability regression — it is
// available wherever the editor runs at all.
//
// A STORE IN THE EDITOR'S SCOPE, not a context. The writer is the shell's
// file picker and the reader is the canvas app's save command, and
// threading a handle between them through React state would mean a
// provider that exists for one value that never renders anything. It also
// has to survive a dock close/reopen, which the scope (the editor's
// lifetime) does for free. Per editor (plan task E1): each editor saves
// back to the file IT opened.
//
// BOUND WHEN THE LOAD LANDS, NOT WHEN THE FILE IS PICKED (Direct Layout
// R01, editor ADR 1248). The picker hands the handle over WITH the file
// (`pendWriteBackHandle`, a WeakMap keyed by the `File`, as the document
// source is), and the loader commits it beside the document's source once
// the engine took the bytes (`commitOpenedFile`). Until then the open
// document keeps its own destination: a picker that was cancelled, a
// replace question answered Cancel, a load that failed or that another
// one superseded change nothing, and the question's Save writes the open
// document to ITS file, never into the one picked to replace it. Every
// landed load commits, so a document that came from no handle (New, a
// drop, the `<input type=file>` fallback, the library, a recovered copy)
// has none: a stale handle would write the NEW document over the OLD
// file, silently and with no undo. That failure is worse than no feature,
// so absence is the safe default everywhere it is unclear.
//
// AN IMPORTED SOURCE IS NEVER A DESTINATION (ADR 1248, A5). Save writes
// `.paged` bytes, so only a `.paged` keeps its handle (`writesBackTo`). A
// document opened from anything else (an IDML package, a PDF, a Word
// file) is an imported source: its first save asks for a `.paged`
// destination (`pickPagedDestination`), and the imported file stays as it
// was.

import { noteFileWritten } from "./document-source";
import { documentInPlace } from "./documents/running-save";
import { documentScoped, type EditorScope } from "./editor-scope";
import { writesBackTo } from "./picker-types";

/** The subset of FileSystemFileHandle this uses. Declared rather than
 *  relying on lib.dom, whose typings for the File System Access API vary
 *  by TS version. */
export interface WritableFileHandle {
  readonly name: string;
  createWritable(): Promise<{
    write(data: BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
  queryPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(d: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

/** The file as this editor last read or wrote it: a save that finds it
 *  otherwise finds it changed on disk (Direct Layout 13.12). */
interface KnownFile {
  readonly lastModified: number;
  readonly size: number;
}

/** The revision of the document the destination file holds (the edits
 *  since it was opened; 0: as it was opened) and when it was written. */
export interface FileRevision {
  readonly name: string;
  readonly revision: number;
  readonly at: number;
}

const HANDLE = documentScoped("openFileHandle", () => ({
  current: null as WritableFileHandle | null,
  /** The name of the imported source the open document came from, while
   *  it has no `.paged` destination yet; null for every other document. */
  imported: null as string | null,
  /** The user chose this browser's library as the only destination
   *  (Save a working copy, 13.11): a save keeps a version there and hands
   *  the browser no download. */
  library: false,
  /** The user answered the first save's question where the browser can only
   *  hand out downloads: later saves download, and ask nothing. */
  download: false,
  known: null as KnownFile | null,
  written: null as FileRevision | null,
}));

/** Remember the file `scope`'s document saves to. `null` clears it. Either
 *  way the document no longer waits for a first destination: it has one,
 *  or it is closed. */
export function setOpenFileHandle(
  scope: EditorScope,
  handle: WritableFileHandle | null,
): void {
  const state = scope.get(HANDLE);
  state.current = handle;
  state.imported = null;
  state.library = false;
  state.download = false;
  state.known = null;
  state.written = null;
}

/** The library is the destination of `scope`'s document (Save a working
 *  copy ▸ Browser library): no file, no download. */
export function setLibraryDestination(scope: EditorScope): void {
  setOpenFileHandle(scope, null);
  scope.get(HANDLE).library = true;
}

/** Does `scope`'s document save to the library alone? */
export function savesToLibraryOnly(scope: EditorScope): boolean {
  const state = scope.get(HANDLE);
  return state.library && state.current === null;
}

/** `scope`'s document was saved as a download, the only answer a browser
 *  without a save picker has: it is not asked where again. */
export function setDownloadDestination(scope: EditorScope): void {
  scope.get(HANDLE).download = true;
}

/** Does `scope`'s document save as a download? Only while the browser has
 *  no better answer to offer. */
export function savesAsDownload(scope: EditorScope): boolean {
  const state = scope.get(HANDLE);
  return state.download && state.current === null && !canChooseSaveLocation();
}

/** The revision the destination file holds, or null when the document
 *  has no file (or nothing is known of it). */
export function fileRevisionOf(scope: EditorScope): FileRevision | null {
  const state = scope.get(HANDLE);
  return state.current ? state.written : null;
}

/** The handles picked files were read through, until their load lands. */
const pending = new WeakMap<File, WritableFileHandle>();

/** `file` was picked through `handle` (File ▸ Open…, Open recent). Save
 *  writes back to it once the file's load lands (`commitOpenedFile`), and
 *  only when it is a `.paged` or a file of the application's own kind;
 *  until then the open document keeps its own destination. Returns
 *  `file`. */
export function pendWriteBackHandle(
  file: File,
  handle: WritableFileHandle,
): File {
  pending.set(file, handle);
  return file;
}

/** What a landed load opened: the file the engine read (`null`: no file,
 *  a blank document), and whether it is the library's own document. */
export interface OpenedFile {
  file: File | null;
  /** A document of the local library: its saves go there, asking nothing,
   *  and it is no imported source. */
  library?: boolean;
  /** A file of the application's document kind (editor ADR 1266), which
   *  Save writes in its own format. */
  own?: boolean;
}

/**
 * A load landed in `scope`: its document saves to the handle its file was
 * picked through (`pendWriteBackHandle`), a document of the local library
 * to that library, and any other to nothing yet: its first save asks. A
 * file that is no `.paged` makes the document an imported source, which the
 * question names. The loader calls it beside
 * `declareDocumentSource`, and nothing earlier moves the destination.
 */
export function commitOpenedFile(scope: EditorScope, opened: OpenedFile): void {
  const state = scope.get(HANDLE);
  const file = opened.file;
  const ours = file !== null && (opened.own || writesBackTo(file.name));
  state.current =
    file && ours && !opened.library ? (pending.get(file) ?? null) : null;
  state.imported = file && !opened.library && !ours ? file.name : null;
  state.library = opened.library === true;
  state.download = false;
  // The file as it was read: the revision it holds is the one opened.
  state.known =
    state.current && file
      ? { lastModified: file.lastModified, size: file.size }
      : null;
  state.written =
    state.current && file
      ? { name: state.current.name, revision: 0, at: file.lastModified }
      : null;
}

/** The imported source `scope`'s document came from while it has no
 *  `.paged` destination (its first save asks for one); null otherwise. */
export function importedSourceName(scope: EditorScope): string | null {
  const state = scope.get(HANDLE);
  return state.current ? null : state.imported;
}

/** True when the platform can ask where a new file goes
 *  (`showSaveFilePicker`) and nothing keeps it from asking. Where it
 *  cannot, a save of a copy is a download, and the dialog says so by name
 *  (Direct Layout 13.11). */
export function canChooseSaveLocation(): boolean {
  const picker = (globalThis as { showSaveFilePicker?: unknown })
    .showSaveFilePicker;
  const underAutomation =
    typeof navigator !== "undefined" &&
    (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  return typeof picker === "function" && !underAutomation;
}

/** Where a save of an imported source may go: the `.paged` file the user
 *  chose, no answer (the user cancelled: nothing is saved), or no way to
 *  ask (the platform has no save picker: the save downloads). */
export type DestinationChoice =
  | { readonly kind: "picked"; readonly handle: WritableFileHandle }
  | { readonly kind: "cancelled" }
  | { readonly kind: "unavailable" };

/**
 * Ask the user where a `.paged` goes (`showSaveFilePicker`). Called from
 * the save gesture, before any other await of note, while the platform
 * still counts the press as the user's. Not under automation, where a
 * native dialog cannot be answered (the open picker's reason, PagedShell).
 * A destination that is no `.paged` is never written: it reads as no way
 * to ask, and the save downloads.
 */
export async function pickPagedDestination(
  suggestedName: string,
  description: string,
): Promise<DestinationChoice> {
  const choice = await pickFileDestination(suggestedName, {
    description,
    mimeType: "application/x-paged+zip",
    extension: ".paged",
  });
  return choice.kind === "picked" && !writesBackTo(choice.handle.name)
    ? { kind: "unavailable" }
    : choice;
}

/**
 * Ask the user where a file goes (`showSaveFilePicker`): an exported PDF,
 * say (Direct Layout 13.19), or a document in one of several formats, the
 * first one suggested. The same rules as
 * `pickPagedDestination`: from the gesture, never under automation, and a
 * cancel is an answer (nothing is written), not a failure.
 */
export async function pickFileDestination(
  suggestedName: string,
  ...kinds: { description: string; mimeType: string; extension: string }[]
): Promise<DestinationChoice> {
  const picker = (
    globalThis as {
      showSaveFilePicker?: (o: unknown) => Promise<WritableFileHandle>;
    }
  ).showSaveFilePicker;
  if (typeof picker !== "function" || !canChooseSaveLocation())
    return { kind: "unavailable" };
  return picker({
    suggestedName,
    excludeAcceptAllOption: true,
    types: kinds.map((kind) => ({
      description: kind.description,
      accept: { [kind.mimeType]: [kind.extension] },
    })),
  }).then(
    (handle): DestinationChoice => ({ kind: "picked", handle }),
    (err: unknown): DestinationChoice =>
      (err as { name?: unknown } | null)?.name === "AbortError"
        ? { kind: "cancelled" }
        : // A picker that cannot run here (a sandboxed frame, no user
          // activation left): the save downloads, as it did before.
          { kind: "unavailable" },
  );
}

/** The handle to save back into, or null when the document did not come
 *  from one (a blank document, a drag-drop, or the input fallback). */
export function getOpenFileHandle(
  scope: EditorScope,
): WritableFileHandle | null {
  return scope.get(HANDLE).current;
}

/** True when the platform can hand out real file handles at all. */
export function supportsFileHandles(): boolean {
  return (
    typeof (globalThis as { showOpenFilePicker?: unknown })
      .showOpenFilePicker === "function"
  );
}

/** What a write back to the opened file came to (editor ADR 1203, the
 *  save state): written; no file to write to; or the file is there and
 *  did not take the bytes, and why. */
export type WriteBackResult =
  | { readonly kind: "written"; readonly name: string }
  | { readonly kind: "no-target" }
  | {
      readonly kind: "failed";
      readonly name: string;
      readonly code: WriteFailureCode;
      readonly detail: string | null;
    };

/** Why a file did not take the bytes. `changed-on-disk`: something else
 *  wrote the file since this editor read or wrote it, and the save does
 *  not write over that (Direct Layout 13.12). */
export type WriteFailureCode =
  "permission-denied" | "file-missing" | "write-failed" | "changed-on-disk";

/** How a write back goes about it. */
export interface WriteBackOptions {
  /** The document's revision the bytes hold (edits since it was opened):
   *  the file holds it once written. */
  revision?: number | null;
  /** Ask the file for access even when the platform says it was refused
   *  (Retry access: the person may grant it now). */
  ask?: boolean;
  /** Write even though the file changed on disk (the person chose to
   *  replace it). */
  overwrite?: boolean;
  now?: () => number;
}

function failureCode(err: unknown): WriteFailureCode {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "permission-denied";
  if (name === "NotFoundError") return "file-missing";
  return "write-failed";
}

type HandleWrite =
  | { kind: "written"; file: KnownFile | null }
  | { kind: "failed"; code: WriteFailureCode; detail: string | null };

/** The file as the platform reads it now, or null when it cannot say. */
async function statOf(handle: WritableFileHandle): Promise<KnownFile | null> {
  const file = await (handle as unknown as { getFile?(): Promise<File> })
    .getFile?.()
    .catch(() => null);
  return file ? { lastModified: file.lastModified, size: file.size } : null;
}

/** Write `bytes` into `handle`: access first (asked for when it lapsed,
 *  or always with `ask`), then the on-disk check against `expect`, then
 *  the bytes. Never throws. */
async function writeHandle(
  handle: WritableFileHandle,
  bytes: Uint8Array,
  mimeType: string,
  o: { ask: boolean; expect: KnownFile | null },
): Promise<HandleWrite> {
  try {
    // Permission can lapse between sessions even though the handle
    // survives, so ask rather than assume. `queryPermission` is absent
    // on some builds; treat absence as "try and see".
    const state = await handle.queryPermission?.({ mode: "readwrite" });
    // Retry access (`ask`) asks again even after a refusal: the person
    // may grant it this time.
    if (state === "prompt" || (o.ask && state === "denied")) {
      const granted = await handle.requestPermission?.({ mode: "readwrite" });
      if (granted !== "granted")
        return { kind: "failed", code: "permission-denied", detail: null };
    } else if (state === "denied") {
      return { kind: "failed", code: "permission-denied", detail: null };
    }
    // Direct Layout 13.12 — a file changed elsewhere since this editor
    // read or wrote it is not written over: the person decides.
    if (o.expect) {
      const now = await statOf(handle);
      if (
        now &&
        (now.lastModified !== o.expect.lastModified ||
          now.size !== o.expect.size)
      )
        return { kind: "failed", code: "changed-on-disk", detail: null };
    }
    const writable = await handle.createWritable();
    // Copy through a Blob so the mime type rides along and the caller's
    // buffer is not detached by the write.
    await writable.write(new Blob([bytes.slice()], { type: mimeType }));
    await writable.close();
    return { kind: "written", file: await statOf(handle) };
  } catch (err) {
    // A revoked permission, a removed file, a locked file: the caller
    // says so and never reports a write that did not happen.
    return {
      kind: "failed",
      code: failureCode(err),
      detail: err instanceof Error ? `${err.name}: ${err.message}` : null,
    };
  }
}

/** A write landed in `handle`: remember the file as written and the
 *  revision it holds. */
function noteWritten(
  scope: EditorScope,
  handle: WritableFileHandle,
  file: KnownFile | null,
  o: WriteBackOptions,
): void {
  const state = scope.get(HANDLE);
  state.known = file;
  state.written = {
    name: handle.name,
    revision: o.revision ?? state.written?.revision ?? 0,
    at: (o.now ?? Date.now)(),
  };
  // Editor ADR 264 — the file changed under the editor's own hand: a
  // grant remembered for the document it holds keeps holding.
  if (file) noteFileWritten(scope, handle, file);
}

/** Write bytes back to the opened file, and say what happened.
 *
 *  `no-target` when there is no handle (a blank document, a drop, the
 *  input fallback); `failed` when the user declines the permission prompt,
 *  the file was moved or removed, changed on disk since it was read or
 *  written (unless `overwrite`), or the write throws. Either way the
 *  caller must not report a save to the file that did not happen. */
export async function writeBackToOpenFile(
  scope: EditorScope,
  bytes: Uint8Array,
  mimeType: string,
  options: WriteBackOptions = {},
): Promise<WriteBackResult> {
  const handle = getOpenFileHandle(scope);
  if (!handle) return { kind: "no-target" };
  const name = handle.name;
  const state = scope.get(HANDLE);
  const done = await writeHandle(handle, bytes, mimeType, {
    ask: options.ask === true,
    expect: options.overwrite ? null : state.known,
  });
  if (done.kind === "failed")
    return { kind: "failed", name, code: done.code, detail: done.detail };
  // The destination may have moved while the bytes were written (another
  // load landed): only the file still saved to records the write.
  if (getOpenFileHandle(scope) === handle)
    noteWritten(scope, handle, done.file, options);
  return { kind: "written", name };
}

/**
 * Save a working copy (Direct Layout 13.11): write `bytes` into `handle`,
 * a file the user just chose, and only once the write landed make it the
 * file every later save writes to (`commit`). A write that fails changes
 * no destination: the document keeps its own, the imported source stays
 * unwritten, and the caller reports what happened. Nor does one whose
 * document was replaced while it was written: the file is not the next
 * one's.
 */
export async function writeToChosenFile(
  scope: EditorScope,
  handle: WritableFileHandle,
  bytes: Uint8Array,
  mimeType: string,
  options: WriteBackOptions & { commit: boolean },
): Promise<WriteBackResult> {
  const here = documentInPlace(scope);
  const done = await writeHandle(handle, bytes, mimeType, {
    ask: options.ask === true,
    expect: null,
  });
  if (done.kind === "failed")
    return {
      kind: "failed",
      name: handle.name,
      code: done.code,
      detail: done.detail,
    };
  if (options.commit && here()) {
    setOpenFileHandle(scope, handle);
    noteWritten(scope, handle, done.file, options);
  }
  return { kind: "written", name: handle.name };
}

/** Write bytes back to the opened file: true when it was written.
 *
 *  Returns false when there is no handle, when the platform cannot do
 *  it, or when the user declines the permission prompt — every one of
 *  which means the caller must fall back to a download rather than
 *  report a save that did not happen. */
export async function writeToOpenFile(
  scope: EditorScope,
  bytes: Uint8Array,
  mimeType: string,
): Promise<boolean> {
  return (await writeBackToOpenFile(scope, bytes, mimeType)).kind === "written";
}
