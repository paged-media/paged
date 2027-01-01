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

// The panels' browser-only behaviour, one flow each: what the component
// lane (test/panels, happy-dom) cannot see because it has no layout, no
// pointer capture and no canvas. Documents are built in code (the test
// kit's gesture fixture); the private corpus is never read.
//
//   · Color Wheel: a pointer drag on the wheel changes the colour, and Add
//     to Swatches lands the palette as ONE undo step.
//   · Gradients: dragging a stop on the ramp moves it (the location the
//     engine stores follows the pointer).
//   · Layers: a real HTML5 drag-and-drop reorders the layers.
//   · Properties and the canvas: a click on a frame on the canvas routes
//     Properties to it, and a stroke weight typed there lands in the model.

import { expect, test, type Page } from "@playwright/test";
import {
  browserGestures,
  covers,
  GESTURE_TARGETS,
  type BrowserPage,
} from "@paged-media/test-kit";

import { openCanvas, openPanel } from "../fidelity/canvas-driver";
import { loadGestureFixture } from "./harness/gesture-kit";
import { mutate } from "./harness/ui";

interface CanvasGlobal {
  __canvas: {
    client: {
      collection: (name: string) => Promise<Array<Record<string, unknown>>>;
      undo: () => Promise<unknown>;
      send: (
        m: unknown,
      ) => Promise<{ kind: string; payload: { value: unknown } }>;
    };
  };
}

const collection = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      (globalThis as unknown as CanvasGlobal).__canvas.client.collection(n),
    name,
  );

const read = (page: Page, address: string, path: string) =>
  page.evaluate(
    async ([a, p]) =>
      (
        await (globalThis as unknown as CanvasGlobal).__canvas.client.send({
          kind: "requestGet",
          payload: { address: a, path: p },
        })
      ).payload.value,
    [address, path] as const,
  );

test.beforeEach(async ({ page }) => {
  await openCanvas(page);
  await loadGestureFixture(page, "targets");
});

test("Color ▸ Harmony: hovering a point previews it, and Save harmony is one undo step", async ({
  page,
}) => {
  covers("panel:paged.color");
  await openPanel(page, "paged.color");
  await page.locator('[data-color-picker-tab-button="harmony"]').click();
  const harmony = page.locator('[data-harmony-tab="ready"]');
  await expect(harmony).toBeVisible();
  await harmony.locator("[data-harmony-base]").fill("#E43420");
  await harmony.locator("[data-harmony-base]").press("Enter");
  const point = harmony.locator('[data-harmony-point="2"]');
  const hex = (await point.getAttribute("data-harmony-hex"))!;
  await point.hover();
  await expect(harmony.locator("[data-harmony-preview]")).toHaveAttribute(
    "data-harmony-preview",
    hex,
  );

  const swatchesBefore = (await collection(page, "swatches")).length;
  const groupsBefore = (await collection(page, "colorGroups")).length;
  await harmony.locator('[data-action="harmony-save"]').click();
  await harmony.locator("[data-harmony-save-name]").fill("Browser triad");
  await harmony.locator("[data-harmony-save-name]").press("Enter");
  await expect(harmony.locator("[data-harmony-status]")).toContainText(
    "Saved Browser triad",
  );
  await expect
    .poll(async () => (await collection(page, "colorGroups")).length)
    .toBe(groupsBefore + 1);
  await page.evaluate(() =>
    (globalThis as unknown as CanvasGlobal).__canvas.client.undo(),
  );
  await expect
    .poll(async () => (await collection(page, "colorGroups")).length)
    .toBe(groupsBefore);
  await expect
    .poll(async () => (await collection(page, "swatches")).length)
    .toBe(swatchesBefore);
});

