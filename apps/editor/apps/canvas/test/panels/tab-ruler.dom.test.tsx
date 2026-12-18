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

// Tabs and ruler over the real engine (the brief's 17.14): the panel names
// the text column a paragraph is set in and puts a ruler above it on the
// canvas (`overlays/tab-ruler`), positions read in the document unit, the
// arrow keys move the selected stop, and a zoom moves the ruler on screen
// without changing a distance. The overlay is mounted with the page at the
// origin, so its page points are document points.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { act, useEffect, useSyncExternalStore } from "react";

import {
  createEditorScope,
  createValueStore,
  useDocument,
} from "@paged-media/shell";
import { useDocumentUnitStore } from "@paged-media/ui";
import type { ElementId, Mutation } from "@paged-media/client";

import { tabRulerContribution } from "../../src/overlays/tab-ruler";
import { tabRulerKey } from "../../src/panels/type/tab-ruler-state";
import { TabsPanel } from "../../src/panels/type/tabs-panel";
import { apply, newestStory, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

/** The unit the panel was mounted with, put back after each test. */
let restoreUnit: (() => void) | null = null;
afterEach(() => {
  restoreUnit?.();
  restoreUnit = null;
  unmountAll();
});

const MM = 72 / 25.4;
const zoom = createValueStore(1);

/** A two-column frame whose text runs on into its second column. */
interface ColumnScene {
  frame: ElementId;
  storyId: string;
  /** Content offset of the last paragraph (set in column two). */
  lastParagraph: number;
  /** The same as a story character offset (no paragraph breaks). */
  lastChar: number;
  /** Content offset of the first paragraph (column one). */
  firstParagraph: number;
}

// Twelve lines fill a column; eighteen end in the second.
const PARAGRAPHS = Array.from({ length: 18 }, (_, i) => `Paper ${i + 1}`);

const columnScene: SceneBuilder<ColumnScene> = async ({ client, handle }) => {
  // Lines are set only with a face to set them in.
  await client.registerFont(
    "Inter",
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  const reply = await apply(client, {
    op: "insertTextFrame",
    args: { pageId: handle.pageIds[0], bounds: [72, 72, 252, 432] },
  } as Mutation);
  const frame = reply.createdId!;
  const storyId = await newestStory(client);
  for (const [path, value] of [
    ["textFrameColumnCount", 2],
    ["textFrameColumnGutter", 12],
  ] as const)
    await apply(client, {
      op: "setElementProperty",
      args: { elementId: frame, path, value: { type: "length", value } },
    } as Mutation);
  const text = PARAGRAPHS.join("\n");
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  } as Mutation);
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: {
        kind: "storyRange",
        id: { story_id: storyId, start: 0, end: text.length },
      },
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  return {
    frame,
    storyId,
    firstParagraph: 0,
    lastParagraph: text.length - PARAGRAPHS[PARAGRAPHS.length - 1].length,
    lastChar: PARAGRAPHS.slice(0, -1).join("").length,
  };
};

/** The panel, and the canvas overlay at the zoom the test sets, in mm. */
function TabsAndRuler() {
  const units = useDocumentUnitStore();
  useEffect(() => {
    const before = units.get();
    restoreUnit = () => units.set(before);
    units.set("mm");
  }, [units]);
  const { handle } = useDocument();
  const scale = useSyncExternalStore(zoom.subscribe, zoom.get, zoom.get);
  const Render = tabRulerContribution.render;
  const pageRects = new Map(
    (handle?.pageIds ?? []).map((id) => [id, { x: 0, y: 0, w: 612, h: 792 }]),
  );
  return (
    <>
      <TabsPanel />
      <svg>
        <Render
          paged={null}
          camera={{ scale, tx: 0, ty: 0 }}
          pageRects={pageRects as never}
        />
      </svg>
    </>
  );
}

type H = PanelHarness<ColumnScene>;

