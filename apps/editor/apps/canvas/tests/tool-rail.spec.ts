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

// Concept 1 — tool rail acceptance (replaces the retired dock
// Tools-panel spec; the rail is the only tool surface, AC-9).
//
// Covers: registry-driven slots and All tools for what a short window
// leaves off the rail (AC-1/2, ADR 1255 item 7), click + single-key
// activation (AC-3), the contentSelection==null text-suppression guard
// (AC-4), spring-loaded Space → momentary Hand (AC-5), flyout reveal +
// promote (AC-2), Alt+click group cycling, the screen-mode selector
// (AC-8, view state only), the fill/stroke cluster mount (AC-7 surface),
// Tab / Shift+Tab chrome hide, and planned tools kept off the rail and
// listed in All tools as unavailable (AC-RAIL-11, ADR 207 amended
// 2026-12-18, ADR 1255 item 10).
//
// Both shells mount the same rail, so the spec finds it through the rail
// driver (the `toolbar` "Tools", a tool by its name) and runs on both.

import { test, expect, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { rail } from "./drivers";
import { shell } from "./drivers/shell";
import { labelled, menuItemName } from "./drivers/scope";
import { openCanvas, loadIdml } from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

/** The rail's foot: fill and stroke, proof and the screen mode. */
const foot = (page: Page) =>
  page.getByRole("toolbar", { name: "Fill, stroke and view", exact: true });

/** The screen modes' button while `mode` is in use: the rail's selector,
 *  named for it; on Direct Layout Proof ▾ of the document row. */
const screenMode = (page: Page, mode: "Normal" | "Proof view") =>
  shell() === "direct"
    ? page
        .getByRole("button", { name: "Proof options", exact: true })
        .and(
          page.locator(
            `[data-screen-mode="${mode === "Normal" ? "normal" : "preview"}"]`,
          ),
        )
    : foot(page).getByRole("button", {
        name: `Screen mode: ${mode}`,
        exact: true,
      });

/** Put `name`'s slot on the rail: a short window's rail leaves families to
 *  All tools and always holds the tool in hand (editor ADR 1255). */
async function onRail(page: Page, name: string) {
  if ((await rail.tool(page, name).count()) === 0)
    await rail.select(page, name);
}

/** The flyout a secondary click on tool `face`'s slot opens. */
async function flyoutOf(page: Page, face: string) {
  await onRail(page, face);
  await rail.tool(page, face).click({ button: "right" });
  const flyout = page.getByRole("menu").last();
  await expect(flyout).toBeVisible();
  return flyout;
}

test.describe("Concept 1 — tool rail", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadIdml(page, FIXTURE);
  });

  test("AC-RAIL-1 — rail mounts with registry-driven slots; a short window leaves the rest to All tools @feat:editor-shell.tool-rail @level:smoke", async ({
    page,
  }) => {
    // A window tall enough for every slot: one slot per flyout group;
    // spot-check the families by the tool each shows first.
    await page.setViewportSize({ width: 1280, height: 1800 });
    await expect(rail.toolbar(page)).toBeVisible();
    for (const face of [
      "Selection",
      "Type",
      "Pen",
      "Rectangle",
      "Free Transform",
      "Hand",
    ]) {
      await expect(rail.tool(page, face)).toBeVisible();
    }
    await expect.poll(() => rail.hidden(page)).toBe(0);
    const every = await rail.slots(page).count();
    // Selection is the default active tool.
    expect(await rail.active(page)).toBe("Selection");

    // At 720 px the rail keeps Selection, the tool in hand and All tools,
    // fills the rest in order, and All tools counts what it cannot show
    // (ADR 1255 item 7).
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(() => rail.hidden(page)).toBeGreaterThan(0);
    const shown = await rail.slots(page).count();
    expect(shown + (await rail.hidden(page))).toBe(every);
    await expect(rail.tool(page, "Selection")).toBeVisible();
    // All tools opens from the rail's foot and stays in the window: its
    // last row of buttons is within reach.
    const dialog = await rail.openAllTools(page);
    for (const name of ["Close", "Reset rail", "Save pins"]) {
      await expect(
        dialog.getByRole("button", { name, exact: true }),
      ).toBeInViewport({ ratio: 1 });
    }
  });

  test("AC-RAIL-2 — click and single-key shortcut set the tool @feat:editor-shell.tool-rail @feat:editor-shell.keyboard-shortcuts @level:gesture", async ({
    page,
  }) => {
    // Click the Type slot.
    await rail.tool(page, "Type").click();
    await expect.poll(() => rail.active(page)).toBe("Type");
    // Press M → Rectangle (the `shape` slot).
    await page.keyboard.press("m");
    await expect.poll(() => rail.active(page)).toBe("Rectangle");
    await expect(rail.tool(page, "Type")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("AC-RAIL-3 — tool shortcuts are inert while a text caret is active @feat:editor-shell.tool-rail @level:gesture", async ({
    page,
  }) => {
    // Seed a (synthetic) content selection — the guard only checks
    // that a caret exists, not that the story resolves.
    await page.evaluate(() => {
      (
        window as unknown as {
          __canvas: {
            setContentSelection: (
              sel: { storyId: string; start: number; end: number } | null,
            ) => void;
          };
        }
      ).__canvas.setContentSelection({ storyId: "story0", start: 0, end: 0 });
    });
    await page.keyboard.press("m");
    // Still Selection — the shortcut was suppressed.
    await expect.poll(() => rail.active(page)).toBe("Selection");
    // Clear the caret → the same key now switches tools.
    await page.evaluate(() => {
      (
        window as unknown as {
          __canvas: { setContentSelection: (sel: null) => void };
        }
      ).__canvas.setContentSelection(null);
    });
    await page.keyboard.press("m");
    await expect.poll(() => rail.active(page)).toBe("Rectangle");
  });

  test("AC-RAIL-4 — holding Space spring-loads a momentary Hand @feat:editor-shell.tool-rail @feat:editor-tools.nav.pan @level:happy", async ({
    page,
  }) => {
    await expect.poll(() => rail.active(page)).toBe("Selection");
    await page.keyboard.down(" ");
    await expect.poll(() => rail.active(page)).toBe("Hand");
    await page.keyboard.up(" ");
    // Reverts to the base tool on release.
    await expect.poll(() => rail.active(page)).toBe("Selection");
  });

  test("AC-RAIL-5 — flyout reveals hidden tools and promotes the pick @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    // Right-click opens a slot's flyout (long-press is the other path):
    // paged.draw's Anchors and paths, a family of its own since Direct
    // Layout 10.08 (draw-bundle `tool-families.ts`), Add Anchor its face.
    const flyout = await flyoutOf(page, "Add Anchor Point");
    for (const name of [
      "Add Anchor Point",
      "Delete Anchor Point",
      "Convert Direction Point",
      "Curvature",
    ]) {
      await expect(
        flyout.getByRole("menuitem", { name: menuItemName(name) }),
      ).toBeVisible();
    }
    // Pick Delete Anchor → it becomes the slot face and the active tool.
    await flyout
      .getByRole("menuitem", { name: menuItemName("Delete Anchor Point") })
      .click();
    await expect.poll(() => rail.active(page)).toBe("Delete Anchor Point");
    await expect(rail.tool(page, "Add Anchor Point")).toHaveCount(0);
  });

  test("AC-RAIL-6 — Alt+click cycles the slot through its group @feat:editor-shell.tool-rail @level:gesture", async ({
    page,
  }) => {
    await onRail(page, "Rectangle");
    await rail.tool(page, "Rectangle").click(); // Rectangle (group default)
    await expect.poll(() => rail.active(page)).toBe("Rectangle");
    await rail.tool(page, "Rectangle").click({ modifiers: ["Alt"] }); // → Ellipse
    await expect(rail.tool(page, "Ellipse")).toBeVisible();
    await rail.tool(page, "Ellipse").click({ modifiers: ["Alt"] }); // → Polygon
    await expect(rail.tool(page, "Polygon")).toBeVisible();
  });

  test("AC-RAIL-7 — screen-mode selector is view state only @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    // The `preview` mode is called "Proof view".
    await expect(screenMode(page, "Normal")).toBeVisible();
    await screenMode(page, "Normal").click();
    await page
      .getByRole(shell() === "direct" ? "menuitemcheckbox" : "menuitemradio", {
        name: "Proof view",
        exact: true,
      })
      .click();
    await expect(screenMode(page, "Proof view")).toBeVisible();
    // W toggles back to Normal (text-suppressed like tool shortcuts).
    await page.keyboard.press("w");
    await expect(screenMode(page, "Normal")).toBeVisible();
  });

  test("AC-RAIL-8 — fill/stroke cluster mounts at the rail foot @feat:editor-shell.tool-rail @level:smoke", async ({
    page,
  }) => {
    await expect(foot(page)).toBeVisible();
    await expect(
      foot(page).getByRole("button", { name: /^Fill — / }),
    ).toBeVisible();
    await expect(
      foot(page).getByRole("button", { name: /^Stroke — / }),
    ).toBeVisible();
  });

  test('AC-RAIL-9 — with "Tab hides panels (InDesign)" on, Tab hides the chrome and Tab restores it @feat:editor-shell.tool-rail @level:happy', async ({
    page,
  }) => {
    await expect(rail.toolbar(page)).toBeVisible();
    // Tab hides the chrome on the canvas the user clicked into only with the
    // opt-in preference on (ADR 234, amended by ADR 1201 D-03): a
    // pointerdown on the viewport surface, as a click in it delivers.
    await page.evaluate(() =>
      (
        globalThis as unknown as {
          __canvas: {
            registries: { commands: { invoke(id: string): Promise<unknown> } };
          };
        }
      ).__canvas.registries.commands.invoke("paged.preferences.tabHidesPanels"),
    );
    await page.evaluate(() =>
      document
        .querySelector('[data-canvas-surface="viewport"]')
        ?.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 }),
        ),
    );
    await page.keyboard.press("Tab");
    await expect(rail.toolbar(page)).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(rail.toolbar(page)).toBeVisible();
  });

  test("AC-RAIL-10 — tear-off opens a floating palette for the group @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    const flyout = await flyoutOf(page, "Rectangle");
    await flyout.getByRole("menuitem", { name: /Tear off$/ }).click();
    const palette = page.getByRole("toolbar", {
      name: "Rectangle tools",
      exact: true,
    });
    await expect(palette).toBeVisible();
    // Picking from the palette activates the tool.
    await palette.getByRole("button", { name: labelled("Ellipse") }).click();
    await expect(rail.tool(page, "Ellipse")).toBeVisible();
    await palette
      .getByRole("button", { name: "Close palette", exact: true })
      .click();
    await expect(palette).toBeHidden();
  });

  test("AC-RAIL-11 — planned tools stay off the rail; All tools lists them as unavailable, inert @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    // No slot shows a planned tool (ADR 207, amended 2026-12-18; ADR 1255
    // item 10): a rail button that does nothing reads as a bug in the
    // user's input. Every slot the rail shows takes a click.
    await page.setViewportSize({ width: 1280, height: 1800 });
    await expect.poll(() => rail.hidden(page)).toBe(0);
    await expect(rail.slots(page).first()).toBeVisible();
    await expect(
      rail.slots(page).and(page.locator("[aria-disabled]")),
    ).toHaveCount(0);
    await expect(rail.tool(page, "Gap")).toHaveCount(0);

    // All tools still names it, under "Unavailable in this build": the
    // toolbox reads complete and the eventual home of each is visible.
    const dialog = await rail.openAllTools(page);
    const unavailable = dialog.getByRole("region", {
      name: "Unavailable in this build",
      exact: true,
    });
    await expect(unavailable).toBeVisible();
    const gap = unavailable
      .locator('[aria-disabled="true"]')
      .filter({ hasText: /^Gap$/ });
    // Inert: disabled, not a button, and no shortcut (a planned tool's key
    // is reserved, not bound).
    await expect(gap).toHaveCount(1);
    await expect(gap).toHaveText("Gap");
    await expect(unavailable.getByRole("button")).toHaveCount(0);
    // `force`: aria-disabled already makes Playwright refuse the click,
    // which is the point; a real pointer still reaches the row.
    await gap.click({ force: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => rail.active(page)).toBe("Selection");

    // A planned tool contributes no activation command either — a
    // command-palette entry that does nothing is the same lie.
    const hasCommand = await page.evaluate(() =>
      Boolean(
        (
          globalThis as unknown as {
            __canvas: {
              registries: { commands: { get: (id: string) => unknown } };
            };
          }
        ).__canvas.registries.commands.get(
          "paged.tool.activate.paged.tool.gap",
        ),
      ),
    );
    expect(hasCommand).toBe(false);

    // The transform slot faces its group default, Free Transform (editor
    // ADR 295), now that it is wired: a planned member would have yielded
    // the face to a working sibling.
    await expect(rail.tool(page, "Free Transform")).toBeVisible();
  });

  test("AC-RAIL-12 — the frame slot draws (its three tools are wired) @feat:editor-shell.tool-rail @feat:editor-tools.draw.rectangle @level:happy", async ({
    page,
  }) => {
    // Rectangle Frame is the slot's group default and carries a real
    // gesture — the rail's `f` promise. Alt+click cycles to the other
    // two, which are wired to the Ellipse / Polygon handlers.
    await onRail(page, "Rectangle Frame");
    await rail.tool(page, "Rectangle Frame").click();
    await expect.poll(() => rail.active(page)).toBe("Rectangle Frame");
    const hasGesture = (id: string) =>
      page.evaluate(
        (toolId) =>
          Boolean(
            (
              globalThis as unknown as {
                __canvas: {
                  registries: {
                    tools: {
                      get: (id: string) => { gesture?: unknown } | undefined;
                    };
                  };
                };
              }
            ).__canvas.registries.tools.get(toolId)?.gesture,
          ),
        id,
      );
    expect(await hasGesture("paged.tool.rectangleFrame")).toBe(true);
    expect(await hasGesture("paged.tool.ellipseFrame")).toBe(true);
    expect(await hasGesture("paged.tool.polygonFrame")).toBe(true);
    await rail.tool(page, "Rectangle Frame").click({ modifiers: ["Alt"] });
    await expect(rail.tool(page, "Ellipse Frame")).toBeVisible();
  });
});
