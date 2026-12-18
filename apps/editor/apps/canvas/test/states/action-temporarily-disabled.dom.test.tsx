/*
 * This file is part of paged (https://paged.media).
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

// The Temporarily disabled state (Direct Layout §32): a control whose
// prerequisite is missing says which, from the keyboard as well as the
// pointer: it stays reachable, `aria-disabled`, and is DESCRIBED by its
// reason (an element in the DOM, not only a tooltip); choosing it runs
// nothing. Once the prerequisite is met the same control works.
//
//   · the menu bar: Object ▸ Add constraint… with nothing selected;
//   · the canvas context menu: the same row there;
//   · a dialog: Delete pages over every page of the document (a document
//     keeps one page), until a page is inserted by another route;
//   · the kit's IconButton and ConfirmButton, which panels build on.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect, useState } from "react";

import {
  CanvasClient,
  type DocumentHandle,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import { ConfirmButton, IconButton } from "@paged-media/panel-kit";
import {
  createEditorScope,
  memoryStorage,
  openCanvasContextMenu,
  PagedShell,
  setEditorStorage,
  useDocument,
  useOptionalPaged,
  useRegistries,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  ADD_CONSTRAINT_COMMAND,
  addConstraintDraftOf,
  CONSTRAINT_MENU_ITEMS,
  PAGED_OBJECT_ADD_CONSTRAINT,
} from "../../src/constraints/add-constraint";
import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CanvasContextMenuHost,
} from "../../src/commands/canvas-context-menu";
import { PagesPanel } from "../../src/panels/pages/module/panels";
import { mountPanel, unmountAll } from "../panels/harness";
import { routeShellEvents, withViewport } from "../panels/support/structure";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

afterEach(() => {
  unmountAll();
  cleanup();
});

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
  onReady,
}: {
  handle: DocumentHandle;
  onReady(r: ShellRegistries, p: PagedEditor): void;
}) {
  const registries = useRegistries();
  const paged = useOptionalPaged();
  const { setHandle } = useDocument();
  useLayoutEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    const ds = [ADD_CONSTRAINT_COMMAND, CANVAS_CONTEXT_MENU_COMMAND].map((c) =>
      registries.commands.register(c),
    );
    const ms = CONSTRAINT_MENU_ITEMS.map((m) => registries.menus.register(m));
    return () => {
      for (const d of [...ds, ...ms]) d.dispose();
    };
  }, [registries]);
  useEffect(() => {
    if (paged) onReady(registries, paged);
  });
  return null;
}

async function settle() {
  for (let i = 0; i < 8; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

async function mountShell() {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  const reply = (await client.mutate({
    op: "insertTextFrame",
    args: { pageId: handle.pageIds[0]!, bounds: [72, 72, 160, 540] },
  } as Mutation)) as unknown as {
    kind: string;
    payload: { createdId: ElementId };
  };
  if (reply.kind !== "mutationApplied") throw new Error(reply.kind);
  const rect = reply.payload.createdId;
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let paged: PagedEditor | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
      >
        <Register handle={handle} onReady={(_r, p) => void (paged = p)} />
        <CanvasContextMenuHost />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  return {
    root,
    scope,
    rect,
    async select(...ids: ElementId[]) {
      const geometry = ids.length ? await client.elementGeometry(ids) : [];
      await act(async () => {
        paged!.selection.setElementSelection(ids);
        paged!.selection.setElementGeometry(geometry);
      });
      await settle();
    },
    async key(target: Element, key: string) {
      await act(async () => {
        fireEvent.keyDown(target, { key });
      });
      await settle();
    },
  };
}

type Shell = Awaited<ReturnType<typeof mountShell>>;

/** Opens a menu of the bar from the keyboard (its first row focused). */
async function openMenu(s: Shell, label: string) {
  const trigger = s.root.querySelector<HTMLElement>(
    `[data-menu-trigger="${label}"]`,
  )!;
  await act(async () => trigger.focus());
  await s.key(trigger, "Enter");
  return trigger;
}

/** Object ▸ Constraints, opened from the keyboard. */
async function openConstraints(s: Shell) {
  await openMenu(s, "Object");
  const sub = menuRow("Constraints")!;
  await act(async () => sub.focus());
  await s.key(sub, "ArrowRight");
}

