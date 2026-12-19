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

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { ArticleSummary, ElementId, Mutation } from "@paged-media/client";

import { ArticlesPanel } from "../../src/panels/structure/articles-panel";
import { apply, newestStory, type SceneBuilder } from "./fixtures";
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

/** Direct Layout 20.01's page: "Main story" threaded over two columns
 *  (a paragraph in each), a "Side caption" text frame and a graphic frame
 *  "Paper fold"; the article "Feature" holds Main story's first column,
 *  then Paper fold. */
interface FeatureScene {
  article: string;
  main: string;
  second: string;
  caption: string;
  fold: string;
}

const featureScene: SceneBuilder<FeatureScene> = async ({ client, handle }) => {
  await client.registerFont(
    "Inter",
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  const pageId = handle.pageIds[0];
  const insert = async (op: string, bounds: number[]) =>
    (await apply(client, { op, args: { pageId, bounds } } as Mutation))
      .createdId!;
  const name = (id: ElementId, value: string) =>
    apply(client, {
      op: "setElementProperty",
      args: { elementId: id, path: "itemName", value: { type: "text", value } },
    } as Mutation);
  const fill = async (body: string) => {
    const storyId = await newestStory(client);
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text: body },
    } as Mutation);
    await apply(client, {
      op: "setElementProperty",
      args: {
        elementId: {
          kind: "storyRange",
          id: { story_id: storyId, start: 0, end: body.length },
        },
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
  };
  const main = await insert("insertTextFrame", [72, 72, 300, 290]);
  await fill(
    "The first column of the main story. ".repeat(40) +
      "\n" +
      "The second column of the main story.",
  );
  const second = await insert("insertTextFrame", [72, 322, 300, 540]);
  await apply(client, {
    op: "linkFrames",
    args: { from: String(main.id), to: String(second.id) },
  } as Mutation);
  const caption = await insert("insertTextFrame", [340, 72, 400, 290]);
  await fill("A side caption.");
  const fold = await insert("insertFrame", [340, 322, 520, 540]);
  await name(main, "Main story");
  await name(second, "Main story, column 2");
  await name(caption, "Side caption");
  await name(fold, "Paper fold");
  const made = await apply(client, {
    op: "createArticle",
    args: { name: "Feature", members: [String(main.id), String(fold.id)] },
  } as Mutation);
  const articles = (await client.collection("articles")) as ArticleSummary[];
  void made;
  return {
    article: articles[0]!.selfId,
    main: String(main.id),
    second: String(second.id),
    caption: String(caption.id),
    fold: String(fold.id),
  };
};

/** A tagged PDF's reading order: each article's `/T` and what it holds
 *  in order — `Story:<the columns its text stands in>` (`left` of x 300,
 *  `right` of it, from the glyphs its paragraphs mark), or
 *  `Figure:<its /Alt>`. */
function readingOrder(bytes: Uint8Array): Array<[string, string[]]> {
  const pdf = new TextDecoder("latin1").decode(bytes);
  const object = (n: number) => {
    const at = pdf.indexOf(`\n${n} 0 obj`);
    if (at < 0) throw new Error(`no object ${n}`);
    return pdf.slice(at, pdf.indexOf("endobj", at));
  };
  const refs = (dict: string) => {
    const k = /\/K\s*(\[[^\]]*\]|\d+ 0 R)/.exec(dict)?.[1] ?? "";
    return [...k.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  };
  const mcids = (dict: string) => {
    const k = /\/K\s*(\[[^\]]*\]|\d+)/.exec(dict)?.[1] ?? "";
    return [...k.replace(/\d+ 0 R/g, "").matchAll(/\d+/g)].map(Number);
  };
  const kind = (dict: string) => /\/S\s*\/(\w+)/.exec(dict)?.[1] ?? "";
  const field = (dict: string, key: string) =>
    new RegExp(`/${key}\\s*\\(([^)]*)\\)`).exec(dict)?.[1] ?? "";
  // Each marked-content id's glyph origins (x) in the page streams.
  const glyphs = new Map<number, number[]>();
  for (const m of pdf.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const raw = bytes.subarray(start, pdf.indexOf("endstream", start));
    let text: string;
    try {
      text = new TextDecoder("latin1").decode(inflateSync(raw));
    } catch {
      continue;
    }
    let mcid: number | null = null;
    for (const t of text.matchAll(
      /\/MCID (\d+)\s*>>\s*BDC|EMC|1 0 0 -1 ([-\d.]+) [-\d.]+ Tm/g,
    )) {
      if (t[1] !== undefined) mcid = Number(t[1]);
      else if (t[0] === "EMC") mcid = null;
      else if (mcid !== null)
        glyphs.set(mcid, [...(glyphs.get(mcid) ?? []), Number(t[2])]);
    }
  }
  const columns = (story: string) => {
    const xs = refs(story).flatMap((p) =>
      mcids(object(p)).flatMap((id) => glyphs.get(id) ?? []),
    );
    return [
      ...(xs.some((x) => x < 300) ? ["left"] : []),
      ...(xs.some((x) => x >= 300) ? ["right"] : []),
    ].join("+");
  };
  const ids = [...pdf.matchAll(/\n(\d+) 0 obj/g)].map((m) => Number(m[1]));
  const document = ids.find((n) => kind(object(n)) === "Document");
  if (document === undefined) throw new Error("no Document element");
  return refs(object(document)).map((a) => {
    const article = object(a);
    return [
      field(article, "T"),
      refs(article).map((k) => {
        const e = object(k);
        return kind(e) === "Figure"
          ? `Figure:${field(e, "Alt")}`
          : `${kind(e)}:${columns(e)}`;
      }),
    ];
  });
}

