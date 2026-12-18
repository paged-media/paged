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

// Docking in the Direct Layout workspace (the brief's 07.02, ch03
// "Docking"; editor ADR 1251, SH-2): the whole PagedShell in happy-dom over
// the real engine. "Move panel…" moves Stroke after Text wrap from the
// keyboard as one workspace undo step that leaves the document's history
// alone; a drag past the threshold previews its place with a line and a
// label, Escape restores and a drop is one step; the separator between two
// groups has an accessible value, steps and a minimum, and its heights are
// stored in v2; the responsive allocator hides a group as a labelled row
// and a dock as a drawer, measured on the editor root, and never stores
// either.
//
// happy-dom lays nothing out, so the tests give the elements the docking
// and the allocator read a geometry of their own (`stubGeometry`).

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  escapeArbiterOf,
  memoryStorage,
  MOVE_PANEL_COMMAND,
  operationFeedbackOf,
  PagedShell,
  setEditorStorage,
  useRegistries,
  WORKSPACE_UNDO_COMMAND,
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
  "paged.stroke": "Stroke",
  "paged.preflight": "Preflight",
};

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  return null;
}

// ── a geometry for happy-dom ─────────────────────────────────────────

type Box = { x: number; y: number; w: number; h: number };
let rootSize: [number, number] = [0, 0];
/** Each group's drawn height (the separator test draws them taller). */
let groupH = 190;
const observers: ResizeObserverCallback[] = [];
const realRect = HTMLElement.prototype.getBoundingClientRect;
const RealResizeObserver = globalThis.ResizeObserver;

const domRect = ({ x, y, w, h }: Box) =>
  ({
    x,
    y,
    left: x,
    top: y,
    width: w,
    height: h,
    right: x + w,
    bottom: y + h,
    toJSON() {},
  }) as DOMRect;

/** The editor root measures `rootSize`; each dock, group, strip and tab a
 *  box of its own: the left dock at x 54, the right at 1000, groups
 *  `groupH` px high with a 6 px gutter from y 160, strips 38 px, tabs 80 px
 *  wide. */
function stubGeometry() {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.getAttribute("data-shell-body") === "direct")
      return domRect({ x: 0, y: 0, w: rootSize[0], h: rootSize[1] });
    const dock = this.closest<HTMLElement>("[data-dl-dock]");
    const side = dock?.getAttribute("data-dl-dock");
    const dx = side === "left" ? 54 : 1000;
    const dw = side === "left" ? 246 : 314;
    if (this.hasAttribute("data-dl-dock"))
      return domRect({ x: dx, y: 160, w: dw, h: 600 });
    const group = this.closest<HTMLElement>("[data-dl-group]");
    if (dock && group) {
      const groups = [...dock.querySelectorAll("[data-dl-group]")];
      const gy = 166 + groups.indexOf(group) * (groupH + 6);
      const gx = dx + 6;
      if (this === group)
        return domRect({ x: gx, y: gy, w: dw - 12, h: groupH });
      if (this.hasAttribute("data-dl-group-header"))
        return domRect({ x: gx, y: gy, w: dw - 12, h: 38 });
      if (this.hasAttribute("data-dl-tab")) {
        const tabs = [...group.querySelectorAll("[data-dl-tab]")];
        return domRect({
          x: gx + 20 + tabs.indexOf(this) * 80,
          y: gy,
          w: 80,
          h: 38,
        });
      }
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

async function resizeRoot(w: number, h: number) {
  rootSize = [w, h];
  await act(async () => {
    for (const cb of observers) cb([], {} as ResizeObserver);
  });
  await settle();
}

afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  globalThis.ResizeObserver = RealResizeObserver;
  observers.length = 0;
  rootSize = [0, 0];
  groupH = 190;
});

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mount(options: { size?: [number, number] } = {}) {
  stubGeometry();
  rootSize = options.size ?? [0, 0];
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  const storage = memoryStorage();
  setEditorStorage(scope, storage);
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
          onRegistries={(r) => {
            registries = r;
          }}
        />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  const q = (selector: string) => root.querySelector<HTMLElement>(selector);
  return {
    root,
    scope,
    client,
    handle,
    storage,
    registries: () => registries!,
    q,
    tab: (id: string) => q(`[role="tab"][data-dl-id="${id}"]`),
    tabs: (group: string) =>
      [...root.querySelectorAll(`[data-dl-group="${group}"] [role="tab"]`)].map(
        (el) => el.getAttribute("data-dl-id"),
      ),
    stored: async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 350));
      });
      return JSON.parse(storage.getItem("paged.layout.v2")!);
    },
  };
}

