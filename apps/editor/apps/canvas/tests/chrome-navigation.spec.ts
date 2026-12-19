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

// The top navigation: the menu bar's information architecture (groups
// that never interleave, real submenus, the Insert menu, context menus
// that follow the selection), the header that fits a 1280 px display,
// and the Design mode's selection-aware control bar.

import { test, expect, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { bar, dialogs, documents, menus } from "./drivers";
import { openCanvas } from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

async function selectKinds(page: Page, kinds: string[]): Promise<void> {
  await page.evaluate(async (kinds) => {
    type Node = { id: { kind: string } | null; children?: Node[] };
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            sceneTree(): Promise<Node[]>;
            setElementSelection(
              ids: unknown[],
              mode: string,
            ): Promise<unknown[]>;
          };
          setElementSelection(ids: unknown[]): void;
        };
      }
    ).__canvas;
    const found: unknown[] = [];
    const walk = (n: Node) => {
      if (n.id && kinds.includes(n.id.kind) && found.length < kinds.length)
        found.push(n.id);
      (n.children ?? []).forEach(walk);
    };
    (await c.client.sceneTree()).forEach(walk);
    c.setElementSelection(await c.client.setElementSelection(found, "replace"));
  }, kinds);
}

/** The menu bar's menus, left to right. */
const topMenus = (page: Page) =>
  menus.bar(page).getByRole("menuitem").allInnerTexts();

/** The header's entry to the command palette, by its chord. */
const search = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /(⌘|Ctrl\+)K/ });

