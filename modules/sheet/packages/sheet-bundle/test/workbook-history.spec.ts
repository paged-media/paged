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

// The one history of a workbook that is a document of its own (sheet ADR
// 545): a sheet, rows, a chart and a filter are taken back like a cell's
// entry, and nothing that came before is forgotten.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";

import type { FormatStep } from "../src/document-memory";
import { editJournal } from "../src/edit-journal";
import { contributeObjectModel } from "../src/object-model";
import { createWorkbookSession, type WorkbookSession } from "../src/session";
import {
  betweenVersions,
  movedSheet,
  renumbering,
  withoutSheet,
} from "../src/sheet-tabs";
import { fakeBundleHost } from "./fake-host";
import { ENGINE_BUILT, openHost, sheetHost } from "./perf/workload";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

const edit = (row: number, nextInput: string, prevInput = "") => ({
  sheet: 0,
  row,
  col: 0,
  prevInput,
  nextInput,
});

describe("the undo journal", () => {
  it("takes a step back whole and drops what was undone at the next change", () => {
    const j = editJournal();
    j.keep([edit(0, "a"), edit(1, "b")], null, 1);
    j.keep([edit(0, "c", "a")], null, 2);
    expect(j.nextRev("undo")).toBe(2);
    j.next("undo")!.done();
    const both = j.next("undo")!;
    expect(both.entries.map((e) => [e.row, e.prev, e.next])).toEqual([
      [1, "", "b"],
      [0, "", "a"],
    ]);
    both.done();
    expect(j.next("undo")).toBeNull();
    expect(j.next("redo")!.entries.map((e) => e.next)).toEqual(["a", "b"]);
    j.keep([edit(4, "z")], null, 3);
    expect(j.canRedo).toBe(false);
    expect(j.nextRev("undo")).toBe(3);
  });

  it("lets the oldest steps go when the workbooks in them grow too large", () => {
    const whole = (bytes: number): FormatStep => ({
      undo() {},
      redo() {},
      bytes,
    });
    const j = editJournal(100);
    j.keep([edit(0, "a")], null, 1);
    j.keep([], whole(60), 2);
    j.keep([edit(0, "b", "a")], null, 3);
    expect(j.cursor).toBe(3);
    j.keep([], whole(60), 4);
    // The first workbook and what came before it went.
    expect(j.cursor).toBe(2);
    j.next("undo")!.done();
    expect(j.nextRev("undo")).toBe(3);
    // One step alone is never too large to keep.
    const one = editJournal(100);
    one.keep([], whole(500), 1);
    expect(one.cursor).toBe(1);
  });

  it("keeps a later step apart from the ones that came back", () => {
    const j = editJournal();
    j.keep([edit(0, "a")], null, 1);
    const back = editJournal();
    back.restore(j.aside());
    back.keep([edit(1, "b")], null, 2);
    expect(back.next("undo")!.entries).toHaveLength(1);
  });
});

describe("the sheets' ids after a change", () => {
  const of = (to: (id: number) => number | null) => [0, 1, 2, 3].map(to);
  it("moves the ones between, and closes the gap of a deleted one", () => {
    expect(of(movedSheet(0, 2))).toEqual([2, 0, 1, 3]);
    expect(of(movedSheet(3, 1))).toEqual([0, 2, 3, 1]);
    expect(of(withoutSheet(1))).toEqual([0, null, 1, 2]);
  });

  it("follows what the engine says a write did", () => {
    const after = (r: Parameters<typeof renumbering>[0]) => of(renumbering(r));
    expect(after({ change: "moved", from: 0, to: 2 })).toEqual([2, 0, 1, 3]);
    expect(after({ change: "deleted", sheet: 1 })).toEqual([0, null, 1, 2]);
    expect(after({ change: "inserted", sheet: 1 })).toEqual([0, 2, 3, 4]);
  });

  it("follows the sheets from one version to another by their names", () => {
    const four = ["A", "B", "C", "D"];
    const to = (now: string[]) => {
      const renumber = betweenVersions(four, now);
      return renumber && of(renumber);
    };
    expect(to([...four])).toBeNull();
    expect(to(["B", "C", "A", "D"])).toEqual([2, 0, 1, 3]);
    expect(to(["new", "A", "B", "C", "D"])).toEqual([1, 2, 3, 4]);
    expect(to(["A", "C", "D"])).toEqual([0, null, 1, 2]);
    // Renamed, alone and after a move.
    expect(to(["A", "B", "See", "D"])).toEqual([0, 1, 2, 3]);
    expect(to(["See", "A", "B", "D"])).toEqual([1, 2, 0, 3]);
    // One of the two new names was C: nothing says which.
    expect(to(["A", "B", "See", "Sea", "D"])).toEqual([0, 1, null, 4]);
  });
});

