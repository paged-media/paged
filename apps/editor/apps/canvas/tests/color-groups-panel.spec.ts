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

// Colour groups in the Swatches browser (Direct Layout 19.02, 19.03; the
// Color groups panel was retired into `paged.swatches`). A group is a
// collapsible section of the list with its count; its details are a
// drawer. On the real engine:
//
//   · Cmd or Ctrl picks rows without applying them, and New group makes a
//     group of the picked colours and opens its drawer on the name;
//   · the drawer renames the group, removes a colour from it (the colour
//     stays in the document), adds several at once, and Ungroup deletes
//     the group and keeps every colour;
//   · Move to… moves the picked colours into another group, out of the
//     one they were in, as one undo step; No group takes them out.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadViaFileInput,
  openCanvas,
  openPanel,
} from "./fidelity/canvas-driver";
import { undoOnce } from "./e2e/harness/objects";
import { mutate } from "./e2e/harness/ui";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

const CYAN = "Color/RGBCyan";
const MAGENTA = "Color/RGBMagenta";

interface Group {
  selfId: string;
  name: string;
  members: string[];
}

interface CanvasGlobal {
  __canvas: {
    client: { collection<T>(name: string): Promise<T[]> };
  };
}

async function collection<T>(page: Page, name: string): Promise<T[]> {
  return page.evaluate(
    (n) =>
      (globalThis as unknown as CanvasGlobal).__canvas.client.collection<T>(n),
    name,
  );
}

async function groups(page: Page): Promise<Group[]> {
  return collection<Group>(page, "colorGroups");
}

async function group(page: Page, id: string): Promise<Group | undefined> {
  return (await groups(page)).find((g) => g.selfId === id);
}

async function swatchIds(page: Page): Promise<string[]> {
  return (await collection<{ selfId: string }>(page, "swatches")).map(
    (s) => s.selfId,
  );
}

function panel(page: Page): Locator {
  return page.locator('[data-swatches-panel="ready"]');
}

function row(scope: Locator, id: string): Locator {
  return scope.locator(`[role="option"][data-swatch-id="${id}"]`);
}

/** Open the document through the React file input: the panel then sees it
 *  as the open document, and New group is offered only with one open. */
async function openSwatches(page: Page): Promise<void> {
  await openCanvas(page);
  await loadViaFileInput(page, FIXTURE);
  await openPanel(page, "paged.swatches");
  await expect(panel(page)).toBeVisible();
  await expect(row(panel(page), CYAN)).toBeVisible();
}

