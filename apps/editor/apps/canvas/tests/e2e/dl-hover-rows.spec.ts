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

// Hover (Direct Layout ch32, DL-S-hover): a row's secondary actions show
// on hover with a restrained wash, and on keyboard focus, without shifting
// the row; without hover (touch) they always show. A layout claim, so it
// runs in a browser: the shared swatch chooser's rows in the Swatches
// panel, whose secondary action is each swatch's definition (↗).

import { expect, test, type Locator } from "@playwright/test";

import { panels } from "../drivers";
import { fitFirstPage, openCanvas, openPanel } from "../fidelity/canvas-driver";
import { fixturePath } from "./harness/fixtures";

/** Where each part of the row is: the row, its name, its secondary. */
async function geometry(row: Locator) {
  const of = async (l: Locator) => {
    const b = await l.boundingBox();
    return b && [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10));
  };
  return {
    row: await of(row),
    name: await of(row.locator("[data-swatch-name]")),
    secondary: await of(row.locator("[data-row-secondary]")),
  };
}

const opacity = (row: Locator) =>
  row
    .locator("[data-row-secondary]")
    .evaluate((el) => getComputedStyle(el).opacity);

const wash = (row: Locator) =>
  row.evaluate((el) => getComputedStyle(el).backgroundColor);

test("DL-S-hover — a swatch row shows its definition action on hover and on keyboard focus, and neither moves the row; without hover the action always shows", async ({
  page,
}) => {
  await openCanvas(page);
  await page.setInputFiles('input[type="file"]', fixturePath("geometry"));
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (globalThis as unknown as { __canvas: { ready: boolean } }).__canvas
              .ready,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  await fitFirstPage(page);
  await openPanel(page, "paged.swatches");
  // The rows of the list view (the panel opens on its chips).
  await panels.choose(page, "paged.swatches", '[data-swatch-menu="list"]');
  const rows = page.locator(
    '[data-swatch-collection="ready"] [data-reveal-row]:has([data-row-secondary] button)',
  );
  await expect(rows.first()).toBeVisible();
  // A row that is neither current nor selected: its own tint is not the
  // wash.
  const row = rows
    .filter({ hasNot: page.locator("[aria-selected=true]") })
    .last();
  await row.scrollIntoViewIfNeeded();

  // At rest: the action is laid out but not shown.
  await page.mouse.move(1, 1);
  await expect.poll(() => opacity(row)).toBe("0");
  const rest = await geometry(row);
  const restWash = await wash(row);
  expect(rest.secondary![2]).toBeGreaterThan(0);

  // Hover: shown, a wash, nothing moved.
  await row.hover();
  await expect.poll(() => opacity(row)).toBe("1");
  expect(await geometry(row)).toEqual(rest);
  expect(await wash(row)).not.toBe(restWash);

  // Keyboard focus, the pointer away: shown again, nothing moved.
  await page.mouse.move(1, 1);
  await expect.poll(() => opacity(row)).toBe("0");
  await row.focus();
  await expect.poll(() => opacity(row)).toBe("1");
  expect(await geometry(row)).toEqual(rest);

  // Without hover (a touch screen) the actions always show: the rule the
  // page's styles carry.
  const touchRule = await page.evaluate(() =>
    [...document.styleSheets].some((sheet) => {
      try {
        return [...sheet.cssRules].some(
          (r) =>
            r instanceof CSSMediaRule &&
            r.conditionText.replace(/\s/g, "") === "(hover:none)" &&
            [...r.cssRules].some(
              (inner) =>
                inner instanceof CSSStyleRule &&
                inner.selectorText.includes("[data-row-secondary]") &&
                inner.style.opacity === "1",
            ),
        );
      } catch {
        return false;
      }
    }),
  );
  expect(touchRule).toBe(true);
});
