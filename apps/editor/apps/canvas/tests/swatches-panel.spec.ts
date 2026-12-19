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

// The Swatches browser (Direct Layout 19.10, 19.09; editor ADR 1248), on
// the real engine. One list of the document's swatches under a colour
// destination:
//
//   · a press applies the swatch to the destination the line names (the
//     selected frame's fill by default, its stroke after Stroke) as a
//     `Value::ColorRef`, one undo step, and nowhere else;
//   · with nothing selected a press writes nothing and the line says
//     why, until New object default is chosen;
//   · list and grid, search and its empty state;
//   · a swatch's Definition: New swatch opens it on the name, the name
//     commits on Enter and Escape puts it back, the ink type, Duplicate,
//     and Delete after a confirmation; a reserved swatch is locked;
//   · the Libraries menu offers the .ase import.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadViaFileInput,
  openCanvas,
  openPanel,
} from "./fidelity/canvas-driver";
import { panels } from "./drivers";
import { objGet, undoOnce } from "./e2e/harness/objects";
import { clearSelection, selectElements } from "./e2e/harness/ui";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
// Black, Paper, None, Registration and two process RGB colours ("RGB
// Cyan", "RGB Magenta"), and rectangles to colour.
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

const CYAN = "Color/RGBCyan";
const MAGENTA = "Color/RGBMagenta";

interface ElementRef {
  kind: string;
  id: string;
}

interface SwatchRow {
  selfId: string;
  name: string;
  kind: string;
}

interface CanvasGlobal {
  __canvas: {
    client: {
      executeScript(
        src: string,
      ): Promise<{ output: string[]; error: string | null }>;
      collection<T>(name: string): Promise<T[]>;
      elementProperties(ref: ElementRef): Promise<{
        entries: Array<{
          path: string;
          value: { type: string; value: unknown } | null;
        }>;
      } | null>;
    };
  };
}

function panel(page: Page): Locator {
  return page.locator('[data-swatches-panel="ready"]');
}

/** The swatches as chips or as a list, from the panel's menu. */
function showAs(page: Page, view: "grid" | "list"): Promise<void> {
  return panels.choose(page, "paged.swatches", `[data-swatch-menu="${view}"]`);
}

function row(page: Page, id: string): Locator {
  return panel(page).locator(`[data-swatch-id="${id}"]`);
}

/** The first rectangle of the scene tree. */
async function firstRectangle(page: Page): Promise<ElementRef> {
  const ref = await page.evaluate(async () => {
    const c = (globalThis as unknown as CanvasGlobal).__canvas;
    const r = await c.client.executeScript("paged.tree()");
    type Node = { id?: ElementRef | null; children?: Node[] };
    const walk = (nodes: Node[] | undefined): ElementRef | null => {
      for (const n of nodes ?? []) {
        if (n.id?.kind === "rectangle") return n.id;
        const found = walk(n.children);
        if (found) return found;
      }
      return null;
    };
    return walk(JSON.parse(r.output[0] ?? "[]") as Node[]);
  });
  expect(ref, "the fixture has a rectangle").not.toBeNull();
  return ref!;
}

async function swatches(page: Page): Promise<SwatchRow[]> {
  return page.evaluate(() =>
    (
      globalThis as unknown as CanvasGlobal
    ).__canvas.client.collection<SwatchRow>("swatches"),
  );
}

/** The property as the engine stores it: its value type and its ref. */
async function storedColor(
  page: Page,
  ref: ElementRef,
  path: string,
): Promise<{ type: string; value: unknown } | null> {
  return page.evaluate(
    async ({ ref, path }) => {
      const c = (globalThis as unknown as CanvasGlobal).__canvas;
      const props = await c.client.elementProperties(ref);
      return props?.entries.find((e) => e.path === path)?.value ?? null;
    },
    { ref, path },
  );
}

