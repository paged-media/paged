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

// The two schema consumer proofs (devOnly): panels declared as a
// PanelSchema and rendered through the host's SchemaPanelRenderer inside
// the app's catalog registry, as main.tsx's HostSchemaPanelRenderer does
// for every bundle schema panel. Each registers its demo commands while
// mounted; the tests drive them through the rendered list and through the
// registry.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import {
  DEMO_APPLY_STROKE_COMMAND,
  SchemaListDemoPanel,
} from "../../src/panels/dev/schema-list-demo-panel";
import {
  DEMO_MOVE_LAYER_COMMAND,
  DEMO_RENAME_LAYER_COMMAND,
  SchemaTreeDemoPanel,
} from "../../src/panels/dev/schema-tree-demo-panel";
import { SwatchesPanel } from "../../src/panels/color/swatches-panel";
import { apply, richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const listMount = () =>
  mountPanel(SchemaListDemoPanel, {
    id: "paged.schema-list-demo",
    scene: richScene,
  });

const rowsOf = (scope: Element) =>
  [...scope.querySelectorAll<HTMLElement>("[data-list-row]")].map((r) =>
    r.getAttribute("data-list-row"),
  );

describe("Swatch list (schema), paged.schema-list-demo", () => {
  test("one row per swatch of the document, Fill needs a selection", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await listMount();
    const swatches = (await h.client.collection("swatches")) as Array<{
      selfId: string;
    }>;
    expect(rowsOf(h.root)).toEqual(swatches.map((s) => s.selfId));
    const fill = h.view.getByRole("button", {
      name: "Fill: Red",
    }) as HTMLButtonElement;
    expect(fill.disabled).toBe(true);
    await h.select([h.scene.rect]);
    expect(fill.disabled).toBe(false);
  });

  test("selecting a row publishes the selection binding (the readout shows)", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await listMount();
    // (The panel's local bindings are module state, so a row selected by
    // an earlier test in this process can still be published here; the
    // assertion is that a click publishes one.)
    await h.click(
      h.root.querySelector(
        `[data-list-row="${h.scene.red}"] [data-list-row-select]`,
      )!,
    );
    expect(h.root.textContent).toContain("swatch row selected");
  });

  test("Fill applies the row's swatch to the selection (an applyEntity write)", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await listMount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.click(h.view.getByRole("button", { name: "Fill: Red" }));
    const address = `rectangle:${String(h.scene.rect.id)}`;
    expect(h.mutations(from)).toEqual([
      {
        op: "setElementProperty",
        args: {
          elementId: h.scene.rect,
          path: "frameFillColor",
          value: { type: "colorRef", value: h.scene.red },
        },
      },
    ] as never);
    expect(await h.get(address, "frameFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
  });

  test("Stroke runs the panel's command with the row id, which strokes the selection", async () => {
    covers(
      "panel:paged.schema-list-demo",
      "command:paged.demo.applySwatchStroke",
    );
    const h = await listMount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.click(h.view.getByRole("button", { name: "Stroke: Spot" }));
    expect(h.invoked(DEMO_APPLY_STROKE_COMMAND)).toEqual([
      { id: DEMO_APPLY_STROKE_COMMAND, payload: h.scene.spot },
    ]);
    expect(h.mutations(from)).toEqual([
      {
        op: "setElementProperty",
        args: {
          elementId: h.scene.rect,
          path: "frameStrokeColor",
          value: { type: "colorRef", value: h.scene.spot },
        },
      },
    ] as never);
    expect((await h.props(h.scene.rect)).frameStrokeColor).toEqual({
      type: "colorRef",
      value: h.scene.spot,
    });
  });

  test("the command through the registry does the same, and refuses a payload that is not an id", async () => {
    covers(
      "command:paged.demo.applySwatchStroke",
      "panel:paged.schema-list-demo",
    );
    const h = await listMount();
    await h.select([h.scene.oval]);
    let from = h.mark();
    await h.act(() =>
      h.registries.commands.invoke(DEMO_APPLY_STROKE_COMMAND, h.scene.red),
    );
    expect(h.mutations(from)).toHaveLength(1);
    expect((await h.props(h.scene.oval)).frameStrokeColor).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    from = h.mark();
    await h.act(() =>
      h.registries.commands.invoke(DEMO_APPLY_STROKE_COMMAND, 42),
    );
    expect(h.mutations(from)).toEqual([]);
  });

  // Every panel write over a multi-selection is one batch (one undo step),
  // the demo command's too.
  test("PN-356: Stroke over two frames is one batch, one undo step", async () => {
    covers(
      "panel:paged.schema-list-demo",
      "command:paged.demo.applySwatchStroke",
    );
    const h = await listMount();
    await h.select([h.scene.rect, h.scene.groupA]);
    const from = h.mark();
    await h.click(h.view.getByRole("button", { name: "Stroke: Red" }));
    expect(h.mutations(from)).toHaveLength(1);
  });
});

