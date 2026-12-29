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

// Layers (paged.layers): the document's layers, front at top, with each
// row's Hide / Lock / Move selection here / Printable / Delete actions,
// inline rename (double-click), drag-reorder, New layer, and Layer
// Options. Every write goes through a host command the panel registers
// while it is mounted (paged.layers.*); each is driven both through its
// control and through the command registry, asserted as the exact
// mutation and the layers collection (or the item's itemLayer) after.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import { computeAccessibleName } from "dom-accessibility-api";

import { LayersPanel } from "../../src/panels/structure/layers-panel";
import { richScene, withoutLayers } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";
import { addr, set, text } from "./support/frames";

afterEach(unmountAll);

/** The helpers need no scene: they take any mount. */
type AnyH = PanelHarness<unknown>;
type Layer = {
  selfId: string;
  name: string;
  visible: boolean;
  locked: boolean;
  printable: boolean;
  z: number;
};

const mount = () =>
  mountPanel(LayersPanel, {
    id: "paged.layers",
    scene: withoutLayers(richScene),
  });

const layers = async (h: AnyH) =>
  (await h.client.collection("layers")) as Layer[];
const layer = async (h: AnyH, id: string) =>
  (await layers(h)).find((l) => l.selfId === id);
const rows = (h: AnyH) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-list-row]")].map((r) =>
    r.getAttribute("data-list-row"),
  );
const row = (h: AnyH, id: string) =>
  h.root.querySelector<HTMLElement>(`[data-list-row="${CSS.escape(id)}"]`)!;
/** A row's action, found by its current label ("Hide" / "Show", …): the
 *  eye and the lock sit on the row, their accessible name "<label>: <layer
 *  name>" (an icon button's label is its name and tooltip, not its text);
 *  the rest are in the row's one menu, opened from its "…" button. */
async function labelled(
  h: AnyH,
  id: string,
  label: string,
): Promise<HTMLButtonElement | undefined> {
  const onRow = [
    ...row(h, id)
      .closest('[role="treeitem"]')!
      .querySelectorAll<HTMLButtonElement>("[data-list-action]"),
  ].find((b) => b.getAttribute("aria-label")?.startsWith(`${label}: `));
  if (onRow) return onRow;
  await h.click(
    h.root.querySelector(`[data-row-menu-button="layer:${CSS.escape(id)}"]`)!,
  );
  return [
    ...h.root.querySelectorAll<HTMLButtonElement>("[data-row-menu-item]"),
  ].find((b) => b.textContent?.startsWith(label));
}

/** Whether a control is off (a disabled button, an aria-disabled item). */
const off = (b: HTMLButtonElement) =>
  b.disabled || b.getAttribute("aria-disabled") === "true";

const LAYER_COMMANDS = [
  "paged.layers.reorder",
  "paged.layers.assignSelection",
  "paged.layers.togglePrintable",
  "paged.layers.rename",
  "paged.layers.toggleVisible",
  "paged.layers.toggleLocked",
  "paged.layers.remove",
  "paged.layers.add",
];

/** Put a page item on a layer (setup, through the engine). */
const putOn = (h: AnyH, el: ElementId, layerId: string) =>
  h.mutate({
    op: "setElementProperty",
    args: { elementId: el, path: "itemLayer", value: text(layerId) },
  } as Mutation);

/** Every page-item address the scene tree carries. */
async function sceneIds(h: AnyH): Promise<string[]> {
  const out: string[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      if (n.id) out.push(addr(n.id));
      if (n.children) walk(n.children);
    }
  };
  walk(await h.client.sceneTree());
  return out;
}

/** Drag one row onto another (the HTML5 drag events the list handles). */
async function drag(h: AnyH, from: string, to: string) {
  let data = "";
  const dataTransfer = {
    setData: (_type: string, v: string) => {
      data = v;
    },
    getData: () => data,
    effectAllowed: "",
    dropEffect: "",
  };
  await h.act(() => {
    fireEvent.dragStart(row(h, from), { dataTransfer });
  });
  await h.act(() => {
    fireEvent.dragOver(row(h, to), { dataTransfer });
  });
  await h.act(() => {
    fireEvent.drop(row(h, to), { dataTransfer });
  });
}

