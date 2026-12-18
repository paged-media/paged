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

// Settings ▸ Density and contrast (Direct Layout ST, the brief's 12.05):
// in a German session at 200 % browser zoom, Compact, 15 px text and High
// contrast leave every label of the inspector preview (a 280 px dock)
// whole while each of its fields has focus, and the document's zoom stays
// where it was.

import { expect, test } from "@playwright/test";

import { dialogs } from "../drivers";
import { openUxiFixture } from "./harness/uxi-fixtures";

// 200 % browser zoom: a 1600 × 1000 window shows 800 × 500 CSS px, each
// two device pixels wide.
test.use({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 });

test.describe("Settings ▸ Density and contrast", () => {
  test("DL-12.05 — Compact, 15 px text and High contrast keep every label of the 280 px inspector preview whole at 200 % browser zoom in German, and the document stays at 61 % @level:edge", async ({
    page,
  }) => {
    await openUxiFixture(page, "A", "?locale=de");
    const zoom = page.locator("[data-zoom-field]");
    await zoom.fill("61%");
    await zoom.press("Enter");
    await expect(zoom).toHaveValue("61%");

    await page.keyboard.press("ControlOrMeta+Comma");
    const settings = await dialogs.expectOpen(page, "Einstellungen");
    await settings.getByText("Dichte und Kontrast", { exact: true }).click();
    const density = settings.locator('[data-settings-page="density"]');
    await expect(density).toBeVisible();
    await density.locator('[data-choice="compact"]').click();
    await density.locator('[data-choice="15"]').click();
    await density.locator('[data-choice="more"]').click();
    const editor = page.locator("[data-paged-editor]").first();
    await expect(editor).toHaveAttribute("data-density", "compact");
    await expect(editor).toHaveAttribute("data-text-size", "15");

    const sample = density.locator("[data-density-sample]");
    await expect(sample).toBeVisible();
    // A dock's width, never wider.
    expect((await sample.boundingBox())!.width).toBeLessThanOrEqual(280);
    const fields = sample.locator("[data-density-sample-field]");
    const count = await fields.count();
    expect(count).toBe(6);
    for (let i = 0; i < count; i++) {
      await fields.nth(i).focus();
      await expect(fields.nth(i)).toBeFocused();
      const clipped = await sample.evaluate((dock) => {
        const box = dock.getBoundingClientRect();
        const out: string[] = [];
        if (dock.scrollWidth > dock.clientWidth + 1) out.push("the dock");
        for (const label of dock.querySelectorAll<HTMLElement>(
          "[data-density-label]",
        )) {
          const r = label.getBoundingClientRect();
          if (r.left < box.left - 1 || r.right > box.right + 1)
            out.push(label.textContent ?? "");
          const host = label.parentElement!;
          if (host.scrollWidth > host.clientWidth + 1)
            out.push(`${label.textContent} (its row)`);
        }
        for (const input of dock.querySelectorAll("input"))
          if (input.scrollWidth > input.clientWidth + 1) out.push(input.value);
        return out;
      });
      expect(clipped, `nothing clips with field ${i} focused`).toEqual([]);
    }
    await expect(density.locator("[data-density-note]")).toHaveText(
      "Text- und Zeilenhöhen wachsen zusammen. Der Dokumentzoom bleibt bei 61 %.",
    );
    await expect(zoom).toHaveValue("61%");
  });
});
