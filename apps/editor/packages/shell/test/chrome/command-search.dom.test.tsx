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

// Command search (Direct Layout MN-2, editor ADR 1248): what the palette
// finds besides commands comes from search providers; each row shows its
// route in the menus, its live chord and why it cannot run; "Show in
// menu" asks the menu bar to show the row and runs nothing; a host's
// features hide results, recents and pins alike; Enter inside an input
// method's composition runs nothing; "Clear recents" forgets the recent
// commands and nothing else.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { CommandPalette, notifyPalette } from "../../src/chrome/CommandPalette";
import { acceleratorLookup } from "../../src/chrome/menu/accelerators";
import {
  menuRevealOf,
  type MenuRevealRequest,
} from "../../src/chrome/menu/reveal";
import { barPinsOf, type BarPin } from "../../src/state/bar-pins";
import { resolveProfile, type EditorProfile } from "../../src/profile";
import {
  ChromeRegionsProvider,
  chromeRegionsOf,
} from "../../src/state/chrome-regions";
import { detachedEditorScope } from "../../src/state/editor-scope";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../src/state/registries-context";
import { usePaletteCommand } from "../../src/shell/registration/usePaletteCommand";
import type { SearchResult } from "../../src/registries/search";

let registries: ShellRegistries | null = null;
const ran: string[] = [];

function Grab() {
  const r = useRegistries();
  usePaletteCommand();
  useEffect(() => {
    registries = r;
  });
  return null;
}

function mount(setup?: (r: ShellRegistries) => void, profile?: EditorProfile) {
  const chrome = chromeRegionsOf(
    resolveProfile(profile ?? {}, {}).profile.regions,
    undefined,
  );
  render(
    <RegistriesProvider getEditor={() => null}>
      <Grab />
      <button type="button" data-opener>
        opener
      </button>
      <ChromeRegionsProvider value={chrome}>
        <CommandPalette />
      </ChromeRegionsProvider>
    </RegistriesProvider>,
  );
  const r = registries!;
  act(() => {
    r.commands.register({
      id: "t.threads",
      title: "Text threads",
      category: "View",
      handler: () => void ran.push("t.threads"),
    });
    r.commands.register({
      id: "t.scripts",
      title: "Show: Script",
      category: "Window",
      handler: () => void ran.push("t.scripts"),
    });
    r.commands.register({
      id: "t.needs",
      title: "Align left edges",
      category: "Object",
      when: () => false,
      handler: () => void ran.push("t.needs"),
    });
    r.keybindings.register({ key: "cmd+alt+y", command: "t.threads" });
    r.menus.register({
      command: "t.threads",
      path: "View/Editing aids",
      label: "Text threads",
    });
    setup?.(r);
  });
  return r;
}

const scope = () => detachedEditorScope();
const open = () => act(() => notifyPalette(scope(), "open"));
const input = () =>
  waitFor(() => {
    const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
    if (!el) throw new Error("no input");
    return el;
  });
const type = async (text: string) => {
  const el = await input();
  act(() => {
    fireEvent.change(el, { target: { value: text } });
  });
  return el;
};
const row = (value: string) =>
  document.body.querySelector<HTMLElement>(
    `[cmdk-item][data-value="${value}"]`,
  );
/** The rows cmdk shows for the query, in rank order. */
const shown = () =>
  [...document.body.querySelectorAll<HTMLElement>("[cmdk-item]")]
    .filter((el) => !el.closest("[hidden]"))
    .map((el) => el.getAttribute("data-value"));
const settle = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  });

beforeEach(() => {
  localStorage.clear();
  ran.length = 0;
});
afterEach(() => {
  act(() => notifyPalette(scope(), "close"));
  cleanup();
  registries = null;
  localStorage.clear();
});

const result = (over: Partial<SearchResult> = {}): SearchResult => ({
  id: "leading",
  title: "Leading",
  detail: "Properties ▸ Character",
  keywords: ["line spacing"],
  primary: {
    id: "reveal",
    label: "Reveal control",
    run: () => void ran.push("reveal"),
  },
  ...over,
});

