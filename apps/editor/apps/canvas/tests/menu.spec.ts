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

// SDK Phase 4 — menu via commands.
//
// The canvas app registers File / Edit / View commands +
// MenuItemContributions at startup; the shell's MenuBar projects
// them as DropdownMenus. This spec proves the menu items are
// reachable and invoke their commands.

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { menuItemName } from "./drivers/scope";
import { openCanvas, loadViaFileInput } from "./fidelity/canvas-driver";
import { Designer } from "./journey/driver/designer";
import { selectElements } from "./e2e/harness/ui";
import { treeIds } from "./e2e/harness/viewport";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

test.describe("Phase 4 — menu via commands", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadViaFileInput(page, FIXTURE);
  });

  test("AC-MENU-1 — File / Edit / View menu buttons render @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    // The MenuBar renders one top-level trigger (a menubar `menuitem`,
    // editor ADR 234) per registered
    // top-level menu path. With File/Open, Edit/Undo+Redo, and
    // View/Zoom* registered, all three menu buttons must appear.
    await expect(
      page
        .locator('nav[aria-label="Main menu"]')
        .getByRole("menuitem", { name: "File", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator('nav[aria-label="Main menu"]')
        .getByRole("menuitem", { name: "Edit", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator('nav[aria-label="Main menu"]')
        .getByRole("menuitem", { name: "View", exact: true }),
    ).toBeVisible();
  });

  test("AC-MENU-2 — clicking View opens a menu listing the zoom commands @feat:editor-shell.menus @feat:editor-tools.nav.zoom @level:gesture", async ({
    page,
  }) => {
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "View", exact: true })
      .click();
    // Radix DropdownMenuContent renders into a portal; the visible
    // items should include the four zoom entries.
    await expect(page.getByRole("menuitem", { name: "Zoom in" })).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Zoom out" }),
    ).toBeVisible();
    // The label, then its key column (⌘1 / Ctrl+1).
    await expect(
      page.getByRole("menuitem", { name: menuItemName("100%") }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Fit document" }),
    ).toBeVisible();
  });

  test("AC-MENU-3 — 'Fit document' menu item is clickable without error", async ({
    page,
  }) => {
    // Open View menu, click Fit document. The handler invokes
    // `commands.invoke("paged.view.zoomFit")` which queues a camera
    // animation; we don't observe the camera state here (it's not
    // exposed through __canvas) — the assertion is just that the
    // click doesn't throw and the menu closes.
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "View", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Fit document" }).click();
    // Menu closes after invocation.
    await expect(
      page.getByRole("menuitem", { name: "Fit document" }),
    ).not.toBeVisible();
  });

  test("AC-MENU-4 — Edit menu lists Undo and Redo as registered commands @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "Edit", exact: true })
      .click();
    await expect(page.getByRole("menuitem", { name: "Undo" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Redo" })).toBeVisible();
  });

  test("AC-MENU-5 — File menu lists 'Open…' (registered by the shell, not the app)", async ({
    page,
  }) => {
    // The shell registers `paged.file.openIdml`; the app's menu
    // projection maps it onto File/Open…. This confirms the
    // convergence — same command id, different consumer surface.
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "File", exact: true })
      .click();
    await expect(page.getByRole("menuitem", { name: "Open…" })).toBeVisible();
  });

  test("AC-MENU-U11 — the Window menu is grouped into category sections @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    // U11, revised: the Workspace panels stay one click deep, and every
    // other category is a SUBMENU, with the plugins' panels under their
    // names in a Plugins section. A flat menu of ~110 panels was taller
    // than the screen. The categories are InDesign's (editor ADR 1208,
    // `window-categories.ts`): Links is one click deep, Swatches sits
    // under Color and Paragraph styles under Styles.
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "Window", exact: true })
      .click();
    const menu = page.getByRole("menu").first();
    await expect(menu).toBeVisible();
    // Sections are headed, and separated.
    await expect(
      menu.locator('[data-menu-group-label="Workspace"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-menu-group-label="Panels"]'),
    ).toBeVisible();
    await expect
      .poll(() => menu.locator('[role="separator"]').count())
      .toBeGreaterThanOrEqual(1);
    // A Workspace panel is a row of the menu itself, not a submenu.
    await expect(
      menu.getByRole("menuitem", { name: "Links", exact: true }),
    ).toBeVisible();
    await expect(menu.locator('[data-menu-submenu="Links"]')).toHaveCount(0);
    // Each category is a submenu holding its panels.
    await page.locator('[data-menu-submenu="Color"]').hover();
    await expect(
      page.getByRole("menuitem", { name: "Swatches", exact: true }),
    ).toBeVisible();
    // Moving to the next category swaps the open submenu.
    await page.locator('[data-menu-submenu="Styles"]').click();
    await expect(
      page.getByRole("menuitem", { name: "Paragraph styles", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Swatches", exact: true }),
    ).toHaveCount(0);
  });
});

