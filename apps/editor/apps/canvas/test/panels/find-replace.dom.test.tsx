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

// Editor ADR 303 — Find & Replace over the real engine: the results panel
// lists every hit with its context and a click selects the hit; the dialog
// finds next, replaces the hit the selection stands on (one undo step) and
// replaces all in ONE undo step; the Go To dialog takes a page number.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import {
  FindReplaceDialog,
  FIND_RESULTS_PANEL,
  GoToDialog,
} from "../../src/find/find-ui";
import { FindResultsPanel } from "../../src/find/find-results";
import { findStoreOf, patchFind } from "../../src/find/find-state";
import { textScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

async function storyText(
  h: PanelHarness<{ storyId: string }>,
): Promise<string> {
  const r = (await h.client.send({
    kind: "requestStoryContent",
    payload: { storyId: h.scene.storyId },
  } as never)) as {
    payload: {
      content: { paragraphs: Array<{ runs: Array<{ text: string }> }> };
    };
  };
  return r.payload.content.paragraphs
    .map((p) => p.runs.map((x) => x.text).join(""))
    .join("\n");
}

const q = (_h: PanelHarness<unknown>, sel: string) =>
  document.querySelector(sel) as HTMLElement;

async function type(
  h: PanelHarness<unknown>,
  el: HTMLElement,
  value: string,
): Promise<void> {
  await h.act(() => {
    fireEvent.change(el, { target: { value } });
  });
}

/** Wait until the Replace All review has counted. */
async function counted(h: PanelHarness<unknown>): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (document.querySelector('[data-replace-review="ready"]')) return;
    await h.settle();
  }
  throw new Error("the Replace All review did not count");
}

/** Replace All, through its review (Direct Layout 13.08). */
async function replaceAllReviewed(h: PanelHarness<unknown>): Promise<void> {
  await h.click(q(h, '[data-find-action="replaceAll"]'));
  await counted(h);
  await h.click(q(h, '[data-replace-review-action="apply"]'));
}

function Dialogs() {
  return (
    <>
      <FindReplaceDialog />
      <GoToDialog />
    </>
  );
}

