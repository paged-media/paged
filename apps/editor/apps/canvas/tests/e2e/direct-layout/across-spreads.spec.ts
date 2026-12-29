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

// Across the spreads of a document (engine ADR 1011, amendment 3; editor
// ADR 263, amendment 3): a frame dragged onto another spread belongs to it
// and one undo takes it back; a guide of the whole spread is drawn across
// both its pages; and on the CPU lane the pages of a spread meet at the
// spine with no seam, level or turned.

import { expect, test, type Page } from "@playwright/test";
import { PNG } from "pngjs";

import * as documents from "../../drivers/documents";
import { openCanvas } from "../../fidelity/canvas-driver";
import { mutate } from "../harness/ui";

interface Cam {
  scale: number;
  tx: number;
  ty: number;
  rotation?: number;
}

interface Geometry {
  pageId?: string | null;
  spreadId?: string | null;
  bounds: [number, number, number, number];
}

interface GuideRow {
  orientation: string;
  position: number;
  pageIndex: number;
  spread?: boolean;
}

interface Win {
  __canvas: {
    handle: { pageIds: string[]; pageOriginsPt: [number, number][] };
    client: {
      camera: { read(): Cam };
      elementGeometry(ids: unknown[]): Promise<Geometry[]>;
      collection(name: "spreads"): Promise<
        {
          selfId: string;
          pageIds: string[];
          guides?: GuideRow[];
        }[]
      >;
    };
    registries: { commands: { invoke(id: string): Promise<unknown> } };
  };
}

const run = (page: Page, id: string) =>
  page.evaluate(
    (id) =>
      (globalThis as unknown as Win).__canvas.registries.commands.invoke(id),
    id,
  );

const handle = (page: Page) =>
  page.evaluate(() => {
    const { pageIds, pageOriginsPt } = (globalThis as unknown as Win).__canvas
      .handle;
    return { pageIds, origins: pageOriginsPt };
  });

const spreads = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as Win).__canvas.client.collection("spreads"),
  );

const geometry = (page: Page, id: unknown) =>
  page.evaluate(
    async (id) =>
      (
        await (globalThis as unknown as Win).__canvas.client.elementGeometry([
          id,
        ])
      )[0]!,
    id,
  );

/** The camera once it stands still: a view command animates, and two equal
 *  readings also come before its first frame. */
async function camera(page: Page): Promise<Cam> {
  const read = () =>
    page.evaluate(() => {
      const { scale, tx, ty, rotation } = (
        globalThis as unknown as Win
      ).__canvas.client.camera.read();
      return { scale, tx, ty, rotation: rotation ?? 0 };
    });
  let last = await read();
  let still = 0;
  await expect
    .poll(
      async () => {
        const next = await read();
        still = JSON.stringify(next) === JSON.stringify(last) ? still + 1 : 0;
        last = next;
        return still;
      },
      { intervals: [100] },
    )
    .toBeGreaterThanOrEqual(5);
  return last;
}

const viewport = (page: Page) =>
  page.locator('[data-canvas-surface="viewport"]');

/** A document point on the screen, through the camera. */
async function screenOf(page: Page) {
  const cam = await camera(page);
  const box = (await viewport(page).boundingBox())!;
  const r = cam.rotation ?? 0;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  return {
    cam,
    box,
    at: (x: number, y: number) => ({
      x: box.x + c * cam.scale * x - s * cam.scale * y + cam.tx,
      y: box.y + s * cam.scale * x + c * cam.scale * y + cam.ty,
    }),
  };
}

/** A filled frame on `pageId`, `[top, left, bottom, right]` page-local. */
async function blackFrame(
  page: Page,
  pageId: string,
  bounds: [number, number, number, number],
) {
  const reply = (await mutate(page, {
    op: "insertFrame",
    args: { pageId, bounds },
  })) as { payload?: { createdId?: { kind: string; id: string } } };
  const id = reply.payload!.createdId!;
  await mutate(page, {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameFillColor",
      value: { type: "colorRef", value: "Color/Black" },
    },
  });
  return id;
}

/** "Cover studies" with its four pages facing: 1 | 2 3 | 4. */
async function facingCoverStudies(page: Page) {
  await openCanvas(page, { search: "?workspace=direct" });
  await documents.open(page, documents.COVER_STUDIES);
  await mutate(page, { op: "setFacingPages", args: { facing: true } });
  await expect
    .poll(async () => (await spreads(page)).map((s) => s.pageIds.length))
    .toEqual([1, 2, 1]);
}

