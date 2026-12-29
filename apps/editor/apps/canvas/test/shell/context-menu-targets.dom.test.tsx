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

// The target-typed context menus while the document changes under them
// (the Direct Layout brief's 07.09, 08.15 and 08.17), in the whole
// PagedShell over the real engine: the chooser of the objects under the
// point reads them again and gives the focus back to itself; a menu whose
// selected objects went closes before its action runs; a page's menu
// names the page under the pointer and leaves another page's selection
// alone. Two editors on one page (08.18) each open their own menu, and
// Shift+F10 builds the one for its editor's keyboard target.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  CanvasClient,
  docToViewport,
  type DocumentHandle,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import {
  PICK_PREVIEW,
  createEditorScope,
  interactionCoordinatorOf,
  memoryStorage,
  setEditorStorage,
  useDocument,
  useEditorScope,
  useRegistries,
  type EditorScope,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CANVAS_CONTEXT_MENU_KEYBINDINGS,
  CanvasContextMenuHost,
} from "../../src/commands/canvas-context-menu";
import {
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_SEND_BACKWARD,
  arrangeSelection,
  type ObjectCommandDeps,
} from "../../src/commands/object";
import { buildTargetCommands } from "../../src/commands/target-commands";
import { layoutPages } from "../../src/ui/layout";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { newestStory } from "../panels/fixtures";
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

/** The object verbs' needs, from the live editor (main.tsx's wiring). */
function objectDeps(paged: PagedEditor): ObjectCommandDeps {
  return {
    client: paged.client,
    getSelection: () => paged.selection.elementSelection,
    setSelection: async (ids) => {
      const applied = await paged.client.setElementSelection(ids, "replace");
      paged.selection.setElementSelection(applied);
    },
    report: () => {},
    activeEditContext: () => null,
    refreshSelectionGeometry: async () => {},
  };
}

let ran: string[] = [];

/** A one-pixel PNG: the photograph's bytes. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

function Register({
  handle,
  onReady,
}: {
  handle: DocumentHandle;
  onReady(r: ShellRegistries, scope: EditorScope): void;
}) {
  const registries = useRegistries();
  const scope = useEditorScope();
  const { setHandle } = useDocument();
  useEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    const ds = [
      CANVAS_CONTEXT_MENU_COMMAND,
      {
        id: PAGED_OBJECT_SEND_BACKWARD,
        title: "Send backward",
        category: "Object",
        handler: async (paged: unknown) => {
          ran.push(PAGED_OBJECT_SEND_BACKWARD);
          await arrangeSelection(objectDeps(paged as PagedEditor), "backward");
        },
      },
      {
        id: PAGED_OBJECT_DELETE,
        title: "Delete",
        category: "Object",
        handler: () => {
          ran.push(PAGED_OBJECT_DELETE);
        },
      },
      // The pasteboard's view rows (08.18).
      ...["paged.view.zoomIn", "paged.view.zoomOut"].map((id) => ({
        id,
        title: id,
        category: "View",
        handler: () => {
          ran.push(id);
        },
      })),
      ...buildTargetCommands({
        report: () => {},
        clear: () => {},
        role: () => "editor",
        addressOf: (id) => `${id.kind}:${String(id.id)}`,
      }),
    ].map((c) => registries.commands.register(c));
    const ks = CANVAS_CONTEXT_MENU_KEYBINDINGS.map((k) =>
      registries.keybindings.register(k),
    );
    onReady(registries, scope);
    return () => {
      for (const d of [...ds, ...ks]) d.dispose();
    };
  }, [registries, scope, onReady]);
  return null;
}

afterEach(() => {
  cleanup();
  ran = [];
});

async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** A document of `pages` letter pages, the shell over it, and the doors. */
/** One editor over a fresh document of `pages` pages; with `embedded`, in
 *  its own element beside the others, as an embedding host mounts it. */
