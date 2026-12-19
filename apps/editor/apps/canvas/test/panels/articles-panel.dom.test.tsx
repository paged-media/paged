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

// Articles (paged.articles): the document's articles in reading order
// with their member counts, each with its members under it (panel-kit's
// VirtualTree). Choosing a member selects that item on the canvas.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { ArticleSummary } from "@paged-media/client";

import { ArticlesPanel } from "../../src/panels/structure/articles-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(ArticlesPanel, { id: "paged.articles", document });

const tree = (h: PanelHarness<unknown>) =>
  h.root.querySelector<HTMLElement>("[data-article-tree]")!;
const items = (h: PanelHarness<unknown>) => [
  ...h.root.querySelectorAll<HTMLElement>('[role="treeitem"]'),
];
const row = (h: PanelHarness<unknown>, id: string) =>
  h.root.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const member = (article: string, item: string) => `${article}\u0000${item}`;
const active = (h: PanelHarness<unknown>) =>
  tree(h)
    .querySelector<HTMLElement>("[data-active]")
    ?.getAttribute("data-tree-row");
const key = async (h: PanelHarness<unknown>, k: string, times = 1) => {
  for (let i = 0; i < times; i++)
    await h.act(() => {
      fireEvent.keyDown(tree(h), { key: k });
    });
};

