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

// Settings ▸ Appearance ▸ Pasteboard: the tone around the pages is drawn by
// the engine, so the stylesheet's colour has to reach the worker. Read from
// the screen: once in the interface's own tone, light and dark, and once in
// a tone the user chose, which a change of theme leaves alone.

import { expect, test, type Page } from "@playwright/test";
import { PNG } from "pngjs";

import * as documents from "../../drivers/documents";
import { openCanvas } from "../../fidelity/canvas-driver";

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** `--canvas-surround` of the "Mid grey" choice. */
const MEDIUM = "#9a9a9e";

/** The colour a few pixels in from the canvas's lower left corner: no page
 *  reaches it in a document that fits its window. */
async function pasteboard(page: Page): Promise<string> {
  const box = await page.locator("canvas").first().boundingBox();
  const shot = PNG.sync.read(
    await page.screenshot({
      clip: {
        x: box!.x + 6,
        y: box!.y + box!.height - 10,
        width: 1,
        height: 1,
      },
    }),
  );
  return hex(shot.data[0]!, shot.data[1]!, shot.data[2]!);
}

test("setting paged.pasteboard: the engine paints the tone around the pages, the interface's or the user's own", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openCanvas(page, { search: "?workspace=direct" });
  await documents.open(page, documents.COVER_STUDIES);
  await expect.poll(() => pasteboard(page)).toBe("#d9d9db");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => pasteboard(page)).toBe("#454649");

  await page.evaluate(() =>
    (globalThis as any).__canvas.registries.commands.invoke(
      "paged.settings.open",
      {
        page: "appearance",
      },
    ),
  );
  await page
    .locator('[data-setting-row="paged.pasteboard"] [data-choice="medium"]')
    .click();
  await page.locator("[data-settings-done]").click();
  await expect.poll(() => pasteboard(page)).toBe(MEDIUM);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("[data-paged-editor]")).not.toHaveClass(/\bdark\b/);
  expect(await pasteboard(page)).toBe(MEDIUM);
});
