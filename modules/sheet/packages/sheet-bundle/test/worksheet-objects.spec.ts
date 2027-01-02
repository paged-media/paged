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

// Objects on a worksheet (sheet ADR 546): what a press takes hold of, what a
// drag and the keys make of it, and when the object is no longer selected.

import { describe, expect, test } from "bun:test";

import { collapsed, type SelectionModel } from "../src/grid-nav";
import type { SheetObjectInfo, SheetRect } from "../src/engine-drawn";
import { cursorOf, draggedTo, handleAt } from "../src/object-drag";
import { worksheetObjects } from "../src/worksheet-objects";

const BOX: SheetRect = { x: 100, y: 50, w: 200, h: 100 };
/** Where the engine here puts a chart nobody gives a place. */
const BESIDE: SheetRect = { x: 192, y: 0, w: 360, h: 216 };

describe("the handles", () => {
  test("eight of them, and none inside", () => {
    expect(handleAt(BOX, 100, 50)).toEqual({ x: -1, y: -1 });
    expect(handleAt(BOX, 303, 148)).toEqual({ x: 1, y: 1 });
    expect(handleAt(BOX, 200, 50)).toEqual({ x: 0, y: -1 });
    expect(handleAt(BOX, 300, 100)).toEqual({ x: 1, y: 0 });
    expect(handleAt(BOX, 200, 100)).toBeNull();
    expect(handleAt(BOX, 150, 50)).toBeNull();
  });

  test("a small box has its corners only", () => {
    const small = { x: 0, y: 0, w: 20, h: 100 };
    expect(handleAt(small, 10, 0)).toBeNull();
    expect(handleAt(small, 0, 50)).toEqual({ x: -1, y: 0 });
  });

  test("the pointer says what each does", () => {
    expect(cursorOf({ x: 0, y: 0 })).toBe("move");
    expect(cursorOf({ x: -1, y: -1 })).toBe("nwse-resize");
    expect(cursorOf({ x: 1, y: -1 })).toBe("nesw-resize");
    expect(cursorOf({ x: 1, y: 0 })).toBe("ew-resize");
    expect(cursorOf({ x: 0, y: 1 })).toBe("ns-resize");
  });
});

describe("a drag", () => {
  const all = { x: 0, y: 0 } as const;

  test("moves, on one axis when held, and stays on the sheet", () => {
    expect(draggedTo(BOX, all, 10, 5, false)).toEqual({
      ...BOX,
      x: 110,
      y: 55,
    });
    expect(draggedTo(BOX, all, 10, 5, true)).toEqual({ ...BOX, x: 110 });
    expect(draggedTo(BOX, all, 5, -10, true)).toEqual({ ...BOX, y: 40 });
    expect(draggedTo(BOX, all, -500, -500, false)).toEqual({
      ...BOX,
      x: 0,
      y: 0,
    });
  });

  test("sizes from the handle, with the other side where it is", () => {
    expect(draggedTo(BOX, { x: -1, y: -1 }, 20, 10, false)).toEqual({
      x: 120,
      y: 60,
      w: 180,
      h: 90,
    });
    expect(draggedTo(BOX, { x: 1, y: 0 }, 50, 30, false)).toEqual({
      ...BOX,
      w: 250,
    });
    // Never through its other side, and never off the sheet.
    expect(draggedTo(BOX, { x: 1, y: 0 }, -500, 0, false).w).toBe(6);
    expect(draggedTo(BOX, { x: -1, y: 0 }, -500, 0, false)).toEqual({
      ...BOX,
      x: 0,
      w: 300,
    });
  });

  test("a held corner keeps the proportions", () => {
    expect(draggedTo(BOX, { x: 1, y: 1 }, 100, 0, true)).toEqual({
      ...BOX,
      w: 300,
      h: 150,
    });
    // The sheet's edge ends both sides together.
    expect(draggedTo(BOX, { x: -1, y: -1 }, -500, 0, true)).toEqual({
      x: 0,
      y: 0,
      w: 300,
      h: 150,
    });
  });
});

