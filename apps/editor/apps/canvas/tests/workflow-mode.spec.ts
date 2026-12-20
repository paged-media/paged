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

// The workflow modes as workspaces (styleguide D1-D2 + C3; the Direct
// Layout brief's 07.04 and chapter 33). A person chooses among the modes
// (the header's workspace chooser: tests/drivers/workspace.ts), the choice
// persists, and each workspace keeps its own panel set.

import { test, expect, type Page } from "@playwright/test";

import { docks, panels, workspace } from "./drivers";
import { openCanvas } from "./fidelity/canvas-driver";

// UX audit F-23 — Review is registered but mostly "soon": the chooser does
// not offer it beside the working modes (it shows while it is the one in
// use). Prepress is titled Check since Direct Layout PN-2.
const WORKSPACES = ["Design", "Content", "Check", "Data layout", "Export"];

const setMode = (page: Page, mode: string) =>
  page.evaluate((m) => window.__canvas.setMode(m), mode);

test.describe("Workflow modes — the workspaces", () => {
  test("the chooser lists the five working modes, not the placeholder Review; Design is in use @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    expect(await workspace.list(page)).toEqual(WORKSPACES);
    expect(await workspace.current(page)).toBe("Design");
    // Still a mode: switching to it shows it, in use, in the chooser.
    await setMode(page, "review");
    await expect.poll(() => workspace.current(page)).toBe("Review");
    expect(await workspace.list(page)).toContain("Review");
    await setMode(page, "design");
    await expect.poll(() => workspace.current(page)).toBe("Design");
    expect(await workspace.list(page)).not.toContain("Review");
  });

  test("choosing a workspace puts it in use; __canvas drives it too @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await workspace.choose(page, "Check");
    expect(await page.evaluate(() => window.__canvas.mode)).toBe("prepress");

    await setMode(page, "export");
    await expect.poll(() => workspace.current(page)).toBe("Export");
  });

  test("the workspace in use persists across reload @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await workspace.choose(page, "Data layout");
    await page.reload();
    await openCanvas(page);
    expect(await workspace.current(page)).toBe("Data layout");
    // Reset for other tests sharing the storage state.
    await setMode(page, "design");
  });

  test("switching workspaces swaps the panel set: Check shows the Output readiness inspector @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await workspace.choose(page, "Check");
    await expect(page.locator("[data-output-readiness-panel]")).toBeVisible();
    await setMode(page, "design");
  });

  test("a workspace keeps the panels opened in it across a round trip @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await workspace.choose(page, "Check");
    // Customise Check: open Object styles; it joins the right dock as the
    // selected tab.
    await panels.open(page, "Object styles");
    await expect(
      panels.tabById(page, "paged.object-styles", { selected: true }),
    ).toBeVisible();
    // Its tab says "Styles" (the panel's short tab title): found by id.
    await expect(
      docks
        .onSide(page, "right")
        .getByRole("tab")
        .and(panels.tabById(page, "paged.object-styles")),
    ).toHaveCount(1);

    // Leave and come back: the customisation survives (each workspace
    // keeps its own panels).
    await workspace.choose(page, "Design");
    await expect(panels.tabById(page, "paged.swatches")).toBeVisible();
    await workspace.choose(page, "Check");
    await expect(panels.tabById(page, "paged.object-styles")).toBeVisible();

    // Reset for other tests.
    await setMode(page, "design");
  });
});
