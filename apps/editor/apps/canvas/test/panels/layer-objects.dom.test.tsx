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

// Layers (paged.layers), WP4.6 and Direct Layout 15.06 — the objects in
// the one Layers tree: under each layer, or in the group of the items on
// no layer; groups nested with expand / collapse, a row click selects, a
// canvas selection opens the tree down to its row, the target circle
// (filled for a non-default appearance) targets the item for the Effects
// panel, and a drag reorders within a container or moves to another
// layer, as one undo step.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";

import {
  buildLayerTree,
  dropMutation,
  elementKey,
  itemIds,
  itemsToRead,
  layerColour,
  reachOf,
  widen,
  readItem,
  type ObjectNode,
} from "../../src/panels/structure/layer-objects";
import { LayersPanel } from "../../src/panels/structure/layers-panel";
import {
  apply,
  shapesScene,
  textScene,
  type ShapesScene,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<ShapesScene>;

const mount = () =>
  mountPanel(LayersPanel, { id: "paged.layers", scene: shapesScene });

const objRow = (h: H, id: ElementId) =>
  h.root.querySelector<HTMLElement>(
    `[data-object-row="${CSS.escape(elementKey(id))}"]`,
  );
const objRows = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-object-row]")].map(
    (r) => r.dataset.objectRow!,
  );

/** A row's treeitem (the tree's own element around its content). */
const treeItem = (h: H, key: string) =>
  h.root.querySelector<HTMLElement>(
    `[role="treeitem"][data-layer-tree-row="${CSS.escape(key)}"]`,
  )!;
/** A row's expand toggle. */
const toggle = (h: H, key: string) =>
  treeItem(h, key).querySelector<HTMLElement>("[data-tree-toggle]")!;
/** The rows in the order the tree draws them. */
const treeOrder = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-layer-tree-row]")].map(
    (r) => r.dataset.layerTreeRow!,
  );