async function mount(pages = 1, embedded = false) {
  const { worker } = await headlessEngine();
  const client = new CanvasClient({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  let handle = await client.newBlankDocument(612, 792);
  for (let i = 1; i < pages; i++) {
    const reply = await client.mutate({
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    } as Mutation);
    expect(reply.kind).toBe("mutationApplied");
  }
  // The added pages, as the chrome would have rebuilt the handle by now.
  const all = (await client.collection("pages")) as Array<{
    selfId: string;
    sizePt: [number, number];
  }>;
  handle = {
    ...handle,
    pageCount: all.length,
    pageIds: all.map((p) => p.selfId) as typeof handle.pageIds,
    pageSizesPt: all.map((p) => p.sizePt) as typeof handle.pageSizesPt,
  };
  let registries: ShellRegistries | null = null;
  let scope: EditorScope | null = null;
  let view!: ReturnType<typeof render>;
  const own = embedded ? createEditorScope() : undefined;
  if (own) setEditorStorage(own, memoryStorage());
  const host = embedded ? document.createElement("div") : undefined;
  if (host) document.body.append(host);
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        {...(own ? { scope: own, ownsPage: false, guardUnload: false } : {})}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
      >
        <Register
          handle={handle}
          onReady={(r, s) => {
            registries = r;
            scope = s;
          }}
        />
        <CanvasContextMenuHost />
      </TestShell>,
      host ? { container: host } : undefined,
    );
  });
  await settle();
  if (!registries || !scope) throw new Error("no registries");
  const viewport = view.container.querySelector("[data-paged-viewport]")!;
  const editor = async (): Promise<PagedEditor> => {
    const probe = (registries as ShellRegistries).commands.register({
      id: "test.probe",
      title: "probe",
      handler: (paged: unknown) => paged,
    });
    const paged = (await (registries as ShellRegistries).commands.invoke(
      "test.probe",
    )) as PagedEditor;
    probe.dispose();
    return paged;
  };
  return {
    view,
    client,
    handle,
    viewport,
    scope: scope as EditorScope,
    registries: registries as ShellRegistries,
    editor,
  };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

/** A frame on `pageId` named `name`, on layer `layer` (its id) when
 *  given, locked when asked; its id. */
async function frame(
  s: Mounted,
  pageId: string,
  bounds: [number, number, number, number],
  name: string,
  more: { layer?: string; locked?: boolean } = {},
): Promise<ElementId> {
  const reply = await s.client.mutate({
    op: "insertFrame",
    args: { pageId, bounds },
  } as Mutation);
  if (reply.kind !== "mutationApplied" || !reply.payload.createdId)
    throw new Error("no frame");
  const id = reply.payload.createdId;
  await s.client.mutate({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "itemName",
      value: { type: "text", value: name },
    },
  } as Mutation);
  if (more.layer)
    await s.client.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "itemLayer",
        value: { type: "text", value: more.layer },
      },
    } as Mutation);
  if (more.locked)
    await s.client.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "elementLocked",
        value: { type: "bool", value: true },
      },
    } as Mutation);
  return id;
}

/** A layer named `name`; its id. */
async function layer(s: Mounted, name: string): Promise<string> {
  await s.client.mutate({
    op: "layerInsert",
    args: { position: 0, name },
  } as Mutation);
  const found = (await s.client.layers()).find((l) => l.name === name);
  if (!found) throw new Error(`no layer ${name}`);
  return String(found.selfId);
}

/** The client point over page `index`'s point `[x, y]` (pt). */
async function clientPoint(
  s: Mounted,
  index: number,
  [x, y]: [number, number],
): Promise<[number, number]> {
  const paged = await s.editor();
  const handle = paged.document.handle!;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  const page = rects[index]!;
  return docToViewport(paged.camera.camera, page.x + x, page.y + y);
}

