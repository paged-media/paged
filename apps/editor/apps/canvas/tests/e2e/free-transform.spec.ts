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

// Free Transform (editor ADR 295) end to end: the `e` tool on the real
// rail, real pointer drags on the canvas, the committed geometry read back
// from the engine, and one Cmd+Z undoing each drag — move, scale, rotate,
// shear (both axes), free distort and perspective (the live Free Distort
// effect); the Control bar's
// reference grid, modes and numeric shear.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import { cameraScale, screenPoint } from "./harness/viewport";
import { bar, legacyOnly, shell } from "../drivers";
import { Designer } from "../journey/driver/designer";

type Ref = { kind: string; id: string };
type Affine = [number, number, number, number, number, number];

interface Geometry {
  bounds: [number, number, number, number];
  itemTransform: Affine | null;
}

const geometry = (page: Page, ref: Ref): Promise<Geometry> =>
  page.evaluate(async (r) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: { elementGeometry: (ids: unknown[]) => Promise<Geometry[]> };
        };
      }
    ).__canvas;
    const [g] = await c.client.elementGeometry([r]);
    return { bounds: g!.bounds, itemTransform: g!.itemTransform ?? null };
  }, ref);

/** The item's four corners on the page (NW, NE, SE, SW). */
const corners = (g: Geometry): Array<[number, number]> => {
  const [top, left, bottom, right] = g.bounds;
  const t = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const at = (x: number, y: number): [number, number] => [
    t[0] * x + t[2] * y + t[4],
    t[1] * x + t[3] * y + t[5],
  ];
  return [at(left, top), at(right, top), at(right, bottom), at(left, bottom)];
};

/** The four corners of a path's box as its LIVE Free Distort places them
 *  (the head `freeDistort` entry of its object effect stack, or the box
 *  itself), on the page. The path's own anchors do not move. */
const distortedOf = (page: Page, ref: Ref): Promise<Array<[number, number]>> =>
  page.evaluate(async (r) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            pathAnchors: (id: unknown) => Promise<{
              anchors: { anchor: [number, number] }[];
              itemTransform?: Affine | null;
            } | null>;
            elementProperties: (id: unknown) => Promise<{
              entries: { path: string; value: unknown }[];
            } | null>;
          };
        };
      }
    ).__canvas;
    const p = await c.client.pathAnchors(r);
    const t = p?.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const xs = (p?.anchors ?? []).map((a) => a.anchor[0]);
    const ys = (p?.anchors ?? []).map((a) => a.anchor[1]);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    const props = await c.client.elementProperties(r);
    const v = props?.entries.find((e) => e.path === "frameEffectStack")
      ?.value as
      | { value?: { entries?: { kind: string; corners?: number[][] }[] } }
      | undefined;
    const head = v?.value?.entries?.[0];
    const unit =
      head?.kind === "freeDistort" && head.corners
        ? head.corners
        : [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ];
    return unit.map(([u, w]) => {
      const x = x0 + u! * (x1 - x0);
      const y = y0 + w! * (y1 - y0);
      return [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
    }) as Array<[number, number]>;
  }, ref);

async function drag(
  page: Page,
  from: [number, number],
  to: [number, number],
  modifiers: Array<"Shift" | "Alt" | "ControlOrMeta"> = [],
): Promise<void> {
  const a = await screenPoint(page, from[0], from[1]);
  const b = await screenPoint(page, to[0], to[1]);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.waitForTimeout(60);
  await page.mouse.up();
  for (const m of modifiers.reverse()) await page.keyboard.up(m);
}

async function undo(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+z");
}

const near = (a: number, b: number, eps = 1.5) => Math.abs(a - b) <= eps;

async function freeTransformOn(designer: Designer, page: Page, ref: Ref) {
  await designer.selectElement(ref.kind, ref.id);
  await page.keyboard.press("Escape");
  // At the top level Escape clears the selection (editor ADR 1207,
  // decision 6), through the engine. The driver below writes the
  // selection mirror directly, so it waits for that answer first: landing
  // after it, the answer would clear the new selection.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            globalThis as unknown as {
              __canvas: { elementSelection?: unknown[] };
            }
          ).__canvas.elementSelection?.length ?? -1,
      ),
    )
    .toBe(0);
  await designer.selectElement(ref.kind, ref.id);
  await page.locator("body").press("e");
  await expect(
    page.locator(
      '[data-tool-slot="transform"][data-tool="paged.tool.freeTransform"][data-active="true"]',
    ),
  ).toBeVisible();
}