const menuRow = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.startsWith(label),
  ) ?? null;

/** The element a control's `aria-describedby` names, and its words. */
function describedBy(el: Element): string | null {
  const ids = el.getAttribute("aria-describedby");
  if (!ids) return null;
  return ids
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

describe("Temporarily disabled: the menu bar", () => {
  test("DL-S-temporarily-disabled — Object ▸ Add constraint… with nothing selected is reached by the keyboard, says “Select an object first.” as its description and runs nothing; with an object selected it opens the constraint for it", async () => {
    covers("command:paged.object.addConstraint");
    const s = await mountShell();
    await openConstraints(s);
    const row = menuRow("Add constraint")!;
    expect(row).not.toBeNull();
    // Greyed, reachable, and described in words.
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.hasAttribute("data-disabled")).toBe(true);
    expect(describedBy(row)).toBe("Select an object first.");
    const note = document.getElementById(
      row.getAttribute("aria-describedby")!,
    )!;
    // The reason is a note beside the row, not part of its label.
    expect(row.contains(note)).toBe(false);
    expect(row.textContent).not.toContain("Select an object first.");
    await act(async () => row.focus());
    expect(document.activeElement).toBe(row);
    // Choosing it runs nothing and keeps the menu open.
    await s.key(row, "Enter");
    expect(addConstraintDraftOf(s.scope)).toBeNull();
    expect(menuRow("Add constraint")).not.toBeNull();
    await s.key(row, "Escape");
    expect(menuRow("Add constraint")).toBeNull();

    // The prerequisite met: the same row acts on the selection.
    await s.select(s.rect);
    await openConstraints(s);
    const ready = menuRow("Add constraint")!;
    expect(ready.getAttribute("aria-disabled")).toBeNull();
    expect(ready.getAttribute("aria-describedby")).toBeNull();
    await act(async () => ready.focus());
    await s.key(ready, "Enter");
    expect(addConstraintDraftOf(s.scope)).toEqual([s.rect]);
  });
});

describe("Temporarily disabled: the canvas context menu", () => {
  test("DL-S-temporarily-disabled — Add constraint… in the canvas context menu, with nothing selected, is reached by the keyboard with “Select an object first.” as its description and runs nothing; with an object selected it opens the constraint for it", async () => {
    covers(
      "command:paged.edit.contextMenu",
      "command:paged.object.addConstraint",
    );
    const s = await mountShell();
    await act(async () => openCanvasContextMenu(s.scope, 20, 20));
    await settle();
    const row = () =>
      document.querySelector<HTMLElement>(
        `[data-testid="canvas-context-menu"] [data-command="${PAGED_OBJECT_ADD_CONSTRAINT}"]`,
      );
    expect(row()!.getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(row()!)).toBe("Select an object first.");
    expect(row()!.textContent).not.toContain("Select an object first.");
    await act(async () => row()!.focus());
    expect(document.activeElement).toBe(row());
    await s.key(row()!, "Enter");
    expect(addConstraintDraftOf(s.scope)).toBeNull();
    expect(row()).not.toBeNull();
    await s.key(row()!, "Escape");
    expect(row()).toBeNull();

    await s.select(s.rect);
    await act(async () => openCanvasContextMenu(s.scope, 20, 20));
    await settle();
    expect(row()!.getAttribute("aria-disabled")).toBeNull();
    expect(row()!.getAttribute("aria-describedby")).toBeNull();
    await act(async () => row()!.focus());
    await s.key(row()!, "Enter");
    expect(addConstraintDraftOf(s.scope)).toEqual([s.rect]);
  });
});

