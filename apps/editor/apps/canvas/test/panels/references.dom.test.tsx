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

// The References family (Direct Layout 20.02–20.04) over the real engine:
// Bookmarks, Cross-references and Hyperlinks, each a panel of its own with
// one tab row over them.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { covers } from "@paged-media/test-kit";
import type {
  BookmarkSummary,
  HyperlinkSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import { cockpitActionsOf } from "@paged-media/shell";

import { BookmarksPanel } from "../../src/panels/structure/bookmarks-panel";
import { CrossReferencesPanel } from "../../src/panels/structure/cross-references-panel";
import { HyperlinksPanel } from "../../src/panels/structure/hyperlinks-panel";
import { STRUCTURE_PANELS } from "../../src/panels/structure/contributions";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { apply, richScene, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  rows,
  structureIdml,
  STRUCTURE,
  withViewport,
} from "./support/structure";

afterEach(unmountAll);

type H = PanelHarness<unknown>;

const q = <E extends Element = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<E>(sel);

async function waitFor(h: H, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !ok(); i++) {
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 10)));
  }
  if (!ok()) throw new Error("the panel never got there");
}

const pagesOf = async (h: { client: H["client"] }) =>
  (await h.client.collection("pages")) as PageSummary[];

/** A blank document with `count` pages. */
const pagesScene =
  (count: number): SceneBuilder<{ pages: string[] }> =>
  async ({ client }) => {
    if (count > 1)
      await apply(client, {
        op: "batch",
        args: {
          ops: Array.from({ length: count - 1 }, () => ({
            op: "insertPage",
            args: { afterPageId: null, masterId: null },
          })),
        },
      } as unknown as Mutation);
    const pages = (await client.collection("pages")) as PageSummary[];
    return { pages: pages.map((p) => p.selfId) };
  };

/** The PDF's outline as `[title, 1-based page]`: each outline item's
 *  `/Dest` page, found in the page tree's `/Kids`. */
function pdfOutline(bytes: Uint8Array): Array<[string, number]> {
  const text = new TextDecoder("latin1").decode(bytes);
  const kids = [...text.matchAll(/\/Kids \[([^\]]*)\]/g)]
    .map((m) => [...m[1]!.matchAll(/(\d+) 0 R/g)].map((r) => Number(r[1])))
    .reduce((a, b) => (b.length > a.length ? b : a), [] as number[]);
  const out: Array<[string, number]> = [];
  for (const chunk of text.split("endobj")) {
    const title = /\/Title \(([^)]*)\)/.exec(chunk);
    const dest = /\/Dest \[(\d+) 0 R/.exec(chunk);
    if (title && dest) out.push([title[1]!, kids.indexOf(Number(dest[1])) + 1]);
  }
  return out;
}

/** Page 6 carries "paper archive" and "Sources", both linked to one
 *  address, and "Read", linked to page 94 (of 94). */
const linksScene: SceneBuilder<{
  pages: string[];
  storyId: string;
  text: string;
}> = async (ctx) => {
  const { client } = ctx;
  const { pages } = await pagesScene(94)(ctx);
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId: pages[5]!, bounds: [72, 72, 300, 500] },
  } as Mutation);
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
  }>;
  const storyId = stories[stories.length - 1]!.selfId;
  const text = "Read the paper archive and the Sources.";
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  } as Mutation);
  const link = (start: number, end: number, extra: object) =>
    apply(client, {
      op: "insertHyperlink",
      args: { storyId, start, end, url: "", ...extra },
    } as Mutation);
  await link(9, 22, { url: "https://example.org/paper" });
  await link(31, 38, { url: "https://example.org/paper" });
  await link(0, 4, { page: pages[93]! });
  return { pages, storyId, text };
};

const storyText = async (h: H, storyId: string) => {
  const reply = await h.client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  });
  if (reply.kind !== "storyContentResult" || !reply.payload.content)
    throw new Error("no story");
  return reply.payload.content.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
};

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

/** Ten pages with a face, so the text lays out and each paragraph has its
 *  page: a "Feature title" heading, "The shape of paper", on page 6, and
 *  on page 3 the sentence a reference to it goes into. */
