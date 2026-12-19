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

// The Pages module over the real engine (Direct Layout PN-2): Thumbnails'
// Insert after and Append, one command with the Layout menu and the key
// (15.01); the List's selection apart from the page in view, its named
// verbs and their refusals (18.18); the Spreads map, its fits and Previous
// view (18.21).

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { Camera } from "@paged-media/client";
import { getPageSelection, sameView } from "@paged-media/shell";

import {
  INSERT_MENU_ITEMS,
  PAGED_INSERT_DELETE_PAGE,
  PAGED_INSERT_NEW_PAGE,
} from "../../src/commands/insert";
import { insertAfterLabel } from "../../src/commands/insert/pages";
import { PagesPanel } from "../../src/panels/pages/module/panels";
import { fitCamera, layoutPages, type PageRect } from "../../src/ui/layout";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";
import {
  bare,
  pagesOf,
  pagesScene,
  registerPageCommands,
  settleCamera,
} from "./support/pages-module";
import { routeShellEvents, withViewport } from "./support/structure";

// The insert form loads when "+" asks for it.
beforeAll(() => import("../../src/panels/pages/module/InsertPages"));
afterEach(unmountAll);

type H = PanelHarness<{ pageIds: string[] }>;

const ids = (h: H) => h.paged.document.handle!.pageIds.map(String);
const rects = (h: H): PageRect[] =>
  layoutPages(
    h.paged.document.handle!.pageSizesPt,
    h.paged.document.handle!.pageOriginsPt,
  );
const need = <T extends Element = HTMLElement>(h: H, sel: string): T => {
  const el = h.root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};
const tile = (h: H, n: number) =>
  need<HTMLButtonElement>(h, `[data-page-tile="${ids(h)[n - 1]}"]`);

/** Put the camera on page `n` (a scroll of the canvas: no pick). */
async function view(h: H, n: number) {
  await h.act(() =>
    h.paged.camera.setCamera(fitCamera(800, 600, rects(h)[n - 1]!)),
  );
  await h.settle();
}

async function mount(count: number, more?: Parameters<typeof pagesScene>[1]) {
  const h = (await mountPanel(PagesPanel, {
    id: "paged.pages",
    scene: pagesScene(count, more),
    registries: (r) => registerPageCommands(r),
  })) as H;
  routeShellEvents(h);
  await withViewport(h, [800, 600]);
  return h;
}

async function showView(h: H, v: string) {
  await choosePanelMenu(h, `[data-pages-view-item="${v}"]`);
}