describe("result rows (MN-2)", () => {
  test("a row shows its localized route and its live chord, platform-correct", async () => {
    covers("command:paged.palette.toggle");
    mount();
    open();
    await type("text threads");
    const el = await waitFor(() => {
      const found = row("t.threads");
      if (!found) throw new Error("no row");
      return found;
    });
    expect(
      el
        .querySelector("[data-palette-route]")
        ?.getAttribute("data-palette-route"),
    ).toBe("View ▸ Editing aids ▸ Text threads");
    expect(el.querySelector("[data-palette-chord]")?.textContent).toBe(
      acceleratorLookup([{ key: "cmd+alt+y", command: "t.threads" }])(
        "t.threads",
      )!,
    );
  });

  test("a command in a menu this editor's bar does not keep has no route to show", async () => {
    mount(undefined, {
      regions: { menubar: { items: ["File", "Edit"] } },
    });
    open();
    await type("text threads");
    const el = await waitFor(() => {
      const found = row("t.threads");
      if (!found) throw new Error("no row");
      return found;
    });
    expect(el.querySelector("[data-palette-route]")).toBeNull();
    expect(el.querySelector("[data-palette-show-in-menu]")).toBeNull();
  });

  test("a binding the host forbids is no chord to show", async () => {
    mount((r) => r.features.disable("keybinding:cmd+alt+y→t.threads"));
    open();
    await type("text threads");
    const el = await waitFor(() => {
      const found = row("t.threads");
      if (!found) throw new Error("no row");
      return found;
    });
    expect(el.querySelector("[data-palette-chord]")).toBeNull();
  });

  test("a command that cannot run here is listed with its reason", async () => {
    mount();
    open();
    await type("align left");
    const el = await waitFor(() => {
      const found = row("why t.needs");
      if (!found) throw new Error("no why row");
      return found;
    });
    // Greyed, not disabled: the arrows and a screen reader reach it.
    expect(el.getAttribute("aria-disabled")).not.toBe("true");
    expect(el.hasAttribute("data-palette-greyed")).toBe(true);
    expect(el.querySelector("[data-palette-why]")?.textContent).toBe(
      "Does not apply here.",
    );
  });

  test("the keyboard reaches a greyed row: Enter runs nothing, Shift+Enter shows it in the menu", async () => {
    const asked: MenuRevealRequest[] = [];
    const door = menuRevealOf(scope()).register((req) => {
      asked.push(req);
      return true;
    });
    try {
      mount((r) => {
        r.menus.register({
          command: "t.needs",
          path: "Object/Align",
          label: "Align left edges",
        });
        // One that runs, ranked above the greyed row.
        r.commands.register({
          id: "t.leftIndent",
          title: "Align left indent",
          category: "Type",
          handler: () => void ran.push("t.leftIndent"),
        });
      });
      open();
      const field = await type("align left");
      const el = await waitFor(() => {
        const found = row("why t.needs");
        if (!found) throw new Error("no why row");
        return found;
      });
      // The arrows walk onto it (cmdk skips only aria-disabled rows): the
      // runnable row leads, the greyed one follows.
      await waitFor(() =>
        expect(shown()).toEqual(["t.leftIndent", "why t.needs"]),
      );
      act(() => {
        fireEvent.keyDown(field, { key: "ArrowDown" });
      });
      expect(el.getAttribute("aria-selected")).toBe("true");
      // Its description is the footer's hint: how to reach Show in menu.
      await waitFor(() =>
        expect(
          document.getElementById(el.getAttribute("aria-describedby") ?? "")
            ?.textContent ?? "",
        ).toContain("Show in menu"),
      );
      act(() => {
        fireEvent.keyDown(field, { key: "Enter" });
      });
      await settle();
      expect(ran).toEqual([]);
      expect(asked).toEqual([]);
      expect(document.body.querySelector("[cmdk-input]")).not.toBeNull();
      act(() => {
        fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
      });
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]).toEqual({
        command: "t.needs",
        within: ["Object", "Align"],
      });
      expect(ran).toEqual([]);
    } finally {
      door.dispose();
    }
  });

  test('"Show in menu" asks the menu bar for the row once the palette is closed, and runs nothing', async () => {
    const asked: MenuRevealRequest[] = [];
    const door = menuRevealOf(scope()).register((req) => {
      asked.push(req);
      return true;
    });
    try {
      mount();
      open();
      await type("text threads");
      const show = await waitFor(() => {
        const el = row("t.threads")?.querySelector<HTMLElement>(
          "[data-palette-show-in-menu]",
        );
        if (!el) throw new Error("no Show in menu");
        return el;
      });
      act(() => {
        fireEvent.click(show);
      });
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]).toEqual({
        command: "t.threads",
        within: ["View", "Editing aids"],
      });
      expect(document.body.querySelector("[cmdk-input]")).toBeNull();
      expect(ran).toEqual([]);
    } finally {
      door.dispose();
    }
  });

  test('without a menu bar to show it, a row has no "Show in menu"', async () => {
    mount();
    open();
    await type("text threads");
    const el = await waitFor(() => {
      const found = row("t.threads");
      if (!found) throw new Error("no row");
      return found;
    });
    expect(el.querySelector("[data-palette-show-in-menu]")).toBeNull();
  });
});

