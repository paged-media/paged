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

// The brief's stress cases (§06) on the Direct Layout shell: names longer
// than any column, thousands of objects, a missing font, overset text and a
// stale check in one document; the connection gone; a plug-in that does not
// arrive; files with nothing in them. What is asserted is what a person can
// still read, reach and do. The latency budgets with thousands of objects
// are the performance lane's (tests/perf/budgets.perf.spec.ts).

import { expect, test, type Page } from "@playwright/test";

import { browserGestures, type BrowserPage } from "@paged-media/test-kit";

import { documents, menus } from "../../../drivers";
import { loadViaFileInput, openCanvas } from "../../../fidelity/canvas-driver";
import { clientPointOf } from "../../harness/interaction";
import { audit, unexpected } from "./audit";
import {
  FIRST_OBJECT,
  LONG,
  MISSING_FONT,
  stressDocument,
} from "./stress-document";

interface Globals {
  __canvas: {
    ready?: boolean;
    handle?: { docId?: unknown; pageCount?: number } | null;
    elementSelection?: Array<{ id: string }>;
    client: { whenComposed(): Promise<void> };
  };
  __tones?: string[];
}

const ADAPTIVE = { adaptiveWorkspace: true };
const IDML = "application/vnd.adobe.indesign-idml-package";

const editor = (page: Page) => page.locator("[data-paged-editor]");
const shell = (page: Page) => page.locator('[data-shell-body="direct"]');
const panel = (page: Page, id: string) =>
  page.locator(`[data-panel-host="${id}"]`);
const toasts = (page: Page) => page.locator("[data-feedback-toast]");

const open = (page: Page) =>
  page.evaluate(() => {
    const { handle } = (globalThis as unknown as Globals).__canvas;
    return { id: String(handle?.docId ?? ""), pages: handle?.pageCount ?? 0 };
  });

async function openBytes(page: Page, name: string, buffer: Buffer) {
  await page.setInputFiles('input[type="file"]', {
    name,
    mimeType: name.endsWith(".idml") ? IDML : "application/octet-stream",
    buffer,
  });
}

