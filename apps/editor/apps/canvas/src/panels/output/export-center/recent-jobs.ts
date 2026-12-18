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

// The output jobs used most recently (the brief's 21.08, "Recent presets"):
// each preset the output job takes — in the Export PDF dialog, Output
// readiness, the Export center or Outputs — moves to the front. Per
// editor, kept while it runs.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  readOutputJob,
  scoped,
  subscribeOutputJob,
  useScoped,
  type EditorScope,
} from "@paged-media/shell";

const KEEP = 4;

const RECENT = scoped("recentOutputJobs", (scope) => {
  const store = createValueStore<readonly string[]>([]);
  const note = () => {
    const preset = readOutputJob(scope).preset;
    if (preset === "custom") return;
    const list = store.get();
    if (list[0] === preset) return;
    store.set([preset, ...list.filter((p) => p !== preset)].slice(0, KEEP));
  };
  note();
  subscribeOutputJob(scope, note);
  return store;
});

/** Start keeping `scope`'s recent jobs (the app does, once). */
export function watchRecentJobs(scope: EditorScope): void {
  scope.get(RECENT);
}

/** The recent jobs' preset ids, the latest first. */
export function useRecentJobs(): readonly string[] {
  const store = useScoped(RECENT);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
