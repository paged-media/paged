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

// The brief's evaluation matrix (§06, "Evaluate with designers") on the
// Direct Layout shell: window sizes, browser zoom, languages, themes,
// forced colours, reduced motion and a coarse pointer, with the reference
// issue open and its headline selected, so that the bar holds a real
// target. Cells are joined where they do not hide one another, so that
// nine starts cover the matrix. In each, the audit (audit.ts) finds no
// control out of reach, covered or without a name, no words cut without a
// way to read them, and no boundary under 3:1, and axe finds no WCAG 2.2
// AA violation; in three of them Tab goes round every region without losing
// the focus.
//
// The bar is the opening's while the issue composes, so the pointer
// targets are audited once more with the document open and the headline's
// own bar drawn, for a fine and a coarse pointer in the three windows the
// chrome is designed for.

import { expect, test, type Page } from "@playwright/test";

import {
  browserGestures,
  buildFixtureIdml,
  rect,
  type BrowserPage,
} from "@paged-media/test-kit";

import { documents, matrix } from "../../../drivers";
import * as documentTabs from "../../../drivers/document-tabs";
import { loadViaFileInput, openCanvas } from "../../../fidelity/canvas-driver";
import { audit, axe, unexpected } from "./audit";

const { FIELDWORK } = documents;
const { browserZoom, compose, locale, viewport } = matrix;

interface Cell {
  name: string;
  options: matrix.ContextOptions;
  /** Forced colours: the system's palette, not the theme's, is on show. */
  forced?: boolean;
  /** Tab goes the whole round here (a round is some hundred presses). */
  round?: boolean;
}

const CELLS: readonly Cell[] = [
  {
    name: "1680 × 1050, English, light",
    options: compose(viewport("1680x1050"), locale("en-US"), {
      colorScheme: "light",
    }),
    round: true,
  },
  {
    name: "1440 × 900, German, dark",
    options: compose(viewport("1440x900"), locale("de-AT"), {
      colorScheme: "dark",
    }),
  },
  {
    name: "1366 × 768, a right-to-left locale, reduced motion",
    options: compose(viewport("1366x768"), locale("rtl"), matrix.reducedMotion),
  },
  {
    name: "1280 × 720, a tall-mark locale",
    options: compose(viewport("1280x720"), locale("tall")),
  },
  {
    name: "a short split window, forced colours",
    options: compose(viewport("split"), matrix.forcedColors),
    forced: true,
    round: true,
  },
  { name: "640 × 400", options: viewport("640x400") },
  { name: "browser zoom 125 %", options: browserZoom(125) },
  {
    name: "browser zoom 200 %, German",
    options: compose(browserZoom(200), locale("de-AT")),
    round: true,
  },
  {
    name: "a coarse pointer",
    options: compose(viewport("1366x768"), matrix.coarsePointer),
  },
];

interface Globals {
  __canvas: { client: { whenComposed(): Promise<void> } };
}

/** The reference issue in the Direct Layout shell, its headline selected. */
async function open(page: Page): Promise<void> {
  await openCanvas(page, {
    search: "?workspace=direct",
    adaptiveWorkspace: true,
  });
  await expect(page.locator('[data-shell-body="direct"]')).toBeVisible();
  // The development build's corpus list takes header room no release does.
  await page.evaluate(() =>
    document
      .querySelector<HTMLElement>('[aria-label="Load corpus IDML"]')
      ?.style.setProperty("display", "none"),
  );
  await loadViaFileInput(page, documents.path(FIELDWORK));
  await page.evaluate(() =>
    (globalThis as unknown as Globals).__canvas.client.whenComposed(),
  );
  const [x, y, w, h] = FIELDWORK.headline.box;
  await browserGestures(page as unknown as BrowserPage)
    .click({ page: FIELDWORK.headline.page - 1, at: [x + w / 3, y + h / 3] })
    .settle();
}

const editor = (page: Page) => page.locator("[data-paged-editor]");

/** Press Tab until the focus comes round. Each stop: where it is, whether
 *  it can be seen, and whether it shows that it has the focus. */
