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

// The commands only a workbook's application has, over the real engine: the
// zoom, naming a sheet, AutoFit and what is printed.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";
import type {
  CommandContribution,
  KeybindingContribution,
  PanelContribution,
} from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { contributeApplication } from "../src/application";
import { contributeGridCommands } from "../src/grid-commands";
import { chartOnShow } from "../src/sheet-tabs";
import { createWorkbookSession } from "../src/session";
import { fakeBundleHost } from "./fake-host";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));
const C = "media.paged.sheet.command";

/** The smallest picture: one black pixel. */
const PIXEL = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

async function application(active = true) {
  const commands = new Map<string, CommandContribution>();
  const keys: KeybindingContribution[] = [];
  const panels: PanelContribution[] = [];
  const contexts: (string | null)[] = [];
  const refusals: string[] = [];
  const off = { dispose() {} };
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    document: { onDidOpen: () => off },
    widgets: FALLBACK_WIDGETS,
    supports: (f) =>
      f === "shell.documentContext@1" || f === "shell.pickFile@1",
    contribute: {
      command: (c) => (commands.set(c.id, c), off),
      keybinding: (c) => (keys.push(c), off),
      panel: (c) => (panels.push(c), off),
    },
    shell: {
      setDocumentContext: (id) => contexts.push(id) > 0,
      pickFile: async () => [
        { name: "dot.png", mimeType: "image/png", bytes: PIXEL.slice() },
      ],
    },
    text: {
      // Half the size a letter.
      measureStrings: async (_family, _style, texts, size) =>
        texts.map((text) => ({
          advance: text.length * size * 0.5,
          ascender: size,
          descender: size * -0.25,
        })),
    },
  });
  const session = createWorkbookSession(host, { detached: true });
  const open = () => session.state().engine !== null;
  const refused = (what: string, why: string) =>
    void refusals.push(`${what}: ${why}`);
  const app = contributeApplication(host, session, {
    active,
    workbookIsOpen: open,
    refused,
  });
  const shown = () => open() && app.ui.shown().printing === null;
  contributeGridCommands(
    host,
    session,
    { cells: () => shown() && !chartOnShow(session), sheet: shown },
    refused,
  );
  app.begin();
  const run = async (id: string) => {
    const c = commands.get(`${C}.${id}`)!;
    const may = typeof c.when === "function" ? c.when({} as never) : true;
    if (!may) return false;
    await c.handler({} as never);
    return true;
  };
  return { session, app, run, keys, panels, contexts, refusals };
}

