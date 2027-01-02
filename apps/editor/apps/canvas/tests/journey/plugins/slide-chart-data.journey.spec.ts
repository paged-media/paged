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

// A deck's chart is live (slide ADR 715): double-click a chart and its
// data sheet opens over it (the chart context's frame surface around
// paged.sheet's grid, reached through the workbook door: extensions ADR
// 1102, slide ADR 724 amendment 1); a value typed into a cell and Done
// redraws the chart on the slide, and the exported .pptx carries the new
// value in the chart part and its workbook. The full editor: the slide
// profile alone loads no workbook editor.

import { expect, test, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

import { readZipText } from "../../e2e/harness/read-zip";
import { Designer } from "../driver/designer";

const CHARTS_FIXTURE = pathResolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../../../modules/slide/slide-conformance/fixtures/charts.pptx",
);
const PPTX_EXPORTER = "media.paged.slide.exporter.pptx";

type Node = {
  kind: string;
  id?: { kind: string; id: string } | null;
  children?: Node[];
};
type Canvas = {
  __canvas: {
    handle?: { pageCount: number } | null;
    client: {
      sceneTree(): Promise<Node[]>;
      camera: { read: () => { scale: number; tx: number; ty: number } };
      elementGeometry: (ids: unknown[]) => Promise<
        Array<{
          bounds: [number, number, number, number];
          itemTransform?: number[] | null;
        }>
      >;
    };
    registries: {
      importers?: {
        resolve: (n: string) => {
          import: (a: { name: string; bytes: Uint8Array }) => Promise<void>;
        } | null;
      };
      exporters?: {
        list: () => {
          id: string;
          export: () => Promise<{ bytes: Uint8Array } | null>;
        }[];
      };
    };
  };
};

const pageCount = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Canvas).__canvas.handle?.pageCount ?? 0,
  );

/** The screen centre of the tallest bar of the first page's chart, and
 *  the chart group's members' bounds (what a redraw changes). */
async function chartOnScreen(page: Page) {
  return page.evaluate(async () => {
    const c = (globalThis as unknown as Canvas).__canvas;
    const roots = await c.client.sceneTree();
    const find = (n: Node): Node | null => {
      if (n.kind.toLowerCase() === "group" && (n.children?.length ?? 0) > 10)
        return n;
      for (const ch of n.children ?? []) {
        const f = find(ch);
        if (f) return f;
      }
      return null;
    };
    const group = find(roots[0]!);
    if (!group) return null;
    const members = (group.children ?? []).filter((m) => m.id);
    const geom = await c.client.elementGeometry(members.map((m) => m.id));
    if (geom.length === 0) return null;
    let best = 0;
    for (let i = 1; i < geom.length; i++) {
      const h = (g: (typeof geom)[number]) =>
        members[geom.indexOf(g)]!.kind.toLowerCase() === "polygon"
          ? g.bounds[2] - g.bounds[0]
          : 0;
      if (
        h(geom[i]!) > h(geom[best]!) &&
        geom[i]!.bounds[3] - geom[i]!.bounds[1] < 60
      )
        best = i;
    }
    const [top, left, bottom, right] = geom[best]!.bounds;
    const [a, b, cc, d, tx, ty] = geom[best]!.itemTransform ?? [
      1, 0, 0, 1, 0, 0,
    ];
    const mx = (left + right) / 2;
    const my = (top + bottom) / 2;
    let canvas: HTMLCanvasElement | null = null;
    let area = 0;
    for (const cv of Array.from(document.querySelectorAll("canvas"))) {
      const r = cv.getBoundingClientRect();
      if (r.width * r.height > area) {
        area = r.width * r.height;
        canvas = cv;
      }
    }
    const wrap = (canvas?.parentElement ?? canvas)!.getBoundingClientRect();
    const cam = c.client.camera.read();
    return {
      x: wrap.left + (a! * mx + cc! * my + tx!) * cam.scale + cam.tx,
      y: wrap.top + (b! * mx + d! * my + ty!) * cam.scale + cam.ty,
      bounds: JSON.stringify(geom.map((g) => g.bounds.map(Math.round))),
    };
  });
}

