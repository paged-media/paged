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
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";
import { defineMessages, t } from "@paged-media/strings";

import {
  createValueStore,
  scopeOf,
  scoped,
  useEditorScope,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "./editor-scope";
import { useRegistries } from "./registries-context";
import { editorStorage } from "./storage";

// Design system — the editor theme. Both themes are ONE token set
// (styles/theme.css `:root, [data-paged-editor]` + `.dark`); switching is
// the `dark` class on the editor's root element (state/editor-root.tsx,
// plan task E1), never on the host's <html>; the editor's popovers portal
// inside that root, so the tokens cascade into them.
//
// The preference is System, Light or Dark (editor ADR 1248 DL-D4). System
// follows the platform's `prefers-color-scheme` as it changes and is the
// default for a new user; a saved Light or Dark is kept. Remembered under
// `paged.theme` in the editor's storage (state/storage.ts), per editor;
// never an undo step, never the document. Only a choice is written: the
// default stays unsaved, so a new user keeps following the platform.

/** The theme the editor draws in. */
export type EditorTheme = "dark" | "light";
/** What the user chose: a theme, or the platform's. */
export type ThemePreference = "system" | EditorTheme;

export const THEME_PREFERENCES: readonly ThemePreference[] = [
  "system",
  "light",
  "dark",
];

export const DEFAULT_THEME: ThemePreference = "system";

const STORAGE_KEY = "paged.theme";
const QUERY = "(prefers-color-scheme: dark)";

function isPreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference);
}

/** The stored preference, or the default for a missing or unknown one. */
function loadPreference(scope: EditorScope): ThemePreference {
  try {
    const raw = editorStorage(scope).getItem(STORAGE_KEY);
    if (isPreference(raw)) return raw;
  } catch {
    /* storage unavailable (iframe sandbox) — the default */
  }
  return DEFAULT_THEME;
}

const THEME = scoped("theme", (scope): ValueStore<ThemePreference> =>
  createValueStore(loadPreference(scope)),
);

export function getThemePreference(scope: EditorScope): ThemePreference {
  return scope.get(THEME).get();
}

/** Switch the preference and remember it. */
export function setThemePreference(
  scope: EditorScope,
  preference: ThemePreference,
): void {
  if (!isPreference(preference)) return;
  scope.get(THEME).set(preference);
  try {
    editorStorage(scope).setItem(STORAGE_KEY, preference);
  } catch {
    /* persistence is a convenience only */
  }
}

/** The theme a preference means under the platform's colour scheme. */
export function effectiveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): EditorTheme {
  if (preference === "system") return systemDark ? "dark" : "light";
  return preference;
}

const mediaQuery = (): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(QUERY)
    : null;

function subscribeSystem(onChange: () => void): () => void {
  const mq = mediaQuery();
  if (!mq) return () => {};
  mq.addEventListener?.("change", onChange);
  return () => mq.removeEventListener?.("change", onChange);
}

const systemDark = (): boolean => mediaQuery()?.matches === true;

/** This component's editor's theme preference. */
export function useThemePreference(): ThemePreference {
  const store = useScoped(THEME);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** This component's editor's theme now: the preference, with System
 *  following `prefers-color-scheme` as it changes. */
export function useEffectiveTheme(): EditorTheme {
  const preference = useThemePreference();
  const dark = useSyncExternalStore(subscribeSystem, systemDark, () => false);
  return effectiveTheme(preference, dark);
}

/** The next preference of the header's toggle: System → Light → Dark. */
export function nextThemePreference(
  preference: ThemePreference,
): ThemePreference {
  const at = THEME_PREFERENCES.indexOf(preference);
  return THEME_PREFERENCES[(at + 1) % THEME_PREFERENCES.length]!;
}

interface ThemeValue {
  /** The theme in use: the preference, System resolved. */
  theme: EditorTheme;
  /** What the user chose. */
  preference: ThemePreference;
  setTheme: (t: ThemePreference) => void;
  /** The opposite of the theme in use, as a choice. */
  toggleTheme: () => void;
  /** The next preference: System → Light → Dark → System. */
  cycleTheme: () => void;
}

const Context = createContext<ThemeValue | null>(null);

/** Hands the editor's theme to `useTheme` (the root element reads it
 *  through `useOptionalTheme`, so a root without the provider stays
 *  light). */
export function ThemeProvider({ children }: PropsWithChildren) {
  const scope = useEditorScope();
  const preference = useThemePreference();
  const theme = useEffectiveTheme();
  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<ThemeValue>(
    () => ({
      theme,
      preference,
      setTheme: (next) => setThemePreference(scope, next),
      toggleTheme: () =>
        setThemePreference(scope, theme === "dark" ? "light" : "dark"),
      cycleTheme: () =>
        setThemePreference(scope, nextThemePreference(preference)),
    }),
    [scope, theme, preference],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTheme(): ThemeValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useTheme called outside ThemeProvider");
  }
  return ctx;
}

export function useOptionalTheme(): ThemeValue | null {
  return useContext(Context);
}

const M = defineMessages("shell.theme", {
  system: "Theme: as the system",
  light: "Theme: light",
  dark: "Theme: dark",
});

defineMessages("menu", {
  Theme: "Theme",
  "As the system": "As the system",
  Light: "Light",
  Dark: "Dark",
});

/** The commands that set the preference. */
export const THEME_COMMANDS: Readonly<Record<ThemePreference, string>> = {
  system: "paged.view.theme.system",
  light: "paged.view.theme.light",
  dark: "paged.view.theme.dark",
};

const to = (preference: ThemePreference) => (paged: unknown) =>
  setThemePreference(scopeOf(paged), preference);
const is = (preference: ThemePreference) => (paged: unknown) =>
  getThemePreference(scopeOf(paged)) === preference;

/** Register the three commands and Edit ▸ Settings ▸ Theme for the
 *  lifetime of the calling component (the shell). */
export function useThemeCommands(): void {
  const registries = useRegistries();
  useEffect(() => {
    const rows: Array<[ThemePreference, string, string, number]> = [
      ["system", M.system, "As the system", 76],
      ["light", M.light, "Light", 77],
      ["dark", M.dark, "Dark", 78],
    ];
    const disposables = rows.flatMap(([preference, title, label, order]) => [
      registries.commands.register({
        id: THEME_COMMANDS[preference],
        title: t(title),
        category: "View",
        handler: to(preference),
      }),
      registries.menus.register({
        path: `Edit/Settings/Theme/${label}`,
        command: THEME_COMMANDS[preference],
        checked: is(preference),
        order,
        group: "settings",
      }),
    ]);
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}
