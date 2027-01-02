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

// A picture editor without a graphics card (image ADR 498): what only the
// card runs is shown as unavailable, and says why; what has a path of its own
// (a selection, a crop, the layers, the file) works.

import { expect, test } from "@playwright/test";

import { pickNext, withDisk, writeToDisk } from "../driver/disk";
import {
  BLUE,
  cornersPng,
  Picture,
  RED,
  WHITE,
  YELLOW,
} from "../driver/picture";

test.use({ viewport: { width: 1600, height: 1000 } });

test("the brushes say what they need; a crop needs nothing @feat:editor-shell.solo-mode @level:edge", async ({
  page,
}) => {
  await withDisk(page);
  const picture = new Picture(page);
  await picture.open();
  test.skip(
    await page.evaluate(async () => {
      const { gpu } = navigator as unknown as {
        gpu?: { requestAdapter(): Promise<unknown> };
      };
      return !!(await gpu?.requestAdapter());
    }),
    "WebGPU engaged here; solo-image.journey.spec.ts covers this lane",
  );
  await writeToDisk(page, "corners.png", cornersPng(120, 80, 72));
  await pickNext(page, "corners.png");
  await picture.chord("o");
  await expect(picture.name()).toHaveText("corners");
  await picture.still();

  const tool = (name: string) =>
    page.locator(`[data-tool-slot][data-tool$=".image.tool.${name}"]`);
  await expect(tool("brush")).toHaveAttribute(
    "data-tool-status",
    "unavailable",
  );
  await expect(tool("brush")).toHaveAttribute("aria-disabled", "true");
  await expect(tool("brush")).toHaveAccessibleName("Brush (Needs WebGPU)");
  await expect(tool("marqueeRect")).toHaveAttribute("data-active", "true");
  await page.keyboard.press("b");
  await expect(tool("marqueeRect")).toHaveAttribute("data-active", "true");

  await picture.tool("crop");
  await picture.drag([0, 0], [20, 20]);
  await page.keyboard.press("Enter");
  await expect(picture.size()).toContainText("100 × 60 px");
  // The green corner ends where the cut is; the yellow one is whole.
  await picture.shows(97, 2, WHITE);
  await picture.shows(97, 57, YELLOW);
  await picture.chord("z");
  await expect(picture.size()).toContainText("120 × 80 px");
  await picture.shows(2, 2, RED);
  await picture.shows(2, 77, BLUE);
});
