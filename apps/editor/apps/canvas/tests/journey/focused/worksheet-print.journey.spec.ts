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

// Journey: the commands of a worksheet, each run the way a person runs it
// (its key, the menu of a heading or of a tab, the menu bar) and seen in the
// A workbook on paper (sheet ADR 548), as a person prints it: Print… shows
// the page the engine draws, a setting changes it at once, and the PDF that
// is saved or printed has the same pages.

import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";
import { PNG } from "pngjs";

import { Worksheet } from "../driver/worksheet";

const paper = (page: Page) => page.getByTestId("sheet-print-paper");
const pageLine = (page: Page) => page.getByTestId("sheet-print-page");

/** How many pixels of the page on show are neither white nor grey. */
async function inked(page: Page): Promise<number> {
  const png = PNG.sync.read(await paper(page).locator("canvas").screenshot());
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4)
    if (png.data[i]! < 120 && png.data[i + 1]! < 120) n += 1;
  return n;
}

/** The sizes of a PDF's pages, in points. */
const pageSizes = (pdf: Buffer): number[][] =>
  [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) =>
    m[1]!.trim().split(/\s+/).slice(2).map(Number).map(Math.round),
  );

test.describe("journey · printing a worksheet", () => {
  test("shows the pages, sets them up and saves them as a PDF @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "keybinding:cmd+p→paged.file.print",
      "command:media.paged.sheet.command.insertPageBreak",
      "command:media.paged.sheet.command.removePageBreaks",
      "command:media.paged.sheet.command.pageSetup",
      "command:media.paged.sheet.command.exportPdf",
    );
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("first", "second", "third");
    await sheet.goTo("A3");
    await sheet.submenu("File", "Page breaks", "Insert page break");

    await page.keyboard.press("Meta+p");
    const preview = page.getByRole("region", { name: "Print" });
    await expect(pageLine(page)).toHaveText("Page 1 of 2");
    await expect(page.getByTestId("sheet-print-area")).toHaveAttribute(
      "data-print-state",
      "ready",
    );
    await expect.poll(() => inked(page)).toBeGreaterThan(40);
    const upright = (await paper(page).boundingBox())!;
    expect(upright.height).toBeGreaterThan(upright.width);
    await page.keyboard.press("PageDown");
    await expect(pageLine(page)).toHaveText("Page 2 of 2");

    // What acts on the cells is not at hand while they are not to be seen.
    await page.keyboard.press("Meta+b");
    await preview
      .getByRole("combobox", { name: "Orientation" })
      .selectOption("landscape");
    await expect
      .poll(async () => {
        const turned = (await paper(page).boundingBox())!;
        return turned.width > turned.height;
      })
      .toBe(true);
    await page.keyboard.press("PageUp");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      preview.getByRole("button", { name: "Save as PDF" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("Book1.pdf");
    const pdf = await readFile(await download.path());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const sizes = pageSizes(pdf);
    expect(sizes).toHaveLength(2);
    for (const [width, height] of sizes) expect(width).toBeGreaterThan(height!);

    // Undo is the workbook's, here too.
    await sheet.chord("z");
    await expect
      .poll(async () => {
        const back = (await paper(page).boundingBox())!;
        return back.height > back.width;
      })
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(sheet.field()).toBeFocused();
    await expect(page.locator('[data-format-bar="bold"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await sheet.submenu("File", "Page breaks", "Remove page breaks");
    await sheet.menu("File", "Page setup…");
    await expect(pageLine(page)).toHaveText("Page 1 of 1");
    await expect(
      preview.getByRole("combobox", { name: "Print", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await sheet.menu("File", "Export as PDF…");
    await expect(
      preview.getByRole("button", { name: "Save as PDF" }),
    ).toBeFocused();
  });

  test("hands the PDF to the print dialog @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers("keybinding:ctrl+p→paged.file.print");
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("first");
    // The system's dialog would wait for a person.
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __printed: string[];
        __shellDoors: {
          printPdf(o: { bytes: Uint8Array; suggestedName: string }): unknown;
        };
      };
      w.__printed = [];
      w.__shellDoors.printPdf = async ({ bytes, suggestedName }) => {
        const head = new TextDecoder().decode(bytes.subarray(0, 4));
        w.__printed.push(`${suggestedName} ${head}`);
        return "opened";
      };
    });
    await page.keyboard.press("Control+p");
    await page
      .getByRole("region", { name: "Print" })
      .getByRole("button", { name: "Print" })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (globalThis as unknown as { __printed: string[] }).__printed,
        ),
      )
      .toEqual(["Book1.pdf %PDF"]);
  });
});