const treeMount = () =>
  mountPanel(SchemaTreeDemoPanel, {
    id: "paged.schema-tree-demo",
    scene: async (ctx) => {
      const scene = await richScene(ctx);
      await apply(ctx.client, {
        op: "layerInsert",
        args: { position: 1, name: "Second" },
      } as never);
      return scene;
    },
  });

const section = (h: H, title: string) =>
  h.root.querySelector<HTMLElement>(`[data-schema-section="${title}"]`)!;

/** An HTML5 drag of one row onto another, as the list leaf handles it. */
function drag(from: Element, to: Element) {
  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (k: string, v: string) => data.set(k, v),
    getData: (k: string) => data.get(k) ?? "",
    effectAllowed: "move",
    dropEffect: "move",
  };
  fireEvent.dragStart(from, { dataTransfer });
  fireEvent.dragOver(to, { dataTransfer });
  fireEvent.drop(to, { dataTransfer });
  fireEvent.dragEnd(from, { dataTransfer });
}

describe("Structure (schema tree), paged.schema-tree-demo", () => {
  test("the structure tree mirrors the engine's scene tree, nested", async () => {
    covers("panel:paged.schema-tree-demo");
    const h = await treeMount();
    const rows = rowsOf(section(h, "Structure"));
    expect(rows).toContain(String(h.scene.rect.id));
    const group = section(h, "Structure").querySelector(
      `[data-list-row="${String(h.scene.group.id)}"]`,
    )!;
    const child = section(h, "Structure").querySelector(
      `[data-list-row="${String(h.scene.groupA.id)}"]`,
    )!;
    expect(Number(child.getAttribute("data-list-depth"))).toBe(
      Number(group.getAttribute("data-list-depth")) + 1,
    );
  });

  test("a twisty collapses a node's children, and the collapsed list starts closed", async () => {
    covers("panel:paged.schema-tree-demo");
    const h = await treeMount();
    const structure = section(h, "Structure");
    const groupId = String(h.scene.group.id);
    expect(rowsOf(structure)).toContain(String(h.scene.groupA.id));
    await h.click(structure.querySelector(`[data-list-twisty="${groupId}"]`)!);
    expect(rowsOf(structure)).not.toContain(String(h.scene.groupA.id));
    expect(rowsOf(section(h, "Collapsed"))).not.toContain(
      String(h.scene.rect.id),
    );
  });

  test("dragging a frame onto another reorders it in the engine", async () => {
    covers("panel:paged.schema-tree-demo");
    const h = await treeMount();
    const structure = section(h, "Structure");
    const row = (id: unknown) =>
      structure.querySelector(`[data-list-row="${String(id)}"]`)!;
    const from = h.mark();
    await h.act(() => drag(row(h.scene.rect.id), row(h.scene.oval.id)));
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { elementId: unknown };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0].op).toBe("reorderElement");
    expect(sent[0].args.elementId).toEqual(h.scene.rect);
  });

  test("a layer renamed in place runs the rename command, which renames the layer", async () => {
    covers("panel:paged.schema-tree-demo", "command:paged.demo.renameLayer");
    const h = await treeMount();
    const layers = section(h, "Layers");
    await h.user.dblClick(
      layers.querySelector(
        `[data-list-row="${h.scene.layer}"] [data-list-row-select]`,
      )!,
    );
    const input = layers.querySelector<HTMLInputElement>("[data-list-rename]")!;
    await h.user.clear(input);
    const from = h.mark();
    await h.user.type(input, "Art{Enter}");
    await h.settle();
    expect(h.invoked(DEMO_RENAME_LAYER_COMMAND).map((i) => i.payload)).toEqual([
      { id: h.scene.layer, name: "Art" },
    ]);
    expect(h.mutations(from)).toEqual([
      { op: "layerSetName", args: { layerId: h.scene.layer, name: "Art" } },
    ] as never);
    const names = (
      (await h.client.collection("layers")) as Array<{
        selfId: string;
        name: string;
      }>
    ).find((l) => l.selfId === h.scene.layer)?.name;
    expect(names).toBe("Art");
  });

  test("dragging a layer runs the move command, which moves the layer", async () => {
    covers("panel:paged.schema-tree-demo", "command:paged.demo.moveLayer");
    const h = await treeMount();
    const layers = section(h, "Layers");
    const ids = rowsOf(layers);
    // The blank document's Layer 1, the scene's layer and "Second".
    expect(ids).toHaveLength(3);
    const before = ids;
    const from = h.mark();
    await h.act(() =>
      drag(
        layers.querySelector(`[data-list-row="${ids[0]}"]`)!,
        layers.querySelector(`[data-list-row="${ids[1]}"]`)!,
      ),
    );
    expect(h.invoked(DEMO_MOVE_LAYER_COMMAND)).toHaveLength(1);
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { layerId: string };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0].op).toBe("layerMove");
    expect(sent[0].args.layerId).toBe(before[0]);
    expect(rowsOf(section(h, "Layers"))).toEqual([
      before[1],
      before[0],
      before[2],
    ]);
  });

  // The inline rename opens only on a double-click; a keyboard user has
  // no way to start it.
  test("PN-357: a layer's inline rename can be started from the keyboard", async () => {
    covers("panel:paged.schema-tree-demo");
    const h = await treeMount();
    const layers = section(h, "Layers");
    const select = layers.querySelector<HTMLElement>(
      `[data-list-row="${h.scene.layer}"] [data-list-row-select]`,
    )!;
    select.focus();
    await h.user.keyboard("{F2}");
    await h.settle();
    if (!layers.querySelector("[data-list-rename]")) {
      await h.user.keyboard("{Enter}");
      await h.settle();
    }
    expect(layers.querySelector("[data-list-rename]")).not.toBeNull();
  });
});