describe("paged.find-results", () => {
  test("lists every hit with its context, and a click selects the hit", async () => {
    covers("panel:paged.find-results");
    const h = await mountPanel(FindResultsPanel, {
      id: FIND_RESULTS_PANEL,
      scene: textScene,
    });
    const field = q(h, "[data-find-search]");
    await type(h, field, "o");
    await h.act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await h.settle();
    // "Hello world\nSecond paragraph": o in Hello, world, Second.
    const hits = document.querySelectorAll("[data-find-hit]");
    expect(hits).toHaveLength(3);
    expect(q(h, "[data-find-count]").getAttribute("data-find-count")).toBe("3");
    expect(hits[2]!.querySelector("mark")!.textContent).toBe("o");
    expect(hits[2]!.textContent).toBe("Second paragraph");
    await h.click(hits[2]!);
    // "Second" starts at 12; its "o" is at 15.
    expect(h.paged.contentSelection.contentSelectionRef.current).toMatchObject({
      storyId: h.scene.storyId,
      start: 15,
      end: 16,
    });
    expect(hits[2]!.getAttribute("aria-current")).toBe("true");
  });

  test("the scope: Selection searches the range kept when it was chosen; This story without a caret says so", async () => {
    covers("panel:paged.find-results");
    const h = await mountPanel(FindResultsPanel, {
      id: FIND_RESULTS_PANEL,
      scene: textScene,
    });
    const field = q(h, "[data-find-search]");
    const scope = q(h, "[data-find-scope]") as HTMLSelectElement;
    const search = async () => {
      await h.act(() => {
        fireEvent.keyDown(field, { key: "Enter" });
      });
      await h.settle();
    };
    // No caret: This story has nothing to search, and says so.
    await h.choose(scope, "story");
    await type(h, field, "o");
    await search();
    expect(q(h, "[data-find-count]").textContent).toBe(
      "Place a text caret in a story to search it.",
    );
    expect(document.querySelectorAll("[data-find-hit]")).toHaveLength(0);
    // "Hello world" selected: Selection searches it alone.
    await h.selectText(h.scene.storyId, 0, 11);
    await h.choose(scope, "selection");
    await search();
    let hits = document.querySelectorAll("[data-find-hit]");
    expect(hits).toHaveLength(2);
    // Going to a hit moves the selection; the scope stays the kept range.
    await h.click(hits[1]!);
    await type(h, field, "l");
    await search();
    hits = document.querySelectorAll("[data-find-hit]");
    expect(hits).toHaveLength(3);
    // Publication: "Hello world" has no a, "Second paragraph" three.
    await h.choose(scope, "publication");
    await type(h, field, "a");
    await search();
    expect(document.querySelectorAll("[data-find-hit]")).toHaveLength(3);
    // The hits are grouped by page (Direct Layout 17.06): every hit is
    // in one group, and no note says grouping is missing.
    expect(document.querySelector("[data-find-gated]")).toBeNull();
    const groups = [...document.querySelectorAll("[data-find-page]")];
    expect(
      groups.reduce(
        (n, g) => n + g.querySelectorAll("[data-find-hit]").length,
        0,
      ),
    ).toBe(3);
  });

  test("match case and whole word narrow the hits; the hits follow edits", async () => {
    covers("panel:paged.find-results");
    const h = await mountPanel(FindResultsPanel, {
      id: FIND_RESULTS_PANEL,
      scene: textScene,
    });
    const field = q(h, "[data-find-search]");
    await type(h, field, "Hello");
    await h.act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await h.settle();
    expect(document.querySelectorAll("[data-find-hit]")).toHaveLength(1);
    await type(h, field, "hello");
    await h.click(q(h, '[data-find-option="matchCase"]'));
    await h.act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await h.settle();
    expect(document.querySelectorAll("[data-find-hit]")).toHaveLength(0);
    expect(q(h, "[data-find-count]").textContent).toBe("No results");
    // An edit re-runs the search.
    await h.mutate({
      op: "insertText",
      args: { storyId: h.scene.storyId, offset: 0, text: "hello " },
    } as never);
    await h.act(() => new Promise((r) => setTimeout(r, 400)));
    await h.settle();
    expect(document.querySelectorAll("[data-find-hit]")).toHaveLength(1);
  });
});

