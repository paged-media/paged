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

// Charts and pictures on a worksheet, by hand: made from the cells, moved
// with the pointer and the keys, taken back, deleted, and still there in the
// file that was saved.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";
import { PNG } from "pngjs";

import { parts } from "../../headless/file-parts";
import { pickNext, readFromDisk, withDisk } from "../driver/disk";
import { Worksheet } from "../driver/worksheet";

/** A plain red picture. */
function red(width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4)
    png.data.set([220, 20, 20, 255], i);
  return PNG.sync.write(png);
}

/** The box of what is red on the cells, in CSS pixels of the page; null
 *  without any. */
async function redBox(page: Page) {
  const canvas = page.getByTestId("sheet-worksheet-canvas");
  const at = (await canvas.boundingBox())!;
  const png = PNG.sync.read(await canvas.screenshot());
  const k = png.width / at.width;
  let box: [number, number, number, number] | null = null;
  for (let y = 0; y < png.height; y += 1)
    for (let x = 0; x < png.width; x += 1) {
      const i = (y * png.width + x) * 4;
      if (png.data[i]! < 190 || png.data[i + 1]! > 60) continue;
      box ??= [x, y, x, y];
      box = [
        Math.min(box[0], x),
        Math.min(box[1], y),
        Math.max(box[2], x),
        Math.max(box[3], y),
      ];
    }
  return (
    box && {
      x: Math.round(at.x + box[0] / k),
      y: Math.round(at.y + box[1] / k),
      w: Math.round((box[2] - box[0] + 1) / k),
      h: Math.round((box[3] - box[1] + 1) / k),
    }
  );
}

const chosen = (page: Page) => page.getByTestId("sheet-object-selected");

async function drag(page: Page, from: [number, number], by: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + by[0] / 2, from[1] + by[1] / 2);
  await page.mouse.move(from[0] + by[0], from[1] + by[1]);
  await page.mouse.up();
}

test.describe("journey · what lies on the cells of a worksheet", () => {
  test("a chart of the selected cells is made, moved, taken back and deleted @feat:editor-shell.solo-mode @level:happy", async ({
    page,
  }) => {
    covers("command:media.paged.sheet.command.insertChart");
    covers("command:media.paged.sheet.command.deleteObject");
    covers("command:media.paged.sheet.command.nextObject");
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.goTo("A1");
    await sheet.enter("Item", "Rent", "Paper", "Travel");
    await sheet.goTo("B1");
    await sheet.enter("Costs", "120", "80", "40");

    // One cell stands for the cells around it.
    await sheet.goTo("B2");
    await sheet.menu("Insert", /^Insert chart/);
    const card = page.getByTestId("sheet-chart-card");
    await expect(card.getByTestId("sheet-chart-values")).toHaveValue("B2:B4");
    await expect(card.getByTestId("sheet-chart-labels")).toHaveValue("A2:A4");
    await card.getByTestId("sheet-chart-title").fill("Office");
    await page.keyboard.press("Enter");
    await expect(card).toHaveCount(0);
    await expect(chosen(page)).toHaveText(/^Chart .* selected$/);
    await expect(sheet.field()).toBeFocused();

    // The chart is over the cells: a click there is its own, and where it
    // was before a drag it is the cells' again.
    const b2 = await sheet.box("B2");
    await expect(chosen(page)).toHaveText("");
    const on: [number, number] = [b2.x + 60, b2.y + 40];
    await page.mouse.click(...on);
    await expect(chosen(page)).toHaveText(/selected/);
    await drag(page, on, [260, 120]);
    await expect(chosen(page)).toHaveText(/selected/);
    await page.mouse.click(...on);
    await expect(chosen(page)).toHaveText("");
    await expect(sheet.field()).toBeFocused();
    await sheet.chord("z");
    await page.mouse.click(...on);
    await expect(chosen(page)).toHaveText(/selected/);

    // Del takes the chart and leaves the cells under it.
    await page.keyboard.press("Delete");
    await expect(chosen(page)).toHaveText("");
    await page.mouse.click(...on);
    await expect(chosen(page)).toHaveText("");
    await expect(sheet.cell("B2")).toHaveText(/120/);
    await sheet.chord("z");
    await sheet.menu("Edit", /^Select the next chart/);
    await expect(chosen(page)).toHaveText(/selected/);

    await pickNext(page, "costs.xlsx");
    await sheet.chord("s");
    await expect(page.locator("[data-save-status]")).toHaveText(/^Saved/);
    const file = parts((await readFromDisk(page, "costs.xlsx"))!);
    const chart = [...file.keys()].find((k) =>
      /charts\/chart\d*\.xml$/.test(k),
    );
    expect(file.get(chart!)!.toString()).toContain("Office");
    expect(file.get(chart!)!.toString()).toMatch(/Sheet1!\$B\$1</);
  });

  test("a picture is put at the active cell, sized by its corner and nudged, and the file has it @feat:editor-shell.solo-mode @level:happy", async ({
    page,
  }) => {
    covers("command:media.paged.sheet.command.insertPicture");
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    const b3 = await sheet.box("B3");
    const chooser = page.waitForEvent("filechooser");
    await sheet.menu("Insert", /^Insert picture/);
    await (
      await chooser
    ).setFiles({
      name: "flag.png",
      mimeType: "image/png",
      buffer: red(120, 60),
    });
    await expect(chosen(page)).toHaveText("Picture flag selected");
    // 96 pixels of it are an inch, as in Excel.
    const near = (to: number) => expect.closeTo(to, 0);
    await expect
      .poll(async () => (await redBox(page))?.w ?? 0)
      .toBeGreaterThan(100);
    const first = (await redBox(page))!;
    expect(Math.abs(first.x - b3.x)).toBeLessThan(6);
    expect(Math.abs(first.y - b3.y)).toBeLessThan(6);

    // Its corner keeps the proportions.
    await drag(page, [first.x + first.w, first.y + first.h], [first.w, 0]);
    await expect
      .poll(async () => (await redBox(page))?.w ?? 0)
      .toBeGreaterThan(200);
    const larger = (await redBox(page))!;
    expect(larger.w / larger.h).toBeCloseTo(2, 0);
    expect(larger).toMatchObject({ x: near(first.x), y: near(first.y) });

    await sheet.chord("z");
    await expect
      .poll(async () => (await redBox(page))?.w ?? 0)
      .toBeLessThan(140);

    // The keys are the picture's: nothing is typed into the cell.
    await page.mouse.click(first.x + 30, first.y + 30);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("x");
    await expect
      .poll(async () => (await redBox(page))?.x ?? 0)
      .toBe(first.x + 20);
    await expect(sheet.cell("B3")).toHaveText("");
    await page.keyboard.press("Escape");
    await expect(chosen(page)).toHaveText("");

    await pickNext(page, "flag.xlsx");
    await sheet.chord("s");
    await expect(page.locator("[data-save-status]")).toHaveText(/^Saved/);
    const file = parts((await readFromDisk(page, "flag.xlsx"))!);
    expect([...file.keys()].some((k) => k.startsWith("xl/media/"))).toBe(true);
  });
});
