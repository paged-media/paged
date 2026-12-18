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
import { covers } from "@paged-media/test-kit";
import type {
  HyperlinkSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import { cockpitActionsOf } from "@paged-media/shell";

import { HyperlinksPanel } from "../../src/panels/structure/hyperlinks-panel";
import { STRUCTURE_PANELS } from "../../src/panels/structure/contributions";
import { apply, richScene, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { rows } from "./support/structure";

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