test.describe("Top navigation", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    // Through the UI's own file input, not `loadIdml` (which drives the
    // worker directly and leaves the shell believing nothing is open —
    // and the navigation is all about what the shell believes).
    await page.setInputFiles('input[type="file"]', FIXTURE);
    await expect(documents.named(page, "geometry-groups")).toBeVisible({
      timeout: 30_000,
    });
    // The header names a document from the load's first stage (editor ADR
    // 1208): the engine holds it once the viewport says "ready". A
    // selection made before that reached no document (NoDocument).
    await expect(
      page.locator('[data-paged-viewport][data-loading-stage="ready"]'),
    ).toBeVisible({ timeout: 30_000 });
  });

  test("the core menus are fixed; plugin menus follow the selection @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    const core = [
      "File",
      "Edit",
      "Insert",
      "Object",
      "Type",
      "Layout",
      "View",
      "Plugins",
      "Window",
      "Help",
    ];
    // A document is open and nothing is selected: no plugin menu, although
    // every plugin item reports "applies" whenever a document is open.
    await expect.poll(() => topMenus(page)).toEqual(core);
    // A rectangle is something paged.draw's frame claims → Draw appears.
    await selectKinds(page, ["rectangle"]);
    await expect.poll(() => topMenus(page)).toEqual([...core, "Draw"]);
    // A group is not → back to the core set.
    await selectKinds(page, ["group"]);
    await expect.poll(() => topMenus(page)).toEqual(core);
  });

  test("every plugin has a home in Plugins: its commands and its panels @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    // Each module's directory names what it makes (Direct Layout 08.08): a
    // deck module's is Presentations, a workbook module's Spreadsheets.
    const plugins = await menus.list(page, ["Plugins"]);
    expect(plugins.submenus).toEqual(
      expect.arrayContaining([
        "Data",
        "Documents",
        "Draw",
        "Image",
        "PDF",
        "Presentations",
        "Spreadsheets",
        "Web",
      ]),
    );
    // Plugins ▸ Draw holds draw's command submenus AND its panels.
    // (Pathfinder is the host's now: Object ▸ Pathfinder.)
    const draw = await menus.list(page, ["Plugins", "Draw"]);
    expect(draw.submenus).toContain("Path");
    expect(draw.items).toContain("Symbols");
    const symbols = await menus.reveal(page, ["Plugins", "Draw", "Symbols"]);
    await expect(
      page.getByRole("menu").last().getByText("Panels", { exact: true }),
    ).toBeVisible();
    await expect(symbols).toBeVisible();
    await menus.close(page);
    // …and plugin panels left Window, which lists the editor's own.
    expect((await menus.list(page, ["Window"])).submenus).not.toContain("Draw");
  });

  test("groups never interleave, and nested paths are submenus @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    // Edit leads with Undo / Redo even though bundles contribute items
    // at lower orders; separators fall only between groups.
    const edit = await menus.list(page, ["Edit"]);
    expect(edit.items[0]).toMatch(/^Undo/);
    expect(edit.items[1]).toMatch(/^Redo/);

    // Object ▸ Paths ▸ Path is a submenu, not "Path: insert point…" rows
    // (editor ADR 1218, chapter 33: the path verbs gather under Paths).
    await expect(
      await menus.reveal(page, ["Object", "Paths", "Path", "Outline stroke…"]),
    ).toBeVisible();
    await menus.close(page);

    // Draw's 73 items collapse into submenus (Draw ▸ Pathfinder ▸ Unite).
    await selectKinds(page, ["rectangle"]);
    await expect.poll(() => topMenus(page)).toContain("Draw");
    const draw = await menus.list(page, ["Draw"]);
    expect(draw.submenus.length).toBeGreaterThan(10);
    expect(draw.items.length).toBeLessThan(40);
  });

  test("Insert gathers every insert verb, the core's and the plugins' @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    // The frames and shapes at the top, the rest in their kinds (editor
    // ADR 1218, chapter 33): a module's Spreadsheet… among the documents
    // and embeds, the core's Hyperlink… among the links.
    for (const path of [
      ["Insert", "Text frame"],
      ["Insert", "Rectangle"],
      ["Insert", "Table…"],
      ["Insert", "Documents and embeds", "Spreadsheet…"],
      ["Insert", "Links and references", "Hyperlink…"],
    ]) {
      await expect(await menus.reveal(page, path)).toBeVisible();
    }
    await menus.close(page);
    // …and they left Object.
    const object = await menus.list(page, ["Object"]);
    expect(object.items.filter((name) => /^Insert /.test(name))).toEqual([]);
  });

  test("accelerators use the platform's modifier; Help carries the version @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
    const { items } = await menus.list(page, ["File"]);
    // A document not saved yet; afterwards the item is "Save".
    expect(items).toContain(`Save as .paged… ${mac ? "⌘S" : "Ctrl+S"}`);
    expect((await menus.list(page, ["Help"])).items).toContain(
      "Documentation ↗",
    );
    // About Paged… opens the version details (Help › Copy version details
    // copies the same lines).
    await menus.run(page, ["Help", "About Paged…"]);
    await expect(await dialogs.expectOpen(page, "About Paged")).toContainText(
      /Engine 0\.\d+\.\d+/,
    );
  });

  test("the header fits a 1280 px display and search collapses before anything is cut @feat:editor-shell.cockpit-modes @level:happy", async ({
    page,
  }) => {
    // The dev-only corpus picker is not part of the shipped header.
    await page.addStyleTag({
      content: "header select { display: none !important }",
    });
    const searchWidth = async () => (await search(page).boundingBox())!.width;
    const widths: number[] = [];
    for (const width of [1280, 1024, 960]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() =>
          page
            .getByRole("banner")
            .evaluate((h) => h.scrollWidth - h.clientWidth),
        )
        .toBeLessThanOrEqual(0);
      widths.push(await searchWidth());
    }
    // At 960 the search field has given up its width to the menus.
    expect(widths[2]).toBeLessThan(widths[0]!);
    await expect(documents.named(page, "geometry-groups")).toBeVisible();
  });

  test("the control bar follows the selection and writes through it @feat:editor-shell.context-toolbars @level:gesture", async ({
    page,
  }) => {
    // Nothing selected: the bar is the document's, the page it shows first.
    await expect(bar.region(page)).toContainText(/1 \/ \d/);
    // Its stepper is one row: the arrows either side of the page's number.
    const row = async (name: string) =>
      (await bar.region(page).getByRole("button", { name }).boundingBox())!.y;
    expect(await row("Previous page")).toBe(await row("Next page"));

    await selectKinds(page, ["rectangle"]);
    await expect.poll(() => bar.target(page)).toBe("Rectangle");
    const width = bar.field(page, "Width");
    await expect(width).not.toHaveValue("");
    await bar.write(page, "Width", "123");
    await expect(width).toHaveValue("123");
    // One step on X moves the object by exactly one point.
    const x = bar.field(page, "X of the reference point");
    const before = Number(await x.inputValue());
    await x.focus();
    await x.press("ArrowUp");
    await x.press("Tab");
    await expect
      .poll(async () => Number(await x.inputValue()))
      .toBe(before + 1);

    // Two objects bring the align buttons.
    await selectKinds(page, ["rectangle", "textFrame"]);
    await expect(
      await bar.control(page, "button", /^Align left/),
    ).toBeVisible();

    // A text range switches the bar to type.
    await page.evaluate(async () => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: { collection(n: string): Promise<{ selfId: string }[]> };
            setContentSelection(s: unknown): void;
          };
        }
      ).__canvas;
      const stories = await c.client.collection("stories");
      c.setContentSelection({ storyId: stories[0].selfId, start: 0, end: 4 });
    });
    await expect(bar.field(page, "Font")).not.toHaveValue("__none__");
  });
});
