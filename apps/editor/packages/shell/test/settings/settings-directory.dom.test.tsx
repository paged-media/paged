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

// The Settings directory (Direct Layout ST; the brief's 12.01 – 12.03,
// 12.30, 12.31 and the reset contract of ch34): Edit ▸ Settings… and ⌘,
// open one window generated from the settings inventory; a change
// previews on the real editor and Escape puts the session's values back;
// search finds a setting by name, alias, value or owner and a document
// option by its words; the changed view restores by row and by section,
// each reset first showing what it covers and keeping user data and the
// host's values. (Happy-dom has no Tab traversal and no browser zoom: a
// Tab is a `focus()` on the next control, the rest is keys.)

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";

import "../../src/translations";
// Every shell module, as the editor loads them: each setting's owner binds
// it for the directory as it loads.
import "../../src/index";
import type { CommandRegistry } from "../../src/registries/command";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import {
  RegistriesProvider,
  useRegistries,
} from "../../src/state/registries-context";
import {
  memoryStorage,
  setEditorStorage,
  type StorageAdapter,
} from "../../src/state/storage";
import { ThemeProvider } from "../../src/state/theme-context";
import { settingBinding } from "../../src/settings/bindings";
import { setHostSettingsPolicy } from "../../src/settings/host-policy";
import { planReset } from "../../src/settings/reset";
import {
  SETTINGS_COMMAND,
  SettingsDirectory,
} from "../../src/settings/SettingsDialog";
import { settingsView } from "../../src/settings/session";

const german = () => createStrings("de", BUILT_IN_LOCALES["de"]);

let commands: CommandRegistry | null = null;
let ran: string[] = [];
function Grab() {
  const r = useRegistries();
  useEffect(() => {
    commands = r.commands;
    const watch = r.commands.observe((e) => {
      if (e.phase === "started") ran.push(e.invocation.id);
    });
    return () => watch.dispose();
  });
  return null;
}

const realMatchMedia = window.matchMedia;
beforeEach(() => {
  localStorage.clear();
  ran = [];
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as never;
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  commands = null;
  window.matchMedia = realMatchMedia;
  setActiveStrings(createStrings());
});

function Editor({
  scope,
  children,
}: {
  scope: EditorScope;
  children?: ReactNode;
}) {
  return (
    <EditorScopeProvider scope={scope}>
      <RegistriesProvider getEditor={() => ({ scope })}>
        <Grab />
        <ThemeProvider>
          <EditorRoot>
            <button type="button" data-opener="">
              Opener
            </button>
            {children}
            <SettingsDirectory />
          </EditorRoot>
        </ThemeProvider>
      </RegistriesProvider>
    </EditorScopeProvider>
  );
}

function mount(storage: StorageAdapter = localStorage) {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  render(<Editor scope={scope} />);
  return scope;
}

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.body.querySelector<T & Element>(sel);
const need = <T extends Element = HTMLElement>(sel: string) => {
  const el = q<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el as T;
};
const all = (sel: string) => [
  ...document.body.querySelectorAll<HTMLElement>(sel),
];
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(el, { key: k, ...init });
  });
const isDark = () => need("[data-paged-editor]").classList.contains("dark");
const open = (scope: EditorScope, target?: unknown) =>
  act(async () => {
    await commands!.invoke(SETTINGS_COMMAND, target);
  });
const typeInto = (el: HTMLInputElement, value: string) =>
  act(() => {
    fireEvent.change(el, { target: { value } });
  });

