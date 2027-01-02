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

// Direct Layout CB-2c, studies 09.04, 09.05 and 10.01 (editor ADR 1255):
// what the Page and Artboard tools show before a page changes, the target
// and the readouts they hand the bar, over the fake editor and the
// gesture DSL. Snap to boards, a tool option, is held in
// test/tool-options.test.ts; the model-level claims are
// apps/canvas/test/tools/page-artboard-tools.dom.test.tsx, the bar's
// controls apps/canvas/test/control-bar/page-tool-bars.dom.test.tsx.

import { describe, expect, it } from "bun:test";

import type { ElementGeometryItem } from "@paged-media/client";
import type { ToolSettings } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { ARTBOARD_LABEL } from "@paged-media/helpers";
import { artboardSelectionOf } from "../src/artboards/selection";
import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import {
  ARTBOARD_TOOL_ID,
  createArtboardHandler,
} from "../src/handlers/artboard-tool";
import { createPageHandler, PAGE_TOOL_ID } from "../src/handlers/page-tool";
import {
  pagePresetOf,
  pageToolOf,
  presetSize,
  resizePageMutation,
} from "../src/pages/page-tool-state";
import { TOOL_OPTION_DEFAULTS } from "../src/tool-option-defaults";
import { harness } from "./support";

type Shape = Record<string, unknown>;
type Fake = ReturnType<typeof harness>["fake"];

/** The fake editor's tool-options store, as the tools reach it. */
const settingsOf = (fake: Fake) =>
  (
    fake.shell as unknown as {
      toolSettings: { get(toolId: string): ToolSettings };
    }
  ).toolSettings;

/** The shapes the handler shows now (a list, or none). */
const shapes = (fake: Fake): Shape[] => {
  const p = fake.currentPreview();
  if (p === null) return [];
  return (Array.isArray(p) ? p : [p]) as Shape[];
};
const texts = (fake: Fake) =>
  shapes(fake)
    .filter((s) => s.kind === "text")
    .map((s) => s.text);

// ── Page tool ─────────────────────────────────────────────────────────

/** Two Letter pages stacked with the canvas's 24 pt gap; page 2 has its
 *  own folio and bounds that do not start at the origin. */
const PAGES = [
  { id: "page-1", origin: [0, 0] as const, size: [612, 792] as const },
  { id: "page-2", origin: [0, 816] as const, size: [612, 792] as const },
];
const PAGE_SUMMARIES = [
  {
    selfId: "page-1",
    index: 1,
    name: "1",
    sizePt: [612, 792],
    canvasOriginPt: [0, 0],
    boundsPt: [0, 0, 792, 612],
  },
  {
    selfId: "page-2",
    index: 2,
    name: "iv",
    sizePt: [612, 792],
    canvasOriginPt: [0, 816],
    boundsPt: [0, 612, 792, 1224],
  },
];

function pages(options: Parameters<typeof harness>[0] = {}) {
  return harness({
    pages: PAGES,
    collections: { pages: PAGE_SUMMARIES },
    ...options,
  });
}

