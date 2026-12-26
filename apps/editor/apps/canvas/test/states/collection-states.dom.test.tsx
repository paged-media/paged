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

// The collection states of the Direct Layout brief's chapter 32 ("Interaction
// state matrix"), over the real engine, in the collection panels that show
// them: Links, Fonts and Preflight. Each test enters the state, acts or
// recovers in it, and returns to the work the person was doing.
//
//   · Empty collection: what belongs here and one route to the first entry;
//     no search over nothing; a viewer gets the explanation without the
//     route and keeps browsing.
//   · No results: the query and the filters stay and are named; Clear
//     filters clears both and puts the focus back in the search; the
//     picked entry the filters hid is still picked.
//   · Selected: the picked row is tinted and barred, the canvas selection's
//     row outlined and named; the list is one tab stop whose arrows move
//     the focus; picking a row and locating it link the views both ways.
//   · Offline or failed: the failed read is named with what it kept; Retry
//     is one read however often it is pressed; the search and the picked
//     entry survive; a failed read never says "no links" or "every image
//     passes".

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { CanvasClient, Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { LinksPanel } from "../../src/panels/structure/links-panel";
import { pickedLink } from "../../src/panels/structure/link-focus";
import { FontsPanel } from "../../src/panels/type/fonts-panel";
import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { apply } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { CHECKS, checksDocument, withInter } from "../panels/support/checks";
import { rows, structureIdml } from "../panels/support/structure";

afterEach(unmountAll);

type H = PanelHarness<unknown>;

const PLACE = "paged.insert.placeImage";

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

/** A frame on `pageId` holding a picture linked to `uri`; its id. */
async function placePicture(
  client: CanvasClient,
  pageId: string,
  uri: string,
  top = 72,
): Promise<string> {
  const placed = (await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: [top, 72, top + 100, 172] },
  } as Mutation)) as unknown as { createdId: { id: string } };
  const id = placed.createdId.id;
  await apply(client, {
    op: "relinkImage",
    args: { elementId: id, uri, bytes: Array.from(PNG) },
  } as Mutation);
  return id;
}

/** Two pictures on the first page: fold.png and cover.png. */
async function twoPictures(ctx: {
  client: CanvasClient;
  handle: { pageIds: readonly string[] };
}) {
  const page = ctx.handle.pageIds[0]!;
  const fold = await placePicture(ctx.client, page, "file:///art/fold.png");
  const cover = await placePicture(
    ctx.client,
    page,
    "file:///art/cover.png",
    300,
  );
  return { fold, cover };
}

const q = <T extends HTMLElement = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<T>(selector);
const keys = (h: H) => rows(h.root).map((r) => r.key);

/** Read collection `name` through `client` the way `fail()` says: reject
 *  while it returns an error, else read for real. Counts the reads. */
function interceptReads(client: CanvasClient, name: string) {
  const target = client as unknown as {
    collection(name: string): Promise<unknown[]>;
  };
  const real = target.collection.bind(client);
  const state = {
    reads: 0,
    fail: null as string | null,
    hold: null as Promise<void> | null,
  };
  target.collection = async (asked: string) => {
    if (asked !== name) return real(asked);
    state.reads += 1;
    if (state.hold) await state.hold;
    if (state.fail !== null) throw new Error(state.fail);
    return real(asked);
  };
  return state;
}

