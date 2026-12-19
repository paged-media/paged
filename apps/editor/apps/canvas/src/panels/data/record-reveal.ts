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

// A record to show in the Data panel (Direct Layout 23.02): Reveal record
// on a generated page asks for it by its key, and the Data panel, open or
// opened by the ask, shows the query's tab with that record selected
// (held by its key, Direct Layout 22.06). One ask is pending at a time,
// per editor; the Data panel takes it once it shows it.

import { useSyncExternalStore } from "react";

import {
  documentScoped,
  useScoped,
  type EditorScope,
} from "@paged-media/shell";

import type { RecordKey } from "./data-grid-model";

/** The Data panel's id. */
export const DATA_PANEL_ID = "paged.data";

/** A record to show: its query (the Data panel's tab) and key. */
export interface RecordReveal {
  readonly table: string;
  readonly key: RecordKey;
  /** Counts the asks: the same record asked for again is a new ask. */
  readonly seq: number;
}

export interface RecordRevealStore {
  /** The ask not yet shown, or null. */
  pending(): RecordReveal | null;
  /** Ask the Data panel to show the record `key` of `table`. */
  ask(table: string, key: RecordKey): RecordReveal;
  /** The Data panel shows `reveal`: it is no longer pending. */
  take(reveal: RecordReveal): void;
  subscribe(listener: () => void): () => void;
}

const RECORD_REVEAL = documentScoped(
  "dataRecordReveal",
  (): RecordRevealStore => {
    let pending: RecordReveal | null = null;
    let seq = 0;
    const listeners = new Set<() => void>();
    const changed = () => {
      for (const l of [...listeners]) l();
    };
    return {
      pending: () => pending,
      ask(table, key) {
        pending = { table, key, seq: ++seq };
        changed();
        return pending;
      },
      take(reveal) {
        if (pending !== reveal) return;
        pending = null;
        changed();
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  },
);

/** The editor's record-reveal store (a command, a test). */
export function recordRevealOf(scope: EditorScope): RecordRevealStore {
  return scope.get(RECORD_REVEAL);
}

/** The pending ask, re-rendered as it changes, and the store. */
export function useRecordReveal(): {
  pending: RecordReveal | null;
  store: RecordRevealStore;
} {
  const store = useScoped(RECORD_REVEAL);
  const pending = useSyncExternalStore(
    store.subscribe,
    store.pending,
    store.pending,
  );
  return { pending, store };
}