test("Color ▸ Gradients ▸ Edit gradient…: dragging a stop along the ramp moves it in the draft, and Update gradient writes it", async ({
  page,
}) => {
  covers("panel:paged.color");
  await mutate(page, {
    op: "createGradient",
    args: {
      spec: {
        name: "Ramp",
        kind: "Linear",
        stops: [
          { stopColor: "Color/Black", locationPct: 0 },
          { stopColor: "Color/Gray", locationPct: 100 },
        ],
      },
    },
  });
  const gradient = (await collection(page, "gradients")).find(
    (g) => g.name === "Ramp",
  )!;
  await openPanel(page, "paged.color");
  await page.locator('[data-color-picker-tab-button="gradients"]').click();
  // The only gradient is the one Edit gradient… opens.
  await page.locator('[data-action="edit-gradient"]').click();
  const ramp = page.locator(
    `[data-gradient-definition="${String(gradient.selfId)}"] [data-gradient-ramp="ready"]`,
  );
  await expect(ramp).toBeVisible();
  const stop = ramp.locator('[data-ramp-stop="1"]');
  // The panel scrolls in a dock that is shorter than it.
  await stop.scrollIntoViewIfNeeded();
  const track = (await ramp.boundingBox())!;
  const knob = (await stop.boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.5, knob.y + knob.height / 2, {
    steps: 10,
  });
  await page.mouse.up();
  // A draft: the shared definition is unchanged until Update gradient.
  await expect(page.locator('[data-gradient-draft="dirty"]')).toBeVisible();
  await page.locator('[data-action="gradient-update"]').click();
  await expect
    .poll(async () => {
      const detail = await page.evaluate(
        (id) =>
          (
            globalThis as unknown as {
              __canvas: {
                client: {
                  gradientDetail: (id: string) => Promise<{
                    stops: Array<{ locationPct: number }>;
                  } | null>;
                };
              };
            }
          ).__canvas.client.gradientDetail(id),
        String(gradient.selfId),
      );
      return Math.round(detail?.stops[1]?.locationPct ?? 100);
    })
    .toBeLessThan(80);
});

async function twoLayers(page: Page): Promise<string[]> {
  await mutate(page, { op: "layerInsert", args: { position: 0, name: "Top" } });
  await mutate(page, {
    op: "layerInsert",
    args: { position: 1, name: "Bottom" },
  });
  await openPanel(page, "paged.layers");
  return (await collection(page, "layers")).map((l) => String(l.selfId));
}

const layerRow = (page: Page, id: string) =>
  page.locator(`[data-panel-host="paged.layers"] [data-list-row="${id}"]`);

test("Layers: dragging a layer row onto another reorders the layers", async ({
  page,
}) => {
  covers("panel:paged.layers", "command:paged.layers.reorder");
  const before = await twoLayers(page);
  expect(before).toHaveLength(2);
  await layerRow(page, before[0]).dragTo(layerRow(page, before[1]));
  await expect
    .poll(async () =>
      (await collection(page, "layers")).map((l) => String(l.selfId)),
    )
    .toEqual([before[1], before[0]]);
});

const layerAction = (page: Page, id: string, command: string) =>
  page.locator(
    `[data-layer-tree-row="layer:${id}"] [data-list-action="${command}"]`,
  );

/** A layer row's menu item (Printable, Move selection here, Delete
 *  layer…): the row menu opened from the row's ⋯ button. */
const layerMenuItem = async (page: Page, id: string, item: string) => {
  // The button comes with the pointer.
  await layerRow(page, id).hover();
  await layerRow(page, id).locator("[data-row-menu-button]").click();
  return page.locator(`[data-row-menu] [data-row-menu-item="${item}"]`);
};

interface LayerRow {
  selfId: string;
  name: string | null;
  visible: boolean;
  locked: boolean;
  printable: boolean;
}

const layerById = async (page: Page, id: string) =>
  ((await collection(page, "layers")) as unknown as LayerRow[]).find(
    (l) => String(l.selfId) === id,
  ) ?? null;

const undo = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as CanvasGlobal).__canvas.client.undo(),
  );

