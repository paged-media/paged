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

// Settings ▸ Workspace behavior and Reset workspace (Direct Layout ST, the
// brief's 12.06 and 12.07): the whole PagedShell in happy-dom over the
// real engine, in the Direct Layout workspace. The page's preview names
// each dock as the allocator arranges it while the window changes width;
// a reset is one workspace undo step that leaves another mode's
// workspace, the selected page and the zoom alone, and its undo brings
// back the groups and the widths.
//
// happy-dom lays nothing out: the editor root measures what the test sets.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect } from "react";

import { CanvasClient, type DocumentHandle } from "@paged-media/client";
import {
  createEditorScope,
  getPageSelection,
  memoryStorage,
  PagedShell,
  SETTINGS_COMMAND,
  setEditorStorage,
  setPageSelection,
  useDocument,
  useOptionalPaged,
  useRegistries,
  WORKSPACE_UNDO_COMMAND,
  type EditorScope,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
  {
    id: "data",
    title: "Data",
    icon: "panel-canvas",
    order: 1,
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
  "paged.stroke": "Stroke",
};

// ── a stored arrangement of the user's own ───────────────────────────

const tab = (id: string, order: number) => ({
  id,
  order,
  height: null,
  pinned: false,
  temporary: false,
});
const group = (id: string, tabs: string[], active = tabs[0]!) => ({
  id,
  active,
  tabs: tabs.map(tab),
});
const RIGHT = [
  group("right.styles", ["paged.paragraph-styles", "paged.library"]),
  group("right.paragraph", ["paged.paragraph", "paged.text-wrap"]),
  group("right.swatches", ["paged.swatches", "paged.color", "paged.stroke"]),
];
/** Design: wider docks, Stories closed, Masters on show. */
const DESIGN = {
  docks: {
    left: {
      width: 300,
      groups: [
        group(
          "left.pages",
          ["paged.pages", "paged.master-pages"],
          "paged.master-pages",
        ),
        group("left.layers", ["paged.layers"]),
      ],
    },
    right: { width: 360, groups: RIGHT },
  },
  lastGroup: { "paged.stories": "left.layers" },
};
/** Data: its own tabs (Layers and Stories closed, no Paragraph group). */
const DATA = {
  docks: {
    left: {
      width: 280,
      groups: [group("left.pages", ["paged.pages", "paged.master-pages"])],
    },
    right: { width: null, groups: [RIGHT[0], RIGHT[2]] },
  },
  lastGroup: {
    "paged.layers": "left.layers",
    "paged.stories": "left.layers",
    "paged.paragraph": "right.paragraph",
    "paged.text-wrap": "right.paragraph",
  },
};
const STORED = {
  schemaVersion: 2,
  workspaces: { design: DESIGN, data: DATA },
  barPins: {},
  toolPins: {},
  collapsed: [],
  autoCollapsed: [],
};

function Capture({
  handle,
  onPaged,
  onRegistries,
}: {
  handle: DocumentHandle;
  onPaged(p: PagedEditor): void;
  onRegistries(r: ShellRegistries): void;
}) {
  const paged = useOptionalPaged();
  const registries = useRegistries();
  const { setHandle } = useDocument();
  useLayoutEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    if (paged) onPaged(paged);
    onRegistries(registries);
  });
  return null;
}

// ── the editor root's size, for happy-dom ────────────────────────────

let rootSize: [number, number] = [0, 0];
const observers: ResizeObserverCallback[] = [];
const realRect = HTMLElement.prototype.getBoundingClientRect;
const RealResizeObserver = globalThis.ResizeObserver;

function stubRoot() {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.getAttribute("data-shell-body") === "direct") {
      const [w, h] = rootSize;
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: w,
        height: h,
        right: w,
        bottom: h,
        toJSON() {},
      } as DOMRect;
    }
    return realRect.call(this);
  };
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      observers.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  globalThis.ResizeObserver = RealResizeObserver;
  observers.length = 0;
  rootSize = [0, 0];
});

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const focused = () => document.activeElement as HTMLElement | null;
const press = async (key: string) => {
  await act(async () => {
    fireEvent.keyDown(focused() ?? document.body, { key });
  });
  await settle();
};