test("a frame dragged onto the next spread belongs to it, and one undo takes it back @feat:layout-model.spreads-pages @level:happy", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await openCanvas(page, { search: "?workspace=direct" });
  await documents.open(page, documents.COVER_STUDIES);
  const { pageIds, origins } = await handle(page);
  const id = await blackFrame(page, pageIds[0]!, [100, 100, 200, 200]);
  const before = await geometry(page, id);
  expect(before.pageId).toBe(pageIds[0]);

  // Pages 1 and 2 in view.
  await run(page, "paged.view.fitPage");
  for (let i = 0; i < 6; i++) {
    const { at, box } = await screenOf(page);
    if (at(origins[1]![0] + 300, origins[1]![1] + 300).y < box.y + box.height)
      break;
    await run(page, "paged.view.zoomOut");
  }
  const { at } = await screenOf(page);
  const from = at(origins[0]![0] + 150, origins[0]![1] + 150);
  const to = at(origins[1]![0] + 160, origins[1]![1] + 170);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 16 });
  await page.mouse.up();

  const spreadOf = async (pageId: string) =>
    (await spreads(page)).find((s) => s.pageIds.includes(pageId))!.selfId;
  await expect
    .poll(async () => (await geometry(page, id)).pageId)
    .toBe(pageIds[1]);
  const after = await geometry(page, id);
  expect(after.spreadId).toBe(await spreadOf(pageIds[1]!));
  // Where it was let go (a snap may take it a few points).
  const [t, l] = after.bounds;
  expect(Math.abs(t - 120)).toBeLessThan(8);
  expect(Math.abs(l - 110)).toBeLessThan(8);

  await run(page, "paged.editor.undo");
  await expect
    .poll(async () => (await geometry(page, id)).pageId)
    .toBe(pageIds[0]);
  const back = await geometry(page, id);
  expect(back.spreadId).toBe(await spreadOf(pageIds[0]!));
  expect(back.bounds).toEqual(before.bounds);
});

test("a guide of the spread is drawn across both its pages, a page guide on its page @feat:layout-model.spreads-pages @level:happy", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await facingCoverStudies(page);
  const { pageIds, origins } = await handle(page);
  const sheet = (await spreads(page))[1]!;
  // Cmd (Ctrl) held: InDesign's spread guide; the engine's own door.
  await mutate(page, {
    op: "batch",
    args: {
      ops: [
        {
          op: "insertGuide",
          args: {
            spreadId: sheet.selfId,
            orientation: "horizontal",
            position: 300,
            pageIndex: 0,
            spread: true,
          },
        },
        {
          op: "insertGuide",
          args: {
            spreadId: sheet.selfId,
            orientation: "horizontal",
            position: 500,
            pageIndex: 1,
          },
        },
      ],
    },
  });
  await expect
    .poll(async () =>
      ((await spreads(page))[1]!.guides ?? []).map((g) => g.spread ?? false),
    )
    .toEqual([true, false]);

  await run(page, "paged.view.nextPage");
  await run(page, "paged.view.fitSpread");
  const line = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) =>
        ["x1", "y1", "x2", "y2"].map((a) => Number(el.getAttribute(a))),
      );
  const [left, right] = [origins[1]!, origins[2]!];
  const width = 595.276;
  // The spread guide: past the left page's left edge and the right page's
  // right edge, out onto the pasteboard, at 300 pt down.
  const spreadGuide = '[data-guide-overlay="horizontal"][data-guide-spread]';
  await expect(page.locator(spreadGuide)).toHaveCount(1);
  const [sx1, sy1, sx2] = await line(spreadGuide);
  expect(sx1!).toBeLessThan(left[0]);
  expect(sx2!).toBeGreaterThan(right[0] + width);
  expect(sy1!).toBeCloseTo(left[1] + 300, 3);
  // The page guide: the right page only.
  const pageGuide =
    '[data-guide-overlay="horizontal"]:not([data-guide-spread])';
  const [px1, , px2] = await line(pageGuide);
  expect(px1!).toBeCloseTo(right[0], 3);
  expect(px2!).toBeCloseTo(right[0] + width, 3);

  // Dragged out of the ruler with Cmd (Ctrl) held, a guide of the spread.
  const { at, box } = await screenOf(page);
  const ruler = (await page.locator("[data-h-ruler]").boundingBox())!;
  const drop = at(left[0] + 200, left[1] + 700);
  const key = process.platform === "darwin" ? "Meta" : "Control";
  await page.mouse.move(box.x + box.width / 2, ruler.y + ruler.height / 2);
  await page.keyboard.down(key);
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up(key);
  await expect
    .poll(async () => ((await spreads(page))[1]!.guides ?? []).length)
    .toBe(3);
  const made = (await spreads(page))[1]!.guides![2]!;
  expect([made.orientation, made.spread]).toEqual(["horizontal", true]);
  await expect(page.locator(spreadGuide)).toHaveCount(2);
  expect(pageIds).toHaveLength(4);
});

