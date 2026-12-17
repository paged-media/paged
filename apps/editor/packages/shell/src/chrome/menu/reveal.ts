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

// "SHOW IN MENU" (Direct Layout MN-2; the brief's study 08.10): search
// shows where a command lives, and on request the menu bar opens that menu
// and each submenu on the way, and puts focus on the row, marked, without
// choosing it. The row's command does not run and its check does not
// change. The menu bar of an editor registers the handler; search offers
// the action only while one is registered.

import { useSyncExternalStore } from "react";

import type { Disposable } from "../../registries/types";
import { scoped, useScoped, type EditorScope } from "../../state/editor-scope";

/** Which row to reveal. */
export interface MenuRevealRequest {
  /** The command the row runs. */
  readonly command: string;
  /** The menu, then each submenu, as the bar names them in English
   *  (`["View", "Editing aids"]`). Absent: wherever the bar has the row.
   *  (Not `path`: a `{ path, command }` literal reads as a menu row to the
   *  surface inventory.) */
  readonly within?: readonly string[];
}

/** The reveal door of one editor. */
export interface MenuReveal {
  /** Whether a menu bar takes reveals now. */
  available(): boolean;
  /** Reveal a row. False when no menu bar is mounted or it has no such
   *  row (the profile keeps the menu off the bar, say). */
  reveal(request: MenuRevealRequest): boolean;
  /** The menu bar registers its handler (one per editor). */
  register(handler: (request: MenuRevealRequest) => boolean): Disposable;
  subscribe(listener: () => void): () => void;
}

function createMenuReveal(): MenuReveal {
  let current: ((request: MenuRevealRequest) => boolean) | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };
  return {
    available: () => current !== null,
    reveal: (request) => current?.(request) ?? false,
    register(handler) {
      current = handler;
      changed();
      return {
        dispose() {
          if (current !== handler) return;
          current = null;
          changed();
        },
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const MENU_REVEAL = scoped("menuReveal", () => createMenuReveal());

/** `scope`'s reveal door. */
export function menuRevealOf(scope: EditorScope): MenuReveal {
  return scope.get(MENU_REVEAL);
}

/** This editor's reveal door. */
export function useMenuReveal(): MenuReveal {
  return useScoped(MENU_REVEAL);
}

/** Whether this editor has a menu bar that takes reveals now. */
export function useMenuRevealAvailable(): boolean {
  const reveal = useScoped(MENU_REVEAL);
  return useSyncExternalStore(reveal.subscribe, reveal.available, () => false);
}