describe("Pages → Thumbnails: Insert after and Append (15.01)", () => {
  test("DL-15.01 — on page 6, Insert after 7 from the footer, the Layout menu and the key each makes the same page 8 with master B, 97 pages", async () => {
    covers(
      "panel:paged.pages",
      "command:paged.insert.newPage",
      "keybinding:cmd+alt+p→paged.insert.newPage",
      "keybinding:ctrl+alt+p→paged.insert.newPage",
    );
    const h = await mount(96, async (pages, mutate) => {
      await mutate({
        op: "createMaster",
        args: { master: "uB", name: "B-Body", widthPt: 612, heightPt: 792 },
      });
      await mutate({
        op: "applyMasterToPage",
        args: { page: pages[6]!.selfId, master: "uB" },
      });
    });
    expect(ids(h)).toHaveLength(96);
    await view(h, 6);
    const seven = ids(h)[6]!;
    const before = (await h.client.undoLog()).undoLen;

    /** Pick page 7 without moving the camera, as a designer does. */
    const pickSeven = async () => {
      await h.act(() => {
        fireEvent.click(tile(h, 7), { metaKey: true });
      });
      await h.settle();
      expect(getPageSelection(h.scope)).toEqual([seven]);
    };
    /** The page that results: position 8, master B, 97 pages; then undo. */
    const lands = async (trial: string) => {
      await h.settle();
      const pages = await pagesOf(h);
      expect({ trial, count: pages.length }).toEqual({ trial, count: 97 });
      expect(pages[6]!.selfId).toBe(seven);
      const eight = pages[7]!;
      expect(ids(h)).not.toContain(undefined);
      expect(bare(eight.appliedMaster)).toBe("uB");
      // The new page is picked and revealed in the thumbnails.
      expect(getPageSelection(h.scope)).toEqual([eight.selfId]);
      expect(
        need(h, `[data-page-tile="${eight.selfId}"]`).getAttribute(
          "aria-pressed",
        ),
      ).toBe("true");
      // One undo step brings the 96 back.
      expect((await h.client.undoLog()).undoLen).toBe(before + 1);
      await h.act(() => h.client.undo());
      await h.settle();
      expect(await pagesOf(h)).toHaveLength(96);
    };

    // Footer: the button names its page; focusing it marks where the
    // page goes before anything runs.
    await pickSeven();
    await h.click(need(h, "[data-pages-add]"));
    const insert = need<HTMLButtonElement>(h, "[data-pages-insert-after]");
    expect(insert.textContent).toBe("Insert after 7");
    await h.act(() => {
      fireEvent.focus(insert);
    });
    expect(
      h.root.querySelector(`[data-insert-line="${seven}"]`),
    ).not.toBeNull();
    const from = h.mark();
    await h.click(insert);
    expect(h.mutations(from)).toEqual([
      { op: "insertPage", args: { afterPageId: seven, masterId: "uB" } },
    ] as never);
    await lands("footer");

    // Layout menu: the row says what it acts on and runs the same command.
    await pickSeven();
    const row = INSERT_MENU_ITEMS.find(
      (r) => r.command === PAGED_INSERT_NEW_PAGE,
    )!;
    expect(row.labelFor?.(h.paged)).toBe("Insert page after 7");
    expect(insertAfterLabel(h.paged)).toBe("Insert page after 7");
    await h.act(() => h.registries.commands.invoke(PAGED_INSERT_NEW_PAGE));
    await lands("menu");

    // The key: Cmd+Option+P, and Ctrl+Alt+P elsewhere.
    for (const modifier of ["metaKey", "ctrlKey"] as const) {
      await pickSeven();
      await h.act(() => {
        fireEvent.keyDown(document.body, {
          key: "p",
          code: "KeyP",
          [modifier]: true,
          altKey: true,
        });
      });
      await lands(`keyboard (${modifier})`);
    }
  });

  test("DL-15.01 — Append adds after the last page with its master; Insert options set the count", async () => {
    covers("panel:paged.pages", "command:paged.insert.appendPage");
    const h = await mount(4);
    await view(h, 2);
    const last = ids(h)[3]!;
    // Two pages at the end.
    await h.click(need(h, "[data-pages-add]"));
    await h.typeInto(need(h, "[data-insert-count]"), "2");
    expect(need(h, "[data-insert-summary]").textContent).toContain(
      "2 pages · A",
    );
    const from = h.mark();
    await h.click(need(h, "[data-pages-append]"));
    await h.settle();
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: unknown[] };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.op).toBe("batch");
    expect(sent[0]!.args.ops).toEqual([
      { op: "insertPage", args: { afterPageId: last, masterId: "um" } },
      { op: "insertPage", args: { afterPageId: last, masterId: "um" } },
    ]);
    const pages = await pagesOf(h);
    expect(pages).toHaveLength(6);
    expect(pages.slice(0, 4).map((p) => p.selfId)).toEqual(ids(h).slice(0, 4));
    expect(getPageSelection(h.scope)).toHaveLength(2);
  });
});