/** Whether Window ▸ Undo workspace change applies now. */
const undoState = (shell: { registries(): ShellRegistries }) =>
  shell.registries().commands.applicability?.(WORKSPACE_UNDO_COMMAND).state;

const focused = () => document.activeElement as HTMLElement | null;
const press = async (key: string, init: Record<string, unknown> = {}) => {
  await act(async () => {
    fireEvent.keyDown(focused() ?? document.body, { key, ...init });
  });
  await settle();
};

describe("Move panel… (DL-07.02)", () => {
  test("DL-07.02 — Using the keyboard, Stroke moves after Text wrap: Swatches keeps its group, the new group has one Stroke tab with the focus, and workspace Undo restores it without undoing a document edit", async () => {
    covers("command:paged.workspace.undo");
    const shell = await mount();
    // A document edit first: the move must not touch it.
    const pageId = String(shell.handle.pageIds[0]);
    const reply = await shell.client.mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [100, 40, 160, 300] },
    } as never);
    const frame = (reply as { payload: { createdId: unknown } }).payload
      .createdId as never;
    const logBefore = await shell.client.undoLog();

    // The keyboard: into the Swatches strip, to Stroke, its ⋯ menu.
    act(() => shell.tab("paged.swatches")!.focus());
    await press("End");
    expect(focused()).toBe(shell.tab("paged.stroke"));
    const more = shell.q(
      '[data-dl-group="right.swatches"] [data-dl-group-more]',
    )!;
    act(() => more.focus());
    await press("Enter");
    expect(focused()?.getAttribute("data-dl-move")).toBe("paged.stroke");
    await press("Enter");

    // The dialog: the same destinations as a drag.
    const dialog = document.querySelector<HTMLElement>(
      '[data-dl-move-dialog="paged.stroke"]',
    )!;
    expect(dialog).not.toBeNull();
    const options = [
      ...dialog.querySelectorAll<HTMLInputElement>("[data-dl-move-to]"),
    ].map((el) => el.parentElement!.textContent);
    expect(options).toEqual([
      "Left · Pages · 2 tabs",
      "Left · Layers · 2 tabs",
      "Right · Styles · 2 tabs",
      "Right · Paragraph · 2 tabs",
      "Right · Swatches · 3 tabs",
      "Left · new group below Layers",
      "Right · new group below Swatches",
    ]);
    // Focus moves to Paragraph; Space is a radio's activation (its click).
    const paragraph = dialog.querySelector<HTMLInputElement>(
      '[data-dl-move-to="right.paragraph"]',
    )!;
    act(() => paragraph.focus());
    await act(async () => {
      fireEvent.click(paragraph);
    });
    const position = dialog.querySelector<HTMLSelectElement>(
      "[data-dl-move-position]",
    )!;
    expect(position.options[position.selectedIndex]?.textContent).toBe(
      "After Text wrap",
    );
    expect(dialog.querySelector("[data-dl-move-hint]")?.textContent).toBe(
      "Color stays open in its group. You can undo this move from Window.",
    );
    const confirm = dialog.querySelector<HTMLElement>(
      "[data-dl-move-confirm]",
    )!;
    expect(confirm.textContent).toBe("Move Stroke");
    act(() => confirm.focus());
    await act(async () => {
      fireEvent.click(confirm);
    });
    await settle();

    expect(shell.tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
    ]);
    expect(shell.tabs("right.paragraph")).toEqual([
      "paged.paragraph",
      "paged.text-wrap",
      "paged.stroke",
    ]);
    expect(
      shell.root.querySelectorAll('[role="tab"][data-dl-id="paged.stroke"]'),
    ).toHaveLength(1);
    expect(focused()).toBe(shell.tab("paged.stroke"));
    expect(shell.tab("paged.stroke")?.getAttribute("aria-selected")).toBe(
      "true",
    );
    // Undo is offered for the workspace change.
    const toast = operationFeedbackOf(shell.scope)
      .snapshot()
      .toasts.find((t) => t.key === "paged.workspace|move");
    expect(toast?.report.remedy?.command).toBe(WORKSPACE_UNDO_COMMAND);
    // Kept visible: pinned where it went.
    expect(
      (await shell.stored()).workspaces.design.docks.right.groups
        .find((g: { id: string }) => g.id === "right.paragraph")
        .tabs.find((t: { id: string }) => t.id === "paged.stroke").pinned,
    ).toBe(true);

    // Workspace Undo restores the position, and only that.
    await act(async () => {
      await shell.registries().commands.invoke(WORKSPACE_UNDO_COMMAND);
    });
    await settle();
    expect(shell.tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
      "paged.stroke",
    ]);
    expect(shell.tabs("right.paragraph")).toEqual([
      "paged.paragraph",
      "paged.text-wrap",
    ]);
    expect(await shell.client.undoLog()).toEqual(logBefore);
    expect(await shell.client.elementProperties(frame)).not.toBeNull();
  });

  test("the command opens it for the panel shown last; Cancel changes nothing", async () => {
    covers("command:paged.workspace.movePanel");
    const shell = await mount();
    await act(async () => {
      shell.tab("paged.color")!.click();
    });
    await act(async () => {
      await shell.registries().commands.invoke(MOVE_PANEL_COMMAND);
    });
    await settle();
    const dialog = document.querySelector<HTMLElement>(
      '[data-dl-move-dialog="paged.color"]',
    );
    expect(dialog).not.toBeNull();
    const cancel = [...dialog!.querySelectorAll("button")].find(
      (b) => b.textContent === "Cancel",
    )!;
    await act(async () => {
      fireEvent.click(cancel);
    });
    await settle();
    expect(document.querySelector("[data-dl-move-dialog]")).toBeNull();
    expect(shell.tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
      "paged.stroke",
    ]);
    expect(undoState(shell)).toBe("disabled");
  });
});

