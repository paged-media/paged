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

// Stories (paged.stories; Direct Layout 15.02 with 17.12 folded in, and the
// host side of 26.06): one row per story with its opening words, the pages
// it crosses, its frames and its fit; On spread / All / Overset / Unplaced
// and a search; a row puts the caret at the story's head, selects its first
// frame, fits the camera on it and opens the story's detail in place of the
// list (reading order, last frame, Show overflow, Continue here, the
// story's status with its reflow allowance); Back returns to the list as it
// was.

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { covers } from "@paged-media/test-kit";
import type { ElementId, Mutation } from "@paged-media/client";

import { StoriesPanel } from "../../src/panels/structure/stories-panel";
import { REFLOW_ALLOWANCE } from "../../src/panels/type/story-status";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  rows,
  structureIdml,
  STRUCTURE,
  withViewport,
} from "./support/structure";

afterEach(unmountAll);
// The detail loads on demand: compiled here, however busy the machine is,
// and not inside a test's wait for it.
beforeAll(() => import("../../src/panels/structure/story-detail"), 60_000);

type H = PanelHarness<undefined>;

const mount = async (
  document: "none" | "blank" | Uint8Array = structureIdml(),
): Promise<H> => {
  const h = await mountPanel(StoriesPanel, { id: "paged.stories", document });
  await h.act(() => REFLOW_ALLOWANCE.reset(h.scope));
  return h;
};

const storyRow = (root: Element) =>
  root.querySelector<HTMLButtonElement>(
    `[data-list-row="${STRUCTURE.story}"]`,
  )!;
const detail = (h: H) => h.root.querySelector("[data-story-detail]");
const choice = (h: H, id: string) =>
  h.root.querySelector<HTMLButtonElement>(
    `[data-stories-filter-choice="${id}"]`,
  )!;

/** Wait until the rows have read their stories (`what` holds). The
 *  bound allows for a lazy chunk (the detail) compiled on first import
 *  while the whole suite runs. */
async function until(h: H, ok: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    await h.settle();
    if (ok()) return;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error(`never: ${what}`);
}
/** Click the story's row until its detail opens: a search draws the rows
 *  again, and a click on a row drawn before it is lost. */
async function openDetail(h: H) {
  for (let i = 0; i < 20 && detail(h) === null; i++) {
    await h.click(storyRow(h.root));
    for (let j = 0; j < 20 && detail(h) === null; j++) {
      await h.settle();
      await h.act(() => new Promise((r) => setTimeout(r, 20)));
    }
  }
  await until(h, () => detail(h) !== null, "the detail");
}
const rowRead = (h: H) =>
  until(
    h,
    () => !(rows(h.root)[0]?.secondary ?? "Reading…").startsWith("Reading"),
    "the story's row read",
  );

/** An overset story: Inter registered (so text lays out) and `words`
 *  words, more than its one frame holds. */
async function oversetStory(words = 800): Promise<H> {
  const h = await mount(structureIdml({ font: "Inter" }));
  const inter = new Uint8Array(
    readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
  );
  await h.act(() => h.client.registerFont("Inter", inter));
  await h.mutate({
    op: "insertText",
    args: { storyId: STRUCTURE.story, offset: 0, text: "word ".repeat(words) },
  } as never);
  return h;
}

