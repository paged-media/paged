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
// (the cockpit's mode switcher, the Direct Layout header's workspace
// chooser: tests/drivers/workspace.ts), the choice persists, and each
// workspace keeps its own panel set. The cockpit's mode-aware context
// toolbar and its panel rail have no Direct Layout counterpart: their
// tests are marked legacy-only and leave with the cockpit (CL-3).

import { test, expect, type Page } from "@playwright/test";

import {
  bar,
  cockpit,
  docks,
  failsOnDirect,
  legacyOnly,
  panels,
  workspace,
} from "./drivers";
import { openCanvas } from "./fidelity/canvas-driver";
import { openDataStep } from "./journey/plugins/data-workspace";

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
    failsOnDirect(
      test,
      "2026-12-19",
      "a workflow mode's workspace opens with the docks of the one before; the mode's panel set (cockpit-modes.ts slots) does not seed it",
    );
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
    expect(await docks.sideOf(page, "Object styles")).toBe("right");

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

test.describe("Cockpit — the mode-aware context toolbar and the panel rail", () => {
  legacyOnly(
    test,
    "the context toolbar's per-mode segment and the panel rail (Direct Layout: one control bar, panels from the Window menu and the docks)",
  );

  test("the context toolbar follows the mode @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await expect(bar.region(page)).toHaveAttribute("data-mode", "design");
    await workspace.choose(page, "Check");
    await expect(bar.region(page)).toHaveAttribute("data-mode", "prepress");
    await setMode(page, "design");
  });

  test("the panel rail opens a panel as a right-dock tab and closes it @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    const item = cockpit.panelRailItem(page, "Styles");
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute("aria-pressed", "false");

    // Click → the panel joins the right dock as the active tab.
    await item.click();
    await expect(item).toHaveAttribute("aria-pressed", "true");
    await expect(
      panels.tabById(page, "paged.object-styles", { selected: true }),
    ).toBeVisible();

    // Click again → the tab closes and the rail un-highlights.
    await item.click();
    await expect(item).toHaveAttribute("aria-pressed", "false");
    await expect(panels.tabById(page, "paged.object-styles")).toHaveCount(0);
  });

  test("each mode renders its toolbar segment @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    // Design: the selection-aware control bar (it replaced five pills
    // that repeated the rail's tools). With nothing open it says how to
    // start; the Preview toggle is always there.
    await expect(page.locator('[data-control-bar="document"]')).toBeVisible();
    await expect(
      page.locator('[data-cockpit-action="preview-toggle"]'),
    ).toBeVisible();

    // Export: the real PDF button.
    await setMode(page, "export");
    await expect(
      page.locator('[data-cockpit-action="export-pdf"]'),
    ).toBeVisible();

    // Prepress: the working-profile chip.
    await setMode(page, "prepress");
    await expect(
      page.locator('[data-cockpit-action="output-profile"]'),
    ).toBeVisible();

    await setMode(page, "design");
  });
});