describe("Layers panel: states", () => {
  test("no document: no rows, and New layer is offered", async () => {
    covers("panel:paged.layers");
    const h = await mountPanel(LayersPanel, {
      id: "paged.layers",
      document: "none",
    });
    expect(rows(h)).toEqual([]);
    expect(h.root.querySelector('[data-action="add-layer"]')).not.toBeNull();
    expect(
      h.root.querySelector("[data-layers]")?.getAttribute("data-layers-source"),
    ).toBe("core");
  });

  test("a document with one layer: its row, its state on its actions", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    expect(rows(h)).toEqual([h.scene.layer]);
    expect(row(h, h.scene.layer).textContent).toContain("Artwork");
    expect(await labelled(h, h.scene.layer, "Hide")).toBeDefined();
    expect(await labelled(h, h.scene.layer, "Lock")).toBeDefined();
    expect(await labelled(h, h.scene.layer, "Printable")).toBeDefined();
  });

  test("while mounted the panel's eight commands are registered", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    for (const id of LAYER_COMMANDS) {
      expect(h.registries.commands.get(id)).toBeDefined();
    }
  });

  test("Move selection here is disabled with nothing selected", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    expect(
      off((await labelled(h, h.scene.layer, "Move selection here"))!),
    ).toBe(true);
    await h.select([h.scene.rect]);
    expect(
      off((await labelled(h, h.scene.layer, "Move selection here"))!),
    ).toBe(false);
  });
});