describe("Pages → List (18.18)", () => {
  test("DL-18.18 — select page 8, scroll to page 7 and duplicate: the copy follows 8; the eye moved, the selection did not", async () => {
    covers("panel:paged.pages");
    const h = await mount(10);
    await showView(h, "list");
    await view(h, 8);
    const eight = ids(h)[7]!;
    const seven = ids(h)[6]!;
    await h.click(need(h, `[data-page-check="${eight}"]`));
    expect(getPageSelection(h.scope)).toEqual([eight]);

    // Scrolling the canvas to page 7 moves only the eye.
    await view(h, 7);
    expect(
      need(h, `[data-page-row="${seven}"]`).hasAttribute("data-viewed"),
    ).toBe(true);
    expect(
      h.root.querySelector(`[data-page-row="${seven}"] [data-viewing-mark]`),
    ).not.toBeNull();
    expect(
      h.root.querySelector(`[data-page-row="${eight}"] [data-viewing-mark]`),
    ).toBeNull();
    expect(
      need(h, `[data-page-row="${eight}"]`).hasAttribute("data-selected"),
    ).toBe(true);
    expect(getPageSelection(h.scope)).toEqual([eight]);
    // The verbs name their page.
    expect(
      need(h, "[data-page-actions]").getAttribute("data-page-actions"),
    ).toBe(eight);
    expect(need(h, "[data-page-actions] h4").textContent).toBe(
      "Actions on page 8",
    );
    const duplicate = need<HTMLButtonElement>(h, "[data-page-duplicate]");
    expect(duplicate.textContent).toBe("Duplicate page 8");

    const from = h.mark();
    await h.click(duplicate);
    await h.settle();
    expect(h.mutations(from)).toEqual([
      { op: "duplicatePage", args: { page: eight } },
    ] as never);
    const pages = await pagesOf(h);
    expect(pages).toHaveLength(11);
    expect(pages[7]!.selfId).toBe(eight);
    const copy = pages[8]!.selfId;
    expect(ids(h)).toContain(copy);
    // The copy is picked: the next verb names it.
    expect(getPageSelection(h.scope)).toEqual([copy]);
  });

  test("DL-18.18 — a refused verb says why and leaves the selection as it was", async () => {
    covers("panel:paged.pages");
    const h = await mount(3);
    await showView(h, "list");
    const two = ids(h)[1]!;
    await h.click(need(h, `[data-page-check="${two}"]`));
    const client = h.client as unknown as {
      mutate(m: { op: string }): Promise<unknown>;
    };
    const real = client.mutate.bind(h.client);
    client.mutate = (m) =>
      m.op === "duplicatePage"
        ? Promise.resolve({
            kind: "mutationFailed",
            payload: {
              error: {
                kind: "notImplemented",
                details: {
                  what: "the page holds a story threaded to another page",
                },
              },
            },
          })
        : real(m);
    await h.click(need(h, "[data-page-duplicate]"));
    await h.settle();
    expect(need(h, "[data-page-refusal]").textContent).toBe(
      "Not duplicated: the page holds a story threaded to another page",
    );
    expect(getPageSelection(h.scope)).toEqual([two]);
    expect(await pagesOf(h)).toHaveLength(3);
    // Moving the first page earlier is unavailable, and says why.
    await h.click(need(h, `[data-page-check="${two}"]`));
    await h.click(need(h, `[data-page-check="${ids(h)[0]}"]`));
    const earlier = need<HTMLButtonElement>(h, '[data-page-verb="earlier"]');
    expect(earlier.disabled).toBe(true);
    expect(earlier.title).toBe("Page 1 is already first.");
  });

  test("DL-18.18 — in a one-page file, deleting the last page is unavailable in the list and in the menu", async () => {
    covers("panel:paged.pages", "command:paged.insert.deletePage");
    const h = await mount(1);
    await showView(h, "list");
    const del = need<HTMLButtonElement>(h, '[data-page-verb="delete"]');
    expect(del.disabled).toBe(true);
    expect(need(h, "[data-delete-unavailable]").textContent).toBe(
      "A document keeps at least one page.",
    );
    const row = INSERT_MENU_ITEMS.find(
      (r) => r.command === PAGED_INSERT_DELETE_PAGE,
    )!;
    // The row's gate is a predicate over the editor state.
    const offered = () => (row.when as (state: unknown) => boolean)(h.paged);
    expect(offered()).toBe(false);
    // With a second page both offer it again.
    await h.act(() => h.registries.commands.invoke(PAGED_INSERT_NEW_PAGE));
    await h.settle();
    expect(ids(h)).toHaveLength(2);
    expect(offered()).toBe(true);
    expect(
      need<HTMLButtonElement>(h, '[data-page-verb="delete"]').disabled,
    ).toBe(false);
  });
});

/** Every corner of `pages` lies inside the 800 × 600 viewport. */
function fitsWhole(camera: Camera, pages: readonly PageRect[]): boolean {
  return pages.every((r) =>
    [
      [r.x, r.y],
      [r.x + r.w, r.y + r.h],
    ].every(([x, y]) => {
      const sx = x! * camera.scale + camera.tx;
      const sy = y! * camera.scale + camera.ty;
      return sx >= -0.5 && sx <= 800.5 && sy >= -0.5 && sy <= 600.5;
    }),
  );
}

