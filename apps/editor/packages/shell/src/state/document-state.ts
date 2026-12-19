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

// State that belongs to one open document (editor ADR 1250, decision 4),
// read by React. The shell's providers used to hold it in `useState`, one
// value for the editor; here each open document has its own store in its
// own scope, and a provider draws the store of the document on screen. A
// setter belongs to the document it was read for: one held across a switch
// writes its own document, never the one now on screen.

import {
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  createEditorScope,
  createValueStore,
  documentScoped,
  documentScopeOf,
  useProvidedScope,
  type EditorScope,
  type ScopedKey,
  type ValueStore,
} from "./editor-scope";

/** A value store with a setter of React's shape, the same function for the
 *  store's life. */
export interface StateStore<T> extends ValueStore<T> {
  readonly write: Dispatch<SetStateAction<T>>;
}

export function createStateStore<T>(initial: T): StateStore<T> {
  const store = createValueStore(initial);
  return {
    ...store,
    write(next) {
      store.set(
        typeof next === "function"
          ? (next as (previous: T) => T)(store.get())
          : next,
      );
    },
  };
}

/** Define a piece of React state each open document keeps for itself. Call
 *  once, at module scope. */
export function documentState<T>(
  name: string,
  initial: () => T,
): ScopedKey<StateStore<T>> {
  return documentScoped(name, () => createStateStore(initial()));
}

/** The scope of the document a provider draws. Outside an editor (a unit
 *  test that mounts the provider alone) it is the provider's own. */
export function useDocumentScope(): EditorScope {
  const provided = useProvidedScope();
  const [own] = useState(createEditorScope);
  return documentScopeOf(provided ?? own);
}

/**
 * `key`'s value and setter for the document of `scope`, as `useState`'s: a
 * write inside a transition stays one (ADR 240: a page's new thumbnail
 * waits for its picture), and a burst of writes renders once. A
 * `useSyncExternalStore` would render each write at once, outside the
 * transition it was made in.
 */
export function useDocumentState<T>(
  scope: EditorScope,
  key: ScopedKey<StateStore<T>>,
): readonly [T, Dispatch<SetStateAction<T>>] {
  const store = scope.get(key);
  const [shown, setShown] = useState(() => ({ store, value: store.get() }));
  useLayoutEffect(() => {
    const read = () => {
      const value = store.get();
      setShown((was) =>
        was.store === store && Object.is(was.value, value)
          ? was
          : { store, value },
      );
    };
    // What was written between the render and here.
    read();
    return store.subscribe(read);
  }, [store]);
  // Another document is on screen: its value, from the render that draws it.
  return [shown.store === store ? shown.value : store.get(), store.write];
}