describe("Empty collection", () => {
  test("DL-S-empty-collection — Links on a new document says what belongs there and offers one route, Place image; no search until a picture is placed, then the list and its search", async () => {
    covers("panel:paged.links");
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      document: "blank",
    });
    const placed = h.spyCommand(PLACE);
    await h.settle();
    const empty = q(h, "[data-empty-links]")!;
    expect(empty.querySelector("[data-empty-message]")?.textContent).toBe(
      "No image links in this document. Pictures placed in it are listed here with their files.",
    );
    const routes = [...empty.querySelectorAll("button")];
    expect(routes.map((b) => b.textContent)).toEqual(["Place image…"]);
    // No search over nothing.
    expect(q(h, "[data-links-search]")).toBeNull();
    expect(h.root.querySelector('input[type="search"]')).toBeNull();

    // The route runs the place command.
    await h.click(routes[0]!);
    expect(placed).toHaveLength(1);

    // A picture placed: the list and its search, the empty state gone.
    const fold = await placePicture(
      h.client,
      h.handle!.pageIds[0]!,
      "file:///art/fold.png",
    );
    await h.settle();
    expect(q(h, "[data-empty-links]")).toBeNull();
    expect(keys(h)).toEqual([fold]);
    expect(q(h, "[data-links-search]")).not.toBeNull();
  });

  test("DL-S-empty-collection — a viewer is told what belongs there with no route, and browses a list that has entries: search and pick", async () => {
    covers("panel:paged.links");
    const empty = await mountPanel(LinksPanel, {
      id: "paged.links",
      document: "blank",
      role: "viewer",
    });
    empty.spyCommand(PLACE);
    await empty.settle();
    expect(
      q(empty, "[data-empty-links] [data-empty-message]")?.textContent,
    ).toContain("Pictures placed in it are listed here");
    expect(
      q(empty, "[data-empty-links] [data-empty-browse-only]")?.textContent,
    ).toBe("This session can browse this list but not add to it.");
    expect(q(empty, "[data-empty-route]")).toBeNull();
    expect(
      empty.root.querySelectorAll("[data-empty-links] button"),
    ).toHaveLength(0);
    empty.unmount();

    // A viewer of a document with pictures browses them.
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      role: "viewer",
      scene: twoPictures,
    });
    const { fold, cover } = h.scene as unknown as {
      fold: string;
      cover: string;
    };
    expect(keys(h).sort()).toEqual([fold, cover].sort());
    await h.typeInto(q(h, "[data-links-search]")!, "cover");
    expect(keys(h)).toEqual([cover]);
    await h.click(q(h, `[data-list-row="${cover}"]`)!);
    expect(rows(h.root)[0]?.selected).toBe(true);
  });
});

describe("No results", () => {
  test("DL-S-no-results — Links keeps the query and names its view; Clear filters clears both, returns to the search, and the picked picture is still picked", async () => {
    covers("panel:paged.links");
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      scene: twoPictures,
    });
    const { fold, cover } = h.scene as unknown as {
      fold: string;
      cover: string;
    };
    // Pick fold.png: its details show.
    await h.click(q(h, `[data-list-row="${fold}"]`)!);
    expect(pickedLink(h.scope)).toBe(fold);
    // The Files view and a query that matches nothing.
    await h.click(q(h, '[data-links-tab="files"]')!);
    const search = q<HTMLInputElement>(h, "[data-links-search]")!;
    await h.typeInto(search, "zzz");
    const none = q(h, "[data-links-none]")!;
    expect(none.getAttribute("role")).toBe("status");
    expect(none.querySelector("[data-no-results-message]")?.textContent).toBe(
      "No link matches “zzz”.",
    );
    expect(none.querySelector("[data-no-results-filters]")?.textContent).toBe(
      "Filters: Files",
    );
    // The query stays where it was typed; this is not the empty state.
    expect(q<HTMLInputElement>(h, "[data-links-search]")!.value).toBe("zzz");
    expect(q(h, "[data-empty-links]")).toBeNull();
    expect(keys(h)).toEqual([]);
    // The picked picture is still the picked one.
    expect(pickedLink(h.scope)).toBe(fold);

    // Clear filters: the query and the view, the focus back in the search.
    await h.click(none.querySelector("[data-clear-filters]")!);
    const after = q<HTMLInputElement>(h, "[data-links-search]")!;
    expect(after.value).toBe("");
    expect(document.activeElement).toBe(after);
    expect(
      q(h, '[data-links-tab="placements"]')?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(keys(h).sort()).toEqual([fold, cover].sort());
    expect(rows(h.root).find((r) => r.key === fold)?.selected).toBe(true);
    expect(pickedLink(h.scope)).toBe(fold);
  });

  test("DL-S-no-results — Fonts names its Substituted filter beside the query; Clear filters returns to Used and the whole list", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml(),
    });
    const before = h.root.querySelectorAll(
      "[data-font-face-missing], [data-list-row]",
    ).length;
    expect(before).toBeGreaterThan(0);
    await h.click(q(h, '[data-font-filter="substituted"]')!);
    const find = q<HTMLInputElement>(h, "[data-font-find]")!;
    await h.typeInto(find, "zzz");
    const none = q(h, "[data-font-no-match]")!;
    expect(none.querySelector("[data-no-results-message]")?.textContent).toBe(
      "No family or face matches “zzz”.",
    );
    expect(none.querySelector("[data-no-results-filters]")?.textContent).toBe(
      "Filters: Substituted",
    );
    expect(q(h, "[data-empty-fonts]")).toBeNull();
    expect(find.value).toBe("zzz");

    await h.click(none.querySelector("[data-clear-filters]")!);
    expect(find.value).toBe("");
    expect(document.activeElement).toBe(find);
    expect(
      q(h, '[data-font-filter="used"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      h.root.querySelectorAll("[data-font-face-missing], [data-list-row]")
        .length,
    ).toBe(before);
  });
});