async function ready(h: H) {
  for (let i = 0; i < 100; i++) {
    if (h.root.querySelector('[data-layer-objects="ready"]')) {
      await h.settle();
      return;
    }
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error("the objects tree never read");
}

/** Wait out the tree's debounced re-read after an edit. */
async function reread(h: H) {
  await h.act(() => new Promise((r) => setTimeout(r, 150)));
  await h.settle();
}

async function drag(h: H, from: HTMLElement, to: HTMLElement) {
  let data = "";
  const dataTransfer = {
    setData: (_t: string, v: string) => {
      data = v;
    },
    getData: () => data,
    effectAllowed: "",
    dropEffect: "",
  };
  await h.act(() => fireEvent.dragStart(from, { dataTransfer }));
  await h.act(() => fireEvent.dragOver(to, { dataTransfer }));
  await h.act(() => fireEvent.drop(to, { dataTransfer }));
  await h.settle();
}

const topLevelOrder = async (h: H) =>
  (await h.client.sceneTree())
    .flatMap((s) => s.children ?? [])
    .flatMap((p) => p.children ?? [])
    .map((n) => (n.id ? elementKey(n.id) : "?"));

describe("Layers objects: the tree's arithmetic", () => {
  const rect = (id: string): SceneTreeNode => ({
    id: { kind: "rectangle", id } as ElementId,
    kind: "Rectangle",
    label: `Rectangle ${id}`,
  });
  const roots: SceneTreeNode[] = [
    {
      kind: "Spread",
      label: "Spread 1",
      children: [
        {
          kind: "Page",
          label: "1",
          children: [
            rect("a"),
            {
              id: { kind: "group", id: "g" } as ElementId,
              kind: "Group",
              label: "Group g",
              children: [rect("m1"), rect("m2")],
            },
            rect("b"),
          ],
        },
      ],
    },
  ];
  const layers = [
    {
      selfId: "L0",
      name: "Back",
      visible: true,
      locked: false,
      printable: true,
      z: 0,
    },
    {
      selfId: "L1",
      name: "Front",
      visible: true,
      locked: false,
      printable: true,
      z: 1,
    },
  ];
  const facts = new Map([
    ["rectangle:a", { layerId: "L0", appearance: false }],
    ["rectangle:m1", { layerId: "L1", appearance: true }],
    ["rectangle:m2", { layerId: "L1", appearance: false }],
    ["rectangle:b", { layerId: "", appearance: false }],
  ]);

  test("layers front first, items front first, groups on their members' layer", () => {
    const tree = buildLayerTree(roots, layers, facts);
    expect(tree.map((b) => b.layer.selfId)).toEqual(["L1", "L0"]);
    expect(tree[0]!.items.map((n) => n.key)).toEqual(["group:g"]);
    expect(tree[0]!.items[0]!.children.map((n) => n.key)).toEqual([
      "rectangle:m2",
      "rectangle:m1",
    ]);
    // A layer-less item is filed on the backmost layer.
    expect(tree[1]!.items.map((n) => n.key)).toEqual([
      "rectangle:b",
      "rectangle:a",
    ]);
    expect(tree[1]!.items[0]!.slot).toBe(2);
    expect(tree[1]!.colour).toBe(layerColour(0));
  });

  test("an appearance is opacity, the object's blend mode or an effect switched on", () => {
    const e = (path: string, value: unknown) => ({ path, value }) as never;
    expect(
      readItem([e("frameOpacity", { type: "length", value: 100 })]),
    ).toEqual({
      layerId: null,
      appearance: false,
      name: null,
    });
    expect(
      readItem([e("frameOpacity", { type: "length", value: 40 })]).appearance,
    ).toBe(true);
    expect(
      readItem([e("frameBlendMode", { type: "text", value: "Multiply" })])
        .appearance,
    ).toBe(true);
    // A switched-off effect's own blend mode is no appearance.
    expect(
      readItem([
        e("frameDropShadowBlendMode", { type: "text", value: "Multiply" }),
      ]).appearance,
    ).toBe(false);
    expect(
      readItem([e("frameOuterGlowEnabled", { type: "bool", value: true })])
        .appearance,
    ).toBe(true);
    expect(
      readItem([e("itemLayer", { type: "text", value: "L3" })]).layerId,
    ).toBe("L3");
    // The name the user gave it (the Layers lens shows and searches it).
    expect(
      readItem([e("itemName", { type: "text", value: "Masthead" })]).name,
    ).toBe("Masthead");
  });

  test("a drop's mutation: a slot, a layer, both as one batch, or nothing", () => {
    const tree = buildLayerTree(roots, layers, facts);
    const a = tree[1]!.items[1]!;
    const b = tree[1]!.items[0]!;
    const g = tree[0]!.items[0]!;
    expect(dropMutation(a, { kind: "item", node: b })).toEqual({
      op: "reorderElement",
      args: { elementId: a.id, to: { index: 2 } },
    } as Mutation);
    expect(dropMutation(a, { kind: "item", node: a })).toBeNull();
    // Into another container (a group's member): not a move the engine has.
    expect(
      dropMutation(a, { kind: "item", node: g.children[0] as ObjectNode }),
    ).toBeNull();
    // Onto a layer: every leaf of a group moves (a group has no layer).
    const toBack = dropMutation(g, { kind: "layer", layerId: "L0" }) as {
      op: string;
      args: { ops: Array<{ args: { elementId: ElementId } }> };
    };
    expect(toBack.op).toBe("batch");
    expect(toBack.args.ops.map((o) => elementKey(o.args.elementId))).toEqual([
      "rectangle:m2",
      "rectangle:m1",
    ]);
    // Onto an item on another layer: its layer AND its slot, one batch.
    const across = dropMutation(g, { kind: "item", node: a }) as {
      op: string;
      args: { ops: Mutation[] };
    };
    expect(across.op).toBe("batch");
    expect(across.args.ops.at(-1)).toEqual({
      op: "reorderElement",
      args: { elementId: g.id, to: { index: 0 } },
    } as Mutation);
  });
});

describe("Layers objects: the panel", () => {
  test("a new document's items are on its Layer 1, none on no layer", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await ready(h);
    const shown = [
      ...h.root.querySelectorAll<HTMLElement>("[data-object-layer]"),
    ];
    expect(shown).toHaveLength(1);
    expect(shown[0]!.textContent).toContain("Layer 1");
    expect(h.root.querySelector("[data-tree-orphans]")).toBeNull();
    expect(objRow(h, h.scene.group)).not.toBeNull();
    expect(objRows(h)[0]).toBe(elementKey(h.scene.hidden));
  });

  test("one tree: items on no layer in their own group; a group expands to its members", async () => {
    covers("panel:paged.layers");
    const h = await mountPanel(LayersPanel, {
      id: "paged.layers",
      scene: async (ctx) => {
        const layers = (await ctx.client.collection("layers")) as Array<{
          selfId: string;
        }>;
        for (const { selfId } of layers)
          await apply(ctx.client, {
            op: "layerRemove",
            args: { layerId: selfId },
          } as Mutation);
        return shapesScene(ctx);
      },
    });
    await ready(h);
    // A document without a <Layer>: its items are in the group of the
    // items on no layer, never under a stand-in layer.
    expect(await h.client.collection("layers")).toEqual([]);
    expect(h.root.querySelectorAll("[data-object-layer]")).toHaveLength(0);
    const orphans = h.root.querySelector<HTMLElement>("[data-tree-orphans]")!;
    expect(orphans.textContent).toContain("Not on a layer");
    expect(orphans.getAttribute("role")).toBe("treeitem");
    expect(objRow(h, h.scene.group)).not.toBeNull();
    expect(objRow(h, h.scene.groupA)).toBeNull();
    await h.click(toggle(h, elementKey(h.scene.group)));
    expect(objRow(h, h.scene.groupA)).not.toBeNull();
    expect(objRow(h, h.scene.groupB)).not.toBeNull();
    // Front first: the last item made (the hidden rect) is on top.
    expect(objRows(h)[0]).toBe(elementKey(h.scene.hidden));
    // The group collapses and opens again.
    await h.click(orphans.querySelector<HTMLElement>("[data-tree-toggle]")!);
    expect(objRows(h)).toEqual([]);
  });

  test("a row's accessible name holds the words the row shows; its folio is drawn, not a word", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await ready(h);
    const key = elementKey(h.scene.oval);
    const row = objRow(h, h.scene.oval)!;
    const folio = row.querySelector<HTMLElement>("[data-folio]")!;
    const name = treeItem(h, key).getAttribute("aria-label")!;
    expect(folio.dataset.folio).not.toBe("");
    expect(row.textContent).not.toContain(folio.dataset.folio!);
    expect(row.textContent).not.toBe("");
    expect(name).toContain(row.textContent!);
    expect(name).toEndWith(`page ${folio.dataset.folio}`);
  });

  test("a row click selects its item", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await ready(h);
    await h.click(objRow(h, h.scene.oval)!);
    expect(objRow(h, h.scene.oval)!.hasAttribute("data-selected")).toBe(true);
    const sent = h.sent("setElementSelection").at(-1) as unknown as {
      payload: { ids: ElementId[] };
    };
    expect(JSON.stringify(sent)).toContain(String(h.scene.oval.id));
  });

  test("a selection made on the canvas opens the tree down to its row", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await ready(h);
    expect(objRow(h, h.scene.groupB)).toBeNull();
    await h.select([h.scene.groupB]);
    const row = objRow(h, h.scene.groupB)!;
    expect(row).not.toBeNull();
    expect(row.hasAttribute("data-selected")).toBe(true);
    expect(treeItem(h, elementKey(h.scene.groupB)).dataset.active).toBe("true");
  });

  test("the target circle fills for an appearance and targets the Effects panel", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    const shown = h.spyCommand("paged.panel.show.paged.effects");
    await ready(h);
    const target = () =>
      h.root.querySelector<HTMLElement>(
        `[data-object-target="${CSS.escape(elementKey(h.scene.rect))}"]`,
      )!;
    expect(target().dataset.appearance).toBe("empty");
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: h.scene.rect,
        path: "frameOpacity",
        value: { type: "length", value: 50 },
      },
    } as Mutation);
    await reread(h);
    expect(target().dataset.appearance).toBe("filled");
    await h.click(target());
    await h.settle();
    expect(shown.length).toBe(1);
    expect(objRow(h, h.scene.rect)!.hasAttribute("data-selected")).toBe(true);
  });

  test("a drag onto an item takes its stacking slot, as one undo step", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await ready(h);
    const before = await topLevelOrder(h);
    const rectKey = elementKey(h.scene.rect);
    const ovalKey = elementKey(h.scene.oval);
    expect(before.indexOf(rectKey)).toBeLessThan(before.indexOf(ovalKey));
    const mark = h.mark();
    // Drag the rect onto the oval: it goes to the oval's slot (in front).
    await drag(h, objRow(h, h.scene.rect)!, objRow(h, h.scene.oval)!);
    expect(h.mutations(mark)).toHaveLength(1);
    expect(h.mutations(mark)[0]).toMatchObject({ op: "reorderElement" });
    const after = await topLevelOrder(h);
    expect(after.indexOf(rectKey)).toBe(before.indexOf(ovalKey));
    expect(after.indexOf(ovalKey)).toBeLessThan(after.indexOf(rectKey));
    await h.act(() => h.client.undo());
    expect(await topLevelOrder(h)).toEqual(before);
  });

  test("a drag onto a layer row moves the item to that layer", async () => {
    covers("panel:paged.layers");
    const h = await mount();
    await h.mutate({
      op: "layerInsert",
      args: { position: 0, name: "Back" },
    } as Mutation);
    await h.mutate({
      op: "layerInsert",
      args: { position: 1, name: "Front" },
    } as Mutation);
    await ready(h);
    await reread(h);
    const layers = (await h.client.collection("layers")) as Array<{
      selfId: string;
      name: string;
    }>;
    const front = layers.find((l) => l.name === "Front")!;
    const back = layers.find((l) => l.name === "Back")!;
    const to = h.root.querySelector<HTMLElement>(
      `[data-object-layer="${CSS.escape(front.selfId)}"]`,
    )!;
    await drag(h, objRow(h, h.scene.oval)!, to);
    expect((await h.props(h.scene.oval)).itemLayer).toEqual({
      type: "text",
      value: front.selfId,
    });
    await reread(h);
    // Its row is now under the front layer, which is drawn first: one
    // level in, before the back layer's row.
    const order = treeOrder(h);
    const oval = order.indexOf(elementKey(h.scene.oval));
    expect(order.indexOf(`layer:${front.selfId}`)).toBe(0);
    expect(oval).toBe(1);
    expect(order.indexOf(`layer:${back.selfId}`)).toBe(2);
    expect(
      treeItem(h, elementKey(h.scene.oval)).getAttribute("aria-level"),
    ).toBe("2");
    // Front at top, with the second colour of the sequence (it is the
    // second layer from the back).
    expect(
      h.root
        .querySelector(`[data-layer-colour]`)
        ?.getAttribute("data-layer-colour"),
    ).toBe(layerColour(1));
    expect(
      [...h.root.querySelectorAll("[data-object-layer]")].map((e) =>
        e.getAttribute("data-object-layer"),
      ),
    ).toEqual([front.selfId, back.selfId]);
  });
});