function open() {
  const object = (
    id: string,
    kind: SheetObjectInfo["kind"],
    box: SheetRect,
    over: Partial<SheetObjectInfo> = {},
  ): SheetObjectInfo => ({
    id,
    kind,
    name: id,
    hidden: false,
    inCell: false,
    canMove: true,
    canSize: true,
    canDelete: true,
    ...box,
    ...over,
  });
  const sheets: SheetObjectInfo[][] = [
    [
      object("chart:0", "chart", BOX),
      object("logo", "picture", { x: 400, y: 50, w: 100, h: 50 }),
      object(
        "slicer",
        "other",
        { x: 600, y: 50, w: 80, h: 80 },
        { canMove: false, canSize: false, canDelete: false },
      ),
      object(
        "cell:B3",
        "picture",
        { x: 0, y: 200, w: 40, h: 20 },
        { inCell: true },
      ),
    ],
    [],
  ];
  let sheet = 0;
  let model: SelectionModel = collapsed({ row: 0, col: 0 });
  let refuse: string | null = null;
  const told = { changed: 0, drawn: 0, steps: 0, revealed: [] as string[] };
  // The surface shows the sheet from its corner, headings 20 by 10.
  const engine = {
    listObjects: (at: number) => sheets[at]!,
    objectAt(at: number, _: unknown, x: number, y: number) {
      const o = [...sheets[at]!]
        .reverse()
        .find(
          (o) =>
            x - 20 >= o.x &&
            x - 20 <= o.x + o.w &&
            y - 10 >= o.y &&
            y - 10 <= o.y + o.h,
        );
      return o ? engine.objectBox(at, _, o.id) : null;
    },
    objectBox(at: number, _: unknown, id: string) {
      const o = sheets[at]!.find((o) => o.id === id)!;
      const box = { x: o.x + 20, y: o.y + 10, w: o.w, h: o.h };
      return { kind: o.kind, id, box };
    },
    setObjectRect(at: number, id: string, to: SheetRect) {
      Object.assign(
        sheets[at]!.find((o) => o.id === id)!,
        to,
      );
    },
    deleteObject(at: number, id: string) {
      sheets[at] = sheets[at]!.filter((o) => o.id !== id);
    },
    cellBox: (_: number, row: number, col: number) => ({
      x: col * 48,
      y: row * 15,
      w: 48,
      h: 15,
    }),
    chartData(_: number, range: string) {
      if (range === "A1") throw new Error("there is no number in A1");
      return {
        values: "B2:C4",
        categories: "A2:A4",
        names: "B1:C1",
        seriesIn: "columns" as const,
      };
    },
    addChart(
      at: number,
      _values: string,
      _categories: string,
      _kind: string,
      title: string,
      _seriesIn?: string,
      more?: { rect?: SheetRect; names?: string },
    ) {
      const index = sheets[at]!.filter((o) => o.kind === "chart").length;
      const box = more?.rect ?? BESIDE;
      sheets[at]!.push(object(`chart:${index}`, "chart", box, { name: title }));
      return index;
    },
    addPicture(
      at: number,
      bytes: Uint8Array,
      to: { x: number; y: number },
      name?: string,
    ) {
      const box = { ...to, w: bytes.length, h: 10 };
      sheets[at]!.push(object("pic#1", "picture", box, { name }));
      return "pic#1";
    },
    orderObject(at: number, id: string) {
      const o = sheets[at]!.find((o) => o.id === id)!;
      engine.deleteObject(at, id);
      sheets[at]!.push({ ...o, id: `${id}-top` });
      return `${id}-top`;
    },
  };
  const objects = worksheetObjects({
    engine: () => engine,
    sheet: () => sheet,
    window: () => ({
      firstRow: 0,
      firstCol: 0,
      scrollX: 0,
      scrollY: 0,
      widthPt: 800,
      heightPt: 600,
    }),
    selection: () => model,
    change(make) {
      if (refuse) return false;
      make(engine);
      told.steps += 1;
      return true;
    },
    reveal: (id) => void told.revealed.push(id),
    changed: () => (told.changed += 1),
    draw: () => (told.drawn += 1),
  });
  return {
    objects,
    told,
    selected: () => objects.selectedObject()?.id ?? null,
    box(id: string): SheetRect {
      const { x, y, w, h } = sheets[sheet]!.find((o) => o.id === id)!;
      return { x, y, w, h };
    },
    cell: (row: number, col: number) => (model = collapsed({ row, col })),
    /** Select an area with its active cell. */
    select(
      area: {
        anchorRow: number;
        anchorCol: number;
        rows: number;
        cols: number;
      },
      active: { row: number; col: number },
    ) {
      model = {
        anchor: { row: area.anchorRow, col: area.anchorCol },
        focus: {
          row: area.anchorRow + area.rows - 1,
          col: area.anchorCol + area.cols - 1,
        },
        active,
      };
    },
    show: (to: number) => (sheet = to),
    refuse: (why: string) => (refuse = why),
  };
}

