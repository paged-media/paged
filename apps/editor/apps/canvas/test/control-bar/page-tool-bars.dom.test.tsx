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

// The Page and Artboard tools' bars (CB-2c, editor ADR 1255): the tool's
// readout beside the host's controls that read and write the document,
// over the real engine. The tool's handler is taken up on the mount's own
// editor handle, and its clicks are the events the canvas would hand it,
// so what the bar shows is what the tool identified.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import type { CanvasPointerEvent, GestureHandler } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { documentUnitStore, useRegistries } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import {
  artboardSelectionOf,
  BUILT_IN_TOOLS,
  pageToolOf,
} from "@paged-media/tools";
import {
  createArtboardHandler,
  createPageHandler,
} from "@paged-media/tools/handlers";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

const PAGE_TOOL = "paged.tool.page";
const ARTBOARD_TOOL = "paged.tool.artboard";

interface PageRow {
  selfId: string;
  name?: string;
  sizePt: [number, number];
  spreadId?: string;
  canvasOriginPt?: [number, number];
  appliedMaster?: string;
}

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  // Wide enough that no group of these tools goes to More.
  return <ControlBar width={2600} />;
}

async function mount() {
  localStorage.clear();
  const h = (await mountPanel(Bar, {
    id: "paged.test.pageToolBars",
    registries: (r) => {
      for (const t of BUILT_IN_TOOLS)
        if (t.id === PAGE_TOOL || t.id === ARTBOARD_TOOL) r.tools.register(t);
    },
  })) as PanelHarness;
  await act(async () => documentUnitStore(h.scope).set("pt"));
  return h;
}

const pagesOf = (h: PanelHarness) => h.client.collection<PageRow>("pages");

/** `count` pages in all (the blank document has one), laid out facing. */
async function facingPages(h: PanelHarness, count: number) {
  for (let i = 1; i < count; i++)
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    } as never);
  await h.mutate({ op: "setFacingPages", args: { facing: true } } as never);
  await h.settle();
  return pagesOf(h);
}

/** A press and release on a page, as the canvas hands it to the tool. */
const pointer = (
  pageId: string,
  at: [number, number],
  alt = false,
): CanvasPointerEvent =>
  ({
    pageId,
    pagePoint: at,
    docPoint: at,
    modifiers: { shift: false, alt, cmd: false, ctrl: false },
    maxDelta: 0,
    button: 0,
    target: null,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    pointerType: "mouse",
  }) as unknown as CanvasPointerEvent;

async function click(
  h: PanelHarness,
  tool: GestureHandler,
  pageId: string,
  alt = false,
) {
  await h.act(() => {
    tool.onPointerDown(pointer(pageId, [100, 100], alt));
    tool.onPointerUp(pointer(pageId, [100, 100], alt));
  });
  await h.settle();
}

/** Take `id` up: in hand (the bar's context) and its handler activated on
 *  the mount's editor. */
async function takeUp(
  h: PanelHarness,
  id: string,
  make: () => GestureHandler,
): Promise<GestureHandler> {
  await h.act(() => h.paged.tool.setBaseTool(id));
  const tool = make();
  await h.act(() => tool.onActivate(h.paged));
  await h.settle();
  return tool;
}

const bar = (h: PanelHarness) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const control = <T extends HTMLElement = HTMLElement>(
  h: PanelHarness,
  id: string,
) => bar(h).querySelector<T>(`[data-control-field="${id}"]`);
const input = (h: PanelHarness, id: string) =>
  bar(h).querySelector<HTMLInputElement>(`[data-control-field="${id}"] input`)!;
const readout = (h: PanelHarness, key: string) =>
  bar(h).querySelector(`[data-tool-option="${key}"]`)?.textContent ?? null;
const previewPages = (h: PanelHarness) => {
  const p = h.paged.overlaySignals.toolPreview;
  const list = (p === null ? [] : Array.isArray(p) ? p : [p]) as Array<{
    pageId?: string;
    rect?: unknown;
  }>;
  return list.filter((s) => s.rect).map((s) => s.pageId);
};

