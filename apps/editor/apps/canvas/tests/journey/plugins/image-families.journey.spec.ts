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

// Image's tool families where the pixels change (Direct Layout 10.13 to
// 10.16, 10.18 and 10.20; editor ADR 1255, amendment of 2026-12-19).
// Strokes, fills, toning, shape layers and moving pixels are the engine's
// WebGPU kernels: there is no CPU path, so
// these run on the local `journeys-gpu` lane (real Chrome, WebGPU) and
// skip, saying so, everywhere else. The image is opened as a designer
// opens it (its edit context) and edited with the mouse; what changed is
// read from the page render, the image's own history and the document's.

import { expect, test } from "@playwright/test";

import { screenPoint } from "../../e2e/harness/viewport";
import { Designer } from "../driver/designer";
import {
  armTool,
  clickPt,
  compositeBaseline,
  dragPt,
  FRAME,
  ingest,
  primeStatus,
  settledRender,
  statusText,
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

/** The box, in document pt, of the pixels that differ between two renders
 *  of the page, or null when none do. */
async function changedBox(
  page: Page,
  before: Uint8Array,
  after: Uint8Array,
): Promise<{ x0: number; y0: number; x1: number; y1: number } | null> {
  return page.evaluate(
    async ([a, b]) => {
      const pixels = async (bytes: number[]) => {
        const bmp = await createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: "image/png" }),
        );
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(bmp, 0, 0);
        return ctx.getImageData(0, 0, bmp.width, bmp.height);
      };
      const [p, q] = [await pixels(a!), await pixels(b!)];
      let box: [number, number, number, number] | null = null;
      for (let i = 0; i < p.data.length; i += 4) {
        if ([0, 1, 2].every((c) => p.data[i + c] === q.data[i + c])) continue;
        const x = (i / 4) % p.width;
        const y = Math.floor(i / 4 / p.width);
        box = box
          ? [
              Math.min(box[0], x),
              Math.min(box[1], y),
              Math.max(box[2], x + 1),
              Math.max(box[3], y + 1),
            ]
          : [x, y, x + 1, y + 1];
      }
      // A Letter page, 612 pt wide (Designer.renderBytes).
      const pt = 612 / p.width;
      return (
        box && {
          x0: box[0] * pt,
          y0: box[1] * pt,
          x1: box[2] * pt,
          y1: box[3] * pt,
        }
      );
    },
    [Array.from(before), Array.from(after)],
  );
}

/** The tool in hand. */
async function toolInHand(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __canvas: {
            debugContext?: () => { tools?: { base?: string | null } };
          };
        }
      ).__canvas.debugContext?.()?.tools?.base ?? null,
  );
}

/** The active layer, the target and the brush size, as they read now. */
async function brushState(page: Page) {
  return {
    layer: await page
      .locator("[data-image-active-layer-strip]")
      .first()
      .textContent(),
    target: await page
      .locator("[data-image-target]")
      .first()
      .getAttribute("data-image-target"),
    size: await page
      .locator('input[data-tool-option="size"]')
      .first()
      .inputValue(),
    tool: await toolInHand(page),
  };
}