describe("docking by drag (DL-07.02)", () => {
  const centre = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  };
  const move = async (x: number, y: number) => {
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: x, clientY: y });
    });
  };

  test("past the threshold a line and a label preview the place; Escape restores; a drop is one step", async () => {
    const shell = await mount();
    const stroke = shell.tab("paged.stroke")!;
    const at = centre(stroke);
    await act(async () => {
      fireEvent.pointerDown(stroke, { button: 0, ...at });
    });
    // Under the threshold: nothing yet.
    await move(at.clientX + 3, at.clientY + 2);
    expect(document.querySelector("[data-dl-drop-overlay]")).toBeNull();
    // Over the end of Paragraph's strip.
    await move(1290, 380);
    expect(document.querySelector("[data-dl-drop-label]")?.textContent).toBe(
      "Right · Paragraph · after Text wrap",
    );
    expect(document.querySelector("[data-dl-drop-line]")).not.toBeNull();
    // The moving tab alone carries the shadow.
    expect(stroke.getAttribute("data-dl-moving")).toBe("true");
    // Over the lower half of Styles: a new group below it.
    await move(1100, 300);
    expect(document.querySelector("[data-dl-drop-label]")?.textContent).toBe(
      "Right · below Styles",
    );
    // Escape (the Escape arbiter's, at the gesture tier) restores: nothing
    // moved, no undo step.
    await act(async () => {
      fireEvent.keyDown(stroke, { key: "Escape" });
    });
    expect(escapeArbiterOf(shell.scope).last()?.id).toBe(
      "paged.workspace.dockDrag",
    );
    expect(document.querySelector("[data-dl-drop-overlay]")).toBeNull();
    expect(shell.tabs("right.swatches")).toContain("paged.stroke");
    expect(undoState(shell)).toBe("disabled");

    // Again, dropped below Styles: Stroke has a group of its own there.
    await act(async () => {
      fireEvent.pointerDown(stroke, { button: 0, ...centre(stroke) });
    });
    await move(1100, 300);
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 1100, clientY: 300 });
    });
    await settle();
    const groups = [
      ...shell.root.querySelectorAll('[data-dl-dock="right"] [data-dl-group]'),
    ].map((g) => g.getAttribute("data-dl-group"));
    expect(groups).toEqual([
      "right.styles",
      "right.group-1",
      "right.paragraph",
      "right.swatches",
    ]);
    expect(shell.tabs("right.group-1")).toEqual(["paged.stroke"]);
    expect(focused()).toBe(shell.tab("paged.stroke"));
    // One step undoes it.
    await act(async () => {
      await shell.registries().commands.invoke(WORKSPACE_UNDO_COMMAND);
    });
    await settle();
    expect(shell.tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
      "paged.stroke",
    ]);
    expect(shell.q('[data-dl-group="right.group-1"]')).toBeNull();
  });

  test("a closed dock opens a transient destination while a tab is dragged", async () => {
    const shell = await mount();
    const more = shell.q('[data-dl-group="left.layers"] [data-dl-group-more]')!;
    act(() => more.focus());
    await press("Enter");
    while (!focused()?.hasAttribute("data-dl-hide-dock"))
      await press("ArrowDown");
    await press("Enter");
    expect(shell.q('[data-dl-dock-state="closed"]')).not.toBeNull();
    expect(shell.q('[data-dl-dock="left"]')).toBeNull();
    const stroke = shell.tab("paged.stroke")!;
    await act(async () => {
      fireEvent.pointerDown(stroke, { button: 0, ...centre(stroke) });
    });
    await move(900, 380);
    // The strip is a destination for the drag only.
    expect(shell.q('[data-dl-dock="left"]')).not.toBeNull();
    await move(100, 400);
    expect(document.querySelector("[data-dl-drop-label]")?.textContent).toBe(
      "Left · new group",
    );
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 100, clientY: 400 });
    });
    await settle();
    // Dropped there, the dock opens to show it.
    expect(shell.q('[data-dl-dock-state="closed"]')).toBeNull();
    expect(
      shell.root
        .querySelector('[role="tab"][data-dl-id="paged.stroke"]')
        ?.closest("[data-dl-dock]")
        ?.getAttribute("data-dl-dock"),
    ).toBe("left");
  });
});

