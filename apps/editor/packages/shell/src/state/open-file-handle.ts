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
import { scoped, type EditorScope } from "./editor-scope";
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

const HANDLE = scoped("openFileHandle", () => ({
  current: null as WritableFileHandle | null,
  /** The name of the imported source the open document came from, while
   *  it has no `.paged` destination yet; null for every other document. */
  imported: null as string | null,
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
}

/** The handles picked files were read through, until their load lands. */
const pending = new WeakMap<File, WritableFileHandle>();

/** `file` was picked through `handle` (File ▸ Open…, Open recent). Save
 *  writes back to it once the file's load lands (`commitOpenedFile`), and
 *  only when it is a `.paged`; until then the open document keeps its own
 *  destination. Returns `file`. */
export function pendWriteBackHandle(
  file: File,
  handle: WritableFileHandle,
): File {
  if (writesBackTo(file.name)) pending.set(file, handle);
  return file;
}

/** What a landed load opened: the file the engine read (`null`: no file,
 *  a blank document), and whether it is the library's own document. */
export interface OpenedFile {
  file: File | null;
  /** A document of the local library: its saves commit there, and it is
   *  no imported source. */
  library?: boolean;
}

/**
 * A load landed in `scope`: its document saves to the handle its file was
 * picked through (`pendWriteBackHandle`), else to no file. A file that is
 * no `.paged` makes the document an imported source, whose first save
 * asks for a `.paged` destination. The loader calls it beside
 * `declareDocumentSource`, and nothing earlier moves the destination.
 */
export function commitOpenedFile(scope: EditorScope, opened: OpenedFile): void {
  const state = scope.get(HANDLE);
  const file = opened.file;
  state.current = file && !opened.library ? (pending.get(file) ?? null) : null;
  state.imported =
    file && !opened.library && !writesBackTo(file.name) ? file.name : null;
}

/** The imported source `scope`'s document came from while it has no
 *  `.paged` destination (its first save asks for one); null otherwise. */
export function importedSourceName(scope: EditorScope): string | null {
  const state = scope.get(HANDLE);
  return state.current ? null : state.imported;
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
  const picker = (
    globalThis as {
      showSaveFilePicker?: (o: unknown) => Promise<WritableFileHandle>;
    }
  ).showSaveFilePicker;
  const underAutomation =
    typeof navigator !== "undefined" &&
    (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  if (typeof picker !== "function" || underAutomation)
    return { kind: "unavailable" };
  return picker({
    suggestedName,
    excludeAcceptAllOption: true,
    types: [{ description, accept: { "application/x-paged+zip": [".paged"] } }],
  }).then(
    (handle): DestinationChoice =>
      writesBackTo(handle.name)
        ? { kind: "picked", handle }
        : { kind: "unavailable" },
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
      readonly code: "permission-denied" | "file-missing" | "write-failed";
      readonly detail: string | null;
    };

function failureCode(
  err: unknown,
): "permission-denied" | "file-missing" | "write-failed" {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "permission-denied";
  if (name === "NotFoundError") return "file-missing";
  return "write-failed";
}

/** Write bytes back to the opened file, and say what happened.
 *
 *  `no-target` when there is no handle (a blank document, a drop, the
 *  input fallback); `failed` when the user declines the permission prompt,
 *  the file was moved or removed, or the write throws. Either way the
 *  caller must not report a save to the file that did not happen. */
export async function writeBackToOpenFile(
  scope: EditorScope,
  bytes: Uint8Array,
  mimeType: string,
): Promise<WriteBackResult> {
  const handle = getOpenFileHandle(scope);
  if (!handle) return { kind: "no-target" };
  const name = handle.name;
  try {
    // Permission can lapse between sessions even though the handle
    // survives, so ask rather than assume. `queryPermission` is absent
    // on some builds; treat absence as "try and see".
    const state = await handle.queryPermission?.({ mode: "readwrite" });
    if (state === "prompt") {
      const granted = await handle.requestPermission?.({ mode: "readwrite" });
      if (granted !== "granted")
        return {
          kind: "failed",
          name,
          code: "permission-denied",
          detail: null,
        };
    } else if (state === "denied") {
      return { kind: "failed", name, code: "permission-denied", detail: null };
    }
    const writable = await handle.createWritable();
    // Copy through a Blob so the mime type rides along and the caller's
    // buffer is not detached by the write.
    await writable.write(new Blob([bytes.slice()], { type: mimeType }));
    await writable.close();
    // Editor ADR 264 — the file changed under the editor's own hand: a
    // grant remembered for the document it holds keeps holding.
    const written = await (handle as unknown as { getFile?(): Promise<File> })
      .getFile?.()
      .catch(() => null);
    if (written)
      noteFileWritten(scope, handle, {
        lastModified: written.lastModified,
        size: written.size,
      });
    return { kind: "written", name };
  } catch (err) {
    // A revoked permission, a removed file, a locked file. The caller
    // downloads instead — never silently "succeeds".
    return {
      kind: "failed",
      name,
      code: failureCode(err),
      detail: err instanceof Error ? `${err.name}: ${err.message}` : null,
    };
  }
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
