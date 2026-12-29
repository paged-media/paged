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

// The Page and Artboard tools on the mounted canvas, over the real engine
// (CB-2c, studies 09.04, 09.05 and 10.01): pointer events on the viewport
// host through the canvas's own pointer path, keys through the shell's
// keybindings, judged by the engine's pages and the tools' own state.

import { afterEach, describe, expect, test } from "bun:test";

import { buildFixtureIdml, covers, polygon, rect } from "@paged-media/test-kit";
import { pageToolOf } from "@paged-media/tools";

import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

interface PageRow {
  selfId: string;
  name?: string;
  spreadId?: string;
  sizePt: [number, number];
  canvasOriginPt?: [number, number];
}

const pagesOf = (m: MountedCanvas) => m.client.collection<PageRow>("pages");

/** Where the tool preview's rects and labels are now. */
function preview(m: MountedCanvas) {
  const p = m.state.paged.overlaySignals.toolPreview;
  const list = (p === null ? [] : Array.isArray(p) ? p : [p]) as Array<{
    pageId?: string;
    rect?: unknown;
    points?: unknown;
    kind?: string;
    text?: string;
  }>;
  return {
    pages: list.filter((s) => s.rect).map((s) => s.pageId),
    edges: list.filter((s) => s.points).map((s) => s.pageId),
    texts: list.filter((s) => s.kind === "text").map((s) => s.text),
  };
}

// ── 10.01 ─────────────────────────────────────────────────────────────

/** Eight pages, each named (its folio) by its number; page 6 carries an
 *  open three-anchor path. */
const PATH = [
  [72, 620],
  [144, 680],
  [216, 620],
] as const;
const PATH_ID = { kind: "polygon", id: "upath6" };
function eightPages(): Uint8Array {
  return buildFixtureIdml({
    name: "page-tool-eight",
    pages: Array.from({ length: 8 }, (_, i) => ({
      id: `${i + 1}`,
      items:
        i === 5
          ? [polygon("upath6", PATH, true)]
          : [rect(`ubox${i + 1}`, [100, 72, 172, 216])],
    })),
  });
}

/** A point on page `n` (1-based), page-local pt. */
const onPage = (n: number, at: readonly [number, number]) => ({
  page: n - 1,
  at: [at[0], at[1]] as [number, number],
});

describe("DL-10.01 — Core · Selection: A reshapes a path, V moves it whole, Shift+P then names the path's page before an insertion", () => {
  test("on page 6, A and an anchor drag move that anchor only; undone, V and a drag move every anchor alike; Shift+P takes up the Page tool on page 6, highlighted with its folio, and Alt over it previews the insertion after 6, which an Alt-click makes", async () => {
    covers(
      "tool:paged.tool.directSelect",
      "tool:paged.tool.select",
      "tool:paged.tool.page",
    );
    const m = (c = await mountCanvas(eightPages()));
    // The path's anchors on its page: its own coordinates through its item
    // transform (a whole-object move writes the transform, not the points).
    const anchors = async () => {
      const r = await m.client.pathAnchors(PATH_ID as never);
      const [a, b, cc, d, e, f] = r?.itemTransform ?? [1, 0, 0, 1, 0, 0];
      return (r?.anchors ?? []).map(({ anchor: [x, y] }) => [
        a * x + cc * y + e,
        b * x + d * y + f,
      ]);
    };
    const start = await anchors();
    expect(start).toEqual(PATH.map((p) => [...p]));

    // A: Direct Selection; a click on the path, then one anchor dragged.
    await m.g.key("a").settle();
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.directSelect");
    await m.g.click(onPage(6, [144, 660])).settle();
    expect(m.state.elementSelection).toEqual([PATH_ID]);
    await m.g
      .drag({ from: onPage(6, [144, 680]), to: onPage(6, [154, 704]) })
      .settle();
    expect(await anchors()).toEqual([
      [72, 620],
      [154, 704],
      [216, 620],
    ]);
    await m.client.undo();
    await m.settle();
    expect(await anchors()).toEqual(start);

    // V: Selection; a drag on the path moves the entire object.
    await m.g.key("v").settle();
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.select");
    await m.g
      .drag({ from: onPage(6, [108, 650]), to: onPage(6, [148, 680]) })
      .settle();
    expect(await anchors()).toEqual(start.map(([x, y]) => [x + 40, y + 30]));
    expect(m.state.elementSelection).toEqual([PATH_ID]);

    // Shift+P: the Page tool identifies page 6 before anything changes.
    const before = await pagesOf(m);
    expect(before[5]!.name).toBe("6");
    await m.g.key("P", { mods: ["shift"] }).settle();
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.page");
    const page6 = before[5]!.selfId;
    expect(pageToolOf(m.client).get().target).toBe(page6);
    expect(m.state.paged.toolSettings.getValue("paged.tool.page", "page")).toBe(
      "6 of 8",
    );
    expect(preview(m).pages).toEqual([page6]);
    expect(preview(m).texts).toEqual(["Page 6 · 612 × 792 pt"]);
    // Alt over page 6: the insertion edge after it, still nothing written.
    await m.g.hover(onPage(6, [300, 400]), { mods: ["alt"] }).settle();
    expect(preview(m).edges).toEqual([page6]);
    expect(preview(m).texts).toContain("Insert after 6");
    expect(await pagesOf(m)).toHaveLength(8);
    // The Alt-click makes that insertion: one page, right after 6.
    await m.g.click(onPage(6, [300, 400]), { mods: ["alt"] }).settle();
    const after = await pagesOf(m);
    expect(after).toHaveLength(9);
    expect(after.slice(0, 6).map((p) => p.selfId)).toEqual(
      before.slice(0, 6).map((p) => p.selfId),
    );
    expect(before.some((p) => p.selfId === after[6]!.selfId)).toBe(false);
    expect(after.slice(7).map((p) => p.selfId)).toEqual(
      before.slice(6).map((p) => p.selfId),
    );
  });
});

