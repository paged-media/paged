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

// PLUGIN MENUS — paged.image's workspace rows of WP5.12 (image ADR 475,
// extensions ADR 340), live only inside the rasterImage edit context:
// Image ▸ Image guides and rulers (Show / Lock / Snap to / Clear image
// guides, New image guide…, Clear image ruler, Ruler units ▸ Pixels /
// Inches / Centimetres / Millimetres), Image ▸ Slices, notes and counts,
// Image ▸ Rotate and flip ▸ Straighten to ruler and Image ▸ Export image ▸
// Export slices… (they were View's and Image's own; editor ADR 1248).
//
// Each row is clicked through the real bar and must run exactly its
// command; what it does is asserted where the editor shows it: the HOST
// rulers count in the image's unit, the HOST guide overlay draws the
// image's guides, the image panel's Workspace section follows. None of it
// changes the document until the image is committed.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import { rail } from "../drivers";
import { screenPoint } from "../e2e/harness/viewport";
import { Designer } from "../journey/driver/designer";
import {
  clickEntry,
  closeMenus,
  contextRouteOf,
  documentDigest,
  installMenuProbe,
  routeOf,
  type MenuRoute,
} from "./menu-driver";

const C = "media.paged.image.command";

async function contextType(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __canvas: {
            debugContext?: () => { editContext?: { type?: string } | null };
          };
        }
      ).__canvas.debugContext?.()?.editContext?.type ?? null,
  );
}

/** A frame holding a 160×120 PNG, ingested: the rasterImage context is
 *  active (the edit-context-chrome spec's route). */
async function enterRasterContext(page: Page): Promise<void> {
  const designer = new Designer(page);
  await designer.open();
  await designer.newDocument();
  const frame = await designer.drawRectangle({
    x0: 90,
    y0: 120,
    x1: 410,
    y1: 360,
  });
  const placed = await page.evaluate(async (elementId) => {
    const cv = new OffscreenCanvas(160, 120);
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#2050d0";
    ctx.fillRect(0, 0, 160, 120);
    const bytes = Array.from(
      new Uint8Array(
        await (await cv.convertToBlob({ type: "image/png" })).arrayBuffer(),
      ),
    );
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: { mutate: (m: unknown) => Promise<{ kind: string }> };
        };
      }
    ).__canvas;
    return (
      await c.client.mutate({
        op: "replaceImageBytes",
        args: { elementId, bytes },
      })
    ).kind;
  }, frame);
  expect(placed).toBe("mutationApplied");
  await designer.activate("select");
  await designer.selectElement("rectangle", frame);
  await designer.runCommand(`${C}.adjustSelected`);
  await expect
    .poll(() => contextType(page), { timeout: 20_000 })
    .toBe("rasterImage");
  await page.locator("body").focus();
}

/** Click a context-scoped row: the Image rows wherever the bar shows the
 *  bundle's Image menu (Plugins ▸ Image, or the context's own). */
async function run(page: Page, path: string, command: string) {
  let route: MenuRoute = routeOf(path);
  try {
    return await clickEntry(page, path, command, { route });
  } catch (first) {
    await closeMenus(page);
    route = contextRouteOf(path);
    try {
      return await clickEntry(page, path, command, { route });
    } catch {
      throw first;
    }
  }
}

/** Wait until the digest has not changed over three samples 500 ms apart:
 *  every write already started has landed (on a loaded runner a late write
 *  can trail the first quiet half second). */
