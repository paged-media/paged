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

// The Styles browser's paragraph face (the brief's 16.05), headless over
// the real engine on chapter 02's fixture: "Feature title" at 112 pt
// leading with 12 uses on 8 pages; the page-6 headline carries a local
// 106 pt and an inline italic on its first letters.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { FindHit, WorkerToMain } from "@paged-media/client";
import type { ShellRegistries } from "@paged-media/shell";

import { ParagraphStylesPanel } from "../../src/panels/styles/paragraph-styles-panel";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withInter } from "./support/checks";
import { closePanelMenu, panelMenuItem } from "./support/panel-menu";
import { FEATURE, featureTitleDocument } from "./support/feature-title";

afterEach(() => unmountAll());

type H = PanelHarness<unknown>;

const START = FEATURE.headlineStart;
const END = START + FEATURE.headline.length;
const HEADLINE = `storyRange:${FEATURE.headlineStory}@${START}..${END}`;
/** "Har", set in italic by hand: an inline emphasis. */
const EMPHASIS = `storyRange:${FEATURE.headlineStory}@${START}..${START + 3}`;

async function mount(): Promise<H> {
  const h = await mountPanel(ParagraphStylesPanel, {
    id: "paged.paragraph-styles",
    document: featureTitleDocument(),
  });
  await withInter(h);
  await h.mutate({
    op: "batch",
    args: {
      ops: [
        {
          op: "set",
          args: {
            address: HEADLINE,
            path: "characterLeading",
            value: { type: "length", value: 106 },
          },
        },
        {
          op: "set",
          args: {
            address: EMPHASIS,
            path: "characterFontStyle",
            value: { type: "text", value: "Italic" },
          },
        },
      ],
    },
  } as never);
  await h.selectText(
    FEATURE.headlineStory,
    FEATURE.headlineContentStart,
    FEATURE.headlineContentStart + FEATURE.headline.length,
  );
  await h.settle();
  return h;
}

/** The other eleven uses of the style, as story ranges. */
async function otherUses(h: H): Promise<string[]> {
  const reply = (await h.client.send({
    kind: "requestFindText",
    payload: {
      spec: { find: "\\w+", mode: "regex", paragraphStyle: FEATURE.style },
    },
  } as never)) as WorkerToMain;
  const hits = (reply.payload as { hits: FindHit[] }).hits;
  const all = hits.map(
    (x) => `storyRange:${x.storyId}@${x.charStart}..${x.charEnd}`,
  );
  expect(all).toHaveLength(FEATURE.uses);
  return all.filter((a) => a !== HEADLINE);
}

/** Registers the browser's other families, as the editor does. */
const families =
  (...names: string[]) =>
  ({ panels }: ShellRegistries) => {
    for (const name of names)
      panels.register({
        id: `paged.${name}-styles`,
        title: name,
        component: () => null,
      });
  };

const tabsOf = (h: PanelHarness<unknown>) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-styles-family]")].map((t) =>
    t.getAttribute("data-styles-family"),
  );

const leading = async (h: H, address: string) =>
  ((await h.get(address, "characterLeading")) as { value: number }).value;

const difference = (h: H, path: string) =>
  h.root.querySelector<HTMLElement>(`[data-local-difference="${path}"]`);

