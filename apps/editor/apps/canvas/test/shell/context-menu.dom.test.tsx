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

// F-27 (UX audit): a right-click on the canvas opened the browser's page
// menu. Now it opens the canvas context menu (ADR 232): the whole
// PagedShell over the real engine, the app's clipboard and object commands
// registered, a right-click on the viewport. The rows are commands, greyed
// by their own `when`, with their chords; Escape closes; a row runs its
// command; Shift+F10 opens it from the keyboard, built for its own target
// and not from what the last opening showed.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  CanvasClient,
  type DocumentHandle,
  type Mutation,
} from "@paged-media/client";
import {
  CONTEXT_MENU_ROOT,
  FRAME_SURFACE_ATTR,
  useDocument,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CANVAS_CONTEXT_MENU_KEYBINDINGS,
  CanvasContextMenuHost,
} from "../../src/commands/canvas-context-menu";
import {
  buildClipboardCommands,
  CLIPBOARD_KEYBINDINGS,
} from "../../src/commands/clipboard-commands";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

function Register({
  handle,
  onRegistries,
}: {
  handle: DocumentHandle;
  onRegistries(r: ShellRegistries): void;
}) {
  const registries = useRegistries();
  // The open document, as the app's load routes it to the shell: the menu
  // finds the page under the pointer through it.
  const { setHandle } = useDocument();
  useEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    const ds = [
      ...buildClipboardCommands({
        report: () => {},
        system: { write: async () => false, read: async () => null },
        deleteItems: async () => {},
      }),
      CANVAS_CONTEXT_MENU_COMMAND,
      {
        id: "paged.object.delete",
        title: "Delete",
        category: "Object",
        handler: () => {
          deleted += 1;
        },
      },
      // A frame surface's own row (extensions ADR 334).
      { id: SURFACE_ROW, title: "Sort rows", handler: () => {} },
      // A page row that does not apply, by its applicability (no `when`).
      {
        id: "paged.page.addPageAfter",
        title: "Add page after",
        applicability: () => ({
          state: "disabled" as const,
          reason: "Not in this test",
        }),
        handler: () => {
          added += 1;
        },
      },
    ].map((c) => registries.commands.register(c));
    const ks = [
      ...CLIPBOARD_KEYBINDINGS,
      ...CANVAS_CONTEXT_MENU_KEYBINDINGS,
    ].map((k) => registries.keybindings.register(k));
    const ms = [
      registries.menus.register({
        path: `${CONTEXT_MENU_ROOT}/Sort rows`,
        command: SURFACE_ROW,
      }),
    ];
    onRegistries(registries);
    return () => {
      for (const d of [...ds, ...ks, ...ms]) d.dispose();
    };
  }, [registries, onRegistries]);
  return null;
}

const SURFACE_ROW = "test.surface.sort";

/** The canvas stand-in: a viewport child, with a module's frame surface
 *  on it (a sheet's grid, say). */
function TestCanvas() {
  return (
    <div data-test-canvas>
      <div {...{ [FRAME_SURFACE_ATTR]: "" }} data-test-surface />
    </div>
  );
}

let deleted = 0;
let added = 0;
afterEach(() => {
  cleanup();
  deleted = 0;
  added = 0;
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount() {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        canvasComponent={TestCanvas}
      >
        <Register handle={handle} onRegistries={(r) => (registries = r)} />
        <CanvasContextMenuHost />
      </TestShell>,
    );
  });
  await settle();
  if (!registries) throw new Error("no registries");
  return {
    view,
    client,
    pageId: handle.pageIds[0]!,
    registries: registries as ShellRegistries,
  };
}

/** A right-click at a client point on `el`. */
async function rightClick(el: Element, clientX = 40, clientY = 50) {
  await act(async () => {
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      }),
    );
  });
  await settle();
}

async function closeMenu() {
  // The menu's own Escape (Radix listens on the document as it captures):
  // not bubbled on to the canvas, where a second Escape would clear the
  // selection the next opening is about.
  await act(async () => {
    menu()!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: false }),
    );
  });
  await settle();
  expect(menu()).toBeNull();
}

/** The open menu's rows, and whether it offers the object picker. */
const shown = () => ({
  rows: [...menu()!.querySelectorAll('[role="menuitem"][data-command]')].map(
    (e) => e.getAttribute("data-command"),
  ),
  picker: menu()!.querySelector("[data-object-picker]") !== null,
});

const menu = () =>
  document.querySelector('[data-testid="canvas-context-menu"]');
const row = (command: string) =>
  document.querySelector<HTMLElement>(`[data-command="${command}"]`);