describe("a workbook's application", () => {
  it("offers on a chart sheet what acts on a sheet, and nothing of cells", async () => {
    const a = await application();
    await a.session.newWorkbook();
    a.session.addSheet();
    const engine = a.session.state().engine!;
    const list = engine.listSheets;
    engine.listSheets = () =>
      list().map((s) => (s.id === 1 ? { ...s, kind: "chartsheet" } : s));
    a.session.setFrameSheet(1);
    a.session.setFrameSheet(0);
    expect(await a.run("toggleBold")).toBe(true);
    a.session.setFrameSheet(1);
    expect(await a.run("toggleBold")).toBe(false);
    expect(await a.run("insertChart")).toBe(false);
    expect(await a.run("insertPageBreak")).toBe(false);
    expect(a.session.state().gridSelection).toBeNull();
    expect(a.session.beginCellEdit("7", "enter")).toBe(false);
    // The bar has nothing for it.
    expect(a.contexts.at(-1)).toBeNull();
    expect(await a.run("moveSheetLeft")).toBe(true);
    engine.listSheets = list;
  });

  it("has its worksheet and its keys, and takes the document while a workbook is open", async () => {
    const a = await application();
    expect(a.panels.map((p) => p.id)).toEqual([
      "media.paged.sheet.panel.worksheet",
    ]);
    expect(a.keys.map((k) => `${k.key} ${k.command}`)).toContain(
      `shift+f2 ${C}.newComment`,
    );
    expect(a.keys.every((k) => k.scope?.editContext === "sheet")).toBe(true);
    expect(await a.run("zoomIn")).toBe(false);
    // In a publication nothing of it is there.
    const other = await application(false);
    expect(other.panels).toEqual([]);
    expect(other.keys).toEqual([]);
    expect(other.contexts).toEqual([]);
  });

  it.skipIf(!built)(
    "zooms, and asks for a sheet's name on its tab",
    async () => {
      covers(
        "command:media.paged.sheet.command.zoomIn",
        "command:media.paged.sheet.command.zoomOut",
        "command:media.paged.sheet.command.zoom100",
        "command:media.paged.sheet.command.renameSheet",
      );
      const { session, app, run, contexts } = await application();
      await session.newWorkbook();
      expect(contexts).toEqual(["sheet"]);
      await run("zoomIn");
      await run("zoomIn");
      expect(app.ui.zoom.get()).toBe(1.5);
      await run("zoomOut");
      expect(app.ui.zoom.get()).toBe(1.25);
      await run("zoom100");
      expect(app.ui.zoom.get()).toBe(1);

      await run("renameSheet");
      const on = session.state().activeSheet!;
      expect(app.ui.shown().renaming).toBe(on);
      expect(app.ui.rename(on, "Inputs")).toBe(true);
      expect(session.sheets()[0]!.name).toBe("Inputs");
    },
  );

  it.skipIf(!built)("fits columns and rows to their texts", async () => {
    covers(
      "command:media.paged.sheet.command.fitColumns",
      "command:media.paged.sheet.command.fitRows",
    );
    const { session, run, refusals } = await application();
    await session.newWorkbook();
    session.selectCell(0, 0);
    session.beginCellEdit("a long entry that wants a wide column", "enter");
    session.commitCellEdit();
    const sheet = session.state().activeSheet!;
    const layout = () => session.state().engine!.getLayout!(sheet);
    await run("fitColumns");
    const [column] = layout().colWidths;
    expect(column![0]).toBe(0);
    expect(column![1]).toBeGreaterThan(30);

    session.setStyle({ fontSize: 36 });
    await run("fitRows");
    expect(new Map(layout().rowHeights).get(0)).toBeGreaterThan(40);
    expect(refusals).toEqual([]);
  });

  it.skipIf(!built)("prints a selection, or the whole sheet", async () => {
    covers(
      "command:media.paged.sheet.command.printSelection",
      "command:media.paged.sheet.command.printWholeSheet",
    );
    const { session, run } = await application();
    await session.newWorkbook();
    session.selectCell(0, 0);
    session.extendSelection(1, 1);
    const on = session.state().activeSheet!;
    const areas = () =>
      session.state().engine!.printAreas!(on).map((r) => r.range);
    await run("printSelection");
    expect(areas()).toEqual(["A1:B2"]);
    await run("printWholeSheet");
    expect(areas).toThrow("no print area");
  });

  it.skipIf(!built)("breaks a page at the active cell", async () => {
    covers(
      "command:media.paged.sheet.command.insertPageBreak",
      "command:media.paged.sheet.command.removePageBreaks",
    );
    const { session, run } = await application();
    await session.newWorkbook();
    session.selectCell(4, 2);
    const breaks = () => session.pageSetup(0)!.breaks;
    await run("insertPageBreak");
    expect(breaks()).toEqual({ rows: [4], cols: [2] });
    await run("removePageBreaks");
    expect(breaks()).toEqual({ rows: [], cols: [] });
  });

  it.skipIf(!built)(
    "shows its pages in the place of the cells, which then take no command",
    async () => {
      covers(
        "command:media.paged.sheet.command.pageSetup",
        "command:media.paged.sheet.command.exportPdf",
      );
      const { session, app, run, contexts } = await application();
      expect(await run("pageSetup")).toBe(false);
      await session.newWorkbook();
      expect(contexts.at(-1)).toBe("sheet");
      await run("pageSetup");
      expect(app.ui.shown().printing).toBe("setup");
      expect(contexts.at(-1)).toBeNull();
      expect(await run("zoomIn")).toBe(false);
      await run("exportPdf");
      expect(app.ui.shown().printing).toBe("pdf");
      app.ui.print(null);
      expect(contexts.at(-1)).toBe("sheet");
      expect(await run("zoomIn")).toBe(true);
    },
  );

  it.skipIf(!built)(
    "lays a chart beside its data and brings it, and the next object, into view",
    async () => {
      covers("command:media.paged.sheet.command.nextObject");
      const { session, run, refusals } = await application();
      await session.newWorkbook();
      session.showWorksheet(() => {}, { wPt: 400, hPt: 300 });
      const view = { widthPt: 400, heightPt: 300, scale: 1 };
      const at = () => {
        session.worksheetView(view, {});
        const { firstRow, firstCol } = session.worksheetCells()!.viewport;
        return { firstRow, firstCol };
      };
      // A4 to C8.
      for (let row = 3; row < 8; row += 1)
        for (let col = 0; col < 3; col += 1) {
          session.selectCell(row, col);
          session.beginCellEdit(String(row * 3 + col), "enter");
          session.commitCellEdit();
        }
      session.selectCell(3, 0);
      session.extendSelection(7, 2);
      expect(at()).toEqual({ firstRow: 0, firstCol: 0 });
      const made = session.chartData();
      if (!made.ok) throw new Error(made.message);
      const add = () =>
        session.addChart({ ...made.data, kind: "bar", title: "" });
      expect(add()).toBe(true);
      // Level with the data, an empty column between: 192 to 552 points.
      expect(session.selectedObject()).toMatchObject({ x: 192, y: 45 });
      expect(at().firstCol).toBe(3);
      expect(at().firstRow).toBe(0);
      // The next one of the same cells lies under it.
      expect(add()).toBe(true);
      expect(session.selectedObject()).toMatchObject({ x: 192, y: 285 });
      expect(at().firstRow).toBeGreaterThan(0);

      session.goToAddress("Z200");
      expect(at().firstRow).toBeGreaterThan(100);
      await run("nextObject");
      expect(session.selectedObject()).toMatchObject({ x: 192, y: 45 });
      // From its corner on: row 4 is the first, and what its knob takes of
      // the one above.
      expect(at()).toEqual({ firstRow: 2, firstCol: 3 });
      expect(refusals).toEqual([]);
    },
  );

  it.skipIf(!built)(
    "puts a picture and a chart on the sheet, orders and deletes them",
    async () => {
      covers(
        "command:media.paged.sheet.command.insertChart",
        "command:media.paged.sheet.command.insertPicture",
        "command:media.paged.sheet.command.nextObject",
        "command:media.paged.sheet.command.deleteObject",
        "command:media.paged.sheet.command.objectToFront",
        "command:media.paged.sheet.command.objectForward",
        "command:media.paged.sheet.command.objectBackward",
        "command:media.paged.sheet.command.objectToBack",
      );
      const { session, app, run, refusals } = await application();
      await session.newWorkbook();
      session.showWorksheet(() => {}, { wPt: 600, hPt: 400 });
      const sheet = session.state().activeSheet!;
      const kinds = () =>
        session.state().engine!.listObjects!(sheet).map((o) => o.kind);
      for (const [row, text] of ["3", "5"].entries()) {
        session.selectCell(row, 0);
        session.beginCellEdit(text, "enter");
        session.commitCellEdit();
      }
      session.selectCell(0, 0);
      // Nothing is selected: there is nothing to order or delete.
      expect(await run("objectToFront")).toBe(false);
      expect(await run("deleteObject")).toBe(false);

      await run("insertChart");
      expect(app.ui.shown().charting).toBe(true);
      const made = session.chartData();
      if (!made.ok) throw new Error(made.message);
      expect(made.data.values).toBe("A1:A2");
      session.addChart({ ...made.data, kind: "bar", title: "" });
      session.selectCell(4, 0);
      await run("insertPicture");
      expect(kinds()).toEqual(["chart", "picture"]);
      expect(session.selectedObject()).toMatchObject({
        kind: "picture",
        name: "dot",
      });

      await run("objectToBack");
      expect(kinds()).toEqual(["picture", "chart"]);
      await run("objectForward");
      expect(kinds()).toEqual(["chart", "picture"]);
      await run("objectBackward");
      expect(kinds()).toEqual(["picture", "chart"]);
      await run("objectToFront");
      expect(kinds()).toEqual(["chart", "picture"]);
      expect(session.selectedObject()?.name).toBe("dot");

      await run("nextObject");
      expect(session.selectedObject()?.kind).toBe("chart");
      await run("deleteObject");
      expect(kinds()).toEqual(["picture"]);
      // Each was one step.
      session.undoCellEdit();
      expect(kinds()).toEqual(["chart", "picture"]);
      for (let i = 0; i < 4; i += 1) session.undoCellEdit();
      expect(kinds()).toEqual(["chart", "picture"]);
      session.undoCellEdit();
      session.undoCellEdit();
      expect(kinds()).toEqual([]);
      expect(refusals).toEqual([]);
    },
  );
});