describe("Layers objects: which items an edit makes it read again", () => {
  const rect = (id: string): SceneTreeNode => ({
    id: { kind: "rectangle", id } as ElementId,
    kind: "Rectangle",
    label: `Rectangle ${id}`,
  });
  const roots: SceneTreeNode[] = [
    {
      kind: "Spread",
      label: "Spread 1",
      children: [
        {
          kind: "Page",
          label: "1",
          children: [
            rect("a"),
            {
              id: { kind: "group", id: "g" } as ElementId,
              kind: "Group",
              label: "Group g",
              children: [rect("m1"), rect("m2")],
            },
          ],
        },
      ],
    },
  ];
  const keys = (ids: ElementId[]) => ids.map(elementKey).sort();

  test("a committed gesture reads only the items new to the tree; any other edit reads all", () => {
    expect(reachOf({ kind: "gestureCommitted" })).toBe("new");
    for (const kind of [
      "documentLoaded",
      "mutationApplied",
      "undoApplied",
      "redoApplied",
    ])
      expect(reachOf({ kind })).toBe("all");
    const known = new Set(["rectangle:a", "group:g", "rectangle:m1"]);
    expect(keys(itemsToRead(roots, known, "new"))).toEqual(["rectangle:m2"]);
    expect(keys(itemsToRead(roots, known, "all"))).toEqual(
      keys(itemIds(roots)),
    );
  });

  const id = (kind: string, name: string) => ({ kind, id: name }) as ElementId;
  const applied = (payload: Record<string, unknown>) => ({
    kind: "mutationApplied",
    payload: { clientSeq: 1, appliedSeq: 1, pageIds: [], ...payload },
  });

  test("a mutation that names the items it wrote reads those; one that does not reads all", () => {
    expect(reachOf(applied({ changedIds: [id("rectangle", "a")] }))).toEqual({
      changed: [id("rectangle", "a")],
    });
    // Absent (an insert, a group write, an older engine) and null: all.
    expect(reachOf(applied({}))).toBe("all");
    expect(reachOf(applied({ changedIds: null }))).toBe("all");
    // A burst of typed keys writes text, no item.
    expect(reachOf(applied({ typed: true }))).toBe("new");
    // The field means nothing on another reply.
    expect(reachOf({ kind: "undoApplied", payload: { changedIds: [] } })).toBe(
      "all",
    );

    const known = new Set(keys(itemIds(roots)));
    // Every item is known: only the named ones are read.
    expect(
      keys(
        itemsToRead(roots, known, {
          changed: [id("rectangle", "m1"), id("rectangle", "a")],
        }),
      ),
    ).toEqual(["rectangle:a", "rectangle:m1"]);
    // A named item that left the tree is not read; an unknown one is.
    known.delete("rectangle:m2");
    expect(
      keys(itemsToRead(roots, known, { changed: [id("rectangle", "gone")] })),
    ).toEqual(["rectangle:m2"]);
  });

  test("edits that arrive together are read together", () => {
    const a = { changed: [id("rectangle", "a")] };
    const b = { changed: [id("rectangle", "m1")] };
    expect(widen(null, a)).toEqual(a);
    expect(widen(null, "new")).toBe("new");
    expect(widen("new", "new")).toBe("new");
    expect(widen("new", a)).toEqual(a);
    expect(widen(a, "new")).toEqual(a);
    expect(widen(a, b)).toEqual({
      changed: [id("rectangle", "a"), id("rectangle", "m1")],
    });
    for (const other of ["new", a, "all"] as const) {
      expect(widen("all", other)).toBe("all");
      expect(widen(other, "all")).toBe("all");
    }
  });
});

