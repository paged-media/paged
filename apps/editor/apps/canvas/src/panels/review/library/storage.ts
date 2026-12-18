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

// Where the open document's saved copy is (the brief's 15.08, "Storage"):
// read from the editor's save state (editor ADR 1203), never assumed. A save
// whose library step failed is no save on this device, a download is a
// request to the browser and no file the editor wrote, a recovery copy is
// no save, and a target that did not take the bytes says so. PURE: the
// panel words what this returns.

import type {
  SaveDestination,
  SaveProblem,
  SaveState,
} from "@paged-media/repository";

/** What the open document's storage is, by its strongest fact. */
export type StorageKind =
  /** In this browser's library: on this device, available offline. */
  | "device"
  /** The document's own file holds the bytes (and no library copy). */
  | "file"
  /** The embedding application took the bytes. */
  | "host"
  /** A paged.server repository took the bytes (and no library copy). */
  | "server"
  /** Only a download was requested: nothing the editor can vouch for. */
  | "download"
  /** A save is running: nothing has landed yet. */
  | "saving"
  /** The last save put nothing anywhere. */
  | "failed"
  /** A recovery copy, restored and not saved since: no save. */
  | "temporary"
  /** Nothing of this document is saved. */
  | "unsaved";

export interface StorageFacts {
  readonly kind: StorageKind;
  /** Every place the last save that landed put the bytes, in its order. */
  readonly copies: readonly SaveDestination[];
  /** That save's library step failed: this device keeps no version of it. */
  readonly libraryMissed: boolean;
  /** The document's own target did not take the last save. */
  readonly unsynced: SaveProblem | null;
  /** Why the last save failed, when it did. */
  readonly failure: SaveProblem | null;
  /** Accepted edits since the last save. */
  readonly dirty: boolean;
  /** When the last save that landed finished (ms), if in this session. */
  readonly savedAt: number | null;
}

/** The storage of the open document. `inLibrary`: the library holds a
 *  version of it (it was opened from there or saved there before). */
export function storageOf(state: SaveState, inLibrary: boolean): StorageFacts {
  const saved = state.saved;
  const copies = saved?.where ?? [];
  const libraryMissed =
    saved?.notes.some((n) => n.kind === "library-failed") ?? false;
  const has = (kind: SaveDestination["kind"]) =>
    copies.some((d) => d.kind === kind);
  const kind: StorageKind = state.running
    ? "saving"
    : state.failure
      ? "failed"
      : saved
        ? has("library")
          ? "device"
          : has("file")
            ? "file"
            : has("host")
              ? "host"
              : has("remote")
                ? "server"
                : "download"
        : state.kind === "recovered"
          ? "temporary"
          : inLibrary
            ? "device"
            : "unsaved";
  return {
    kind,
    copies,
    libraryMissed,
    unsynced: state.kind === "not-synced" ? state.missed : null,
    failure: state.failure,
    dirty: state.dirty,
    savedAt: saved?.at ?? null,
  };
}

/** Does `facts` say this device holds a saved version? Only a library
 *  copy does; a download, a recovery copy and a failed save never do. */
export function savedOnDevice(facts: StorageFacts): boolean {
  return facts.kind === "device";
}