test("Layers: New layer, then each row action changes the model, and one undo takes each back", async ({
  page,
}) => {
  covers(
    "panel:paged.layers",
    "command:paged.layers.add",
    "command:paged.layers.toggleVisible",
    "command:paged.layers.toggleLocked",
    "command:paged.layers.togglePrintable",
    "command:paged.layers.rename",
    "command:paged.layers.remove",
  );
  await openPanel(page, "paged.layers");
  const before = (await collection(page, "layers")).map((l) =>
    String(l.selfId),
  );
  await page
    .locator('[data-panel-host="paged.layers"] [data-action="add-layer"]')
    .click();
  await expect
    .poll(async () => (await collection(page, "layers")).length)
    .toBe(before.length + 1);
  const id = (await collection(page, "layers"))
    .map((l) => String(l.selfId))
    .find((x) => !before.includes(x))!;
  expect((await layerById(page, id))?.name).toBe("Layer");
  await expect(layerRow(page, id)).toBeVisible();

  // The three toggles (Printable in the row menu): one click flips the
  // flag, one undo restores it.
  for (const [command, flag] of [
    ["paged.layers.toggleVisible", "visible"],
    ["paged.layers.toggleLocked", "locked"],
    ["printable", "printable"],
  ] as const) {
    const was = (await layerById(page, id))![flag];
    if (command === "printable")
      await (await layerMenuItem(page, id, "printable")).click();
    else await layerAction(page, id, command).click();
    await expect
      .poll(async () => (await layerById(page, id))?.[flag])
      .toBe(!was);
    await undo(page);
    await expect
      .poll(async () => (await layerById(page, id))?.[flag])
      .toBe(was);
  }

  // Rename: double-click the name, type, Enter.
  await layerRow(page, id).locator("[data-list-row-select]").dblclick();
  const input = layerRow(page, id).locator("[data-list-rename]");
  await expect(input).toHaveValue("Layer");
  await input.fill("Renamed");
  await input.press("Enter");
  await expect
    .poll(async () => (await layerById(page, id))?.name)
    .toBe("Renamed");
  await expect(layerRow(page, id)).toContainText("Renamed");
  await undo(page);
  await expect
    .poll(async () => (await layerById(page, id))?.name)
    .toBe("Layer");

  // Delete (an empty layer: nothing to ask): the layer and its row go;
  // one undo brings both back.
  await (await layerMenuItem(page, id, "delete")).click();
  await expect.poll(() => layerById(page, id)).toBeNull();
  await expect(layerRow(page, id)).toHaveCount(0);
  await undo(page);
  await expect
    .poll(async () => (await layerById(page, id))?.name)
    .toBe("Layer");
  await expect(layerRow(page, id)).toBeVisible();
});

test("Layers: Move selection here puts the frame clicked on the canvas on the layer", async ({
  page,
}) => {
  covers("panel:paged.layers", "command:paged.layers.assignSelection");
  const [destination] = await twoLayers(page);
  const frame = `rectangle:${GESTURE_TARGETS.frame.id.id}`;
  const itemLayer = async () =>
    ((await read(page, frame, "itemLayer")) as { value?: unknown } | null)
      ?.value ?? null;
  const was = await itemLayer();
  // Nothing selected: nothing to move.
  const idle = await layerMenuItem(page, destination, "assign");
  await expect(idle).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  const g = browserGestures(page as unknown as BrowserPage);
  const [x, y] = GESTURE_TARGETS.frame.at;
  await g.tool("paged.tool.select").click([x, y]);
  const move = await layerMenuItem(page, destination, "assign");
  await expect(move).not.toHaveAttribute("aria-disabled", "true");
  await move.click();
  await expect.poll(itemLayer).toBe(destination);
  await undo(page);
  await expect.poll(itemLayer).toBe(was);
});

// Finding PN-358 (fixed): at the right dock's default width (1280 × 720
// window) each layer row's four toggles are glyph buttons (named by their
// label), so the name column keeps its width.
test("PN-358: at the dock's default width every layer row shows its name", async ({
  page,
}) => {
  covers("panel:paged.layers");
  const ids = await twoLayers(page);
  for (const id of ids) {
    const name = layerRow(page, id).locator("[data-list-row-select]");
    const box = await name.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(40);
  }
});

test("Properties follows a click on the canvas, and its stroke weight writes the clicked frame", async ({
  page,
}) => {
  covers("panel:paged.properties");
  await openPanel(page, "paged.properties");
  const props = page.locator("[data-properties-panel]");
  await expect(props).toHaveAttribute("data-inspector-kind", "none");
  const g = browserGestures(page as unknown as BrowserPage);
  const [x, y] = GESTURE_TARGETS.frame.at;
  await g.tool("paged.tool.select").click([x, y]);
  await expect(props).toHaveAttribute("data-inspector-kind", "frame");
  await expect(page.locator("[data-selection-label]")).toHaveText(
    "Frame · 1 frame",
  );
  const weight = props
    .locator('[data-property-field="frameStrokeWeight"] input')
    .first();
  await weight.click();
  await weight.fill("6");
  await weight.press("Enter");
  await expect
    .poll(() =>
      read(
        page,
        `rectangle:${GESTURE_TARGETS.frame.id.id}`,
        "frameStrokeWeight",
      ),
    )
    .toEqual({ type: "length", value: 6 });
});