describe("Offline or failed", () => {
  test("DL-S-offline-or-failed — Links' read fails: the failed read, what is kept and Retry; Retry pressed twice is one read; the query and the picked picture survive", async () => {
    covers("panel:paged.links");
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      scene: twoPictures,
    });
    const { fold, cover } = h.scene as unknown as {
      fold: string;
      cover: string;
    };
    await h.click(q(h, `[data-list-row="${fold}"]`)!);
    await h.typeInto(q(h, "[data-links-search]")!, "fold");
    expect(keys(h)).toEqual([fold]);

    // The engine stops answering the links: the next read fails.
    const reads = interceptReads(h.client, "links");
    reads.fail = "the engine is not answering";
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: { kind: "rectangle", id: cover },
        path: "itemName",
        value: { type: "text", value: "Cover" },
      },
    } as never);
    await h.settle();
    const failed = q(h, "[data-panel-load-failed]")!;
    expect(failed.textContent).toContain("The links could not be read.");
    expect(failed.textContent).toContain("the engine is not answering");
    expect(failed.querySelector("[data-panel-preserved]")?.textContent).toBe(
      "Nothing in the document changed.",
    );
    // Never the empty state.
    expect(q(h, "[data-empty-links]")).toBeNull();

    // Retry, pressed twice while the read runs: one read.
    reads.fail = null;
    let release!: () => void;
    reads.hold = new Promise<void>((r) => (release = r));
    const before = reads.reads;
    const retry = q<HTMLButtonElement>(h, "[data-panel-retry]")!;
    await h.click(retry);
    const waiting = q<HTMLButtonElement>(h, "[data-panel-retry]")!;
    expect(waiting.getAttribute("aria-busy")).toBe("true");
    expect(waiting.textContent).toBe("Retrying…");
    await h.click(waiting);
    expect(reads.reads - before).toBe(1);
    reads.hold = null;
    release();
    await h.settle();

    // Back where the person was: the same query, the same pick.
    expect(q(h, "[data-panel-load-failed]")).toBeNull();
    expect(q<HTMLInputElement>(h, "[data-links-search]")!.value).toBe("fold");
    expect(keys(h)).toEqual([fold]);
    expect(rows(h.root)[0]?.selected).toBe(true);
    expect(pickedLink(h.scope)).toBe(fold);
  });

  test("DL-S-offline-or-failed — Preflight's links read fails: no 'No placed links', no image passes; Retry reads them again", async () => {
    covers("panel:paged.preflight");
    const h = await mountPanel(PreflightPanel, {
      id: "paged.preflight",
      document: checksDocument(),
    });
    await withInter(h);
    const reads = interceptReads(h.client, "links");
    reads.fail = "the engine is not answering";
    await h.mutate({
      op: "insertText",
      args: { storyId: CHECKS.story, offset: 0, text: "Edited. " },
    } as never);
    await h.settle();
    const failed = q(h, "[data-preflight-links-failed]")!;
    expect(failed.textContent).toContain("The placed links could not be read.");
    expect(h.root.textContent).not.toContain("No placed links.");
    // Image resolution, opened: the resolution is not said to pass.
    await h.click(
      [...h.root.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Image resolution"),
      )!,
    );
    expect(q(h, "[data-preflight-images-unchecked]")?.textContent).toBe(
      "Not checked: the placed links could not be read.",
    );
    expect(h.root.textContent).not.toContain("Every placed image is at");

    reads.fail = null;
    await h.click(failed.querySelector("[data-panel-retry]")!);
    await h.settle();
    expect(q(h, "[data-preflight-links-failed]")).toBeNull();
    expect(h.root.textContent).toContain("No placed links.");
  });
});