/** How far the pixels around the spine stray from what is there: the ink
 *  of a black frame across it, and the paper under it. 0 is no seam. */
async function spineSeam(page: Page, inkY: number, paperY: number) {
  const { at } = await screenOf(page);
  const view = (await viewport(page).boundingBox())!;
  const sample = async (y: number) => {
    const p = at(0, y);
    const inView =
      p.x - 4 >= view.x &&
      p.x + 5 <= view.x + view.width &&
      p.y >= view.y &&
      p.y + 1 <= view.y + view.height;
    if (!inView) throw new Error(`the spine at ${y} pt is out of view`);
    const clip = {
      x: Math.floor(p.x) - 4,
      y: Math.floor(p.y),
      width: 9,
      height: 1,
    };
    const png = PNG.sync.read(await page.screenshot({ clip }));
    const px: number[][] = [];
    for (let i = 0; i < clip.width; i++) {
      px.push([...png.data.subarray(i * 4, i * 4 + 3)]);
    }
    return px;
  };
  const ink = Math.max(...(await sample(inkY)).flat());
  const paper = 255 - Math.min(...(await sample(paperY)).flat());
  return { ink, paper };
}

test("on the CPU lane the pages of a spread meet at the spine without a seam, level and turned @feat:layout-model.spreads-pages @level:edge", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await facingCoverStudies(page);
  const { pageIds, origins } = await handle(page);
  // Black across the spine, from the left page well into the right one,
  // ending above the spread's middle, where a zoom keeps both rows read.
  await blackFrame(page, pageIds[1]!, [100, 300, 420, 900]);
  await run(page, "paged.view.nextPage");
  await run(page, "paged.view.fitSpread");
  const top = origins[1]![1];
  const seams: { view: string; frac: number; ink: number; paper: number }[] =
    [];
  const measure = async (view: string) => {
    // The tiles of the new zoom are drawn: the spread's pixels settle.
    let last = "";
    await expect
      .poll(async () => {
        const next = JSON.stringify(
          await spineSeam(page, top + 380, top + 460),
        );
        const same = next === last;
        last = next;
        return same;
      })
      .toBe(true);
    const cam = await camera(page);
    seams.push({
      view,
      frac: Math.round((cam.tx % 1) * 100) / 100,
      ...JSON.parse(last),
    });
  };
  // Level, at four zooms, each on a whole pixel and panned off it by a
  // part of one (a wheel's pan keeps its fraction).
  const view = (await viewport(page).boundingBox())!;
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  for (let i = 0; i < 4; i++) {
    await measure(`level ${i}`);
    for (const part of [0.4, 0.3]) {
      await page.mouse.wheel(part, 0);
      await measure(`level ${i}, panned`);
    }
    await run(page, "paged.view.zoomIn");
  }
  await run(page, "paged.view.fitSpread");
  for (let i = 0; i < 3; i++) {
    await run(page, "paged.view.rotateClockwise");
    await measure(`turned ${15 * (i + 1)}°`);
  }
  console.log(`spine seams: ${JSON.stringify(seams)}`);
  for (const s of seams) {
    // Before engine ADR 1011, amendment 3, a turned view strayed 15 to 65
    // levels at the spine; now none does by more than a rounding.
    expect(s.ink, `${s.view}: ink at the spine`).toBeLessThanOrEqual(4);
    expect(s.paper, `${s.view}: paper at the spine`).toBeLessThanOrEqual(4);
  }
});
