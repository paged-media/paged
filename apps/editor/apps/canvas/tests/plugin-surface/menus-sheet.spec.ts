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

// PLUGIN MENUS — paged.sheet (modules/sheet/packages/sheet-bundle/src/menu.ts).
//
// Nineteen entries: Insert ▸ Documents and embeds ▸ Spreadsheet… (it was
// Object ▸ Insert spreadsheet…) and eighteen under the Spreadsheets menu,
// which the bar folds into Plugins ▸ Spreadsheets (and shows as a context menu while a sheet frame is
// selected or entered).
//
// ORDER MATTERS here (serial): the document starts WITHOUT a workbook, which
// is where MNU-1 shows; the New blank workbook entry then opens one through
// its own click, and every later entry runs against it.
//
// WHAT EVERY ENTRY OWES, asserted per entry through the real menu bar
// (menu-driver.ts says where an entry shows and how a click is observed):
//
//   · without a document it is GREYED and a click runs nothing (the SDK
//     scopes every plugin entry to "a document is open");
//   · with one it is enabled, and a click runs exactly its command, once,
//     with no payload, and the handler settles without throwing;
//   · what the click then does, where the editor can see it: the panel it
//     raises (`host.shell.openPanel`), the file it asks for
//     (`host.shell.pickFile`, answered "cancelled"), the document it changes
//     (an IDML export digest) and that ONE Undo takes that change back.
//
// What a command does to a richer document than the one set up here is
// the command's own suite (the bundle's unit and headless tests); this file
// is about the menu entry: reachable, gated, wired to its command.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import {
  clickEntry,
  closeMenus,
  isGreyed,
  openLeaf,
  routeOf,
  documentDigest,
  expectGreyedAndInert,
  expectOneUndoRestores,
  openMenuPages,
} from "./menu-driver";