describe("Direct Layout 20.01", () => {
  test("DL-20.01 — Side caption goes in after Main story by the keyboard; in a tagged PDF that reads by the articles, both columns precede the caption and Paper fold follows it", async () => {
    covers("panel:paged.articles");
    const h = (await mountPanel(ArticlesPanel, {
      id: "paged.articles",
      scene: featureScene,
    })) as PanelHarness<FeatureScene>;
    const { article, main, caption, fold } = h.scene;
    const outside = `${article}\u0000outside\u0000${caption}`;
    for (let i = 0; i < 50 && !row(h, outside); i++) await h.settle();
    const first = member(article, main);
    await h.act(() => {
      fireEvent.focus(tree(h));
    });
    if (active(h) !== article) await key(h, "Home");
    while (active(h) !== first) await key(h, "ArrowDown");
    await key(h, "Enter");
    expect(row(h, first)!.hasAttribute("data-insertion-point")).toBe(true);
    while (active(h) !== outside) await key(h, "ArrowDown");
    await key(h, "Enter");
    // The button names the member it adds after as the tree's row does.
    const add = edit(h, "add")!;
    const mainLabel = row(h, first)!.textContent!.split(" · ")[0]!.trim();
    expect(add.textContent).toBe(`Add after ${mainLabel}`);
    add.focus();
    await h.user.keyboard("{Enter}");
    await waitForMembers(h, [main, caption, fold]);

    // The main story's two paragraphs stand one in each column.
    const lines = (
      await h.client.lineEvidence({ story: await storyOf(h, main) })
    ).lines;
    expect(new Set(lines.map((l) => l.frameId))).toEqual(
      new Set([main, h.scene.second]),
    );
    expect(lines.at(-1)!.frameId).toBe(h.scene.second);

    const pdf = await h.client.exportPdf({
      tagged: true,
      articlesReadingOrder: true,
    } as never);
    // Main story's text in both columns, then the caption, then the fold.
    expect(readingOrder(pdf.bytes)).toEqual([
      ["Feature", ["Story:left+right", "Story:left", "Figure:Paper fold"]],
    ]);
    // Off: one article of every story in the document's order.
    const plain = await h.client.exportPdf({ tagged: true } as never);
    expect(readingOrder(plain.bytes)).toEqual([
      ["", ["Story:left+right", "Story:left"]],
    ]);
  });
});

/** The story a text frame holds. */
async function storyOf(h: PanelHarness<unknown>, frame: string) {
  const stories = (await h.client.collection("stories")) as Array<{
    selfId: string;
    frames?: string[];
  }>;
  return stories.find((s) => s.frames?.includes(frame))?.selfId ?? "";
}
