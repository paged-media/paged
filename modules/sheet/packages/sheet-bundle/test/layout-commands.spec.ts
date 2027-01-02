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

// paged.sheet's layout commands (plan G4), the UNIT layer: the real bundle
// on the SDK's in-process host over the recording fake editor, the sheet
// engine real. What each command wrote is read back from the workbook
// version the document's label names.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import { covers } from "@paged-media/test-kit";

import { P, unitEnv, value, type SheetEnv } from "./conformance/env";
import { BOOK_CSV, C, openBook } from "./conformance/scenarios";
import { ENGINE_BUILT } from "./perf/workload";
import { savedWorkbook } from "./saved-workbook";

/** A red square, as a file. */
const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const invoke = (env: SheetEnv, id: string, args: unknown) =>
  env.objects.invoke(`${C}.${id}` as never, args);

describe.skipIf(!ENGINE_BUILT)(
  `paged.sheet layout commands on the fake editor${ENGINE_BUILT ? "" : " (unavailable: the sheet wasm, bash scripts/build-wasm.sh)"}`,
  () => {
    setDefaultTimeout(30_000);
    let env: SheetEnv;
    beforeEach(() => {
      env = unitEnv();
    });
    afterEach(() => env.dispose());

    it("importCsv — delimited text becomes a one-sheet workbook; nothing readable is refused", async () => {
      covers("command:media.paged.sheet.command.importCsv");
      expect(
        await invoke(env, "importCsv", { text: BOOK_CSV, name: "book.csv" }),
      ).toBe(`${P}/workbook/main`);
      expect(await value(env, `${P}/workbook/main`, "sheets")).toEqual([
        "book",
      ]);
      expect(await value(env, `${P}/cell/book!A4`, "value")).toBe("Figs");
    });

    it("mergeCells / unmergeCells — the engine's merge, one version each", async () => {
      covers(
        "command:media.paged.sheet.command.mergeCells",
        "command:media.paged.sheet.command.unmergeCells",
      );
      await openBook(env);
      const m = env.mark();
      await invoke(env, "mergeCells", { range: "book!A1:B1" });
      expect(env.mutationsSince(m).map((x) => x.op)).toEqual([
        "setDocumentMetadata",
      ]);
      expect((await savedWorkbook(env)).sheet).toContain(
        '<mergeCell ref="A1:B1"/>',
      );
      expect(await invoke(env, "unmergeCells", { range: "book!A1:B1" })).toBe(
        1,
      );
      expect((await savedWorkbook(env)).sheet).not.toContain("<mergeCell ");
      await expect(
        invoke(env, "mergeCells", { range: "nosheet!A1:B1" }),
      ).rejects.toThrow(/no sheet/);
    });

    it("duplicateSheet / moveSheet — the copy is named and stands beside; one version each", async () => {
      covers(
        "command:media.paged.sheet.command.duplicateSheet",
        "command:media.paged.sheet.command.moveSheet",
      );
      await openBook(env);
      const sheets = () => value(env, `${P}/workbook/main`, "sheets");
      const m = env.mark();
      expect(await invoke(env, "duplicateSheet", { sheet: "book" })).toBe(
        `${P}/sheet/book%20(2)`,
      );
      expect(env.mutationsSince(m).map((x) => x.op)).toEqual([
        "setDocumentMetadata",
      ]);
      expect(await sheets()).toEqual(["book", "book (2)"]);
      expect(await value(env, `${P}/cell/book%20(2)!A2`, "value")).toBe(
        "Apples",
      );
      await invoke(env, "moveSheet", { sheet: "book", to: 1 });
      expect(await sheets()).toEqual(["book (2)", "book"]);
      await expect(
        invoke(env, "moveSheet", { sheet: "book", to: 2 }),
      ).rejects.toThrow(/the last of 2 sheets is 1/);
      await expect(
        invoke(env, "duplicateSheet", { sheet: "nosheet" }),
      ).rejects.toThrow(/no sheet named "nosheet"/);
    });

    it("setPrintArea / clearPrintArea — what the sheet prints, a name of the file", async () => {
      covers(
        "command:media.paged.sheet.command.setPrintArea",
        "command:media.paged.sheet.command.clearPrintArea",
      );
      await openBook(env);
      await invoke(env, "setPrintArea", {
        sheet: "book",
        ranges: ["A1:A4", "book!B1:B4"],
      });
      expect((await savedWorkbook(env)).workbook).toMatch(
        /<definedName name="_xlnm\.Print_Area" localSheetId="0"[^>]*>book!\$A\$1:\$A\$4,book!\$B\$1:\$B\$4</,
      );
      await expect(
        invoke(env, "setPrintArea", { sheet: "book", ranges: [] }),
      ).rejects.toThrow(/ranges names no range/);
      await invoke(env, "clearPrintArea", { sheet: "book" });
      expect((await savedWorkbook(env)).workbook).not.toContain("Print_Area");
      await expect(
        invoke(env, "place", { source: "printArea", ref: "book" }),
      ).rejects.toThrow(/has no print area/);
    });

    it("setPageSetup / pageSetup / printPages — how the sheet prints, and its pages", async () => {
      covers(
        "command:media.paged.sheet.command.setPageSetup",
        "command:media.paged.sheet.command.pageSetup",
        "command:media.paged.sheet.command.printPages",
      );
      await openBook(env);
      const sheet = "book";
      const before = await invoke(env, "pageSetup", { sheet });
      expect(before).toMatchObject({ orientation: "portrait", fit: null });
      const m = env.mark();
      await invoke(env, "setPageSetup", {
        sheet,
        setup: {
          orientation: "landscape",
          fit: { wide: 1, tall: 0 },
          titles: { rows: "1:1" },
        },
      });
      expect(env.mutationsSince(m).map((x) => x.op)).toEqual([
        "setDocumentMetadata",
      ]);
      const saved = await savedWorkbook(env);
      expect(saved.sheet).toMatch(/<pageSetup [^>]*orientation="landscape"/);
      expect(saved.workbook).toContain("book!$1:$1");
      const pages = (await invoke(env, "printPages", {
        sheet,
        ranges: ["A1:B2"],
      })) as { width: number; height: number }[];
      expect(pages).toMatchObject([{ sheet, rows: [0, 1], cols: [0, 1] }]);
      expect(pages[0]!.width).toBeGreaterThan(pages[0]!.height);
      await expect(
        invoke(env, "setPageSetup", { sheet, setup: { scale: 5 } }),
      ).rejects.toThrow(/10/);
      await expect(
        invoke(env, "setPageSetup", { sheet, setup: { scael: 50 } }),
      ).rejects.toThrow(/unknown field `scael`/);
      await expect(
        invoke(env, "pageSetup", { sheet: "nosheet" }),
      ).rejects.toThrow(/no sheet named "nosheet"/);
      // What is read can be set.
      await invoke(env, "setPageSetup", { sheet, setup: before });
      expect(await invoke(env, "pageSetup", { sheet })).toEqual(before);
    });

    it("addChart / addPicture / setObjectBox / orderObject / deleteObject / listObjects — one version each", async () => {
      covers(
        "command:media.paged.sheet.command.addChart",
        "command:media.paged.sheet.command.addPicture",
        "command:media.paged.sheet.command.setObjectBox",
        "command:media.paged.sheet.command.orderObject",
        "command:media.paged.sheet.command.deleteObject",
        "command:media.paged.sheet.command.listObjects",
      );
      await openBook(env);
      const sheet = "book";
      const on = () => invoke(env, "listObjects", { sheet });
      expect(await on()).toEqual([]);
      const m = env.mark();
      const box = { x: 200, y: 20, width: 240, height: 160 };
      const chart = await invoke(env, "addChart", {
        sheet,
        values: "B2:B3",
        categories: "A2:A3",
        kind: "column",
        box,
      });
      expect(chart).toBe("chart:0");
      const dot = await invoke(env, "addPicture", {
        sheet,
        bytes: DOT,
        name: "Dot",
        cell: "B2",
        width: 12,
      });
      await invoke(env, "setObjectBox", {
        sheet,
        object: dot,
        x: 10,
        y: 12,
        width: 30,
        height: 40,
      });
      const back = await invoke(env, "orderObject", {
        sheet,
        object: dot,
        to: "back",
      });
      expect(env.mutationsSince(m).map((x) => x.op)).toEqual(
        Array(4).fill("setDocumentMetadata"),
      );
      expect(await on()).toMatchObject([
        { id: back, kind: "picture", name: "Dot", order: 0 },
        { id: chart, kind: "chart", order: 1 },
      ]);
      expect((await savedWorkbook(env)).sheet).toContain("<drawing ");
      for (const object of [back, chart])
        expect(await invoke(env, "deleteObject", { sheet, object })).toBe(0);
      expect(await on()).toEqual([]);
      await expect(
        invoke(env, "deleteObject", { sheet, object: chart }),
      ).rejects.toThrow(/chart:0/);
      await expect(
        invoke(env, "addPicture", { sheet, bytes: "AAAA", cell: "A1" }),
      ).rejects.toThrow(/picture/);
    });

    it("exportPdf — refused as printPages is, and without an engine that writes one", async () => {
      covers("command:media.paged.sheet.command.exportPdf");
      await openBook(env);
      await expect(
        invoke(env, "exportPdf", { sheet: "nosheet" }),
      ).rejects.toThrow(/no sheet named "nosheet"/);
      await expect(
        invoke(env, "exportPdf", { ranges: ["A1:B2"] }),
      ).rejects.toThrow(/say which/);
      await expect(invoke(env, "exportPdf", {})).rejects.toThrow(
        /writes no PDF/,
      );
    });

    it("setBorders — every cell's edges, or the outline only", async () => {
      covers("command:media.paged.sheet.command.setBorders");
      await openBook(env);
      await invoke(env, "setBorders", { range: "book!A1:B2" });
      expect((await savedWorkbook(env)).styles).toContain(
        '<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom>',
      );
      await invoke(env, "setBorders", {
        range: "book!A3:B4",
        edges: "bottom",
        style: "double",
      });
      expect((await savedWorkbook(env)).styles).toMatch(
        /<border><left\/><right\/><top\/><bottom style="double">/,
      );
    });

    it("setColumnWidth / setRowHeight — sizes set, and cleared without a size", async () => {
      covers(
        "command:media.paged.sheet.command.setColumnWidth",
        "command:media.paged.sheet.command.setRowHeight",
      );
      await openBook(env);
      await invoke(env, "setColumnWidth", {
        sheet: "book",
        first: 1,
        size: 18,
      });
      await invoke(env, "setRowHeight", { sheet: "book", first: 0, size: 24 });
      let x = await savedWorkbook(env);
      expect(x.sheet).toMatch(/<col min="2" max="2" width="18"/);
      expect(x.sheet).toMatch(/<row r="1"[^>]*ht="24"/);
      await invoke(env, "setColumnWidth", { sheet: "book", first: 1 });
      x = await savedWorkbook(env);
      expect(x.sheet).not.toContain("<col ");
      await expect(
        invoke(env, "setColumnWidth", { sheet: "book", first: 2, last: 1 }),
      ).rejects.toThrow(/invalidValue/);
    });
  },
);