async function mount(size: [number, number]) {
  stubRoot();
  rootSize = size;
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792, undefined, {
    pages: 8,
  });
  const scope: EditorScope = createEditorScope();
  const storage = memoryStorage();
  storage.setItem("paged.layout.v2", JSON.stringify(STORED));
  setEditorStorage(scope, storage);
  let paged: PagedEditor | null = null;
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={Object.entries(TITLES).map(([id, title]) => ({
          id,
          title,
          component: () => <p data-test-panel={id}>{title}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
        directLayout={{ preview: true, url: true }}
      >
        <Capture
          handle={handle}
          onPaged={(p) => {
            paged = p;
          }}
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
    document.body.querySelector<T>(selector) ?? root.querySelector<T>(selector);
  const invoke = async (id: string, arg?: unknown) => {
    await act(async () => {
      await registries!.commands.invoke(id, arg);
    });
    await settle();
  };
  const pages = handle.pageIds.map(String);
  return {
    scope,
    pages,
    paged: () => paged!,
    q,
    invoke,
    resize: async (w: number, h: number) => {
      rootSize = [w, h];
      await act(async () => {
        for (const cb of observers) cb([], {} as ResizeObserver);
      });
      await settle();
    },
    /** A dock as the workspace draws it: docked (with its width), a
     *  drawer, or closed. */
    dock: (side: "left" | "right") => {
      const aside = q(`[data-dl-region="${side}-dock"]`);
      if (!aside) return null;
      const state =
        aside.parentElement?.getAttribute("data-dl-dock-state") ?? "docked";
      return state === "docked"
        ? { state, width: parseInt(aside.style.width, 10) }
        : { state };
    },
    /** The same dock as Settings ▸ Workspace behavior previews it. */
    previewed: (side: "left" | "right") => {
      const li = q(`[data-workspace-dock="${side}"]`);
      if (!li) return null;
      const state = li.getAttribute("data-dock-state")!;
      return state === "docked"
        ? { state, width: Number(li.getAttribute("data-dock-width")) }
        : { state };
    },
    tabs: (side: "left" | "right") =>
      [
        ...(q(`[data-dl-region="${side}-dock"]`)?.querySelectorAll(
          "[data-dl-group]",
        ) ?? []),
      ].map((g) => [
        g.getAttribute("data-dl-group"),
        [...g.querySelectorAll("[role=tab][data-dl-tab]")].map((t) =>
          t.getAttribute("data-dl-tab"),
        ),
      ]),
    /** Open the header's workspace selector and choose `attr`'s item. */
    choose: async (selector: string) => {
      const trigger = q("[data-dl-workspace]")!;
      act(() => trigger.focus());
      await press("Enter");
      for (let i = 0; i < 20 && !focused()?.matches(selector); i++)
        await press("ArrowDown");
      expect(focused()?.matches(selector)).toBe(true);
      await press("Enter");
    },
  };
}

describe("Settings ▸ Workspace behavior and Reset workspace", () => {
  test("DL-12.06 — from a wide view to 1,280 px, to 900 px and back, the preview names the left rail, the right drawer and the restored dock widths as the workspace draws them, and page 7 stays selected", async () => {
    const shell = await mount([1680, 1050]);
    act(() => setPageSelection(shell.scope, [shell.pages[6]!], shell.pages));
    await shell.invoke(SETTINGS_COMMAND, { page: "workspace-behavior" });
    expect(shell.q("[data-workspace-preview]")).not.toBeNull();

    // Wide: both docks docked at the user's widths.
    expect(shell.dock("left")).toEqual({ state: "docked", width: 300 });
    expect(shell.dock("right")).toEqual({ state: "docked", width: 360 });
    expect(shell.previewed("left")).toEqual(shell.dock("left"));
    expect(shell.previewed("right")).toEqual(shell.dock("right"));

    const seen: Record<number, unknown> = {};
    for (const width of [1280, 900, 1680]) {
      await shell.resize(width, 900);
      // The preview follows the window: its width and each dock as drawn.
      expect(shell.q("[data-workspace-preview] strong")?.textContent).toBe(
        `At this width (${width.toLocaleString("en")} px)`,
      );
      expect(shell.previewed("left")).toEqual(shell.dock("left"));
      expect(shell.previewed("right")).toEqual(shell.dock("right"));
      seen[width] = [shell.dock("left"), shell.dock("right")];
      // Page 7 stays selected through every change of width.
      expect(getPageSelection(shell.scope)).toEqual([shell.pages[6]]);
    }
    // At 1,280 px the left dock is a rail with its drawer; at 900 px the
    // right dock is a drawer too; back at the wide width both come back
    // docked at the widths the user gave them.
    expect(seen[1280]).toEqual([
      { state: "drawer" },
      { state: "docked", width: 360 },
    ]);
    expect(seen[900]).toEqual([{ state: "drawer" }, { state: "drawer" }]);
    expect(seen[1680]).toEqual([
      { state: "docked", width: 300 },
      { state: "docked", width: 360 },
    ]);
  });

  test("DL-12.07 — resetting Design leaves Data's tabs; undoing the reset brings back Design's groups and widths, and the selected page and the zoom never change", async () => {
    const shell = await mount([1680, 1050]);
    act(() => setPageSelection(shell.scope, [shell.pages[6]!], shell.pages));
    const camera = { scale: 1.5, tx: -40, ty: -2200 };
    await act(async () => {
      shell.paged().camera.setCamera(camera);
    });
    await settle();
    const designTabs = shell.tabs("left");
    expect(designTabs).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
      ["left.layers", ["paged.layers"]],
    ]);
    const designRight = shell.tabs("right");
    const unchanged = () => {
      expect(getPageSelection(shell.scope)).toEqual([shell.pages[6]]);
      const { scale, tx, ty } = shell.paged().camera.peekCamera();
      expect({ scale, tx, ty }).toEqual(camera);
    };

    // Window ▸ Workspace ▸ Reset workspace…, for Design only.
    await shell.invoke("paged.workspace.reset");
    const dialog = document.querySelector<HTMLElement>(
      '[data-dl-workspace-dialog="reset"]',
    )!;
    expect(dialog).not.toBeNull();
    await act(async () => {
      fireEvent.click(dialog.querySelector("[data-dl-reset]")!);
    });
    await settle();
    expect(shell.tabs("left")).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
      ["left.layers", ["paged.layers", "paged.stories"]],
    ]);
    expect(shell.dock("left")).toEqual({ state: "docked", width: 246 });
    expect(shell.dock("right")).toEqual({ state: "docked", width: 314 });
    unchanged();

    // Data keeps its own tabs and width.
    await shell.choose('[data-dl-workspace-option="data"]');
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe("Data");
    expect(shell.tabs("left")).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
    ]);
    expect(shell.tabs("right").map(([g]) => g)).toEqual([
      "right.styles",
      "right.swatches",
    ]);
    expect(shell.dock("left")).toEqual({ state: "docked", width: 280 });

    // Back in Design, undo the reset: its groups and widths return.
    await shell.choose('[data-dl-workspace-option="design"]');
    await shell.invoke(WORKSPACE_UNDO_COMMAND);
    expect(shell.tabs("left")).toEqual(designTabs);
    expect(shell.tabs("right")).toEqual(designRight);
    expect(shell.dock("left")).toEqual({ state: "docked", width: 300 });
    expect(shell.dock("right")).toEqual({ state: "docked", width: 360 });
    expect(
      shell
        .q('[data-dl-group="left.pages"] [role=tab][aria-selected="true"]')
        ?.getAttribute("data-dl-tab"),
    ).toBe("paged.master-pages");
    unchanged();
  });
});