async function tabRound(page: Page) {
  const stops: Array<{
    id: string;
    region: string;
    seen: boolean;
    ring: boolean;
  }> = [];
  const lost: string[] = [];
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const marks = globalThis as unknown as { __stops?: WeakSet<Element> };
      marks.__stops ??= new WeakSet();
      if (marks.__stops.has(el)) return "round" as const;
      marks.__stops.add(el);
      const r = el.getBoundingClientRect();
      const region = el.closest("[data-dl-region]");
      // The ring is the element's own, or that of the box it fills.
      const ringed = (n: HTMLElement | null) => {
        if (!n) return false;
        const s = getComputedStyle(n);
        return (
          (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) ||
          s.boxShadow !== "none"
        );
      };
      return {
        id: `${region?.getAttribute("data-dl-region") ?? "editor"}: ${
          el.getAttribute("aria-label") ??
          (el.textContent?.trim().slice(0, 40) ||
            `<${el.tagName.toLowerCase()}>`)
        }`,
        region: region?.getAttribute("data-dl-region") ?? "editor",
        seen:
          el.checkVisibility({ visibilityProperty: true }) &&
          r.right > 0 &&
          r.bottom > 0 &&
          r.left < innerWidth &&
          r.top < innerHeight,
        ring:
          ringed(el) ||
          ringed(
            el.closest("[data-numeric-field], [data-zoom-control], label"),
          ),
      };
    });
    if (stop === "round") return { stops, lost };
    // The page's end: the browser's own controls are next, then its start.
    if (stop === null) continue;
    stops.push(stop);
  }
  lost.push("Tab never came round in 400 presses");
  return { stops, lost };
}

/** The animations that move something for longer than a blink. */
const runningAnimations = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter(
        (a) =>
          a.playState === "running" &&
          Number(a.effect?.getComputedTiming().duration ?? 0) > 100,
      )
      .map((a) => (a as CSSAnimation).animationName ?? "animation"),
  );

test.describe("Direct Layout: the evaluation matrix", () => {
  for (const cell of CELLS)
    test.describe(cell.name, () => {
      test.use(cell.options);

      test(`matrix, ${cell.name}: every control is in reach, named and legible, and the focus goes round`, async ({
        page,
      }) => {
        test.setTimeout(240_000);
        await open(page);

        const found = await audit(editor(page));
        expect.soft(found.outOfReach, "out of reach").toEqual([]);
        expect
          .soft(unexpected(found.covered), "under another element")
          .toEqual([]);
        expect.soft(found.nameless, "without a name").toEqual([]);
        expect.soft(found.cut, "cut words").toEqual([]);
        expect
          .soft(unexpected(found.small), "smaller than a target")
          .toEqual([]);
        // The system chooses the colours there.
        if (!cell.forced)
          expect.soft(found.faint, "boundaries under 3:1").toEqual([]);
        expect
          .soft(unexpected(await axe(page, cell.forced)), "axe, WCAG 2.2 AA")
          .toEqual([]);

        if (cell.options.reducedMotion === "reduce")
          expect
            .soft(await runningAnimations(page), "running animations")
            .toEqual([]);

        if (!cell.round) return;
        const { stops, lost } = await tabRound(page);
        expect.soft(lost).toEqual([]);
        expect
          .soft(
            stops.filter((s) => !s.seen).map((s) => s.id),
            "a focused control off screen",
          )
          .toEqual([]);
        expect
          .soft(
            stops.filter((s) => !s.ring).map((s) => s.id),
            "a focused control without a ring",
          )
          .toEqual([]);
        expect
          .soft([...new Set(stops.map((s) => s.region))])
          .toEqual(
            expect.arrayContaining([
              "header",
              "document-row",
              "bar",
              "tool-rail",
              "canvas",
              "shelf",
            ]),
          );
      });
    });
});

// The nine cells of a reference point keep to their grid.
const inGrid =
  /^bar: (Top|Bottom)?\s?([Ll]eft|[Rr]ight|Center|Top|Bottom) \((8 × 8|14 × 14) /;

test.describe("Direct Layout: the chrome's pointer targets", () => {
  for (const pointer of ["fine", "coarse"] as const)
    for (const size of ["1440x900", "1280x720", "640x400"] as const)
      test.describe(`${pointer} pointer, ${size}`, () => {
        test.use(
          compose(
            viewport(size),
            pointer === "coarse" ? matrix.coarsePointer : {},
          ),
        );

        test(`${pointer}, ${size}: the rail, the bar, the row and the shelf of an open document are in reach at their size, none under another`, async ({
          page,
        }) => {
          test.setTimeout(240_000);
          await open(page);
          const bar = page.locator("[data-paged-control-bar]");
          await expect(bar).not.toContainText("Opening", { timeout: 120_000 });
          if (size !== "640x400")
            await expect(page.locator("[data-bar-target-level]")).toBeVisible();

          const found = await audit(editor(page));
          expect.soft(found.outOfReach, "out of reach").toEqual([]);
          expect
            .soft(unexpected(found.covered), "under another element")
            .toEqual([]);
          expect
            .soft(
              unexpected(found.small).filter((line) => !inGrid.test(line)),
              "smaller than a target",
            )
            .toEqual([]);

          // A press in the middle of the last control of the foot reaches
          // it, however short the window (the foot scrolls).
          const mode = page.locator(
            '[data-dl-region="tool-rail"] [data-screen-mode]',
          );
          await mode.scrollIntoViewIfNeeded();
          await mode.click();
          const row = page.locator('[data-screen-mode-option="normal"]');
          await expect(row).toBeVisible();
          expect(
            await row.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(
                  r.left + r.width / 2,
                  r.top + r.height / 2,
                ),
              );
            }),
            "the screen modes open over the canvas, not inside the rail",
          ).toBe(true);
        });
      });
});