describe("the separator between groups", () => {
  test("an accessible value, arrow steps, the minimum, and heights stored in v2", async () => {
    groupH = 300;
    const shell = await mount();
    // The groups are observed as they are laid out.
    await resizeRoot(1680, 1050);
    const sep = shell.q('[data-dl-group-splitter="right.styles"]')!;
    expect(sep.getAttribute("role")).toBe("separator");
    expect(sep.getAttribute("aria-orientation")).toBe("horizontal");
    expect(sep.getAttribute("aria-label")).toBe("Resize Styles");
    expect(sep.getAttribute("aria-valuenow")).toBe("300");
    expect(sep.getAttribute("aria-valuemin")).toBe("188");
    // Styles and Paragraph share 600 px; Paragraph keeps its 188.
    expect(sep.getAttribute("aria-valuemax")).toBe("412");
    act(() => sep.focus());
    await press("ArrowDown");
    expect(sep.getAttribute("aria-valuenow")).toBe("308");
    await press("ArrowDown", { shiftKey: true });
    expect(sep.getAttribute("aria-valuenow")).toBe("348");
    await press("Home");
    expect(sep.getAttribute("aria-valuenow")).toBe("188");
    // Never under the group's working minimum.
    await press("ArrowUp");
    expect(sep.getAttribute("aria-valuenow")).toBe("188");
    await press("End");
    expect(sep.getAttribute("aria-valuenow")).toBe("412");
    const stored = await shell.stored();
    const styles = stored.workspaces.design.docks.right.groups[0];
    expect(styles.tabs[0].height).toBe(412);
    // Not a workspace undo step.
    expect(undoState(shell)).toBe("disabled");
    // Enter shares the dock's height again.
    act(() => shell.q('[data-dl-group-splitter="right.styles"]')!.focus());
    await press("Enter");
    expect(
      (await shell.stored()).workspaces.design.docks.right.groups[0].tabs[0]
        .height,
    ).toBeNull();
  });
});

