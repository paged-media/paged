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

// Named workspaces in the Direct Layout workspace (the brief's 07.04;
// editor ADR 1251, SH-2): the whole PagedShell in happy-dom over the real
// engine. Saved from Window ▸ Workspace while a narrow root has made the
// left dock a drawer, a workspace keeps the dock as the user arranged it
// and the pins; chosen again in another document and a wide root, it
// brings them back and no selection of the first document. A taken name
// offers Replace with what replacing changes, or another name; Rename,
// Delete and Reset are workspace undo steps.
//
// happy-dom lays nothing out: the editor root measures what the test sets.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect } from "react";

import { CanvasClient, type DocumentHandle } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  setEditorStorage,
  useDocument,
  useOptionalPaged,
  useRegistries,
  WORKSPACE_UNDO_COMMAND,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { covers } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
  {
    id: "write",
    title: "Write",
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

async function mount(size: [number, number], storage = memoryStorage()) {
  stubRoot();
  rootSize = size;
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  let paged: PagedEditor | null = null;
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={Object.entries(TITLES).map(([id, title]) => ({
          id,
          title,
          component: () => <p data-test-panel={id}>{title}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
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
      </TestShell>,
    );
  });
  await settle();
  const root = view.container;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  const invoke = async (id: string) => {
    await act(async () => {
      await registries!.commands.invoke(id);
    });
    await settle();
  };
  return {
    client,
    handle,
    storage,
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
    dialog: (kind: string) =>
      document.querySelector<HTMLElement>(
        `[data-dl-workspace-dialog="${kind}"]`,
      ),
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
    /** Type `name` into the open dialog's name field and submit. */
    name: async (kind: string, name: string, submit: string) => {
      const dialog = document.querySelector<HTMLElement>(
        `[data-dl-workspace-dialog="${kind}"]`,
      )!;
      const input = dialog.querySelector<HTMLInputElement>(
        "[data-dl-workspace-name]",
      )!;
      await act(async () => {
        fireEvent.change(input, { target: { value: name } });
      });
      await act(async () => {
        fireEvent.click(dialog.querySelector<HTMLElement>(submit)!);
      });
      await settle();
    },
    stored: async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 350));
      });
      return JSON.parse(storage.getItem("paged.layout.v2") ?? "null");
    },
    pinned: (group: string) =>
      q(`[data-dl-group="${group}"] [data-dl-pin]`)?.getAttribute(
        "aria-pressed",
      ),
  };
}

