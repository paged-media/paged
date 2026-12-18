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

// "Show in menu" over the editor's real menus (Direct Layout MN-2; the
// brief's study 08.10): search finds a command with its route, and Show in
// menu has the menu bar open the way to the row, focus it and highlight it,
// without running it. The row keeps its check state; nothing is invoked,
// so nothing on the canvas changes.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  PagedShell,
  getViewToggle,
  notifyPalette,
  scopeOf,
  useOptionalPaged,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import "../../src/app/strings";
import { viewCommands } from "../../src/commands/app/view";
import { hostMenuRows } from "../../src/commands/host-menu";
import { BUILT_IN_PANELS } from "../../src/panels/built-in-panels";
import { withoutDevelopmentPanels } from "../../src/panels/development-panels";
import { withWindowCategories } from "../../src/panels/window-categories";
import { registerSearchProviders } from "../../src/search/register";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const TEXT_THREADS = "paged.view.toggleTextThreads";
const SCRIPT = "paged.panel.show.paged.script-editor";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

function Capture({
  onReady,
}: {
  onReady(r: ShellRegistries, paged: unknown): void;
}) {
  const registries = useRegistries();
  const paged = useOptionalPaged();
  useEffect(() => {
    onReady(registries, paged);
  });
  return null;
}

afterEach(() => cleanup());

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** The shell with the editor's panels, its menu rows and its search. */
async function mountEditor() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const built = withoutDevelopmentPanels(
    {
      panels: withWindowCategories(BUILT_IN_PANELS),
      modes: MODES,
      panelRail: [],
    },
    false,
  );
  let registries: ShellRegistries | null = null;
  let paged: unknown = null;
  await act(async () => {
    render(
      <PagedShell
        client={client}
        panels={built.panels}
        tools={BUILT_IN_TOOLS}
        modes={built.modes}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
      >
        <Capture
          onReady={(r, p) => {
            registries = r;
            paged = p;
          }}
        />
      </PagedShell>,
    );
  });
  await settle();
  const r = registries as ShellRegistries | null;
  if (!r) throw new Error("the shell did not mount");
  for (const row of hostMenuRows()) r.menus.register(row);
  const threads = viewCommands({} as never).find((c) => c.id === TEXT_THREADS);
  if (!threads) throw new Error("no Text threads command");
  r.commands.register(threads);
  registerSearchProviders(r, () => client);
  await settle();
  return { registries: r, paged };
}

describe("Show in menu", () => {
  test("DL-08.10 — search for text threads, choose Show in menu: View › Editing aids › Text threads receives focus, its check state and the canvas unchanged", async () => {
    const { registries, paged } = await mountEditor();
    const scope = scopeOf(paged);
    const invoked: string[] = [];
    registries.commands.observe((e) => {
      if (e.phase === "started") invoked.push(e.invocation.id);
    });
    const before = getViewToggle(scope, "textThreads");

    await act(async () => notifyPalette(scope, "open"));
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no palette");
      return el;
    });
    act(() => {
      fireEvent.change(input, { target: { value: "text threads" } });
    });
    const row = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>(
        `[cmdk-item][data-value="${TEXT_THREADS}"]`,
      );
      if (!el) throw new Error("no Text threads row");
      return el;
    });
    // The row says where it lives, in the menus' words.
    expect(
      row
        .querySelector("[data-palette-route]")
        ?.getAttribute("data-palette-route"),
    ).toBe("View ▸ Editing aids ▸ Text threads");
    const show = row.querySelector<HTMLElement>("[data-palette-show-in-menu]");
    expect(show?.textContent).toBe("Show in menu");
    act(() => {
      fireEvent.click(show!);
    });

    const revealed = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>(
        "[data-menu-revealed]",
      );
      if (!el) throw new Error("no revealed row");
      if (document.activeElement !== el) throw new Error("not focused yet");
      return el;
    });
    expect(document.body.querySelector("[cmdk-input]")).toBeNull();
    expect(revealed.textContent).toContain("Text threads");
    // The way there is open: View, then Editing aids.
    expect(
      document.body
        .querySelector('[data-menu-trigger="View"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    // Shown, not chosen: the check state is the toggle's, which did not move.
    expect(revealed.getAttribute("aria-checked")).toBe(String(before));
    expect(getViewToggle(scope, "textThreads")).toBe(before);
    expect(invoked).toEqual([]);
    await settle();
    expect(getViewToggle(scope, "textThreads")).toBe(before);
    expect(invoked).toEqual([]);
  });

  test("an old menu path finds its command, and Show in menu reveals it where it is now, running nothing", async () => {
    const { registries, paged } = await mountEditor();
    const scope = scopeOf(paged);
    const invoked: string[] = [];
    registries.commands.observe((e) => {
      if (e.phase === "started") invoked.push(e.invocation.id);
    });
    const selection = () =>
      JSON.stringify([
        (paged as { selection?: { elementSelection?: unknown } }).selection
          ?.elementSelection ?? null,
        (paged as { contentSelection?: { contentSelection?: unknown } })
          .contentSelection?.contentSelection ?? null,
      ]);
    const toggles = () => JSON.stringify(getViewToggle(scope, "textThreads"));
    const before = { selection: selection(), toggles: toggles() };

    await act(async () => notifyPalette(scope, "open"));
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no palette");
      return el;
    });
    act(() => {
      fireEvent.change(input, {
        target: { value: "Window ▸ Utilities ▸ Scripts" },
      });
    });
    const first = await waitFor(() => {
      const el = [
        ...document.body.querySelectorAll<HTMLElement>("[cmdk-item]"),
      ].find((item) => !item.closest("[hidden]"));
      if (el?.getAttribute("data-value") !== SCRIPT)
        throw new Error(`first row: ${el?.getAttribute("data-value")}`);
      return el;
    });
    act(() => {
      fireEvent.click(
        first.querySelector<HTMLElement>("[data-palette-show-in-menu]")!,
      );
    });
    const revealed = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>(
        "[data-menu-revealed]",
      );
      if (!el || document.activeElement !== el) throw new Error("not revealed");
      return el;
    });
    expect(
      document.body
        .querySelector('[data-menu-trigger="Window"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(revealed.textContent).toContain("Script");
    await settle();
    expect(invoked).toEqual([]);
    expect(selection()).toBe(before.selection);
    expect(toggles()).toBe(before.toggles);
  });
});
