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

// One editor per element, the one created last (editor ADR 1253, amendment
// of 2026-12-30). Two in one element shared its content: the second drew
// over the first, whose engine ran on unseen. React's StrictMode does that
// to every host that creates the editor in an effect.

import { editorError } from "./editor-error";

/** An editor's stay in its element. */
export interface Stay {
  /** Rejects when a later `createEditor` takes the element over. */
  readonly replaced: Promise<never>;
  /** The element is this editor's from now on: the one in it leaves. Throws
   *  when a later one came first. `leave` disposes this one. */
  take(leave: () => void): void;
  /** Throws once a later one has the element. */
  check(): void;
  /** Disposed: the element is free. */
  left(): void;
}

const occupants = new WeakMap<
  HTMLElement,
  { readonly turn: number; readonly leave: () => void }
>();
let turns = 0;

/** A new editor's stay in `element`, in the order they were asked for. */
export function enter(element: HTMLElement): Stay {
  const turn = ++turns;
  let refuse!: (error: Error) => void;
  const replaced = new Promise<never>((_, reject) => (refuse = reject));
  // Nobody may be listening any more: the editor was ready long ago.
  replaced.catch(() => {});
  let left = false;
  const gone = () =>
    editorError(
      "replaced",
      "Another editor was created in the same element: this one is disposed.",
    );
  return {
    replaced,
    take(leave) {
      const there = occupants.get(element);
      if (there && there.turn > turn) throw gone();
      there?.leave();
      occupants.set(element, {
        turn,
        leave: () => {
          left = true;
          leave();
          refuse(gone());
        },
      });
    },
    check() {
      if (left) throw gone();
    },
    left() {
      if (occupants.get(element)?.turn === turn) occupants.delete(element);
    },
  };
}
