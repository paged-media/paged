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

// Journey: smart filters and type on the real GPU (image ADR 494). A filter
// changes its blend mode, its mask is painted with the brush and undone;
// text turned with the canvas is typed on, still turned.

import { expect, test } from "@playwright/test";

import { Designer } from "../driver/designer";
import {
  ADJ_PANEL,
  armTool,
  clickPt,
  dragPt,
  gpuOrSkip,
  ingest,
  settledRender,
  statusText,
} from "./image-helpers";

const CMD = "media.paged.image.command";

test.describe("journey · paged.image specialist layers", () => {
  test("a smart filter's blend mode and its painted mask change the picture, and undo gives it back @feat:image.layers.smart-objects-full @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await ingest(designer, page, "filter-mask.png", "blocks");
    await gpuOrSkip(designer, "smart filters and strokes are GPU passes");
    await designer.runCommand(`${CMD}.convertForSmartFilters`);
    const plain = await settledRender(designer, page);

    // High Pass on flat quadrants: grey but at their edges.
    await designer.runCommand(`${CMD}.filterHighPass`);
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    const row = page.locator('[data-image-smart-filter="0"]');
    await expect(row).toBeAttached({ timeout: 15_000 });
    const filtered = await settledRender(designer, page);
    expect(await designer.renderDiffPixels(plain, filtered)).toBeGreaterThan(
      2000,
    );

    // Paint the filter mask black across the middle: the picture without
    // the filter shows there.
    await designer.openPanel(ADJ_PANEL);
    const paint = page.locator("[data-image-smart-mask-paint]");
    await paint.evaluate((b: HTMLElement) => b.click());
    await expect(paint).toHaveAttribute("aria-pressed", "true", {
      timeout: 15_000,
    });
    expect(await statusText(page)).toContain("Painting the filter mask");
    await armTool(designer, "media.paged.image.tool.brush");
    const stroke = () =>
      dragPt(page, [
        [130, 180],
        [200, 180],
        [300, 180],
      ]);
    await stroke();
    const painted = await settledRender(designer, page);
    const changed = await designer.renderDiffPixels(filtered, painted);
    expect(changed, "the stroke hid the filter").toBeGreaterThan(200);
    expect(
      await designer.renderDiffPixels(plain, painted),
      "nearer to the picture without the filter",
    ).toBeLessThan(await designer.renderDiffPixels(plain, filtered));

    await designer.runCommand(`${CMD}.undo`);
    const undone = await settledRender(designer, page);
    expect(await designer.renderDiffPixels(filtered, undone)).toBe(0);

    const blend = page.locator('[data-image-smart-filter-blend="0"]');
    await blend.selectOption("multiply", { force: true });
    const multiplied = await settledRender(designer, page);
    expect(
      await designer.renderDiffPixels(filtered, multiplied),
      "multiplied over the picture",
    ).toBeGreaterThan(2000);
  });

  test("text turned with the canvas is still text, and typing keeps it turned @feat:image.layers.type @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await ingest(designer, page, "turned-type.png", "blocks", 270, 200);
    await armTool(designer, "media.paged.image.tool.type");
    await page.locator("[data-image-type-text]").fill("Paged");
    // The frame's middle, which a turn leaves where it is.
    await clickPt(page, 225, 220);
    const editor = page.locator("[data-image-type-editor]");
    await expect(editor).toBeVisible({ timeout: 15_000 });
    const wide = await editor.boundingBox();
    expect(wide!.width).toBeGreaterThan(wide!.height);
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);

    await designer.runCommand(`${CMD}.rotateCw`);
    const before = await settledRender(designer, page);
    await clickPt(page, 225, 224);
    await expect(editor).toBeVisible({ timeout: 15_000 });
    const tall = await editor.boundingBox();
    expect(tall!.height, "the field is turned").toBeGreaterThan(tall!.width);
    // Another word: "Paged" already runs to the picture's edge.
    await editor.fill("Mix");
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);
    const after = await settledRender(designer, page);
    if (await designer.gpuActive())
      expect(await designer.renderDiffPixels(before, after)).toBeGreaterThan(
        20,
      );
    await clickPt(page, 225, 224);
    await expect(editor).toHaveValue("Mix", { timeout: 15_000 });
    const still = await editor.boundingBox();
    expect(still!.height, "and is still turned").toBeGreaterThan(still!.width);
  });
});