test.describe.serial("plugin menus — paged.sheet", () => {
  let bare: Page;
  let live: Page;
  let close: () => Promise<void>;

  test.beforeAll(async ({ browser }, info) => {
    ({ bare, live, close } = await openMenuPages(browser, info.project.use));
  });
  test.afterAll(async () => {
    await close();
  });

  // ── no workbook yet ──

  test("Insert/Documents and embeds/Spreadsheet… — Insert ▸ Spreadsheet… asks for one workbook, CSV or TSV file", async () => {
    covers("menu:Insert/Documents and embeds/Spreadsheet…");
    await expectGreyedAndInert(
      bare,
      "Insert/Documents and embeds/Spreadsheet…",
    );
    const out = await clickEntry(
      live,
      "Insert/Documents and embeds/Spreadsheet…",
      "media.paged.sheet.command.importXlsx",
    );
    expect(out.shell.map((c) => c.door)).toEqual(["pickFile"]);
    const asked = JSON.parse(out.shell[0].arg) as {
      accept: string[];
      multiple: boolean;
    };
    // One file, of the kinds the sheet opens (the xlsx and OpenDocument
    // families grow; these are the floor).
    expect(asked.multiple).toBe(false);
    expect(asked.accept).toEqual(
      expect.arrayContaining([
        ".xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".ods",
        ".csv",
        ".tsv",
        "text/csv",
        "text/tab-separated-values",
      ]),
    );
    expect(out.after, "a cancelled pick leaves the document alone").toBe(
      out.before,
    );
  });

  // MNU-1 (fixed, ADR 249): the bar greyed an entry on the SDK's document
  // scope only, so the eight Sheet entries whose COMMAND is gated on an open
  // workbook (`when: workbookIsOpen`) rendered enabled and a click was
  // refused silently. An entry now takes its command's own `when`.
  test("MNU-1 — an entry whose command needs an open workbook is greyed while none is open", async () => {
    // The document is open and no workbook is: the state a designer is in
    // before New blank workbook / Insert ▸ Spreadsheet….
    const gated = [
      "Spreadsheets/Add sheet",
      "Spreadsheets/Paginate into threaded frames",
      "Spreadsheets/Insert rows",
      "Spreadsheets/Delete rows",
      "Spreadsheets/Insert columns",
      "Spreadsheets/Delete columns",
      "Spreadsheets/Copy cells",
      "Spreadsheets/Paste into sheet",
    ];
    for (const path of gated) {
      const item = await openLeaf(live, routeOf(path));
      expect
        .soft(
          await isGreyed(item),
          `${path} is greyed while no workbook is open`,
        )
        .toBe(true);
    }
    await closeMenus(live);
  });

  test("MNU-1 (the other half) — clicking such an entry with no workbook runs nothing", async () => {
    // The greyed item takes no click, and a forced one is refused by the
    // registry before the handler (no `started`): nothing runs.
    const before = await documentDigest(live);
    const item = await openLeaf(live, routeOf("Spreadsheets/Add sheet"));
    expect(await isGreyed(item)).toBe(true);
    const runs = await live.evaluate(
      () =>
        (globalThis as unknown as { __menuProbe: { runs: unknown[] } })
          .__menuProbe.runs.length,
    );
    await item.click({ force: true });
    await closeMenus(live);
    await live.waitForTimeout(500);
    expect(
      await live.evaluate(
        () =>
          (globalThis as unknown as { __menuProbe: { runs: unknown[] } })
            .__menuProbe.runs.length,
      ),
      "nothing ran",
    ).toBe(runs);
    expect(await documentDigest(live)).toBe(before);
  });

  // ── New blank workbook opens one; everything below runs against it ──

  test("Spreadsheets/New blank workbook — opens a workbook and raises the Workbook panel", async () => {
    covers("menu:Spreadsheets/New blank workbook");
    await expectGreyedAndInert(bare, "Spreadsheets/New blank workbook");
    const out = await clickEntry(
      live,
      "Spreadsheets/New blank workbook",
      "media.paged.sheet.command.newWorkbook",
    );
    expect(out.shell).toEqual([
      { door: "openPanel", arg: "media.paged.sheet.panel.workbook" },
    ]);
    expect(out.after, "opening a panel leaves the document alone").toBe(
      out.before,
    );
  });

  test("Spreadsheets/Add sheet — runs addSheet on the open workbook", async () => {
    covers("menu:Spreadsheets/Add sheet");
    await expectGreyedAndInert(bare, "Spreadsheets/Add sheet");
    const out = await clickEntry(
      live,
      "Spreadsheets/Add sheet",
      "media.paged.sheet.command.addSheet",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Open sheet grid — raises the Grid panel", async () => {
    covers("menu:Spreadsheets/Open sheet grid");
    await expectGreyedAndInert(bare, "Spreadsheets/Open sheet grid");
    const out = await clickEntry(
      live,
      "Spreadsheets/Open sheet grid",
      "media.paged.sheet.command.openGrid",
    );
    expect(out.shell).toEqual([
      { door: "openPanel", arg: "media.paged.sheet.panel.grid" },
    ]);
    expect(out.after, "opening a panel leaves the document alone").toBe(
      out.before,
    );
  });

  test("Spreadsheets/Show grid in frame — runs showGridInFrame", async () => {
    covers("menu:Spreadsheets/Show grid in frame");
    await expectGreyedAndInert(bare, "Spreadsheets/Show grid in frame");
    const out = await clickEntry(
      live,
      "Spreadsheets/Show grid in frame",
      "media.paged.sheet.command.showGridInFrame",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Hide grid in frame — runs hideGridInFrame", async () => {
    covers("menu:Spreadsheets/Hide grid in frame");
    await expectGreyedAndInert(bare, "Spreadsheets/Hide grid in frame");
    const out = await clickEntry(
      live,
      "Spreadsheets/Hide grid in frame",
      "media.paged.sheet.command.hideGridInFrame",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Place selection on page — places the grid selection on the page as a frame, and one Undo removes it", async () => {
    covers("menu:Spreadsheets/Place selection on page");
    await expectGreyedAndInert(bare, "Spreadsheets/Place selection on page");
    const out = await clickEntry(
      live,
      "Spreadsheets/Place selection on page",
      "media.paged.sheet.command.lowerToFrame",
    );
    expect(out.shell).toEqual([]);
    expect(
      out.after,
      "Spreadsheets/Place selection on page changes the document",
    ).not.toBe(out.before);
    await expectOneUndoRestores(
      live,
      "Spreadsheets/Place selection on page",
      out.before,
    );
  });

  test("Spreadsheets/Place chart on page — runs lowerChartToFrame (the workbook has no chart)", async () => {
    covers("menu:Spreadsheets/Place chart on page");
    await expectGreyedAndInert(bare, "Spreadsheets/Place chart on page");
    const out = await clickEntry(
      live,
      "Spreadsheets/Place chart on page",
      "media.paged.sheet.command.lowerChartToFrame",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Paginate into threaded frames — runs paginateToChain on the open workbook", async () => {
    covers("menu:Spreadsheets/Paginate into threaded frames");
    await expectGreyedAndInert(
      bare,
      "Spreadsheets/Paginate into threaded frames",
    );
    const out = await clickEntry(
      live,
      "Spreadsheets/Paginate into threaded frames",
      "media.paged.sheet.command.paginateToChain",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Insert rows — runs insertRows on the open workbook", async () => {
    covers("menu:Spreadsheets/Insert rows");
    await expectGreyedAndInert(bare, "Spreadsheets/Insert rows");
    const out = await clickEntry(
      live,
      "Spreadsheets/Insert rows",
      "media.paged.sheet.command.insertRows",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Delete rows — runs deleteRows on the open workbook", async () => {
    covers("menu:Spreadsheets/Delete rows");
    await expectGreyedAndInert(bare, "Spreadsheets/Delete rows");
    const out = await clickEntry(
      live,
      "Spreadsheets/Delete rows",
      "media.paged.sheet.command.deleteRows",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Insert columns — runs insertColumns on the open workbook", async () => {
    covers("menu:Spreadsheets/Insert columns");
    await expectGreyedAndInert(bare, "Spreadsheets/Insert columns");
    const out = await clickEntry(
      live,
      "Spreadsheets/Insert columns",
      "media.paged.sheet.command.insertColumns",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Delete columns — runs deleteColumns on the open workbook", async () => {
    covers("menu:Spreadsheets/Delete columns");
    await expectGreyedAndInert(bare, "Spreadsheets/Delete columns");
    const out = await clickEntry(
      live,
      "Spreadsheets/Delete columns",
      "media.paged.sheet.command.deleteColumns",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Sort range… — raises the Workbook panel, where the sort is set up", async () => {
    covers("menu:Spreadsheets/Sort range…");
    await expectGreyedAndInert(bare, "Spreadsheets/Sort range…");
    const out = await clickEntry(
      live,
      "Spreadsheets/Sort range…",
      "media.paged.sheet.command.sortRange",
    );
    expect(out.shell).toEqual([
      { door: "openPanel", arg: "media.paged.sheet.panel.workbook" },
    ]);
    expect(out.after, "opening a panel leaves the document alone").toBe(
      out.before,
    );
  });

  test("Spreadsheets/Find & replace… — raises the Grid panel, where the search is", async () => {
    covers("menu:Spreadsheets/Find & replace…");
    await expectGreyedAndInert(bare, "Spreadsheets/Find & replace…");
    const out = await clickEntry(
      live,
      "Spreadsheets/Find & replace…",
      "media.paged.sheet.command.findReplace",
    );
    expect(out.shell).toEqual([
      { door: "openPanel", arg: "media.paged.sheet.panel.grid" },
    ]);
    expect(out.after, "opening a panel leaves the document alone").toBe(
      out.before,
    );
  });

  test("Spreadsheets/Copy cells — runs copySelection on the open workbook", async () => {
    covers("menu:Spreadsheets/Copy cells");
    await expectGreyedAndInert(bare, "Spreadsheets/Copy cells");
    const out = await clickEntry(
      live,
      "Spreadsheets/Copy cells",
      "media.paged.sheet.command.copySelection",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Paste into sheet — runs pasteSelection on the open workbook", async () => {
    covers("menu:Spreadsheets/Paste into sheet");
    await expectGreyedAndInert(bare, "Spreadsheets/Paste into sheet");
    const out = await clickEntry(
      live,
      "Spreadsheets/Paste into sheet",
      "media.paged.sheet.command.pasteSelection",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/Style from cell — runs styleFromCell on the open workbook", async () => {
    covers("menu:Spreadsheets/Style from cell");
    await expectGreyedAndInert(bare, "Spreadsheets/Style from cell");
    const out = await clickEntry(
      live,
      "Spreadsheets/Style from cell",
      "media.paged.sheet.command.styleFromCell",
    );
    expect(out.shell).toEqual([]);
  });

  test("Spreadsheets/New sheet from dataset — raises the Datasets panel", async () => {
    covers("menu:Spreadsheets/New sheet from dataset");
    await expectGreyedAndInert(bare, "Spreadsheets/New sheet from dataset");
    const out = await clickEntry(
      live,
      "Spreadsheets/New sheet from dataset",
      "media.paged.sheet.command.sheetFromDataset",
    );
    expect(out.shell).toEqual([
      { door: "openPanel", arg: "media.paged.sheet.panel.datasets" },
    ]);
    expect(out.after, "opening a panel leaves the document alone").toBe(
      out.before,
    );
  });
});