describe("search providers (MN-2)", () => {
  test("a provider's results are found in its group, and run their action after the palette closed", async () => {
    mount((r) =>
      r.searchProviders.register({
        id: "t.fields",
        heading: () => "Fields",
        results: () => [result()],
      }),
    );
    open();
    await type("line spacing");
    const el = await waitFor(() => {
      const found = row("search:t.fields:leading");
      if (!found) throw new Error("no result");
      return found;
    });
    expect(el.closest("[cmdk-group]")?.textContent).toContain("Fields");
    expect(el.querySelector("[data-palette-detail]")?.textContent).toBe(
      "Properties ▸ Character",
    );
    act(() => {
      fireEvent.click(el);
    });
    await waitFor(() => expect(ran).toEqual(["reveal"]));
    expect(document.body.querySelector("[cmdk-input]")).toBeNull();
  });

  test("a result whose feature the host forbids is not found; a result with a reason is greyed with it", async () => {
    mount((r) => {
      r.features.disable("panel:t.forbidden");
      r.searchProviders.register({
        id: "t.fields",
        results: () => [
          result({
            id: "hidden",
            title: "Leading hidden",
            features: ["panel:t.forbidden"],
          }),
          result({
            id: "why",
            title: "Leading why",
            reason: "Place a text caret first.",
          }),
        ],
      });
    });
    open();
    await type("leading");
    await waitFor(() => {
      if (!row("search:t.fields:why")) throw new Error("no result");
    });
    expect(row("search:t.fields:hidden")).toBeNull();
    const why = row("search:t.fields:why")!;
    expect(why.getAttribute("aria-disabled")).not.toBe("true");
    expect(why.hasAttribute("data-palette-greyed")).toBe(true);
    expect(why.querySelector("[data-palette-why]")?.textContent).toBe(
      "Place a text caret first.",
    );
  });

  test("a result standing for a command takes its row, and goes with the command", async () => {
    const r = mount((reg) =>
      reg.searchProviders.register({
        id: "t.help",
        results: () => [
          result({
            id: "threads",
            title: "Text threads help",
            command: "t.threads",
          }),
        ],
      }),
    );
    open();
    await type("text threads");
    await waitFor(() => {
      if (!row("search:t.help:threads")) throw new Error("no result");
    });
    expect(row("t.threads")).toBeNull();
    act(() => notifyPalette(scope(), "close"));
    act(() => r.features.disable("command:t.threads"));
    open();
    await type("text threads");
    await settle();
    expect(row("search:t.help:threads")).toBeNull();
  });

  test('"Pin to bar" is offered only while the bar takes pins, and pins through it', async () => {
    const pins = barPinsOf(scope());
    const provider = {
      id: "t.fields",
      results: () => [
        result({
          secondary: pins.handler()
            ? [
                {
                  id: "pin",
                  label: "Pin to bar",
                  run: () =>
                    pins.pin({
                      control: "characterLeading",
                      context: "text",
                      label: "Leading",
                    }),
                },
              ]
            : [],
        }),
      ],
    };
    mount((r) => r.searchProviders.register(provider));
    open();
    await type("leading");
    await waitFor(() => {
      if (!row("search:t.fields:leading")) throw new Error("no result");
    });
    expect(
      row("search:t.fields:leading")!.querySelector(
        '[data-palette-secondary="pin"]',
      ),
    ).toBeNull();
    act(() => notifyPalette(scope(), "close"));

    const pinned: BarPin[] = [];
    const bar = pins.register((pin) => void pinned.push(pin));
    try {
      open();
      await type("leading");
      const pin = await waitFor(() => {
        const el = row("search:t.fields:leading")?.querySelector<HTMLElement>(
          '[data-palette-secondary="pin"]',
        );
        if (!el) throw new Error("no pin");
        return el;
      });
      act(() => {
        fireEvent.click(pin);
      });
      await waitFor(() => expect(pinned).toHaveLength(1));
      expect(pinned[0]!.control).toBe("characterLeading");
      expect(ran).toEqual([]);
    } finally {
      bar.dispose();
    }
  });

  test("an action whose feature the host forbids is not on the row", async () => {
    mount((r) => {
      r.features.disable("panel:t.options");
      r.searchProviders.register({
        id: "t.styles",
        results: () => [
          result({
            id: "heading",
            title: "Heading",
            secondary: [
              {
                id: "options",
                label: "Style options…",
                features: ["panel:t.options"],
                run: () => undefined,
              },
            ],
          }),
        ],
      });
    });
    open();
    await type("heading");
    const el = await waitFor(() => {
      const found = row("search:t.styles:heading");
      if (!found) throw new Error("no result");
      return found;
    });
    expect(el.querySelector('[data-palette-secondary="options"]')).toBeNull();
  });

  test("a provider's aliases find a command: an old menu path, in any spelling", async () => {
    mount((r) =>
      r.searchProviders.register({
        id: "t.paths",
        aliases: (command) =>
          command === "t.scripts"
            ? [
                "Window › Utilities › Script",
                "Fenster › Hilfsprogramme › Skript",
              ]
            : [],
      }),
    );
    open();
    await type("Window ▸ Utilities ▸ Scripts");
    await waitFor(() => expect(shown()[0]).toBe("t.scripts"));
    await type("Fenster ▸ Hilfsprogramme ▸ Skript");
    await waitFor(() => expect(shown()[0]).toBe("t.scripts"));
    expect(ran).toEqual([]);
  });
});