async function settleDocument(page: Page): Promise<void> {
  let last = "";
  let quiet = 0;
  await expect
    .poll(
      async () => {
        const now = await documentDigest(page);
        quiet = now === last ? quiet + 1 : 0;
        last = now;
        await page.waitForTimeout(500);
        return quiet >= 2;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

const panel = (page: Page) => page.locator("[data-image-workspace-section]");
const guides = (page: Page) => page.locator("[data-workspace-guide]");

test.describe.serial(
  "plugin menus — paged.image workspace (rulers, guides, slices, notes, count)",
  { tag: ["@feat:image.editor.workspace"] },
  () => {
    let page: Page;

    test.beforeAll(async ({ browser }, info) => {
      const context = await browser.newContext({
        baseURL: info.project.use.baseURL,
        viewport: { width: 1600, height: 1000 },
      });
      page = await context.newPage();
      await enterRasterContext(page);
      await installMenuProbe(page);
      // Entering takes the picture in, which writes nothing to the
      // document; settle anyway before the rows' "document unchanged"
      // checks, so no write the setup started is still landing.
      await settleDocument(page);
    });
    // Every row compares the document before and after its click: start
    // each from a document no earlier write is still changing.
    test.beforeEach(async () => {
      await settleDocument(page);
    });
    test.afterAll(async () => {
      await page.context().close();
    });

    test("Image/Image guides and rulers/New image guide… — the dialog adds a guide the HOST draws, the rulers count pixels", async () => {
      covers("menu:Image/Image guides and rulers/New image guide…");
      const out = await run(
        page,
        "Image/Image guides and rulers/New image guide…",
        `${C}.newGuide`,
      );
      expect(out.after, "a dialog leaves the document alone").toBe(out.before);
      const dialog = page.locator("[data-image-new-guide-dialog]");
      await expect(dialog).toBeVisible();
      const position = dialog.locator("[data-image-guide-position] input");
      await position.fill("40");
      await position.press("Enter");
      await dialog.locator("[data-image-guide-add]").click();
      await expect(guides(page)).toHaveCount(1);
      await expect(guides(page).first()).toHaveAttribute(
        "data-guide-position",
        "40",
      );
      await expect(page.locator("[data-h-ruler]")).toHaveAttribute(
        "data-ruler-unit",
        "px",
      );
    });

    test("Image/Image guides and rulers/Ruler units/Inches, Centimetres, Millimetres, Pixels — the host rulers change unit", async () => {
      covers(
        "menu:Image/Image guides and rulers/Ruler units/Inches",
        "menu:Image/Image guides and rulers/Ruler units/Centimetres",
        "menu:Image/Image guides and rulers/Ruler units/Millimetres",
        "menu:Image/Image guides and rulers/Ruler units/Pixels",
      );
      const ruler = page.locator("[data-h-ruler]");
      for (const [leaf, suffix, unit] of [
        ["Inches", "rulerUnitIn", "in"],
        ["Centimetres", "rulerUnitCm", "cm"],
        ["Millimetres", "rulerUnitMm", "mm"],
        ["Pixels", "rulerUnitPx", "px"],
      ] as const) {
        const out = await run(
          page,
          `Image/Image guides and rulers/Ruler units/${leaf}`,
          `${C}.${suffix}`,
        );
        expect(out.after).toBe(out.before);
        await expect(ruler).toHaveAttribute("data-ruler-unit", unit);
      }
    });

    test("Image/Image guides and rulers/Lock image guides — the guide keeps drawing but cannot be grabbed", async () => {
      covers("menu:Image/Image guides and rulers/Lock image guides");
      await run(
        page,
        "Image/Image guides and rulers/Lock image guides",
        `${C}.toggleLockGuides`,
      );
      await expect(guides(page)).toHaveCount(1);
      await expect(page.locator("[data-workspace-guide-hit]")).toHaveCount(0);
      await run(
        page,
        "Image/Image guides and rulers/Lock image guides",
        `${C}.toggleLockGuides`,
      );
      await expect(page.locator("[data-workspace-guide-hit]")).toHaveCount(1);
    });

    test("Image/Image guides and rulers/Show image guides — hides and shows the image's guides", async () => {
      covers("menu:Image/Image guides and rulers/Show image guides");
      await run(
        page,
        "Image/Image guides and rulers/Show image guides",
        `${C}.toggleGuides`,
      );
      await expect(guides(page)).toHaveCount(0);
      await run(
        page,
        "Image/Image guides and rulers/Show image guides",
        `${C}.toggleGuides`,
      );
      await expect(guides(page)).toHaveCount(1);
    });

    test("Image/Image guides and rulers/Snap to image guides — the Workspace section follows", async () => {
      covers("menu:Image/Image guides and rulers/Snap to image guides");
      const box = panel(page).locator("[data-image-snap-guides]");
      await expect(box).toBeChecked();
      await run(
        page,
        "Image/Image guides and rulers/Snap to image guides",
        `${C}.toggleSnapGuides`,
      );
      await expect(box).not.toBeChecked();
      await run(
        page,
        "Image/Image guides and rulers/Snap to image guides",
        `${C}.toggleSnapGuides`,
      );
      await expect(box).toBeChecked();
    });

    test("Image/Slices, notes and counts/Slices from guides and Delete all slices", async () => {
      covers(
        "menu:Image/Slices, notes and counts/Slices from guides",
        "menu:Image/Slices, notes and counts/Delete all slices",
      );
      await run(
        page,
        "Image/Slices, notes and counts/Slices from guides",
        `${C}.slicesFromGuides`,
      );
      await expect(panel(page).locator("[data-image-slice]")).toHaveCount(2);
      await run(
        page,
        "Image/Slices, notes and counts/Delete all slices",
        `${C}.clearSlices`,
      );
      await expect(panel(page).locator("[data-image-slice]")).toHaveCount(0);
    });

    test("Image/Export image/Export slices… — with no slices it says so and saves nothing", async () => {
      covers("menu:Image/Export image/Export slices…");
      const out = await run(
        page,
        "Image/Export image/Export slices…",
        `${C}.exportSlices`,
      );
      expect(out.shell.filter((s) => s.door === "saveFile")).toEqual([]);
    });

    test("Image/Slices, notes and counts/New count group and Clear count", async () => {
      covers(
        "menu:Image/Slices, notes and counts/New count group",
        "menu:Image/Slices, notes and counts/Clear count",
      );
      await run(
        page,
        "Image/Slices, notes and counts/New count group",
        `${C}.newCountGroup`,
      );
      await expect(
        panel(page).locator("[data-image-count-group] option"),
      ).toHaveCount(1);
      await run(
        page,
        "Image/Slices, notes and counts/Clear count",
        `${C}.clearCount`,
      );
      await expect(panel(page).locator("[data-image-count-total]")).toHaveText(
        /^0 /,
      );
    });

    test("Image/Slices, notes and counts/Delete all notes, Image/Image guides and rulers/Clear image ruler and Image/Rotate and flip/Straighten to ruler run inside the image", async () => {
      covers(
        "menu:Image/Slices, notes and counts/Delete all notes",
        "menu:Image/Image guides and rulers/Clear image ruler",
        "menu:Image/Rotate and flip/Straighten to ruler",
      );
      const notes = await run(
        page,
        "Image/Slices, notes and counts/Delete all notes",
        `${C}.clearNotes`,
      );
      expect(notes.after).toBe(notes.before);
      await run(
        page,
        "Image/Image guides and rulers/Clear image ruler",
        `${C}.clearRuler`,
      );
      await expect(
        panel(page).locator("[data-image-ruler-readout]"),
      ).toHaveCount(0);
      const s = await run(
        page,
        "Image/Rotate and flip/Straighten to ruler",
        `${C}.straightenToRuler`,
      );
      expect(s.after, "nothing to straighten: the document is unchanged").toBe(
        s.before,
      );
    });

    test("Image/Image guides and rulers/Clear image guides — the image's guides go, the document is untouched", async () => {
      covers("menu:Image/Image guides and rulers/Clear image guides");
      const out = await run(
        page,
        "Image/Image guides and rulers/Clear image guides",
        `${C}.clearGuides`,
      );
      await expect(guides(page)).toHaveCount(0);
      expect(out.after).toBe(out.before);
      expect(await contextType(page)).toBe("rasterImage");
    });

    test("a guide dragged out of the top ruler lands in the image, and the Info panel reads the image under an image tool @level:gesture", async () => {
      const ruler = page.locator("[data-h-ruler]");
      const rb = (await ruler.boundingBox())!;
      const viewport = page.locator("[data-paged-viewport]");
      const vb = (await viewport.boundingBox())!;
      await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
      await page.mouse.down();
      await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2, {
        steps: 8,
      });
      await page.mouse.up();
      await expect(
        page.locator('[data-workspace-guide="horizontal"]'),
      ).toHaveCount(1);
      await expect(panel(page).locator("[data-image-guide-count]")).toHaveText(
        "1 guides",
      );
      // The Info panel leads with the image's rows while the pointer is
      // over its pixels with an image tool in hand (the readout lane). The
      // context arms no tool on entry (extensions ADR 1116, inspect first),
      // so the image's Ruler is taken in hand.
      await new Designer(page).runCommand(
        "paged.tool.activate.media.paged.image.tool.ruler",
      );
      await expect.poll(() => rail.active(page)).toBe("Ruler");
      await page.evaluate(() =>
        (
          globalThis as unknown as {
            __shellDoors: { openPanel(id: string): void };
          }
        ).__shellDoors.openPanel("paged.info"),
      );
      // Inside the frame (page 90…410 × 120…360 pt), over the image.
      const inside = await screenPoint(page, 250, 240);
      await page.mouse.move(inside.x, inside.y, { steps: 4 });
      const rows = page.locator('[data-info-section="provided:image"]');
      await expect(
        rows.locator('[data-info-row="Image RGB"] [data-info-value]'),
      ).toHaveText("32 80 208");
      expect(await contextType(page)).toBe("rasterImage");
    });

    // Last: it leaves the context every row above runs in.
    test("Image/Back to frame — leaves the image for its frame, and asks first about the draft's changes", async () => {
      covers(
        "menu:Image/Back to frame",
        "command:media.paged.image.command.backToFrame",
      );
      // The rows above left changes in the image's draft (extensions ADR
      // 1116): leaving asks, and Keep changes commits them as one step.
      const ran = run(page, "Image/Back to frame", `${C}.backToFrame`);
      await page
        .getByRole("alertdialog", { name: "Leave Image?" })
        .getByRole("button", { name: "Keep changes" })
        .click();
      await ran;
      await expect
        .poll(() => contextType(page), { timeout: 20_000 })
        .not.toBe("rasterImage");
    });
  },
);
