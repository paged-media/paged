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

// Image's tool families where the pixels change (Direct Layout 10.13,
// 10.14 and 10.18; editor ADR 1255, amendment of 2026-12-19). Strokes,
// toning and moving pixels are the engine's WebGPU kernels: there is no CPU path, so
// these run on the local `journeys-gpu` lane (real Chrome, WebGPU) and
// skip, saying so, everywhere else. The image is opened as a designer
// opens it (its edit context) and edited with the mouse; what changed is
// read from the page render, the image's own history and the document's.

import { expect, test } from "@playwright/test";

import { Designer } from "../driver/designer";
import {
  armTool,
  compositeBaseline,
  dragPt,
  FRAME,
  ingest,
  settledRender,
  undoDepth,
} from "./image-helpers";

type Page = import("@playwright/test").Page;

const C = "media.paged.image.command";
const T = "media.paged.image.tool";

async function editContext(page: Page): Promise<string | null> {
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

/** The document's own history and the frame's geometry: what a page
 *  object records. */
async function pageState(page: Page, frame: string): Promise<string> {
  return page.evaluate(async (id) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            undoLog(n: number): Promise<{ undoLen: number }>;
            elementGeometry(
              ids: Array<{ kind: string; id: string }>,
            ): Promise<unknown[]>;
          };
        };
      }
    ).__canvas.client;
    const [log, geometry] = await Promise.all([
      c.undoLog(0),
      c.elementGeometry([{ kind: "rectangle", id }]),
    ]);
    return JSON.stringify({ undo: log.undoLen, geometry });
  }, frame);
}

/** Open the ingested image for editing (its edit context). */
async function open(designer: Designer, page: Page, frame: string) {
  await designer.selectElement("rectangle", frame);
  await designer.runCommand(`${C}.adjustSelected`);
  await expect
    .poll(() => editContext(page), { timeout: 30_000 })
    .toBe("rasterImage");
}

/** A short stroke across the middle of the frame. */
const STROKE: Array<[number, number]> = [
  [FRAME.x0 + 60, FRAME.y0 + 80],
  [FRAME.x0 + 100, FRAME.y0 + 100],
  [FRAME.x0 + 140, FRAME.y0 + 90],
];