describe("Stories panel: the list", () => {
  test("no document: no stories yet, a count of 0", async () => {
    covers("panel:paged.stories");
    const h = await mount("none");
    expect(h.root.textContent).toContain("No stories yet");
    expect(h.root.querySelector(".pg-mono-meta")?.textContent).toBe("0");
  });

  test("a story: its opening words, its page, its frames and its fit; no detail until one is picked", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await rowRead(h);
    const [r] = rows(h.root);
    expect(r.key).toBe(STRUCTURE.story);
    expect(r.primary).not.toMatch(/^Story \d/);
    expect(r.primary.length).toBeGreaterThan(0);
    expect(r.secondary).toBe("p. sp1 · 1 frame · Fits");
    expect(r.badge).toBeNull();
    expect(detail(h)).toBeNull();
    expect(h.root.querySelector("[data-stories-overset-summary]")).toBeNull();
  });

  test("an overset story: the words past its frame, the badge, and the summary that filters to it", async () => {
    covers("panel:paged.stories");
    const h = await oversetStory();
    await until(
      h,
      () => /[1-9]\d* words? overset$/.test(rows(h.root)[0]?.secondary ?? ""),
      "the overset words read",
    );
    const [r] = rows(h.root);
    expect(r.primary).toMatch(/^word word/);
    expect(r.secondary).toMatch(/^p\. sp1 · 1 frame · [1-9]\d* words overset$/);
    expect(r.badge).toBe("overset");
    const summary = h.root.querySelector<HTMLButtonElement>(
      "[data-stories-overset-summary]",
    )!;
    expect(summary.textContent).toBe("1 story needs space");
    await h.click(summary);
    expect(choice(h, "overset").getAttribute("aria-pressed")).toBe("true");
    expect(rows(h.root).map((x) => x.key)).toEqual([STRUCTURE.story]);
  });

  test("the filters: On spread, All, Overset, Unplaced", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await rowRead(h);
    expect(
      h.root
        .querySelector('[role="group"][data-stories-filter]')
        ?.getAttribute("aria-label"),
    ).toBe("Show");
    expect(choice(h, "all").getAttribute("aria-pressed")).toBe("true");
    await h.click(choice(h, "spread"));
    expect(rows(h.root).map((x) => x.key)).toEqual([STRUCTURE.story]);
    await h.click(choice(h, "overset"));
    expect(rows(h.root)).toEqual([]);
    expect(h.root.textContent).toContain("No story here");
    await h.click(choice(h, "unplaced"));
    expect(rows(h.root)).toEqual([]);
  });

  test("the search finds a story by its text", async () => {
    covers("panel:paged.stories");
    const h = await oversetStory(40);
    await rowRead(h);
    const search = h.root.querySelector<HTMLInputElement>(
      "[data-stories-search]",
    )!;
    await h.typeInto(search, "nothing like it");
    expect(rows(h.root)).toEqual([]);
    await h.typeInto(search, "word");
    expect(rows(h.root).map((x) => x.key)).toEqual([STRUCTURE.story]);
  });

  test("a caret in the story marks its row", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await h.caret(STRUCTURE.story, 4);
    expect(rows(h.root)[0].selected).toBe(true);
    expect(detail(h)).toBeNull();
  });

  // UX audit F-22: "Content mode's Stories list shows u240c3b".
  test("PN-110 (UX F-22): a story row shows no internal id", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await rowRead(h);
    expect(rows(h.root)[0].secondary).not.toContain(STRUCTURE.story);
    expect(rows(h.root)[0].primary).not.toContain(STRUCTURE.story);
  });
});

