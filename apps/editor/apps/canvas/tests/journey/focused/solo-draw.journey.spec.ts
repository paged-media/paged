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

// A drawing of its own, from the first rectangle to the exported artboards:
// where an artboard is and its place in the order are two things, a file
// keeps both, and an export has the chosen artboards, each cut at its edges.

import { gzipSync } from "node:zlib";

import { unzip } from "@paged-media/helpers";
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";

import { pickNext, saveDialogs, withDisk, writeToDisk } from "../driver/disk";
import { Drawing } from "../driver/drawing";

type Page = import("@playwright/test").Page;

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">
<rect x="20" y="20" width="60" height="40" fill="#ff0000"/></svg>`;
/** Two pages with a red square each, as Illustrator writes them too. */
function pdf(): string {
  const square = "1 0 0 rg 20 20 60 40 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ...[120, 200].map(
      (width) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 80] /Contents 5 0 R >>`,
    ),
    `<< /Length ${square.length} >>\nstream\n${square}\nendstream`,
  ];
  let text = "%PDF-1.6\n";
  const at = objects.map((body, i) => {
    const offset = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const table = at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`);
  return `${text}xref\n0 6\n0000000000 65535 f \n${table.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`;
}
const WHITE = [255, 255, 255];

const utf8 = (text: string) => new TextEncoder().encode(text);

test.use({ viewport: { width: 1440, height: 900 } });

async function started(page: Page): Promise<Drawing> {
  await withDisk(page);
  const drawing = new Drawing(page);
  await drawing.open();
  return drawing;
}

/** Is the pixel dark (the ink black is a little lighter than none)? */
const inked = ([r, g, b]: readonly number[]) => r! + g! + b! < 200;

const shape = (drawing: Drawing, x: number, y: number, there: boolean) =>
  expect
    .poll(async () => inked(await drawing.colour(x, y)), { timeout: 10_000 })
    .toBe(there);

/** Does a hairline run through the point? Its selection would lie on it. */
const line = async (drawing: Drawing, x: number, y: number, there: boolean) => {
  await drawing.page.keyboard.press("Escape");
  await expect
    .poll(
      async () => {
        const at = await drawing.at(x, y);
        const png = PNG.sync.read(
          await drawing.page.screenshot({
            clip: {
              x: Math.round(at.x) - 2,
              y: Math.round(at.y) - 2,
              width: 5,
              height: 5,
            },
          }),
        );
        return png.data.some((v, i) => i % 4 === 0 && v < 150);
      },
      { timeout: 10_000 },
    )
    .toBe(there);
};

/** The size of each picture, and whether it is dark at a point. */
function picture(bytes: Uint8Array) {
  const png = PNG.sync.read(Buffer.from(bytes));
  return {
    size: [png.width, png.height],
    dark: (x: number, y: number) =>
      inked([...png.data.subarray((y * png.width + x) * 4)].slice(0, 3)),
  };
}

test.describe("journey · a drawing of its own", () => {
  test("the first drag draws; each step goes back and comes again @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const drawing = await started(page);
    await expect(drawing.saved()).toHaveText("Not saved yet");
    await expect(drawing.crumb()).toHaveText(/Artboard 1/);
    await expect(drawing.foot()).toHaveCount(0);
    await expect(drawing.caption(1)).toHaveText("Artboard 1");

    // Nothing was clicked before: the rectangle tool is in hand.
    await drawing.drag([100, 100], [300, 250]);
    await expect(drawing.objects("Rectangle")).toHaveCount(1);
    await line(drawing, 150, 100, true);
    await drawing.shows(200, 175, WHITE);
    await expect(drawing.saved()).toHaveText("Unsaved changes");
    await drawing.chord("z");
    await expect(drawing.objects("Rectangle")).toHaveCount(0);
    await line(drawing, 150, 100, false);
    await drawing.chord("Shift+z");
    await expect(drawing.objects("Rectangle")).toHaveCount(1);
    await line(drawing, 150, 100, true);

    // Nothing of a publication is offered.
    for (const word of ["Facing pages", "Thread", "Parent page", "Bleed"])
      expect(await drawing.search(word)).not.toMatch(new RegExp(word, "i"));
  });

  test("an artboard's place and its turn are two things; two of three are exported, cut at their edges @feat:layout-model.artboards @level:happy", async ({
    page,
  }) => {
    const drawing = await started(page);
    await drawing.make({ width: "200", height: "100", boards: "3" });
    await expect
      .poll(() => drawing.boards())
      .toEqual([
        { name: null, size: [200, 100], at: [0, 0] },
        { name: null, size: [200, 100], at: [272, 0] },
        { name: null, size: [200, 100], at: [544, 0] },
      ]);
    await expect(drawing.foot()).toHaveText("Artboard 1 of 3");
    await drawing.fitAll();

    // Black without an outline, one on each; the second runs over the edge.
    await page.getByRole("button", { name: "Swap", exact: true }).click();
    await drawing.drag([20, 20], [80, 80]);
    await page.keyboard.press("m");
    await drawing.drag([272 + 150, 10], [272 + 230, 60]);
    await page.keyboard.press("m");
    await drawing.drag([544 + 120, 30], [544 + 180, 70]);
    await expect(drawing.objects("Rectangle")).toHaveCount(3);
    await page.keyboard.press("Escape");
    for (const [i, name] of ["Front", "Back", "Flap"].entries())
      await drawing.nameBoard(i, name);
    await expect(drawing.caption(3)).toHaveText("Flap");

    // Moved on the canvas: its artwork goes along, its turn does not change.
    await drawing.fitAll();
    await page.keyboard.press("Shift+O");
    await drawing.drag([544 + 60, 50], [544 + 60, 250]);
    await expect.poll(() => drawing.order()).toEqual(["Front", "Back", "Flap"]);
    const moved = (await drawing.boards())[2]!.at;
    expect(moved[1]).toBeGreaterThan(150);
    await drawing.fitAll();
    await shape(drawing, moved[0] + 150, moved[1] + 50, true);

    // Another turn: no artboard moves.
    await drawing.menu("Object", "Artboards", /^Move .*earlier/i);
    await expect.poll(() => drawing.order()).toEqual(["Front", "Flap", "Back"]);
    await drawing.menu("Object", "Artboards", /^Move .*earlier/i);
    const boards = [
      { name: "Flap", size: [200, 100], at: moved },
      { name: "Front", size: [200, 100], at: [0, 0] },
      { name: "Back", size: [200, 100], at: [272, 0] },
    ];
    await expect.poll(() => drawing.boards()).toEqual(boards);

    // The file keeps the names, the places and the order.
    await pickNext(page, "folder.paged");
    await drawing.chord("s");
    await expect(drawing.saved()).toHaveText("Saved");
    await drawing.make({ width: "50", height: "50", boards: "1" });
    await expect.poll(() => drawing.order()).toEqual([null]);
    await pickNext(page, "folder.paged");
    await drawing.chord("o");
    await expect(drawing.name()).toHaveText("folder");
    await expect.poll(() => drawing.boards()).toEqual(boards);
    await drawing.fitAll();
    await shape(drawing, moved[0] + 150, moved[1] + 50, true);
    await shape(drawing, 50, 50, true);

    // Two of them, in their order, as pictures of their own size.
    const form = drawing.exportForm();
    const chosen = async (format: string) => {
      await drawing.menu("File", /^Export artboards/);
      await form.getByLabel(/^Front/).uncheck();
      await form.getByRole("button", { name: format, exact: true }).click();
      return drawing.download(() =>
        form.getByRole("button", { name: "Export", exact: true }).click(),
      );
    };
    const pngs = await unzip((await chosen("PNG")).bytes);
    expect(pngs.map(([name]) => name)).toEqual(["Flap.png", "Back.png"]);
    const [flap, back] = pngs.map(([, bytes]) => picture(bytes));
    expect([flap!.size, back!.size]).toEqual([
      [200, 100],
      [200, 100],
    ]);
    expect([flap!.dark(150, 50), flap!.dark(50, 50)]).toEqual([true, false]);
    expect([back!.dark(199, 30), back!.dark(100, 30)]).toEqual([true, false]);

    const svgs = await unzip((await chosen("SVG")).bytes);
    expect(svgs.map(([name]) => name)).toEqual(["Flap.svg", "Back.svg"]);
    for (const [, svg] of svgs)
      expect(new TextDecoder().decode(svg)).toMatch(
        /<svg[^>]*viewBox="0 0 200 100"/,
      );

    // The two as one PDF; read again, they are two artboards.
    const pdf = await chosen("PDF");
    expect(pdf.name).toBe("folder.pdf");
    await writeToDisk(page, pdf.name, pdf.bytes);
    await pickNext(page, pdf.name);
    await drawing.chord("o");
    await expect
      .poll(async () => (await drawing.boards()).map((b) => b.size))
      .toEqual([
        [200, 100],
        [200, 100],
      ]);
    await drawing.still();
    await shape(drawing, 150, 50, true);
    await shape(drawing, 50, 50, false);
  });

  test("New asks for the size in the units chosen and how many artboards @feat:editor-shell.solo-mode @level:happy", async ({
    page,
  }) => {
    const drawing = await started(page);
    const form = drawing.newForm();

    // Called off, nothing is made.
    await drawing.drag([100, 100], [300, 250]);
    await drawing.menu("File", /^New drawing/);
    await form.getByLabel("Width").fill("0");
    await expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(drawing.objects("Rectangle")).toHaveCount(1);
    await drawing.chord("z");

    await drawing.make({
      units: "Millimeters",
      width: "100",
      height: "50",
      boards: "2",
    });
    await expect
      .poll(async () => (await drawing.boards()).map((b) => b.size))
      .toEqual([
        [283, 142],
        [283, 142],
      ]);
    await drawing.pick(0);
    await expect(page.locator("[data-artboard-width] input")).toHaveValue(
      "100 mm",
    );
    await expect(drawing.foot()).toHaveText("Artboard 1 of 2");
    await page.getByRole("button", { name: "Next artboard" }).click();
    await expect(drawing.foot()).toHaveText("Artboard 2 of 2");
  });

  test("a value typed in a field and not entered is saved too @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const drawing = await started(page);
    await drawing.make({ width: "400", height: "300" });
    await drawing.pick(0);
    const width = page.locator("[data-artboard-width] input");
    await pickNext(page, "card.paged");
    await width.fill("123");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(drawing.saved()).toHaveText("Saved");
    await expect(width).toBeFocused();
    await drawing.make({ width: "50", height: "50" });
    await pickNext(page, "card.paged");
    await drawing.chord("o");
    await expect(drawing.name()).toHaveText("card");
    expect((await drawing.boards()).map((b) => b.size)).toEqual([[123, 300]]);
  });

  test("an SVG becomes a drawing of its size; what is no drawing leaves the open one @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const drawing = await started(page);
    await writeToDisk(page, "mark.svg", utf8(MARK));
    await pickNext(page, "mark.svg");
    await drawing.chord("o");
    await expect(drawing.name()).toHaveText("mark");
    await expect
      .poll(async () => (await drawing.boards()).map((b) => b.size))
      .toEqual([[120, 80]]);
    await drawing.still();
    await drawing.shows(50, 40, [255, 0, 0]);
    await drawing.shows(10, 10, WHITE);

    await writeToDisk(page, "bad.svg", utf8("no drawing"));
    await pickNext(page, "bad.svg");
    await drawing.chord("o");
    await expect(
      page
        .locator("[data-feedback-headline]")
        .filter({ hasText: /bad\.svg could not be opened/ })
        .last(),
    ).toBeVisible();
    await expect(drawing.name()).toHaveText("mark");
    await drawing.shows(50, 40, [255, 0, 0]);

    // It came from an SVG and is saved as a drawing.
    await pickNext(page, "mark.paged");
    await drawing.chord("s");
    await expect(drawing.saved()).toHaveText("Saved");
    expect((await saveDialogs(page)).at(-1)).toBe("mark.paged");

    await drawing.menu("File", "Close");
    await expect(drawing.start()).toBeVisible();
  });

  test("a PDF's pages, an Illustrator file with a PDF in it and a packed SVG are artboards @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const drawing = await started(page);
    const sizes = async () => (await drawing.boards()).map((b) => b.size);
    const open = async (name: string, bytes: Uint8Array) => {
      await writeToDisk(page, name, bytes);
      await pickNext(page, name);
      await drawing.chord("o");
    };
    for (const name of ["leaflet.pdf", "logo.ai"]) {
      await open(name, utf8(pdf()));
      await expect(drawing.name()).toHaveText(name.split(".")[0]!);
      await expect.poll(sizes).toEqual([
        [120, 80],
        [200, 80],
      ]);
      await drawing.still();
      await drawing.shows(50, 40, [255, 0, 0]);
    }

    await open("packed.svgz", new Uint8Array(gzipSync(MARK)));
    await expect(drawing.name()).toHaveText("packed");
    await expect.poll(sizes).toEqual([[120, 80]]);

    // An old Illustrator file is PostScript, which holds no pages to read.
    await open("old.ai", utf8("%!PS-Adobe-3.0\n%%BoundingBox: 0 0 9 9\n"));
    await expect(
      page
        .locator("[data-feedback-headline]")
        .filter({ hasText: /old\.ai could not be opened/ })
        .last(),
    ).toBeVisible();
    await expect(drawing.name()).toHaveText("packed");
  });
});