describe("Selected", () => {
  test("DL-S-selected — Links: the canvas selection's row is outlined and named On canvas, the picked row tinted and barred; one tab stop that the arrows move, Enter picks, Locate links the canvas back", async () => {
    covers("panel:paged.links");
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      scene: twoPictures,
    });
    const { fold, cover } = h.scene as unknown as {
      fold: string;
      cover: string;
    };
    const row = (id: string) => q(h, `[data-list-row="${id}"]`)!;
    const listbox = q(h, '[role="listbox"]')!;
    expect(listbox.getAttribute("aria-label")).toBe("Placements");
    const options = () => [
      ...listbox.querySelectorAll<HTMLElement>('[role="option"]'),
    ];
    const stops = () => options().filter((o) => o.tabIndex === 0);

    // The canvas selects cover.png: its row is linked, not picked.
    await h.select([{ kind: "rectangle", id: cover } as never]);
    expect(row(cover).getAttribute("data-linked")).toBe("true");
    expect(row(cover).querySelector("[data-row-linked]")?.textContent).toBe(
      "On canvas",
    );
    expect(row(cover).getAttribute("aria-selected")).toBe("false");
    expect(row(fold).hasAttribute("data-linked")).toBe(false);

    // One tab stop; the arrows move the focus, not the pick.
    expect(stops()).toHaveLength(1);
    await act(async () => stops()[0]!.focus());
    const foldAt = options().indexOf(row(fold));
    await h.user.keyboard(foldAt === 0 ? "{Home}" : "{End}");
    expect(document.activeElement).toBe(row(fold));
    expect(stops()).toEqual([row(fold)]);
    expect(row(fold).getAttribute("aria-selected")).toBe("false");
    // Enter picks: tinted, with the bar on its edge.
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(pickedLink(h.scope)).toBe(fold);
    expect(row(fold).getAttribute("aria-selected")).toBe("true");
    expect(row(fold).style.boxShadow).toContain("inset 3px 0 0");
    expect(row(cover).getAttribute("aria-selected")).toBe("false");
    // Moving on keeps the pick; still one stop, one focus.
    await h.user.keyboard(foldAt === 0 ? "{ArrowDown}" : "{ArrowUp}");
    expect(document.activeElement).toBe(row(cover));
    expect(stops()).toEqual([row(cover)]);
    expect(
      options().filter((o) => o.getAttribute("aria-selected") === "true"),
    ).toEqual([row(fold)]);

    // Locate: the canvas follows the pick, and the linked mark moves.
    await h.click(q(h, '[data-link-action="locate"]')!);
    for (
      let i = 0;
      i < 40 && h.paged.selection.elementSelection[0]?.id !== fold;
      i++
    )
      await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([
      { kind: "rectangle", id: fold },
    ]);
    expect(row(fold).getAttribute("data-linked")).toBe("true");
    expect(row(cover).hasAttribute("data-linked")).toBe(false);
    expect(row(fold).getAttribute("aria-selected")).toBe("true");
  });
});
