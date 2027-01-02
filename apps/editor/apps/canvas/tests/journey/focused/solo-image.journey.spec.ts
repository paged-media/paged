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

// A picture as the document (editor ADRs 1265 and 1268, image ADR 498), end to
// end: its pixels are edited from the moment it is open, whatever resolution
// it says, and its file holds the same pixels, names, visibility and order
// when it is read again. A stroke is the GPU's, so this runs where there is a
// device (the `worksheet` project).

import { expect, test } from "@playwright/test";

import {
  pickNext,
  readFromDisk,
  saveDialogs,
  withDisk,
  writeToDisk,
} from "../driver/disk";
import {
  BLACK,
  BLUE,
  cornersPng,
  GREEN,
  Picture,
  RED,
  WHITE,
  YELLOW,
} from "../driver/picture";

type Page = import("@playwright/test").Page;

/** The answer that lets the open picture go. */
const WITHOUT = /^(Don\u2019t save|Open without saving)/;

/** What is said of a file that could not be opened. */
const refused = (page: Page) =>
  page
    .locator("[data-feedback-headline]")
    .filter({ hasText: /bad\.png could not be opened/ })
    .last();

// The bar shows the brush's size itself, not behind its "…".
test.use({ viewport: { width: 1600, height: 1000 } });

async function started(page: Page): Promise<Picture> {
  await withDisk(page);
  const picture = new Picture(page);
  await picture.open();
  return picture;
}

async function openFile(
  picture: Picture,
  name: string,
  bytes?: Uint8Array,
): Promise<void> {
  const { page } = picture;
  if (bytes) await writeToDisk(page, name, bytes);
  await pickNext(page, name);
  await picture.chord("o");
  await expect(picture.name()).toHaveText(name.replace(/\.[a-z]+$/, ""));
  await picture.still();
}

const corners = async (picture: Picture) => {
  await picture.shows(2, 2, RED);
  await picture.shows(117, 2, GREEN);
  await picture.shows(2, 77, BLUE);
  await picture.shows(117, 77, YELLOW);
};

