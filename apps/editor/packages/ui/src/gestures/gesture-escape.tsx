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

// What a gesture of the input primitives (a scrub) needs of its editor's
// Escape arbiter (editor ADR 1207): a handler of the `gesture` tier, so an
// Escape mid-gesture cancels the gesture and does nothing else. The arbiter
// is the shell's, and the shell sits above these primitives: it hands its
// arbiter down through this context (`PagedShell`). A primitive mounted
// outside an editor hears Escape on the window itself.

import { createContext, useContext, type ReactNode } from "react";

export interface GestureEscapeHandler {
  /** Who answers, for diagnostics (`paged.scrub`). */
  id: string;
  tier: "gesture";
  /** Whether the handler answers the press now. Read at the press. */
  isActive(event: KeyboardEvent): boolean;
  /** Resolve the press; "defer" leaves it to the owner's own listener. */
  resolve(event: KeyboardEvent): "handled" | "defer" | void;
}

/** Where a gesture registers its Escape handler: the shell's arbiter
 *  satisfies it. */
export interface GestureEscape {
  /** Add a handler; returns the removal. */
  register(handler: GestureEscapeHandler): () => void;
}

/** Outside an editor: a capturing window listener per handler. */
const WINDOW_ESCAPE: GestureEscape = {
  register(handler) {
    if (typeof window === "undefined") return () => {};
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !handler.isActive(event)) return;
      if (handler.resolve(event) === "defer") return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  },
};

const Context = createContext<GestureEscape>(WINDOW_ESCAPE);

/** Hand the editor's Escape arbiter to the primitives below. */
export function GestureEscapeProvider({
  escape,
  children,
}: {
  escape: GestureEscape;
  children: ReactNode;
}) {
  return <Context.Provider value={escape}>{children}</Context.Provider>;
}

/** The Escape arbiter of the editor this primitive is mounted in. */
export function useGestureEscape(): GestureEscape {
  return useContext(Context);
}