async function until(h: H, ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

const q = (h: H, selector: string) =>
  h.root.querySelector<HTMLElement>(selector);
const ruler = (h: H) => q(h, "[data-tab-ruler]");
const position = (h: H, i: number) =>
  h.view.getByRole("spinbutton", {
    name: `stop ${i} position`,
  }) as HTMLInputElement;

/** A marker's distance from the ruler's origin, in pt. */
function measured(h: H, i: number): number {
  const origin = Number(ruler(h)!.getAttribute("data-origin"));
  const x = Number(
    q(h, `[data-tab-ruler-stop="${i}"]`)!.getAttribute("data-x"),
  );
  return x - origin;
}

async function modelStops(h: H) {
  const v = (await h.get(
    `storyRange:${h.scene.storyId}@${h.scene.lastChar}..${h.scene.lastChar}`,
    "paragraphTabStops",
  )) as { value: Array<{ position: number; alignment: string }> };
  return v.value;
}

async function inColumnTwo(): Promise<H> {
  zoom.set(1);
  const h = (await mountPanel(TabsAndRuler, {
    id: "paged.tabs",
    scene: columnScene,
  })) as H;
  await h.caret(h.scene.storyId, h.scene.lastParagraph);
  await until(h, () => ruler(h) !== null, "the ruler on the canvas");
  return h;
}

describe("Tabs and ruler (paged.tabs)", () => {
  test("DL-17.14 — a decimal stop at 35 mm in column two, moved one keyboard step, measures the same at 200%; one undo returns it to 35 mm", async () => {
    covers("panel:paged.tabs");
    const h = await inColumnTwo();
    // The panel names the column, and the ruler starts at its left edge.
    expect(q(h, "[data-tabs-origin]")!.getAttribute("data-tabs-origin")).toBe(
      "2/2",
    );
    expect(q(h, "[data-tabs-origin]")!.textContent).toBe("OriginColumn 2 of 2");
    expect(ruler(h)!.getAttribute("data-column")).toBe("2/2");
    const [geometry] = await h.client.elementGeometry([h.scene.frame]);
    const [, left, , right] = geometry.bounds;
    const tx = geometry.itemTransform?.[4] ?? 0;
    const columnWidth = (right - left - 12) / 2;
    expect(Number(ruler(h)!.getAttribute("data-origin"))).toBeCloseTo(
      tx + left + columnWidth + 12,
      3,
    );

    // Add a stop, make it decimal and type 35 (millimetres).
    await h.click(q(h, "[data-tab-add]")!);
    await h.choose(
      h.view.getByRole("combobox", { name: "stop 0 alignment" }),
      "CharacterAlign",
    );
    await h.typeInto(position(h, 0), "35");
    let stops = await modelStops(h);
    expect(stops).toHaveLength(1);
    expect(stops[0].alignment).toBe("CharacterAlign");
    expect(stops[0].position).toBeCloseTo(35 * MM, 3);
    expect(position(h, 0).value).toBe("35 mm");
    await until(
      h,
      () => q(h, '[data-tab-ruler-stop="0"]') !== null,
      "the marker",
    );
    expect(measured(h, 0)).toBeCloseTo(35 * MM, 3);

    // One keyboard step: one millimetre, one write.
    const row = q(h, '[data-tab-stop="0"]')!;
    expect(row.getAttribute("aria-selected")).toBe("true");
    await act(async () => row.focus());
    const from = h.mark();
    await h.user.keyboard("{ArrowRight}");
    await h.settle();
    expect(h.mutations(from)).toHaveLength(1);
    stops = await modelStops(h);
    expect(stops[0].position).toBeCloseTo(36 * MM, 3);
    await until(h, () => position(h, 0).value === "36 mm", "the field");
    expect(measured(h, 0)).toBeCloseTo(36 * MM, 3);
    expect(
      q(h, '[data-tab-ruler-stop="0"]')!.hasAttribute("data-selected"),
    ).toBe(true);

    // 200%: the ruler lands elsewhere on screen; the distance stays.
    const at100 = ruler(h)!.getAttribute("data-origin");
    await act(async () => zoom.set(2));
    await h.settle();
    expect(ruler(h)!.getAttribute("data-origin")).toBe(at100);
    expect(measured(h, 0)).toBeCloseTo(36 * MM, 3);
    expect(position(h, 0).value).toBe("36 mm");
    // The marker keeps its screen size: half as many points wide.
    const d = q(h, '[data-tab-ruler-stop="0"]')!.getAttribute("d")!;
    const xs = [...d.matchAll(/[ML] ([-\d.e]+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(5, 3);

    // One undo: back at 35 mm, in the model, the field and on the ruler.
    await h.act(() => h.client.undo());
    stops = await modelStops(h);
    expect(stops[0].position).toBeCloseTo(35 * MM, 3);
    await until(h, () => position(h, 0).value === "35 mm", "the undo");
    expect(measured(h, 0)).toBeCloseTo(35 * MM, 3);
  });

  test("a paragraph in the first column measures from that column; Shift+arrow moves ten steps", async () => {
    covers("panel:paged.tabs");
    zoom.set(1);
    const h = (await mountPanel(TabsAndRuler, {
      id: "paged.tabs",
      scene: columnScene,
    })) as H;
    await h.caret(h.scene.storyId, h.scene.firstParagraph);
    await until(h, () => ruler(h) !== null, "the ruler");
    expect(ruler(h)!.getAttribute("data-column")).toBe("1/2");
    await h.click(q(h, "[data-tab-add]")!);
    const row = q(h, '[data-tab-stop="0"]')!;
    await act(async () => row.focus());
    await h.user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await h.settle();
    const v = (await h.get(
      `storyRange:${h.scene.storyId}@0..0`,
      "paragraphTabStops",
    )) as { value: Array<{ position: number }> };
    expect(v.value[0].position).toBeCloseTo(36 + 10 * MM, 3);
    // Left of zero is no position: the arrow stops at the origin.
    for (let i = 0; i < 3; i++)
      await h.user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    await h.settle();
    const w = (await h.get(
      `storyRange:${h.scene.storyId}@0..0`,
      "paragraphTabStops",
    )) as { value: Array<{ position: number }> };
    expect(w.value[0].position).toBe(0);
  });

  test("the ruler leaves the canvas when turned off, and with the panel", async () => {
    covers("panel:paged.tabs");
    zoom.set(1);
    const scope = createEditorScope();
    const store = scope.get(tabRulerKey);
    const rulerShown = () => store.get() !== null;
    const h = (await mountPanel(TabsAndRuler, {
      id: "paged.tabs",
      scene: columnScene,
      scope,
    })) as H;
    expect(rulerShown()).toBe(false);
    await h.caret(h.scene.storyId, h.scene.lastParagraph);
    await until(h, () => ruler(h) !== null, "the ruler");
    expect(rulerShown()).toBe(true);
    const toggle = q(h, "[data-tabs-canvas-ruler]") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await h.click(toggle);
    await until(h, () => ruler(h) === null, "the ruler gone");
    expect(rulerShown()).toBe(false);
    await h.click(toggle);
    await until(h, () => ruler(h) !== null, "the ruler back");
    unmountAll();
    expect(rulerShown()).toBe(false);
  });

  test("no caret: no origin and no ruler", async () => {
    covers("panel:paged.tabs");
    zoom.set(1);
    const h = (await mountPanel(TabsAndRuler, {
      id: "paged.tabs",
      scene: columnScene,
    })) as H;
    await h.settle();
    expect(q(h, "[data-tabs-origin]")).toBeNull();
    expect(q(h, "[data-tabs-canvas-ruler]")).toBeNull();
    expect(ruler(h)).toBeNull();
  });
});