test.describe("journey · a picture of its own", () => {
  test("72 and 300 ppi are the same pixels; strokes, undo and layers survive the file @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const picture = await started(page);

    // 1. The resolution changes nothing on the screen.
    await openFile(picture, "at72.png", cornersPng(120, 80, 72));
    await expect(picture.size()).toContainText("120 × 80 px · 72 ppi");
    await corners(picture);
    const zoom = await picture.zoom().textContent();
    const origin = await picture.at(0, 0);
    await openFile(picture, "at300.png", cornersPng(120, 80, 300));
    await expect(picture.size()).toContainText("120 × 80 px · 300 ppi");
    await corners(picture);
    await expect(picture.zoom()).toHaveText(zoom!);
    expect(await picture.at(0, 0)).toEqual(origin);

    // 2. The first stroke lands where the hand is: in a corner, and there
    // alone. No click before it, no question after it.
    await page.keyboard.press("b");
    const size = page.getByRole("spinbutton", { name: "Size" });
    await size.fill("6");
    await size.press("Enter");
    await picture.dab(117, 77);
    await picture.shows(117, 77, BLACK);
    await picture.shows(105, 65, YELLOW);
    await expect(picture.saved()).toHaveText("Unsaved changes");
    await picture.chord("z");
    await picture.shows(117, 77, YELLOW);
    await picture.chord("Shift+z");
    await picture.shows(117, 77, BLACK);

    // 3. A second layer holds its own stroke; the first is named and the
    // second hidden.
    await page.locator("[data-action=add-layer]").click();
    await expect(picture.layers()).toHaveCount(2);
    await picture.dab(60, 40);
    await picture.shows(60, 40, BLACK);
    await picture.rename(0, "Dot");
    await picture.rename(1, "Corners");
    await picture.eye("Dot").click();
    await picture.shows(60, 40, WHITE);
    const stack = ["Dot (hidden)", "Corners"];
    await expect.poll(() => picture.stack()).toEqual(stack);

    // 4. The file picker is asked, and reading the file again gives the same,
    // as a Photoshop picture and as a project.
    for (const file of ["layers.psd", "layers.paged"]) {
      await pickNext(page, file);
      await picture.chord("Shift+s");
      await expect(picture.saved()).toHaveText("Saved");
      await expect
        .poll(async () => (await readFromDisk(page, file))?.length ?? 0)
        .toBeGreaterThan(500);
      await openFile(picture, file);
      await expect(picture.size()).toContainText("120 × 80 px · 300 ppi");
      await expect.poll(() => picture.stack()).toEqual(stack);
      await picture.shows(2, 2, RED);
      await picture.shows(117, 77, BLACK);
      await picture.shows(60, 40, WHITE);
      await picture.eye("Dot").click();
      await picture.shows(60, 40, BLACK);
      await picture.eye("Dot").click();
      await picture.shows(60, 40, WHITE);
    }
    expect((await saveDialogs(page))[0]).toMatch(/\.psd$/);
  });

  test("New makes a picture that is painted on at once; its resolution is its print size @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const picture = await started(page);
    const form = page.getByTestId("kind-new-dialog");

    // Called off, nothing is made.
    await picture.menu("File", /^New picture/);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
    await expect(picture.size()).toContainText("1600 × 1200 px");

    await picture.menu("File", /^New picture/);
    await form.getByLabel("Width").fill("200000");
    await expect(page.getByTestId("kind-new-problem")).toBeVisible();
    await expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
    await form.getByLabel("Width").fill("200");
    await form.getByLabel("Height").fill("100");
    await form.getByLabel("Resolution").fill("72");
    await form.getByLabel("Background").selectOption({ label: "Transparent" });
    await form.getByRole("button", { name: "Create" }).click();
    await expect(picture.size()).toContainText("200 × 100 px · 72 ppi");
    await expect(picture.layers()).toHaveCount(1);
    await picture.still();
    await picture.tool("brush");
    await picture.dab(50, 50);
    await picture.shows(50, 50, BLACK);

    // The resolution says how large it prints: no pixel moves, and it is a
    // step back like any other.
    const origin = await picture.at(50, 50);
    await picture.menu("Image", /^Image size/);
    const size = page.getByRole("dialog");
    await size.getByLabel("Resolution").fill("300");
    await size.getByRole("button", { name: "Resize" }).click();
    await expect(picture.size()).toContainText("200 × 100 px · 300 ppi");
    expect(await picture.at(50, 50)).toEqual(origin);
    await picture.shows(50, 50, BLACK);
    await picture.chord("z");
    await expect(picture.size()).toContainText("200 × 100 px · 72 ppi");
    await picture.shows(50, 50, BLACK);
    await picture.chord("z");
    await picture.shows(50, 50, WHITE);

    // A crop is the tool's: Enter cuts, and one step brings the rest back.
    await page.keyboard.press("c");
    await picture.drag([0, 0], [20, 10]);
    await page.keyboard.press("Enter");
    await expect(picture.size()).toContainText("180 × 90 px");
    await picture.chord("z");
    await expect(picture.size()).toContainText("200 × 100 px");
  });

  test("a file that is no picture leaves the open one; Close asks and leaves the start screen @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const picture = await started(page);
    await openFile(picture, "good.png", cornersPng(120, 80, 72));
    await picture.tool("brush");
    await picture.dab(60, 40);
    await picture.shows(60, 40, BLACK);

    const question = page.getByRole("alertdialog");
    await writeToDisk(page, "bad.png", new TextEncoder().encode("no picture"));
    await pickNext(page, "bad.png");
    await picture.chord("o");
    await question.getByRole("button", { name: WITHOUT }).click();
    await expect(refused(page)).toBeVisible();
    await expect(picture.name()).toHaveText("good");
    await picture.shows(60, 40, BLACK);
    await picture.shows(2, 2, RED);

    await picture.menu("File", "Close");
    await question.getByRole("button", { name: WITHOUT }).click();
    await expect(picture.start()).toBeVisible();
    await expect(picture.size()).toHaveCount(0);

    // From there too, and the next good file is taken without a question.
    await pickNext(page, "bad.png");
    await picture.chord("o");
    await expect(refused(page)).toBeVisible();
    await expect(picture.start()).toBeVisible();
    await openFile(picture, "good.png");
    await corners(picture);
    await expect(picture.saved()).toHaveText("No changes");
  });
});