describe.skipIf(!built)(
  `the history of a workbook${built ? "" : " (unavailable: the sheet wasm)"}`,
  () => {
    const INPUTS = 0;

    async function workbook(): Promise<WorkbookSession> {
      const session = createWorkbookSession(
        fakeBundleHost({
          supports: () => false,
          document: {},
          clipboard: { read: async () => ({ text: "7\n9" }) as never },
          log: {
            debug() {},
            info() {},
            warn() {},
            error(...args: unknown[]) {
              throw new Error(args.map(String).join(" "));
            },
          } as never,
        }),
        { detached: true },
      );
      await session.newWorkbook();
      return session;
    }
    const sheets = (s: WorkbookSession) => s.sheets().map((x) => x.name);
    const input = (s: WorkbookSession, sheet: number, row: number, col = 0) =>
      s.state().engine!.getCellInput(sheet, row, col);
    const shown = (s: WorkbookSession, sheet: number, row: number, col = 0) => {
      const lines = s.state().engine!.exportCsv!(sheet, {} as never);
      return lines.split(/\r?\n/)[row]!.split(",")[col];
    };

    it("undoes an entry made before rows were inserted, and redoes both", async () => {
      const s = await workbook();
      s.renameSheet(INPUTS, "Inputs");
      expect(s.addSheet("Report").ok).toBe(true);
      const REPORT = s.state().activeSheet!;
      s.editCell(INPUTS, 0, 0, "5");
      s.editCell(INPUTS, 1, 0, "10");
      s.editCell(REPORT, 1, 1, "=SUM(Inputs!A1:A2)");
      s.setActiveSheet(INPUTS);
      const sum = () => shown(s, REPORT, 1, 1);
      expect(sum()).toBe("15");

      const engine = s.state().engine!;
      // 7 and 9 over A1:A2 in one action.
      s.setGridSelection(0, 0, 2, 1);
      expect((await s.pasteAtSelection()).ok).toBe(true);
      expect(sum()).toBe("16");
      s.setGridSelection(0, 0, 1, 1);
      expect(s.structuralEdit("insertRows").ok).toBe(true);
      expect(input(s, REPORT, 1, 1)).toBe("=SUM(Inputs!A2:A3)");
      s.editCell(INPUTS, 2, 0, "=A2*2");
      expect(sum()).toBe("21");

      expect(s.undoCellEdit()).toBe(true);
      expect(sum()).toBe("16");
      expect(s.undoCellEdit()).toBe(true);
      expect(input(s, REPORT, 1, 1)).toBe("=SUM(Inputs!A1:A2)");
      expect(s.state().engine).toBe(engine);
      expect(s.undoCellEdit()).toBe(true);
      expect(input(s, INPUTS, 1)).toBe("10");
      for (let i = 0; i < 3; i++) expect(s.redoCellEdit()).toBe(true);
      expect(sum()).toBe("21");
      expect(input(s, REPORT, 1, 1)).toBe("=SUM(Inputs!A2:A3)");
      s.dispose();
    });

    it("brings a deleted sheet back with its cells, its name and its place", async () => {
      const s = await workbook();
      s.addSheet("Two");
      s.addSheet("Three");
      s.editCell(1, 0, 0, "kept");
      s.editCell(2, 0, 0, "=Two!A1");
      s.setActiveSheet(1);
      expect(s.deleteSheet(1).ok).toBe(true);
      expect(sheets(s)).toEqual(["Sheet1", "Three"]);
      expect(s.undoCellEdit()).toBe(true);
      expect(sheets(s)).toEqual(["Sheet1", "Two", "Three"]);
      expect(s.state().activeSheet).toBe(1);
      expect(input(s, 2, 0)).toBe("=Two!A1");
      expect(shown(s, 2, 0)).toBe("kept");
      expect(s.redoCellEdit()).toBe(true);
      expect(sheets(s)).toEqual(["Sheet1", "Three"]);
      s.dispose();
    });

    it("takes back a copied and a moved sheet, each formula reading its own", async () => {
      const s = await workbook();
      s.addSheet("Two");
      s.editCell(0, 0, 0, "1");
      s.editCell(1, 0, 0, "=Sheet1!A1+1");
      expect(s.duplicateSheet(0).ok).toBe(true);
      expect(sheets(s)).toEqual(["Sheet1", "Sheet1 (2)", "Two"]);
      expect(s.state().activeSheet).toBe(1);
      expect(s.moveSheet(2, 0).ok).toBe(true);
      expect(sheets(s)).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      // The copy is still the one on show.
      expect(s.state().activeSheet).toBe(2);
      expect(shown(s, 0, 0)).toBe("2");
      s.undoCellEdit();
      expect(sheets(s)).toEqual(["Sheet1", "Sheet1 (2)", "Two"]);
      expect(s.state().activeSheet).toBe(1);
      s.undoCellEdit();
      expect(sheets(s)).toEqual(["Sheet1", "Two"]);
      expect(shown(s, 1, 0)).toBe("2");
      while (s.redoCellEdit());
      expect(sheets(s)).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      s.dispose();
    });

    it("takes back a sheet's name, a sheet added and the iteration setting", async () => {
      const s = await workbook();
      s.renameSheet(0, "First");
      s.addSheet("Second");
      s.setIterative(true);
      expect(s.calcSettings()?.iterative).toBe(true);
      s.undoCellEdit();
      expect(s.calcSettings()?.iterative).toBe(false);
      s.undoCellEdit();
      expect(sheets(s)).toEqual(["First"]);
      expect(s.state().activeSheet).toBe(0);
      s.undoCellEdit();
      expect(sheets(s)).toEqual(["Sheet1"]);
      while (s.redoCellEdit());
      expect(sheets(s)).toEqual(["First", "Second"]);
      expect(s.state().activeSheet).toBe(1);
      expect(s.calcSettings()?.iterative).toBe(true);
      s.dispose();
    });

    it("takes back a chart and counts it as a change", async () => {
      const s = await workbook();
      for (const [row, v] of ["4", "8", "15"].entries())
        s.editCell(0, row, 0, v);
      const before = s.editRevision();
      expect(s.authorChart("A1:A3", "", "column", "Sales").ok).toBe(true);
      expect(s.editRevision()).toBeGreaterThan(before);
      expect(s.listCharts()).toHaveLength(1);
      s.undoCellEdit();
      expect(s.listCharts()).toHaveLength(0);
      expect(input(s, 0, 2)).toBe("15");
      s.redoCellEdit();
      expect(s.listCharts()).toHaveLength(1);
      s.dispose();
    });
  },
);