describe("named workspaces (DL-07.04)", () => {
  test("DL-07.04 — saved while the left dock is a drawer, Long-form features brings the full left dock and its pins back in another document and a wide window, without the first document's selected object", async () => {
    covers("command:paged.workspace.saveAs");
    covers("command:paged.workspace.reset");
    const shell = await mount([1100, 900]);
    // A laptop root: the left dock is a drawer, for now.
    expect(shell.q('[data-dl-dock-state="drawer"]')).not.toBeNull();
    // An object selected in this document, and pins of the user's own.
    const pageId = String(shell.handle.pageIds[0]);
    const reply = (await shell.client.mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [72, 72, 160, 400] },
    } as never)) as unknown as { payload: { createdId: never } };
    const frame = reply.payload.createdId;
    await act(async () => {
      shell.paged().selection.setElementSelection([frame]);
    });
    await settle();
    for (const group of ["left.pages", "right.swatches"])
      await act(async () => {
        shell.q(`[data-dl-group="${group}"] [data-dl-pin]`)!.click();
      });
    expect(shell.pinned("left.pages")).toBe("true");

    // Window ▸ Workspace ▸ Save workspace as…
    await shell.invoke("paged.workspace.saveAs");
    const save = shell.dialog("save")!;
    expect(save.querySelector("[data-dl-saves-docked]")).not.toBeNull();
    await shell.name("save", "Long-form features", "[data-dl-save]");
    expect(shell.dialog("save")).toBeNull();
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe(
      "Long-form features",
    );
    // What the window hid is not stored: the dock is saved docked.
    const stored = await shell.stored();
    const saved = stored.workspaces["Long-form features"];
    expect(saved.named).toBe(true);
    expect(saved.docks.left.groups.map((g: { id: string }) => g.id)).toEqual([
      "left.pages",
      "left.layers",
    ]);
    expect(stored.collapsed).toEqual([]);
    expect(stored.autoCollapsed).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain("selection");

    // Back in Design, reset: no pins there now.
    await shell.choose('[data-dl-workspace-option="design"]');
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe("Design");
    await shell.invoke("paged.workspace.reset");
    const reset = shell.dialog("reset")!;
    expect(
      [...reset.querySelectorAll("[data-dl-workspace-changes] li")].map(
        (li) => li.textContent,
      ),
    ).toEqual([
      "Pages is no longer kept open",
      "Swatches is no longer kept open",
    ]);
    await act(async () => {
      fireEvent.click(reset.querySelector("[data-dl-reset]")!);
    });
    await settle();
    expect(shell.pinned("left.pages")).toBe("false");

    // Another document, in a wide window.
    const next = await shell.client.newBlankDocument(612, 792);
    await act(async () => {
      shell.paged().document.setHandle(next);
    });
    await settle();
    await shell.resize(1680, 1050);
    expect(shell.q('[data-dl-dock-state="drawer"]')).toBeNull();

    await shell.choose('[data-dl-workspace-option="Long-form features"]');
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe(
      "Long-form features",
    );
    // The full left dock, docked, and the pins.
    const left = shell.q('[data-dl-region="left-dock"]')!;
    expect(left.style.display).toBe("flex");
    expect(
      [...left.querySelectorAll("[data-dl-group]")].map((g) =>
        g.getAttribute("data-dl-group"),
      ),
    ).toEqual(["left.pages", "left.layers"]);
    expect(shell.pinned("left.pages")).toBe("true");
    expect(shell.pinned("right.swatches")).toBe("true");
    // Nothing of the first document's selection comes with it.
    expect(shell.paged().selection.elementSelection).toEqual([]);
  });

  test("a taken name offers Replace with what changes, or another name; Rename and Delete are undo steps", async () => {
    covers("command:paged.workspace.rename");
    covers("command:paged.workspace.delete");
    const shell = await mount([1680, 1050]);
    await shell.invoke("paged.workspace.saveAs");
    await shell.name("save", "Proofing", "[data-dl-save]");
    // In Design's own workspace, a change, then the same name again.
    await shell.choose('[data-dl-workspace-option="design"]');
    await act(async () => {
      shell.q('[data-dl-group="right.swatches"] [data-dl-pin]')!.click();
    });
    await shell.invoke("paged.workspace.saveAs");
    await shell.name("save", "proofing", "[data-dl-save]");
    const save = shell.dialog("save")!;
    const duplicate = save.querySelector("[data-dl-duplicate]")!;
    expect(duplicate.getAttribute("data-dl-duplicate")).toBe("Proofing");
    expect(duplicate.querySelector("[role=alert]")?.textContent).toBe(
      "A workspace named “Proofing” exists.",
    );
    expect(
      [...duplicate.querySelectorAll("[data-dl-workspace-changes] li")].map(
        (li) => li.textContent,
      ),
    ).toEqual(["Swatches is kept open"]);
    // Another name: the choice goes, the field is the user's again.
    await act(async () => {
      fireEvent.click(duplicate.querySelector("[data-dl-other-name]")!);
    });
    expect(save.querySelector("[data-dl-duplicate]")).toBeNull();
    // Replace: the one workspace, now with the pin.
    await shell.name("save", "Proofing", "[data-dl-save]");
    await act(async () => {
      fireEvent.click(save.querySelector("[data-dl-replace]")!);
    });
    await settle();
    let stored = await shell.stored();
    expect(
      Object.keys(stored.workspaces).filter((k) => stored.workspaces[k].named),
    ).toEqual(["Proofing"]);

    // Rename: a mode's name is taken; another is not.
    await shell.invoke("paged.workspace.rename");
    const rename = shell.dialog("rename")!;
    const input = rename.querySelector<HTMLInputElement>(
      "[data-dl-workspace-name]",
    )!;
    await act(async () => {
      fireEvent.change(input, { target: { value: "Design" } });
    });
    expect(rename.querySelector("[role=alert]")?.textContent).toBe(
      "A workspace named “Design” exists.",
    );
    expect(
      rename.querySelector<HTMLButtonElement>("[data-dl-rename]")?.disabled,
    ).toBe(true);
    await shell.name("rename", "Print proofing", "[data-dl-rename]");
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe("Print proofing");

    // Delete: back to the mode's workspace, and Undo returns it.
    await shell.invoke("paged.workspace.delete");
    expect(shell.q("[data-dl-workspace]")?.textContent).toBe("Design");
    stored = await shell.stored();
    expect(stored.workspaces["Print proofing"]).toBeUndefined();
    await shell.invoke(WORKSPACE_UNDO_COMMAND);
    stored = await shell.stored();
    expect(stored.workspaces["Print proofing"]?.named).toBe(true);
  });
});

describe("Adapt the workspace to the window (editor ADR 1208)", () => {
  test("off, the left dock stays docked in a laptop's width; on again, it gives way; the choice is remembered", async () => {
    covers(
      "command:paged.view.adaptiveWorkspace",
      "setting:paged.adaptiveWorkspace",
    );
    const shell = await mount([1100, 900]);
    const drawer = () => shell.q('[data-dl-dock-state="drawer"]') !== null;
    expect(drawer()).toBe(true);
    await shell.invoke("paged.view.adaptiveWorkspace");
    expect(drawer()).toBe(false);
    expect(shell.storage.getItem("paged.adaptiveWorkspace")).toBe("off");
    await shell.invoke("paged.view.adaptiveWorkspace");
    expect(drawer()).toBe(true);
    expect(shell.storage.getItem("paged.adaptiveWorkspace")).toBe("on");
  });

  test("a stored off is read at the start", async () => {
    covers("setting:paged.adaptiveWorkspace");
    const storage = memoryStorage();
    storage.setItem("paged.adaptiveWorkspace", "off");
    const shell = await mount([1100, 900], storage);
    expect(shell.q('[data-dl-dock-state="drawer"]')).toBeNull();
  });
});