test.describe("Direct Layout: stress", () => {
  test.describe.configure({ timeout: 180_000 });

  test("stress, names, objects, a missing font and overset text: all of it can be read and reached, and an edit takes the check's result away", async ({
    page,
  }) => {
    await openCanvas(page, ADAPTIVE);
    const doc = stressDocument();
    await openBytes(page, doc.file, doc.bytes);
    await expect.poll(async () => (await open(page)).pages).toBe(doc.pages);
    await page.evaluate(() =>
      (globalThis as unknown as Globals).__canvas.client.whenComposed(),
    );

    // The check names what is wrong, every kind of it.
    const status = page.locator("[data-dl-preflight]");
    await expect(status).toHaveAttribute("data-dl-preflight", "error");
    await expect(status).toHaveAttribute("title", /2 errors/);

    // Long names stay readable, and push no control out of reach.
    await expect(page).toHaveTitle(new RegExp(LONG));
    const found = await audit(editor(page));
    expect(found.cut, "cut words").toEqual([]);
    expect(found.outOfReach, "out of reach").toEqual([]);
    expect(unexpected(found.covered), "under another element").toEqual([]);

    // Thousands of objects: the tree knows them all and draws a windowful.
    // At this width the left dock is a drawer over the canvas (ADR 1208).
    const drawer = page.locator('[data-dl-show-dock="left"]');
    await drawer.click();
    const rows = panel(page, "paged.layers").getByRole("treeitem");
    await expect(
      rows.and(page.locator(`[aria-setsize="${doc.objects}"]`)).first(),
    ).toBeVisible();
    expect(await rows.count()).toBeLessThan(100);
    await drawer.click();
    await expect(drawer).toHaveAttribute("aria-expanded", "false");
    // Selecting one moves nothing under the pointer.
    const [x, y, w, h] = FIRST_OBJECT.box;
    const at = [x + w / 2, y + h / 2] as const;
    const before = await clientPointOf(page, { at });
    await page.mouse.click(before.x, before.y);
    await expect
      .poll(() =>
        page.evaluate(() =>
          (
            (globalThis as unknown as Globals).__canvas.elementSelection ?? []
          ).map((s) => s.id),
        ),
      )
      .toEqual([FIRST_OBJECT.id]);
    expect(await clientPointOf(page, { at })).toEqual(before);

    // An edit: the result is stale at once, then a new one of the new
    // revision. Every tone the status showed is kept.
    const revision = Number(
      await status.getAttribute("data-dl-check-revision"),
    );
    await page.evaluate(() => {
      const w = globalThis as unknown as Globals;
      const shown = (w.__tones = [] as string[]);
      new MutationObserver(() => {
        const tone = document
          .querySelector("[data-dl-preflight]")
          ?.getAttribute("data-dl-preflight");
        if (tone && tone !== shown.at(-1)) shown.push(tone);
      }).observe(document.querySelector('[data-dl-region="shelf"]')!, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    });
    await page.keyboard.press("ArrowDown");
    await expect
      .poll(async () =>
        Number(await status.getAttribute("data-dl-check-revision")),
      )
      .toBeGreaterThan(revision);
    expect(
      await page.evaluate(
        () => (globalThis as unknown as Globals).__tones ?? [],
      ),
    ).toEqual(["stale", "error"]);

    // The missing font by its name, with a way on.
    await menus.run(page, ["Window", "Type and tables", "Fonts"]);
    const fonts = panel(page, "paged.fonts");
    await expect(fonts).toContainText(MISSING_FONT);
    await expect(fonts.getByRole("button", { name: "Replace…" })).toBeVisible();
  });

  test("stress, offline: the work goes on and can be saved; what was never loaded says so, and loads once the connection is back", async ({
    page,
    context,
  }) => {
    await openCanvas(page, ADAPTIVE);
    await loadViaFileInput(page, documents.path(documents.FIELDWORK));
    const { id } = await open(page);
    await context.setOffline(true);

    // Edit, undo, save a copy: all of it is in the page.
    const [x, y, w, h] = documents.FIELDWORK.headline.box;
    await browserGestures(page as unknown as BrowserPage)
      .click({
        page: documents.FIELDWORK.headline.page - 1,
        at: [x + w / 3, y + h / 3],
      })
      .settle();
    await page.keyboard.press("ArrowDown");
    const download = page.waitForEvent("download");
    await menus.run(page, ["File", "Export IDML copy…"]);
    expect((await download).suggestedFilename()).toMatch(/\.idml$/);

    // A panel and a dialog nobody opened before.
    await menus.run(page, ["Window", "Type and tables", "Glyphs"]);
    const glyphs = panel(page, "paged.glyphs");
    await expect(glyphs).toContainText("Glyphs could not be loaded.");
    await menus.run(page, ["Help", "About Paged…"]);
    await expect(toasts(page).last()).toContainText("Check the connection");
    await expect(shell(page)).toBeVisible();
    expect((await open(page)).id).toBe(id);

    await context.setOffline(false);
    await glyphs.getByRole("button", { name: "Try again" }).click();
    await expect(glyphs).not.toContainText("could not be loaded");
    await menus.run(page, ["Help", "About Paged…"]);
    await expect(
      page.getByRole("dialog", { name: "About Paged" }),
    ).toBeVisible();
  });

  test("stress, files with nothing in them: each refusal names its file, and the open document stays", async ({
    page,
  }) => {
    await openCanvas(page, ADAPTIVE);
    await loadViaFileInput(page, documents.path(documents.FIELDWORK));
    const before = await open(page);
    // The loader's files, and a file of each module's importer.
    for (const kind of "idml paged pdf csv xlsx docx pptx png svg".split(" ")) {
      const name = `empty.${kind}`;
      await openBytes(page, name, Buffer.alloc(0));
      const toast = toasts(page).filter({ hasText: name });
      await expect(toast).toContainText("the file is empty.");
      await expect(toast).toContainText("Nothing changed.");
      expect(await open(page)).toEqual(before);
    }
    // Bytes that are none of it: the module's words, not its parser's.
    for (const [kind, words] of [
      ["xlsx", "is not a spreadsheet"],
      ["docx", "is not a Word document"],
      ["pptx", "is not a PowerPoint presentation"],
      // A picture opens as a document does, by its content.
      ["png", "uses something Paged cannot read"],
    ] as const) {
      const name = `damaged.${kind}`;
      await openBytes(page, name, Buffer.from("PK\u0003\u0004 cut short"));
      const toast = toasts(page).filter({ hasText: name });
      await expect(toast).toContainText(`the file is damaged or ${words}.`);
      await expect(toast).toContainText(
        kind === "png" ? "The open document is unchanged." : "Nothing changed.",
      );
      expect(await open(page)).toEqual(before);
    }
    // An empty document is not an empty shell: nothing is out of place.
    await menus.run(page, ["File", "New document…"]);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create" })
      .click();
    await expect.poll(async () => (await open(page)).id).not.toBe(before.id);
    const found = await audit(editor(page));
    expect(found.cut, "cut words").toEqual([]);
    expect(found.outOfReach, "out of reach").toEqual([]);
    expect(found.nameless, "without a name").toEqual([]);
  });
});