/** Has the document landed (in the page)? Its name shows before that. */
const isOpen = () => {
  const { handle, snapshotsReady } = (
    globalThis as unknown as {
      __canvas: { handle: unknown; snapshotsReady: boolean };
    }
  ).__canvas;
  return handle !== null && snapshotsReady;
};

test.describe("Direct Layout: the document's name in a narrow window", () => {
  for (const width of [640, 720, 1280])
    test(`${width} px: the name is readable, and whole in its tooltip`, async ({
      page,
    }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: 600 });
      await open(page);
      const name = FIELDWORK.file.replace(/\.idml$/, "");
      const chip = page.locator(
        '[data-dl-region="document-row"] [data-document-chip]',
      );
      await expect(chip).toHaveAttribute("title", new RegExp(`^${name}`));
      // The opening's stage beside the name is gone: the resting row.
      await expect(chip.locator("[data-header-loading-stage]")).toHaveCount(0, {
        timeout: 120_000,
      });
      await expect(chip).toContainText(name);
      const box = (await chip.boundingBox())!;
      expect(box.width).toBeGreaterThan(100);
      // Nothing after it is pushed off the row.
      const proof = (await page.locator("[data-dl-proof]").boundingBox())!;
      expect(proof.x + proof.width).toBeLessThanOrEqual(width);
    });

  // From the second document on the tabs say the names: the one on screen
  // keeps its own whole, and the others go to the list first.
  for (const [width, pointer, adapt] of [
    [640, "fine", true],
    [720, "fine", true],
    [640, "coarse", true],
    // The workspace does not adapt to the window: every tab is drawn.
    [640, "fine", false],
  ] as const)
    test.describe(`three documents, ${pointer} pointer`, () => {
      test.use(pointer === "coarse" ? matrix.coarsePointer : {});

      test(`${width} px, ${pointer}, ${adapt ? "adapting" : "not adapting"}: the tab on screen keeps its name, the others give way`, async ({
        page,
      }) => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width, height: 600 });
        await openCanvas(page, {
          search: "?workspace=direct",
          adaptiveWorkspace: adapt,
          answerReplacePrompts: false,
        });
        const names = ["Annual report cover", "Insert, spring", "Issue-04"];
        for (const name of names) {
          await page.setInputFiles('input[type="file"]', {
            name: `${name}.idml`,
            mimeType: "application/vnd.adobe.indesign-idml-package",
            buffer: Buffer.from(
              buildFixtureIdml({
                name,
                pages: [
                  {
                    id: "p1",
                    items: [
                      rect("box", [72, 72, 360, 288], { fill: "Color/Black" }),
                    ],
                  },
                ],
              }),
            ),
          });
          // One at a time, each open before the next: the first has no tab.
          if (name === names[0]) await page.waitForFunction(isOpen);
          else
            await expect(documentTabs.tab(page, name)).toHaveAttribute(
              "aria-selected",
              "true",
              { timeout: 60_000 },
            );
        }
        // The first one again: not the last tab, which any order keeps.
        await page.locator("[data-dl-document-list]").click();
        await page
          .getByRole("menuitemradio", { name: new RegExp(`^${names[0]}`) })
          .click();
        const shown = documentTabs.tab(page, names[0]!);
        await expect(shown).toHaveAttribute("aria-selected", "true");
        await expect(shown).toHaveAttribute(
          "title",
          new RegExp(`^${names[0]}`),
        );
        await expect(page.locator("[data-dl-document-list]")).toHaveAttribute(
          "data-dl-document-list",
          adapt ? "2" : "0",
        );

        const cut = await shown.evaluate((el) => {
          const strip = el.closest('[role="tablist"]')!.getBoundingClientRect();
          const tab = el.parentElement!.getBoundingClientRect();
          return {
            name: [...el.querySelectorAll("span")].some(
              (part) =>
                part.childElementCount === 0 &&
                part.scrollWidth > part.clientWidth + 1,
            ),
            tab: tab.left < strip.left - 1 || tab.right > strip.right + 1,
          };
        });
        expect(cut).toEqual({ name: false, tab: false });
        const found = await audit(editor(page));
        const row = (line: string) => line.startsWith("document-row:");
        expect(found.outOfReach.filter(row), "out of reach").toEqual([]);
        expect(found.small.filter(row), "smaller than a target").toEqual([]);
      });
    });
});
