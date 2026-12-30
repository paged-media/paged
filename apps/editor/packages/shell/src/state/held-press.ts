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

// What the press that is held does to the selection: moves, resizes or
// turns it. The canvas says so for as long as the drag runs, and the hint
// strip names the keys of that drag instead of the tool's.

import { useSyncExternalStore } from "react";

import { scoped, useScoped, type EditorScope } from "./editor-scope";

export type HeldPress = "move" | "resize" | "rotate";

const HELD = scoped("heldPress", () => {
  let now: HeldPress | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next: HeldPress | null) {
      if (next === now) return;
      now = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
});

export const heldPressOf = (scope: EditorScope) => scope.get(HELD);

export function useHeldPress(): HeldPress | null {
  const store = useScoped(HELD);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
