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
import { dragFile } from "../driver/file-drop";
import { Worksheet } from "../driver/worksheet";

const RED = [220, 20, 20, 255];
const BLUE = [20, 20, 220, 255];

/** A picture of one colour. */
function plain(color: number[], width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(color, i);
  return PNG.sync.write(png);
}

const chosen = (page: Page) => page.getByTestId("sheet-object-selected");

async function insertPicture(sheet: Worksheet, name: string, buffer: Buffer) {
  const asked = sheet.page.waitForEvent("filechooser");
  await sheet.menu("Insert", /^Insert picture/);
  const chooser = await asked;
  await chooser.setFiles({ name, mimeType: "image/png", buffer });
  await expect(chosen(sheet.page)).toHaveText(
    `Picture ${name.replace(".png", "")} selected`,
  );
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
    covers(
      "keybinding:ctrl+alt+5→media.paged.sheet.command.nextObject",
      "command:media.paged.sheet.command.nextObject",
    );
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

    // The chart is beside the cells it was made from: a click on those is
    // theirs.
    const b2 = await sheet.box("B2");
    await page.mouse.click(b2.x + 20, b2.y + 10);
    await expect(chosen(page)).toHaveText("");
    // It is over other cells: a click there is its own, and where it was
    // before a drag it is the cells' again.
    const e3 = await sheet.box("E3");
    const on: [number, number] = [e3.x + 20, e3.y + 10];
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
    // Excel's key for what lies on the cells.
    await page.keyboard.press("Control+Alt+5");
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
    await insertPicture(sheet, "flag.png", plain(RED, 120, 60));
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

  test("of two pictures in one place the menu says which is over the other @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "menu:Context/Bring to front",
      "menu:Context/Bring forward",
      "menu:Context/Send backward",
      "menu:Context/Send to back",
      "menu:Context/Delete",
      "command:media.paged.sheet.command.objectToFront",
      "command:media.paged.sheet.command.objectForward",
      "command:media.paged.sheet.command.objectBackward",
      "command:media.paged.sheet.command.objectToBack",
    );
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    const at = await sheet.box("B2");
    await insertPicture(sheet, "red.png", plain(RED, 160, 100));
    await sheet.goTo("B2");
    await insertPicture(sheet, "blue.png", plain(BLUE, 160, 100));
    const [x, y] = [at.x + 60, at.y + 50];
    /** The colour in the middle of both. */
    const over = async () => {
      const clip = { x, y, width: 1, height: 1 };
      const [r, , b] = PNG.sync.read(await page.screenshot({ clip })).data;
      if (r! > 190 && b! < 60) return "red";
      return b! > 190 && r! < 60 ? "blue" : "neither";
    };
    /** What lies there is taken, and its menu used. */
    const does = async (item: string) => {
      await page.mouse.click(x, y, { button: "right" });
      await sheet.choose(item);
    };
    await expect.poll(over).toBe("blue");
    await does("Send to back");
    await expect.poll(over).toBe("red");
    await does("Send backward");
    await expect.poll(over).toBe("blue");
    await does("Send backward");
    await expect.poll(over).toBe("red");
    await sheet.chord("z");
    await expect.poll(over).toBe("blue");
    await does("Delete");
    await expect.poll(over).toBe("red");
    await does("Delete");
    await expect.poll(over).toBe("neither");
    await sheet.chord("z");
    await sheet.chord("z");
    await expect.poll(over).toBe("blue");

    // The one under the other is reached by the keys.
    await page.keyboard.press("Escape");
    await sheet.menu("Edit", /^Select the next chart/);
    await expect(chosen(page)).toHaveText("Picture red selected");
    await sheet.submenu("Format", "Arrange", "Bring forward");
    await expect.poll(over).toBe("red");
    await sheet.submenu("Format", "Arrange", "Send to back");
    await expect.poll(over).toBe("blue");
    await sheet.submenu("Format", "Arrange", "Bring to front");
    await expect.poll(over).toBe("red");
  });

  test("a copied picture is pasted onto the cells @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.goTo("B3");
    await page.evaluate(
      async (bytes) => {
        const png = new Blob([new Uint8Array(bytes)], { type: "image/png" });
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": png }),
        ]);
      },
      [...plain(RED, 120, 60)],
    );
    await sheet.chord("v");
    await expect(chosen(page)).toHaveText(/^Picture .* selected$/);
    await expect(page.getByRole("alert")).toHaveText("");
    await sheet.menu("Edit", /^Undo/);
    await expect(chosen(page)).toHaveText("");
  });

  test("a picture dropped on the cells goes to the cell under the pointer @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const sheet = new Worksheet(page);
    await sheet.open();
    const cell = await sheet.box("D8");
    const at = { x: cell.x + 8, y: cell.y + 8 };
    await sheet.goTo("A1");
    await page.keyboard.type("kept");
    const red = {
      name: "red.png",
      type: "image/png",
      bytes: [...plain(RED, 120, 60)],
    };
    await dragFile(page, red, at, false);
    await expect(page.locator("[data-drop-intent]")).toHaveText(
      "Put the picture on the sheet",
    );
    await dragFile(page, red, at, true);
    await expect(chosen(page)).toHaveText("Picture red selected");
    await expect(sheet.address()).toHaveValue("D8");
    await expect(sheet.cell("A1")).toHaveText("kept");
    await expect
      .poll(async () => {
        const box = await redBox(page);
        return box && Math.hypot(box.x - cell.x, box.y - cell.y) < 4;
      })
      .toBe(true);
    // One step takes it back; a file of another kind is refused as before.
    await sheet.menu("Edit", /^Undo/);
    await expect(chosen(page)).toHaveText("");
    const text = { name: "notes.txt", type: "text/plain", bytes: [104, 105] };
    await dragFile(page, text, at, true);
    await expect(
      page.getByRole("group", { name: /cannot open notes\.txt/ }),
    ).toBeVisible();
  });
});