test.describe("paged.slide: live chart data", () => {
  test("double-click a chart, edit a cell, Done: the chart redraws and the export carries it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designer = new Designer(page);
    await designer.open();
    // The full editor boots with no document (the slide profile opened a
    // blank deck, which is what a wait for one page measured until
    // 0e64bf4ce left that profile): ready is paged.slide's importer.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              !!(
                globalThis as unknown as Canvas
              ).__canvas.registries.importers?.resolve("charts.pptx"),
          ),
        { timeout: 25_000 },
      )
      .toBe(true);
    const bytes = [...readFileSync(CHARTS_FIXTURE)];
    await page.evaluate(async (bytes) => {
      const reg = (globalThis as unknown as Canvas).__canvas.registries
        .importers;
      await reg!
        .resolve("charts.pptx")!
        .import({ name: "charts.pptx", bytes: new Uint8Array(bytes) });
    }, bytes);
    await expect.poll(() => pageCount(page), { timeout: 20_000 }).toBe(5);
    await page.waitForTimeout(800);

    const before = await chartOnScreen(page);
    expect(before, "the first slide's chart is on screen").not.toBeNull();
    // The first double-click enters the chart's group, the second its data.
    await page.mouse.dblclick(before!.x, before!.y);
    await page.waitForTimeout(400);
    await page.mouse.dblclick(before!.x, before!.y);
    const surface = page.locator("[data-slide-chart-surface]");
    await expect(surface).toBeVisible({ timeout: 10_000 });
    const grid = surface.locator("[data-grid-cells]");
    await expect(grid).toBeVisible({ timeout: 10_000 });
    await expect(grid.getByRole("gridcell", { name: "North" })).toHaveCount(1);

    // The lines are drawn where the presses and the tints expect the cells.
    const edges = (await grid.getAttribute("data-grid-edges"))!;
    const [, b] = edges.split(";")[0]!.split(",").map(Number);
    await expect
      .poll(async () => {
        const at = (await grid.boundingBox())!;
        const clip = { x: at.x, y: at.y + 150, width: 2 * b!, height: 9 };
        const png = PNG.sync.read(await page.screenshot({ clip }));
        const k = png.width / clip.width;
        const mid = 4 * Math.round(k) * png.width;
        const lines: number[] = [];
        for (let x = 4; x < png.width - 4; x += 1)
          if (png.data[(mid + x) * 4]! < 235) lines.push(Math.round(x / k));
        return lines.length > 0 && lines.every((x) => Math.abs(x - b!) < 2);
      })
      .toBe(true);

    // B3: two rows under the first series name (the leftmost red tint, B1).
    const b3 = await surface.evaluate((root) => {
      const cells = root.querySelector<HTMLElement>("[data-grid-cells]")!;
      const names = Array.from(
        root.querySelectorAll("[data-grid-ranges] rect"),
      ).filter((r) => r.getAttribute("fill")!.startsWith("rgba(220"));
      const n = (r: Element, a: string) => Number(r.getAttribute(a));
      const b1 = names.sort((a, b) => n(a, "x") - n(b, "x"))[0]!;
      const box = cells.getBoundingClientRect();
      const k = box.width / cells.offsetWidth;
      return {
        x: box.left + (n(b1, "x") + n(b1, "width") / 2) * k,
        y: box.top + (n(b1, "y") + n(b1, "height") * 2.5) * k,
      };
    });
    await page.mouse.dblclick(b3.x, b3.y);
    const editor = surface.locator("[data-grid-editor]");
    await expect(editor).toBeVisible();
    await editor.fill("9.25");
    await editor.press("Enter");
    await expect(grid.getByRole("gridcell", { name: "9.25" })).toHaveCount(1);
    if (process.env.PAGED_SHOT)
      await page.screenshot({ path: process.env.PAGED_SHOT });
    await surface.locator("[data-slide-chart-done]").click();
    await expect(surface).toHaveCount(0, { timeout: 10_000 });

    // The chart on the slide is drawn anew from the data.
    await expect
      .poll(
        // Between two reads the old items may be gone and the new ones not
        // there yet: that is not a new drawing.
        async () => (await chartOnScreen(page))?.bounds ?? before!.bounds,
        { timeout: 15_000 },
      )
      .not.toBe(before!.bounds);

    const out = await page.evaluate(async (id) => {
      const ex = (globalThis as unknown as Canvas).__canvas.registries
        .exporters!.list()
        .find((e) => e.id === id);
      const r = ex ? await ex.export() : null;
      return r ? Array.from(r.bytes) : null;
    }, PPTX_EXPORTER);
    expect(out).not.toBeNull();
    const chart = readZipText(Buffer.from(out!), "ppt/charts/chart1.xml");
    expect(chart).toContain("<c:v>9.25</c:v>");
  });
});
