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

// A question the app asks and a dialog of the shell renders: the queue
// between the two, one per editor. The asker gets the answer as a promise,
// or null while no dialog is mounted (a unit test, a host that renders no
// shell), and then decides itself.

import { scoped, type EditorScope } from "./editor-scope";

/** A question waiting for its answer. */
export type PendingQuestion<Request, Answer> = Request & {
  readonly id: number;
  /** Settle the question; the first answer wins. */
  answer(answer: Answer): void;
};

export interface Question<Request, Answer> {
  /** Ask. Null when no dialog is mounted. */
  ask(scope: EditorScope, request: Request): Promise<Answer> | null;
  /** The question waiting for its answer, oldest first. */
  current(scope: EditorScope): PendingQuestion<Request, Answer> | null;
  subscribe(scope: EditorScope, listener: () => void): () => void;
  /** The dialog that renders the question. Returns the detach; the last
   *  surface to go gives the open questions the safe answer. */
  attach(scope: EditorScope): () => void;
}

/** Define a question. Call once, at module scope. `safe` is the answer that
 *  changes nothing. */
export function defineQuestion<Request extends object, Answer>(
  name: string,
  safe: Answer,
): Question<Request, Answer> {
  const STORE = scoped(name, () => ({
    seq: 0,
    surfaces: 0,
    queue: [] as PendingQuestion<Request, Answer>[],
    listeners: new Set<() => void>(),
  }));
  return {
    ask(scope, request) {
      const st = scope.get(STORE);
      if (st.surfaces === 0) return null;
      const changed = () => {
        for (const l of [...st.listeners]) l();
      };
      return new Promise((resolve) => {
        const pending: PendingQuestion<Request, Answer> = {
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
    },
    current: (scope) => scope.get(STORE).queue[0] ?? null,
    subscribe(scope, listener) {
      const { listeners } = scope.get(STORE);
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    attach(scope) {
      const st = scope.get(STORE);
      st.surfaces += 1;
      let attached = true;
      return () => {
        if (!attached) return;
        attached = false;
        st.surfaces -= 1;
        if (st.surfaces === 0) for (const p of [...st.queue]) p.answer(safe);
      };
    },
  };
}
