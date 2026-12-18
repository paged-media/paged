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

// All panels in the Direct Layout workspace (the brief's 07.01; editor ADR
// 1251, SH-2): the whole PagedShell in happy-dom over the real engine. One
// picker opens from Window ▸ Find panel…, the shelf and a group's "+"; it
// shows each panel's owner and where it is; choosing an open panel shows
// and focuses its existing tab, never a second one, and leaves the dock's
// width, the panel's own state and the text selection as they were;
// choosing a closed panel from a group's "+" adds it there.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useState } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  PagedShell,
  setEditorStorage,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { covers } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
];

const TITLES: Record<string, string> = {
  "paged.pages": "Pages",
  "paged.master-pages": "Masters",
  "paged.layers": "Layers",
  "paged.stories": "Stories",
  "paged.paragraph-styles": "Styles",
  "paged.library": "Library",
  "paged.paragraph": "Paragraph",
  "paged.text-wrap": "Text wrap",
  "paged.swatches": "Swatches",
  "paged.color": "Color",
  "paged.preflight": "Preflight",
};

/** Stroke keeps a setting of its own while it is mounted. */
function StrokePanel() {
  const [weight, setWeight] = useState("1 pt");
  return (
    <input
      aria-label="Weight"
      data-stroke-weight
      value={weight}
      onChange={(e) => setWeight(e.target.value)}
    />
  );
}

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  return null;
}

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const focused = () => document.activeElement as HTMLElement | null;
const press = async (key: string, init: Record<string, unknown> = {}) => {
  await act(async () => {
    fireEvent.keyDown(focused() ?? document.body, { key, ...init });
  });
  await settle();
};

interface ExtraPanel {
  id: string;
  title: string;
  source?: string;
  component: () => ReturnType<typeof StrokePanel>;
}

