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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Journey: a worksheet and its display. Only the browser's GPU draws it: with
// none the window says so and the workbook can still be saved; a device that
// goes away comes back with the open entry as it was; and no 2D canvas stands
// in for it, neither on the page nor in the engine's worker.

import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PNG } from "pngjs";

import { parts } from "../../headless/file-parts";
import {
  diskDoes,
  diskGoesOn,
  diskHolds,
  pickNext,
  readFromDisk,
  withDisk,
} from "../driver/disk";
import { Worksheet } from "../driver/worksheet";

/** Run `shim` in the engine's worker before the worker's own code: in the
 *  module of the dev server and in the chunk of a build. */
async function inWorker(context: BrowserContext, shim: string) {
  await context.route(
    /\/src\/worker\/worker\.ts\?worker_file|\/assets\/worker-[^/]*\.js$/,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: `${shim}\n${await response.text()}`,
      });
    },
  );
}

/** The worker's GPU under the test's hand: `lose` destroys the devices, as a
 *  crash of the browser's GPU process does; after `refuse` no adapter is
 *  given until `allow`. */
const GPU_HAND = `{
  const gpu = navigator.gpu;
  const ask = gpu.requestAdapter.bind(gpu);
  const devices = new Set();
  const hand = new BroadcastChannel("gpu-hand");
  let refuses = false;
  gpu.requestAdapter = async (options) => {
    if (refuses) {
      hand.postMessage("refused");
      return null;
    }
    const adapter = await ask(options);
    if (!adapter) return null;
    const make = adapter.requestDevice.bind(adapter);
    adapter.requestDevice = async (wants) => {
      const device = await make(wants);
      devices.add(device);
      return device;
    };
    return adapter;
  };
  hand.onmessage = ({ data }) => {
    if (data === "lose") {
      for (const device of devices) device.destroy();
      devices.clear();
    } else refuses = data === "refuse";
  };
}`;

const hand = (page: Page, what: "lose" | "refuse" | "allow") =>
  page.evaluate((w) => new BroadcastChannel("gpu-hand").postMessage(w), what);

/** How many pixels of the cells are not white: the lines and the values. */
async function inked(sheet: Worksheet): Promise<number> {
  const png = PNG.sync.read(
    await sheet.page.getByTestId("sheet-worksheet-canvas").screenshot(),
  );
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4)
    if (png.data[i]! < 250 || png.data[i + 1]! < 250) n += 1;
  return n;
}

test.describe("journey · the display of a worksheet", () => {
  test("without WebGPU it says so, keeps the workbook and draws nothing else @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "gpu", {
        get: () => undefined,
      });
    });
    await inWorker(
      context,
      `Object.defineProperty(WorkerNavigator.prototype, "gpu", { get: () => undefined });`,
    );
    await withDisk(page);
    await page.goto("/?profile=solo:sheet-next");
    const sheet = new Worksheet(page);
    await expect(sheet.root()).toHaveAttribute(
      "data-worksheet-state",
      "unsupported",
      { timeout: 60_000 },
    );
    const said = page.getByTestId("sheet-no-display");
    await expect(said).toContainText("WebGPU");
    await expect(said.getByRole("button", { name: "Try again" })).toBeFocused();
    const download = page.waitForEvent("download");
    await said.getByRole("button", { name: /copy/i }).first().click();
    const copy = await download;
    expect(copy.suggestedFilename()).toMatch(/\.xlsx$/);
    expect((await readFile(await copy.path())).subarray(0, 2).toString()).toBe(
      "PK",
    );
  });

  test("a lost device comes back with the entry as it was @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    await inWorker(context, GPU_HAND);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3", "=A1*2");
    await page.keyboard.type("12");
    await hand(page, "lose");
    await page.keyboard.type("3");
    await expect(sheet.field()).toHaveValue("123");
    await page.keyboard.press("Enter");
    await expect(sheet.cell("A3")).toHaveText("123");
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "ready");
    await expect.poll(() => inked(sheet)).toBeGreaterThan(1000);
  });

  test("a device lost in the middle of a save changes nothing in the file @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    await inWorker(context, GPU_HAND);
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3", "=A1*2");
    await diskDoes(page, "waits");
    await pickNext(page, "costs.xlsx");
    await sheet.chord("s");
    await diskHolds(page);
    await hand(page, "refuse");
    await hand(page, "lose");
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "lost");
    await diskGoesOn(page);
    await expect(page.locator("[data-save-status]")).toHaveAttribute(
      "data-save-state",
      /^(saved-local|synced)$/,
    );
    const written = parts((await readFromDisk(page, "costs.xlsx"))!)
      .get("xl/worksheets/sheet1.xml")!
      .toString();
    expect(written).toContain("<v>3</v>");
    expect(written).toContain("<v>6</v>");
    await hand(page, "allow");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "ready");
    await expect(sheet.cell("A2")).toHaveText("6");
  });

  test("a device lost for good leaves the workbook and the entry; Try again draws them @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    await inWorker(context, GPU_HAND);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3");
    await page.keyboard.type("=A1*");
    await hand(page, "refuse");
    await hand(page, "lose");
    await page.keyboard.type("2");
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "lost");
    const said = page.getByTestId("sheet-no-display");
    await expect(said).toContainText("lost");
    // Asked for, on the old canvas and on a new one, and refused again.
    await page.evaluate(() => {
      const w = globalThis as unknown as { __refused: number };
      w.__refused = 0;
      new BroadcastChannel("gpu-hand").onmessage = ({ data }) => {
        if (data === "refused") w.__refused += 1;
      };
    });
    await said.getByRole("button", { name: "Try again" }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (globalThis as unknown as { __refused: number }).__refused,
        ),
      )
      .toBeGreaterThan(1);
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "lost");
    await hand(page, "allow");
    await said.getByRole("button", { name: "Try again" }).click();
    await expect(sheet.root()).toHaveAttribute("data-worksheet-state", "ready");
    await expect(sheet.field()).toBeFocused();
    await expect(sheet.field()).toHaveValue("=A1*2");
    await page.keyboard.press("Enter");
    await expect(sheet.cell("A2")).toHaveText("6");
    await expect.poll(() => inked(sheet)).toBeGreaterThan(1000);
  });

  test("no 2D canvas takes part @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    // The chrome measures its labels with one; drawing is what is watched.
    const watch = `{
  const tell = new BroadcastChannel("2d");
  const draws = ["fill", "stroke", "fillRect", "strokeRect", "fillText",
    "strokeText", "drawImage", "putImageData"];
  for (const Made of [globalThis.CanvasRenderingContext2D,
    globalThis.OffscreenCanvasRenderingContext2D])
    for (const name of Made ? draws : []) {
      const draw = Made.prototype[name];
      Made.prototype[name] = function (...args) {
        tell.postMessage(new Error(name).stack);
        return draw.apply(this, args);
      };
    }
}`;
    await context.addInitScript(`{
  globalThis.__twoD = [];
  new BroadcastChannel("2d").onmessage = (e) => globalThis.__twoD.push(e.data);
}
${watch}`);
    await inWorker(context, watch);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3", "=A1*2", "a long entry that leaves its cell");
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 600);
    await sheet.goTo("A1");
    await expect.poll(() => inked(sheet)).toBeGreaterThan(1000);
    expect(
      await page.evaluate(
        () => (globalThis as unknown as { __twoD: string[] }).__twoD,
      ),
    ).toEqual([]);
  });
});
