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

// The cell-range bar (Direct Layout 09.22), over the real engine: table
// cells selected as cells are their own bar context, `paged.layout.
// cellRange`, apart from the table text's (09.21). It names the range,
// and its fill, borders, weight, vertical alignment and Merge each land
// as one batch over the range's cells: one undo step, nothing outside the
// range touched. A border choice is previewed on the page before it is
// written.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import {
  tableCellOverlayContribution,
  useOptionalTableSelection,
  useRegistries,
  type OverlayProps,
  type TableCellSelection,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import {
  columnName,
  edgesOf,
  rangeName,
} from "../../src/control-bar/contexts/cell-range";
import {
  apply,
  newestStory,
  resourcesScene,
  type SceneBuilder,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

interface CellScene {
  pageId: string;
  storyId: string;
  tableId: string;
  red: string;
}

/** A 5 × 5 table, B3 and C4 holding text, and the Red swatch. */
const cellScene: SceneBuilder<CellScene> = async (ctx) => {
  const { client, handle } = ctx;
  const { red } = await resourcesScene(ctx);
  const pageId = handle.pageIds[0]!;
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId, bounds: [72, 72, 400, 540] },
  } as Mutation);
  const storyId = await newestStory(client);
  const table = await apply(client, {
    op: "insertTable",
    args: {
      storyId,
      rows: 5,
      cols: 5,
      columnWidths: [80, 80, 80, 80, 80],
      rowHeights: [30, 30, 30, 30, 30],
    },
  } as Mutation);
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  for (const [row, col, text] of [
    [2, 1, "Cotton"],
    [3, 2, "Kraft"],
  ] as const)
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text, cell: { tableId, row, col } },
    } as Mutation);
  return { pageId, storyId, tableId, red };
};

type H = PanelHarness<CellScene>;

let tables: ReturnType<typeof useOptionalTableSelection> = null;

const Overlay = tableCellOverlayContribution.render;

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const t = useOptionalTableSelection();
  useEffect(() => {
    tables = t;
  });
  const props = {
    pageRects: new Map([
      [t?.cell?.pageId ?? "", { x: 0, y: 0, width: 612, height: 792 }],
    ]),
    camera: { scale: 1, tx: 0, ty: 0 },
  } as unknown as OverlayProps;
  return (
    <>
      <ControlBar width={1680} />
      <svg data-testid="overlay">
        <Overlay {...props} />
      </svg>
    </>
  );
}

async function mount(): Promise<H> {
  localStorage.clear();
  return (await mountPanel(Bar, {
    id: "paged.test.cellRangeBar",
    scene: cellScene,
  })) as H;
}

/** B3–D4 selected as cells: B3 the anchor, D4 the far corner. */
async function selectB3D4(h: H) {
  const anchor: TableCellSelection = {
    storyId: h.scene.storyId,
    tableId: h.scene.tableId,
    row: 2,
    col: 1,
    pageId: h.scene.pageId,
    frameBounds: null,
    cellRect: null,
  };
  await h.enterTable(anchor);
  await h.act(() => tables!.extendCell({ row: 3, col: 3 }));
  await h.settle();
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);
const cell = (h: H, row: number, col: number) =>
  `cell:${h.scene.tableId}/${row},${col}`;
const read = async (h: H, row: number, col: number, path: string) =>
  ((await h.get(cell(h, row, col), path)) as { value: unknown }).value;
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;
const previewed = (h: H) =>
  [...h.root.querySelectorAll("[data-cell-edge-preview]")].map((e) =>
    e.getAttribute("data-cell-edge-preview"),
  );

/** The range's cells, B3–D4. */
const IN = [
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 1],
  [3, 2],
  [3, 3],
] as const;
/** The cells around it. */
const AROUND = [
  [1, 1],
  [2, 0],
  [2, 4],
  [4, 3],
] as const;