test.describe("Swatches — colour groups", () => {
  test("AC-CGROUPS-2 — New group of the picked colours; the drawer renames, removes and adds colours; the section counts and collapses; Ungroup keeps the colours @feat:color-swatches.color-groups @feat:editor-shell.panels.color-groups @feat:editor-shell.panels.swatches @level:happy", async ({
    page,
  }) => {
    await openSwatches(page);
    const before = await groups(page);
    const swatchesBefore = await swatchIds(page);

    // Cmd or Ctrl picks rows; nothing is applied.
    await row(panel(page), CYAN).click({ modifiers: ["ControlOrMeta"] });
    await row(panel(page), MAGENTA).click({ modifiers: ["ControlOrMeta"] });
    const selection = panel(page).locator("[data-swatch-selection]");
    await expect(selection).toHaveAttribute("data-swatch-selection", "2");
    await expect(row(panel(page), CYAN)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // New group: one group of the two, its drawer open on the name.
    await selection.locator('[data-action="new-group"]').click();
    await expect
      .poll(async () => (await groups(page)).length)
      .toBe(before.length + 1);
    const drawer = panel(page).locator("[data-color-group-drawer]");
    await expect(drawer).toBeVisible();
    const id = (await drawer.getAttribute("data-color-group-drawer"))!;
    expect(before.some((g) => g.selfId === id)).toBe(false);
    expect([...((await group(page, id))?.members ?? [])].sort()).toEqual(
      [CYAN, MAGENTA].sort(),
    );
    await expect(drawer.locator("[data-color-group-count]")).toHaveAttribute(
      "data-color-group-count",
      "2",
    );
    const name = drawer.locator("[data-color-group-name]");
    await expect(name).toBeFocused();
    await name.fill("Brand");
    await name.press("Enter");
    await expect.poll(async () => (await group(page, id))?.name).toBe("Brand");

    // Remove from group: the colour leaves the group, not the document.
    const remove = drawer.locator('[data-action="remove-from-group"]');
    await expect(remove).toBeDisabled();
    await row(drawer, MAGENTA).click();
    await expect(remove).toBeEnabled();
    await remove.click();
    await expect
      .poll(async () => (await group(page, id))?.members)
      .toEqual([CYAN]);
    await expect(drawer.locator("[data-color-group-count]")).toHaveAttribute(
      "data-color-group-count",
      "1",
    );
    expect(await swatchIds(page)).toEqual(swatchesBefore);

    // Add swatches…: the colours not in the group, several at once.
    await drawer.locator('[data-action="add-swatches"]').click();
    const adding = drawer.locator("[data-color-group-adding]");
    await expect(adding).toBeVisible();
    await expect(row(adding, CYAN)).toHaveCount(0);
    await row(adding, MAGENTA).click();
    await adding.locator('[data-action="add-picked"]').click();
    await expect(adding).toHaveCount(0);
    await expect
      .poll(async () => [...((await group(page, id))?.members ?? [])].sort())
      .toEqual([CYAN, MAGENTA].sort());

    // Done: the group is a section of the list, with its name and count.
    await drawer.locator('[data-action="group-done"]').click();
    await expect(panel(page)).toHaveAttribute("data-swatches-view", "list");
    const section = panel(page).locator(
      `[data-swatch-section="group"][data-swatch-group="${id}"]`,
    );
    await expect(section).toHaveAttribute("data-swatch-group-count", "2");
    await expect(section.locator("[data-swatch-group-name]")).toHaveText(
      "Brand",
    );
    await expect(row(section, CYAN)).toBeVisible();
    await expect(row(section, MAGENTA)).toBeVisible();
    const documentSection = panel(page).locator(
      '[data-swatch-section="document"]',
    );
    await expect(row(documentSection, CYAN)).toHaveCount(0);

    // The section collapses and opens again.
    const toggle = section.locator("[data-group-toggle]");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row(section, CYAN)).toHaveCount(0);
    await toggle.click();
    await expect(row(section, CYAN)).toBeVisible();

    // Ungroup: the group goes, its colours stay in Swatches.
    await section.locator('[data-action="open-group"]').click();
    await expect(drawer).toHaveAttribute("data-color-group-drawer", id);
    await drawer.locator('[data-action="ungroup"]').click();
    await expect.poll(async () => (await group(page, id)) ?? null).toBeNull();
    await expect(panel(page)).toHaveAttribute("data-swatches-view", "list");
    expect(await swatchIds(page)).toEqual(swatchesBefore);
    await expect(section).toHaveCount(0);
    await expect(row(documentSection, CYAN)).toBeVisible();
    await expect(row(documentSection, MAGENTA)).toBeVisible();
  });

  test("AC-CGROUPS-3 — Move to… moves the picked colour out of its group into another as one undo step; No group takes it out @feat:color-swatches.color-groups @feat:editor-shell.panels.swatches @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    await openSwatches(page);
    // Two groups to move between (setup without a UI step of its own).
    await mutate(page, {
      op: "createColorGroup",
      args: { spec: { selfId: null, name: "First", members: [CYAN] } },
    });
    await mutate(page, {
      op: "createColorGroup",
      args: { spec: { selfId: null, name: "Second", members: [] } },
    });
    let first = "";
    let second = "";
    await expect
      .poll(async () => {
        const all = await groups(page);
        first = all.find((g) => g.name === "First")?.selfId ?? "";
        second = all.find((g) => g.name === "Second")?.selfId ?? "";
        return first !== "" && second !== "";
      })
      .toBe(true);
    const firstSection = panel(page).locator(`[data-swatch-group="${first}"]`);
    await expect(row(firstSection, CYAN)).toBeVisible();

    await row(firstSection, CYAN).click({ modifiers: ["ControlOrMeta"] });
    const selection = panel(page).locator('[data-swatch-selection="1"]');
    await expect(selection).toBeVisible();
    await selection
      .locator('[data-action="move-to-group"]')
      .selectOption({ label: "Second" });
    await expect
      .poll(async () => (await group(page, second))?.members)
      .toEqual([CYAN]);
    expect((await group(page, first))?.members).toEqual([]);
    await expect(
      row(panel(page).locator(`[data-swatch-group="${second}"]`), CYAN),
    ).toBeVisible();

    // One undo step puts it back where it was.
    await undoOnce(page);
    await expect
      .poll(async () => (await group(page, first))?.members)
      .toEqual([CYAN]);
    expect((await group(page, second))?.members).toEqual([]);

    // No group: out of every group, still in the document.
    await expect(selection).toBeVisible();
    await selection
      .locator('[data-action="move-to-group"]')
      .selectOption({ label: "No group" });
    await expect
      .poll(async () => (await group(page, first))?.members)
      .toEqual([]);
    expect((await group(page, second))?.members).toEqual([]);
    expect(await swatchIds(page)).toContain(CYAN);
    await expect(
      row(panel(page).locator('[data-swatch-section="document"]'), CYAN),
    ).toBeVisible();
  });
});
