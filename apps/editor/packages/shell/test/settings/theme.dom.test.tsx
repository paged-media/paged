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

// Setting `paged.theme` (state/theme-context.tsx; editor ADR 1248 DL-D4):
// As the system (the default for a new user, following
// `prefers-color-scheme` as it changes), Light or Dark, persisted under
// `localStorage["paged.theme"]` only when chosen, applied as the `dark`
// class on the editor's root element, where its portals render, and
// switched by three commands under Edit ▸ Settings ▸ Theme and by the
// header's toggle.

import { act, cleanup, render, renderHook } from "@testing-library/react";
import { useEffect, type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { ThemeToggle } from "../../src/chrome/Header";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../src/state/registries-context";
import { setEditorStorage } from "../../src/state/storage";
import {
  effectiveTheme,
  getThemePreference,
  nextThemePreference,
  setThemePreference,
  THEME_COMMANDS,
  ThemeProvider,
  useTheme,
  useThemeCommands,
} from "../../src/state/theme-context";

const KEY = "paged.theme";
// The theme is the editor's: the class sits on its root element, and the
// page's <html> never carries it (plan task E1).
const html = () => document.documentElement;
const root = () => document.querySelector("[data-paged-editor]")!;
const isDark = () => {
  expect(html().classList.contains("dark")).toBe(false);
  return root().classList.contains("dark");
};

/** `prefers-color-scheme: dark` as the test sets it, with its listeners. */
let systemDark = false;
const listeners = new Set<() => void>();
const realMatchMedia = window.matchMedia;
const platformTurns = (dark: boolean) =>
  act(() => {
    systemDark = dark;
    for (const fn of listeners) fn();
  });

let scope: EditorScope;
const fresh = () => {
  scope = createEditorScope();
  setEditorStorage(scope, localStorage);
};

beforeEach(() => {
  localStorage.clear();
  html().classList.remove("dark");
  systemDark = false;
  listeners.clear();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === "(prefers-color-scheme: dark)" ? systemDark : false;
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  })) as never;
  fresh();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  window.matchMedia = realMatchMedia;
});

const wrapper = ({ children }: PropsWithChildren) => (
  <EditorScopeProvider scope={scope}>
    <ThemeProvider>
      <EditorRoot>{children}</EditorRoot>
    </ThemeProvider>
  </EditorScopeProvider>
);
const mount = () => renderHook(() => useTheme(), { wrapper });

