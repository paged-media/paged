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

// Nothing a person typed is lost, and nothing lands in a cell they did not
// mean (sheet ADR 551): the edges of the sheet, a cut, an edit that is still
// open, and an entry the workbook does not take.

import { describe, expect, it } from "bun:test";

import { MAX_COL, MAX_ROW } from "../../sheet-host-model/src";
import {
  advance,
  clampCell,
  collapsed,
  extendTo,
  movedArea,
  moveBy,
} from "../src/grid-nav";
import { ENGINE_BUILT, openCells, settled } from "./cells-kit";

const LAST = { row: MAX_ROW, col: MAX_COL };

describe("the edges of the sheet [sheet.grid.keyboard]", () => {
  it("an arrow, Tab and Enter stay on the last row and column", () => {
    const corner = collapsed(LAST);
    expect(moveBy(corner, 1, 0, false).active).toEqual(LAST);
    expect(moveBy(corner, 0, 1, false).active).toEqual(LAST);
    expect(moveBy(corner, 30, 30, true).focus).toEqual(LAST);
    expect(advance(corner, "down").active).toEqual(LAST);
    expect(advance(corner, "right").active).toEqual(LAST);
    expect(extendTo(corner, { row: 1e9, col: 1e9 }).focus).toEqual(LAST);
    expect(clampCell({ row: -3, col: 1e6 })).toEqual({ row: 0, col: MAX_COL });
  });

  it("a dragged block stops with its last cell at the edge", () => {
    const block = { anchorRow: 5, anchorCol: 5, rows: 3, cols: 2 };
    const from = { row: 5, col: 5 };
    expect(movedArea(block, from, LAST)).toEqual({
      ...block,
      anchorRow: MAX_ROW - 2,
      anchorCol: MAX_COL - 1,
    });
    expect(movedArea(block, { row: 7, col: 6 }, { row: 0, col: 0 })).toEqual({
      ...block,
      anchorRow: 0,
      anchorCol: 0,
    });
  });

  it.skipIf(!ENGINE_BUILT)(
    "what is typed in the last row stays in the sheet",
    async () => {
      const c = await openCells();
      c.select("A1048576");
      c.type("end");
      c.type("again");
      expect(c.s.activeCell()).toEqual({ row: MAX_ROW, col: 0 });
      expect(c.input("A1048576")).toBe("again");
      expect(c.s.sheets()[0]!.rows).toBe(MAX_ROW + 1);
    },
  );

  it.skipIf(!ENGINE_BUILT)(
    "a paste that does not fit is refused whole, with the reason",
    async () => {
      const c = await openCells();
      c.clip.payload = { text: "1\n2\n3" };
      c.select("B1048575");
      const r = await c.s.pasteAtSelection();
      expect(r.ok).toBe(false);
      expect(c.input("B1048575")).toBe("");
      expect(c.s.notice()?.text).toContain("past the last row or column");
      // One row higher it fits.
      c.select("B1048574");
      expect((await c.s.pasteAtSelection()).ok).toBe(true);
      expect(c.input("B1048576")).toBe("3");
    },
  );
});

describe.skipIf(!ENGINE_BUILT)("a cut [sheet.edit.clipboard]", () => {
  it("empties the sheet it was made on, not the one it is pasted on", async () => {
    const c = await openCells();
    c.s.addSheet("Two");
    c.set({ B2: "moved" }, 0);
    c.set({ B2: "stays" }, 1);
    c.s.setFrameSheet(0);
    c.select("B2");
    await c.press("cut");
    c.s.setFrameSheet(1);
    c.select("D5");
    await c.press("paste");
    expect(c.input("B2", 0)).toBe("");
    expect(c.inputs("B2 D5", 1)).toEqual(["stays", "moved"]);
    await c.press("undo");
    expect(c.input("B2", 0)).toBe("moved");
    expect(c.inputs("B2 D5", 1)).toEqual(["stays", ""]);
  });

  it("is over once something else is copied", async () => {
    const c = await openCells();
    c.set({ A1: "first", B1: "second" });
    c.select("A1");
    await c.press("cut");
    c.select("B1");
    await c.press("copy");
    c.select("C1");
    await c.press("paste");
    expect(c.inputs("A1 B1 C1")).toEqual(["first", "second", "second"]);
    // Also when the other copy was made in another program.
    c.select("A1");
    await c.press("cut");
    c.clip.payload = { text: "from elsewhere" };
    c.select("D1");
    await c.press("paste");
    expect(c.inputs("A1 D1")).toEqual(["first", "from elsewhere"]);
  });

  it("is over after Escape, an entry or a change of the rows", async () => {
    const c = await openCells();
    c.set({ A1: "one", A2: "two", A3: "three" });
    c.select("A3");
    await c.press("cut", "Escape");
    c.select("C1");
    await c.press("paste");
    expect(c.inputs("A3 C1")).toEqual(["three", "three"]);
    c.select("A3");
    await c.press("cut");
    c.select("E1");
    c.type("typed");
    c.select("C2");
    await c.press("paste");
    expect(c.inputs("A3 C2")).toEqual(["three", "three"]);
    c.select("A3");
    await c.press("cut");
    c.select("A1");
    expect(c.s.structuralEdit("insertRows").ok).toBe(true);
    c.select("C5");
    await c.press("paste");
    expect(c.inputs("A1 A2 A3 A4 C5")).toEqual([
      "",
      "one",
      "two",
      "three",
      "three",
    ]);
  });

  it("is moved whole: Paste Special says so and changes nothing", async () => {
    const c = await openCells();
    c.set({ A1: "5" });
    c.select("A1");
    await c.press("cut");
    c.select("B1");
    const r = await c.s.pasteAtSelection({ what: "values" });
    expect(r).toMatchObject({ ok: false });
    expect(c.inputs("A1 B1")).toEqual(["5", ""]);
    await c.press("paste");
    expect(c.inputs("A1 B1")).toEqual(["", "5"]);
  });
});

