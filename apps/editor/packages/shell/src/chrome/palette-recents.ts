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

// The command palette's Recent group: the commands last run from it, kept
// per editor where the editor keeps its settings (state/storage.ts, the
// host's adapter in an embed). Setting `paged.palette.recents.v1` of
// scripts/settings-inventory.json. "Clear recents" (Direct Layout 12.30)
// removes this key and nothing else: saved actions, presets, the library
// and the document's history are other keys.

import { useSyncExternalStore } from "react";

import { scoped, useScoped, type EditorScope } from "../state/editor-scope";
import { editorStorage, type StorageAdapter } from "../state/storage";

/** Recently-run command ids, most recent first. */
const RECENTS_KEY = "paged.palette.recents.v1";
const RECENTS_MAX = 5;

/** The stored list, read with a shape check: an unreadable or ill-typed
 *  value reads as empty, a non-string entry is dropped. */
export function parseRecents(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

/** One editor's recents. */
export interface PaletteRecents {
  /** The stored value as it is (a stable snapshot for React). */
  raw(): string | null;
  /** The ids, most recent first. */
  list(): string[];
  /** `id` to the front; at most five, no duplicates. */
  push(id: string): void;
  /** Forget them all (removes the key). */
  clear(): void;
  subscribe(listener: () => void): () => void;
}

function createRecents(storage: () => StorageAdapter): PaletteRecents {
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };
  const raw = () => {
    try {
      return storage().getItem(RECENTS_KEY);
    } catch {
      return null;
    }
  };
  return {
    raw,
    list: () => parseRecents(raw()),
    push(id) {
      const next = [id, ...parseRecents(raw()).filter((x) => x !== id)].slice(
        0,
        RECENTS_MAX,
      );
      try {
        storage().setItem(RECENTS_KEY, JSON.stringify(next));
      } catch {
        /* convenience only */
      }
      changed();
    },
    clear() {
      try {
        storage().removeItem(RECENTS_KEY);
      } catch {
        /* convenience only */
      }
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const RECENTS = scoped("paletteRecents", (scope) =>
  // The adapter is read at each call: a host may set it after the scope
  // was first asked for something else.
  createRecents(() => editorStorage(scope)),
);

/** `scope`'s palette recents. */
export function paletteRecentsOf(scope: EditorScope): PaletteRecents {
  return scope.get(RECENTS);
}

/** This editor's recent command ids, most recent first, as they change. */
export function usePaletteRecents(): {
  ids: string[];
  recents: PaletteRecents;
} {
  const recents = useScoped(RECENTS);
  const raw = useSyncExternalStore(recents.subscribe, recents.raw, () => null);
  return { ids: parseRecents(raw), recents };
}
