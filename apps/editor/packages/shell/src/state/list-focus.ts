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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Extensions ADR 348 amendment 4 — `host.shell.openPanel(id, { focus })`:
// the list row the focus returns to when the user comes back to a panel
// from a step it opened (the data workspace's Back to overview). The host
// keeps the request here, per editor; the panel's list that holds the row
// shows it, scrolls it into view, focuses it and marks the request done.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "./editor-scope";

/** One request: the panel, the row's id, the list's search words when
 *  given, and a number that grows with every request (the same row asked
 *  for twice is two requests). */
export interface ListFocusRequest {
  readonly panelId: string;
  readonly id: string;
  readonly query?: string;
  readonly seq: number;
}

const LIST_FOCUS = documentScoped(
  "listFocus",
  (): ValueStore<ListFocusRequest | null> =>
    createValueStore<ListFocusRequest | null>(null),
);
// The editor's last request number: it grows, so a request made after the
// last one was done never repeats its number.
const LIST_FOCUS_SEQ = documentScoped("listFocusSeq", () => ({ last: 0 }));

/** Ask `panelId`'s list that holds row `focus.id` for the focus. */
export function requestListFocus(
  scope: EditorScope,
  panelId: string,
  focus: { id: string; query?: string },
): void {
  const store = scope.get(LIST_FOCUS);
  store.set({
    panelId,
    id: focus.id,
    ...(focus.query !== undefined ? { query: focus.query } : {}),
    seq: ++scope.get(LIST_FOCUS_SEQ).last,
  });
}

/** The request open for `panelId` (null: none), and how its list marks it
 *  done once the row has the focus. */
export function useListFocus(panelId: string | null): {
  request: ListFocusRequest | null;
  done(seq: number): void;
} {
  const store = useScoped(LIST_FOCUS);
  const current = useSyncExternalStore(store.subscribe, store.get, store.get);
  return {
    request: current && current.panelId === panelId ? current : null,
    done(seq) {
      if (store.get()?.seq === seq) store.set(null);
    },
  };
}