describe("Pages → Spreads (18.21)", () => {
  test("DL-18.21 — from the cover to 6–7 to a wide insert, each fit holds every page edge; Previous view restores the exact view", async () => {
    covers("panel:paged.pages");
    const h = await mount(10, async (pages, mutate) => {
      await mutate({ op: "setFacingPages", args: { facing: true } });
      // A fold-out: page 10, twice as wide.
      await mutate({
        op: "resizePage",
        args: { pageId: pages[9]!.selfId, bounds: [0, 0, 792, 1224] },
      });
    });
    await showView(h, "spreads");
    const spreads = (await h.client.collection("spreads")) as Array<{
      selfId: string;
      pageIds: string[];
    }>;
    const order = ids(h);
    const spreadOf = (n: number) =>
      spreads.find((s) => s.pageIds.includes(order[n - 1]!))!;
    const cover = spreadOf(1);
    const sixSeven = spreadOf(6);
    const insert = spreadOf(10);
    expect(cover.pageIds).toHaveLength(1);
    expect(sixSeven.pageIds).toEqual([order[5], order[6]]);
    const title = (id: string) =>
      need<HTMLButtonElement>(h, `[data-spread-title="${id}"]`);
    expect(title(cover.selfId).textContent).toBe("1 · Single page");
    expect(title(sixSeven.selfId).textContent).toBe("6–7 · Facing pages");
    // The miniatures pair in binding order, left to right.
    expect(
      [
        ...need(h, `[data-spread-row="${sixSeven.selfId}"]`).querySelectorAll(
          "[data-spread-page]",
        ),
      ].map((b) => b.getAttribute("data-spread-page")),
    ).toEqual([order[5], order[6]]);

    const pageRects = (s: { pageIds: string[] }) =>
      s.pageIds.map((id) => rects(h)[order.indexOf(id)]!);
    const go = async (s: { selfId: string; pageIds: string[] }) => {
      await h.click(title(s.selfId));
      await settleCamera(h);
      const cam = { ...h.paged.camera.camera };
      expect(fitsWhole(cam, pageRects(s))).toBe(true);
      return cam;
    };
    const atCover = await go(cover);
    const atSixSeven = await go(sixSeven);
    await go(insert);
    expect(rects(h)[9]!.w).toBeCloseTo(1224, 0);

    const previous = need<HTMLButtonElement>(h, "[data-previous-view]");
    expect(previous.disabled).toBe(false);
    await h.click(previous);
    await settleCamera(h);
    expect(sameView(h.paged.camera.camera, atSixSeven)).toBe(true);
    expect(h.paged.camera.camera.scale).toBeCloseTo(atSixSeven.scale, 6);
    expect(h.paged.camera.camera.tx).toBeCloseTo(atSixSeven.tx, 6);
    expect(h.paged.camera.camera.ty).toBeCloseTo(atSixSeven.ty, 6);
    await h.click(need(h, "[data-previous-view]"));
    await settleCamera(h);
    expect(sameView(h.paged.camera.camera, atCover)).toBe(true);
  });

  test("DL-11.12 — Duplicate spread 6–7, focused by keyboard: its name is announced once and the tooltip gives the two-page scope; Escape dismisses the tooltip and changes nothing; the button copies both pages in one step", async () => {
    covers("panel:paged.pages");
    const h = await mount(9, async (_pages, mutate) => {
      await mutate({ op: "setFacingPages", args: { facing: true } });
    });
    await showView(h, "spreads");
    const spreads = (await h.client.collection("spreads")) as Array<{
      selfId: string;
      pageIds: string[];
    }>;
    const order = ids(h);
    const sixSeven = spreads.find((s) => s.pageIds.includes(order[5]!))!;
    expect(sixSeven.pageIds).toEqual([order[5], order[6]]);
    const button = need<HTMLButtonElement>(
      h,
      `[data-spread-duplicate="${sixSeven.selfId}"]`,
    );
    const tip = () =>
      h.root.querySelector(`[data-spread-duplicate-tip="${sixSeven.selfId}"]`);

    // Focus by keyboard: the name is the verb and the object; the
    // description is the scope alone, so the name is not read twice.
    await h.act(() => {
      button.focus();
    });
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-label")).toBe("Duplicate spread 6–7");
    expect(tip()?.getAttribute("role")).toBe("tooltip");
    expect(tip()?.textContent).toContain("Duplicate spread · 2 pages");
    const described = document.getElementById(
      button.getAttribute("aria-describedby")!,
    )!;
    expect(described.textContent).toBe(
      "Duplicates both pages and their frames. The new spread becomes pages 8–9.",
    );
    expect(described.textContent).not.toContain("Duplicate spread");

    // Escape dismisses the tooltip; the document and the focus stay.
    const from = h.mark();
    const undo = (await h.client.undoLog()).undoLen;
    await h.act(() => {
      fireEvent.keyDown(button, { key: "Escape" });
    });
    await h.settle();
    expect(tip()).toBeNull();
    expect(button.getAttribute("aria-describedby")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(h.mutations(from)).toEqual([]);
    expect((await h.client.undoLog()).undoLen).toBe(undo);
    expect(ids(h)).toHaveLength(9);

    // The button copies the whole spread after itself: one step.
    await h.click(button);
    await h.settle();
    const after = ids(h);
    expect(after).toHaveLength(11);
    expect(after.slice(0, 7)).toEqual(order.slice(0, 7));
    expect(after.slice(9)).toEqual(order.slice(7));
    expect(getPageSelection(h.scope)).toEqual(after.slice(7, 9));
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
  });

  test("DL-18.21 — object counts are there on demand", async () => {
    covers("panel:paged.pages");
    const h = await mount(2, async (pages, mutate) => {
      await mutate({
        op: "insertTextFrame",
        args: { pageId: pages[1]!.selfId, bounds: [72, 72, 200, 300] },
      });
    });
    await showView(h, "spreads");
    expect(h.root.querySelector("[data-spread-objects]")).toBeNull();
    const counts = [
      ...h.root.querySelectorAll<HTMLInputElement>("input[type=checkbox]"),
    ].find((c) =>
      c.closest("label")?.textContent?.includes("Show object counts"),
    )!;
    await h.click(counts);
    const shown = [...h.root.querySelectorAll("[data-spread-objects]")].map(
      (e) => e.textContent,
    );
    expect(shown).toEqual(["0 objects", "1 object"]);
  });
});

describe("Pages in a document that names its pages (extensions ADR 1111)", () => {
  test("a deck's pages are slides in every view and in the search", async () => {
    covers("panel:paged.pages");
    const h = (await mountPanel(PagesPanel, {
      id: "paged.pages",
      scene: pagesScene(2),
      registries: (r) => {
        registerPageCommands(r);
        r.editContexts.register({
          type: "deck",
          entry: "doubleClick",
          matches: () => false,
          pageNoun: { one: "slide", other: "slides" },
        });
        r.documentContext.set("deck.plugin", "deck");
      },
    })) as H;
    routeShellEvents(h);
    await withViewport(h, [800, 600]);
    const label = (sel: string) => need(h, sel).getAttribute("aria-label");
    const first = ids(h)[0]!;
    expect(label(`[data-page-tile="${first}"]`)).toBe("Slide 1");
    await h.click(need(h, "[data-pages-add]"));
    expect(need(h, "[data-pages-footer]").textContent).toContain("1 slide · ");
    await showView(h, "list");
    expect(label(`[data-page-go="${first}"]`)).toBe("Go to slide 1");
    expect(label('[data-page-verb="delete"]')).toBe("Delete slide 1…");
    await showView(h, "spreads");
    expect(h.root.querySelector('[aria-label="Go to slide 2"]')).not.toBeNull();
    await choosePanelMenu(h, "[data-pages-search-toggle]");
    const search = need<HTMLInputElement>(h, 'input[type="search"]');
    await h.act(() => {
      fireEvent.change(search, { target: { value: "2" } });
    });
    await h.settle();
    expect(h.root.textContent).toContain("Slide 2");
    // The document takes its noun with it.
    await h.act(() => h.registries.documentContext.clear());
    await h.settle();
    expect(h.root.querySelector('[aria-label="Go to page 2"]')).not.toBeNull();
  });
});
