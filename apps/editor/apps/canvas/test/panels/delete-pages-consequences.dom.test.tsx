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

// Remove spread? (Direct Layout 13.16) over the real engine: where the
// client offers the engine's page-delete consequence read, the delete
// dialog leads with what the deletion breaks, sends a deletion that cuts a
// thread through Review story first, and only that step removes the pages.
// The read is the engine's (protocol 92); until this client has it, the
// test gives the client the read with the agreed shape.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { NavigatorPanel } from "../../src/panels/pages/navigator-panel";
import type { PageDeleteConsequences } from "../../src/panels/pages/page-delete-consequences";
import { mountPanel, unmountAll } from "./harness";
import { routeShellEvents, withViewport } from "./support/structure";

afterEach(unmountAll);

async function three() {
  const h = await mountPanel(NavigatorPanel, {
    id: "paged.pages",
    document: "blank",
  });
  routeShellEvents(h);
  for (let i = 0; i < 2; i++) {
    const ids = h.paged.document.handle!.pageIds;
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: ids[ids.length - 1]!, masterId: null },
    } as never);
    await h.settle();
  }
  await withViewport(h, [800, 600]);
  return h;
}

type H = Awaited<ReturnType<typeof three>>;

const ids = (h: H) => h.paged.document.handle!.pageIds.map(String);
const tile = (h: H, page: number) =>
  h.root.querySelector<HTMLButtonElement>(
    `button[data-near="${ids(h)[page - 1]}"]`,
  )!;
const dialog = () => document.querySelector<HTMLElement>("[data-delete-pages]");
const inDialog = (sel: string) =>
  dialog()?.querySelector<HTMLButtonElement>(sel) ?? null;

const CONSEQUENCES: PageDeleteConsequences = {
  pagesLeft: 1,
  textFrames: 4,
  threads: [
    {
      storyId: "u1a",
      framesRemoved: 2,
      framesLeft: 1,
      continuesOnPage: 1,
      excerpt: "The harbour opened at dawn",
    },
  ],
  pictures: [{ elementId: "img1", name: "Hero image" }],
  bookmarks: 1,
  hyperlinkDestinations: 0,
};

/** Pages 2–3 picked, the client given the consequence read. */
async function asked(h: H, reads: string[][]) {
  (
    h.client as unknown as {
      pageDeleteConsequences: (p: readonly string[]) => Promise<unknown>;
    }
  ).pageDeleteConsequences = async (pageIds) => {
    reads.push([...pageIds]);
    return CONSEQUENCES;
  };
  await h.click(tile(h, 2));
  await h.act(() => {
    fireEvent.click(tile(h, 3), { shiftKey: true });
  });
  await h.settle();
  await h.click(
    h.root.querySelector<HTMLButtonElement>(
      '[data-toolbar-btn="delete-pages"]',
    )!,
  );
  for (
    let i = 0;
    i < 20 && !dialog()?.hasAttribute("data-delete-pages-step");
    i++
  )
    await h.settle();
}

describe("Delete pages: the consequences", () => {
  test("it leads with what the deletion breaks and offers no removal until the story is reviewed; Escape leaves the pages", async () => {
    covers("panel:paged.pages");
    const h = await three();
    const reads: string[][] = [];
    await asked(h, reads);
    const pinned = ids(h).slice(1);
    expect(reads).toEqual([pinned]);
    expect(dialog()!.getAttribute("data-delete-pages-step")).toBe(
      "consequences",
    );
    expect(
      dialog()!.querySelector("[data-delete-pages-lead]")!.textContent,
    ).toBe(
      "Removing these 2 pages would leave 1 page and interrupt a threaded story.",
    );
    expect(
      [...dialog()!.querySelectorAll("[data-affected]")].map(
        (e) => e.textContent,
      ),
    ).toEqual([
      "Text frames · 4",
      "Placed picture · Hero image",
      "Bookmark · 1 destination",
      "Story continues · Page 1",
    ]);
    expect(dialog()!.textContent).toContain(
      "Inspect the story before removing these pages. Linked source files will stay on disk.",
    );
    expect(inDialog("[data-delete-pages-confirm]")).toBeNull();
    expect(inDialog("[data-delete-pages-review-story]")!.textContent).toBe(
      "Review story",
    );
    expect(
      (document.activeElement as HTMLElement | null)?.hasAttribute(
        "data-delete-pages-cancel",
      ),
    ).toBe(true);

    const from = h.mark();
    await h.act(() => {
      fireEvent.keyDown(document.activeElement ?? dialog()!, {
        key: "Escape",
      });
    });
    await h.settle();
    expect(dialog()).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(ids(h)).toHaveLength(3);
  });

  test("Review story shows where the story resumes; Remove 2 pages removes exactly them in one step", async () => {
    covers("panel:paged.pages");
    const h = await three();
    const reads: string[][] = [];
    await asked(h, reads);
    const pinned = ids(h).slice(1);
    await h.click(inDialog("[data-delete-pages-review-story]")!);
    expect(dialog()!.getAttribute("data-delete-pages-step")).toBe("review");
    expect(dialog()!.querySelector("[data-review-story]")!.textContent).toBe(
      "The story resumes on page 1: “The harbour opened at dawn”",
    );
    // Back returns to the consequences.
    await h.click(inDialog("[data-delete-pages-back]")!);
    expect(dialog()!.getAttribute("data-delete-pages-step")).toBe(
      "consequences",
    );
    await h.click(inDialog("[data-delete-pages-review-story]")!);
    const remove = inDialog("[data-delete-pages-confirm]")!;
    expect(remove.textContent).toBe("Remove 2 pages");
    const from = h.mark();
    await h.act(() => remove.click());
    for (let i = 0; i < 20 && dialog(); i++) await h.settle();
    expect(dialog()).toBeNull();
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: pinned.map((pageId) => ({ op: "deletePage", args: { pageId } })),
        },
      },
    ] as never);
    expect(ids(h)).toHaveLength(1);
  });
});