describe("Styles browser: paragraph styles", () => {
  test("DL-16.05 — Reset leading takes this headline's local 106 pt off: it inherits 112 pt, the other eleven uses and the inline italic stay, and one undo restores only the local value", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mount();
    const others = await otherUses(h);
    const italic = await h.get(EMPHASIS, "characterFontStyle");
    const othersBefore = await Promise.all(others.map((a) => leading(h, a)));
    expect(othersBefore).toEqual(Array(11).fill(FEATURE.leading));

    // The applied style is marked, with its uses and its "+".
    const row = h.root.querySelector<HTMLElement>(
      `[data-apply-item="${CSS.escape(FEATURE.style)}"]`,
    )!;
    expect(row.getAttribute("data-applied")).toBe("true");
    expect(row.getAttribute("data-override")).toBe("true");
    expect(row.querySelector("[data-apply-detail]")?.textContent).toBe(
      String(FEATURE.uses),
    );
    expect(h.root.querySelector("[data-style-uses]")?.textContent).toBe(
      `${FEATURE.uses} uses on ${FEATURE.usePages} pages`,
    );

    // Only this headline: the style's leading beside the local one.
    const line = difference(h, "characterLeading")!;
    expect(line.querySelector("[data-style-value]")?.textContent).toBe(
      "Style 112 pt",
    );
    expect(line.querySelector("[data-local-value]")?.textContent).toBe(
      "Local 106 pt",
    );

    // Reset leading: one clear of this one value on this headline.
    const mark = h.mark();
    await h.click(line.querySelector<HTMLButtonElement>("[data-reset-local]")!);
    await h.settle();
    expect(h.mutations(mark)).toEqual([
      {
        op: "clearProperty",
        args: { address: HEADLINE, path: "characterLeading" },
      },
    ] as never);
    expect(await leading(h, HEADLINE)).toBe(FEATURE.leading);
    expect(difference(h, "characterLeading")).toBeNull();
    expect(await h.get(EMPHASIS, "characterFontStyle")).toEqual(italic);
    expect(await Promise.all(others.map((a) => leading(h, a)))).toEqual(
      othersBefore,
    );

    // One undo restores the local value, and only it.
    await h.act(() => h.client.undo());
    expect(await leading(h, HEADLINE)).toBe(106);
    expect(await h.get(EMPHASIS, "characterFontStyle")).toEqual(italic);
    expect(await Promise.all(others.map((a) => leading(h, a)))).toEqual(
      othersBefore,
    );
    expect(
      difference(h, "characterLeading")?.querySelector("[data-local-value]")
        ?.textContent,
    ).toBe("Local 106 pt");
  });

  test("the uses lead to the pages they stand on", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mount();
    const visited: string[] = [];
    pageDoorsOf(h.scope).setPageGoTo((pageId) => {
      visited.push(pageId);
      return true;
    });
    const uses = h.root.querySelector<HTMLElement>("[data-style-uses]")!;
    await h.act(() => uses.focus());
    await h.user.keyboard("{Enter}");
    await h.settle();
    const pages = [
      ...document.querySelectorAll<HTMLElement>("[data-style-use-page]"),
    ];
    expect(pages).toHaveLength(FEATURE.usePages);
    const last = pages[pages.length - 1]!;
    await h.user.click(last);
    await h.settle();
    const at = Number(last.getAttribute("data-style-use-page"));
    expect(visited).toEqual([h.handle!.pageIds[at - 1]]);
  });

  test("each style counts its uses, the applied one's first", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mount();
    const asked = h
      .sent("requestStyleImpact", 0)
      .map((m) => (m as { payload: { style: string } }).payload.style);
    expect(asked).toContain(`style:paragraph/${FEATURE.style}`);
    for (const row of h.root.querySelectorAll("[data-apply-item]"))
      expect(asked).toContain(
        `style:paragraph/${row.getAttribute("data-apply-item")}`,
      );
  });

  test("the family tabs, the search and a style with nothing selected", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountPanel(ParagraphStylesPanel, {
      id: "paged.paragraph-styles",
      document: featureTitleDocument(),
      registries: families("character", "object", "table", "cell"),
    });
    expect(tabsOf(h)).toEqual(["paragraph", "character", "object"]);
    // The other families are in the panel's menu, never cut off the row.
    for (const family of ["table", "cell"])
      await panelMenuItem(h, `[data-styles-family="${family}"]`);
    await closePanelMenu(h);
    expect(
      h.root
        .querySelector('[data-styles-family="paragraph"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    const search = h.root.querySelector<HTMLInputElement>(
      '[data-style-search="paragraph"]',
    )!;
    expect(search.placeholder).toBe("Find paragraph style");
    await h.user.type(search, "feat");
    await h.settle();
    const rows = [
      ...h.root.querySelectorAll<HTMLElement>("[data-apply-item]"),
    ].map((r) => r.getAttribute("data-apply-item"));
    expect(rows).toEqual([FEATURE.style]);
    await h.user.clear(search);
    await h.user.type(search, "zzz");
    await h.settle();
    expect(h.root.querySelector("[data-style-search-empty]")).not.toBeNull();
    // Nothing selected: no local differences, no applied style.
    expect(h.root.querySelector("[data-local-differences]")).toBeNull();
  });

  test("an editor without object styles has no tab for them", async () => {
    covers("panel:paged.paragraph-styles");
    const h = await mountPanel(ParagraphStylesPanel, {
      id: "paged.paragraph-styles",
      document: featureTitleDocument(),
      registries: families("character"),
    });
    expect(tabsOf(h)).toEqual(["paragraph", "character"]);
  });
});