describe("Stories panel: a story's detail", () => {
  test("a row click: caret at the head, the first frame selected, the detail open with its reading order", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await rowRead(h);
    const from = h.mark();
    await h.click(storyRow(h.root));
    expect(h.sent("setSelection", from).map((m) => m.payload)).toEqual([
      { selection: { storyId: STRUCTURE.story, start: 0, end: 0 } },
    ]);
    expect(h.sent("setElementSelection", from).map((m) => m.payload)).toEqual([
      { ids: [STRUCTURE.textFrame], mode: "replace" },
    ]);
    expect(h.paged.selection.elementSelection).toEqual([STRUCTURE.textFrame]);
    await until(h, () => detail(h) !== null, "the detail");
    expect(detail(h)!.getAttribute("data-story-detail")).toBe(STRUCTURE.story);
    const order = [
      ...h.root.querySelectorAll("[data-story-reading-order] tbody tr"),
    ].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(order).toEqual([["1", "sp1", "End"]]);
    expect(
      h.root.querySelector("[data-story-frame-go]")?.getAttribute("aria-label"),
    ).toBe("Frame 1, page sp1");
    expect(
      h.root.querySelector("[data-story-last-frame]")?.textContent,
    ).toContain("p. sp1");
    // The story's status sits in the detail (17.12): its fit and reflow.
    expect(h.root.querySelector("[data-story-status]")).not.toBeNull();
    expect(
      h.root.querySelector('[data-toggle-switch="story-status-grow"]'),
    ).not.toBeNull();
    expect(h.mutations(from)).toEqual([]);
  });

  test("a row click fits the camera on the story's frame", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await withViewport(h, [800, 600]);
    const before = h.paged.camera.camera;
    await h.click(storyRow(h.root));
    for (let i = 0; i < 100 && h.paged.camera.camera === before; i++)
      await h.act(() => new Promise((r) => setTimeout(r, 10)));
    // The frame (72..300 x 72..200 pt) fits at most at 200 %.
    expect(h.paged.camera.camera.scale).toBeGreaterThan(0);
    expect(h.paged.camera.camera.scale).toBeLessThanOrEqual(2);
    expect(h.paged.camera.camera).not.toEqual(before);
  });

  test("Back returns to the list as it was: the filter, the search and the focus on the story's row", async () => {
    covers("panel:paged.stories");
    const h = await oversetStory(40);
    await rowRead(h);
    await h.click(choice(h, "spread"));
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>("[data-stories-search]")!,
      "word",
    );
    // The search re-renders the rows: click the row it leaves.
    await openDetail(h);
    expect(h.root.querySelector("[data-story-list]")).toBeNull();
    await h.click(h.root.querySelector("[data-story-back]")!);
    expect(detail(h)).toBeNull();
    expect(choice(h, "spread").getAttribute("aria-pressed")).toBe("true");
    expect(
      h.root.querySelector<HTMLInputElement>("[data-stories-search]")!.value,
    ).toBe("word");
    expect(h.root.ownerDocument.activeElement).toBe(storyRow(h.root));
  });

  test("PN-111: the reflow controls show the story's grow rule as the model holds it", async () => {
    covers("panel:paged.stories");
    const h = await mount();
    await h.mutate({
      op: "setFlowGrowRule",
      args: { storyId: STRUCTURE.story, grow: true, maxPages: 3 },
    } as never);
    await h.click(storyRow(h.root));
    await until(
      h,
      () => h.root.querySelector("[data-story-allowance] input") !== null,
      "the story's status",
    );
    const grow = h.root.querySelector(
      '[data-toggle-switch="story-status-grow"]',
    )!;
    expect(grow.hasAttribute("data-mixed")).toBe(false);
    expect(grow.getAttribute("aria-checked")).toBe("true");
    expect(
      h.root.querySelector<HTMLInputElement>("[data-story-allowance] input")!
        .value,
    ).toBe("3");
  });

  test("DL-15.02 — the overflowing story: its overflow shown, its continuation placed in the empty frame selected, and back in the list it has one frame more and no overset", async () => {
    covers("panel:paged.stories");
    const h = await oversetStory(300);
    // An empty text frame on the second page, large enough for the rest.
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: STRUCTURE.page2, bounds: [36, 36, 756, 576] },
    } as Mutation);
    const target = (made as { payload?: { createdId?: ElementId } }).payload
      ?.createdId as ElementId;
    expect(target?.kind).toBe("textFrame");
    await until(
      h,
      () =>
        /[1-9]\d* words overset$/.test(
          rows(h.root).find((r) => r.key === STRUCTURE.story)?.secondary ?? "",
        ),
      "the overset story read",
    );
    const before = rows(h.root).find((r) => r.key === STRUCTURE.story)!;
    expect(before.secondary).toMatch(/^p\. sp1 · 1 frame · \d+ words overset$/);

    // Choose it: the detail says what is missing and shows the ending.
    await h.click(storyRow(h.root));
    await until(h, () => detail(h) !== null, "the detail");
    expect(
      h.root.querySelector("[data-story-overflow] [role=status]")?.textContent,
    ).toBe("The overset words will be missing from print.");
    expect(
      [...h.root.querySelectorAll("[data-story-reading-order] tbody tr")].map(
        (tr) => tr.lastElementChild?.textContent,
      ),
    ).toEqual(["Overset"]);
    await h.click(h.root.querySelector("[data-story-show-overflow]")!);
    await until(
      h,
      () =>
        (
          h.root.querySelector("[data-story-overflow-text]")?.textContent ?? ""
        ).includes("word"),
      "the hidden ending",
    );
    // Continue here waits for an empty text frame to be selected.
    const go = () =>
      h.root.querySelector<HTMLButtonElement>("[data-story-continue]")!;
    expect(go().disabled).toBe(true);
    await h.select([target]);
    expect(go().disabled).toBe(false);
    const from = h.mark();
    await h.click(go());
    expect(h.mutations(from)).toEqual([
      {
        op: "linkFrames",
        args: {
          from: String((STRUCTURE.textFrame as { id: string }).id),
          to: String((target as { id?: unknown }).id),
        },
      },
    ] as never);

    // Back in the list: the same story, two frames, the two pages, fits.
    await h.click(h.root.querySelector("[data-story-back]")!);
    await until(
      h,
      () =>
        rows(h.root).find((r) => r.key === STRUCTURE.story)?.secondary ===
        "pp. sp1–sp2 · 2 frames · Fits",
      "the story continued",
    );
    expect(rows(h.root).find((r) => r.key === STRUCTURE.story)!.badge).toBe(
      null,
    );
    // One undo takes the continuation back.
    await h.act(() => h.client.undo());
    await until(
      h,
      () =>
        (
          rows(h.root).find((r) => r.key === STRUCTURE.story)?.secondary ?? ""
        ).startsWith("p. sp1 · 1 frame"),
      "the continuation undone",
    );
  });
});