describe("Find & Replace dialog", () => {
  test("find next walks the hits and wraps", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    expect(q(h, "[data-find-dialog]")).not.toBeNull();
    await type(h, q(h, '[data-find-input="find"]'), "o");
    const sel = () => h.paged.contentSelection.contentSelectionRef.current;
    await h.click(q(h, '[data-find-action="next"]'));
    expect(sel()).toMatchObject({ start: 4, end: 5 });
    await h.click(q(h, '[data-find-action="next"]'));
    expect(sel()).toMatchObject({ start: 7, end: 8 });
    await h.click(q(h, '[data-find-action="next"]'));
    expect(sel()).toMatchObject({ start: 15, end: 16 });
    await h.click(q(h, '[data-find-action="next"]'));
    expect(sel()).toMatchObject({ start: 4, end: 5 });
    expect(q(h, "[data-find-status]").textContent).toBe("1 of 3");
    await h.click(q(h, '[data-find-action="previous"]'));
    expect(sel()).toMatchObject({ start: 15, end: 16 });
  });

  test("replace changes the selected hit only, in one undo step", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    await type(h, q(h, '[data-find-input="find"]'), "o");
    await type(h, q(h, '[data-find-input="replace"]'), "0");
    // The first Replace finds; the second replaces the hit it stands on.
    await h.click(q(h, '[data-find-action="replace"]'));
    await h.click(q(h, '[data-find-action="next"]'));
    const from = h.mark();
    await h.click(q(h, '[data-find-action="replace"]'));
    expect(await storyText(h)).toBe("Hello w0rld\nSecond paragraph");
    expect(h.mutations(from)).toHaveLength(1);
    await h.client.undo();
    expect(await storyText(h)).toBe("Hello world\nSecond paragraph");
  });

  test("DL-13.07 — the caret moved off match two: the first Replace finds without writing, the second changes only the newly selected match", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    await type(h, q(h, '[data-find-input="find"]'), "o");
    await type(h, q(h, '[data-find-input="replace"]'), "0");
    const sel = () => h.paged.contentSelection.contentSelectionRef.current;
    await h.click(q(h, '[data-find-action="next"]'));
    await h.click(q(h, '[data-find-action="next"]'));
    expect(sel()).toMatchObject({ start: 7, end: 8 });
    // The caret moves off match two ("w|orld" → "wor|ld").
    await h.caret(h.scene.storyId, 9);
    const from = h.mark();
    await h.click(q(h, '[data-find-action="replace"]'));
    expect(h.mutations(from)).toEqual([]);
    expect(await storyText(h)).toBe("Hello world\nSecond paragraph");
    expect(sel()).toMatchObject({ start: 15, end: 16 });
    // The second press changes that match, and only it, then advances.
    await h.click(q(h, '[data-find-action="replace"]'));
    expect(await storyText(h)).toBe("Hello world\nSec0nd paragraph");
    expect(h.mutations(from)).toHaveLength(1);
    expect(sel()).toMatchObject({ storyId: h.scene.storyId });
    expect(sel()?.start).not.toBe(15);
  });

  test("replace all is one undo step, with ^p in the pattern", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    await type(h, q(h, '[data-find-input="find"]'), "o");
    await type(h, q(h, '[data-find-input="replace"]'), "0");
    const from = h.mark();
    await replaceAllReviewed(h);
    expect(await storyText(h)).toBe("Hell0 w0rld\nSec0nd paragraph");
    expect(h.mutations(from).map((m) => m.args)).toMatchObject([
      { label: "Replace all", ops: [{ op: "findReplace" }] },
    ]);
    expect(q(h, "[data-find-status]").textContent).toBe("3 replacements");
    await h.client.undo();
    expect(await storyText(h)).toBe("Hello world\nSecond paragraph");
    // The specials: a paragraph break joined into a space.
    await type(h, q(h, '[data-find-input="find"]'), "world^pSecond");
    await type(h, q(h, '[data-find-input="replace"]'), "world Second");
    await replaceAllReviewed(h);
    expect(await storyText(h)).toBe("Hello world Second paragraph");
  });

  test("DL-13.08 — a matching phrase added while the review is open: the count refreshes to four before Replace, and one undo returns all four original phrases", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    // A face, so the text lays out and each match has its page.
    const inter = new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    );
    await h.act(() => h.client.registerFont("Inter", inter));
    await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${h.scene.storyId}@0..28`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as never);
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    await type(h, q(h, '[data-find-input="find"]'), "o");
    await type(h, q(h, '[data-find-input="replace"]'), "0");
    const from = h.mark();
    await h.click(q(h, '[data-find-action="replaceAll"]'));
    await counted(h);
    // The review writes nothing, and Back to Find has the focus.
    expect(h.mutations(from)).toEqual([]);
    expect(document.activeElement).toBe(
      q(h, '[data-replace-review-action="back"]'),
    );
    const summary = () => q(h, "[data-replace-review-summary]").textContent;
    const apply = () => q(h, '[data-replace-review-action="apply"]');
    expect(summary()).toBe("3 matches on 1 page");
    expect(apply().textContent).toBe("Replace 3");
    // The first match before, and after with the replacement resolved.
    expect(q(h, "[data-replace-review-before]").textContent).toBe(
      "Hello world",
    );
    expect(q(h, "[data-replace-review-after]").textContent).toBe("Hell0 world");
    expect(
      [...document.querySelectorAll("[data-replace-review-row]")].map((r) =>
        [...r.children].map((c) => c.textContent),
      ),
    ).toEqual([["1", expect.any(String), "3"]]);

    // A matching phrase arrives while the review is open: the count is
    // stale, Replace waits, and the new count is four.
    await h.mutate({
      op: "insertText",
      args: { storyId: h.scene.storyId, offset: 0, text: "Go " },
    } as never);
    await counted(h);
    expect(summary()).toBe("4 matches on 1 page");
    expect(apply().textContent).toBe("Replace 4");
    expect(q(h, "[data-replace-review-note]")).not.toBeNull();

    const replaced = h.mark();
    await h.click(apply());
    expect(await storyText(h)).toBe("G0 Hell0 w0rld\nSec0nd paragraph");
    expect(h.mutations(replaced).map((m) => m.args)).toMatchObject([
      { label: "Replace all", ops: [{ op: "findReplace" }] },
    ]);
    expect(q(h, "[data-replace-review]")).toBeNull();
    expect(q(h, "[data-find-status]").textContent).toBe("4 replacements");
    // One undo, and all four original phrases are back.
    await h.client.undo();
    expect(await storyText(h)).toBe("Go Hello world\nSecond paragraph");
  });

  test("the Replace All review goes back to Find with Escape, writing nothing", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    await type(h, q(h, '[data-find-input="find"]'), "o");
    const from = h.mark();
    await h.click(q(h, '[data-find-action="replaceAll"]'));
    await counted(h);
    await h.act(() => {
      fireEvent.keyDown(q(h, '[data-replace-review-action="back"]'), {
        key: "Escape",
      });
    });
    expect(q(h, "[data-replace-review]")).toBeNull();
    expect(q(h, "[data-find-dialog]")).not.toBeNull();
    expect(document.activeElement).toBe(
      q(h, '[data-find-action="replaceAll"]'),
    );
    expect(h.mutations(from)).toEqual([]);
    expect(await storyText(h)).toBe("Hello world\nSecond paragraph");
  });

  test("wildcards, whole word and the special menu", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { dialog: true }));
    const find = q(h, '[data-find-input="find"]');
    await h.act(() => {
      fireEvent.focus(find);
    });
    await h.act(() => {
      fireEvent.change(q(h, "[data-find-special]"), {
        target: { value: "^p" },
      });
    });
    expect((find as HTMLInputElement).value).toBe("^p");
    await type(h, find, "<[A-Z]*>");
    await h.act(() => {
      fireEvent.change(q(h, "[data-find-mode]"), {
        target: { value: "wildcards" },
      });
    });
    await h.click(q(h, '[data-find-option="matchCase"]'));
    await h.click(q(h, '[data-find-action="next"]'));
    const store = findStoreOf(h.scope);
    expect(store.get().hits.map((x) => x.text)).toEqual(["Hello", "Second"]);
    await type(h, find, "Sec");
    await h.act(() => {
      fireEvent.change(q(h, "[data-find-mode]"), {
        target: { value: "literal" },
      });
    });
    await h.click(q(h, '[data-find-option="wholeWord"]'));
    await h.click(q(h, '[data-find-action="next"]'));
    expect(q(h, "[data-find-status]").textContent).toBe("Not found");
  });

  test("Go to takes a page number", async () => {
    const h = await mountPanel(Dialogs, { scene: textScene });
    await h.act(() => patchFind(findStoreOf(h.scope), { goTo: true }));
    const input = q(h, "[data-goto-input]");
    await type(h, input, "9");
    expect(
      (q(h, '[data-find-action="go"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    await type(h, input, "1");
    await h.click(q(h, '[data-find-action="go"]'));
    expect(findStoreOf(h.scope).get().goTo).toBe(false);
  });
});