describe.skipIf(!ENGINE_BUILT)(
  `objects of a workbook of its own${ENGINE_BUILT ? "" : " (unavailable: the engine and sheet wasm)"}`,
  () => {
    const P = "plugin:media.paged.sheet";

    it("a batch, a command and a typed entry share one history, no document asked", async () => {
      const h = await openHost();
      const host = sheetHost(h);
      const s = createWorkbookSession(host, { detached: true });
      const om = contributeObjectModel(host, s);
      await s.newWorkbook();
      s.editCell(0, 0, 0, "4");
      const made = await h.objects.batch([
        { op: "create", kind: `${P}/sheet`, props: { name: "Report" } },
        {
          op: "set",
          address: `${P}/cell/Sheet1!A2`,
          path: "input",
          value: "=A1*2",
        },
      ] as never);
      expect(made).toMatchObject({
        applied: true,
        created: [`${P}/sheet/Report`],
      });
      await h.objects.invoke("media.paged.sheet.command.insertRows", {
        sheet: "Sheet1",
        at: 0,
        count: 1,
      });
      const names = () => s.sheets().map((x) => x.name);
      const input = (row: number) => s.state().engine!.getCellInput(0, row, 0);
      expect(input(2)).toBe("=A2*2");
      s.undoCellEdit();
      expect(input(1)).toBe("=A1*2");
      s.undoCellEdit();
      expect(names()).toEqual(["Sheet1"]);
      expect(input(0)).toBe("4");
      s.undoCellEdit();
      expect(input(0)).toBe("");
      expect(s.undoCellEdit()).toBe(false);
      while (s.redoCellEdit());
      expect(names()).toEqual(["Sheet1", "Report"]);
      expect(input(2)).toBe("=A2*2");
      // A batch refused halfway leaves the workbook and its history alone.
      const revision = s.editRevision();
      const bad = await h.objects.batch([
        {
          op: "set",
          address: `${P}/cell/Sheet1!A9`,
          path: "input",
          value: "x",
        },
        { op: "delete", address: `${P}/sheet/Nope` },
      ] as never);
      expect(bad.applied).toBe(false);
      expect(input(8)).toBe("");
      expect(s.canRedoCellEdit()).toBe(false);
      expect(names()).toEqual(["Sheet1", "Report"]);
      expect(s.undoCellEdit()).toBe(true);
      expect(input(1)).toBe("=A1*2");
      expect(s.editRevision()).toBeGreaterThanOrEqual(revision);
      om.dispose();
      s.dispose();
      h.dispose();
    });

    it("the commands that copy, move and print a sheet are one step each", async () => {
      const h = await openHost();
      const host = sheetHost(h);
      const s = createWorkbookSession(host, { detached: true });
      const om = contributeObjectModel(host, s);
      await s.newWorkbook();
      const run = (name: string, args: Record<string, unknown>) =>
        h.objects.invoke(`media.paged.sheet.command.${name}`, args as never);
      const names = () => s.sheets().map((x) => x.name);
      // A sheet without one answers with an error, not with none.
      const printed = () => {
        try {
          return s.state().engine!.printAreas!(0).map((area) => area.range);
        } catch {
          return [];
        }
      };
      s.addSheet("Two");
      s.editCell(1, 0, 0, "on Two");
      // "Two" is on show, and stays so wherever it stands.
      expect(s.state().activeSheet).toBe(1);

      expect(await run("duplicateSheet", { sheet: "Sheet1" })).toBe(
        `${P}/sheet/Sheet1%20(2)`,
      );
      expect(names()).toEqual(["Sheet1", "Sheet1 (2)", "Two"]);
      expect(s.state().activeSheet).toBe(2);
      await run("moveSheet", { sheet: "Two", to: 0 });
      expect(names()).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      expect(s.state().activeSheet).toBe(0);
      await run("setPrintArea", { sheet: "Two", ranges: ["A1:B2", "D1:D9"] });
      expect(printed()).toEqual(["A1:B2", "D1:D9"]);
      await run("clearPrintArea", { sheet: "Two" });
      expect(printed()).toEqual([]);

      s.undoCellEdit();
      expect(printed()).toEqual(["A1:B2", "D1:D9"]);
      s.undoCellEdit();
      expect(printed()).toEqual([]);
      expect(names()).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      s.undoCellEdit();
      expect(names()).toEqual(["Sheet1", "Sheet1 (2)", "Two"]);
      expect(s.state().activeSheet).toBe(2);
      s.undoCellEdit();
      expect(names()).toEqual(["Sheet1", "Two"]);
      expect(s.state().activeSheet).toBe(1);
      expect(s.state().engine!.getCellInput(1, 0, 0)).toBe("on Two");
      for (let i = 0; i < 4; i++) expect(s.redoCellEdit()).toBe(true);
      expect(names()).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      expect(printed()).toEqual([]);

      // One that is refused is no step.
      await expect(run("moveSheet", { sheet: "Two", to: 3 })).rejects.toThrow(
        /the last of 3 sheets is 2/,
      );
      await expect(run("duplicateSheet", { sheet: "Nope" })).rejects.toThrow(
        /no sheet named "Nope"/,
      );
      expect(names()).toEqual(["Two", "Sheet1", "Sheet1 (2)"]);
      s.undoCellEdit();
      expect(printed()).toEqual(["A1:B2", "D1:D9"]);
      om.dispose();
      s.dispose();
      h.dispose();
    });
  },
);