async function mount(extra: readonly ExtraPanel[] = []) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={[
          ...Object.entries(TITLES).map(([id, title]) => ({
            id,
            title,
            component: () => <p data-test-panel={id}>{title}</p>,
          })),
          { id: "paged.stroke", title: "Stroke", component: StrokePanel },
          {
            id: "paged.draw.brushes",
            title: "Brushes",
            source: "paged.draw",
            component: () => <p>Brushes</p>,
          },
          {
            id: "paged.repl",
            title: "REPL",
            devOnly: true,
            component: () => <p>REPL</p>,
          },
          ...extra,
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
        directLayout={{ preview: true, url: true }}
      >
        <Capture
          onRegistries={(r) => {
            registries = r;
          }}
        />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  const picker = () =>
    document.querySelector<HTMLElement>("[data-panel-picker]");
  return {
    client,
    handle,
    registries: () => registries!,
    q,
    picker,
    tab: (id: string) => q(`[role="tab"][data-dl-id="${id}"]`),
    tabsOf: (id: string) =>
      root.querySelectorAll(`[role="tab"][data-dl-id="${id}"]`).length,
    /** Type into the picker and read its options. */
    find: async (text: string) => {
      const input = picker()!.querySelector<HTMLInputElement>(
        "[data-panel-picker-query]",
      )!;
      expect(focused()).toBe(input);
      await act(async () => {
        fireEvent.change(input, { target: { value: text } });
      });
      return [
        ...picker()!.querySelectorAll<HTMLElement>(
          "[data-panel-picker-option]",
        ),
      ].map((o) => ({
        id: o.getAttribute("data-panel-picker-option"),
        owner: o.querySelector("[data-panel-picker-owner]")?.textContent,
        where: o.querySelector("[data-panel-picker-location]")?.textContent,
        selected: o.getAttribute("aria-selected"),
      }));
    },
  };
}

describe("All panels (DL-07.01)", () => {
  test("DL-07.01 — with the right dock collapsed and the caret in the headline, finding Stroke twice reopens its one tab, with its width and settings intact and the text selection preserved", async () => {
    covers("command:paged.workspace.allPanels");
    const shell = await mount();
    // The headline, with the caret in it.
    const pageId = String(shell.handle.pageIds[0]);
    await shell.client.mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [72, 72, 120, 400] },
    } as never);
    const stories = (await shell.client.collection("stories")) as {
      id: string;
    }[];
    const storyId = stories[stories.length - 1]!.id;
    await shell.client.mutate({
      op: "insertText",
      args: { storyId, offset: 0, text: "Paper that folds" },
    } as never);
    await act(async () => {
      await shell.client.setSelection({
        storyId,
        start: 6,
        end: 6,
        affinity: false,
      });
    });
    // From here on nothing may change the selection.
    const selectionCalls: unknown[] = [];
    const client = shell.client as unknown as Record<string, unknown>;
    for (const name of ["setSelection", "setElementSelection"]) {
      const real = client[name] as (...a: unknown[]) => unknown;
      client[name] = (...a: unknown[]) => {
        selectionCalls.push([name, ...a]);
        return real.apply(shell.client, a);
      };
    }

    // The right dock at a width of its own, its Stroke setting changed.
    const splitter = shell.q('[data-dock-splitter="right"]')!;
    act(() => splitter.focus());
    await press("ArrowLeft", { shiftKey: true });
    const width = splitter.getAttribute("aria-valuenow");
    expect(width).not.toBe("314");
    act(() => shell.tab("paged.stroke")!.click());
    await settle();
    const weight = shell.q<HTMLInputElement>("[data-stroke-weight]")!;
    await act(async () => {
      fireEvent.change(weight, { target: { value: "2.5 pt" } });
    });

    // Then the right dock collapsed.
    const more = shell.q(
      '[data-dl-group="right.swatches"] [data-dl-group-more]',
    )!;
    act(() => more.focus());
    await press("Enter");
    while (!focused()?.hasAttribute("data-dl-hide-dock"))
      await press("ArrowDown");
    await press("Enter");
    expect(shell.q('[data-dl-dock="right"]')).toBeNull();

    // Once from Window ▸ Find panel…
    await act(async () => {
      await shell.registries().commands.invoke("paged.workspace.allPanels");
    });
    await settle();
    expect(shell.picker()?.getAttribute("data-panel-picker")).toBe("");
    // The developer surface is never offered; a module's panel names its
    // module.
    const all = await shell.find("");
    expect(all.map((o) => o.id)).not.toContain("paged.repl");
    expect(all.find((o) => o.id === "paged.draw.brushes")).toMatchObject({
      owner: "Draw",
      where: "Not open",
    });
    const first = await shell.find("Stroke");
    expect(first[0]).toEqual({
      id: "paged.stroke",
      owner: "Core",
      where: "Right dock · Swatches group · hidden",
      selected: "true",
    });
    await press("Enter");
    expect(shell.picker()).toBeNull();
    expect(shell.q('[data-dl-dock="right"]')).not.toBeNull();
    expect(shell.tabsOf("paged.stroke")).toBe(1);
    expect(focused()).toBe(shell.tab("paged.stroke"));
    expect(shell.tab("paged.stroke")?.getAttribute("aria-selected")).toBe(
      "true",
    );

    // Twice, from the shelf's All panels: still the one tab.
    act(() => shell.q("[data-dl-all-panels]")!.click());
    await settle();
    const second = await shell.find("str");
    expect(second[0]).toMatchObject({
      id: "paged.stroke",
      where: "Right dock · Swatches group",
    });
    await press("Enter");
    expect(shell.tabsOf("paged.stroke")).toBe(1);
    expect(focused()).toBe(shell.tab("paged.stroke"));

    // Its width, its own setting and the text selection are as they were.
    expect(
      shell.q('[data-dock-splitter="right"]')?.getAttribute("aria-valuenow"),
    ).toBe(width);
    expect(shell.q<HTMLInputElement>("[data-stroke-weight]")?.value).toBe(
      "2.5 pt",
    );
    expect(selectionCalls).toEqual([]);
  });

  test("from a group's +: an open panel is shown where it is, a closed one joins the group", async () => {
    const shell = await mount();
    act(() =>
      shell.q('[data-dl-group="right.paragraph"] [data-dl-add-panel]')!.click(),
    );
    await settle();
    expect(shell.picker()?.getAttribute("data-panel-picker")).toBe(
      "right.paragraph",
    );
    expect(shell.picker()?.textContent).toContain(
      "Add a panel to the Paragraph group",
    );
    // Stroke is open elsewhere: Enter shows it there, no second tab.
    const stroke = await shell.find("Stroke");
    expect(stroke[0]?.where).toBe("Right dock · Swatches group");
    expect(
      shell.picker()?.querySelector("[data-panel-picker-hint]")?.textContent,
    ).toBe("Enter shows its tab.");
    await press("Enter");
    expect(shell.tabsOf("paged.stroke")).toBe(1);
    expect(
      shell
        .tab("paged.stroke")
        ?.closest("[data-dl-group]")
        ?.getAttribute("data-dl-group"),
    ).toBe("right.swatches");

    // Preflight is not open: Enter adds it to Paragraph's group.
    act(() =>
      shell.q('[data-dl-group="right.paragraph"] [data-dl-add-panel]')!.click(),
    );
    await settle();
    const preflight = await shell.find("pre");
    expect(preflight[0]).toMatchObject({
      id: "paged.preflight",
      where: "Not open",
    });
    expect(
      shell.picker()?.querySelector("[data-panel-picker-hint]")?.textContent,
    ).toBe("Enter adds it to the Paragraph group.");
    await press("Enter");
    expect(
      shell
        .tab("paged.preflight")
        ?.closest("[data-dl-group]")
        ?.getAttribute("data-dl-group"),
    ).toBe("right.paragraph");
    expect(focused()).toBe(shell.tab("paged.preflight"));
  });

  test("the keyboard moves through the results; Escape closes and changes nothing", async () => {
    const shell = await mount();
    act(() => shell.q("[data-dl-all-panels]")!.click());
    await settle();
    const results = await shell.find("s");
    expect(results.length).toBeGreaterThan(2);
    await press("ArrowDown");
    const options = shell.picker()!.querySelectorAll("[role=option]");
    expect(options[1]?.getAttribute("aria-selected")).toBe("true");
    const input = shell.picker()!.querySelector("[data-panel-picker-query]")!;
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    await press("Escape");
    expect(shell.picker()).toBeNull();
    expect(shell.tabsOf("paged.stroke")).toBe(1);
  });
});

