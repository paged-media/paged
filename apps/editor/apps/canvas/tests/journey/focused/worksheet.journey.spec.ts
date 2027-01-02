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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// A workbook as the document (editor ADR 1265, sheet ADR 546), end to end:
// the worksheet is there and takes keys at once, formulas read across sheets,
// one history holds every kind of change, and the file says the same when it
// is read again. Drawn by WebGPU alone, so it runs where there is a device.

import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import { pickNext, readFromDisk, saveDialogs, withDisk } from "../driver/disk";
import { Worksheet } from "../driver/worksheet";

test.describe("journey · a workbook of its own", () => {
  test("two sheets are made, changed, taken back, saved and read again @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
    context,
  }) => {
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();

    // 1. The first keys are the first cell's, no click before them.
    await sheet.enter("=1+2");
    await expect(sheet.cell("A1")).toHaveText("3");
    await expect(sheet.address()).toHaveValue("A2");
    await sheet.enter("=A1*2");
    await expect(sheet.cell("A2")).toHaveText("6");
    await sheet.goTo("A1:A2");
    await expect(sheet.stats()).toContainText("9");
    await expect(sheet.stats()).toContainText("2");

    // 2. A second sheet reads the first.
    await sheet.renameTab("Sheet1", "Inputs");
    await page.getByTestId("sheet-add").click();
    await sheet.renameTab("Sheet2", "Report");
    await sheet.goTo("B2");
    await sheet.enter("=SUM(Inputs!A1:A2)");
    await expect(sheet.cell("B2")).toHaveText("9");
    await sheet.tab("Inputs").click();
    await sheet.goTo("A1");
    await sheet.enter("5");
    await expect(sheet.cell("A2")).toHaveText("10");
    await sheet.tab("Report").click();
    await expect(sheet.cell("B2")).toHaveText("15");
    await sheet.goTo("B2");
    await sheet.chord("b");

    await pickNext(page, "two sheets.xlsx");
    await sheet.chord("s");
    await expect
      .poll(
        async () => (await readFromDisk(page, "two sheets.xlsx"))?.length ?? 0,
      )
      .toBeGreaterThan(1000);
    expect((await saveDialogs(page))[0]).toMatch(/\.xlsx$/);
    const other = await context.newPage();
    await withDisk(other);
    const again = new Worksheet(other);
    await again.open();
    await pickNext(other, "two sheets.xlsx");
    await again.chord("o");
    await expect(again.tab("Report")).toBeVisible();
    await again.tab("Report").click();
    await again.goTo("B2");
    await expect(again.cell("B2")).toHaveText("15");
    await expect(again.formula()).toHaveValue("=SUM(Inputs!A1:A2)");
    await again.tab("Inputs").click();
    await again.goTo("A2");
    await expect(again.formula()).toHaveValue("=A1*2");
    // Opening and editing a workbook makes no page: the engine has none to
    // lay out.
    await again.enter("=A1*3");
    await expect(again.cell("A2")).toHaveText("15");
    expect(await again.enginePages()).toBe(0);
    await other.close();

    // 3. One paste, one inserted row, one formula: three steps.
    await sheet.tab("Inputs").click();
    await sheet.goTo("A1");
    await sheet.copied("7\n9");
    await sheet.chord("v");
    await expect(sheet.cell("A2")).toHaveText("9");
    await sheet.goTo("A1");
    await sheet.menu("Insert", /^Insert rows/);
    await expect(sheet.cell("A3")).toHaveText("9");
    await sheet.goTo("A3");
    await sheet.enter("=A2*2");
    const report = async (value: string) => {
      await sheet.tab("Report").click();
      await expect(sheet.cell("B2")).toHaveText(value);
    };
    await report("21");
    await sheet.goTo("B2");
    await expect(sheet.formula()).toHaveValue("=SUM(Inputs!A2:A3)");
    await sheet.chord("z");
    await report("16");
    await sheet.menu("Edit", /^Undo/);
    await report("16");
    await sheet.chord("z");
    await report("15");
    await sheet.tab("Inputs").click();
    await sheet.goTo("A2");
    await expect(sheet.formula()).toHaveValue("=A1*2");
    await sheet.chord("Shift+z");
    await report("16");
    await sheet.menu("Edit", /^Redo/);
    await report("16");
    await sheet.chord("Shift+z");
    await report("21");

    // 4. Saved again, and the sheet on show as CSV.
    await sheet.chord("s");
    await expect(page.locator("[data-document-chip]")).toHaveText("two sheets");
    const download = page.waitForEvent("download");
    await sheet.menu("File", /CSV/);
    const csv = await download;
    expect(csv.suggestedFilename()).toBe("two sheets - Report.csv");
    const text = await readFile(await csv.path(), "utf8");
    expect(text.split(/\r?\n/)[1]).toBe(",21");
  });
});