describe("DL-09.22 — Cell range: table cells selected as cells have their own bar; every edit is one batch over the range", () => {
  test("names: A1 columns and ranges; which edges a border choice takes", () => {
    expect([0, 1, 25, 26, 27].map(columnName)).toEqual([
      "A",
      "B",
      "Z",
      "AA",
      "AB",
    ]);
    expect(rangeName({ top: 2, left: 1, bottom: 3, right: 3 })).toBe("B3–D4");
    expect(rangeName({ top: 0, left: 0, bottom: 0, right: 0 })).toBe("A1");
    const r = { top: 2, left: 1, bottom: 3, right: 3 };
    // A 2 × 3 range: 10 rim edges, 7 inside (each shared rule counted
    // from both of its cells), all 24.
    expect(edgesOf(r, "outside").length).toBe(10);
    expect(edgesOf(r, "inside").length).toBe(14);
    expect(edgesOf(r, "all").length).toBe(24);
    expect(edgesOf(r, "top")).toEqual([
      { row: 2, col: 1, side: "Top" },
      { row: 2, col: 2, side: "Top" },
      { row: 2, col: 3, side: "Top" },
    ]);
  });

  test("DL-09.22 — B3–D4 selected as cells: its own context, not the text's; the bar names the range; the outline is the range's", async () => {
    const h = await mount();
    await selectB3D4(h);
    expect(contexts(h)).toEqual([BAR_CONTEXT.cellRange]);
    expect(field(h, "cell-range")?.textContent).toBe("B3–D4 · 6 cells");
    expect(field(h, "cell-merge")?.textContent).toBe("Merge 6 cells");
    // The text context's controls are not offered for cells.
    expect(bar(h).querySelector('[data-control-field="font"]')).toBeNull();
    const outline = h.root.querySelector("[data-table-cell-overlay]")!;
    expect(outline.getAttribute("data-cell-range")).toBe("2,1:3,3");
    expect(Number(outline.getAttribute("width"))).toBeCloseTo(240, 0);
    expect(Number(outline.getAttribute("height"))).toBeCloseTo(60, 0);
  });

  test("DL-09.22 — Outside borders are previewed on the page, then a weight lands on the rim only: one undo step; inside rules, text and the cells around keep theirs", async () => {
    const h = await mount();
    await selectB3D4(h);
    const aroundBefore = await Promise.all(
      AROUND.flatMap(([r, c]) =>
        ["Top", "Bottom", "Left", "Right"].map((s) =>
          read(h, r, c, `cell${s}EdgeStrokeWeight`),
        ),
      ),
    );
    const insideBefore = await read(h, 2, 1, "cellRightEdgeStrokeWeight");
    const textBefore = await read(h, 2, 1, "text");

    await h.choose(field(h, "cell-borders")!, "outside");
    // The choice shows its edges before anything is written.
    expect(previewed(h).sort()).toEqual(
      [
        "2,1,Top",
        "2,2,Top",
        "2,3,Top",
        "3,1,Bottom",
        "3,2,Bottom",
        "3,3,Bottom",
        "2,1,Left",
        "3,1,Left",
        "2,3,Right",
        "3,3,Right",
      ].sort(),
    );
    const start = await undoLen(h);
    await h.typeInto(
      field(h, "cell-weight")!.querySelector("input")!,
      "2{Enter}",
    );
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    for (const [r, c, side] of [
      [2, 1, "Top"],
      [2, 3, "Top"],
      [3, 2, "Bottom"],
      [2, 1, "Left"],
      [3, 3, "Right"],
    ] as const) {
      expect(await read(h, r, c, `cell${side}EdgeStrokeWeight`)).toBe(2);
      // A rule without a colour gets one, so the weight shows.
      expect(await read(h, r, c, `cell${side}EdgeStrokeColor`)).toBeTruthy();
    }
    // The inside rules and the cells' text are as they were.
    expect(await read(h, 2, 1, "cellRightEdgeStrokeWeight")).toEqual(
      insideBefore,
    );
    expect(await read(h, 2, 2, "cellBottomEdgeStrokeWeight")).toEqual(
      insideBefore,
    );
    expect(await read(h, 2, 1, "text")).toEqual(textBefore);
    // The far edges of the cells around: untouched.
    const aroundAfter = await Promise.all(
      AROUND.flatMap(([r, c]) =>
        ["Top", "Bottom", "Left", "Right"].map((s) =>
          read(h, r, c, `cell${s}EdgeStrokeWeight`),
        ),
      ),
    );
    const far = (v: unknown[]) =>
      v.filter((_, i) => {
        const [r, c] = AROUND[Math.floor(i / 4)]!;
        const side = ["Top", "Bottom", "Left", "Right"][i % 4];
        // The side a neighbour shares with the range may follow it.
        return !(
          (r === 1 && side === "Bottom") ||
          (c === 0 && side === "Right") ||
          (c === 4 && side === "Left") ||
          (r === 4 && side === "Top")
        );
      });
    expect(far(aroundAfter)).toEqual(far(aroundBefore));
    // The bar reads the weight back.
    expect(field(h, "cell-weight")!.querySelector("input")!.value).toMatch(
      /^2/,
    );
    // One Undo takes the whole border back.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await read(h, 2, 1, "cellTopEdgeStrokeWeight")).not.toBe(2);
    expect(await read(h, 3, 3, "cellRightEdgeStrokeWeight")).not.toBe(2);
  });

  test("DL-09.22 — fill and vertical alignment: one batch over the six cells each, the cells around unfilled", async () => {
    const h = await mount();
    await selectB3D4(h);
    let start = await undoLen(h);
    await h.click(field(h, "cell-fill")!);
    const red = [
      ...h.root.querySelectorAll<HTMLElement>(
        "[data-paint-popover] [data-swatch-id]",
      ),
    ].find((e) => e.getAttribute("data-swatch-id") === h.scene.red);
    expect(red).toBeTruthy();
    await h.click(red!);
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    for (const [r, c] of IN)
      expect(await read(h, r, c, "cellFillColor")).toBe(h.scene.red);
    for (const [r, c] of AROUND)
      expect(await read(h, r, c, "cellFillColor")).not.toBe(h.scene.red);
    expect(field(h, "cell-fill")!.getAttribute("data-paint-ref")).toBe(
      h.scene.red,
    );

    start = await undoLen(h);
    await h.click(field(h, "cell-vertical-CenterAlign")!);
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    for (const [r, c] of IN)
      expect(await read(h, r, c, "cellVerticalJustification")).toBe(
        "CenterAlign",
      );
    expect(await read(h, 1, 1, "cellVerticalJustification")).not.toBe(
      "CenterAlign",
    );
    expect(
      field(h, "cell-vertical-CenterAlign")!.getAttribute("aria-pressed"),
    ).toBe("true");
  });

  test("DL-09.22 — Merge names the order two populated cells join in before it merges; Cancel merges nothing; the merge is one undo step and selects the merged cell", async () => {
    const h = await mount();
    await selectB3D4(h);
    const start = await undoLen(h);
    await h.click(field(h, "cell-merge")!);
    await h.settle();
    const ask = h.root.querySelector("[data-merge-disclosure]");
    expect(ask).not.toBeNull();
    expect(
      ask!
        .querySelector("[data-merge-order]")!
        .getAttribute("data-merge-order"),
    ).toBe("B3,C4");
    await h.click(h.root.querySelector('[data-control-field="merge-cancel"]')!);
    expect(h.root.querySelector("[data-merge-disclosure]")).toBeNull();
    expect(await undoLen(h)).toBe(start);

    await h.click(field(h, "cell-merge")!);
    await h.settle();
    await h.click(
      h.root.querySelector('[data-control-field="merge-keep-both"]')!,
    );
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    expect(await read(h, 2, 1, "rowSpan")).toBe(2);
    expect(await read(h, 2, 1, "columnSpan")).toBe(3);
    expect(String(await read(h, 2, 1, "text"))).toContain("Cotton");
    expect(String(await read(h, 2, 1, "text"))).toContain("Kraft");
    // The merged cell is the selection: one cell, B3.
    expect(tables!.cell).toMatchObject({ row: 2, col: 1 });
    expect(tables!.cell!.focus ?? null).toBeNull();
    expect(field(h, "cell-range")?.textContent).toBe("B3 · 1 cell");

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await read(h, 2, 1, "rowSpan")).toBe(1);
    expect(await read(h, 3, 2, "text")).toBe("Kraft");
  });
});