describe("Layers objects: reads after an edit", () => {
  const propertyReads = (h: PanelHarness<unknown>, from: number) =>
    h
      .sent("requestElementProperties", from)
      .map((m) =>
        elementKey((m as unknown as { payload: { id: ElementId } }).payload.id),
      )
      .sort();

  test("a committed drag reads the tree once and no item's properties", async () => {
    const h = await mount();
    await ready(h);
    const from = h.mark();
    await h.act(async () => {
      const handle = await h.client.beginGesture([h.scene.oval], {
        kind: "translate",
      });
      await h.client.updateGesture(handle, [12, 8], {
        shift: false,
        alt: false,
      });
      await h.client.commitGesture(handle);
    });
    await reread(h);
    expect(h.sent("requestSceneTree", from)).toHaveLength(1);
    expect(propertyReads(h, from)).toEqual([]);
    expect(objRow(h, h.scene.oval)).not.toBeNull();
  });

  // In the 40-page stress document every object was read again behind a
  // burst of keys, and the next keys waited for it (editor ADR 1232).
  test("a burst of typing reads the tree and no item's properties", async () => {
    const h = await mountPanel<TextScene>(LayersPanel, {
      id: "paged.layers",
      scene: textScene,
    });
    for (let i = 0; i < 100; i++) {
      if (h.root.querySelector('[data-layer-objects="ready"]')) break;
      await h.act(() => new Promise((r) => setTimeout(r, 20)));
    }
    await h.settle();
    const from = h.mark();
    await h.act(async () => {
      for (const [i, text] of [..."typed"].entries())
        await h.client.mutate(
          {
            op: "insertText",
            args: { storyId: h.scene.storyId, offset: i, text },
          },
          { typing: true },
        );
    });
    await h.act(() => new Promise((r) => setTimeout(r, 160)));
    await reread(h as never);
    expect(h.sent("requestSceneTree", from)).toHaveLength(1);
    expect(propertyReads(h, from)).toEqual([]);
  });

  test("a rename is read: the facts follow a mutation", async () => {
    const h = await mount();
    await ready(h);
    const from = h.mark();
    await h.act(() =>
      apply(h.client, {
        op: "setElementProperty",
        args: {
          elementId: h.scene.oval,
          path: "itemName",
          value: { type: "text", value: "Masthead" },
        },
      } as Mutation),
    );
    await reread(h);
    expect(propertyReads(h, from)).toContain(elementKey(h.scene.oval));
  });
});
