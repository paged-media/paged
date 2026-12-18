/*
 * This file is part of paged (https://paged.media).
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

// The Direct Layout bar's live state (editor ADR 1254): what a draw tool
// knows while it is in hand and the bar shows beside it (the anchor it
// points at, the region it would fill). One small store per kind of
// fact, created per activation of the bundle, so two editors on one page
// never share one.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { useSyncExternalStore } from "react";

/** One value and who hears it change. */
export interface BarStore<T> {
  get(): T;
  set(next: T): void;
  subscribe(listener: () => void): () => void;
}

export function createBarStore<T>(initial: T): BarStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** A store's value, followed. */
export function useBarStore<T>(store: BarStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** A store read from the document while it is shown. */
export type LiveRead<T> = BarStore<T> & { refresh(): void };

/**
 * A value read from the document while someone shows it: the first
 * subscriber starts the sources (`watch`) and the read, the last one
 * stops them, so a bar nobody shows costs nothing. Every change a source
 * reports reads again; a read that finishes after a newer one started is
 * dropped.
 */
export function createLiveRead<T>(
  initial: T,
  read: () => Promise<T>,
  watch: (changed: () => void) => () => void,
): LiveRead<T> {
  const store = createBarStore<T>(initial);
  let users = 0;
  let stop: (() => void) | null = null;
  let generation = 0;
  const refresh = () => {
    const mine = ++generation;
    void read().then(
      (value) => {
        if (mine === generation) store.set(value);
      },
      () => {
        if (mine === generation) store.set(initial);
      },
    );
  };
  return {
    get: store.get,
    set: store.set,
    refresh,
    subscribe(listener) {
      const off = store.subscribe(listener);
      if (users++ === 0) {
        stop = watch(refresh);
        refresh();
      }
      return () => {
        off();
        if (--users === 0) {
          stop?.();
          stop = null;
          generation++;
        }
      };
    },
  };
}

/** The selection as the last change announced it, per host: a change is
 *  announced before `selection.get()` answers the new ids, so a read the
 *  announcement starts takes the ids from it. */
const announced = new WeakMap<BundleHost, readonly ElementId[]>();

/** The selection now (the announced ids, else `selection.get()`). */
export function selectionNow(host: BundleHost): readonly ElementId[] {
  return announced.get(host) ?? host.selection.get();
}

/** Call `changed` on every selection and document change; answers the
 *  stop. */
export function watchSelectionAndDocument(
  host: BundleHost,
  changed: () => void,
  /** Hears a selection change before the read it starts. */
  selected?: () => void,
): () => void {
  const subs = [
    host.selection.onDidChange((ids) => {
      announced.set(host, ids);
      selected?.();
      changed();
    }),
    host.document.onDidChange(changed),
  ];
  return () => {
    subs.forEach((s) => s.dispose());
    // Unheard from now on: the next read asks the selection itself.
    announced.delete(host);
  };
}