describe("setting paged.theme", () => {
  test("a new user follows the system, live, and nothing is saved", () => {
    covers("setting:paged.theme");
    const { result } = mount();
    expect(result.current.preference).toBe("system");
    expect(result.current.theme).toBe("light");
    expect(isDark()).toBe(false);
    platformTurns(true);
    expect(result.current.theme).toBe("dark");
    expect(isDark()).toBe(true);
    platformTurns(false);
    expect(isDark()).toBe(false);
    // The default stays unsaved: the next session follows the system too.
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("a saved Light or Dark is kept, whatever the system says", () => {
    covers("setting:paged.theme");
    localStorage.setItem(KEY, "dark");
    fresh();
    const dark = mount();
    expect(dark.result.current.preference).toBe("dark");
    expect(isDark()).toBe(true);
    platformTurns(false);
    expect(isDark()).toBe(true);
    dark.unmount();

    localStorage.setItem(KEY, "light");
    systemDark = true;
    fresh();
    const light = mount();
    expect(light.result.current.preference).toBe("light");
    expect(isDark()).toBe(false);
  });

  test("a choice applies at once and survives a reload", () => {
    covers("setting:paged.theme");
    const first = mount();
    act(() => first.result.current.setTheme("dark"));
    expect(isDark()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe("dark");
    first.unmount();
    // A new editor over the same storage is what a reload builds.
    fresh();
    const second = mount();
    expect(second.result.current.theme).toBe("dark");
    expect(isDark()).toBe(true);
    act(() => second.result.current.setTheme("system"));
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe("system");
  });

  test("toggleTheme picks the opposite of the theme in use", () => {
    covers("setting:paged.theme");
    systemDark = true;
    const { result } = mount();
    act(() => result.current.toggleTheme());
    expect(result.current.preference).toBe("light");
    expect(isDark()).toBe(false);
    act(() => result.current.toggleTheme());
    expect(result.current.preference).toBe("dark");
    expect(isDark()).toBe(true);
  });

  test("an unknown stored value is the default", () => {
    covers("setting:paged.theme");
    for (const stored of ["blue", "", "LIGHT", '"light"', "null"]) {
      localStorage.setItem(KEY, stored);
      fresh();
      expect({ stored, theme: getThemePreference(scope) }).toEqual({
        stored,
        theme: "system",
      });
    }
    expect(effectiveTheme("system", false)).toBe("light");
    expect(effectiveTheme("system", true)).toBe("dark");
    expect(effectiveTheme("light", true)).toBe("light");
    expect(effectiveTheme("dark", false)).toBe("dark");
  });

  test("blocked storage degrades to the default without throwing", () => {
    covers("setting:paged.theme");
    setEditorStorage(scope, {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
      removeItem() {},
    });
    systemDark = true;
    const { result } = mount();
    expect(result.current.preference).toBe("system");
    expect(isDark()).toBe(true);
    act(() => result.current.setTheme("light"));
    // The choice still applies for the session.
    expect(isDark()).toBe(false);
  });

  test("the three commands switch it, and Edit ▸ Settings ▸ Theme ticks the one in use", async () => {
    covers(
      "command:paged.view.theme.system",
      "command:paged.view.theme.light",
      "command:paged.view.theme.dark",
    );
    let registries: ShellRegistries | null = null;
    function Commands() {
      useThemeCommands();
      const r = useRegistries();
      useEffect(() => {
        registries = r;
      }, [r]);
      return null;
    }
    render(
      <EditorScopeProvider scope={scope}>
        <RegistriesProvider getEditor={() => ({ scope })}>
          <ThemeProvider>
            <EditorRoot>
              <Commands />
            </EditorRoot>
          </ThemeProvider>
        </RegistriesProvider>
      </EditorScopeProvider>,
    );
    await act(async () => {});
    const r = registries!;
    const paged = { scope };
    const labels = { system: "As the system", light: "Light", dark: "Dark" };
    for (const p of ["dark", "light", "system"] as const) {
      await act(async () => {
        await r.commands.invoke(THEME_COMMANDS[p]);
      });
      expect(getThemePreference(scope)).toBe(p);
      expect(isDark()).toBe(p === "dark");
      const ticked = r.menus
        .list()
        .filter((m) => m.path.startsWith("Edit/Settings/Appearance/"))
        .filter((m) =>
          typeof m.checked === "function"
            ? m.checked(paged)
            : m.checked === true,
        )
        .map((m) => m.path);
      expect(ticked).toEqual([`Edit/Settings/Appearance/${labels[p]}`]);
    }
  });

  test("the header's toggle steps System → Light → Dark → System and names the next", () => {
    covers("setting:paged.theme");
    systemDark = true;
    render(<ThemeToggle />, { wrapper });
    const toggle = () =>
      document.querySelector<HTMLButtonElement>("[data-theme-toggle]")!;
    const seen: Array<[string | null, string | null, boolean]> = [];
    for (let i = 0; i < 4; i++) {
      seen.push([
        toggle().getAttribute("data-theme-toggle"),
        toggle().getAttribute("title"),
        isDark(),
      ]);
      act(() => toggle().click());
    }
    expect(seen).toEqual([
      ["system", "Light mode", true],
      ["light", "Dark mode", false],
      ["dark", "Theme as the system", true],
      ["system", "Light mode", true],
    ]);
    expect(nextThemePreference("dark")).toBe("system");
  });

  test("two editors keep their own theme", () => {
    covers("setting:paged.theme");
    const other = createEditorScope();
    setEditorStorage(other, {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    });
    setThemePreference(scope, "dark");
    expect(getThemePreference(other)).toBe("system");
  });

  test("useTheme outside its provider says so", () => {
    const original = console.error;
    console.error = () => {};
    try {
      expect(() => renderHook(() => useTheme())).toThrow(
        /useTheme called outside ThemeProvider/,
      );
    } finally {
      console.error = original;
    }
  });
});