// ED-13 — a plugin's submenu in Plugins ▸ <name> is assembled from two
// sources: the plugin's own menu (folded in) and the shell's per-panel
// entries. They were CONCATENATED, so a panel the plugin also listed in
// its own menu appeared twice under one key (React warned "two children
// with the same key" on every open of Plugins ▸ Data / Image), and a
// panel named like one of the plugin's command submenus sat beside it
// as a second "Appearance" — two rows, one label, different things.
test.describe("ED-13 — plugin submenus", () => {
  test("AC-MENU-ED13 — every Plugins submenu lists each entry once, with unique keys @feat:editor-shell.menus @level:edge", async ({
    page,
  }) => {
    const keyWarnings: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && m.text().includes("same key")) {
        keyWarnings.push(m.text().slice(0, 300));
      }
    });
    await openCanvas(page);
    await loadViaFileInput(page, FIXTURE);

    // Walk Plugins with the keyboard: hovering down the list crosses the
    // previous row's submenu, which Radix keeps open in its grace area.
    await page.locator('[data-menu-trigger="Plugins"]').click();
    const plugins = await page
      .locator('[role="menu"] [data-menu-submenu]')
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-menu-submenu")!),
      );
    expect(plugins.length, "plugins have submenus").toBeGreaterThan(2);

    const clashes: string[] = [];
    for (const name of plugins) {
      await page.keyboard.press("ArrowDown");
      const trigger = page
        .locator(`[role="menu"] [data-menu-submenu="${name}"]`)
        .first();
      await expect(trigger).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(trigger).toHaveAttribute("data-state", "open");
      const contentId = await trigger.getAttribute("aria-controls");
      const sub = page.locator(`[id="${contentId}"]`);
      await expect(sub).toBeVisible();
      const rows = await sub.evaluate((el) =>
        Array.from(el.children)
          .filter((c) => c.getAttribute("role")?.startsWith("menuitem"))
          .map((c) => (c.textContent ?? "").trim()),
      );
      const seen = new Map<string, number>();
      for (const row of rows) {
        // An accelerator rides the label's text; compare the label alone.
        const label = row.replace(/[⌘⇧⌥⌃].*$/, "").trim();
        seen.set(label, (seen.get(label) ?? 0) + 1);
      }
      for (const [label, n] of seen) {
        if (n > 1) clashes.push(`Plugins ▸ ${name}: "${label}" ×${n}`);
      }
      await page.keyboard.press("ArrowLeft");
      await expect(trigger).toHaveAttribute("data-state", "closed");
    }
    expect(clashes, "a label appears twice in one plugin submenu").toEqual([]);
    expect(keyWarnings, "React duplicate-key warnings").toEqual([]);
  });
});

// ED-19 — a plugin's menu comes forward on the bar while its content is
// selected, and the selection classifier answered only for a SINGLE
// selection. So a command that needs two of the plugin's frames —
// paged.web's "Thread web flow into frames" — was unreachable from the
// bar: the moment the second frame joined the selection, the Web menu
// left. Several items of one kind keep that kind's menu; mixed kinds
// show none.
test.describe("ED-19 — context menus follow a multi-selection", () => {
  async function contextMenus(
    page: import("@playwright/test").Page,
  ): Promise<string[]> {
    return page
      .locator('[data-menu-trigger][data-menu-context="true"]')
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-menu-trigger")!),
      );
  }

  test("AC-MENU-ED19-1 — two paths keep Draw on the bar; a path and an oval do not @feat:editor-shell.menus @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    const a = await designer.drawRectangle({
      x0: 60,
      y0: 60,
      x1: 160,
      y1: 160,
    });
    const b = await designer.drawRectangle({
      x0: 200,
      y0: 60,
      x1: 300,
      y1: 160,
    });
    await designer.selectElement("rectangle", a);
    await expect.poll(() => contextMenus(page)).toContain("Draw");

    await selectElements(page, [
      { kind: "rectangle", id: a },
      { kind: "rectangle", id: b },
    ]);
    await expect.poll(() => contextMenus(page)).toContain("Draw");

    // An oval is no path the vector context claims: mixed → no menu.
    await designer.runCommand("paged.insert.ellipse");
    await expect.poll(async () => (await treeIds(page, "oval")).length).toBe(1);
    const ovals = await treeIds(page, "oval");
    expect(ovals.length).toBe(1);
    await selectElements(page, [{ kind: "rectangle", id: a }, ovals[0]]);
    await expect.poll(() => contextMenus(page)).not.toContain("Draw");
  });

  test("AC-MENU-ED19-2 — two web frames keep Web on the bar, and its two-frame command is reachable @feat:editor-shell.menus @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    await designer.runCommand("media.paged.web.command.insertWebFrame");
    await designer.runCommand("media.paged.web.command.insertWebFrame");
    const frames = [
      ...(await treeIds(page, "textFrame")),
      ...(await treeIds(page, "rectangle")),
    ];
    expect(frames.length, "two web frames").toBe(2);
    await selectElements(page, frames);
    await expect.poll(() => contextMenus(page)).toContain("Web");
    await page.locator('[data-menu-trigger="Web"]').click();
    const thread = page.getByRole("menuitem", {
      name: /^Thread flow into frames/,
    });
    await expect(thread).toBeVisible();
    await expect(thread).not.toHaveAttribute("data-disabled", /.*/);
  });
});