describe("an object of the sheet", () => {
  test("a click selects it, and a drag moves it as one step", () => {
    const w = open();
    expect(w.objects.objectCursor(200, 100)).toBe("move");
    expect(w.objects.objectDown(200, 100)).toBe(true);
    expect(w.selected()).toBe("chart:0");
    w.objects.objectMove(201, 100, false);
    w.objects.objectUp();
    expect(w.told.steps).toBe(0);

    w.objects.objectDown(200, 100);
    w.objects.objectMove(230, 90, false);
    w.objects.objectMove(260, 80, false);
    expect(w.objects.mark()).toEqual({
      id: "chart:0",
      to: { x: 160, y: 30, w: 200, h: 100 },
    });
    expect(w.box("chart:0")).toEqual(BOX);
    w.objects.objectUp();
    expect(w.box("chart:0")).toEqual({ x: 160, y: 30, w: 200, h: 100 });
    expect(w.objects.mark()).toEqual({ id: "chart:0", to: null });
    expect(w.told.steps).toBe(1);
  });

  test("a handle sizes it: a picture's corner keeps its proportions, a chart's with Shift", () => {
    const w = open();
    w.objects.selectObject("logo");
    expect(w.objects.objectCursor(520, 110)).toBe("nwse-resize");
    w.objects.objectDown(520, 110);
    w.objects.objectMove(620, 110, false);
    w.objects.objectUp();
    expect(w.box("logo")).toEqual({ x: 400, y: 50, w: 200, h: 100 });

    w.objects.selectObject("chart:0");
    w.objects.objectDown(320, 160);
    w.objects.objectMove(420, 160, false);
    w.objects.objectUp();
    expect(w.box("chart:0")).toEqual({ ...BOX, w: 300 });
  });

  test("Esc ends a drag, then the selection", () => {
    const w = open();
    w.objects.objectDown(200, 100);
    w.objects.objectMove(260, 100, false);
    expect(w.objects.key({ key: "Escape" })).toBe(true);
    w.objects.objectUp();
    expect(w.box("chart:0")).toEqual(BOX);
    expect(w.selected()).toBe("chart:0");
    expect(w.objects.key({ key: "Escape" })).toBe(true);
    expect(w.selected()).toBeNull();
    expect(w.objects.key({ key: "Escape" })).toBe(false);
  });

  test("Ctrl+Alt+5 takes the first one from the cells, and then the next", () => {
    const w = open();
    const press = { key: "5", ctrlKey: true, altKey: true };
    expect(w.objects.key(press)).toBe(true);
    expect(w.selected()).toBe("chart:0");
    expect(w.objects.key({ ...press, key: "∞" })).toBe(true);
    expect(w.selected()).not.toBe("chart:0");
    expect(w.objects.key({ key: "5" })).toBe(true);
    w.objects.selectObject(null);
    expect(w.objects.key({ key: "5" })).toBe(false);
  });

  test("another cell, another sheet or its deletion deselects it", () => {
    const w = open();
    w.objects.selectObject("chart:0");
    w.cell(3, 3);
    expect(w.selected()).toBeNull();
    w.objects.selectObject("chart:0");
    w.show(1);
    expect(w.selected()).toBeNull();
    w.show(0);
    w.objects.selectObject("chart:0");
    expect(w.objects.key({ key: "Delete" })).toBe(true);
    expect(w.selected()).toBeNull();
    expect(w.told.steps).toBe(1);
    expect(w.objects.objectCursor(200, 100)).toBeNull();
  });

  test("the keys are its own: arrows move it, Tab goes on, letters do nothing", () => {
    const w = open();
    w.objects.selectObject("chart:0");
    w.objects.key({ key: "ArrowRight" });
    w.objects.key({ key: "ArrowUp", ctrlKey: true });
    expect(w.box("chart:0")).toEqual({ ...BOX, x: 107.5, y: 49.25 });
    expect(w.objects.key({ key: "a" })).toBe(true);
    expect(w.objects.key({ key: "z", metaKey: true })).toBe(false);
    w.objects.key({ key: "Tab" });
    expect(w.selected()).toBe("logo");
    w.objects.key({ key: "Tab", shiftKey: true });
    w.objects.key({ key: "Tab", shiftKey: true });
    // The picture in a cell is passed over.
    expect(w.selected()).toBe("slicer");
    // Each is brought into view.
    expect(w.told.revealed).toEqual(["logo", "chart:0", "slicer"]);
  });

  test("what cannot be moved is selected and stays", () => {
    const w = open();
    expect(w.objects.objectCursor(650, 90)).toBe("default");
    expect(w.objects.objectDown(650, 90)).toBe(true);
    w.objects.objectMove(700, 90, false);
    w.objects.objectUp();
    w.objects.key({ key: "Delete" });
    expect(w.selected()).toBe("slicer");
    expect(w.told.steps).toBe(0);
  });

  test("a picture in a cell is the cell's", () => {
    const w = open();
    expect(w.objects.objectCursor(30, 215)).toBeNull();
    expect(w.objects.objectDown(30, 215)).toBe(false);
  });

  test("a new chart is of the selection, where the engine puts it, selected and in view", () => {
    const w = open();
    expect(w.objects.chartData()).toEqual({
      ok: false,
      message: "there is no number in A1",
    });
    w.select(
      { anchorRow: 0, anchorCol: 0, rows: 4, cols: 3 },
      { row: 2, col: 1 },
    );
    const found = w.objects.chartData();
    if (!found.ok) throw new Error(found.message);
    expect(found.data.names).toBe("B1:C1");
    expect(
      w.objects.addChart({ ...found.data, kind: "bar", title: "Costs" }),
    ).toBe(true);
    expect(w.selected()).toBe("chart:1");
    expect(w.box("chart:1")).toEqual(BESIDE);
    expect(w.told.revealed).toEqual(["chart:1"]);
    expect(w.told.steps).toBe(1);
  });

  test("a new picture is selected, and one brought to the front stays so", () => {
    const w = open();
    w.cell(4, 1);
    expect(w.objects.addPicture(new Uint8Array(30), "logo")).toBe(true);
    expect(w.selected()).toBe("pic#1");
    expect(w.box("pic#1")).toEqual({ x: 48, y: 60, w: 30, h: 10 });
    expect(w.objects.orderObject("front")).toBe(true);
    expect(w.selected()).toBe("pic#1-top");
  });

  test("a refused move leaves it, and draws it there", () => {
    const w = open();
    w.refuse("the sheet is protected");
    w.objects.objectDown(200, 100);
    w.objects.objectMove(260, 100, false);
    const before = w.told.drawn;
    w.objects.objectUp();
    expect(w.box("chart:0")).toEqual(BOX);
    expect(w.told.drawn).toBe(before + 1);
  });
});
