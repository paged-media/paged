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

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

import type { ToolSettings } from "../tools/tool-options";

// Concept 1 (T8) — tool-scoped settings store. Tool options (Polygon
// sides, Pencil fidelity, …) write HERE, not the document: they are
// app-state, keyed by tool id, NOT `paged.mutate`. Gesture handlers
// read them to parameterise their operations.
//
// Direct Layout 12.12: one set of options per settings key, read alike
// by the rail's popover, the contextual bar, Settings ▸ Tool options and
// the gesture. A key the user has not set reads as the default its tools
// declare (`defaults`, the app's), and resetting a tool forgets what the
// user set, so every surface shows the defaults again.

type ToolSettingValue = number | boolean | string;

interface ToolSettingsValue {
  get: (toolId: string) => ToolSettings;
  getValue: (toolId: string, key: string) => ToolSettingValue | undefined;
  set: (toolId: string, key: string, value: ToolSettingValue) => void;
  /** Forget what the user set for `toolId`: its options read as their
   *  defaults again. */
  reset: (toolId: string) => void;
  /** The defaults `toolId`'s options read as while unset. */
  defaultsOf: (toolId: string) => ToolSettings;
  /** What the user set for `toolId` (no defaults): empty until a change. */
  storedOf: (toolId: string) => ToolSettings;
  /** v66 — be told when `toolId`'s settings change (the plugin door
   *  `host.tools.onDidChangeSettings`). Returns the unsubscribe. */
  subscribe: (toolId: string, listener: () => void) => () => void;
}

const Context = createContext<ToolSettingsValue | null>(null);

const NO_DEFAULTS: Readonly<Record<string, ToolSettings>> = {};

export function ToolSettingsProvider({
  children,
  defaults = NO_DEFAULTS,
}: PropsWithChildren<{
  /** Per settings key, the value each option reads as while unset. */
  defaults?: Readonly<Record<string, ToolSettings>>;
}>) {
  // `store` drives re-renders (the popover reflects edits); `storeRef`
  // mirrors it so the read accessors are STABLE — a gesture handler
  // captures `paged.toolSettings` once at activation and must see the
  // value the popover wrote AFTER that capture. Closing `getValue` over
  // the `store` state instead would hand the handler a stale snapshot
  // (the polygon `sides` edit never reached the draw → DEFAULT_SIDES).
  const [store, setStore] = useState<Record<string, ToolSettings>>({});
  const storeRef = useRef(store);
  useLayoutEffect(() => {
    storeRef.current = store;
  });
  // The defaults are the app's and fixed for an editor; a ref keeps the
  // accessors stable all the same.
  const defaultsRef = useRef(defaults);
  useLayoutEffect(() => {
    defaultsRef.current = defaults;
  });

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const get = useCallback(
    (toolId: string): ToolSettings => ({
      ...defaultsRef.current[toolId],
      ...storeRef.current[toolId],
    }),
    [],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const getValue = useCallback(
    (toolId: string, key: string) =>
      storeRef.current[toolId]?.[key] ?? defaultsRef.current[toolId]?.[key],
    [],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const defaultsOf = useCallback(
    (toolId: string): ToolSettings => ({ ...defaultsRef.current[toolId] }),
    [],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const storedOf = useCallback(
    (toolId: string): ToolSettings => ({ ...storeRef.current[toolId] }),
    [],
  );
  const listenersRef = useRef(new Map<string, Set<() => void>>());
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const write = useCallback(
    (toolId: string, next: Record<string, ToolSettings>) => {
      // The ref moves with the write, not the next render, so a listener
      // reading `get(toolId)` sees the value it is being told about.
      storeRef.current = next;
      setStore(next);
      for (const l of listenersRef.current.get(toolId) ?? []) {
        try {
          l();
        } catch {
          /* a listener must not break the write */
        }
      }
    },
    [],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const set = useCallback(
    (toolId: string, key: string, value: ToolSettingValue) =>
      write(toolId, {
        ...storeRef.current,
        [toolId]: { ...(storeRef.current[toolId] ?? {}), [key]: value },
      }),
    [write],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const reset = useCallback(
    (toolId: string) => {
      if (!(toolId in storeRef.current)) return;
      const next = { ...storeRef.current };
      delete next[toolId];
      write(toolId, next);
    },
    [write],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const subscribe = useCallback((toolId: string, listener: () => void) => {
    const map = listenersRef.current;
    let set = map.get(toolId);
    if (!set) map.set(toolId, (set = new Set()));
    set.add(listener);
    return () => {
      set!.delete(listener);
    };
  }, []);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<ToolSettingsValue>(
    () => ({ get, getValue, set, reset, defaultsOf, storedOf, subscribe }),
    [get, getValue, set, reset, defaultsOf, storedOf, subscribe],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useToolSettings(): ToolSettingsValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useToolSettings called outside ToolSettingsProvider");
  }
  return ctx;
}