async function rightClickAt(s: Mounted, [clientX, clientY]: [number, number]) {
  await act(async () => {
    s.viewport.dispatchEvent(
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

async function select(s: Mounted, ids: ElementId[]) {
  const paged = await s.editor();
  await act(async () => {
    const applied = await s.client.setElementSelection(ids, "replace");
    paged.selection.setElementSelection(applied);
    paged.selection.setElementGeometry(await s.client.elementGeometry(applied));
  });
  await settle();
}

const menu = () =>
  document.querySelector<HTMLElement>('[data-testid="canvas-context-menu"]');
const row = (command: string) =>
  document.querySelector<HTMLElement>(`[data-command="${command}"]`);
/** Open the menu's submenu `label` (Arrange ›). */
const openSubmenu = async (label: string) => {
  const trigger = document.querySelector<HTMLElement>(
    `[data-context-submenu="${label}"]`,
  )!;
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
  });
  await settle();
};
const picks = () =>
  [...document.querySelectorAll<HTMLElement>("[data-object-pick]")].map(
    (e) => e.textContent,
  );
const key = (id: ElementId) => `${id.kind}:${String(id.id)}`;
const selectedKeys = async (s: Mounted) =>
  (await s.editor()).selection.elementSelection.map(key);

describe("the context menus while the document changes", () => {
  test("DL-07.09 — the chooser at the pointer names each object; focus on Red fold detail outlines it without selecting; deleted from a second view, the results update, the focus returns to the chooser and Enter selects nothing", async () => {
    covers("command:paged.edit.contextMenu");
    const s = await mount();
    const pageId = String(s.handle.pageIds[0]);
    // Back to front, all over the point the menu opens at: Paper texture,
    // the folio (locked), Red fold detail, Headline.
    // (A layer inserted at position 0 goes to the back.)
    const type = await layer(s, "Type");
    const artwork = await layer(s, "Artwork");
    const folio = await layer(s, "Folio");
    const background = await layer(s, "Background");
    const paper = await frame(s, pageId, [0, 0, 400, 400], "Paper texture", {
      layer: background,
    });
    await frame(s, pageId, [20, 20, 360, 360], "Page number", {
      layer: folio,
      locked: true,
    });
    const fold = await frame(s, pageId, [50, 50, 300, 300], "Red fold detail", {
      layer: artwork,
    });
    const headline = await frame(s, pageId, [80, 80, 200, 200], "Headline", {
      layer: type,
    });
    await settle();

    await rightClickAt(s, await clientPoint(s, 0, [100, 100]));
    expect(menu()).not.toBeNull();
    // The right-click took the topmost object, as a click would.
    expect(await selectedKeys(s)).toEqual([key(headline)]);

    // Select object here ▸ front to back, each by name, layer and type.
    const trigger = document.querySelector<HTMLElement>(
      "[data-object-picker]",
    )!;
    await act(async () => {
      fireEvent.click(trigger);
    });
    await settle();
    expect(picks()).toEqual([
      "Headline · Type · Rectangle",
      "Red fold detail · Artwork · Rectangle",
      "Page number · Folio · Locked",
      "Paper texture · Background · Rectangle",
    ]);
    expect(
      document.querySelector("[data-object-picker-layers]")?.textContent,
    ).toBe("Open Layers · 4 matches");

    // Focus on Red fold detail outlines it on the page; the selection
    // stays as it was.
    const foldRow = document.querySelector<HTMLElement>(
      `[data-object-pick="${key(fold)}"]`,
    )!;
    await act(async () => {
      foldRow.focus();
    });
    await settle();
    expect(s.scope.get(PICK_PREVIEW).get()).toEqual(fold);
    expect(await selectedKeys(s)).toEqual([key(headline)]);

    // A second view deletes Red fold detail while the chooser is open.
    await act(async () => {
      await s.client.mutate({
        op: "deleteFrame",
        args: { frameId: String(fold.id) },
      } as Mutation);
    });
    await settle(20);

    // The results are read again: Red fold detail is gone, the folio moved
    // up into its row, and the focus is back on the chooser, not on the
    // row that took the deleted one's place.
    expect(menu()).not.toBeNull();
    expect(picks()).toEqual([
      "Headline · Type · Rectangle",
      "Page number · Folio · Locked",
      "Paper texture · Background · Rectangle",
    ]);
    expect(
      document.querySelector("[data-object-picker-layers]")?.textContent,
    ).toBe("Open Layers · 3 matches");
    const chooser = document.querySelector<HTMLElement>(
      "[data-object-chooser]",
    )!;
    expect(document.activeElement).toBe(chooser);
    expect(s.scope.get(PICK_PREVIEW).get()).toBeNull();

    // Enter there selects nothing: neither the object that moved into the
    // row nor any other.
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    });
    await settle();
    expect(await selectedKeys(s)).toEqual([key(headline)]);
    expect(menu()).not.toBeNull();

    // The user moves on and chooses Paper texture: that object, and only
    // it, is selected.
    const paperRow = document.querySelector<HTMLElement>(
      `[data-object-pick="${key(paper)}"]`,
    )!;
    await act(async () => {
      paperRow.focus();
    });
    await act(async () => {
      fireEvent.click(paperRow);
    });
    await settle(20);
    expect(menu()).toBeNull();
    expect(await selectedKeys(s)).toEqual([key(paper)]);
  });

  test("DL-08.15 — three overlapping frames selected, a right-click on the middle one keeps all three: Send backward moves the three; with one deleted while the menu is open, the menu closes before its action runs", async () => {
    covers("command:paged.object.sendBackward");
    const s = await mount();
    const pageId = String(s.handle.pageIds[0]);
    // Behind them, apart: what Send backward moves the three past.
    const under = await frame(s, pageId, [400, 400, 500, 500], "Background");
    const a = await frame(s, pageId, [40, 40, 200, 200], "First");
    const b = await frame(s, pageId, [100, 100, 260, 260], "Second");
    const c = await frame(s, pageId, [160, 160, 320, 320], "Third");
    await select(s, [a, b, c]);

    // The middle one, where it shows alone (outside the third's box).
    await rightClickAt(s, await clientPoint(s, 0, [130, 220]));
    expect(menu()).not.toBeNull();
    // The whole set stays selected, and the menu names its count.
    expect((await selectedKeys(s)).sort()).toEqual(
      [key(a), key(b), key(c)].sort(),
    );
    expect(row(PAGED_OBJECT_DELETE)?.textContent).toBe("Delete 3 objects");

    // Send backward: one write for the three, each one step behind.
    const sent: Mutation[] = [];
    const mutate = s.client.mutate.bind(s.client);
    s.client.mutate = ((m: Mutation) => {
      sent.push(m);
      return mutate(m);
    }) as typeof s.client.mutate;
    await openSubmenu("Arrange");
    await act(async () => {
      fireEvent.click(row(PAGED_OBJECT_SEND_BACKWARD)!);
    });
    await settle(20);
    expect(ran).toEqual([PAGED_OBJECT_SEND_BACKWARD]);
    const reorders = sent.flatMap((m) =>
      m.op === "batch" ? m.args.ops : [m],
    ) as Mutation[];
    expect(
      reorders
        .filter((m) => m.op === "reorderElement")
        .map((m) => (m.op === "reorderElement" ? key(m.args.elementId) : null))
        .sort(),
    ).toEqual([key(a), key(b), key(c)].sort());
    s.client.mutate = mutate;
    expect(menu()).toBeNull();
    void under;

    // Again, and the first of the three goes from a second view while the
    // menu is open: the menu closes, and nothing it offered runs.
    ran = [];
    await rightClickAt(s, await clientPoint(s, 0, [130, 220]));
    expect(menu()).not.toBeNull();
    await act(async () => {
      await s.client.mutate({
        op: "deleteFrame",
        args: { frameId: String(a.id) },
      } as Mutation);
    });
    await settle(20);
    expect(menu()).toBeNull();
    expect(ran).toEqual([]);
  });

  test("DL-08.15 — a row chosen after the selection changed under the open menu closes it and runs nothing", async () => {
    covers("command:paged.object.sendBackward");
    const s = await mount();
    const pageId = String(s.handle.pageIds[0]);
    const a = await frame(s, pageId, [40, 40, 200, 200], "First");
    const b = await frame(s, pageId, [100, 100, 260, 260], "Second");
    await select(s, [a, b]);
    await rightClickAt(s, await clientPoint(s, 0, [60, 60]));
    expect(menu()).not.toBeNull();
    // Another view replaces the selection while the menu is open, before
    // the menu has heard of a change to the document.
    await select(s, [b]);
    await openSubmenu("Arrange");
    await act(async () => {
      fireEvent.click(row(PAGED_OBJECT_SEND_BACKWARD)!);
    });
    await settle();
    expect(menu()).toBeNull();
    expect(ran).toEqual([]);
  });

  test("DL-08.17 — a frame selected on page 6, a right-click on blank paper of page 7: the menu is page 7's, without Delete frame, and the frame on page 6 stays selected", async () => {
    covers("command:paged.page.addPageAfter");
    const s = await mount(7);
    const page6 = String(s.handle.pageIds[5]);
    const onSix = await frame(s, page6, [72, 72, 300, 300], "Photo");
    await select(s, [onSix]);

    await rightClickAt(s, await clientPoint(s, 6, [306, 600]));
    expect(menu()).not.toBeNull();
    // The page under the pointer, by its folio.
    expect(row("paged.page.addPageAfter")?.textContent).toBe(
      "Add page after 7…",
    );
    expect(row("paged.comments.commentOnPage")?.textContent).toBe(
      "Comment on page 7…",
    );
    // Nothing that acts on objects, offscreen or not.
    expect(row(PAGED_OBJECT_DELETE)).toBeNull();
    expect(row("paged.edit.cut")).toBeNull();
    // The selection on page 6 is as it was.
    expect(await selectedKeys(s)).toEqual([key(onSix)]);
  });

  test("a right-click on an object beside the page is the object's menu; on the empty pasteboard, the pasteboard's", async () => {
    const s = await mount();
    const pageId = String(s.handle.pageIds[0]);
    const beside = await frame(s, pageId, [100, 640, 200, 740], "Beside");
    await rightClickAt(s, await clientPoint(s, 0, [690, 150]));
    expect(await selectedKeys(s)).toEqual([key(beside)]);
    expect(row(PAGED_OBJECT_DELETE)).not.toBeNull();
    await rightClickAt(s, await clientPoint(s, 0, [690, 600]));
    expect(row("paged.view.zoomIn")).not.toBeNull();
    expect(row(PAGED_OBJECT_DELETE)).toBeNull();
    expect(row("paged.page.addPageAfter")).toBeNull();
  });

  test("the right button during a drag opens nothing", async () => {
    const s = await mount();
    const interactions = interactionCoordinatorOf(s.scope);
    const drag = interactions.begin({
      owner: "canvas-transform",
      kind: "translate",
      mutating: true,
    })!;
    // A press is no drag yet: a long touch opens the menu so.
    interactions.transition(drag, "previewing");
    await rightClickAt(s, await clientPoint(s, 0, [300, 300]));
    expect(menu()).toBeNull();
    interactions.end(drag, "commit");
    await rightClickAt(s, await clientPoint(s, 0, [300, 300]));
    expect(menu()).not.toBeNull();
  });

  test("DL-08.18 — two editors side by side: a picture menu on the left, the pasteboard's on the right; with text focused on the left, Shift+F10 opens the text menu in the left editor only", async () => {
    const left = await mount(1, true);
    const right = await mount(1, true);
    const pageId = String(left.handle.pageIds[0]);
    // The left editor: a photograph, and a caption below it.
    const photo = await frame(left, pageId, [100, 100, 300, 300], "Photograph");
    expect(
      (
        await left.client.mutate({
          op: "relinkImage",
          args: {
            elementId: String(photo.id),
            uri: "file:///photograph.png",
            bytes: [...PNG],
          },
        } as Mutation)
      ).kind,
    ).toBe("mutationApplied");
    await left.client.mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [100, 400, 400, 500] },
    } as Mutation);
    const storyId = await newestStory(left.client);
    await left.client.mutate({
      op: "insertText",
      args: { storyId, offset: 0, text: "Harbour at dawn." },
    } as Mutation);
    await settle();

    const menuOf = (s: Mounted) =>
      s.view.container.querySelector<HTMLElement>(
        '[data-testid="canvas-context-menu"]',
      );
    const rowOf = (s: Mounted, command: string) =>
      s.view.container.querySelector<HTMLElement>(
        `[data-command="${command}"]`,
      );
    const press = async (target: Element, type: string) => {
      await act(async () => {
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, button: 2, buttons: 2 }),
        );
      });
    };

    // A picture's menu on the left.
    await press(left.viewport, "pointerdown");
    await rightClickAt(left, await clientPoint(left, 0, [200, 200]));
    expect(rowOf(left, "paged.picture.fitImage")).not.toBeNull();
    expect(rowOf(right, "paged.picture.fitImage")).toBeNull();

    // The pasteboard's on the right: the view only, nothing of the left's
    // picture.
    await press(right.viewport, "pointerdown");
    await rightClickAt(right, await clientPoint(right, 0, [-60, -60]));
    expect(menuOf(right)).not.toBeNull();
    expect(rowOf(right, "paged.view.zoomIn")).not.toBeNull();
    expect(rowOf(right, "paged.picture.fitImage")).toBeNull();
    expect(rowOf(right, PAGED_OBJECT_DELETE)).toBeNull();

    // Text focused on the left, then Shift+F10 there.
    const paged = await left.editor();
    const surface =
      left.view.container.querySelector<HTMLElement>("[data-test-canvas]")!;
    await press(surface, "pointerdown");
    await act(async () => {
      paged.contentSelection.setContentSelection({
        storyId,
        start: 0,
        end: 7,
      });
    });
    await settle();
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          code: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();

    // Only the left editor has a menu, and it is the text's: not the
    // picture it showed before, nor the right editor's pasteboard.
    expect(menuOf(left)).not.toBeNull();
    expect(rowOf(left, "paged.text.explainFormatting")?.textContent).toBe(
      "Explain formatting",
    );
    expect(rowOf(left, "paged.picture.fitImage")).toBeNull();
    expect(rowOf(left, "paged.view.zoomIn")).toBeNull();
    expect(menuOf(right)).toBeNull();
    expect(ran).toEqual([]);
  });
});