test.describe("Free Transform tool", () => {
  test("AC-FT-1 — move, scale, rotate and shear are one engine gesture each, and one undo step each @feat:editor-tools.free-transform @level:gesture", async ({
    page,
  }) => {
    covers("tool:paged.tool.freeTransform");
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    const id = await designer.drawRectangle({
      x0: 100,
      y0: 100,
      x1: 300,
      y1: 200,
    });
    const ref: Ref = { kind: "rectangle", id };
    await freeTransformOn(designer, page, ref);
    const start = corners(await geometry(page, ref));

    // MOVE — inside the box.
    await drag(page, [180, 150], [220, 170]);
    await expect
      .poll(async () => corners(await geometry(page, ref))[0]![0])
      .toBeGreaterThan(start[0]![0] + 30);
    await undo(page);
    await expect
      .poll(async () =>
        near(corners(await geometry(page, ref))[0]![0], start[0]![0]),
      )
      .toBe(true);

    // SCALE — the SE corner; the NW corner holds.
    await drag(
      page,
      [start[2]![0], start[2]![1]],
      [start[2]![0] + 100, start[2]![1] + 50],
    );
    await expect
      .poll(async () => corners(await geometry(page, ref))[2]![0])
      .toBeGreaterThan(start[2]![0] + 80);
    const scaled = corners(await geometry(page, ref));
    expect(near(scaled[0]![0], start[0]![0])).toBe(true);
    expect(near(scaled[0]![1], start[0]![1])).toBe(true);
    await undo(page);
    await expect
      .poll(async () =>
        near(corners(await geometry(page, ref))[2]![0], start[2]![0]),
      )
      .toBe(true);

    // ROTATE — just outside the NE corner (16 screen px out: past the
    // 6 px handle, inside the 28 px rotate zone), about the editor's
    // reference point (editor ADR 1254; the top left unless one is picked).
    const out = 16 / (await cameraScale(page));
    await drag(
      page,
      [start[1]![0] + out, start[1]![1] - out],
      [start[1]![0] + 60, start[1]![1] + 80],
    );
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[1]) : 0;
      })
      .toBeGreaterThan(0.1);
    await undo(page);
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[1]) : 0;
      })
      .toBeLessThan(1e-3);

    // SHEAR x — Cmd on the top side.
    await drag(page, [200, 100], [240, 100], ["ControlOrMeta"]);
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[2]) : 0;
      })
      .toBeGreaterThan(0.1);
    await undo(page);

    // SHEAR y — Cmd on the right side (the anchor's `shearAxis: "y"`).
    await drag(page, [300, 150], [300, 190], ["ControlOrMeta"]);
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[1]) : 0;
      })
      .toBeGreaterThan(0.1);
    const sheared = (await geometry(page, ref)).itemTransform!;
    expect(Math.abs(sheared[2])).toBeLessThan(1e-3);
    await undo(page);
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[1]) : 0;
      })
      .toBeLessThan(1e-3);
  });

  test("AC-FT-2 — Cmd on a corner distorts a path live, Cmd+Alt+Shift puts it in perspective; one undo step each @feat:editor-tools.free-transform @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    const id = await designer.drawPath([
      [100, 100],
      [300, 100],
      [300, 200],
      [100, 200],
    ]);
    const ref: Ref = { kind: "polygon", id };
    await freeTransformOn(designer, page, ref);
    const before = await distortedOf(page, ref);
    const se = before.reduce((m, p) => (p[0] + p[1] > m[0] + m[1] ? p : m));

    // FREE DISTORT — the SE corner alone moves (the engine's live Free
    // Distort: the path keeps its anchors, the effect moves the corner).
    await drag(
      page,
      [se[0], se[1]],
      [se[0] + 40, se[1] + 30],
      ["ControlOrMeta"],
    );
    await expect
      .poll(async () =>
        (await distortedOf(page, ref)).some(
          (p) => near(p[0], se[0] + 40, 3) && near(p[1], se[1] + 30, 3),
        ),
      )
      .toBe(true);
    const distorted = await distortedOf(page, ref);
    const nw = before.reduce((m, p) => (p[0] + p[1] < m[0] + m[1] ? p : m));
    expect(distorted.some((p) => near(p[0], nw[0]) && near(p[1], nw[1]))).toBe(
      true,
    );
    await undo(page);
    await expect
      .poll(async () =>
        (await distortedOf(page, ref)).some(
          (p) => near(p[0], se[0]) && near(p[1], se[1]),
        ),
      )
      .toBe(true);

    // PERSPECTIVE — the NE corner slides right, the NW corner mirrors it.
    const ne = before.reduce((m, p) => (p[0] - p[1] > m[0] - m[1] ? p : m));
    await drag(
      page,
      [ne[0], ne[1]],
      [ne[0] + 30, ne[1] + 2],
      ["ControlOrMeta", "Alt", "Shift"],
    );
    await expect
      .poll(async () =>
        (await distortedOf(page, ref)).some(
          (p) => near(p[0], nw[0] - 30, 3) && near(p[1], nw[1], 3),
        ),
      )
      .toBe(true);
    await undo(page);
    await expect
      .poll(async () =>
        (await distortedOf(page, ref)).some(
          (p) => near(p[0], nw[0]) && near(p[1], nw[1]),
        ),
      )
      .toBe(true);
  });

  test("AC-FT-3 — the Control bar: reference grid, modes and a numeric shear in one undo step @feat:editor-tools.free-transform @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    const id = await designer.drawRectangle({
      x0: 100,
      y0: 100,
      x1: 300,
      y1: 200,
    });
    const ref: Ref = { kind: "rectangle", id };
    await freeTransformOn(designer, page, ref);
    await legacyOnly(
      test,
      "the cockpit's Free Transform controls",
      async () => {
        const group = page.locator("[data-free-transform-controls]");
        await expect(group).toBeVisible();
        await group.locator('[data-reference="nw"]').click();
        await expect(group.locator('[data-reference="nw"]')).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await group.locator('[data-box-mode="perspective"]').click();
        await expect(
          group.locator('[data-box-mode="perspective"]'),
        ).toHaveAttribute("aria-pressed", "true");
        await group.locator('[data-box-mode="freeTransform"]').click();

        const shear = group.locator('[data-control-field="ft-shear"] input');
        await shear.fill("20");
        await shear.press("Enter");
      },
    );
    if (shell() === "direct") {
      // The same three controls by role: Pivot, Mode and Shear by, whose
      // Enter shows the result and Apply makes it.
      const group = bar.region(page);
      const corner = group.getByRole("radio", {
        name: "Top left",
        exact: true,
      });
      await corner.click();
      await expect(corner).toBeChecked();
      const mode = group.getByRole("combobox", { name: "Mode", exact: true });
      await mode.selectOption({ label: "Perspective" });
      await expect(mode.locator("option:checked")).toHaveText("Perspective");
      await mode.selectOption({ label: "Free Transform" });
      const shear = group.getByRole("spinbutton", { name: /^Slant about/ });
      await shear.fill("20");
      await shear.press("Enter");
      await group.getByRole("button", { name: /Apply$/ }).click();
    }
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? t[2] : 0;
      })
      .toBeCloseTo(Math.tan((20 * Math.PI) / 180), 2);
    // About the NW reference point: the top-left corner did not move.
    const c = corners(await geometry(page, ref));
    expect(near(c[0]![0], 100)).toBe(true);
    expect(near(c[0]![1], 100)).toBe(true);
    await undo(page);
    await expect
      .poll(async () => {
        const t = (await geometry(page, ref)).itemTransform;
        return t ? Math.abs(t[2]) : 0;
      })
      .toBeLessThan(1e-3);
  });
});
