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

// SDK Phase 5 (v1 sweep) — Wave 1 structural collection panels.
//
// Smoke-test acceptance for Pages → List / Spreads / Masters /
// Cell Styles / Table Styles / Fonts. Each panel mounts and
// renders either its row list or its empty-collection
// placeholder — both prove the channel + accessor chain
// completes.

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadViaFileInput,
  openCanvas,
  openPanel,
} from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/text-advanced.idml`;

test.describe("Phase 5 — Wave 1 structural panels", () => {
  // The Pages module works on the editor's open document, so the fixture
  // opens the way a person opens it (the file input), not through the
  // client alone.
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadViaFileInput(page, FIXTURE);
  });

  // Direct Layout PN-2: the Page list is the Pages module's List view
  // (`paged.pages`); `paged.pages-list` is a deprecated alias of it.
  test("AC-WAVE1-1b — Pages → List: Insert after makes and picks its page; Delete removes it through the confirmation @feat:editor-shell.panels.master-pages @feat:editor-shell.panels.pages-list @feat:editor-shell.panels.spreads @level:happy", async ({
    page,
  }) => {
    await openPanel(page, "paged.pages");
    await page.locator('[data-pages-view="list"]').click();
    const rows = page.locator("[data-pages-list] [data-page-row]");
    const selected = page.locator(
      "[data-pages-list] [data-page-row][data-selected]",
    );
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(1);
    const before = await rows.count();
    // Insert after rides insertPage after the named page and picks the
    // page the engine reports it made.
    await page.locator('[data-page-verb="insert"]').click();
    await expect.poll(() => rows.count()).toBe(before + 1);
    await expect(selected).toHaveCount(1);
    // Delete asks first (the Remove pages confirmation), then removes it.
    await page.locator('[data-page-verb="delete"]').click();
    await page.locator("[data-delete-pages-confirm]").click();
    await expect.poll(() => rows.count()).toBe(before);
    await expect(selected).toHaveCount(0);
  });

  test("AC-WAVE1-1c — Pages → List: Duplicate picks the copy it made @feat:editor-shell.panels.pages-list @level:happy", async ({
    page,
  }) => {
    await openPanel(page, "paged.pages");
    await page.locator('[data-pages-view="list"]').click();
    const rows = page.locator("[data-pages-list] [data-page-row]");
    const selected = page.locator(
      "[data-pages-list] [data-page-row][data-selected]",
    );
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(1);
    const before = await rows.count();
    await page.locator('[data-page-verb="insert"]').click();
    await expect.poll(() => rows.count()).toBe(before + 1);
    await expect(selected).toHaveCount(1);
    const made = await selected.getAttribute("data-page-row");
    // Duplicate copies the picked page; the copy is picked now. (The
    // footer's labelled Duplicate shows only in a tall dock.)
    await page.locator('[data-page-verb="duplicate"]').click();
    await expect.poll(() => rows.count()).toBe(before + 2);
    await expect(selected).toHaveCount(1);
    const copy = await selected.getAttribute("data-page-row");
    expect(copy).not.toBe(made);
    // Delete takes the copy away; the page it was copied from stays.
    await page.locator('[data-page-verb="delete"]').click();
    await page.locator("[data-delete-pages-confirm]").click();
    await expect.poll(() => rows.count()).toBe(before + 1);
    const ids = await rows.evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-page-row")),
    );
    expect(ids).toContain(made);
    expect(ids).not.toContain(copy);
  });
});
