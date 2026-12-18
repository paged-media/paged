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

// A folder the user picks (the File System Access API's
// `showDirectoryPicker`): the door Package for handoff writes its folder
// through and reads linked files from (Direct Layout 13.22). The browser
// gives the editor no path, only the handle; where the platform has no
// picker, or a native dialog cannot be answered (automation), there is no
// folder to ask for and the caller says so.

/** The subset of FileSystemFileHandle this uses. Declared rather than
 *  relying on lib.dom, whose typings of the File System Access API vary by
 *  TS version. */
export interface FolderFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>;
  createWritable(): Promise<{
    write(data: BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
}

/** The subset of FileSystemDirectoryHandle this uses. */
export interface FolderHandle {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FolderHandle>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FolderFileHandle>;
  values(): AsyncIterable<FolderHandle | FolderFileHandle>;
}

type Picker = (options?: {
  mode?: "read" | "readwrite";
  id?: string;
}) => Promise<FolderHandle>;

function pickerOf(): Picker | null {
  const picker = (globalThis as { showDirectoryPicker?: unknown })
    .showDirectoryPicker;
  const underAutomation =
    typeof navigator !== "undefined" &&
    (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  return typeof picker === "function" && !underAutomation
    ? (picker as Picker)
    : null;
}

/** True when the platform can ask for a folder and nothing keeps it from
 *  asking. */
export function canChooseFolder(): boolean {
  return pickerOf() !== null;
}

/** What asking for a folder gave: the folder, no answer (the user
 *  cancelled), or no way to ask. */
export type FolderChoice =
  | { readonly kind: "picked"; readonly folder: FolderHandle }
  | { readonly kind: "cancelled" }
  | { readonly kind: "unavailable" };

/** Ask the user for a folder, to read from or to write into. Called from
 *  the gesture, while the platform still counts it as the user's. */
export async function pickFolder(
  mode: "read" | "readwrite",
  id?: string,
): Promise<FolderChoice> {
  const picker = pickerOf();
  if (!picker) return { kind: "unavailable" };
  return picker({ mode, ...(id ? { id } : {}) }).then(
    (folder): FolderChoice => ({ kind: "picked", folder }),
    (err: unknown): FolderChoice =>
      (err as { name?: unknown } | null)?.name === "AbortError"
        ? { kind: "cancelled" }
        : { kind: "unavailable" },
  );
}

/** Whether `folder` holds nothing. */
export async function folderIsEmpty(folder: FolderHandle): Promise<boolean> {
  for await (const _ of folder.values()) return false;
  return true;
}

/** Write `bytes` at `path` (folder names, then the file's) inside
 *  `folder`, making the folders on the way. */
export async function writeInFolder(
  folder: FolderHandle,
  path: readonly string[],
  bytes: Uint8Array | string,
): Promise<void> {
  let dir = folder;
  for (const name of path.slice(0, -1))
    dir = await dir.getDirectoryHandle(name, { create: true });
  const file = await dir.getFileHandle(path[path.length - 1]!, {
    create: true,
  });
  const out = await file.createWritable();
  await out.write(
    typeof bytes === "string"
      ? new TextEncoder().encode(bytes)
      : (bytes.slice() as Uint8Array<ArrayBuffer>),
  );
  await out.close();
}

/** Every file directly in `folder`, by name. */
export async function filesInFolder(
  folder: FolderHandle,
): Promise<Map<string, FolderFileHandle>> {
  const out = new Map<string, FolderFileHandle>();
  for await (const entry of folder.values())
    if (entry.kind === "file") out.set(entry.name, entry);
  return out;
}

/** The bytes of a file the folder holds. */
export async function readFolderFile(
  file: FolderFileHandle,
): Promise<Uint8Array> {
  return new Uint8Array(await (await file.getFile()).arrayBuffer());
}