/** The image layers' names, top first, from the panel. */
async function layerNames(page: Page): Promise<string[]> {
  return page
    .locator("[data-image-layer-lock]")
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-image-layer-lock") ?? ""),
    );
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

  test("DL-10.15 — Image · Brushes and history: a stroke on the layer mask, Space held to pan and released; the same brush paints the same mask at the same size, and one undo inside the image takes the last mask stroke away without moving the frame @feat:image.editor.paint @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "brush-families.png",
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
    await designer.runCommand(`${C}.addLayerMask`);
    await armTool(designer, `${T}.brush`);
    const size = page.locator('input[data-tool-option="size"]').first();
    await size.fill("17");
    await size.press("Enter");
    const before = await brushState(page);
    expect(before).toMatchObject({
      target: "mask",
      size: expect.stringContaining("17"),
      tool: `${T}.brush`,
    });

    // Black conceals: the stroke is a hole in the image.
    const depth = await undoDepth(page);
    await dragPt(page, STROKE);
    await expect
      .poll(() => undoDepth(page), { timeout: 30_000 })
      .toBe(depth + 1);
    await designer.expectRenderChangesFrom(original, { timeout: 20_000 });
    const first = await settledRender(designer, page);

    // Space is the Hand: the page moves, nothing is painted.
    const was = await screenPoint(page, FRAME.x0, FRAME.y0);
    const at = await screenPoint(page, 225, 220);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(at.x - 60, at.y - 40, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    const now = await screenPoint(page, FRAME.x0, FRAME.y0);
    expect(Math.round(was.x - now.x)).toBe(60);
    expect(Math.round(was.y - now.y)).toBe(40);
    expect(await brushState(page)).toEqual(before);
    expect(await undoDepth(page)).toBe(depth + 1);
    expect(await editContext(page)).toBe("rasterImage");

    // The brush paints on, on the mask, where the pointer is.
    await dragPt(
      page,
      STROKE.map(([x, y]) => [x, y + 40]),
    );
    await expect
      .poll(() => undoDepth(page), { timeout: 30_000 })
      .toBe(depth + 2);
    await designer.expectRenderChangesFrom(first, { timeout: 20_000 });
    const second = await changedBox(
      page,
      first,
      await settledRender(designer, page),
    );
    expect(second!.y0).toBeGreaterThan(FRAME.y0 + 80);
    expect(await brushState(page)).toEqual(before);

    // One undo: that mask stroke is gone, the first is there, the layer's
    // pixels were never touched; a second undo and the image is whole.
    await designer.runCommand(`${C}.undo`);
    await expect
      .poll(
        async () =>
          designer.renderDiffPixels(first, await settledRender(designer, page)),
        { timeout: 30_000 },
      )
      .toBe(0);
    await designer.runCommand(`${C}.undo`);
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
    expect(await undoDepth(page)).toBe(depth);
    expect(await pageState(page, frame)).toBe(recorded);
  });

  test("DL-10.16 — Image · Erasers and fills: Magic eraser on a locked layer gives the reason and changes no pixel; unlocked, a gradient over a selection changes pixels inside it alone, on a layer and on its mask, and the page frame keeps its fill @feat:image.editor.paint @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "fill-families.png",
      "blocks",
    );
    if (!(await designer.gpuActive())) {
      test.skip(
        true,
        "erasing and filling are WebGPU kernels (no CPU path); run `bun run --filter paged-canvas test:journeys:gpu`",
      );
    }
    await open(designer, page, frame);
    const original = await compositeBaseline(designer, page, empty);
    const recorded = await pageState(page, frame);

    const lock = page.locator("[data-image-layer-lock]").first();
    await lock.check({ force: true });
    await expect.poll(() => undoDepth(page), { timeout: 10_000 }).toBe(1);
    await primeStatus(designer, page);
    await armTool(designer, `${T}.magicEraser`);
    await clickPt(page, FRAME.x0 + 80, FRAME.y0 + 50);
    await expect
      .poll(() => statusText(page), { timeout: 10_000 })
      .toMatch(/is locked: unlock it in Layers to change its pixels/);
    // The lock is the image's one step; the click added none.
    expect(await undoDepth(page)).toBe(1);
    expect(
      await changedBox(page, original, await settledRender(designer, page)),
    ).toBeNull();
    await lock.uncheck({ force: true });

    // A selection well inside the image, and a gradient dragged right
    // across the image and past it.
    const SEL = { x0: 170, y0: 170, x1: 270, y1: 260 };
    await armTool(designer, `${T}.marqueeRect`);
    await dragPt(page, [
      [SEL.x0, SEL.y0],
      [SEL.x1, SEL.y1],
    ]);
    const gradient = async (from: Uint8Array) => {
      await armTool(designer, `${T}.gradient`);
      const d = await undoDepth(page);
      await dragPt(page, [
        [140, 130],
        [310, 310],
      ]);
      await expect.poll(() => undoDepth(page), { timeout: 30_000 }).toBe(d + 1);
      await designer.expectRenderChangesFrom(from, { timeout: 20_000 });
      const after = await settledRender(designer, page);
      const box = (await changedBox(page, from, after))!;
      // One image pixel is 200 / 96 pt: the selection lands on whole ones,
      // and the resample reaches one further.
      const slack = (2 * 200) / 96;
      expect(box.x0).toBeGreaterThanOrEqual(SEL.x0 - slack);
      expect(box.y0).toBeGreaterThanOrEqual(SEL.y0 - slack);
      expect(box.x1).toBeLessThanOrEqual(SEL.x1 + slack);
      expect(box.y1).toBeLessThanOrEqual(SEL.y1 + slack);
      expect(box.x1 - box.x0).toBeGreaterThan(80);
      return after;
    };
    const filled = await gradient(original);
    expect(await pageState(page, frame)).toBe(recorded);

    // The same on the layer's mask: it shows and hides, the pixels stay.
    await designer.runCommand(`${C}.undo`);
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
    await designer.runCommand(`${C}.addLayerMask`);
    const masked = await gradient(original);
    expect(await designer.renderDiffPixels(filled, masked)).toBeGreaterThan(64);
    expect(await pageState(page, frame)).toBe(recorded);
    expect(await editContext(page)).toBe("rasterImage");
  });

  test("DL-10.20 — Image · Shapes and type: Ellipse, Polygon, Line and Custom shape in turn keep the image open; Shape chosen before the drag, the drawn ellipse is a layer of the image and no page object, and typing in image text arms no tool @feat:image.paths.vectors @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    const { frame, empty } = await ingest(
      designer,
      page,
      "shape-families.png",
      "blocks",
    );
    if (!(await designer.gpuActive())) {
      test.skip(
        true,
        "a shape layer is drawn by WebGPU kernels (no CPU path); run `bun run --filter paged-canvas test:journeys:gpu`",
      );
    }
    await open(designer, page, frame);
    const original = await compositeBaseline(designer, page, empty);
    const recorded = await pageState(page, frame);
    for (const id of [
      "polygonShape",
      "lineShape",
      "customShape",
      "ellipseShape",
    ]) {
      await armTool(designer, `${T}.${id}`);
      expect(await editContext(page)).toBe("rasterImage");
      expect(await toolInHand(page)).toBe(`${T}.${id}`);
    }
    await page
      .locator('select[data-tool-option="mode"]')
      .first()
      .selectOption("shape");
    const layers = await layerNames(page);
    const depth = await undoDepth(page);
    await dragPt(page, [
      [170, 170],
      [270, 260],
    ]);
    await expect
      .poll(() => undoDepth(page), { timeout: 30_000 })
      .toBe(depth + 1);
    await designer.expectRenderChangesFrom(original, { timeout: 20_000 });
    expect(await layerNames(page)).toHaveLength(layers.length + 1);
    const box = (await changedBox(
      page,
      original,
      await settledRender(designer, page),
    ))!;
    expect(box.x0).toBeGreaterThan(160);
    expect(box.x1).toBeLessThan(280);
    expect(await pageState(page, frame)).toBe(recorded);
    expect(await editContext(page)).toBe("rasterImage");

    // Image text: letters that are tools elsewhere are letters here.
    await page.keyboard.press("Shift+Z");
    expect(await toolInHand(page)).toBe(`${T}.type`);
    await clickPt(page, 180, 200);
    const editor = page.locator("[data-image-type-editor]");
    await expect(editor).toBeFocused({ timeout: 30_000 });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("jvbq");
    await expect(editor).toHaveValue("jvbq");
    expect(await toolInHand(page)).toBe(`${T}.type`);
    expect(await editContext(page)).toBe("rasterImage");
    expect(await pageState(page, frame)).toBe(recorded);
  });
});