test.describe("Swatches — the browser under a colour destination", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadViaFileInput(page, FIXTURE);
    await openPanel(page, "paged.swatches");
    await expect(panel(page)).toBeVisible();
    await expect(row(page, CYAN)).toBeVisible();
  });

  test("AC-SWATCH-2 — a press on a swatch fills the selected frame as Value::ColorRef, one undo step; Stroke retargets the next press @feat:color-swatches.swatch.crud @feat:color-swatches.fill-stroke-apply @feat:editor-shell.panels.swatches @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const rect = await firstRectangle(page);
    const address = `${rect.kind}:${rect.id}`;
    await selectElements(page, [rect]);

    // A frame is selected: the destination is its fill.
    await expect(
      panel(page).locator("[data-color-destination-bar]"),
    ).toHaveAttribute("data-color-destination-bar", "frameFill");
    await expect(
      panel(page).locator('[data-color-destination="fill"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      panel(page).locator("[data-color-destination-blocked]"),
    ).toHaveCount(0);

    const fillBefore = await objGet(page, address, "frameFillColor");
    const strokeBefore = await objGet(page, address, "frameStrokeColor");
    const fill = fillBefore === CYAN ? MAGENTA : CYAN;
    const stroke = fill === CYAN ? MAGENTA : CYAN;

    await row(page, fill).click();
    await expect.poll(() => objGet(page, address, "frameFillColor")).toBe(fill);
    // Stored as a colour reference, not as text.
    expect(await storedColor(page, rect, "frameFillColor")).toEqual({
      type: "colorRef",
      value: fill,
    });
    // The line and the row say what the destination holds now; a plain
    // press applies, it does not pick the row for a group action.
    await expect(
      panel(page).locator("[data-swatch-current-value]"),
    ).toHaveAttribute("data-swatch-current-value", fill);
    await expect(row(page, fill)).toHaveAttribute(
      "data-swatch-current",
      "true",
    );
    await expect(panel(page).locator("[data-swatch-selection]")).toHaveCount(0);
    expect(await objGet(page, address, "frameStrokeColor")).toEqual(
      strokeBefore,
    );

    await undoOnce(page);
    await expect
      .poll(() => objGet(page, address, "frameFillColor"))
      .toEqual(fillBefore);

    // Stroke: the next press goes to the frame's stroke and nowhere else.
    await panel(page).locator('[data-color-destination="stroke"]').click();
    await expect(
      panel(page).locator('[data-color-destination="stroke"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      panel(page).locator("[data-color-destination-bar]"),
    ).toHaveAttribute("data-color-destination-bar", "frameStroke");
    await row(page, stroke).click();
    await expect
      .poll(() => objGet(page, address, "frameStrokeColor"))
      .toBe(stroke);
    expect(await objGet(page, address, "frameFillColor")).toEqual(fillBefore);
    await undoOnce(page);
    await expect
      .poll(() => objGet(page, address, "frameStrokeColor"))
      .toEqual(strokeBefore);
    await panel(page).locator('[data-color-destination="fill"]').click();
  });

  test("AC-SWATCH-DEST — with nothing selected a press writes nothing and says why, until New object default is chosen @feat:color-swatches.fill-stroke-apply @feat:color-swatches.document-defaults @feat:editor-shell.panels.swatches @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    await clearSelection(page);
    const bar = panel(page).locator("[data-color-destination-bar]");
    await expect(bar).toHaveAttribute("data-color-destination-bar", "none");
    const defaultButton = panel(page).locator(
      '[data-color-destination="default"]',
    );
    await expect(defaultButton).toHaveAttribute("aria-pressed", "false");
    await expect(
      panel(page).locator("[data-color-destination-blocked]"),
    ).toBeVisible();

    const before = await objGet(page, "doc", "defaultFillColor");
    expect(before, "doc defaultFillColor reads").not.toBe("refused");
    const target = before === CYAN ? MAGENTA : CYAN;

    // The press only picks the row: the selection bar says so, and the
    // document's default did not move.
    await row(page, target).click();
    await expect(
      panel(page).locator('[data-swatch-selection="1"]'),
    ).toBeVisible();
    await expect(row(page, target)).toHaveAttribute("aria-selected", "true");
    expect(await objGet(page, "doc", "defaultFillColor")).toEqual(before);
    await panel(page).locator('[data-action="clear-selection"]').click();
    await expect(panel(page).locator("[data-swatch-selection]")).toHaveCount(0);

    // New object default: the press sets what the next object gets.
    await defaultButton.click();
    await expect(defaultButton).toHaveAttribute("aria-pressed", "true");
    await expect(bar).toHaveAttribute(
      "data-color-destination-bar",
      "defaultFill",
    );
    await expect(
      panel(page).locator("[data-color-destination-blocked]"),
    ).toHaveCount(0);
    await row(page, target).click();
    await expect
      .poll(() => objGet(page, "doc", "defaultFillColor"))
      .toBe(target);
    await undoOnce(page);
    await expect
      .poll(() => objGet(page, "doc", "defaultFillColor"))
      .toEqual(before);
  });

  test("AC-SWATCH-LIST — list and grid, each row says what the swatch is, search narrows and says when nothing matches @feat:editor-shell.panels.swatches @level:happy", async ({
    page,
  }) => {
    const list = panel(page).locator('[role="grid"][data-swatch-chooser]');
    // Chips first; the list is in the panel's menu.
    await expect(list).toHaveAttribute("data-swatch-chooser", "grid");
    await showAs(page, "list");
    await expect(list).toHaveAttribute("data-swatch-chooser", "list");
    await expect(row(page, CYAN).locator("[data-swatch-name]")).toHaveText(
      "RGB Cyan",
    );
    await expect(row(page, CYAN).locator("[data-swatch-identity]")).toHaveText(
      "Process · RGB",
    );
    await expect(row(page, CYAN).locator("[data-swatch-chip]")).toBeVisible();
    await expect(row(page, CYAN)).toHaveAttribute(
      "data-swatch-kind",
      "process",
    );
    await expect(row(page, "Color/Black")).toHaveAttribute(
      "data-swatch-reserved",
      "true",
    );
    await expect(row(page, CYAN)).not.toHaveAttribute(
      "data-swatch-reserved",
      /.*/,
    );
    // Every listed row is a document swatch (None is the chooser's own
    // row, offered only where a destination takes it).
    const listed = await panel(page)
      .locator('[data-swatch-section="document"] [data-swatch-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-swatch-id")));
    const doc = (await swatches(page))
      .filter((s) => s.kind !== "none")
      .map((s) => s.selfId);
    expect([...listed].sort()).toEqual([...doc].sort());

    // Grid: chips only, the name in the cell's title.
    await showAs(page, "grid");
    await expect(list).toHaveAttribute("data-swatch-chooser", "grid");
    await expect(row(page, CYAN)).toHaveAttribute("title", "RGB Cyan");
    await expect(row(page, CYAN).locator("[data-swatch-name]")).toHaveCount(0);
    await showAs(page, "list");
    await expect(list).toHaveAttribute("data-swatch-chooser", "list");

    // Search narrows by name, case aside.
    const search = panel(page).locator("[data-swatch-search]");
    if (!(await search.isVisible()))
      await panels.choose(page, "paged.swatches", '[data-swatch-menu="find"]');
    await search.fill("magenta");
    await expect(row(page, MAGENTA)).toBeVisible();
    await expect(row(page, CYAN)).toHaveCount(0);
    await expect(panel(page).locator("[data-swatch-id]")).toHaveCount(1);
    await search.fill("no such colour");
    await expect(
      panel(page).locator("[data-swatch-chooser-empty]"),
    ).toContainText("no such colour");
    await search.fill("");
    await expect(row(page, CYAN)).toBeVisible();
    await expect(
      panel(page).locator("[data-swatch-chooser-empty]"),
    ).toHaveCount(0);
  });

  test("AC-SWATCH-DEF — New swatch opens its Definition on the name; Enter renames, Escape puts the name back; ink type; Duplicate; Delete asks first @feat:color-swatches.swatch.crud @feat:editor-shell.panels.swatches @level:happy", async ({
    page,
  }) => {
    const before = await swatches(page);
    await panel(page).locator('[data-action="add-swatch"]').click();
    await expect
      .poll(async () => (await swatches(page)).length)
      .toBe(before.length + 1);
    const definition = panel(page).locator("[data-swatch-definition]");
    await expect(definition).toBeVisible();
    const id = (await definition.getAttribute("data-swatch-definition"))!;
    const made = (await swatches(page)).find((s) => s.selfId === id);
    expect(made?.name).toBe("New swatch");
    expect(before.some((s) => s.selfId === id)).toBe(false);

    // The name field has the focus; Enter commits it.
    const name = definition.locator("[data-swatch-rename-input]");
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("New swatch");
    await name.fill("Brand Red");
    await name.press("Enter");
    await expect
      .poll(
        async () => (await swatches(page)).find((s) => s.selfId === id)?.name,
      )
      .toBe("Brand Red");
    // Escape puts the shown name back and writes nothing.
    await name.fill("Not this");
    await name.press("Escape");
    await expect(name).toHaveValue("Brand Red");
    await name.blur();
    expect((await swatches(page)).find((s) => s.selfId === id)?.name).toBe(
      "Brand Red",
    );

    // The colour has its editor; the ink type changes the kind alone.
    await expect(definition.locator("[data-swatch-editor]")).toBeVisible();
    await definition.locator("[data-swatch-ink-type]").selectOption("Spot");
    await expect
      .poll(
        async () => (await swatches(page)).find((s) => s.selfId === id)?.kind,
      )
      .toBe("spot");
    expect((await swatches(page)).find((s) => s.selfId === id)?.name).toBe(
      "Brand Red",
    );

    // Duplicate makes a copy and opens it.
    await definition.locator('[data-action="duplicate-swatch"]').click();
    await expect
      .poll(async () => (await swatches(page)).length)
      .toBe(before.length + 2);
    await expect(definition).not.toHaveAttribute("data-swatch-definition", id);
    const copyId = (await definition.getAttribute("data-swatch-definition"))!;
    await expect(definition.locator("[data-swatch-rename-input]")).toHaveValue(
      "Brand Red copy",
    );

    // Delete asks first, then removes the swatch and returns to the list.
    await definition.locator('[data-action="remove-swatch"]').click();
    const confirm = page.locator("[data-confirm-dialog]");
    await expect(confirm).toBeVisible();
    expect((await swatches(page)).some((s) => s.selfId === copyId)).toBe(true);
    await confirm.locator("[data-confirm-action]").click();
    await expect
      .poll(async () => (await swatches(page)).some((s) => s.selfId === copyId))
      .toBe(false);
    await expect(panel(page)).toHaveAttribute("data-swatches-view", "list");
    await expect(row(page, id)).toBeVisible();
    await expect(row(page, copyId)).toHaveCount(0);

    // The list's ↗ opens a Definition; Back returns.
    await showAs(page, "list");
    await row(page, id).locator('[data-action="edit-swatch"]').click();
    await expect(definition).toHaveAttribute("data-swatch-definition", id);
    await definition.locator('[data-action="swatch-back"]').click();
    await expect(panel(page)).toHaveAttribute("data-swatches-view", "list");
  });

  test("AC-SWATCH-LOCK — a reserved swatch's Definition is locked and offers Duplicate; Libraries offers the .ase import @feat:color-swatches.swatch.crud @feat:editor-shell.panels.swatches @level:edge", async ({
    page,
  }) => {
    await showAs(page, "list");
    await row(page, "Color/Black")
      .locator('[data-action="edit-swatch"]')
      .click();
    const definition = panel(page).locator(
      '[data-swatch-definition="Color/Black"]',
    );
    await expect(definition).toBeVisible();
    await expect(definition).toHaveAttribute("data-swatch-reserved", "true");
    await expect(definition.locator("[data-swatch-locked]")).toBeVisible();
    await expect(definition.locator("[data-swatch-editor]")).toHaveCount(0);
    await expect(definition.locator("[data-swatch-ink-type]")).toHaveCount(0);
    await expect(
      definition.locator('[data-action="remove-swatch"]'),
    ).toHaveCount(0);
    await expect(
      definition.locator("[data-swatch-rename-input]"),
    ).toBeDisabled();
    await expect(
      definition.locator('[data-action="duplicate-swatch"]'),
    ).toBeEnabled();
    await definition.locator('[data-action="swatch-back"]').click();

    await panels.choose(
      page,
      "paged.swatches",
      '[data-action="open-libraries"]',
    );
    const menu = page.locator("[data-libraries-menu]");
    await expect(menu).toBeVisible();
    await expect(menu.locator("[data-library-import]")).toHaveText(
      "Import swatches (.ase)…",
    );
  });
});