describe("Layers panel: every action, through its control", () => {
  test("New layer: in front of the others", async () => {
    covers("panel:paged.layers", "command:paged.layers.add");
    const h = await mount();
    const from = h.mark();
    await h.click(h.root.querySelector('[data-action="add-layer"]')!);
    expect(h.mutations(from)).toEqual([
      { op: "layerInsert", args: { position: 1, name: "Layer" } },
    ] as never);
    const all = await layers(h);
    expect(all.map((l) => l.name)).toEqual(["Artwork", "Layer"]);
    // Front at top: the new layer is the first row.
    expect(rows(h)).toEqual([all[1]!.selfId, h.scene.layer]);
  });

  test("New layer: what is drawn next in a new document lands on it", async () => {
    covers("command:paged.layers.add");
    const h = await mountPanel(LayersPanel, { id: "paged.layers" });
    expect(await layers(h)).toHaveLength(1);
    await h.click(h.root.querySelector('[data-action="add-layer"]')!);
    const all = await layers(h);
    const pages = (await h.client.collection("pages")) as { selfId: string }[];
    const drawn = (await h.mutate({
      op: "insertFrame",
      args: {
        pageId: pages[0]!.selfId,
        bounds: [10, 10, 60, 60],
      },
    } as never)) as unknown as { payload: { createdId: ElementId } };
    expect(await h.get(addr(drawn.payload.createdId), "itemLayer")).toEqual({
      type: "text",
      value: all[1]!.selfId,
    });
  });

  test("New layer: above the layer chosen, and a row's menu above its row", async () => {
    covers("panel:paged.layers", "command:paged.layers.add");
    const h = await mount();
    const add = h.root.querySelector('[data-action="add-layer"]')!;
    await h.click(add);
    const front = (await layers(h))[1]!.selfId;
    // The back layer chosen: the new one goes between the two.
    await h.click(row(h, h.scene.layer));
    await h.click(add);
    const second = (await layers(h))[1]!.selfId;
    expect(rows(h)).toEqual([front, second, h.scene.layer]);
    // From the front layer's menu, whichever is chosen.
    await h.click((await labelled(h, front, "New layer"))!);
    const all = await layers(h);
    expect(all.slice(0, 3).map((l) => l.selfId)).toEqual([
      h.scene.layer,
      second,
      front,
    ]);
    expect(rows(h)[0]).toBe(all[3]!.selfId);
  });

  test("Hide / Show: toggles layerVisible, and the action reads the new state", async () => {
    covers("panel:paged.layers", "command:paged.layers.toggleVisible");
    const h = await mount();
    const id = h.scene.layer;
    let from = h.mark();
    await h.click((await labelled(h, id, "Hide"))!);
    expect(h.mutations(from)).toEqual([
      set(`layer:${id}`, "layerVisible", { type: "bool", value: false }),
    ] as never);
    expect((await layer(h, id))?.visible).toBe(false);
    expect(await labelled(h, id, "Show")).toBeDefined();
    from = h.mark();
    await h.click((await labelled(h, id, "Show"))!);
    expect((await layer(h, id))?.visible).toBe(true);
    expect(h.mutations(from)).toHaveLength(1);
  });

  test("Lock / Unlock: toggles layerLocked", async () => {
    covers("panel:paged.layers", "command:paged.layers.toggleLocked");
    const h = await mount();
    const id = h.scene.layer;
    const from = h.mark();
    await h.click((await labelled(h, id, "Lock"))!);
    expect(h.mutations(from)).toEqual([
      set(`layer:${id}`, "layerLocked", { type: "bool", value: true }),
    ] as never);
    expect((await layer(h, id))?.locked).toBe(true);
    expect(await labelled(h, id, "Unlock")).toBeDefined();
  });

  test("Printable / Not printable: toggles layerPrintable", async () => {
    covers("panel:paged.layers", "command:paged.layers.togglePrintable");
    const h = await mount();
    const id = h.scene.layer;
    const from = h.mark();
    await h.click((await labelled(h, id, "Printable"))!);
    expect(h.mutations(from)).toEqual([
      set(`layer:${id}`, "layerPrintable", { type: "bool", value: false }),
    ] as never);
    expect((await layer(h, id))?.printable).toBe(false);
    expect(
      (await labelled(h, id, "Printable"))?.getAttribute("aria-checked"),
    ).toBe("false");
  });

  test("Delete: layerRemove, and the row goes", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mount();
    const id = h.scene.layer;
    const from = h.mark();
    await h.click((await labelled(h, id, "Delete"))!);
    expect(h.mutations(from)).toEqual([
      { op: "layerRemove", args: { layerId: id } },
    ] as never);
    expect(await layers(h)).toEqual([]);
    expect(rows(h)).toEqual([]);
  });

  test("Delete a layer holding objects: the panel asks first, and Cancel keeps both", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mount();
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    const from = h.mark();
    await h.click((await labelled(h, id, "Delete"))!);
    expect(h.mutations(from)).toEqual([]);
    const ask = h.root.querySelector(`[data-layer-remove-confirm]`);
    expect(ask?.getAttribute("data-layer-remove-confirm")).toBe(id);
    expect(ask?.textContent).toContain(
      "Delete “Artwork” and the 1 object on it?",
    );
    await h.click(ask!.querySelector("[data-confirm-cancel]")!);
    expect(h.root.querySelector("[data-layer-remove-confirm]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect((await layer(h, id))?.name).toBe("Artwork");
    expect(await sceneIds(h)).toContain(addr(h.scene.rect));
  });

  test("Delete a layer holding objects, confirmed: the layer and its objects go, and one undo brings both back", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mount();
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    await putOn(h, h.scene.oval, id);
    await h.click((await labelled(h, id, "Delete"))!);
    expect(
      h.root.querySelector("[data-layer-remove-confirm]")?.textContent,
    ).toContain("the 2 objects on it");
    const from = h.mark();
    await h.click(h.root.querySelector("[data-confirm-action]")!);
    expect(h.mutations(from)).toEqual([
      { op: "layerRemove", args: { layerId: id } },
    ] as never);
    expect(h.root.querySelector("[data-layer-remove-confirm]")).toBeNull();
    expect(await layers(h)).toEqual([]);
    const after = await sceneIds(h);
    expect(after).not.toContain(addr(h.scene.rect));
    expect(after).not.toContain(addr(h.scene.oval));
    expect(after).toContain(addr(h.scene.textFrame));

    await h.act(() => h.client.undo());
    expect((await layer(h, id))?.name).toBe("Artwork");
    expect(await sceneIds(h)).toContain(addr(h.scene.rect));
    expect(await h.get(addr(h.scene.rect), "itemLayer")).toEqual(text(id));
  });

  test("Delete a layer whose objects cannot be counted: the panel asks, never deletes unasked", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mount();
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    // The count's query fails: the layer may hold objects.
    const objects = h.objects.model.objects as {
      query(selector: string): Promise<string[]>;
    };
    objects.query = () =>
      Promise.reject(new Error("the engine is not answering"));
    const from = h.mark();
    await h.click((await labelled(h, id, "Delete"))!);
    expect(h.mutations(from)).toEqual([]);
    const ask = h.root.querySelector("[data-layer-remove-confirm]");
    expect(ask?.getAttribute("data-layer-remove-confirm")).toBe(id);
    expect(ask?.textContent).toContain(
      "Delete “Artwork” and any objects on it? Their number could not be read.",
    );
    await h.click(ask!.querySelector("[data-confirm-cancel]")!);
    expect(h.mutations(from)).toEqual([]);
    expect((await layer(h, id))?.name).toBe("Artwork");
    expect(await sceneIds(h)).toContain(addr(h.scene.rect));
    // Confirmed, it goes with its objects.
    await h.click((await labelled(h, id, "Delete"))!);
    await h.click(h.root.querySelector("[data-confirm-action]")!);
    expect(h.mutations(from)).toEqual([
      { op: "layerRemove", args: { layerId: id } },
    ] as never);
  });

  test("Move selection here: the selected frame's itemLayer becomes the layer", async () => {
    covers("panel:paged.layers", "command:paged.layers.assignSelection");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.click((await labelled(h, h.scene.layer, "Move selection here"))!);
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "itemLayer", text(h.scene.layer)),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "itemLayer")).toEqual(
      text(h.scene.layer),
    );
  });

  test("Move selection here with two frames: one batch, one undo step", async () => {
    covers("panel:paged.layers", "command:paged.layers.assignSelection");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.textFrame]);
    const from = h.mark();
    await h.click((await labelled(h, h.scene.layer, "Move selection here"))!);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            set(addr(h.scene.rect), "itemLayer", text(h.scene.layer)),
            set(addr(h.scene.textFrame), "itemLayer", text(h.scene.layer)),
          ],
        },
      },
    ] as never);
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.rect), "itemLayer")).toEqual(text(""));
    expect(await h.get(addr(h.scene.textFrame), "itemLayer")).toEqual(text(""));
  });

  test("Rename: double-click the name, type, Enter writes layerName", async () => {
    covers("panel:paged.layers", "command:paged.layers.rename");
    const h = await mount();
    const id = h.scene.layer;
    await h.user.dblClick(
      row(h, id).querySelector<HTMLElement>("[data-list-row-select]")!,
    );
    await h.settle();
    const input = row(h, id).querySelector<HTMLInputElement>(
      "[data-list-rename]",
    )!;
    expect(input.value).toBe("Artwork");
    const from = h.mark();
    await h.user.clear(input);
    await h.user.type(input, "Art{Enter}");
    await h.settle();
    expect(h.mutations(from)).toEqual([
      set(`layer:${id}`, "layerName", text("Art")),
    ] as never);
    expect((await layer(h, id))?.name).toBe("Art");
    expect(row(h, id).textContent).toContain("Art");
  });

  test("Rename: Escape leaves the name as it was and sends nothing", async () => {
    covers("panel:paged.layers", "command:paged.layers.rename");
    const h = await mount();
    const id = h.scene.layer;
    await h.user.dblClick(
      row(h, id).querySelector<HTMLElement>("[data-list-row-select]")!,
    );
    await h.settle();
    const input = row(h, id).querySelector<HTMLInputElement>(
      "[data-list-rename]",
    )!;
    const from = h.mark();
    await h.user.type(input, "zzz{Escape}");
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect((await layer(h, id))?.name).toBe("Artwork");
  });

  test("Reorder: dragging the front layer onto the back one moves it to the back", async () => {
    covers("panel:paged.layers", "command:paged.layers.reorder");
    const h = await mount();
    await h.mutate({
      op: "layerInsert",
      args: { position: 0, name: "Back" },
    } as never);
    const back = (await layers(h)).find((l) => l.name === "Back")!.selfId;
    expect(rows(h)).toEqual([h.scene.layer, back]);
    const from = h.mark();
    await drag(h, h.scene.layer, back);
    expect(h.invoked("paged.layers.reorder")).toEqual([
      {
        id: "paged.layers.reorder",
        payload: {
          id: h.scene.layer,
          fromIndex: 1,
          toIndex: 0,
          parentId: null,
        },
      },
    ]);
    expect(h.mutations(from)).toEqual([
      { op: "layerMove", args: { layerId: h.scene.layer, newIndex: 0 } },
    ] as never);
    expect((await layers(h)).map((l) => l.name)).toEqual(["Artwork", "Back"]);
    expect(rows(h)).toEqual([back, h.scene.layer]);
  });

  test("clicking a row selects it", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await h.click(
      row(h, h.scene.layer).querySelector("[data-list-row-select]")!,
    );
    expect(row(h, h.scene.layer).getAttribute("data-selected")).toBe("true");
  });
});