describe("the Settings directory", () => {
  test("DL-12.01 — opened by keyboard in German, Appearance previews a change and Escape puts it back with the focus", async () => {
    setActiveStrings(german());
    mount();
    const opener = need("[data-opener]");
    act(() => opener.focus());
    // ⌘, — the keybinding opens the window (Edit ▸ Settings… is the same
    // command, and the menu row stays).
    key(opener, ",", { metaKey: true, code: "Comma" });
    if (!q("[data-settings-dialog]"))
      key(opener, ",", { ctrlKey: true, code: "Comma" });
    const dialog = need("[data-settings-dialog]");
    expect(dialog.textContent).toContain("Einstellungen");
    // The navigation lists the pages by group; the first is Appearance.
    const tab = need('[data-settings-page-tab="appearance"]');
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(tab.textContent).toBe("Oberflächendarstellung");
    // Tab to the page's first control: the theme's choices.
    const system = need(
      '[data-setting-row="paged.theme"] [data-choice="system"]',
    );
    act(() => system.focus());
    expect(isDark()).toBe(false);
    key(system, "ArrowDown");
    const light = need(
      '[data-setting-row="paged.theme"] [data-choice="light"]',
    );
    expect(document.activeElement).toBe(light);
    key(light, "ArrowDown");
    const dark = need('[data-setting-row="paged.theme"] [data-choice="dark"]');
    key(dark, " ");
    // The preview is the real editor's.
    expect(isDark()).toBe(true);
    expect(localStorage.getItem("paged.theme")).toBe("dark");
    // Escape leaves and reverts: the prior appearance, nothing stored.
    key(dark, "Escape");
    expect(q("[data-settings-dialog]")).toBeNull();
    expect(isDark()).toBe(false);
    expect(localStorage.getItem("paged.theme")).toBeNull();
    // The dialog hands the focus back as it unmounts.
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  test("Edit ▸ Settings… is a menu row, and Done keeps a change", async () => {
    const scope = mount();
    await open(scope, { page: "density" });
    act(() =>
      need(
        '[data-setting-row="paged.density"] [data-choice="compact"]',
      ).click(),
    );
    expect(need("[data-paged-editor]").getAttribute("data-density")).toBe(
      "compact",
    );
    act(() => need("[data-settings-done]").click());
    expect(q("[data-settings-dialog]")).toBeNull();
    expect(localStorage.getItem("paged.density")).toBe("compact");
    // Standard is the label of the stored "professional".
    await open(scope, { page: "density" });
    expect(
      need('[data-setting-row="paged.density"] [data-choice="professional"]')
        .textContent,
    ).toBe("Standard");
  });

  test("DL-12.02 — search ranks names and aliases with value and owner, deep-links, and a cleared query restores the section and its offset; bleed leads to Document setup", async () => {
    const scope = mount();
    act(() => {
      commands!.register({
        id: "paged.panel.show.paged.document-setup",
        title: "Document setup",
        handler: () => {},
      });
    });
    await open(scope, { page: "grid" });
    const panel = need("#settings-panel");
    act(() => {
      panel.scrollTop = 40;
    });
    const search = need<HTMLInputElement>("[data-settings-search]");
    typeInto(search, "theme");
    const results = all("[data-settings-result]");
    const ids = results.map((r) => r.getAttribute("data-settings-result"));
    // The control's own name first, then what people call it.
    expect(ids[0]).toBe("paged.theme");
    expect(ids).toContain("doc.themeFonts");
    const theme = results[0]!;
    expect(theme.textContent).toContain("System"); // its value now
    expect(theme.textContent).toContain("This browser"); // its owner
    // Choose Theme fonts: its page shows, its control has the focus.
    act(() => need('[data-settings-result="doc.themeFonts"]').click());
    expect(settingsView(scope).page).toBe("publication");
    expect(document.activeElement).toBe(
      need('[data-setting-control="doc.themeFonts"]'),
    );
    // …and return to the results.
    act(() => need("[data-settings-back-to-results]").click());
    expect(q('[data-settings-result="doc.themeFonts"]')).not.toBeNull();
    // Clear the query: the section and the scroll offset before the search.
    act(() => need("[data-settings-clear-search]").click());
    expect(settingsView(scope).page).toBe("grid");
    expect(
      need("[data-settings-panel]").getAttribute("data-settings-panel"),
    ).toBe("grid");
    expect(need("#settings-panel").scrollTop).toBe(40);
    // "bleed" is Document setup's word.
    typeInto(search, "bleed");
    const bleed = all("[data-settings-result]");
    expect(bleed[0]!.getAttribute("data-settings-result")).toBe("doc.setup");
    act(() => bleed[0]!.click());
    const openSetup = need('[data-setting-control="doc.setup"]');
    expect(document.activeElement).toBe(openSetup);
    act(() => openSetup.click());
    // The row opens the editor that owns it; the directory edits nothing.
    expect(ran).toContain("paged.panel.show.paged.document-setup");
  });

  test("DL-12.03 — Restore only Appearance and choose Done; the changed view then holds geometry and modifier hints, and no undo step was made", async () => {
    const scope = mount();
    for (const [id, value] of [
      ["paged.theme", "dark"],
      ["paged.density", "compact"],
      ["paged.units", "mm"],
      ["paged.modifierHints.always", "always"],
    ] as const)
      act(() => settingBinding(id)!.set(scope, value));
    await open(scope, { mode: "changed" });
    const appearance = need('[data-restore-section="appearance"]');
    expect(appearance.textContent).toContain("2");
    act(() => appearance.click());
    // The reset says what it covers first; Cancel has the focus.
    const preview = need('[data-reset-preview="appearance"]');
    expect(document.activeElement).toBe(need("[data-reset-cancel]"));
    expect(
      all("[data-reset-row]")
        .map((r) => r.getAttribute("data-reset-row"))
        .sort(),
    ).toEqual(["paged.density", "paged.theme"]);
    expect(
      preview.querySelector('[data-reset-key="paged.theme"]'),
    ).not.toBeNull();
    act(() => need("[data-reset-confirm]").click());
    // The restored rows stay where they were until the window closes.
    expect(q('[data-changed-row="paged.theme"]')).not.toBeNull();
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.theme")).toBeNull();
    expect(localStorage.getItem("paged.density")).toBeNull();
    await open(scope, { mode: "changed" });
    expect(
      all("[data-changed-row]")
        .map((r) => r.getAttribute("data-changed-row"))
        .sort(),
    ).toEqual(["paged.modifierHints.always", "paged.units"]);
    // A setting is never an undo step: no command but Settings' own ran.
    expect(ran.filter((id) => id !== SETTINGS_COMMAND)).toEqual([]);
  });

  test("a per-row Restore keeps the focus on its row", async () => {
    const scope = mount();
    act(() => settingBinding("paged.contrast")!.set(scope, "more"));
    await open(scope, { mode: "changed" });
    const restore = need('[data-restore-row="paged.contrast"]');
    act(() => restore.focus());
    act(() => restore.click());
    expect(settingBinding("paged.contrast")!.get(scope)).toBe("system");
    expect(document.activeElement).toBe(restore);
    expect(restore.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("the reset contract", () => {
  const PROTECTED: Record<string, string> = {
    "paged.actions.v1":
      '{"version":1,"actions":[{"id":"a1","name":"Mine","steps":[]}]}',
    "paged.exportPdf.presets.v1": '[{"name":"A4 print","options":{}}]',
    "paged.library": '{"files":[{"name":"Annual"}]}',
    "paged.recovery": '{"drafts":[{"id":"d1"}]}',
    "paged.ml.settings": '{"licences":{"model-a@1":true}}',
  };

  test("DL-C-paged.actions.v1 — DL-C-paged.recovery — DL-C-paged.exportPdf.presets.v1 — DL-C-paged.library — DL-C-paged.ml.settings — restoring every setting names its keys first and keeps the user's data and licences", async () => {
    for (const [k, v] of Object.entries(PROTECTED)) localStorage.setItem(k, v);
    const scope = mount();
    act(() => settingBinding("paged.theme")!.set(scope, "light"));
    act(() =>
      settingBinding("paged.modifierHints.always")!.set(scope, "always"),
    );
    await open(scope, { mode: "changed" });
    act(() => need("[data-restore-all]").click());
    const preview = need('[data-reset-preview="all"]');
    expect(
      preview.querySelector('[data-reset-key="paged.theme"]'),
    ).not.toBeNull();
    expect(
      preview.querySelector('[data-reset-key="paged.modifierHints.always"]'),
    ).not.toBeNull();
    expect(need("[data-reset-scope]").textContent).toContain("This browser");
    for (const k of Object.keys(PROTECTED))
      expect(
        preview.querySelector(`[data-reset-protected="${k}"]`),
      ).not.toBeNull();
    act(() => need("[data-reset-confirm]").click());
    expect(localStorage.getItem("paged.theme")).toBeNull();
    expect(localStorage.getItem("paged.modifierHints.always")).toBeNull();
    for (const [k, v] of Object.entries(PROTECTED))
      expect(localStorage.getItem(k)).toBe(v);
    // A licence is never accepted, nor dropped, by a reset.
    expect(planReset(scope, "all").rows.map((r) => r.entry.id)).not.toContain(
      "paged.ml.settings",
    );
  });

  test("DL-C-paged.theme — the saved theme is kept through previews, Escape and other resets", async () => {
    localStorage.setItem("paged.theme", "dark");
    const scope = mount();
    expect(isDark()).toBe(true);
    await open(scope, { page: "density" });
    act(() =>
      need(
        '[data-setting-row="paged.density"] [data-choice="compact"]',
      ).click(),
    );
    key(
      need('[data-setting-row="paged.density"] [data-choice="compact"]'),
      "Escape",
    );
    expect(localStorage.getItem("paged.theme")).toBe("dark");
    expect(isDark()).toBe(true);
    act(() => settingBinding("paged.density")!.set(scope, "compact"));
    act(() =>
      settingBinding("paged.modifierHints.always")!.set(scope, "never"),
    );
    await open(scope, { mode: "changed" });
    act(() => need('[data-restore-row="paged.density"]').click());
    act(() => need('[data-restore-section="keyboard"]').click());
    act(() => need("[data-reset-confirm]").click());
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.density")).toBeNull();
    expect(localStorage.getItem("paged.modifierHints.always")).toBeNull();
    expect(localStorage.getItem("paged.theme")).toBe("dark");
    expect(isDark()).toBe(true);
  });

  test("the host's policy holds through a reset, and its rows offer no control", async () => {
    const scope = mount();
    setHostSettingsPolicy(scope, {
      provided: { "paged.contrast": { value: "more", locked: true } },
    });
    act(() => settingBinding("paged.density")!.set(scope, "compact"));
    await open(scope, { page: "density" });
    const row = need('[data-setting-row="paged.contrast"]');
    expect(row.getAttribute("data-host-locked")).toBe("true");
    expect(row.textContent).toContain("Provided by the host");
    expect(row.querySelector("fieldset")!.disabled).toBe(true);
    act(() => need("[data-settings-changed-view]").click());
    act(() => need('[data-restore-section="appearance"]').click());
    const preview = need('[data-reset-preview="appearance"]');
    expect(
      preview.querySelector('[data-reset-host="paged.contrast"]'),
    ).not.toBeNull();
    expect(
      preview.querySelector('[data-reset-row="paged.contrast"]'),
    ).toBeNull();
    act(() => need("[data-reset-confirm]").click());
    expect(settingBinding("paged.contrast")!.get(scope)).toBe("more");
    expect(settingBinding("paged.density")!.get(scope)).toBe("professional");
    // Revert puts the session back, and the host's value over it.
    act(() => need("[data-settings-revert]").click());
    expect(settingBinding("paged.density")!.get(scope)).toBe("compact");
    expect(settingBinding("paged.contrast")!.get(scope)).toBe("more");
    // A local reset never saves or shares the document.
    expect(ran.filter((id) => id !== SETTINGS_COMMAND)).toEqual([]);
  });
});

describe("embedded editors", () => {
  test("DL-12.31 — two editors keep their own units and grids; the one without storage promises no persistence", async () => {
    const a = createEditorScope();
    setEditorStorage(a, localStorage);
    const b = createEditorScope();
    setEditorStorage(b, memoryStorage());
    render(
      <>
        <Editor scope={a} />
        <Editor scope={b} />
      </>,
    );
    act(() => settingBinding("paged.units")!.set(a, "mm"));
    act(() => settingBinding("paged.units")!.set(b, "in"));
    const grid = settingBinding("paged.viewPreferences")!;
    act(() => grid.set(a, { ...(grid.get(a) as object), gridEvery: 36 }));
    act(() => grid.set(b, { ...(grid.get(b) as object), gridEvery: 9 }));
    expect(settingBinding("paged.units")!.get(a)).toBe("mm");
    expect(settingBinding("paged.units")!.get(b)).toBe("in");
    expect((grid.get(a) as { gridEvery: number }).gridEvery).toBe(36);
    expect((grid.get(b) as { gridEvery: number }).gridEvery).toBe(9);
    // Only the editor with storage kept anything.
    expect(localStorage.getItem("paged.units")).toBe("mm");
    expect(
      JSON.parse(localStorage.getItem("paged.viewPreferences")!).gridEvery,
    ).toBe(36);
    // B says once, near the actions, that nothing outlives the session.
    await act(async () => {
      await commands!.invoke(SETTINGS_COMMAND);
    });
    const dialogs = all("[data-settings-dialog]");
    expect(dialogs.length).toBe(1);
    const shown = dialogs[0]!;
    const sessionOnly = shown.querySelectorAll(
      "[data-settings-session-only]",
    ).length;
    // The last editor's registry is the grabbed one: B.
    expect(sessionOnly).toBe(1);
    expect(
      shown.querySelector(
        '[data-setting-row="paged.theme"] [data-setting-owner]',
      )!.textContent,
    ).toBe("This session");
  });
});