const edit = (h: PanelHarness<unknown>, name: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-article-edit="${name}"]`);
const articles = async (h: PanelHarness<unknown>) =>
  (await h.client.collection("articles")) as ArticleSummary[];
async function waitFor(
  h: PanelHarness<unknown>,
  ok: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return;
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 10)));
  }
  throw new Error("the panel never got there");
}
/** The first article's members, in reading order, as the engine and the
 *  panel's tree both say. */
async function waitForMembers(
  h: PanelHarness<unknown>,
  expected: readonly string[],
): Promise<void> {
  await waitFor(h, async () => {
    const a = await articles(h);
    if (a[0]?.members.join() !== expected.join()) return false;
    const shown = items(h)
      .map((r) => r.getAttribute("data-tree-row") ?? "")
      .filter(
        (id) => id.split("\u0000").length === 2 && !id.endsWith("outside"),
      )
      .map((id) => id.split("\u0000")[1]);
    return shown.join() === expected.join();
  });
}

describe("Articles panel", () => {
  test("no document: the empty state", async () => {
    covers("panel:paged.articles");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-articles]")?.textContent).toBe(
      "No articles in this document.",
    );
  });

  test("a document without articles: the empty state and the reading-order note", async () => {
    covers("panel:paged.articles");
    const h = await mount("blank");
    expect(h.root.querySelector("[data-empty-articles]")).not.toBeNull();
    expect(h.root.textContent).toContain(
      "Order drives accessible-PDF reading order.",
    );
  });

  test("lists each article with its position and member count, its members under it", async () => {
    covers("panel:paged.articles");
    const h = await mount();
    await h.settle();
    const article = row(h, STRUCTURE.article)!;
    expect(article.getAttribute("aria-level")).toBe("1");
    expect(article.getAttribute("aria-expanded")).toBe("true");
    expect(article.querySelector("[data-article-name]")?.textContent).toBe(
      "Main article",
    );
    expect(article.querySelector("[data-article-members]")?.textContent).toBe(
      "1 · 2 members",
    );
    const members = items(h).filter(
      (r) => r.getAttribute("aria-level") === "2",
    );
    expect(members).toHaveLength(2);
    // A member's name says where it is.
    expect(members[1]!.getAttribute("aria-label")).toContain(
      ", in Main article",
    );
    // The rows hold no buttons: a row is chosen, and its edits sit below.
    expect(tree(h).querySelectorAll("button")).toHaveLength(0);
  });

  test("DL-11.30 — Navigate past row 500, select a nested figure and collapse its parent. Focus returns to the parent. Expanding restores access to the same figure without duplicate rows", async () => {
    covers("panel:paged.articles");
    // 211 articles of a text frame and a figure: 633 rows.
    const articles = Array.from(
      { length: 211 },
      (_, i) =>
        [
          `sarticle${i + 1}`,
          `Feature ${i + 1}`,
          [STRUCTURE.textFrame.id, STRUCTURE.imageFrame.id],
        ] as const,
    );
    const h = await mount(structureIdml({ articles }));
    await h.settle();
    expect(tree(h).getAttribute("data-tree-rows")).toBe("633");
    // Windowed: a screenful of rows, not 633.
    expect(items(h).length).toBeLessThan(60);

    // Down to the figure of Feature 180: row 540.
    const parent = "sarticle180";
    const figure = member(parent, STRUCTURE.imageFrame.id);
    await key(h, "ArrowDown", 539);
    expect(active(h)).toBe(figure);
    // Select it: the figure is the canvas selection.
    await key(h, "Enter");
    await h.settle();
    expect(row(h, figure)!.getAttribute("aria-selected")).toBe("true");
    expect(h.paged.selection.elementSelection).toEqual([STRUCTURE.imageFrame]);

    // Collapse its parent: the parent is the active row again.
    const toggle = row(h, parent)!.querySelector<HTMLElement>(
      "[data-tree-toggle]",
    )!;
    await h.act(() => {
      toggle.click();
    });
    expect(row(h, parent)!.getAttribute("aria-expanded")).toBe("false");
    expect(row(h, figure)).toBeNull();
    expect(active(h)).toBe(parent);
    expect(tree(h).getAttribute("aria-activedescendant")).toBe(
      row(h, parent)!.id,
    );

    // Expand it: the same figure, once, still selected, two rows down.
    await key(h, "ArrowRight");
    expect(row(h, parent)!.getAttribute("aria-expanded")).toBe("true");
    expect(h.root.querySelectorAll(`[data-tree-row="${figure}"]`)).toHaveLength(
      1,
    );
    expect(row(h, figure)!.getAttribute("aria-selected")).toBe("true");
    await key(h, "ArrowDown", 2);
    expect(active(h)).toBe(figure);
    expect(tree(h).getAttribute("data-tree-rows")).toBe("633");
    const ids = items(h).map((r) => r.getAttribute("data-tree-row"));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("reading order: each member says its page, and what the article leaves out on its pages is listed apart", async () => {
    covers("panel:paged.articles");
    const h = await mount(
      structureIdml({
        articles: [
          [STRUCTURE.article, "Main article", [STRUCTURE.textFrame.id]],
        ],
      }),
    );
    await h.settle();
    const outside = `${STRUCTURE.article}\u0000outside`;
    for (let i = 0; i < 50 && !row(h, outside); i++) await h.settle();
    expect(items(h).map((r) => r.getAttribute("data-tree-row"))).toEqual([
      STRUCTURE.article,
      member(STRUCTURE.article, STRUCTURE.textFrame.id),
      outside,
      `${outside}\u0000${STRUCTURE.imageFrame.id}`,
    ]);
    expect(h.root.textContent).toContain("Reading order");
    expect(row(h, outside)!.textContent).toContain("Outside the article");
    expect(
      row(h, member(STRUCTURE.article, STRUCTURE.textFrame.id))!.querySelector(
        "[data-member-page]",
      )?.textContent,
    ).toBe("· page sp1");
  });

  test("a chosen member moves along the reading order, one undo step each; nothing moves on the page and the stacking order stays", async () => {
    covers("panel:paged.articles");
    const h = await mount();
    await h.settle();
    const image = member(STRUCTURE.article, STRUCTURE.imageFrame.id);
    for (let i = 0; i < 50 && !row(h, image); i++) await h.settle();
    const stacking = async () => JSON.stringify(await h.client.sceneTree());
    const before = await stacking();
    const geometry = JSON.stringify(
      await h.client.elementGeometry([STRUCTURE.imageFrame]),
    );
    const steps = (await h.client.undoLog()).undoLen;
    await h.click(row(h, image)!);
    const up = edit(h, "move-up")!;
    expect(edit(h, "move-down")!.disabled).toBe(true);
    await h.click(up);
    await waitForMembers(h, [STRUCTURE.imageFrame.id, STRUCTURE.textFrame.id]);
    expect((await h.client.undoLog()).undoLen).toBe(steps + 1);
    expect(await stacking()).toBe(before);
    expect(
      JSON.stringify(await h.client.elementGeometry([STRUCTURE.imageFrame])),
    ).toBe(geometry);
    // Still chosen: now first, it cannot go up.
    expect(edit(h, "move-up")!.disabled).toBe(true);
    await h.click(edit(h, "move-down")!);
    await waitForMembers(h, [STRUCTURE.textFrame.id, STRUCTURE.imageFrame.id]);
    expect((await h.client.undoLog()).undoLen).toBe(steps + 2);
    await h.click(edit(h, "remove")!);
    await waitForMembers(h, [STRUCTURE.textFrame.id]);
    await h.act(() => h.client.undo());
    await waitForMembers(h, [STRUCTURE.textFrame.id, STRUCTURE.imageFrame.id]);
  });

  test("an item outside the article goes in after the chosen member, by the keyboard, with the insertion line under that member", async () => {
    covers("panel:paged.articles");
    const h = await mount();
    await h.settle();
    // A third item on the page, outside the article.
    const made = await h.mutate({
      op: "insertFrame",
      args: { pageId: STRUCTURE.page1, bounds: [520, 72, 600, 300] },
    } as never);
    const caption = (made as { payload: { createdId: { id: string } } }).payload
      .createdId.id;
    const outside = `${STRUCTURE.article}\u0000outside\u0000${caption}`;
    for (let i = 0; i < 50 && !row(h, outside); i++) await h.settle();
    const text = member(STRUCTURE.article, STRUCTURE.textFrame.id);
    // The keyboard: into the tree, down to the first member, Enter.
    await h.act(() => {
      fireEvent.focus(tree(h));
    });
    if (active(h) !== STRUCTURE.article) await key(h, "Home");
    await key(h, "ArrowDown");
    expect(active(h)).toBe(text);
    await key(h, "Enter");
    expect(row(h, text)!.hasAttribute("data-insertion-point")).toBe(true);
    // Down past the second member and the group to the caption, Enter.
    while (active(h) !== outside) await key(h, "ArrowDown");
    await key(h, "Enter");
    const add = edit(h, "add")!;
    const textLabel = row(h, text)!.textContent!.split(" · ")[0]!.trim();
    expect(add.textContent).toBe(`Add after ${textLabel}`);
    const steps = (await h.client.undoLog()).undoLen;
    add.focus();
    await h.user.keyboard("{Enter}");
    await waitForMembers(h, [
      STRUCTURE.textFrame.id,
      caption,
      STRUCTURE.imageFrame.id,
    ]);
    expect((await h.client.undoLog()).undoLen).toBe(steps + 1);
  });

  test("an article is renamed, deleted, and made from the canvas selection, one undo step each", async () => {
    covers("panel:paged.articles");
    const h = await mount();
    await h.settle();
    await h.click(row(h, STRUCTURE.article)!);
    const name = h.root.querySelector<HTMLInputElement>(
      "[data-article-name-field]",
    )!;
    await h.user.clear(name);
    await h.user.type(name, "Feature");
    await h.click(edit(h, "rename")!);
    await waitFor(h, () => articles(h).then((a) => a[0]?.name === "Feature"));
    // A new article of what the canvas has selected.
    await h.select([STRUCTURE.imageFrame]);
    const field = h.root.querySelector<HTMLInputElement>(
      "[data-new-article-name]",
    )!;
    await h.user.type(field, "Captions");
    const steps = (await h.client.undoLog()).undoLen;
    await h.click(h.root.querySelector("[data-new-article-create]")!);
    await waitFor(h, () =>
      articles(h).then(
        (a) =>
          a.length === 2 &&
          a[1]!.name === "Captions" &&
          a[1]!.members.join() === STRUCTURE.imageFrame.id,
      ),
    );
    expect((await h.client.undoLog()).undoLen).toBe(steps + 1);
    // Delete the first: its members stay on their pages.
    await h.click(row(h, STRUCTURE.article)!);
    await h.click(edit(h, "delete")!);
    await waitFor(h, () =>
      articles(h).then((a) => a.length === 1 && a[0]!.name === "Captions"),
    );
    const scene = JSON.stringify(await h.client.sceneTree());
    expect(scene).toContain(STRUCTURE.textFrame.id);
  });
});
