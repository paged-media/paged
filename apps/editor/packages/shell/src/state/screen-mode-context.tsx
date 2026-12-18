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

import { t } from "@paged-media/strings";
import { SCREEN_MODE } from "./messages";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";

import { bindSetting } from "../settings/bindings";
import {
  createValueStore,
  scoped,
  useScoped,
  type ValueStore,
} from "./editor-scope";

// Concept 1 (T7) — the screen-mode selector. Pure VIEW state on the
// overlay layer; it writes NOTHING to the document (`writes: []`). The
// overlay renderer (Phase 5 work) reads `screenMode` to hide
// non-printing items, mask the pasteboard, reveal bleed/slug, etc.
// `W` toggles Normal ⇄ Preview (text-suppressed like tool shortcuts).

export type ScreenMode =
  "normal" | "preview" | "bleed" | "slug" | "presentation";

export const SCREEN_MODES: ReadonlyArray<{ mode: ScreenMode; label: string }> =
  [
    // The label is read where it shows, so it follows the editor's locale.
    {
      mode: "normal",
      get label() {
        return t(SCREEN_MODE.normal);
      },
    },
    {
      mode: "preview",
      get label() {
        return t(SCREEN_MODE.preview);
      },
    },
    {
      mode: "bleed",
      get label() {
        return t(SCREEN_MODE.bleed);
      },
    },
    {
      mode: "slug",
      get label() {
        return t(SCREEN_MODE.slug);
      },
    },
    {
      mode: "presentation",
      get label() {
        return t(SCREEN_MODE.presentation);
      },
    },
  ];

interface ScreenModeValue {
  screenMode: ScreenMode;
  setScreenMode: (m: ScreenMode) => void;
  /** Toggle Normal ⇄ Preview (the `W` shortcut). */
  togglePreview: () => void;
}

const Context = createContext<ScreenModeValue | null>(null);

/** The screen mode of each editor (session state: never stored). Kept in
 *  the editor's scope rather than the provider, so the Settings directory
 *  reaches the same value the selector, the proof badge and the canvas
 *  read (`view.screenMode`, Settings ▸ Page display and proof). */
const SCREEN = scoped("screenMode", (): ValueStore<ScreenMode> =>
  createValueStore<ScreenMode>("normal"),
);

const isScreenMode = (v: unknown): v is ScreenMode =>
  SCREEN_MODES.some((m) => m.mode === v);

export function ScreenModeProvider({ children }: PropsWithChildren) {
  const store = useScoped(SCREEN);
  const screenMode = useSyncExternalStore(
    store.subscribe,
    store.get,
    store.get,
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const togglePreview = useCallback(
    () => store.set(store.get() === "preview" ? "normal" : "preview"),
    [store],
  );
  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<ScreenModeValue>(
    () => ({ screenMode, setScreenMode: store.set, togglePreview }),
    [screenMode, store, togglePreview],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

bindSetting<ScreenMode>("view.screenMode", {
  get: (scope) => scope.get(SCREEN).get(),
  set: (scope, mode) => {
    if (isScreenMode(mode)) scope.get(SCREEN).set(mode);
  },
  reset: (scope) => scope.get(SCREEN).set("normal"),
  subscribe: (scope, listener) => scope.get(SCREEN).subscribe(listener),
  defaults: "normal",
});

export function useScreenMode(): ScreenModeValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useScreenMode called outside ScreenModeProvider");
  }
  return ctx;
}

export function useOptionalScreenMode(): ScreenModeValue | null {
  return useContext(Context);
}
