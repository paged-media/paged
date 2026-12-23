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

// "Some work is not in the document" (editor ADR 1257). Before a save, a
// copy or a switch, the modules that keep work outside the document (an
// open image, cells just typed) put it in. When one of them cannot, going
// on without a word loses that work in a file that says "Saved": this asks
// instead. The app's `prepareDocument` asks, the shell's
// `UnpreparedDialog` renders.

import { scoped, type EditorScope } from "./editor-scope";

/** What the document was being prepared for. */
export type PreparePurpose =
  /** File ▸ Save. */
  | "save"
  /** File ▸ Save a copy…. */
  | "copy"
  /** The embedding host takes the bytes. */
  | "host"
  /** Another document comes on screen. */
  | "switch";

export interface UnpreparedRequest {
  readonly purpose: PreparePurpose;
  /** Why, in each module's words; empty when none gave a reason in time. */
  readonly reasons: readonly string[];
}

/** `proceed`: on with the document's last committed state. A save then
 *  writes a copy, and the document stays unsaved. */
export type UnpreparedAnswer = "retry" | "keep" | "proceed";

export interface PendingUnprepared extends UnpreparedRequest {
  readonly id: number;
  /** Settle the question; the first answer wins. */
  answer(answer: UnpreparedAnswer): void;
}

const UNPREPARED = scoped("unprepared", () => ({
  seq: 0,
  surfaces: 0,
  queue: [] as PendingUnprepared[],
  listeners: new Set<() => void>(),
}));

export function subscribeUnprepared(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const { listeners } = scope.get(UNPREPARED);
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The question waiting for its answer, oldest first. */
export function currentUnprepared(
  scope: EditorScope,
): PendingUnprepared | null {
  return scope.get(UNPREPARED).queue[0] ?? null;
}

/** The dialog that renders the question. Returns the detach; a surface
 *  going away answers Keep editing. */
export function attachUnpreparedSurface(scope: EditorScope): () => void {
  const st = scope.get(UNPREPARED);
  st.surfaces += 1;
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    st.surfaces -= 1;
    if (st.surfaces === 0) for (const p of [...st.queue]) p.answer("keep");
  };
}

/** Ask. Null when no dialog is mounted. */
export function askUnprepared(
  scope: EditorScope,
  request: UnpreparedRequest,
): Promise<UnpreparedAnswer> | null {
  const st = scope.get(UNPREPARED);
  if (st.surfaces === 0) return null;
  const changed = () => {
    for (const l of [...st.listeners]) l();
  };
  return new Promise((resolve) => {
    const pending: PendingUnprepared = {
      ...request,
      id: ++st.seq,
      answer(answer) {
        const at = st.queue.indexOf(pending);
        if (at === -1) return;
        st.queue.splice(at, 1);
        resolve(answer);
        changed();
      },
    };
    st.queue.push(pending);
    changed();
  });
}