describe("Temporarily disabled: a dialog", () => {
  test("DL-S-temporarily-disabled — Delete pages over both pages of a two-page document waits, focusable and described by “A document keeps at least one page.”, and deletes nothing; a page inserted by another route lifts it and Delete removes the two in one undo step", async () => {
    covers("panel:paged.pages");
    const h = await mountPanel(PagesPanel, {
      id: "paged.pages",
      document: "blank",
    });
    routeShellEvents(h);
    const first = h.paged.document.handle!.pageIds;
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: first[0]!, masterId: null },
    } as never);
    await h.settle();
    await withViewport(h, [800, 600]);
    const ids = () => h.paged.document.handle!.pageIds.map(String);
    const tile = (page: number) =>
      h.root.querySelector<HTMLButtonElement>(
        `button[data-page-tile="${ids()[page - 1]}"]`,
      )!;
    await h.click(tile(1));
    await h.act(() => {
      fireEvent.click(tile(2), { shiftKey: true });
    });
    await h.settle();
    const both = ids();
    await h.click(h.root.querySelector("[data-pages-delete]")!);
    const dialog = () =>
      document.querySelector<HTMLElement>("[data-delete-pages]");
    const del = () =>
      dialog()!.querySelector<HTMLButtonElement>(
        "[data-delete-pages-confirm]",
      )!;
    expect(dialog()!.getAttribute("data-delete-pages")).toBe(both.join(" "));
    // Waiting, reachable, and described by the note on screen.
    expect(del().disabled).toBe(false);
    expect(del().getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(del())).toBe("A document keeps at least one page.");
    await act(async () => del().focus());
    expect(document.activeElement).toBe(del());
    const from = h.mark();
    await h.click(del());
    expect(h.mutations(from)).toEqual([]);
    expect(dialog()).not.toBeNull();

    // Another route inserts a page: the two may go now.
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: both[1]!, masterId: null },
    } as never);
    await h.settle();
    expect(del().getAttribute("aria-disabled")).toBe("false");
    expect(del().getAttribute("aria-describedby")).toBeNull();
    const undo = (await h.client.undoLog()).undoLen;
    const go = h.mark();
    await h.act(() => {
      del().click();
    });
    for (let i = 0; i < 20 && dialog(); i++) await h.settle();
    expect(dialog()).toBeNull();
    expect(h.mutations(go)).toEqual([
      {
        op: "batch",
        args: {
          ops: both.map((pageId) => ({ op: "deletePage", args: { pageId } })),
        },
      },
    ] as never);
    expect(ids()).toHaveLength(1);
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
  });
});

describe("Temporarily disabled: the kit's buttons", () => {
  function KitPanel({ onDelete }: { onDelete(what: string): void }) {
    const [picked, setPicked] = useState<string | null>(null);
    return (
      <div>
        <button type="button" data-pick onClick={() => setPicked("Ochre")}>
          Ochre
        </button>
        <IconButton
          data-test-remove
          label="Remove swatch"
          unavailable={picked === null ? "Pick a swatch first." : null}
          onClick={() => onDelete(`icon:${picked}`)}
        >
          ✕
        </IconButton>
        <ConfirmButton
          data-test-delete
          label="Delete swatch"
          question={`Delete “${picked}”?`}
          unavailable={picked === null ? "Pick a swatch first." : null}
          onConfirm={() => onDelete(`confirm:${picked}`)}
        />
      </div>
    );
  }

  test("an unavailable IconButton or ConfirmButton stays a tab stop, says why as its description and runs nothing; once the prerequisite is met it acts", async () => {
    const done: string[] = [];
    const view = render(<KitPanel onDelete={(w) => void done.push(w)} />);
    const user = userEvent.setup();
    const remove =
      view.container.querySelector<HTMLButtonElement>("[data-test-remove]")!;
    const del =
      view.container.querySelector<HTMLButtonElement>("[data-test-delete]")!;
    for (const b of [remove, del]) {
      expect(b.disabled).toBe(false);
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(describedBy(b)).toBe("Pick a swatch first.");
    }
    // The keyboard reaches both, and pressing them does nothing.
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(remove);
    await user.keyboard("{Enter}");
    await user.tab();
    expect(document.activeElement).toBe(del);
    await user.keyboard("{Enter}");
    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(done).toEqual([]);

    await user.click(view.container.querySelector("[data-pick]")!);
    expect(remove.getAttribute("aria-disabled")).toBeNull();
    expect(remove.getAttribute("aria-describedby")).toBeNull();
    await user.click(remove);
    expect(done).toEqual(["icon:Ochre"]);
    await user.click(del);
    const ask = view.container.querySelector('[role="alertdialog"]')!;
    expect(ask.textContent).toContain("Delete “Ochre”?");
    await user.click(ask.querySelector("[data-confirm-action]")!);
    expect(done).toEqual(["icon:Ochre", "confirm:Ochre"]);
  });
});