test.describe("journey · paged.image families on the GPU", () => {
  // A test takes under a minute; closing a page that holds a WebGPU
  // device and an unsaved document can take minutes more on this lane.
  test.describe.configure({ timeout: 600_000 });

  test("DL-10.18 — Image · Tone and detail: a Dodge stroke, then a Burn stroke, each one image step; two image undos bring every pixel back, and no page object recorded a change @feat:image.editor.dodge-burn @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "tone-families.png",
      "blocks",
    );
    if (!(await designer.gpuActive())) {
      test.skip(
        true,
        "toning strokes are WebGPU dabs (no CPU path); run `bun run --filter paged-canvas test:journeys:gpu`",
      );
    }
    await open(designer, page, frame);
    const original = await compositeBaseline(designer, page, empty);
    const recorded = await pageState(page, frame);
    const depth = await undoDepth(page);

    let last = original;
    for (const tool of ["dodge", "burn"]) {
      await armTool(designer, `${T}.${tool}`);
      const before = await undoDepth(page);
      await dragPt(page, STROKE);
      await expect
        .poll(() => undoDepth(page), { timeout: 30_000 })
        .toBe(before + 1);
      await designer.expectRenderChangesFrom(last, { timeout: 20_000 });
      last = await settledRender(designer, page);
      expect(await editContext(page)).toBe("rasterImage");
    }
    expect(await undoDepth(page)).toBe(depth + 2);

    // Two undos inside the image: the source pixels are the original's.
    for (let i = 0; i < 2; i++) await designer.runCommand(`${C}.undo`);
    await expect.poll(() => undoDepth(page), { timeout: 30_000 }).toBe(depth);
    await expect
      .poll(
        async () =>
          designer.renderDiffPixels(
            original,
            await settledRender(designer, page),
          ),
        { timeout: 30_000 },
      )
      .toBe(0);
    expect(await pageState(page, frame)).toBe(recorded);
    expect(await editContext(page)).toBe("rasterImage");
  });

  test("DL-10.14 — Image · Pixels and crop: selected pixels moved, then Perspective crop opened, its four corners drawn and cancelled; the moved pixels and the selection remain, the page frame keeps its bounds and the image stays open @feat:image.editor.move-tool @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "pixels-families.png",
      "blocks",
    );
    if (!(await designer.gpuActive())) {
      test.skip(
        true,
        "moving pixels is a WebGPU kernel (no CPU path); run `bun run --filter paged-canvas test:journeys:gpu`",
      );
    }
    await open(designer, page, frame);
    await compositeBaseline(designer, page, empty);
    const recorded = await pageState(page, frame);

    // Select a block of pixels and move it.
    await armTool(designer, `${T}.marqueeRect`);
    await dragPt(page, [
      [FRAME.x0 + 40, FRAME.y0 + 40],
      [FRAME.x0 + 120, FRAME.y0 + 120],
    ]);
    await expect(page.locator('[data-image-task-bar=""]')).toBeVisible({
      timeout: 15_000,
    });
    const selected = await settledRender(designer, page);
    await armTool(designer, `${T}.move`);
    const depth = await undoDepth(page);
    await dragPt(page, [
      [FRAME.x0 + 80, FRAME.y0 + 80],
      [FRAME.x0 + 120, FRAME.y0 + 100],
    ]);
    await expect
      .poll(() => undoDepth(page), { timeout: 30_000 })
      .toBe(depth + 1);
    await designer.expectRenderChangesFrom(selected, { timeout: 20_000 });
    const moved = await settledRender(designer, page);

    // Perspective crop: four corners over the image, then cancelled.
    await armTool(designer, `${T}.perspectiveCrop`);
    await dragPt(page, [
      [FRAME.x0 + 20, FRAME.y0 + 20],
      [FRAME.x1 - 20, FRAME.y1 - 20],
    ]);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    // Nothing cropped, nothing undone: the moved pixels and the selection
    // stay, the frame and the document are as they were, the image open.
    expect(await editContext(page)).toBe("rasterImage");
    expect(await undoDepth(page)).toBe(depth + 1);
    await expect(page.locator('[data-image-task-bar=""]')).toBeVisible();
    expect(
      await designer.renderDiffPixels(
        moved,
        await settledRender(designer, page),
      ),
    ).toBe(0);
    expect(await pageState(page, frame)).toBe(recorded);
  });

  test("DL-10.13 — Image · Selections: with a brush stroke unsaved, Polygonal lasso, Magnetic lasso, Quick selection, Refine edge brush and Object selection, each picked from the Selections card and then from search, keep the image open on its layer with the stroke @feat:image.editor.paint @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "selection-families.png",
      "blocks",
    );
    if (!(await designer.gpuActive())) {
      test.skip(
        true,
        "a brush stroke is WebGPU dabs (no CPU path); run `bun run --filter paged-canvas test:journeys:gpu`",
      );
    }
    await open(designer, page, frame);
    const original = await compositeBaseline(designer, page, empty);
    const recorded = await pageState(page, frame);

    // The unsaved stroke.
    await armTool(designer, `${T}.brush`);
    const depth = await undoDepth(page);
    await dragPt(page, STROKE);
    await expect
      .poll(() => undoDepth(page), { timeout: 30_000 })
      .toBe(depth + 1);
    await designer.expectRenderChangesFrom(original, { timeout: 20_000 });
    const stroked = await settledRender(designer, page);
    const layer = page.locator("[data-image-active-layer-strip]").first();
    const layerText = await layer.textContent();

    const kept = async (tool: string) => {
      expect(await editContext(page)).toBe("rasterImage");
      expect(
        await page.evaluate(
          () =>
            (
              globalThis as unknown as {
                __canvas: {
                  debugContext?: () => { tools?: { base?: string | null } };
                };
              }
            ).__canvas.debugContext?.()?.tools?.base ?? null,
        ),
      ).toBe(tool);
      expect(await undoDepth(page)).toBe(depth + 1);
      expect(await layer.textContent()).toBe(layerText);
      expect(
        await designer.renderDiffPixels(
          stroked,
          await settledRender(designer, page),
        ),
      ).toBe(0);
      expect(await pageState(page, frame)).toBe(recorded);
    };

    const picks: Array<[id: string, name: string]> = [
      ["polygonal-lasso", "Polygonal lasso"],
      ["magneticLasso", "Magnetic lasso"],
      ["quickSelect", "Quick selection"],
      ["refineEdge", "Refine edge brush"],
      ["objectSelection", "Object selection"],
    ];
    const slot = page.locator(
      `[data-tool-rail] [data-tool-slot="${T}.marqueeRect"]`,
    );
    for (const [id] of picks) {
      await slot.focus();
      await page.keyboard.press("Shift+F10");
      const card = page.locator(`[data-tool-flyout="${T}.marqueeRect"]`);
      await expect(card).toHaveAttribute(
        "data-tool-family",
        "Image · Selections",
      );
      await card.locator(`[data-tool="${T}.${id}"]`).click();
      await kept(`${T}.${id}`);
    }
    for (const [id, name] of picks) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.locator("[cmdk-input]").fill(name);
      await page
        .locator(`[cmdk-item][data-value="paged.tool.activate.${T}.${id}"]`)
        .click();
      await kept(`${T}.${id}`);
    }
  });
});