describe("F-27 (UX audit): the canvas context menu", () => {
  test("a right-click on the canvas opens the editor's menu, not the browser's", async () => {
    covers("command:paged.edit.contextMenu");
    const s = await mount();
    const viewport = s.view.container.querySelector("[data-paged-viewport]");
    if (!viewport) throw new Error("no viewport");
    let prevented = false;
    await act(async () => {
      const e = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 50,
      });
      viewport.dispatchEvent(e);
      prevented = e.defaultPrevented;
    });
    await settle();
    expect(prevented).toBe(true);
    expect(menu()?.getAttribute("role")).toBe("menu");
    // An empty spot of the page: the page's menu (the brief's 08.17), of
    // the registered rows only (one not registered is left out rather than
    // shown dead); nothing that edits objects.
    expect(shown().rows).toEqual([
      "paged.edit.pasteInPlace",
      "paged.page.addPageAfter",
    ]);
    // A row whose command does not apply is greyed by its applicability,
    // as in the menu bar, says why, and runs nothing (ADR 1218).
    const after = row("paged.page.addPageAfter")!;
    expect(after.getAttribute("data-disabled")).not.toBeNull();
    expect(after.getAttribute("data-why")).toBe("Not in this test");
    await act(async () => {
      fireEvent.click(after);
    });
    await settle();
    expect(added).toBe(0);
    await closeMenu();

    // On a frame: the click selects it and the menu is the selected
    // objects' (08.15), Delete naming the count.
    await s.client.mutate({
      op: "insertFrame",
      args: { pageId: s.pageId, bounds: [0, 0, 792, 612] },
    } as Mutation);
    await settle();
    await rightClick(viewport);
    expect(shown().rows).toEqual([
      "paged.edit.cut",
      "paged.edit.copy",
      "paged.edit.paste",
      "paged.edit.duplicate",
      "paged.object.delete",
      "paged.edit.pasteInPlace",
    ]);
    expect(row("paged.object.delete")?.textContent).toBe("Delete object");
    expect(
      row("paged.object.delete")?.getAttribute("data-disabled"),
    ).toBeNull();
    expect(row("paged.edit.copy")?.textContent).toMatch(/Copy(⌘C|Ctrl\+C)/);
    // A row runs its command and closes the menu.
    await act(async () => {
      fireEvent.click(row("paged.object.delete")!);
    });
    await settle();
    expect(deleted).toBe(1);
    expect(menu()).toBeNull();
  });

  test("a right-click outside the canvas keeps the browser's menu", async () => {
    covers("command:paged.edit.contextMenu");
    await mount();
    let prevented = true;
    await act(async () => {
      const e = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(e);
      prevented = e.defaultPrevented;
    });
    expect(prevented).toBe(false);
    expect(menu()).toBeNull();
  });

  test("Shift+F10 opens it from the keyboard; Escape closes it", async () => {
    covers(
      "command:paged.edit.contextMenu",
      "keybinding:shift+f10→paged.edit.contextMenu",
      "keybinding:contextmenu→paged.edit.contextMenu",
    );
    const s = await mount();
    expect(
      s.registries.keybindings.resolve({
        key: "ContextMenu",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      })?.command,
    ).toBe("paged.edit.contextMenu");
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "F10", shiftKey: true }),
      );
    });
    await settle();
    expect(menu()).not.toBeNull();
    await act(async () => {
      fireEvent.keyDown(menu()!, { key: "Escape" });
    });
    await settle();
    expect(menu()).toBeNull();
  });

  test("every opening builds the menu for its own target: Shift+F10 shows nothing of the last right-click", async () => {
    covers("command:paged.edit.contextMenu");
    const s = await mount();
    // Two frames stacked over the whole page: the picker's case.
    for (let i = 0; i < 2; i++)
      await s.client.mutate({
        op: "insertFrame",
        args: { pageId: s.pageId, bounds: [0, 0, 792, 612] },
      } as Mutation);
    await settle();
    const viewport = s.view.container.querySelector("[data-paged-viewport]")!;
    const canvasRows = [
      "paged.edit.cut",
      "paged.edit.copy",
      "paged.edit.paste",
      "paged.edit.duplicate",
      "paged.object.delete",
      "paged.edit.pasteInPlace",
    ];

    const shiftF10 = async () => {
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "F10", shiftKey: true }),
        );
      });
      await settle();
    };
    const surface = s.view.container.querySelector("[data-test-surface]")!;

    // A right-click on the stacked frames offers to pick one of them.
    await rightClick(viewport);
    expect(shown()).toEqual({ rows: canvasRows, picker: true });
    await closeMenu();
    // Shift+F10 has no pointer: no objects under the last one.
    await shiftF10();
    expect(shown()).toEqual({ rows: canvasRows, picker: false });
    await closeMenu();

    // A right-click in the frame surface: its rows first, then the editing
    // rows that apply (ADR 1242 §3 as amended), and no picker.
    await rightClick(surface);
    expect(shown()).toEqual({
      rows: [
        SURFACE_ROW,
        "paged.edit.cut",
        "paged.edit.copy",
        "paged.edit.paste",
        "paged.edit.duplicate",
        "paged.object.delete",
      ],
      picker: false,
    });
    await closeMenu();
    // Shift+F10 with the focus outside the surface: the canvas's rows for
    // the selection, not the surface's.
    await shiftF10();
    expect(shown()).toEqual({ rows: canvasRows, picker: false });
    await closeMenu();
  });
});