describe("the responsive allocator, on the editor root (ch03)", () => {
  test("a short root makes the lowest right group a labelled row; it returns with the room, and is never stored", async () => {
    const shell = await mount({ size: [1680, 1050] });
    expect(
      shell.q('[data-dl-group="right.swatches"][data-dl-collapsed]'),
    ).toBeNull();
    await resizeRoot(1366, 768);
    const row = shell.q('[data-dl-group="right.swatches"]')!;
    expect(row.getAttribute("data-dl-collapsed")).toBe("true");
    // A labelled row: its tabs name it, its content is hidden.
    expect(shell.tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
      "paged.stroke",
    ]);
    expect(
      row.querySelector<HTMLElement>("[data-dl-content]")?.parentElement?.style
        .display,
    ).toBe("none");
    // Nothing the allocator did is the user's: nothing is written.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
    expect(shell.storage.getItem("paged.layout.v2")).toBeNull();
    await resizeRoot(1680, 1050);
    expect(row.hasAttribute("data-dl-collapsed")).toBe(false);
  });

  test("restore only what was auto-hidden: a group the user collapsed stays a row", async () => {
    const shell = await mount({ size: [1680, 1050] });
    await act(async () => {
      shell.q('[data-dl-collapse-group="right.styles"]')!.click();
    });
    await resizeRoot(1366, 768);
    await resizeRoot(1680, 1050);
    expect(
      shell
        .q('[data-dl-group="right.styles"]')
        ?.getAttribute("data-dl-collapsed"),
    ).toBe("true");
    expect(
      shell
        .q('[data-dl-group="right.swatches"]')
        ?.hasAttribute("data-dl-collapsed"),
    ).toBe(false);
    expect((await shell.stored()).collapsed).toEqual(["right.styles"]);
  });

  test("a narrow root makes the left dock a drawer; Keep docked overrides it for the session, and the right dock yields instead", async () => {
    const shell = await mount({ size: [1100, 900] });
    expect(shell.q('[data-dl-dock-state="drawer"]')).not.toBeNull();
    const show = shell.q('[data-dl-show-dock="left"]')!;
    expect(show.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      show.click();
    });
    expect(show.getAttribute("aria-expanded")).toBe("true");
    expect(shell.q("[data-dl-drawer-dock]")?.style.display).toBe("flex");
    await act(async () => {
      shell.q('[data-dl-pin-dock="left"]')!.click();
    });
    await settle();
    expect(shell.q('[data-dl-show-dock="left"]')).toBeNull();
    expect(shell.q('[data-dl-region="left-dock"]')?.style.display).toBe("flex");
    // The canvas still needs its working width: the right dock yields.
    expect(shell.q('[data-dl-show-dock="right"]')).not.toBeNull();
    // Wide again: both docked, and the keep is no longer needed.
    await resizeRoot(1680, 1050);
    expect(shell.q('[data-dl-dock-state="drawer"]')).toBeNull();
    // None of it was stored: the drawer, the keep, the yield.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
    expect(shell.storage.getItem("paged.layout.v2")).toBeNull();
  });
});