const foldReferenceScene: SceneBuilder<{
  pages: string[];
  heading: string;
  source: string;
}> = async (ctx) => {
  const { client } = ctx;
  const { pages } = await pagesScene(10)(ctx);
  await client.registerFont("Inter", inter);
  await apply(client, {
    op: "createParagraphStyle",
    args: { selfId: "ParagraphStyle/Feature title", name: "Feature title" },
  } as Mutation);
  const frame = async (page: string, text: string) => {
    const made = await apply(client, {
      op: "insertTextFrame",
      args: { pageId: page, bounds: [72, 72, 300, 500] },
    } as Mutation);
    const frameId = (made.createdId as { id: string }).id;
    const stories = (await client.collection("stories")) as Array<{
      selfId: string;
      frames: string[];
    }>;
    const storyId = stories.find((x) => x.frames.includes(frameId))!.selfId;
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text },
    } as Mutation);
    await apply(client, {
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..${text.length}`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
    return storyId;
  };
  const heading = await frame(pages[5]!, "The shape of paper\nBody text.");
  await apply(client, {
    op: "applyStyle",
    args: {
      storyId: heading,
      start: 0,
      end: 5,
      style: "ParagraphStyle/Feature title",
      scope: "paragraph",
    },
  } as Mutation);
  const source = await frame(pages[2]!, "Read about the fold (), then begin.");
  return { pages, heading, source };
};

/** Every way the page could reach the network, counted. */
function watchRequests(): { count: () => number; restore: () => void } {
  let n = 0;
  const g = globalThis as unknown as {
    fetch: unknown;
    open: unknown;
    XMLHttpRequest?: { prototype: { open: unknown } };
    navigator: { sendBeacon?: unknown };
  };
  const saved = {
    fetch: g.fetch,
    open: window.open,
    xhr: g.XMLHttpRequest?.prototype.open,
    beacon: g.navigator.sendBeacon,
  };
  const count = () => {
    n++;
    return null;
  };
  g.fetch = count;
  window.open = count as never;
  if (g.XMLHttpRequest) g.XMLHttpRequest.prototype.open = count;
  g.navigator.sendBeacon = count;
  return {
    count: () => n,
    restore() {
      g.fetch = saved.fetch;
      window.open = saved.open;
      if (g.XMLHttpRequest) g.XMLHttpRequest.prototype.open = saved.xhr;
      g.navigator.sendBeacon = saved.beacon;
    },
  };
}

describe("References family", () => {
  test("each member carries one tab row naming the three; a tab opens its panel where this one was", async () => {
    covers("panel:paged.hyperlinks");
    const h = await mountPanel(HyperlinksPanel, {
      id: "paged.hyperlinks",
      registries: (r) => {
        r.panels.register(STRUCTURE_PANELS.bookmarks);
        r.panels.register(STRUCTURE_PANELS.crossReferences);
      },
    });
    await waitFor(h, () => q(h, '[data-panel-family="references"]') !== null);
    const tabs = [
      ...h.root.querySelectorAll<HTMLElement>(
        '[data-panel-family="references"] [role="tab"]',
      ),
    ].map((t) => [t.textContent, t.getAttribute("aria-selected")]);
    expect(tabs).toEqual([
      ["Bookmarks", "false"],
      ["Cross-references", "false"],
      ["Hyperlinks", "true"],
    ]);
    const opened: string[] = [];
    const closed: string[] = [];
    Object.assign(cockpitActionsOf(h.scope), {
      openPanel: (id: string) => opened.push(id),
      closeTab: (id: string) => closed.push(id),
    });
    await h.click(q(h, '[data-family-member="paged.bookmarks"]')!);
    expect(opened).toEqual(["paged.bookmarks"]);
    expect(closed).toEqual(["paged.hyperlinks"]);
  });
});

describe("Bookmarks", () => {
  test("DL-20.02 — Move page 6 to position 10: the bookmark shows page 10 in the panel and the exported PDF outline goes to page 10; deleting the page flags it Missing", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, {
      id: "paged.bookmarks",
      scene: pagesScene(10),
    });
    const [page6] = [h.scene.pages[5]!];
    await h.mutate({
      op: "createBookmark",
      args: { name: "Feature", page: page6 },
    } as Mutation);
    await waitFor(h, () => rows(h.root).length === 1);
    expect(rows(h.root)[0]).toMatchObject({
      primary: "Feature",
      secondary: "→ Page 6",
      badge: null,
    });

    await h.mutate({
      op: "movePage",
      args: { page: page6, after: h.scene.pages[9]! },
    } as Mutation);
    await waitFor(h, () => rows(h.root)[0]?.secondary === "→ Page 10");
    expect((await pagesOf(h))[9]!.selfId).toBe(page6);

    const pdf = await h.client.exportPdf({
      standard: "pdf17",
      bookmarks: true,
    } as never);
    expect(pdfOutline(pdf.bytes)).toEqual([["Feature", 10]]);

    await h.mutate({ op: "deletePage", args: { pageId: page6 } } as Mutation);
    await waitFor(h, () => rows(h.root)[0]?.badge === "Missing");
    expect(rows(h.root)[0]).toMatchObject({
      primary: "Feature",
      secondary: "Its page is gone",
      badge: "Missing",
    });
    // The export leaves it out, and the panel says so where it says what
    // the export does with the bookmarks.
    const after = await h.client.exportPdf({
      standard: "pdf17",
      bookmarks: true,
    } as never);
    expect(pdfOutline(after.bytes)).toEqual([]);
  });

  test("Bookmark this view adds the page on screen, named after its heading unless a name is typed", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, {
      id: "paged.bookmarks",
      document: structureIdml({ headings: true }),
    });
    await withViewport(h);
    const name = () => q<HTMLInputElement>(h, "[data-bookmark-name]")!;
    await waitFor(h, () => name()?.placeholder === "Chapter One");
    let from = h.mark();
    await h.click(q(h, "[data-add-bookmark]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "createBookmark",
        args: { name: "Chapter One", page: STRUCTURE.page1 },
      },
    ] as never);
    await waitFor(h, () => rows(h.root).length === 1);
    expect(rows(h.root)[0]).toMatchObject({
      primary: "Chapter One",
      secondary: "→ Page sp1",
    });
    expect(q(h, "[data-reference-outcome]")!.textContent).toBe(
      "Bookmarked page sp1.",
    );

    await h.typeInto(name(), "Opening");
    from = h.mark();
    await h.click(q(h, "[data-add-bookmark]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "createBookmark",
        args: { name: "Opening", page: STRUCTURE.page1 },
      },
    ] as never);
  });

  test("a chosen bookmark goes to its page, is renamed and deleted; a nested one sits under its parent", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, {
      id: "paged.bookmarks",
      scene: pagesScene(2),
    });
    const [p1, p2] = h.scene.pages as [string, string];
    await h.mutate({
      op: "createBookmark",
      args: { name: "Part", page: p1 },
    } as Mutation);
    const part = (
      (await h.client.collection("bookmarks")) as BookmarkSummary[]
    )[0]!.selfId;
    await h.mutate({
      op: "createBookmark",
      args: { name: "Chapter", page: p2, parent: part },
    } as Mutation);
    await waitFor(h, () => rows(h.root).length === 2);
    expect(rows(h.root).map((r) => [r.primary, r.secondary])).toEqual([
      ["Part", "→ Page 1"],
      ["Chapter", "→ Page 2"],
    ]);
    const went: string[] = [];
    pageDoorsOf(h.scope).setPageGoTo((id) => {
      went.push(id);
      return true;
    });
    await h.click(q(h, `[data-list-row="${part}"]`)!);
    expect(q(h, "[data-delete-bookmark]")!.textContent).toBe(
      "Delete with the bookmark under it",
    );
    await h.click(q(h, "[data-go-to-bookmark]")!);
    expect(went).toEqual([p1]);

    await h.typeInto(
      q<HTMLInputElement>(h, "[data-bookmark-rename-field]")!,
      "Book",
    );
    let from = h.mark();
    await h.click(q(h, "[data-rename-bookmark]")!);
    expect(h.mutations(from)).toEqual([
      { op: "renameBookmark", args: { bookmarkId: part, name: "Book" } },
    ] as never);
    await waitFor(h, () => rows(h.root)[0]?.primary === "Book");

    from = h.mark();
    await h.click(q(h, "[data-delete-bookmark]")!);
    expect(h.mutations(from)).toEqual([
      { op: "deleteBookmark", args: { bookmarkId: part } },
    ] as never);
    await waitFor(h, () => q(h, "[data-empty-bookmarks]") !== null);
  });

  test("a Missing bookmark with nothing under it points at the page on screen in one undo step", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, {
      id: "paged.bookmarks",
      scene: pagesScene(2),
    });
    await withViewport(h);
    const [p1, p2] = h.scene.pages as [string, string];
    await h.mutate({
      op: "createBookmark",
      args: { name: "Gone", page: p2 },
    } as Mutation);
    await h.mutate({ op: "deletePage", args: { pageId: p2 } } as Mutation);
    await waitFor(h, () => rows(h.root)[0]?.badge === "Missing");
    const id = rows(h.root)[0]!.key;
    await h.click(q(h, `[data-list-row="${id}"]`)!);
    expect(q(h, "[data-go-to-bookmark]")).toBeNull();
    expect(q(h, "[data-retarget-bookmark]")!.textContent).toBe(
      "Point at page 1",
    );
    const from = h.mark();
    await h.click(q(h, "[data-retarget-bookmark]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            { op: "deleteBookmark", args: { bookmarkId: id } },
            {
              op: "createBookmark",
              args: { name: "Gone", page: p1, index: 0 },
            },
          ],
        },
      },
    ] as never);
    await waitFor(h, () => rows(h.root)[0]?.secondary === "→ Page 1");
    expect(rows(h.root)[0]!.badge).toBeNull();
  });

  test("a Missing bookmark with bookmarks under it says why it cannot be re-aimed here", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, {
      id: "paged.bookmarks",
      scene: pagesScene(2),
    });
    await withViewport(h);
    const [p1, p2] = h.scene.pages as [string, string];
    await h.mutate({
      op: "createBookmark",
      args: { name: "Gone", page: p2 },
    } as Mutation);
    const gone = (
      (await h.client.collection("bookmarks")) as BookmarkSummary[]
    )[0]!.selfId;
    await h.mutate({
      op: "createBookmark",
      args: { name: "Child", page: p1, parent: gone },
    } as Mutation);
    await h.mutate({ op: "deletePage", args: { pageId: p2 } } as Mutation);
    await waitFor(h, () => rows(h.root)[0]?.badge === "Missing");
    await h.click(q(h, `[data-list-row="${gone}"]`)!);
    expect(q(h, "[data-retarget-bookmark]")).toBeNull();
    expect(q(h, "[data-retarget-gated]")!.textContent).toContain(
      "needs an engine operation this version does not have",
    );
  });

  test("the panel says what the PDF export does with the bookmarks and leads to its options", async () => {
    covers("panel:paged.bookmarks");
    const h = await mountPanel(BookmarksPanel, { id: "paged.bookmarks" });
    await waitFor(h, () => q(h, "[data-bookmarks-pdf]") !== null);
    expect(
      q(h, "[data-bookmarks-pdf]")!.getAttribute("data-bookmarks-pdf"),
    ).toBe("off");
    expect(q(h, "[data-bookmarks-pdf]")!.textContent).toContain(
      "The PDF export leaves the bookmarks out: Bookmarks is off in its options.",
    );
    const calls = h.spyCommand("paged.file.exportPdf");
    await h.click(q(h, "[data-pdf-options]")!);
    expect(calls).toHaveLength(1);
  });
});

describe("Hyperlinks", () => {
  test("DL-20.04 — Edit the page-6 link's address offline: both labels and the page-94 destination stay as they were, and nothing is requested", async () => {
    covers("panel:paged.hyperlinks");
    const h = await mountPanel(HyperlinksPanel, {
      id: "paged.hyperlinks",
      scene: linksScene,
    });
    const before = (await h.client.collection(
      "hyperlinks",
    )) as HyperlinkSummary[];
    const [archive, sources, back] = before as [
      HyperlinkSummary,
      HyperlinkSummary,
      HyperlinkSummary,
    ];
    await waitFor(h, () => rows(h.root).length === 3);
    expect(rows(h.root).map((r) => r.secondary)).toEqual([
      "→ https://example.org/paper · 2 links",
      "→ https://example.org/paper · 2 links",
      "→ Page 94",
    ]);

    const requests = watchRequests();
    try {
      await h.click(q(h, `[data-list-row="${archive.selfId}"]`)!);
      expect(
        q(h, "[data-same-destination]")!.getAttribute("data-same-destination"),
      ).toBe("2");
      expect(q<HTMLInputElement>(h, "[data-scope-one]")!.checked).toBe(true);
      await h.typeInto(
        q<HTMLInputElement>(h, "[data-link-address]")!,
        "https://example.org/archive",
      );
      expect(q(h, "[data-address-check]")!.textContent).toBe(
        "Valid address format. Site availability has not been checked.",
      );
      const from = h.mark();
      await h.click(q(h, "[data-update-link]")!);
      expect(h.mutations(from)).toEqual([
        {
          op: "editHyperlink",
          args: {
            hyperlinkId: archive.selfId,
            url: "https://example.org/archive",
          },
        },
      ] as never);
      await waitFor(h, () =>
        (rows(h.root)[0]?.secondary ?? "").includes("/archive"),
      );
      expect(requests.count()).toBe(0);
    } finally {
      requests.restore();
    }

    const after = (await h.client.collection(
      "hyperlinks",
    )) as HyperlinkSummary[];
    const now = new Map(after.map((l) => [l.selfId, l]));
    expect(now.get(archive.selfId)!.destinationUrl).toBe(
      "https://example.org/archive",
    );
    // Both labels: the linked words and each link's source are as they
    // were, and so is the other link to the old address.
    expect(await storyText(h, h.scene.storyId)).toBe(h.scene.text);
    for (const l of before) {
      expect(now.get(l.selfId)!.source).toBe(l.source);
      expect(now.get(l.selfId)!.name).toBe(l.name);
    }
    expect(now.get(sources.selfId)!.destinationUrl).toBe(
      "https://example.org/paper",
    );
    // The page-94 destination is untouched.
    expect(now.get(back.selfId)!.destination).toBe(back.destination);
    expect(now.get(back.selfId)!.destinationPage).toBe(h.scene.pages[93]!);
    expect(rows(h.root).map((r) => r.secondary)).toEqual([
      "→ https://example.org/archive",
      "→ https://example.org/paper",
      "→ Page 94",
    ]);
  });

  test("the selected words become a link: seeded text, a checked address, or a page", async () => {
    covers("panel:paged.hyperlinks");
    const h = await mountPanel(HyperlinksPanel, {
      id: "paged.hyperlinks",
      scene: richScene,
    });
    await waitFor(h, () => q(h, "[data-select-words]") !== null);
    await h.selectText(h.scene.storyId, 6, 11);
    await waitFor(h, () =>
      (q(h, "[data-link-text]")?.textContent ?? "").includes("world"),
    );
    expect(q(h, "[data-link-text]")!.textContent).toBe("Link text: “world”");
    const address = q<HTMLInputElement>(
      h,
      "[data-new-link] [data-link-address]",
    )!;
    await h.typeInto(address, "example.org");
    expect(
      q(h, "[data-new-link] [data-address-check]")!.getAttribute(
        "data-address-check",
      ),
    ).toBe("invalid");
    expect(q<HTMLButtonElement>(h, "[data-create-link]")!.disabled).toBe(true);
    await h.typeInto(address, "https://example.org/world");
    expect(q(h, "[data-new-link] [data-address-check]")!.textContent).toBe(
      "Valid address format. Site availability has not been checked.",
    );
    let from = h.mark();
    await h.click(q(h, "[data-create-link]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "insertHyperlink",
        args: {
          storyId: h.scene.storyId,
          start: 6,
          end: 11,
          url: "https://example.org/world",
        },
      },
    ] as never);
    await waitFor(h, () => rows(h.root).length === 2);

    // To a page: the select names pages by their folio.
    await h.selectText(h.scene.storyId, 12, 18);
    await waitFor(h, () =>
      (q(h, "[data-link-text]")?.textContent ?? "").includes("Second"),
    );
    await h.choose(q(h, "[data-new-link] [data-link-kind]")!, "page");
    await h.choose(q(h, "[data-new-link] [data-link-page]")!, h.scene.page2Id);
    from = h.mark();
    await h.click(q(h, "[data-create-link]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "insertHyperlink",
        args: {
          storyId: h.scene.storyId,
          // Character offsets: a paragraph break takes none.
          start: 11,
          end: 17,
          url: "",
          page: h.scene.page2Id,
        },
      },
    ] as never);
    // An anchor is no choice here, and the reason is in words.
    const anchor = q<HTMLOptionElement>(
      h,
      '[data-new-link] [data-link-kind] option[value="anchor"]',
    )!;
    expect(anchor.disabled).toBe(true);
    expect(q(h, "[data-new-link] [data-anchor-gated]")!.textContent).toContain(
      "the engine has no operation that aims a link at an anchor",
    );
  });

  test("a change can go to every link to the same place in one step; Open site opens only on a click; Delete removes the link", async () => {
    covers("panel:paged.hyperlinks");
    const h = await mountPanel(HyperlinksPanel, {
      id: "paged.hyperlinks",
      scene: async (ctx) => {
        const rich = await richScene(ctx);
        await apply(ctx.client, {
          op: "insertHyperlink",
          args: {
            storyId: rich.storyId,
            start: 12,
            end: 18,
            url: "https://example.com",
          },
        } as Mutation);
        return rich;
      },
    });
    await waitFor(h, () => rows(h.root).length === 2);
    const links = (await h.client.collection(
      "hyperlinks",
    )) as HyperlinkSummary[];
    const opened: unknown[][] = [];
    const open = window.open;
    window.open = ((...args: unknown[]) => {
      opened.push(args);
      return null;
    }) as never;
    try {
      await h.click(q(h, `[data-list-row="${links[0]!.selfId}"]`)!);
      expect(opened).toEqual([]);
      await h.click(q(h, "[data-open-site]")!);
      expect(opened).toEqual([
        ["https://example.com", "_blank", "noopener,noreferrer"],
      ]);
    } finally {
      window.open = open;
    }
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-link-detail] [data-link-address]")!,
      "https://example.net",
    );
    await h.click(q(h, "[data-scope-all]")!);
    let from = h.mark();
    await h.click(q(h, "[data-update-link]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: links.map((l) => ({
            op: "editHyperlink",
            args: { hyperlinkId: l.selfId, url: "https://example.net" },
          })),
        },
      },
    ] as never);
    await waitFor(h, () =>
      rows(h.root).every((r) => (r.secondary ?? "").includes("example.net")),
    );

    await h.click(q(h, `[data-list-row="${links[1]!.selfId}"]`)!);
    from = h.mark();
    await h.click(q(h, "[data-delete-link]")!);
    expect(h.mutations(from)).toEqual([
      { op: "deleteHyperlink", args: { hyperlinkId: links[1]!.selfId } },
    ] as never);
    await waitFor(h, () => rows(h.root).length === 1);
  });
});

describe("Cross-references", () => {
  const mountXref = () =>
    mountPanel(CrossReferencesPanel, {
      id: "paged.cross-references",
      document: structureIdml({ headings: true }),
    });
  const targets = (h: H) =>
    [...h.root.querySelectorAll<HTMLElement>("[data-xref-target]")].map(
      (t) => t.querySelector("span")!.textContent,
    );

  test("a read that fails says so with the engine's words and Retry reads again", async () => {
    covers("panel:paged.cross-references");
    const h = await mountPanel(CrossReferencesPanel, {
      id: "paged.cross-references",
      document: structureIdml(),
    });
    await waitFor(
      h,
      () => q(h, '[data-cross-references-panel="ready"]') !== null,
    );
    const client = h.client as unknown as {
      collection: (name: string) => Promise<unknown>;
    };
    const read = client.collection.bind(client);
    client.collection = (name) =>
      name === "crossReferences"
        ? Promise.reject(new Error("the worker went away"))
        : read(name);
    // A change to the document reads the collection again.
    await h.mutate({
      op: "createBookmark",
      args: { name: "Again", page: STRUCTURE.page1 },
    } as Mutation);
    await waitFor(h, () => q(h, "[data-panel-load-failed]") !== null);
    expect(q(h, "[data-panel-load-failed]")!.textContent).toContain(
      "The cross-references could not be read.",
    );
    expect(q(h, "[data-panel-load-failed]")!.textContent).toContain(
      "the worker went away",
    );
    client.collection = read;
    await h.click(q(h, "[data-panel-retry]")!);
    await waitFor(
      h,
      () => q(h, '[data-cross-references-panel="ready"]') !== null,
    );
    expect(rows(h.root).map((r) => r.primary)).toEqual(["See the photo"]);
  });
  test("Refer to… keeps the insertion point while browsing, previews the result inline, and inserts the prefix and the reference in one step", async () => {
    covers("panel:paged.cross-references");
    const h = await mountXref();
    await waitFor(h, () => targets(h).length === 2);
    expect(targets(h)).toEqual(["Chapter One", "Section A"]);
    expect(q(h, "[data-place-cursor]")).not.toBeNull();
    expect(
      q<HTMLButtonElement>(h, "[data-insert-cross-reference]")!.disabled,
    ).toBe(true);

    await h.caret(STRUCTURE.story, 0);
    await waitFor(h, () => q(h, "[data-kept-insertion]") !== null);
    // Browsing: the search, and the text cursor gone.
    await h.typeInto(q<HTMLInputElement>(h, "[data-xref-search]")!, "section");
    expect(targets(h)).toEqual(["Section A"]);
    await h.click(q(h, '[data-xref-target="h:sstory:2"]')!);
    expect(q(h, "[data-xref-preview]")!.textContent).toBe(
      "Reads: see page sp1",
    );
    await h.leaveText();
    expect(q(h, "[data-kept-insertion]")).not.toBeNull();

    const from = h.mark();
    await h.click(q(h, "[data-insert-cross-reference]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            {
              op: "insertText",
              args: { storyId: STRUCTURE.story, offset: 0, text: "see page " },
            },
            {
              op: "insertCrossReference",
              args: {
                storyId: STRUCTURE.story,
                offset: 0,
                contentOffset: 9,
                target: { storyId: STRUCTURE.story, paragraph: 2 },
                referTo: "pageNumber",
                hyperlink: true,
              },
            },
          ],
        },
      },
    ] as never);
    expect(q(h, "[data-reference-outcome]")!.textContent).toBe(
      "The cross-reference was inserted.",
    );
    expect((await storyText(h, STRUCTURE.story)).startsWith("see page ")).toBe(
      true,
    );
  });

  test("the prefix and the kind are the user's; as text the preview reads the heading", async () => {
    covers("panel:paged.cross-references");
    const h = await mountXref();
    await waitFor(h, () => targets(h).length === 2);
    await h.click(q(h, '[data-xref-target="h:sstory:0"]')!);
    await h.choose(q(h, "[data-refer-to]")!, "text");
    expect(q(h, "[data-xref-preview]")!.textContent).toBe(
      "Reads: see Chapter One",
    );
    await h.typeInto(q<HTMLInputElement>(h, "[data-xref-prefix]")!, "cf. ");
    expect(q(h, "[data-xref-preview]")!.textContent).toBe(
      "Reads: cf. Chapter One",
    );
  });

  test("Show page visits the target and Back returns to the insertion point", async () => {
    covers("panel:paged.cross-references");
    const h = await mountXref();
    const went: string[] = [];
    const revealed: unknown[] = [];
    pageDoorsOf(h.scope).setPageGoTo((id) => {
      went.push(id);
      return true;
    });
    pageDoorsOf(h.scope).setTextReveal(async (range, select) => {
      revealed.push([range, select]);
      return true;
    });
    await waitFor(h, () => targets(h).length === 2);
    await h.caret(STRUCTURE.story, 4);
    await h.click(q(h, '[data-xref-target="h:sstory:0"]')!);
    expect(q(h, "[data-xref-back]")).toBeNull();
    await h.click(q(h, "[data-xref-visit]")!);
    expect(went).toEqual([STRUCTURE.page1]);
    await h.click(q(h, "[data-xref-back]")!);
    expect(revealed).toEqual([
      [{ storyId: STRUCTURE.story, start: 4, end: 4 }, true],
    ]);
    expect(q(h, "[data-xref-back]")).toBeNull();
  });

  test("DL-20.03 — Preview page 6, insert at page 3 and repaginate the heading to page 8: Refresh changes the rendered number to 8 and keeps the prefix and the surrounding text", async () => {
    covers("panel:paged.cross-references");
    const h = await mountPanel(CrossReferencesPanel, {
      id: "paged.cross-references",
      scene: foldReferenceScene,
    });
    const { pages, source } = h.scene as {
      pages: string[];
      source: string;
    };
    const went: string[] = [];
    const revealed: unknown[] = [];
    pageDoorsOf(h.scope).setPageGoTo((id) => {
      went.push(id);
      return true;
    });
    pageDoorsOf(h.scope).setTextReveal(async (range, select) => {
      revealed.push([range, select]);
      return true;
    });
    const heading = () =>
      [...h.root.querySelectorAll<HTMLElement>("[data-xref-target]")].find(
        (t) => t.textContent?.startsWith("The shape of paper"),
      ) ?? null;
    await waitFor(h, () => heading() !== null);
    expect(heading()!.textContent).toBe("The shape of paperHeading · page 6");

    // The insertion point on page 3, inside the brackets.
    const at = "Read about the fold (".length;
    await h.caret(source, at);
    await waitFor(h, () => q(h, "[data-kept-insertion]") !== null);
    await h.click(heading()!);
    expect(q(h, "[data-xref-preview]")!.textContent).toBe("Reads: see page 6");
    // Preview page 6 and come back: the insertion point is kept.
    await h.click(q(h, "[data-xref-visit]")!);
    expect(went).toEqual([pages[5]!]);
    await h.leaveText();
    await h.click(q(h, "[data-xref-back]")!);
    expect(revealed).toEqual([[{ storyId: source, start: at, end: at }, true]]);
    await h.click(q(h, "[data-insert-cross-reference]")!);
    expect(await storyText(h, source)).toBe(
      "Read about the fold (see page 6), then begin.",
    );
    const reference = () =>
      rows(h.root).find((r) => r.primary === "Page of The shape of paper") ??
      null;
    await waitFor(h, () => reference() !== null);
    expect(reference()).toMatchObject({
      secondary: "Reads “6” · page 3 · to The shape of paper, page 6",
      badge: null,
    });

    // Repaginate: the heading's page goes to position 8.
    await h.mutate({
      op: "movePage",
      args: { page: pages[5]!, after: pages[7]! },
    } as Mutation);
    await waitFor(h, () => reference()?.badge === "Out of date");
    expect(reference()!.secondary).toBe(
      "Reads “6” · page 3 · to The shape of paper, page 8",
    );
    expect(await storyText(h, source)).toBe(
      "Read about the fold (see page 6), then begin.",
    );

    // Refresh: the number the page prints is 8; the prefix and the words
    // around it stay.
    const undoBefore = (await h.client.undoLog()).undoLen;
    await h.click(q(h, "[data-update-cross-references]")!);
    await waitFor(h, () => q(h, "[data-reference-outcome]") !== null);
    expect(q(h, "[data-reference-outcome]")!.textContent).toBe(
      "The cross-references were updated.",
    );
    expect(await storyText(h, source)).toBe(
      "Read about the fold (see page 8), then begin.",
    );
    const fields = await h.client.lookup({
      kind: "textFields",
      storyId: source,
    });
    expect(
      fields.kind === "textFields" ? fields.answer.map((f) => f.printed) : null,
    ).toEqual([[{ pageId: pages[2]!, value: "8" }]]);
    await waitFor(h, () => reference()?.badge === null);
    expect(reference()!.secondary).toBe(
      "Reads “8” · page 3 · to The shape of paper, page 8",
    );
    // One undo step.
    expect((await h.client.undoLog()).undoLen).toBe(undoBefore + 1);
  });

  test("Update cross-references rewrites the sources from their destinations", async () => {
    covers("panel:paged.cross-references");
    const h = await mountPanel(CrossReferencesPanel, {
      id: "paged.cross-references",
      document: structureIdml(),
    });
    await waitFor(h, () => q(h, "[data-update-cross-references]") !== null);
    const from = h.mark();
    await h.click(q(h, "[data-update-cross-references]")!);
    // Its writes share one coalesce key: one undo step.
    expect(
      h
        .sent("mutateCoalesced", from)
        .map((m) => (m.payload as { mutation: unknown }).mutation),
    ).toEqual([{ op: "updateCrossReferences", args: {} }]);
    await waitFor(h, () => q(h, "[data-reference-outcome]") !== null);
  });
});
