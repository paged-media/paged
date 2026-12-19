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

// Direct Layout 22.09 — "All properties" from a field's right-click menu
// lands on that field: the field asks for its path here and shows the
// All properties panel; the panel takes the request, makes that row the
// active one, focuses its control and says it is done.

import { useSyncExternalStore } from "react";

import { scoped, useScoped, type EditorScope } from "./editor-scope";

/** The command that shows All properties and bindings. */
export const ALL_PROPERTIES_COMMAND = "paged.panel.show.paged.inspector";

/** A field All properties is asked to land on. */
export interface PropertyReveal {
  readonly path: string;
  /** Tells one request from the next for the same path. */
  readonly serial: number;
}

export interface PropertyRevealStore {
  current(): PropertyReveal | null;
  reveal(path: string): void;
  /** The request `serial` was answered (a newer one stays). */
  done(serial: number): void;
  subscribe(listener: () => void): () => void;
}

export function createPropertyRevealStore(): PropertyRevealStore {
  let request: PropertyReveal | null = null;
  let serial = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    current: () => request,
    reveal(path) {
      request = { path, serial: (serial += 1) };
      emit();
    },
    done(answered) {
      if (request?.serial !== answered) return;
      request = null;
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const PROPERTY_REVEAL = scoped("propertyReveal", () =>
  createPropertyRevealStore(),
);

/** `scope`'s requests (for a command or a test). */
export function propertyRevealOf(scope: EditorScope): PropertyRevealStore {
  return scope.get(PROPERTY_REVEAL);
}

/** This editor's requests: the open one, and the store to answer it. */
export function usePropertyReveal(): {
  request: PropertyReveal | null;
  store: PropertyRevealStore;
} {
  const store = useScoped(PROPERTY_REVEAL);
  const request = useSyncExternalStore(
    store.subscribe,
    store.current,
    store.current,
  );
  return { request, store };
}