describe("behaviour (MN-2)", () => {
  test("R10 — Enter inside an input method's composition completes it and runs nothing", async () => {
    mount();
    open();
    const el = await type("text threads");
    await waitFor(() => {
      if (!row("t.threads")) throw new Error("no row");
    });
    act(() => {
      fireEvent.compositionStart(el);
    });
    act(() => {
      fireEvent.keyDown(el, { key: "Enter", isComposing: true });
    });
    act(() => {
      fireEvent.keyDown(el, { key: "Enter" });
    });
    act(() => {
      fireEvent.compositionEnd(el);
      fireEvent.keyDown(el, { key: "Enter" });
    });
    expect(ran).toEqual([]);
    expect(document.body.querySelector("[cmdk-input]")).not.toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    act(() => {
      fireEvent.keyDown(el, { key: "Enter" });
    });
    await waitFor(() => expect(ran).toEqual(["t.threads"]));
  });

  test("12.30 — Clear recents forgets the recent commands and nothing else", async () => {
    covers("command:paged.palette.clearRecents");
    localStorage.setItem(
      "paged.palette.recents.v1",
      JSON.stringify(["t.threads"]),
    );
    localStorage.setItem("paged.other.v1", "kept");
    mount();
    open();
    const clear = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>(
        "[data-palette-clear-recents]",
      );
      if (!el) throw new Error("no Clear recents");
      return el;
    });
    act(() => {
      fireEvent.click(clear);
    });
    await waitFor(() =>
      expect(document.body.querySelector("[data-palette-recent]")).toBeNull(),
    );
    expect(localStorage.getItem("paged.palette.recents.v1")).toBeNull();
    expect(localStorage.getItem("paged.other.v1")).toBe("kept");
    expect(ran).toEqual([]);

    // The command does the same.
    localStorage.setItem(
      "paged.palette.recents.v1",
      JSON.stringify(["t.threads"]),
    );
    await act(async () => {
      await registries!.commands.invoke("paged.palette.clearRecents");
    });
    expect(localStorage.getItem("paged.palette.recents.v1")).toBeNull();
    expect(localStorage.getItem("paged.other.v1")).toBe("kept");
  });

  test("a recent the host forbids is not offered", async () => {
    localStorage.setItem(
      "paged.palette.recents.v1",
      JSON.stringify(["t.threads", "t.scripts"]),
    );
    mount((r) => r.features.disable("command:t.threads"));
    open();
    await waitFor(() => {
      if (!document.body.querySelector("[data-palette-recent]"))
        throw new Error("no recents");
    });
    const recents = [
      ...document.body.querySelectorAll<HTMLElement>("[data-palette-recent]"),
    ].map((el) => el.getAttribute("data-palette-recent"));
    expect(recents).toEqual(["t.scripts"]);
  });

  test('no match says "No results." with a way back, never the assistant', async () => {
    mount();
    open();
    const el = await type("zzqx nothing matches");
    const clear = await waitFor(() => {
      const found = document.body.querySelector<HTMLElement>(
        "[cmdk-empty] [data-palette-clear-search]",
      );
      if (!found) throw new Error("no empty state");
      return found;
    });
    expect(document.body.querySelector("[cmdk-empty]")?.textContent).toContain(
      "No results.",
    );
    act(() => {
      fireEvent.click(clear);
    });
    await waitFor(() => expect(el.value).toBe(""));
  });
});
