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

// How fast the worksheet answers: 95 of 100 keystrokes are drawn within 50
// ms, and 95 of 100 frames of a scroll come within 20 ms of the one before.
// The numbers are a real graphics device's, so the test runs where one is
// promised (PAGED_MEASURE_SPEED=1) and is unavailable elsewhere.

import { expect, test, type Page } from "@playwright/test";

import { withDisk, writeToDisk, pickNext } from "../driver/disk";
import { Worksheet } from "../driver/worksheet";

const measured = process.env.PAGED_MEASURE_SPEED === "1";

interface Timed {
  __shown: number[];
  __keys: number[];
}

/** Note when each frame of the worksheet was handed to the display, and when
 *  each key went down. */
const withClock = (page: Page) =>
  page.addInitScript(() => {
    const w = globalThis as unknown as Timed;
    w.__shown = [];
    w.__keys = [];
    const Channel = globalThis.MessageChannel;
    globalThis.MessageChannel = class extends Channel {
      constructor() {
        super();
        this.port1.addEventListener("message", ({ data }) => {
          if (data?.kind === "shown" && data.ok)
            w.__shown.push(performance.now());
        });
      }
    };
    addEventListener("keydown", (e) => w.__keys.push(e.timeStamp), true);
  });

const p95 = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)]!;

/** A CSV of `rows` by `cols` numbers, large enough to scroll through. */
const numbers = (rows: number, cols: number): Uint8Array =>
  new TextEncoder().encode(
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => (r * 7 + c * 13) % 997).join(","),
    ).join("\n"),
  );

test.describe("journey · how fast a worksheet answers", () => {
  test.skip(!measured, "unavailable: PAGED_MEASURE_SPEED=1 promises a GPU");

  test("keys and scrolling keep up with the hand @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    await withDisk(page);
    await withClock(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await writeToDisk(page, "numbers.csv", numbers(20_000, 20));
    await pickNext(page, "numbers.csv");
    await sheet.chord("o");
    await expect(sheet.cell("B2")).toHaveText(/20/);

    // Keys, at a fast typist's pace.
    await sheet.goTo("C5");
    await page.evaluate(() => {
      const w = globalThis as unknown as Timed;
      w.__shown.length = w.__keys.length = 0;
    });
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.type("1234567", { delay: 60 });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(60);
    }
    const lag = await page.evaluate(() => {
      const w = globalThis as unknown as Timed;
      return w.__keys.map((k) => (w.__shown.find((s) => s >= k) ?? 1e9) - k);
    });
    const typing = p95(lag);

    // A scroll of three seconds, a wheel event a frame. How many frames the
    // browser itself had says whether a slow number is the machine's.
    const { gaps, offered } = await page.evaluate(async () => {
      const w = globalThis as unknown as Timed;
      const area = document.querySelector(
        '[data-testid="sheet-frame-surface"]',
      )!;
      const box = area.getBoundingClientRect();
      const frame = () => new Promise<number>(requestAnimationFrame);
      await frame();
      w.__shown.length = 0;
      const end = performance.now() + 3_000;
      let offered = 0;
      while ((await frame()) < end) {
        offered += 1;
        area.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: 37,
            deltaX: 5,
            clientX: box.x + 300,
            clientY: box.y + 200,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
      const gaps = w.__shown.slice(1).map((s, i) => s - w.__shown[i]!);
      return { gaps, offered };
    });
    const scrolling = p95(gaps);
    const said = `keys p95 ${typing.toFixed(1)} ms of ${lag.length}, scroll frames p95 ${scrolling.toFixed(1)} ms of ${gaps.length}, the browser had ${offered}`;
    console.log(said);
    test.info().annotations.push({ type: "speed", description: said });
    expect(typing).toBeLessThanOrEqual(50);
    expect(gaps.length).toBeGreaterThan(120);
    expect(scrolling).toBeLessThanOrEqual(20);
  });
});