describe("Page tool: the page it acts on, before anything changes", () => {
  it("taken up over a selection, it identifies the selection's page: the target, the bar's readout and the page highlighted with its folio and size @level:gesture", async () => {
    covers("tool:paged.tool.page");
    const id = { kind: "rectangle", id: "u1" };
    const { fake, g } = pages({
      selection: [id as never],
      geometry: () =>
        ({
          id,
          pageId: "page-2",
          bounds: [10, 10, 20, 20],
        }) as unknown as ElementGeometryItem,
    });
    await g.tool(createPageHandler).settle();
    expect(pageToolOf(fake.shell.client).get().target).toBe("page-2");
    expect(settingsOf(fake).get(PAGE_TOOL_ID).page).toBe("iv of 2");
    expect(shapes(fake)[0]).toEqual({
      pageId: "page-2",
      rect: [0, 0, 792, 612],
    });
    expect(texts(fake)).toEqual(["Page iv · 612 × 792 pt"]);
    expect(fake.mutations()).toEqual([]);
  });

  it("without a selection, the page in view (the first, with no viewport known) @level:gesture", async () => {
    const { fake, g } = pages();
    await g.tool(createPageHandler).settle();
    expect(pageToolOf(fake.shell.client).get().target).toBe("page-1");
    expect(settingsOf(fake).get(PAGE_TOOL_ID).page).toBe("1 of 2");
  });

  it("hovering highlights the physical page under the pointer; Alt adds the insertion edge after it; nothing is written @level:gesture", async () => {
    const { fake, g } = pages();
    await g.tool(createPageHandler).settle().hover([100, 900]).settle();
    expect(shapes(fake)[0]).toEqual({
      pageId: "page-2",
      rect: [0, 0, 792, 612],
    });
    expect(texts(fake)).toEqual(["Page iv · 612 × 792 pt"]);
    await g.hover([110, 900], { mods: ["alt"] }).settle();
    // The edge in the gap under page 2, the width of the page.
    expect(shapes(fake)).toContainEqual({
      pageId: "page-2",
      points: [
        [0, 804],
        [612, 804],
      ],
    });
    expect(texts(fake)).toEqual(["Page iv · 612 × 792 pt", "Insert after iv"]);
    // Alt let go: the edge goes.
    await g.hover([120, 900]).settle();
    expect(texts(fake)).toEqual(["Page iv · 612 × 792 pt"]);
    expect(fake.mutations()).toEqual([]);
  });

  it("while the bar edits the target, the target stays highlighted wherever the pointer was @level:gesture", async () => {
    const { fake, g } = pages();
    await g.tool(createPageHandler).settle().click([100, 900]).settle();
    const store = pageToolOf(fake.shell.client);
    expect(store.get().target).toBe("page-2");
    await g.hover([100, 100]).settle();
    expect(shapes(fake)[0]).toMatchObject({ pageId: "page-1" });
    store.set({ editing: true });
    expect(shapes(fake)[0]).toEqual({
      pageId: "page-2",
      rect: [0, 0, 792, 612],
    });
    store.set({ editing: false });
    expect(fake.mutations()).toEqual([]);
  });

  it("a drag resizes from the page's own top-left: bounds that do not start at 0, 0 keep their origin @level:gesture", async () => {
    const { fake, g } = pages();
    await g
      .tool(createPageHandler)
      .settle()
      .drag({ from: [612, 1608], to: [400, 1416] })
      .settle();
    expect(fake.mutations()).toEqual([
      {
        op: "resizePage",
        args: { pageId: "page-2", bounds: [0, 612, 600, 1012] },
      },
    ]);
    expect(pageToolOf(fake.shell.client).get().target).toBe("page-2");
  });

  it("the bar's readout is a readout: the Page tool has no option a user sets", () => {
    const spec = BUILT_IN_TOOLS.find((t) => t.id === PAGE_TOOL_ID)!.options!;
    expect(spec.toolId).toBe(PAGE_TOOL_ID);
    expect(spec.fields.map((f) => [f.key, f.readout === true])).toEqual([
      ["page", true],
    ]);
  });

  it("presets: A4 in either orientation; a preset keeps the page's orientation; a resize keeps the top-left", () => {
    expect(pagePresetOf(595.28, 841.89)).toBe("a4");
    expect(pagePresetOf(841.89, 595.28)).toBe("a4");
    expect(pagePresetOf(600, 800)).toBeNull();
    expect(presetSize("letter", 800, 600)).toEqual([792, 612]);
    expect(
      resizePageMutation(
        { selfId: "p", sizePt: [10, 10], boundsPt: [5, 7, 15, 17] },
        595.28,
        841.89,
      ).args.bounds,
    ).toEqual([5, 7, 846.89, 602.28]);
  });
});

// ── Artboard tool ─────────────────────────────────────────────────────

const BOARDS = [
  { id: "page-1", origin: [0, 0] as const, size: [612, 792] as const },
  { id: "page-2", origin: [700, 0] as const, size: [400, 300] as const },
];
const BOARD_SUMMARIES = [
  {
    selfId: "page-1",
    index: 1,
    sizePt: [612, 792],
    canvasOriginPt: [0, 0],
    canvasPlaced: false,
    boundsPt: [0, 0, 792, 612],
    pluginMetadata: [],
  },
  {
    selfId: "page-2",
    index: 2,
    sizePt: [400, 300],
    canvasOriginPt: [700, 0],
    canvasPlaced: true,
    boundsPt: [0, 0, 300, 400],
    pluginMetadata: [
      {
        key: ARTBOARD_LABEL,
        value: JSON.stringify({ v: 1, data: { name: "Banner" } }),
      },
    ],
  },
];

function boards(options: Parameters<typeof harness>[0] = {}) {
  return harness({
    pages: BOARDS,
    collections: { pages: BOARD_SUMMARIES },
    ...options,
  });
}

