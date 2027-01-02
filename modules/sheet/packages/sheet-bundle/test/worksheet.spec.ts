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

// A worksheet's window (sheet ADR 546): it follows the active sheet, keeps
// each sheet's place, scrolls by points and shows a cell whole when it is
// gone to. Every track of the workbook here is 50 by 20 pt.

import { describe, expect, test } from "bun:test";

import type { GridScene } from "../../sheet-host-model/src";
import type { SheetObjectInfo } from "../src/engine-drawn";
import { collapsed, type SelectionModel } from "../src/grid-nav";
import { gridViewport, type GridWindow } from "../src/grid-viewport";
import { movedSheet } from "../src/sheet-tabs";
import { worksheetTarget } from "../src/worksheet";

const COL = 50;
const ROW = 20;
const AREA = { wPt: 210, hPt: 90 };

/** Tracks from `first`, scrolled into it, to the one that reaches `size`. */
function tracks(first: number, scroll: number, size: number, each: number) {
  const offsets = [0];
  const indices: number[] = [];
  for (let at = first, end = -scroll; end < size; at++) {
    end += each;
    indices.push(at);
    offsets.push(end);
  }
  return { offsets, indices };
}

function sceneOf(at: GridWindow): GridScene {
  const rows = tracks(at.firstRow, at.scrollY ?? 0, at.hPt, ROW);
  const cols = tracks(at.firstCol, at.scrollX ?? 0, at.wPt, COL);
  return {
    viewport: {
      firstRow: at.firstRow,
      firstCol: at.firstCol,
      rows: rows.indices.length,
      cols: cols.indices.length,
      xOffsets: cols.offsets,
      yOffsets: rows.offsets,
      rowIndices: rows.indices,
      colIndices: cols.indices,
    },
    cells: [],
    styles: [],
    gridlines: { h: [], v: [] },
  };
}

function open() {
  let sheet: number | null = 0;
  let epoch = 1;
  let model: SelectionModel | null = null;
  const drawn: unknown[] = [];
  const shown: unknown[] = [];
  const along = (first: number, scroll: number, by: number, each: number) => {
    const to = Math.max(0, first * each + scroll + by);
    return [Math.floor(to / each), to % each] as const;
  };
  const engine = {
    scrollGrid(
      _: number,
      at: {
        firstRow: number;
        firstCol: number;
        scrollX: number;
        scrollY: number;
      },
      dx: number,
      dy: number,
    ) {
      const [firstRow, scrollY] = along(at.firstRow, at.scrollY, dy, ROW);
      const [firstCol, scrollX] = along(at.firstCol, at.scrollX, dx, COL);
      return { firstRow, firstCol, scrollX, scrollY };
    },
    getGridView(...args: unknown[]) {
      drawn.push(args);
      return new Uint8Array([1]);
    },
    addChart: () => 0,
    listObjects: (on: number) => (on === 0 ? [FAR] : []),
    showObject: (_: number, window: object, id: string) => {
      shown.push([window, id]);
      return { firstRow: 50, firstCol: 7, scrollX: 3, scrollY: 4 };
    },
    resolveRange(from: number, text: string) {
      if (text === "Prices!B3:C4")
        return {
          sheet: 1,
          range: "B3:C4",
          top: 2,
          left: 1,
          bottom: 3,
          right: 2,
        };
      if (text === "C5")
        return {
          sheet: from,
          range: "C5",
          top: 4,
          left: 2,
          bottom: 4,
          right: 2,
        };
      throw new Error(`no such range: ${text}`);
    },
  };
  const grid = gridViewport({
    compose: sceneOf,
    moved: (from, dx, dy) => target.moved(from, dx, dy),
  });
  const target = worksheetTarget({
    grid,
    engine: () => engine,
    sheet: () => sheet,
    sheets: () => [{ id: 0 }, { id: 1 }, { id: CHART, kind: "chartsheet" }],
    epoch: () => epoch,
    selection: () => model && { model, areas: [] },
    select: (next) => {
      model = next;
    },
    go(to, next) {
      if (to !== sheet) show(to);
      model = next;
      grid.reveal(next.active);
      target.follow();
    },
    cells: sceneOf,
    change: () => ({ ok: false, message: "no" }),
    refused: () => {},
    marked: () => {},
    failed: (what, err) => {
      throw new Error(`${what}: ${String(err)}`);
    },
  });
  const show = (to: number | null) => {
    sheet = to;
    model = null;
    target.follow();
  };
  return {
    grid,
    target,
    drawn,
    shown,
    show,
    at: () => ({
      firstRow: grid.window?.firstRow,
      firstCol: grid.window?.firstCol,
      scrollX: grid.window?.scrollX,
      scrollY: grid.window?.scrollY,
    }),
    active: () => model?.active,
    select(row: number, col: number) {
      model = collapsed({ row, col });
      grid.reveal({ row, col });
      target.follow();
    },
    load() {
      epoch += 1;
      show(0);
    },
  };
}

/** Something that lies beyond the window. */
const FAR: SheetObjectInfo = {
  id: "chart:0",
  kind: "chart",
  name: "Chart 1",
  x: 400,
  y: 1000,
  w: 360,
  h: 216,
  hidden: false,
  inCell: false,
  canMove: true,
  canSize: true,
  canDelete: true,
};
/** The id of a sheet that is a chart. */
const CHART = 9;
const START = { firstRow: 0, firstCol: 0, scrollX: 0, scrollY: 0 };
const drawnNow = () => new Promise((done) => setTimeout(done, 20));