// ── 09.04 ─────────────────────────────────────────────────────────────

describe("DL-09.04 — Page tool on the canvas: the hovered page is highlighted before a drag resizes page 7 alone; Alt-click inserts one page right after 7", () => {
  test("eight facing pages: hover over page 7 names it; a drag on 7 resizes 7, page 6 facing it keeps its size; Alt-click on 7 adds one page, the eighth", async () => {
    covers("tool:paged.tool.page");
    const m = (c = await mountCanvas(eightPages()));
    await m.client.mutate({
      op: "setFacingPages",
      args: { facing: true },
    } as never);
    await m.settle();
    const before = await pagesOf(m);
    const p7 = before[6]!.selfId;
    expect(before.map((p) => p.name)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    // Page 7 faces page 6: one spread.
    expect(before[6]!.spreadId).toBeDefined();
    expect(before[6]!.spreadId).toBe(before[5]!.spreadId);
    await m.g.tool("paged.tool.page").settle();
    await m.g.hover(onPage(7, [300, 300])).settle();
    expect(preview(m).pages).toEqual([p7]);
    expect(preview(m).texts).toEqual(["Page 7 · 612 × 792 pt"]);
    // A drag inside the page resizes nothing (editor ADR 1255, amended).
    await m.g
      .drag({ from: onPage(7, [300, 300]), to: onPage(7, [500, 700]) })
      .settle();
    expect((await pagesOf(m)).map((p) => p.sizePt)).toEqual(
      before.map((p) => p.sizePt),
    );
    // One from its bottom-right corner does.
    await m.g
      .drag({ from: onPage(7, [612, 792]), to: onPage(7, [500, 700]) })
      .settle();
    const resized = await pagesOf(m);
    expect(resized.map((p) => p.sizePt)).toEqual(
      before.map((p, i) => (i === 6 ? [500, 700] : p.sizePt)),
    );
    expect(resized[5]!.sizePt).toEqual([612, 792]);
    expect(resized[5]!.spreadId).toBe(before[5]!.spreadId);
    await m.g.click(onPage(7, [100, 100]), { mods: ["alt"] }).settle();
    const after = await pagesOf(m);
    expect(after).toHaveLength(9);
    expect(after[6]!.selfId).toBe(p7);
    expect(before.some((p) => p.selfId === after[7]!.selfId)).toBe(false);
    expect(after[7]!.sizePt).toEqual([500, 700]);
    expect(after[8]!.selfId).toBe(before[7]!.selfId);
  });
});

// ── 09.05 ─────────────────────────────────────────────────────────────

/** Two Letter boards, the second placed beside the first, 30 pt lower. */
async function twoBoards(): Promise<MountedCanvas> {
  const m = (c = await mountCanvas(
    buildFixtureIdml({
      name: "artboard-pair",
      pages: [
        { id: "ab1", items: [] },
        { id: "ab2", items: [] },
      ],
    }),
  ));
  await m.client.mutate({
    op: "placePage",
    args: { page: "ab2", originPt: [700, 30] },
  } as never);
  await m.settle();
  return m;
}

describe("DL-09.05 — Artboard tool: a board moved until its top meets its neighbour's snaps there; Escape ends an Alt-drag without another page", () => {
  test("board 2 dragged up to 3 pt below board 1's top lands on it; an Alt-drag cancelled with Escape leaves two pages and board 2 where it was", async () => {
    covers("tool:paged.tool.artboard", "setting:paged.tool.artboard.snap");
    const m = await twoBoards();
    const placed = await pagesOf(m);
    expect(placed.map((p) => p.canvasOriginPt)).toEqual([
      [0, 0],
      [700, 30],
    ]);
    await m.g.tool("paged.tool.artboard").settle();
    // Over board 2 before the press: it would move.
    await m.g.hover([800, 130]).settle();
    expect(preview(m).texts).toContain("Move");
    // Up by 27 pt: its top 3 pt below board 1's, within the snap.
    await m.g.drag({ from: [800, 130], to: [800, 103] }).settle();
    const moved = await pagesOf(m);
    expect(moved[1]!.canvasOriginPt).toEqual([700, 0]);
    expect(moved[1]!.canvasOriginPt![1]).toBe(moved[0]!.canvasOriginPt![1]);
    expect(moved[0]!.canvasOriginPt).toEqual([0, 0]);

    // Alt-drag: the new board previewed, then Escape before the release.
    await m.g
      .drag({
        from: [800, 100],
        to: [800, 950],
        mods: ["alt"],
        release: false,
      })
      .settle();
    expect(preview(m).texts).toContain("New board");
    await m.g.cancel().up([800, 950]).settle();
    const after = await pagesOf(m);
    expect(after.map((p) => p.selfId)).toEqual(moved.map((p) => p.selfId));
    expect(after.map((p) => p.canvasOriginPt)).toEqual(
      moved.map((p) => p.canvasOriginPt),
    );
    expect(preview(m).texts).not.toContain("New board");
  });
});