// W2.8 — context toolbars carry REAL pills (selection/context-aware
// quick actions) or HONEST disabled seams, never fake-interactive.
// Each test proves a pill's real effect via observable UI state (a
// dock tab activating, a toggle pill flipping `data-on`, a pill's
// honest-disabled state) — no document load required for the chrome.
test.describe("Cockpit — per-mode REAL context-toolbar pills (W2.8)", () => {
  legacyOnly(
    test,
    "the context toolbar's per-mode pills (Direct Layout: the control bar's contexts, editor ADR 1254)",
  );

  test("Design — Preview pill reflects the real screen mode @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    const preview = page.locator('[data-cockpit-action="preview-toggle"]');
    await expect(preview).toBeVisible();
    await expect(preview).not.toHaveAttribute("data-on", "");
    // Click toggles the real screen-mode state — the pill fills.
    await preview.click();
    await expect(preview).toHaveAttribute("data-on", "");
    await preview.click();
    await expect(preview).not.toHaveAttribute("data-on", "");
  });

  test("Content — formatting raises are honest-disabled with no text selection @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "content");
    const character = page.locator('[data-cockpit-action="content-character"]');
    await expect(character).toBeVisible();
    // No caret → honest disabled, with an explanatory tooltip.
    await expect(character).toBeDisabled();
    await expect(character).toHaveAttribute(
      "title",
      /caret in text to format characters/i,
    );
    // The live selection readout reports "No text selection".
    await expect(
      page.locator('[data-cockpit-action="content-selection"]'),
    ).toHaveText(/no text selection/i);
    await setMode(page, "design");
  });

  test("Content — a text selection enables + drives the Character raise @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "content");
    // Drive a content selection through the __canvas debug setter
    // (the same affordance the Character-panel specs use). This flips
    // the toolbar's caret-awareness without a loaded story.
    await page.evaluate(() => {
      const c = globalThis as unknown as {
        __canvas: {
          setContentSelection: (sel: {
            storyId: string;
            start: number;
            end: number;
          }) => void;
        };
      };
      c.__canvas.setContentSelection({ storyId: "story-1", start: 0, end: 4 });
    });
    const character = page.locator('[data-cockpit-action="content-character"]');
    await expect(character).toBeEnabled();
    await expect(
      page.locator('[data-cockpit-action="content-selection"]'),
    ).toHaveText(/text selected/i);
    // Clicking raises the Character formatting dock — a REAL, observable
    // effect (the panel joins the right dock as the active tab).
    await character.click();
    await expect(
      panels.tabById(page, "paged.character", { selected: true }),
    ).toBeVisible();
    await setMode(page, "design");
  });

  test("Prepress — the Bleed pill drives the real screen mode @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "prepress");
    const bleed = page.locator('[data-cockpit-action="prepress-bleed"]');
    await expect(bleed).toBeVisible();
    await expect(bleed).not.toHaveAttribute("data-on", "");
    await bleed.click();
    await expect(bleed).toHaveAttribute("data-on", "");
    await bleed.click();
    await expect(bleed).not.toHaveAttribute("data-on", "");
    // Validate is honest-disabled until a document is loaded.
    await expect(
      page.locator('[data-cockpit-action="prepress-validate"]'),
    ).toBeDisabled();
    await setMode(page, "design");
  });

  test("Data — the Data workspace pill raises its dock (real focus) @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "data");
    const workspace = page.locator('[data-cockpit-action="data-workspace"]');
    await expect(workspace).toBeEnabled();
    // The paged.data workspace (editor ADR 1245) is Data mode's seeded
    // dock, so the pill reads as the active panel and its content renders
    // — a REAL, observable focus state (`data-on` + the panel body).
    await workspace.click();
    await expect(workspace).toHaveAttribute("data-on", "");
    // With no data source yet it opens at Connect source; Bind fields
    // says what is missing and leads back to it rather than dead controls.
    // (The dock's width decides whether the steps are tabs or one selector.)
    await expect(page.locator('[data-data-workspace="connect"]')).toBeVisible();
    await openDataStep(page, "bind");
    await expect(page.locator("[data-data-bind-empty]")).toBeVisible();
    await page.locator("[data-data-bind-open-sources]").click();
    await expect(page.locator('[data-data-workspace="connect"]')).toBeVisible();
    await setMode(page, "design");
  });

  test("Review — the Comments pill raises its dock (real focus) @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "review");
    const comments = page.locator('[data-cockpit-action="review-comments"]');
    await expect(comments).toBeEnabled();
    await comments.click();
    await expect(
      panels.tabById(page, "paged.comments", { selected: true }),
    ).toBeVisible();
    await expect(comments).toHaveAttribute("data-on", "");
    await setMode(page, "design");
  });

  test("Export — the image pill is honest-disabled with no document @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await setMode(page, "export");
    // No document open → the LIVE output honestly disables. (The IDML pill is
    // gone — IDML is the paged.publish plugin exporter now, ADR-022 Phase 5.)
    await expect(
      page.locator('[data-cockpit-action="export-image"]'),
    ).toBeDisabled();
    await setMode(page, "design");
  });
});