describe("DL-09.04 — Page tool: resize page 7 only, the facing page keeps its size, Alt-click inserts one page right after 7", () => {
  test("eight facing pages; page 7 clicked: the bar reads 7 of 8 and its size; 500 pt typed as its width resizes page 7 alone, page 6 beside it on the spread keeps 612 × 792; Alt-click on 7 inserts one page, the eighth, the size of 7", async () => {
    covers("tool:paged.tool.page");
    const h = await mount();
    const before = await facingPages(h, 8);
    expect(before).toHaveLength(8);
    const p6 = before[5]!;
    const p7 = before[6]!;
    // Page 7 faces page 6: one spread.
    expect(p7.spreadId).toBeDefined();
    expect(p7.spreadId).toBe(p6.spreadId);

    const tool = await takeUp(h, PAGE_TOOL, createPageHandler);
    await click(h, tool, p7.selfId);
    expect(pageToolOf(h.client).get().target).toBe(p7.selfId);
    expect(readout(h, "page")).toBe("7 of 8");
    expect(input(h, "page-width").value).toBe("612");
    expect(input(h, "page-height").value).toBe("792");

    // While the width is typed, the tool keeps page 7 highlighted.
    await act(async () => input(h, "page-width").focus());
    await h.settle();
    expect(pageToolOf(h.client).get().editing).toBe(true);
    expect(previewPages(h)).toEqual([p7.selfId]);
    const mark = h.mark();
    await h.typeInto(input(h, "page-width"), "500");
    expect(h.mutations(mark).map((m) => m.op)).toEqual(["resizePage"]);
    const resized = await pagesOf(h);
    expect(resized.map((p) => p.sizePt)).toEqual([
      ...before.slice(0, 6).map((p) => p.sizePt),
      [500, 792],
      before[7]!.sizePt,
    ]);
    // The facing page kept its size and its spread.
    expect(resized[5]!.sizePt).toEqual([612, 792]);
    expect(resized[5]!.spreadId).toBe(p6.spreadId);
    expect(input(h, "page-width").value).toBe("500");
    await act(async () => input(h, "page-width").blur());
    expect(pageToolOf(h.client).get().editing).toBe(false);

    // Alt-click on page 7: one new page, immediately after it.
    await click(h, tool, p7.selfId, true);
    const after = await pagesOf(h);
    expect(after).toHaveLength(9);
    const known = new Set(before.map((p) => p.selfId));
    const added = after.filter((p) => !known.has(p.selfId));
    expect(added).toHaveLength(1);
    expect(after.map((p) => p.selfId)).toEqual([
      ...before.slice(0, 7).map((p) => p.selfId),
      added[0]!.selfId,
      before[7]!.selfId,
    ]);
    expect(added[0]!.sizePt).toEqual([500, 792]);
    // Page 7 is still the tool's page: the bar counts the new one.
    expect(readout(h, "page")).toBe("7 of 9");
  });

  test("Insert after on the bar is Alt-click's write; the Preset turns page 7 into A4 and Master removes its master, page 7 only", async () => {
    const h = await mount();
    const before = await facingPages(h, 8);
    const p7 = before[6]!;
    const tool = await takeUp(h, PAGE_TOOL, createPageHandler);
    await click(h, tool, p7.selfId);

    let mark = h.mark();
    await h.click(control(h, "page-insert-after")!);
    expect(h.mutations(mark)).toEqual([
      {
        op: "insertPage",
        args: { afterPageId: p7.selfId, masterId: null },
      } as never,
    ]);
    const inserted = await pagesOf(h);
    expect(inserted).toHaveLength(9);
    expect(inserted[6]!.selfId).toBe(p7.selfId);
    expect(before.some((p) => p.selfId === inserted[7]!.selfId)).toBe(false);

    const preset = control<HTMLSelectElement>(h, "page-preset")!;
    expect(preset.value).toBe("letter");
    mark = h.mark();
    await h.choose(preset, "a4");
    expect(h.mutations(mark).map((m) => m.op)).toEqual(["resizePage"]);
    const a4 = await pagesOf(h);
    expect(a4[6]!.sizePt.map((n) => Math.round(n * 100) / 100)).toEqual([
      595.28, 841.89,
    ]);
    expect(a4[5]!.sizePt).toEqual([612, 792]);
    expect(control<HTMLSelectElement>(h, "page-preset")!.value).toBe("a4");

    const master = control<HTMLSelectElement>(h, "page-master")!;
    const masterBefore = a4.map((p) => p.appliedMaster ?? null);
    await h.choose(master, "__none__");
    const noMaster = await pagesOf(h);
    expect(noMaster.map((p) => p.appliedMaster ?? null)).toEqual(
      masterBefore.map((m, i) => (i === 6 ? null : m)),
    );
  });
});

describe("Artboard tool bar: the selected board's name, X, Y and size, Snap to boards and Alt-drag", () => {
  test("the board readout names the selected board; X typed moves it, the width resizes it with its content staying; the bar shows Snap to boards on and what Alt-drag does", async () => {
    covers("tool:paged.tool.artboard", "setting:paged.tool.artboard.snap");
    const h = await mount();
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    } as never);
    await h.settle();
    const [b1, b2] = await pagesOf(h);
    await takeUp(h, ARTBOARD_TOOL, createArtboardHandler);
    await act(async () => artboardSelectionOf(h.client).set(b2!.selfId));
    await h.settle();
    expect(readout(h, "board")).toBe("Artboard 2");
    // Snap to boards is the tool's option, beside its readout (its default,
    // on, is the app's: packages/tools' test holds it).
    expect(
      bar(h).querySelector<HTMLInputElement>('[data-tool-option="snap"]'),
    ).not.toBeNull();
    expect(control(h, "board-alt-drag")!.textContent).toBe("Duplicate");
    expect(input(h, "board-x").value).toBe(`${b2!.canvasOriginPt![0]}`);
    expect(input(h, "board-y").value).toBe(`${b2!.canvasOriginPt![1]}`);

    await h.typeInto(input(h, "board-x"), "700");
    let pages = await pagesOf(h);
    expect(pages[1]!.canvasOriginPt).toEqual([700, b2!.canvasOriginPt![1]]);
    expect(pages[0]!.canvasOriginPt).toEqual(b1!.canvasOriginPt);

    await h.typeInto(input(h, "board-width"), "400");
    pages = await pagesOf(h);
    expect(pages[1]!.sizePt).toEqual([400, 792]);
    expect(pages[1]!.canvasOriginPt).toEqual([700, b2!.canvasOriginPt![1]]);
    expect(pages[0]!.sizePt).toEqual(b1!.sizePt);
  });
});