describe("Layers panel: every command, through the registry", () => {
  test("add / toggleVisible / toggleLocked / togglePrintable / rename / remove", async () => {
    covers(
      "panel:paged.layers",
      "command:paged.layers.add",
      "command:paged.layers.toggleVisible",
      "command:paged.layers.toggleLocked",
      "command:paged.layers.togglePrintable",
      "command:paged.layers.rename",
      "command:paged.layers.remove",
    );
    const h = await mount();
    const id = h.scene.layer;
    const run = (cmd: string, payload?: unknown) =>
      h.act(() => h.registries.commands.invoke(cmd, payload));
    await run("paged.layers.add");
    expect((await layers(h)).length).toBe(2);
    await run("paged.layers.toggleVisible", id);
    await run("paged.layers.toggleLocked", id);
    await run("paged.layers.togglePrintable", id);
    await run("paged.layers.rename", { id, name: "Renamed" });
    expect(await layer(h, id)).toMatchObject({
      name: "Renamed",
      visible: false,
      locked: true,
      printable: false,
    });
    await run("paged.layers.remove", id);
    expect(await layer(h, id)).toBeUndefined();
  });

  test("reorder and assignSelection", async () => {
    covers(
      "panel:paged.layers",
      "command:paged.layers.reorder",
      "command:paged.layers.assignSelection",
    );
    const h = await mount();
    const id = h.scene.layer;
    await h.mutate({
      op: "layerInsert",
      args: { position: 0, name: "Back" },
    } as never);
    await h.act(() =>
      h.registries.commands.invoke("paged.layers.reorder", { id, toIndex: 0 }),
    );
    expect((await layers(h)).map((l) => l.name)).toEqual(["Artwork", "Back"]);
    await h.select([h.scene.oval]);
    await h.act(() =>
      h.registries.commands.invoke("paged.layers.assignSelection", id),
    );
    expect(await h.get(addr(h.scene.oval), "itemLayer")).toEqual(text(id));
  });

  test("a payload the command cannot read does nothing", async () => {
    covers(
      "panel:paged.layers",
      "command:paged.layers.toggleVisible",
      "command:paged.layers.rename",
    );
    const h = await mount();
    const from = h.mark();
    await h.act(() =>
      h.registries.commands.invoke("paged.layers.toggleVisible", "Layer/none"),
    );
    await h.act(() =>
      h.registries.commands.invoke("paged.layers.rename", {
        id: h.scene.layer,
      }),
    );
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("Layers panel: Layer Options", () => {
  test("the section edits the layer's name and flags, and shows the selection's layer", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await choosePanelMenu(h, "[data-layer-options-open]");
    const opts = h.root.querySelector("[data-layer-options]")!;
    expect(opts.getAttribute("data-layer-options")).toBe(
      `layer:${h.scene.layer}`,
    );
    let from = h.mark();
    await h.typeInto("layerName", "Art 2");
    expect(h.mutations(from)).toEqual([
      set(`layer:${h.scene.layer}`, "layerName", text("Art 2")),
    ] as never);
    expect((await layer(h, h.scene.layer))?.name).toBe("Art 2");
    from = h.mark();
    await h.click(h.field("layerLocked").querySelector('[role="switch"]')!);
    expect(h.mutations(from)).toEqual([
      set(`layer:${h.scene.layer}`, "layerLocked", {
        type: "bool",
        value: true,
      }),
    ] as never);
    expect((await layer(h, h.scene.layer))?.locked).toBe(true);
  });
});

describe("Layers panel: one tree (Direct Layout 15.06)", () => {
  const tree = (h: AnyH) => h.root.querySelector<HTMLElement>('[role="tree"]')!;
  const treeRows = (h: AnyH) =>
    [...h.root.querySelectorAll<HTMLElement>("[data-layer-tree-row]")].map(
      (r) => r.dataset.layerTreeRow!,
    );
  const treeItem = (h: AnyH, key: string) =>
    h.root.querySelector<HTMLElement>(
      `[role="treeitem"][data-layer-tree-row="${CSS.escape(key)}"]`,
    )!;
  const activeRow = (h: AnyH) => {
    const id = tree(h).getAttribute("aria-activedescendant");
    return id
      ? h.root
          .querySelector(`#${CSS.escape(id)}`)
          ?.getAttribute("data-layer-tree-row")
      : null;
  };
  const press = (h: AnyH, key: string, init: KeyboardEventInit = {}) =>
    h.act(async () => {
      const target =
        (h.root.ownerDocument.activeElement as HTMLElement | null) ?? tree(h);
      fireEvent.keyDown(target, { key, ...init });
    });
  /** Wait until `ok` holds (the tree reads after each edit, debounced). */
  async function until(h: AnyH, ok: () => boolean, what: string) {
    for (let i = 0; i < 100; i++) {
      await h.settle();
      if (ok()) return;
      await h.act(() => new Promise((r) => setTimeout(r, 20)));
    }
    throw new Error(`never: ${what}`);
  }
  /** Wait until the tree holds `key`'s row with its page read. */
  const rowRead = (h: AnyH, key: string, says = "page") =>
    until(
      h,
      () => {
        const el = h.root.querySelector(
          `[role="treeitem"][data-layer-tree-row="${CSS.escape(key)}"]`,
        );
        return el !== null && computeAccessibleName(el).includes(says);
      },
      `${key} says ${says}`,
    );

  test("DL-15.06 — Move Headline to Artwork with the keyboard and undo; a failed count never deletes Type unconfirmed", async () => {
    covers(
      "panel:paged.layers",
      "command:paged.layers.remove",
      "command:paged.layers.toggleVisible",
    );
    const h = await mount();
    const artwork = h.scene.layer;
    await h.mutate({
      op: "layerInsert",
      args: { position: 1, name: "Type" },
    } as Mutation);
    const type = (await layers(h)).find((l) => l.name === "Type")!.selfId;
    await putOn(h, h.scene.textFrame, type);
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: h.scene.textFrame,
        path: "itemName",
        value: text("Headline"),
      },
    } as Mutation);
    const headline = `${h.scene.textFrame.kind}:${String(
      (h.scene.textFrame as { id?: unknown }).id,
    )}`;
    await rowRead(h, headline, "Headline");
    await until(h, () => treeRows(h)[1] === headline, "Headline under Type");

    // One tree: the layers front first, each with its items, and the
    // items on no layer in a group of their own (never "No entries" over
    // a second list).
    expect(treeRows(h).slice(0, 3)).toEqual([
      `layer:${type}`,
      headline,
      `layer:${artwork}`,
    ]);
    expect(h.root.querySelector("[data-tree-orphans]")?.textContent).toContain(
      "Not on a layer",
    );
    // Treeitem semantics and words, no raw ids: what it is, its name, what
    // it holds, its page.
    const named = computeAccessibleName(treeItem(h, headline));
    expect(named).toMatch(/^Text frame Headline Hello world/);
    expect(named).toContain("page 1");
    expect(named).not.toContain(
      String((h.scene.textFrame as { id?: unknown }).id),
    );
    expect(treeItem(h, headline).getAttribute("aria-level")).toBe("2");

    // The keyboard reaches Headline and moves it through its row menu.
    tree(h).focus();
    await press(h, "Home");
    await press(h, "ArrowDown");
    expect(activeRow(h)).toBe(headline);
    await press(h, "F10", { shiftKey: true });
    const menu = h.root.querySelector<HTMLElement>("[data-row-menu]")!;
    expect(menu.getAttribute("role")).toBe("menu");
    const items = [
      ...menu.querySelectorAll<HTMLElement>("[data-row-menu-item]"),
    ];
    const moveAt = items.findIndex((i) => i.textContent === "Move to Artwork");
    expect(moveAt).toBeGreaterThan(-1);
    for (let i = 0; i < moveAt; i++) await press(h, "ArrowDown");
    expect(h.root.ownerDocument.activeElement?.textContent).toBe(
      "Move to Artwork",
    );
    const from = h.mark();
    await press(h, "Enter");
    await h.settle();
    // One write: the item's layer.
    expect(h.mutations(from)).toEqual([
      {
        op: "setElementProperty",
        args: {
          elementId: h.scene.textFrame,
          path: "itemLayer",
          value: text(artwork),
        },
      },
    ] as never);
    expect(await h.get(addr(h.scene.textFrame), "itemLayer")).toEqual(
      text(artwork),
    );
    // The menu closed and the focus is back on the tree.
    expect(h.root.querySelector("[data-row-menu]")).toBeNull();
    expect(h.root.ownerDocument.activeElement).toBe(tree(h));
    // One undo puts it back on Type.
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.textFrame), "itemLayer")).toEqual(
      text(type),
    );

    // Deleting Type while its objects cannot be counted: it asks, Retry
    // counts again, and only the explicit confirmation deletes.
    const objects = h.objects.model.objects as {
      query(selector: string): Promise<string[]>;
    };
    objects.query = () =>
      Promise.reject(new Error("the engine is not answering"));
    const before = h.mark();
    await h.click(treeItem(h, `layer:${type}`));
    await press(h, "Delete");
    await h.settle();
    const ask = h.root.querySelector<HTMLElement>(
      "[data-layer-remove-confirm]",
    )!;
    expect(ask.getAttribute("data-layer-remove-confirm")).toBe(type);
    expect(ask.textContent).toContain("Their number could not be read.");
    expect(h.mutations(before)).toEqual([]);
    await h.click(ask.querySelector("[data-layer-remove-retry]")!);
    await h.settle();
    expect(h.root.querySelector("[data-layer-remove-confirm]")).not.toBeNull();
    expect(h.mutations(before)).toEqual([]);
    expect((await layer(h, type))?.name).toBe("Type");
    await h.click(h.root.querySelector("[data-confirm-action]")!);
    expect(h.mutations(before)).toEqual([
      { op: "layerRemove", args: { layerId: type } },
    ] as never);
  });

  test("an item's lock and visibility name their owner: its own, or its layer's", async () => {
    covers("panel:paged.layers", "command:paged.layers.toggleLocked");
    const h = await mount();
    const artwork = h.scene.layer;
    await putOn(h, h.scene.rect, artwork);
    const rect = `${h.scene.rect.kind}:${String(
      (h.scene.rect as { id?: unknown }).id,
    )}`;
    const locked = `${h.scene.locked.kind}:${String(
      (h.scene.locked as { id?: unknown }).id,
    )}`;
    await until(h, () => treeRows(h)[1] === rect, "the rect under Artwork");
    await rowRead(h, locked);
    expect(computeAccessibleName(treeItem(h, locked))).toContain(
      "page 1, locked",
    );
    expect(treeItem(h, locked).hasAttribute("data-locked")).toBe(true);
    expect(treeItem(h, rect).hasAttribute("data-locked")).toBe(false);
    await h.click((await labelled(h, artwork, "Lock"))!);
    await rowRead(h, rect, "locked by the Artwork layer");
    expect(
      treeItem(h, rect)
        .querySelector("[data-lock-owner]")
        ?.getAttribute("data-lock-owner"),
    ).toBe("layer");
    expect(computeAccessibleName(treeItem(h, `layer:${artwork}`))).toBe(
      "Artwork, 1 object, locked",
    );
  });

  test("the selected item's row is revealed under a closed layer (what Show in Layers relies on after a refused edit)", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    const artwork = h.scene.layer;
    await putOn(h, h.scene.oval, artwork);
    const oval = `${h.scene.oval.kind}:${String(
      (h.scene.oval as { id?: unknown }).id,
    )}`;
    await until(h, () => treeRows(h)[1] === oval, "the oval under Artwork");
    // Collapse Artwork, then select the oval: a refusal on a locked layer
    // leaves it selected, and its remedy shows this panel.
    await h.click(
      treeItem(h, `layer:${artwork}`).querySelector<HTMLElement>(
        "[data-tree-toggle]",
      )!,
    );
    expect(
      h.root.querySelector(`[data-layer-tree-row="${CSS.escape(oval)}"]`),
    ).toBeNull();
    await h.select([h.scene.oval]);
    expect(treeItem(h, oval)).not.toBeNull();
    expect(activeRow(h)).toBe(oval);
  });

  const keyOf = (id: ElementId) =>
    `${id.kind}:${String((id as { id?: unknown }).id)}`;
  /** The tree with everything in it read, the rect under Artwork. */
  const filled = async () => {
    const h = await mount();
    await putOn(h, h.scene.rect, h.scene.layer);
    await until(
      h,
      () => treeRows(h)[1] === keyOf(h.scene.rect),
      "the rect under Artwork",
    );
    return h;
  };
  const foot = (h: AnyH, sel: string) =>
    h.root.querySelector<HTMLButtonElement>(`[data-layers-footer] ${sel}`)!;

  test("an object's eye and lock write its own flags; hiding takes it out of the selection", async () => {
    covers("panel:paged.layers");
    const h = await filled();
    const { rect } = h.scene;
    await h.select([rect]);
    const eye = () =>
      treeItem(h, keyOf(rect)).querySelector<HTMLElement>("[data-object-eye]")!;
    expect(eye().getAttribute("aria-label")).toMatch(/^Hide: Rectangle/);
    let from = h.mark();
    await h.click(eye());
    expect(h.mutations(from)).toEqual([
      {
        op: "setElementProperty",
        args: {
          elementId: rect,
          path: "elementVisible",
          value: { type: "bool", value: false },
        },
      },
    ] as never);
    await until(
      h,
      () => eye().getAttribute("aria-pressed") === "true",
      "the eye reads hidden",
    );
    expect(eye().getAttribute("aria-label")).toMatch(/^Show: /);
    expect(foot(h, '[data-action="delete"]').title).toBe(
      "Select a layer or an object first",
    );
    // A group's are its members', in one step.
    from = h.mark();
    await h.click(
      treeItem(h, keyOf(h.scene.group)).querySelector("[data-object-lock]")!,
    );
    const [batch, ...more] = h.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: Array<{ args: { elementId: ElementId; path: string } }> };
    }>;
    expect(more).toEqual([]);
    expect(batch!.op).toBe("batch");
    expect(
      batch!.args.ops.map((o) => [keyOf(o.args.elementId), o.args.path]).sort(),
    ).toEqual(
      [h.scene.groupA, h.scene.groupB]
        .map((id) => [keyOf(id), "elementLocked"])
        .sort(),
    );
  });

  test("the footer's menu keeps one kind of row, with its layers; the filter field opens from it", async () => {
    covers("panel:paged.layers");
    const h = await filled();
    const all = treeRows(h).length;
    const show = async (id: string) => {
      const trigger = foot(h, "[data-layers-show-menu]");
      await h.act(() => trigger.focus());
      await h.user.keyboard("{Enter}");
      await h.settle();
      await h.click(document.querySelector(id)!);
    };
    await show('[data-layers-show="text"]');
    expect(foot(h, "[data-layers-show-menu]").textContent).toBe("Text frames");
    const kinds = () =>
      [...h.root.querySelectorAll("[data-object-row]")].map((r) =>
        r.getAttribute("data-object-kind"),
      );
    expect(kinds().length).toBeGreaterThan(0);
    expect(new Set(kinds())).toEqual(new Set(["TextFrame"]));
    await show('[data-layers-show="locked"]');
    expect(treeRows(h)).toContain(keyOf(h.scene.locked));
    expect(treeRows(h)).not.toContain(keyOf(h.scene.rect));
    await show('[data-layers-show="all"]');
    expect(treeRows(h)).toHaveLength(all);

    expect(h.root.querySelector("[data-layers-filter]")).toBeNull();
    await show("[data-layers-filter-toggle]");
    const field = h.root.querySelector<HTMLInputElement>(
      "[data-layers-filter]",
    )!;
    await h.user.type(field, "ellipse");
    expect(kinds()).toEqual(["Oval"]);
    // Escape empties the field, then puts it away.
    await h.user.keyboard("{Escape}");
    expect(field.value).toBe("");
    await h.user.keyboard("{Escape}");
    expect(h.root.querySelector("[data-layers-filter]")).toBeNull();
  });

  test("the footer's Delete takes what is tinted: the layer chosen, then the objects selected", async () => {
    covers("panel:paged.layers");
    const h = await filled();
    const button = () => foot(h, '[data-action="delete"]');
    expect(button().disabled).toBe(true);
    await h.click(row(h, h.scene.layer).querySelector(".pg-tree-name")!);
    expect(button().title).toBe("Delete layer: Artwork");
    expect(foot(h, '[data-action="new-group"]').disabled).toBe(true);
    await h.select([h.scene.rect, h.scene.oval]);
    expect(button().title).toBe("Delete 2 selected objects");
    expect(foot(h, '[data-action="new-group"]').disabled).toBe(false);
    expect(row(h, h.scene.layer).dataset.selected).toBeUndefined();
    // The layer holds an object: its delete asks first.
    await h.select([]);
    await h.click(row(h, h.scene.layer).querySelector(".pg-tree-name")!);
    await h.click(button());
    await until(
      h,
      () => h.root.querySelector("[data-layer-remove-confirm]") !== null,
      "the question",
    );
  });
});