describe.skipIf(!ENGINE_BUILT)(
  "an edit that is still open [sheet.edit.cells]",
  () => {
    it("is kept in its cell before rows, columns or cells change", async () => {
      const c = await openCells();
      c.set({ A1: "above", A2: "old", A3: "below" });
      c.select("A2");
      c.s.beginCellEdit("typed", "enter");
      c.select("A1");
      expect(c.s.structuralEdit("insertRows").ok).toBe(true);
      expect(c.s.isCellEditing()).toBe(false);
      expect(c.inputs("A1 A2 A3 A4")).toEqual(["", "above", "typed", "below"]);

      c.select("B1");
      c.s.beginCellEdit("7", "enter");
      c.select("B1", "B3");
      expect(c.s.fillDown().ok).toBe(true);
      expect(c.inputs("B1 B2 B3")).toEqual(["7", "7", "7"]);

      c.select("C1");
      c.s.beginCellEdit("gone", "enter");
      expect(c.s.clearSelection().ok).toBe(true);
      expect(c.input("C1")).toBe("");

      c.select("D1");
      c.s.beginCellEdit("copied", "enter");
      expect((await c.s.copySelection()).ok).toBe(true);
      expect(c.input("D1")).toBe("copied");
      c.s.beginCellEdit("before", "enter");
      c.select("D2");
      expect((await c.s.pasteAtSelection()).ok).toBe(true);
      expect(c.inputs("D1 D2")).toEqual(["before", "copied"]);
    });

    it("stops the change when its cell does not take it", async () => {
      const c = await openCells();
      c.set({ A1: "above", A2: "old" });
      c.select("A2");
      c.s.beginCellEdit("=1+*2", "enter");
      for (const change of [
        () => c.s.structuralEdit("insertRows"),
        () => c.s.clearSelection(),
        () => c.s.fillDown(),
      ]) {
        c.s.beginCellEdit("=1+*2", "enter");
        expect(change().ok).toBe(false);
        c.s.answerEntryAlert("retry");
        expect(c.s.cellEditState()?.text).toBe("=1+*2");
      }
      expect(c.inputs("A1 A2")).toEqual(["above", "old"]);
    });
  },
);

describe.skipIf(!ENGINE_BUILT)(
  "an entry the workbook does not take [sheet.edit.typed-entry]",
  () => {
    it("says what is wrong with a formula and gives the text back", async () => {
      const c = await openCells();
      c.set({ A1: "old" });
      c.select("A1");
      c.s.beginCellEdit("=1+*2", "enter");
      expect(c.s.commitCellEdit()).toBe(false);
      const alert = c.s.entryAlert();
      expect(alert).toMatchObject({ style: "stop", title: "Formula" });
      expect(alert?.message).not.toContain("bytes");
      expect(c.input("A1")).toBe("old");
      c.s.answerEntryAlert("retry");
      expect(c.s.cellEditState()).toMatchObject({
        sheet: 0,
        row: 0,
        col: 0,
        text: "=1+*2",
      });
      expect(c.s.setCellEditText("=1+2")).toBe(true);
      expect(c.s.commitCellEdit()).toBe(true);
      expect(c.shown("A1")).toBe("3");
    });

    it("keeps the sheet of its question when another one is shown", async () => {
      const c = await openCells();
      c.s.addSheet("Two");
      c.s.setFrameSheet(0);
      c.set({ B2: "keep" }, 1);
      const ask = (errorStyle: "stop" | "warning") => {
        c.s.setFrameSheet(0);
        c.s.state().engine!.setValidation!(0, "B2", {
          type: "whole",
          operator: "lessThan",
          formula1: "10",
          errorStyle,
        });
        c.select("B2");
        c.type("99");
        expect(c.s.entryAlert()).not.toBeNull();
        c.s.setFrameSheet(1);
      };
      ask("warning");
      c.s.answerEntryAlert("yes");
      expect([c.input("B2", 0), c.input("B2", 1)]).toEqual(["99", "keep"]);
      ask("stop");
      c.s.answerEntryAlert("retry");
      expect(c.s.state().activeSheet).toBe(0);
      expect(c.s.cellEditState()).toMatchObject({ sheet: 0, text: "99" });
      c.s.cancelCellEdit();
      await settled();
      expect(c.input("B2", 1)).toBe("keep");
    });
  },
);
