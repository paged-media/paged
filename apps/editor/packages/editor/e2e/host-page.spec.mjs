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

// The built `@paged-media/editor` in a page that is not the editor's
// (PM-0013; editor ADR 294 and 1253, amendments of 2026-12-30): what a shop
// that installs it sees, which no test of the sources can say.

import { expect, test } from "@playwright/test";

/** The host page, once its editor is there (or was refused). */
async function open(page, query = "") {
  const heard = { failed: [], asked: [] };
  page.on("request", (r) => heard.asked.push(new URL(r.url()).pathname));
  page.on("response", (r) => {
    if (r.status() >= 400)
      heard.failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  page.on("pageerror", (e) => heard.failed.push(String(e)));
  await page.goto(query);
  await expect(page.locator("body")).toHaveAttribute("data-ready", /./, {
    timeout: 45_000,
  });
  return heard;
}
const host = (page, read) => page.evaluate(read);
const name = (page) => page.locator('[data-field-input="name"]');

test("an order: filled in, reviewed at the shop's price, sent once and confirmed", async ({
  page,
}) => {
  const heard = await open(page, "?price");
  await name(page).fill("Grace Hopper");
  await name(page).blur();
  await page.locator("[data-form-finish]").click();
  const review = page.locator("[data-checkout-review]");
  await expect(review).toContainText("250 cards, €39.00");
  await expect(review).toContainText("Printed in 3 days.");
  await page.locator("[data-checkout-add]").click();
  const receipt = page.locator("[data-checkout-receipt]");
  await expect(receipt).toContainText("Added to your basket");
  await expect(receipt).toContainText("Reference FW-0412");
  const requests = await host(page, () => globalThis.host.requests);
  expect(requests).toHaveLength(1);
  expect(requests[0].fields.name).toBe("Grace Hopper");
  expect(requests[0].request).toMatchObject({ quoteId: "q-250" });
  expect(requests[0].request.idempotencyKey).toBeTruthy();
  // The shop's site was asked for nothing but the page's own files.
  expect(heard.failed).toEqual([]);
  expect(heard.asked.filter((p) => p.startsWith("/api/"))).toEqual([]);
});

test("while the document is on its way there is nothing to open, to fill in or to submit", async ({
  page,
}) => {
  let release;
  const held = new Promise((r) => (release = r));
  await page.route("**/*.wasm", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("");
  const editor = page.locator("[data-paged-editor]");
  await expect(editor.locator("[data-loading-status]")).toContainText(
    "Opening the document…",
  );
  const submit = editor.locator('[data-region-command="paged.host.submit"]');
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(editor.locator("[data-empty-canvas]")).toHaveCount(0);
  await expect(editor.locator("[data-template-form-empty]")).toHaveCount(0);
  for (const words of ["New document", "Open…", "Sample documents"])
    await expect(editor.getByText(words, { exact: true })).toHaveCount(0);
  release();
  await expect(name(page)).toHaveValue("Ada Lovelace");
  await expect(editor.locator("[data-loading-status]")).toHaveCount(0);
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
});

test("a required field the customer emptied is not ordered with the old name", async ({
  page,
}) => {
  await open(page);
  await name(page).fill("");
  await name(page).blur();
  await expect(page.locator("[data-form-progress-text]")).toHaveText(
    "0 of 1 required fields filled",
  );
  await page.locator("[data-form-finish]").click();
  await expect(page.locator("[data-form-blocked]")).toContainText(
    "Fill in 1 required field first.",
  );
  await expect(page.locator("[data-checkout-review]")).toHaveCount(0);
  expect(await host(page, () => globalThis.host.requests)).toEqual([]);
});

/** What the browser computed for every element of the editor, by its place. */
function look() {
  const root = document.querySelector("[data-paged-editor]");
  const place = (e) => {
    const path = [];
    for (; e && e !== root; e = e.parentElement)
      path.unshift(
        `${e.tagName.toLowerCase()}:${[...e.parentElement.children].indexOf(e)}`,
      );
    return path.join(">");
  };
  // Not what moves while the page is looked at, nor where the page above has
  // pushed it, nor a property's second name.
  const passing =
    /^(-webkit-|animation|transition|perspective|transform-origin|(top|right|bottom|left)$)|inset|block|inline/;
  // Sorted: a page lists the editor's own variables in an order of its own.
  const names = [...getComputedStyle(root)]
    .filter((k) => !passing.test(k))
    .sort();
  const everywhere = new Set(names);
  const elements = {};
  for (const e of [root, ...root.querySelectorAll("*")])
    for (const pseudo of [null, "::before", "::after"]) {
      const style = getComputedStyle(e, pseudo);
      if (pseudo && style.content === "none") continue;
      // One string an element: a full editor has a million of these values.
      const own = [...style]
        .filter((k) => k.startsWith("--") && !everywhere.has(k))
        .sort()
        .map((k) => `${k}: ${style.getPropertyValue(k)}`);
      elements[`${place(e)}${pseudo ?? ""} ${e.getAttribute("class") ?? ""}`] =
        [...names.map((k) => style.getPropertyValue(k)), own.join("; ")].join(
          "\n",
        );
    }
  return { names, elements };
}

for (const preset of ["template-fill", "full"])
  test(`the page's own styles stop at the editor (${preset})`, async ({
    browser,
  }) => {
    // Three editors drawn at once, on CI without a graphics card.
    test.setTimeout(150_000);
    const seen = await Promise.all(
      ["", "shop", "reset"].map(async (styles) => {
        const page = await browser.newPage();
        await open(page, `?preset=${preset}&styles=${styles}`);
        // Out of the way of every hover, and with everything drawn.
        await page.mouse.move(1, 1);
        await page.waitForTimeout(1500);
        const now = await page.evaluate(look);
        await page.close();
        return now;
      }),
    );
    const [bare, ...styled] = seen;
    const places = Object.keys(bare.elements);
    expect(places.length).toBeGreaterThan(150);
    for (const other of styled) {
      expect(Object.keys(other.elements)).toEqual(places);
      expect(other.names).toEqual(bare.names);
      const changed = places
        .filter((at) => bare.elements[at] !== other.elements[at])
        .flatMap((at) => {
          const [was, is] = [bare, other].map((l) =>
            l.elements[at].split("\n"),
          );
          return [...bare.names, "own variables"].flatMap((k, i) =>
            was[i] === is[i] ? [] : [`${at} ${k}: ${was[i]} → ${is[i]}`],
          );
        });
      expect(changed.slice(0, 10)).toEqual([]);
    }
  });

test("the editor's stylesheet leaves the page's elements alone", async ({
  page,
}) => {
  await open(page);
  const changed = await page.evaluate(() => {
    const all = [
      document.documentElement,
      document.body,
      ...document.querySelectorAll("#top, #top *, #foot"),
    ];
    const read = () =>
      all.map((e) => {
        const style = getComputedStyle(e);
        return Object.fromEntries(
          [...style].map((k) => [k, style.getPropertyValue(k)]),
        );
      });
    const sheet = [...document.styleSheets].find(
      (s) => s.ownerNode.tagName === "LINK",
    );
    const on = read();
    sheet.disabled = true;
    const off = read();
    return all.flatMap((e, i) =>
      Object.keys(on[i])
        // The page is as high as the editor makes it.
        .filter(
          (k) => on[i][k] !== off[i][k] && !/size|height|width|origin/.test(k),
        )
        .map((k) => `${e.tagName} ${k}: ${off[i][k]} → ${on[i][k]}`),
    );
  });
  // The page stands still under the editor's own small transitions.
  expect(changed).toEqual(["HTML view-transition-name: root → none"]);
});

test("the editor's files from the shop's own server; German where that has no file for it", async ({
  page,
}) => {
  const heard = await open(page, "?assetBase=/self-hosted/&locale=de");
  await expect(page.locator("[data-form-finish]")).toContainText("Abschließen");
  expect(heard.asked).toContain("/self-hosted/paged_canvas_wasm_bg.wasm");
  expect(heard.failed).toEqual(["404 /self-hosted/locales/de.json"]);
});

test("a page without the isolation headers is told why, and stays empty", async ({
  page,
}) => {
  const heard = await open(page, "http://127.0.0.1:5612/");
  expect(await host(page, () => globalThis.host.error)).toMatchObject({
    code: "notCrossOriginIsolated",
    message: expect.stringContaining("Cross-Origin-Opener-Policy"),
  });
  await expect(page.locator("#stage")).toBeEmpty();
  expect(heard.asked.filter((p) => p.endsWith(".wasm"))).toEqual([]);
});

test("a small box in a long page: the editor stays in it, the page keeps its wheel and its keys", async ({
  page,
}) => {
  await open(page, "?preset=full&size=small");
  const box = await page.locator("#stage").boundingBox();
  const root = await page.locator("[data-paged-editor]").boundingBox();
  expect(root).toEqual(box);
  // What is typed in the shop's own field is the shop's.
  await page.locator("#shop-input").click();
  await page.keyboard.type("vtp");
  await expect(page.locator("#shop-input")).toHaveValue("vtp");
  await page.mouse.move(40, 900);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);
});

test("two editors beside each other; a second one in the same place takes over", async ({
  page,
}) => {
  await open(page);
  const one = page.workers().length;
  await page.evaluate(async () => {
    const second = document.getElementById("second");
    second.hidden = false;
    globalThis.other = await globalThis.host.create(second);
  });
  await expect(page.locator("[data-paged-editor]")).toHaveCount(2);
  // React's StrictMode runs an effect twice, and the first run's editor is
  // not there yet when it is cleaned up.
  const outcome = await page.evaluate(async () => {
    const second = document.getElementById("second");
    const [first, last] = await Promise.allSettled([
      globalThis.host.create(second),
      globalThis.host.create(second),
    ]);
    globalThis.other.dispose();
    globalThis.last = last.value;
    return [first.reason?.code, last.status, second.childElementCount];
  });
  expect(outcome).toEqual(["replaced", "fulfilled", 1]);
  await expect(name(page)).toHaveValue("Ada Lovelace");
  await page.evaluate(() => globalThis.last.dispose());
  await expect(page.locator("[data-paged-editor]")).toHaveCount(1);
  // Nobody's engine runs on unseen.
  await expect.poll(() => page.workers().length).toBe(one);
});