describe("Artboard tool: move or resize, shown before the press", () => {
  it("over a handle of the selected board: that handle and the edges it moves, Resize, a resize cursor; over a board: its outline, Move, the move cursor @level:gesture", async () => {
    covers("tool:paged.tool.artboard");
    const { fake, g } = boards();
    await g.tool(createArtboardHandler).settle().click([800, 100]).settle();
    // The bottom-right handle of the Banner board (700 + 400, 0 + 300).
    await g.hover([1100, 300]).settle();
    expect(shapes(fake)).toContainEqual(
      expect.objectContaining({
        kind: "handle",
        pageId: "page-2",
        x: 400,
        y: 300,
        active: true,
      }),
    );
    expect(shapes(fake)).toContainEqual({
      pageId: "page-2",
      points: [
        [400, 0],
        [400, 300],
      ],
    });
    expect(shapes(fake)).toContainEqual({
      pageId: "page-2",
      points: [
        [0, 300],
        [400, 300],
      ],
    });
    expect(texts(fake)).toContain("Resize");
    expect(await g.cursorAt([1100, 300])).toEqual({
      kind: "css",
      token: "nwse-resize",
    });
    // Over the middle of the other board: moving it.
    await g.hover([300, 400]).settle();
    expect(shapes(fake)).toContainEqual({
      pageId: "page-1",
      rect: [0, 0, 792, 612],
    });
    expect(texts(fake)).toContain("Move");
    expect(texts(fake)).not.toContain("Resize");
    expect(await g.cursorAt([300, 400])).toEqual({
      kind: "css",
      token: "move",
    });
    expect(fake.mutations()).toEqual([]);
  });

  it("an Alt-drag shows the new board dashed where it would land, the original outlined in place; Escape takes it away and writes nothing @level:gesture", async () => {
    const { fake, g } = boards();
    await g
      .tool(createArtboardHandler)
      .settle()
      .drag({
        from: [800, 100],
        to: [800, 550],
        mods: ["alt"],
        release: false,
      })
      .settle();
    const now = shapes(fake);
    expect(now[0]).toEqual({ pageId: "page-2", rect: [0, 0, 300, 400] });
    expect(now[1]).toMatchObject({
      pageId: "page-2",
      close: true,
      dashed: true,
    });
    expect(
      (now[1]!.anchors as Array<{ anchor: number[] }>).map((a) => a.anchor),
    ).toEqual([
      [0, 450],
      [400, 450],
      [400, 750],
      [0, 750],
    ]);
    expect(texts(fake)).toEqual(["New board"]);
    await g.cancel().up([800, 550]).settle();
    expect(fake.mutations()).toEqual([]);
    expect(texts(fake)).not.toContain("New board");
  });

  it("the bar's Board readout names the selected board: its own name, else the default one", async () => {
    const { fake, g } = boards();
    await g.tool(createArtboardHandler).settle().click([800, 100]).settle();
    expect(settingsOf(fake).get(ARTBOARD_TOOL_ID).board).toBe("Banner");
    artboardSelectionOf(fake.shell.client).set("page-1");
    expect(settingsOf(fake).get(ARTBOARD_TOOL_ID).board).toBe("Artboard 1");
    artboardSelectionOf(fake.shell.client).set(null);
    expect(settingsOf(fake).get(ARTBOARD_TOOL_ID).board).toBe("—");
  });

  it("the artboard selected in one document is none in the next, whose ids are the same", () => {
    const client = { openDocument: "first" };
    const selection = artboardSelectionOf(client);
    selection.set("p3");
    expect(selection.get()).toBe("p3");
    client.openDocument = "second";
    expect(selection.get()).toBeNull();
    let heard = 0;
    selection.subscribe(() => (heard += 1));
    selection.set("p3");
    expect([selection.get(), heard]).toEqual(["p3", 1]);
  });

  it("the options: the Board readout and Snap to boards, on by default", () => {
    const spec = BUILT_IN_TOOLS.find(
      (t) => t.id === ARTBOARD_TOOL_ID,
    )!.options!;
    expect(spec.fields.map((f) => [f.key, f.kind, f.readout === true])).toEqual(
      [
        ["board", "select", true],
        ["snap", "toggle", false],
      ],
    );
    expect(TOOL_OPTION_DEFAULTS[ARTBOARD_TOOL_ID]).toEqual({ snap: true });
  });
});
