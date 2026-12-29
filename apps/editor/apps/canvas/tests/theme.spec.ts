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

// Design system — the editor theme. A new user's theme follows the
// platform (System, editor ADR 1248 DL-D4; the suite runs as a dark
// platform, playwright.config.ts); Light and Dark are choices that
// persist. Both themes are one token set (`:root` + `.dark` in
// shell/styles/theme.css), so the assertion surface is the `dark` class
// on the editor's root plus a couple of resolved token probes.

import { test, expect, type Page } from "@playwright/test";

import { openCanvas } from "./fidelity/canvas-driver";

/** The theme is the editor's: the class on its root element (plan task
 *  E1; the app's page mirrors it onto <html> for its own canvas). */
async function htmlIsDark(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    document.querySelector("[data-paged-editor]")!.classList.contains("dark"),
  );
}

test.describe("Design system — theme", () => {
  test("a new user follows the platform, live, and tokens resolve @feat:editor-shell.theme @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    expect(await htmlIsDark(page)).toBe(true);
    // System follows the platform as it changes, and back.
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => htmlIsDark(page)).toBe(false);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => htmlIsDark(page)).toBe(true);
    const probes = await page.evaluate(() => {
      const root = document.querySelector("[data-paged-editor]")!;
      const s = getComputedStyle(root);
      return {
        railBg: s.getPropertyValue("--chrome-rail-bg").trim(),
        surround: s.getPropertyValue("--canvas-surround").trim(),
        fontSans: s.getPropertyValue("--font-sans").trim(),
        bodyFont: getComputedStyle(root).fontFamily,
      };
    });
    expect(probes.railBg).toBe("#242529");
    expect(probes.surround).toBe("#454649");
    expect(probes.fontSans).toContain("IBM Plex Sans");
    expect(probes.bodyFont).toContain("IBM Plex Sans");
  });

  test("toggle flips to light and persists across reload @feat:editor-shell.theme @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await page.evaluate(() => window.__canvas.setTheme("light"));
    await expect.poll(() => htmlIsDark(page)).toBe(false);
    const railBg = await page.evaluate(() =>
      getComputedStyle(document.querySelector("[data-paged-editor]")!)
        .getPropertyValue("--chrome-rail-bg")
        .trim(),
    );
    expect(railBg).toBe("#fafbfc");

    // The choice survives a reload (localStorage), over the dark platform.
    await page.reload();
    await openCanvas(page);
    expect(await htmlIsDark(page)).toBe(false);
    // …and back to dark.
    await page.evaluate(() => window.__canvas.setTheme("dark"));
    await expect.poll(() => htmlIsDark(page)).toBe(true);
  });

  test("values are set in Plex Sans with tabular figures, not the mono @feat:editor-shell.theme @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    // The zoom field is a value (`.pg-value`; editor ADR 1248 DL-D3).
    const value = await page.evaluate(() => {
      const el = document.querySelector("[data-paged-editor] .pg-value");
      if (!el) return null;
      const s = getComputedStyle(el);
      return { family: s.fontFamily, numeric: s.fontVariantNumeric };
    });
    expect(value?.family).toContain("IBM Plex Sans");
    expect(value?.family).not.toContain("Mono");
    expect(value?.numeric).toBe("tabular-nums");
  });

  test("the IBM Plex faces actually load @feat:editor-shell.theme @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      // Nothing on the first screen is set in the code face: ask for it.
      await document.fonts.load("12px 'IBM Plex Mono'");
      return {
        sans: document.fonts.check("13px 'IBM Plex Sans'"),
        mono: document.fonts.check("12px 'IBM Plex Mono'"),
      };
    });
    expect(loaded.sans).toBe(true);
    expect(loaded.mono).toBe(true);
  });
});
