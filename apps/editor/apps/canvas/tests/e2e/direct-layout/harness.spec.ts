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

// The Direct Layout harness, proved on the shell of today (plan W0.4): the
// reference documents open, and each driver drives the cockpit once by
// role and name. It claims no DL id: it shows the harness works, not that
// a study is done. The same calls are to pass on the Direct Layout shell
// once it mounts (plan W0.5); a part that moves there changes its driver,
// not this spec.

import { expect, test } from "@playwright/test";

import { browserGestures, type BrowserPage } from "@paged-media/test-kit";

import {
  bar,
  dialogs,
  docks,
  documents,
  editorScope,
  legacyOnly,
  matrix,
  menus,
  panels,
  rail,
  shell,
} from "../../drivers";
import { openCanvas } from "../../fidelity/canvas-driver";

const { FIELDWORK, COVER_STUDIES } = documents;

test.describe("Direct Layout harness", () => {
  test("Fieldwork · Issue 04 opens, and each driver drives the shell", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openCanvas(page);

    await test.step("documents: File ▸ Open… opens the reference issue", async () => {
      await documents.open(page, FIELDWORK);
    });

    await test.step("menus: an item is revealed with its key column, then closed", async () => {
      // File ▸ Save names where it saves (the brief's 08.01): the first
      // save of an imported issue asks where its .paged goes.
      const save = await menus.reveal(page, ["File", "Save as .paged…"]);
      await expect(save).toBeVisible();
      await menus.close(page);
      await expect(page.getByRole("menu")).toHaveCount(0);
    });

    await test.step("panels: Window ▸ Color ▸ Swatches opens the Swatches panel", async () => {
      expect(await panels.route(page, "Swatches")).toEqual([
        "Window",
        "Color",
        "Swatches",
      ]);
      await panels.open(page, "Swatches");
      expect(await panels.isOpen(page, "Swatches")).toBe(true);
    });

    await test.step("docks: the panel sits in the right dock's group", async () => {
      expect(await docks.sideOf(page, "Swatches")).toBe("right");
      const group = await docks.groupOf(page, "Swatches");
      expect(group).not.toBeNull();
      expect(await docks.tabs(page, group!)).toContain("Swatches");
      const sides = (await docks.list(page)).map((n) => docks.side(page, n));
      expect(sides).toEqual(expect.arrayContaining(["left", "right"]));
    });

    await test.step("rail: a tool is taken in hand and given back", async () => {
      await rail.select(page, "Hand");
      expect(await rail.active(page)).toBe("Hand");
      await rail.select(page, "Selection");
      expect(await rail.active(page)).toBe("Selection");
    });

    await test.step("bar: the headline on p6 is the target, its width a field", async () => {
      // Nothing selected: no target, or the document itself.
      expect([null, "Document"]).toContain(await bar.target(page));
      const [x, y, w, h] = FIELDWORK.headline.box;
      await browserGestures(page as unknown as BrowserPage)
        .click({
          page: FIELDWORK.headline.page - 1,
          at: [x + w / 3, y + h / 3],
        })
        .settle();
      // The object goes by its own name; the cockpit's bar says its kind.
      if (shell() === "direct")
        await expect.poll(() => bar.target(page)).toBe("Headline");
      await legacyOnly(test, "the bar names a target by its kind", () =>
        expect.poll(() => bar.target(page)).toBe("Text frame"),
      );
      const width = Number.parseFloat(await bar.read(page, "Width"));
      expect(width).toBeGreaterThan(0);
    });

    await test.step("dialogs: File ▸ Export PDF… opens, Cancel closes it", async () => {
      await menus.run(page, ["File", "Export PDF…"]);
      await dialogs.expectOpen(page, "Export PDF");
      await dialogs.answer(page, "Export PDF", "Cancel");
      await dialogs.expectClosed(page, "Export PDF");
    });
  });

  test("Cover studies opens as a second document", async ({ page }) => {
    test.setTimeout(180_000);
    await openCanvas(page);
    await documents.open(page, COVER_STUDIES);
    await expect(
      bar.region(page).getByText(`1 / ${COVER_STUDIES.pageCount}`),
    ).toBeVisible();
  });

  test.describe("in German", () => {
    test.use(matrix.locale("de-AT"));

    test("the drivers find the chrome by its German names", async ({
      page,
    }) => {
      await openCanvas(page);
      const de = editorScope(page, { locale: "de-AT" });
      await expect(menus.bar(de)).toBeVisible();
      await expect(rail.toolbar(de)).toBeVisible();
      await expect(bar.region(de)).toBeVisible();
      await expect(docks.onSide(de, "left")).toBeVisible();
    });
  });
});

// The matrix helpers set what they say, read back in a bare page.
test.describe("Direct Layout matrix", () => {
  const probe = (page: import("@playwright/test").Page) =>
    page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      language: navigator.language,
      coarse: matchMedia("(pointer: coarse)").matches,
      forced: matchMedia("(forced-colors: active)").matches,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    }));

  test.describe("200 % browser zoom", () => {
    test.use(matrix.browserZoom(200));
    test("halves the CSS viewport and doubles the pixel ratio", async ({
      page,
    }) => {
      await page.goto("about:blank");
      expect(await probe(page)).toMatchObject({
        width: 720,
        height: 450,
        dpr: 2,
      });
    });
  });

  test.describe("short split window, right to left, coarse pointer", () => {
    test.use(
      matrix.compose(
        matrix.viewport("split"),
        matrix.locale("rtl"),
        matrix.coarsePointer,
      ),
    );
    test("compose joins the cells", async ({ page }) => {
      await page.goto("about:blank");
      expect(await probe(page)).toMatchObject({
        width: 1280,
        height: 560,
        language: "ar-EG",
        coarse: true,
      });
    });
  });

  test.describe("forced colours and reduced motion", () => {
    test.use(matrix.compose(matrix.forcedColors, matrix.reducedMotion));
    test("both media features match", async ({ page }) => {
      await page.goto("about:blank");
      expect(await probe(page)).toMatchObject({ forced: true, reduced: true });
    });
  });

  test("the boot query names the restricted host and a URL locale", () => {
    expect(matrix.bootSearch({ profile: "restricted", locale: "tall" })).toBe(
      "?profile=template-fill&locale=th-TH",
    );
    expect(matrix.bootSearch()).toBe("");
    expect(matrix.MATRIX.map((cell) => cell.id)).toEqual(
      expect.arrayContaining([
        "viewport split",
        "zoom 125%",
        "locale ar-EG",
        "coarse pointer",
        "restricted host",
      ]),
    );
  });
});