describe("a worksheet's window", () => {
  test("is not over a chart sheet, and is back where it was after one", async () => {
    const w = open();
    const gone = w.target.doors.showWorksheet(() => {}, AREA);
    w.select(30, 2);
    await drawnNow();
    const left = w.at();
    w.show(CHART);
    expect(w.active()).toBeUndefined();
    expect(w.at().firstRow).toBeUndefined();
    // The cells leave the screen for the chart.
    gone();
    w.show(0);
    w.target.doors.showWorksheet(() => {}, AREA);
    expect(w.at()).toEqual(left);
    expect(w.active()).toEqual({ row: 30, col: 2 });
  });

  test("opens at A1, with A1 selected", () => {
    const w = open();
    const scenes: GridScene[] = [];
    w.target.doors.showWorksheet((s) => scenes.push(s), AREA);
    expect(w.target.shown).toBe(true);
    expect(w.at()).toEqual(START);
    expect(w.active()).toEqual({ row: 0, col: 0 });
  });

  test("scrolls by points, and not before the first cell", async () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    await drawnNow();
    expect(w.grid.wheel(0, 33)).toBe(true);
    expect(w.at()).toEqual({ ...START, firstRow: 1, scrollY: 13 });
    await drawnNow();
    expect(w.grid.wheel(0, -100)).toBe(true);
    expect(w.at()).toEqual(START);
    await drawnNow();
    // At the edge the wheel is somebody else's.
    expect(w.grid.wheel(0, -5)).toBe(false);
  });

  test("moves as little as shows a cell whole", async () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    await drawnNow();
    // Row 5 is cut by the bottom edge (80 to 100 of 90 pt): one row down
    // leaves it whole and the first row uncut.
    w.select(4, 0);
    expect(w.at()).toEqual({ ...START, firstRow: 1 });
    // A row the scroll cuts at the top comes down whole.
    await drawnNow();
    w.grid.wheel(0, 5);
    await drawnNow();
    w.select(1, 0);
    expect(w.at()).toEqual({ ...START, firstRow: 1 });
    // A cell in view moves nothing.
    await drawnNow();
    w.select(3, 2);
    expect(w.at()).toEqual({ ...START, firstRow: 1 });
  });

  test("each sheet keeps its place and its selection", async () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    await drawnNow();
    w.grid.wheel(0, 50);
    w.select(4, 1);
    const left = w.at();
    w.show(1);
    expect(w.at()).toEqual(START);
    expect(w.active()).toEqual({ row: 0, col: 0 });
    w.show(0);
    expect(w.at()).toEqual(left);
    expect(w.active()).toEqual({ row: 4, col: 1 });
  });

  test("a place goes with a sheet that moves; another workbook forgets it", async () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    await drawnNow();
    w.select(40, 1);
    const left = w.at();
    w.show(1);
    // Sheet 0 is now the third: 0→2.
    w.target.renumber(movedSheet(0, 2));
    w.show(2);
    expect(w.at()).toEqual(left);
    w.load();
    expect(w.at()).toEqual(START);
  });

  test("an address goes to its sheet and selects what it names", () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    expect(w.target.doors.goToAddress("$C$5")).toBe(true);
    expect(w.active()).toEqual({ row: 4, col: 2 });
    expect(w.target.doors.goToAddress("Prices!$B$3:$C$4")).toBe(true);
    expect(w.active()).toEqual({ row: 2, col: 1 });
    expect(w.target.doors.goToAddress("nowhere")).toBe(false);
    expect(w.target.doors.goToAddress("  ")).toBe(false);
    expect(w.active()).toEqual({ row: 2, col: 1 });
  });

  test("the frame is asked for where the window is", () => {
    const w = open();
    const size = { widthPt: 240, heightPt: 110, scale: 2 };
    expect(w.target.doors.worksheetView(size, {})).toBeNull();
    w.target.doors.showWorksheet(() => {}, AREA);
    expect(w.target.doors.worksheetView(size, {})).toEqual(new Uint8Array([1]));
    expect(w.drawn).toEqual([[0, { ...START, ...size }, { object: null }]]);
  });

  test("goes to an object, and is kept there", () => {
    const w = open();
    w.target.doors.showWorksheet(() => {}, AREA);
    // Nothing is drawn yet: there is no window to scroll.
    w.target.doors.nextObject(1);
    expect(w.shown).toEqual([]);
    const size = { widthPt: 240, heightPt: 110, scale: 2 };
    w.target.doors.worksheetView(size, {});
    w.target.doors.nextObject(1);
    expect(w.target.doors.selectedObject()?.id).toBe("chart:0");
    expect(w.shown).toEqual([[{ ...START, ...size }, "chart:0"]]);
    const there = { firstRow: 50, firstCol: 7, scrollX: 3, scrollY: 4 };
    expect(w.at()).toEqual(there);
    w.target.follow();
    w.show(1);
    w.show(0);
    expect(w.at()).toEqual(there);
  });

  test("closing the workbook closes the window", () => {
    const w = open();
    const hide = w.target.doors.showWorksheet(() => {}, AREA);
    w.show(null);
    expect(w.grid.window).toBeNull();
    hide();
    expect(w.target.shown).toBe(false);
  });
});