describe("Window (DL-08.09)", () => {
  test("DL-08.09 — Find panel…: Stroke finds the page's and Draw's panels and opens both; with the dock collapsed one reopens without a second tab; undoing a workspace reset brings the pin and the width back", async () => {
    covers(
      "command:paged.workspace.allPanels",
      "command:paged.workspace.reset",
    );
    const shell = await mount([
      {
        id: "paged.draw.stroke",
        title: "Stroke",
        source: "paged.draw",
        component: () => <p data-test-panel="paged.draw.stroke">Stroke</p>,
      },
    ]);
    const findPanel = async () => {
      await act(async () => {
        await shell.registries().commands.invoke("paged.workspace.allPanels");
      });
      await settle();
      expect(shell.picker()).not.toBeNull();
    };
    const groupOf = (id: string) =>
      shell.tab(id)?.closest("[data-dl-group]")?.getAttribute("data-dl-group");

    // Two results, each naming its owner and where it is.
    await findPanel();
    const found = await shell.find("Stroke");
    expect(found.slice(0, 2)).toEqual([
      {
        id: "paged.stroke",
        owner: "Core",
        where: "Right dock · Swatches group",
        selected: "true",
      },
      {
        id: "paged.draw.stroke",
        owner: "Draw",
        where: "Not open",
        selected: "false",
      },
    ]);
    await press("Enter");
    expect(focused()).toBe(shell.tab("paged.stroke"));
    await findPanel();
    await shell.find("Stroke");
    await press("ArrowDown");
    await press("Enter");
    expect(shell.tabsOf("paged.draw.stroke")).toBe(1);
    expect(focused()).toBe(shell.tab("paged.draw.stroke"));
    const drawGroup = groupOf("paged.draw.stroke")!;
    const side = drawGroup.split(".")[0]!;

    // Its dock collapsed, then the panel reopened: its one tab again.
    const more = shell.q(
      `[data-dl-group="${drawGroup}"] [data-dl-group-more]`,
    )!;
    act(() => more.focus());
    await press("Enter");
    while (!focused()?.hasAttribute("data-dl-hide-dock"))
      await press("ArrowDown");
    await press("Enter");
    expect(shell.q(`[data-dl-dock="${side}"]`)).toBeNull();
    await findPanel();
    const again = await shell.find("Stroke");
    expect(again[1]?.where).toContain("hidden");
    await press("ArrowDown");
    await press("Enter");
    expect(shell.q(`[data-dl-dock="${side}"]`)).not.toBeNull();
    expect(shell.tabsOf("paged.draw.stroke")).toBe(1);
    expect(shell.tabsOf("paged.stroke")).toBe(1);
    expect(focused()).toBe(shell.tab("paged.draw.stroke"));

    // A pin and a width of this workspace's own.
    const pin = () => shell.q(`[data-dl-group="${drawGroup}"] [data-dl-pin]`);
    act(() => pin()!.click());
    await settle();
    expect(pin()?.getAttribute("aria-pressed")).toBe("true");
    const splitter = () => shell.q(`[data-dock-splitter="${side}"]`);
    act(() => splitter()!.focus());
    await press("ArrowLeft", { shiftKey: true });
    const width = splitter()!.getAttribute("aria-valuenow");

    // Reset, from Window ▸ Reset current workspace…, previews and resets.
    await act(async () => {
      await shell.registries().commands.invoke("paged.workspace.reset");
    });
    await settle();
    const dialog = document.querySelector('[data-dl-workspace-dialog="reset"]');
    expect(dialog).not.toBeNull();
    act(() => dialog!.querySelector<HTMLElement>("[data-dl-reset]")!.click());
    await settle();
    expect(shell.tabsOf("paged.draw.stroke")).toBe(0);
    expect(splitter()?.getAttribute("aria-valuenow")).not.toBe(width);

    // Undone: the panel, its pin and the width are back.
    await act(async () => {
      await shell.registries().commands.invoke("paged.workspace.undo");
    });
    await settle();
    expect(shell.tabsOf("paged.draw.stroke")).toBe(1);
    expect(groupOf("paged.draw.stroke")).toBe(drawGroup);
    expect(pin()?.getAttribute("aria-pressed")).toBe("true");
    expect(splitter()?.getAttribute("aria-valuenow")).toBe(width);
    expect(shell.tabsOf("paged.stroke")).toBe(1);
  });
});
