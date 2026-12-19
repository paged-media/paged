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

// Facing pages on the canvas (engine ADR 1011, amendment 2; editor ADR
// 263, amendment 2): "Fieldwork · Issue 04" opens on its cover, its pages
// face each other at the spine, Fit spread frames both, and the rulers
// count from the spread in view in the unit of Settings, so a guide lands
// where they say.

import { expect, test, type Page } from "@playwright/test";

import * as documents from "../../drivers/documents";
import { openCanvas } from "../../fidelity/canvas-driver";

const A4 = [595.276, 841.89] as const;
const MM = 72 / 25.4;

interface Guide {
  orientation: string;
  position: number;
  pageIndex: number;
}

interface Win {
  __canvas: {
    handle: {
      pageIds: string[];
      pageSizesPt: [number, number][];
      pageOriginsPt: [number, number][];
    };
    client: {
      camera: { read(): { scale: number; tx: number; ty: number } };
      collection(
        name: "spreads",
      ): Promise<{ selfId: string; pageIds: string[]; guides: Guide[] }[]>;
    };
    registries: { commands: { invoke(id: string): Promise<unknown> } };
  };
}

const origins = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Win).__canvas.handle.pageOriginsPt,
  );

const run = (page: Page, id: string) =>
  page.evaluate(
    (id) =>
      (globalThis as unknown as Win).__canvas.registries.commands.invoke(id),
    id,
  );

/** The camera once it stands still. */
async function camera(page: Page) {
  const read = () =>
    page.evaluate(() => {
      const { scale, tx, ty } = (
        globalThis as unknown as Win
      ).__canvas.client.camera.read();
      return { scale, tx, ty };
    });
  let last = await read();
  await expect
    .poll(async () => {
      const next = await read();
      const still = JSON.stringify(next) === JSON.stringify(last);
      last = next;
      return still;
    })
    .toBe(true);
  return last;
}

const viewport = (page: Page) =>
  page.locator('[data-canvas-surface="viewport"]');

/** The places (px along the ruler) of the marks that read zero. */
const zerosAt = (page: Page, ruler: "h" | "v") =>
  page
    .locator(`[data-${ruler}-ruler] [data-ruler-mark="0"]`)
    .evaluateAll(
      (els, side) =>
        els.map((el) => parseFloat((el as HTMLElement).style[side])),
      ruler === "h" ? ("left" as const) : ("top" as const),
    );

/** Where the ruler's numbers put `value`, from its marks in view. */
async function rulerPlace(page: Page, ruler: "h" | "v", value: number) {
  const marks = await page
    .locator(`[data-${ruler}-ruler] [data-ruler-mark]`)
    .evaluateAll(
      (els, side) =>
        els.map((el) => [
          Number((el as HTMLElement).dataset["rulerMark"]),
          parseFloat((el as HTMLElement).style[side]),
        ]),
      ruler === "h" ? ("left" as const) : ("top" as const),
    );
  const [a, b] = [marks[0]!, marks[marks.length - 1]!];
  return a[1]! + ((value - a[0]!) / (b[0]! - a[0]!)) * (b[1]! - a[1]!);
}

test("a facing file shows its spreads, and the rulers measure them @feat:layout-model.spreads-pages @level:happy", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem("paged.units", "mm"));
  await page.setViewportSize({ width: 1680, height: 1050 });
  await openCanvas(page, { search: "?workspace=direct" });
  await documents.open(page, documents.FIELDWORK);

  // Page 1 stands right of the spine; 2 and 3 share a top and touch.
  const at = await origins(page);
  expect(at[0]).toEqual([0, 0]);
  expect(at[1]![1]).toBe(at[2]![1]);
  expect(at[1]![0] + A4[0]).toBeCloseTo(at[2]![0], 2);
  expect(at[2]![0]).toBeCloseTo(0, 2);
  expect(at[1]![1]).toBeGreaterThan(A4[1]);

  // It opens on the cover alone, whose own left edge the ruler counts from.
  let cam = await camera(page);
  const [cover, ...more] = await zerosAt(page, "h");
  expect(more).toEqual([]);
  expect(cover!).toBeCloseTo(cam.tx, 0);

  await run(page, "paged.view.nextPage");
  await camera(page);
  await run(page, "paged.view.fitSpread");
  cam = await camera(page);
  const box = (await viewport(page).boundingBox())!;
  const x = (pt: number) => pt * cam.scale + cam.tx;
  const y = (pt: number) => pt * cam.scale + cam.ty;
  const top = at[1]![1];
  // Both pages whole, side by side in the view.
  expect(x(-A4[0])).toBeGreaterThanOrEqual(0);
  expect(x(A4[0])).toBeLessThanOrEqual(box.width);
  expect(y(top)).toBeGreaterThanOrEqual(0);
  expect(y(top + A4[1])).toBeLessThanOrEqual(box.height);
  expect((2 * A4[0] * cam.scale) / box.width).toBeGreaterThan(0.5);

  // Zero at the spread's top left, 210 mm at the spine, 420 at the end.
  await expect(page.locator("[data-ruler-corner]")).toHaveText("mm");
  expect(await zerosAt(page, "h")).toHaveLength(1);
  expect((await zerosAt(page, "h"))[0]!).toBeCloseTo(x(-A4[0]), 0);
  expect(await rulerPlace(page, "h", 210)).toBeCloseTo(x(0), 0);
  expect(await rulerPlace(page, "h", 420)).toBeCloseTo(x(A4[0]), 0);
  // Down, the ruler starts again at the spread under it.
  const down = await zerosAt(page, "v");
  expect(down).toHaveLength(2);
  expect(down[0]!).toBeCloseTo(y(top), 0);
  expect(down[1]!).toBeCloseTo(y(at[3]![1]), 0);

  // A guide dropped at 250 mm is page 3's, 40 mm from the spine.
  const drop = box.x + (await rulerPlace(page, "h", 250));
  const strip = (await page.locator("[data-v-ruler]").boundingBox())!;
  await page.mouse.move(strip.x + strip.width / 2, strip.y + 200);
  await page.mouse.down();
  await page.mouse.move(drop, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const guides = () =>
    page.evaluate(async () => {
      const c = (globalThis as unknown as Win).__canvas;
      const spreads = await c.client.collection("spreads");
      return spreads.find((s) => s.pageIds.includes(c.handle.pageIds[2]!))!
        .guides;
    });
  await expect.poll(async () => (await guides()).length).toBe(1);
  const [guide] = await guides();
  expect([guide!.orientation, guide!.pageIndex]).toEqual(["vertical", 1]);
  // Whole millimetres of the ruler, whose zero is the left page's edge.
  expect((guide!.position + A4[0]) / MM).toBeCloseTo(250, 1);
  await run(page, "paged.editor.undo");
  await expect.poll(async () => (await guides()).length).toBe(0);
});