// DL-23.04 (ADR 1248) — the schema list moves a row by keyboard: Alt+Arrow
// proposes the position with its insertion line, Enter runs the same move
// command a drag runs, the new position is said once, and the focus stays
// on the moved layer through the move and its undo.
describe("DL-23.04, the schema tree's keyboard move", () => {
  const layered = () =>
    mountPanel(SchemaTreeDemoPanel, {
      id: "paged.schema-tree-demo",
      scene: async ({ client }) => {
        for (const [position, name] of [
          [0, "Text"],
          [1, "Artwork"],
          [2, "Guides"],
        ] as const)
          await apply(client, {
            op: "layerInsert",
            args: { position, name },
          } as never);
        const layers = (await client.collection("layers")) as Array<{
          selfId: string;
          name: string;
        }>;
        const id = (name: string) =>
          layers.find((l) => l.name === name)!.selfId;
        // Only these three: the blank document's own layer goes.
        await apply(client, {
          op: "layerRemove",
          args: { layerId: id("Layer 1") },
        } as never);
        return {
          text: id("Text"),
          artwork: id("Artwork"),
          guides: id("Guides"),
        };
      },
    });

  const modelOrder = async (h: {
    client: { collection(c: "layers"): Promise<unknown> };
  }) =>
    ((await h.client.collection("layers")) as Array<{ selfId: string }>).map(
      (l) => l.selfId,
    );

  test("DL-23.04 — Artwork moves before Text by keyboard: one announcement, the model's order is the list's, and undo keeps the focus on Artwork", async () => {
    covers("panel:paged.schema-tree-demo", "command:paged.demo.moveLayer");
    const h = await layered();
    const { text, artwork, guides } = h.scene;
    const layers = () =>
      h.root.querySelector<HTMLElement>('[data-schema-section="Layers"]')!;
    const rowButton = (id: string) =>
      layers().querySelector<HTMLElement>(
        `[data-list-row="${id}"] [data-list-row-select]`,
      )!;
    expect(rowsOf(layers())).toEqual([text, artwork, guides]);
    // The list's search is there ("Find a layer or object").
    expect(
      layers().querySelector("[data-list-search]")?.getAttribute("placeholder"),
    ).toBe("Find a layer or object");

    // The keyboard reaches Artwork: one tab stop, the arrows move it.
    rowButton(text).focus();
    await h.user.keyboard("{ArrowDown}");
    expect(h.root.ownerDocument.activeElement).toBe(rowButton(artwork));
    expect(rowButton(artwork).tabIndex).toBe(0);
    expect(rowButton(text).tabIndex).toBe(-1);

    // Alt+ArrowUp proposes the move; nothing is written yet.
    const from = h.mark();
    await h.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await h.settle();
    const proposal = layers().querySelector<HTMLElement>(
      `[data-list-proposal="${artwork}"]`,
    )!;
    expect(proposal).not.toBeNull();
    expect(proposal.textContent).toContain("Proposed position");
    expect(
      proposal.querySelector("[data-list-proposal-place]")?.textContent,
    ).toBe("Before Text · Move Artwork from 2 to 1 of 3");
    expect(proposal.textContent).toContain(
      "Enter confirms the move. Escape restores the original order.",
    );
    // The insertion line sits above Text; Artwork is the row moving.
    expect(
      layers()
        .querySelector(`[data-list-row="${text}"]`)
        ?.getAttribute("data-insert"),
    ).toBe("before");
    expect(
      layers()
        .querySelector(`[data-list-row="${artwork}"]`)
        ?.getAttribute("data-moving"),
    ).toBe("true");
    expect(h.mutations(from)).toEqual([]);

    // Escape restores: no proposal, no write, the order as it was.
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(layers().querySelector("[data-list-proposal]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(rowsOf(layers())).toEqual([text, artwork, guides]);

    // Propose again and confirm with Enter: the move command runs once.
    await h.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await h.user.keyboard("{Enter}");
    await h.settle();
    await h.settle();
    expect(h.invoked(DEMO_MOVE_LAYER_COMMAND)).toHaveLength(1);
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { layerId: string; newIndex: number };
    }>;
    expect(sent).toEqual([
      { op: "layerMove", args: { layerId: artwork, newIndex: 0 } },
    ]);
    // The model's order is the list's order.
    expect(await modelOrder(h)).toEqual([artwork, text, guides]);
    expect(rowsOf(layers())).toEqual([artwork, text, guides]);
    // One announcement, of the committed position.
    const announce = layers().querySelector<HTMLElement>(
      "[data-list-announce]",
    )!;
    expect(announce.getAttribute("role")).toBe("status");
    expect(announce.getAttribute("data-list-announce")).toBe("1");
    expect(announce.textContent).toBe("Artwork moved to position 1 of 3");
    expect(layers().querySelector("[data-list-proposal]")).toBeNull();
    // The focus is on Artwork.
    expect(h.root.ownerDocument.activeElement).toBe(rowButton(artwork));

    // Undo: the order comes back, the focus stays on Artwork, and nothing
    // more is announced.
    await h.act(() => h.client.undo());
    await h.settle();
    await h.settle();
    expect(await modelOrder(h)).toEqual([text, artwork, guides]);
    expect(rowsOf(layers())).toEqual([text, artwork, guides]);
    expect(h.root.ownerDocument.activeElement).toBe(rowButton(artwork));
    expect(announce.getAttribute("data-list-announce")).toBe("1");
  });
});

// DL-23.03 (ADR 1248) — the schema swatch list names its target and
// applies by keyboard, like the production Swatches panel: the same scene
// in both, Fold red chosen with the keyboard, the same properties change
// (both strokes, never a fill), and one undo restores both strokes.
describe("DL-23.03, the schema swatch list by keyboard against Swatches", () => {
  type FoldScene = RichScene & { foldRed: string };
  const foldScene = async (
    ctx: Parameters<typeof richScene>[0],
  ): Promise<FoldScene> => {
    const scene = await richScene(ctx);
    const m = (x: unknown) => apply(ctx.client, x as never);
    await m({
      op: "createSwatch",
      args: {
        spec: {
          name: "Fold red",
          space: "CMYK",
          value: [0, 90, 85, 5],
          model: "Process",
        },
      },
    });
    const swatches = (await ctx.client.collection("swatches")) as Array<{
      selfId: string;
      name?: string | null;
    }>;
    const foldRed = swatches.find((s) => s.name === "Fold red")!.selfId;
    // Two different strokes, two distinct fills.
    const set = (el: unknown, path: string, value: string) =>
      m({
        op: "setElementProperty",
        args: { elementId: el, path, value: { type: "colorRef", value } },
      });
    await set(scene.rect, "frameStrokeColor", "Color/Black");
    await set(scene.oval, "frameStrokeColor", scene.red);
    await set(scene.rect, "frameFillColor", "Color/Paper");
    await set(scene.oval, "frameFillColor", scene.spot);
    return { ...scene, foldRed };
  };

  type FH = PanelHarness<FoldScene>;
  const PATHS = ["frameStrokeColor", "frameFillColor"] as const;
  const snapshot = async (h: FH) => {
    const out: Record<string, unknown> = {};
    for (const [name, el] of [
      ["rect", h.scene.rect],
      ["oval", h.scene.oval],
    ] as const)
      for (const path of PATHS)
        out[`${name}.${path}`] = await h.get(
          `${el.kind}:${String(el.id)}`,
          path,
        );
    return out;
  };
  const changed = (
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) =>
    Object.fromEntries(
      Object.keys(after)
        .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((k) => [k, after[k]]),
    );
  const focused = (h: FH) => h.root.ownerDocument.activeElement;

  test("DL-23.03 — Fold red by keyboard: the schema demo and Swatches change the same two strokes, no fill, and one undo restores both", async () => {
    covers(
      "panel:paged.schema-list-demo",
      "panel:paged.swatches",
      "command:paged.demo.applySwatchStroke",
    );
    // ---- the schema demo
    const demo = await mountPanel(SchemaListDemoPanel, {
      id: "paged.schema-list-demo",
      scene: foldScene,
    });
    await demo.select([demo.scene.rect, demo.scene.oval]);
    // The target is named first, Stroke by default; Enter's action is the
    // target's (the list's primary action).
    const target = demo.root.querySelector<HTMLElement>("[data-demo-target]")!;
    expect(target.getAttribute("data-demo-target")).toBe("stroke");
    expect(
      demo.root
        .querySelector('[data-demo-target-option="stroke"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    const list = demo.root.querySelector<HTMLElement>(
      '[data-schema-section="Swatches"]',
    )!;
    const strokeButton = list.querySelector(
      `[data-list-row="${demo.scene.foldRed}"] [data-list-action]:last-of-type`,
    );
    expect(strokeButton?.getAttribute("data-primary")).toBe("true");
    expect(
      list.querySelector("[data-list-search]")?.getAttribute("placeholder"),
    ).toBe("Find a test swatch");

    const before = await snapshot(demo);
    // Keyboard only: the list's tab stop, then the arrows to Fold red.
    const stop = list.querySelector<HTMLElement>(
      '[data-list-row-select][tabindex="0"]',
    )!;
    stop.focus();
    for (let i = 0; i < 40; i++) {
      const row = (focused(demo) as HTMLElement | null)?.closest(
        "[data-list-row]",
      );
      if (row?.getAttribute("data-list-row") === demo.scene.foldRed) break;
      await demo.user.keyboard("{ArrowDown}");
    }
    expect(
      (focused(demo) as HTMLElement)
        .closest("[data-list-row]")
        ?.getAttribute("data-list-row"),
    ).toBe(demo.scene.foldRed);
    let from = demo.mark();
    await demo.user.keyboard("{Enter}");
    await demo.settle();
    await demo.settle();
    expect(
      demo.invoked(DEMO_APPLY_STROKE_COMMAND).map((i) => i.payload),
    ).toEqual([demo.scene.foldRed]);
    const demoSent = demo.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: unknown[] };
    }>;
    expect(demoSent.map((m) => m.op)).toEqual(["batch"]);
    expect(demoSent[0].args.ops).toHaveLength(2);
    const demoChanged = changed(before, await snapshot(demo));
    // One undo restores both strokes.
    from = demo.mark();
    await demo.act(() => demo.client.undo());
    await demo.settle();
    expect(await snapshot(demo)).toEqual(before);
    unmountAll();

    // ---- the production Swatches panel
    const prod = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      scene: foldScene,
    });
    await prod.select([prod.scene.rect, prod.scene.oval]);
    const prodBefore = await snapshot(prod);
    expect(prodBefore).toEqual(before);
    // The destination: Stroke (the panel's own switch, pressed from the
    // keyboard).
    const stroke = prod.root.querySelector<HTMLElement>(
      '[data-color-destination="stroke"]',
    )!;
    stroke.focus();
    await prod.user.keyboard("{Enter}");
    await prod.settle();
    const option = prod.root.querySelector<HTMLElement>(
      '[data-chooser-option][tabindex="0"]',
    )!;
    option.focus();
    for (let i = 0; i < 40; i++) {
      const at = (focused(prod) as HTMLElement | null)?.getAttribute(
        "data-chooser-option",
      );
      if (at === prod.scene.foldRed) break;
      await prod.user.keyboard("{ArrowDown}");
    }
    expect(
      (focused(prod) as HTMLElement).getAttribute("data-chooser-option"),
    ).toBe(prod.scene.foldRed);
    from = prod.mark();
    await prod.user.keyboard("{Enter}");
    await prod.settle();
    await prod.settle();
    const prodSent = prod.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: unknown[] };
    }>;
    expect(prodSent.map((m) => m.op)).toEqual(["batch"]);
    expect(prodSent[0].args.ops).toHaveLength(2);
    const prodChanged = changed(prodBefore, await snapshot(prod));

    // The same properties changed in both: the two strokes, to Fold red;
    // both fills kept their colours.
    const fold = { type: "colorRef", value: prod.scene.foldRed };
    expect(prodChanged).toEqual({
      "rect.frameStrokeColor": fold,
      "oval.frameStrokeColor": fold,
    });
    expect(demoChanged).toEqual(prodChanged);
    await prod.act(() => prod.client.undo());
    await prod.settle();
    expect(await snapshot(prod)).toEqual(prodBefore);
  });
});
