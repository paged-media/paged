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
// The read is the engine's (protocol 92, engine ADR 1390): the document
// threads one story through a frame on each of its three pages, and the
// dialog shows what the engine answers for pages 2–3.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { PagesPanel } from "../../src/panels/pages/module/panels";
import { mountPanel, unmountAll } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";
import { routeShellEvents, withViewport } from "./support/structure";

afterEach(unmountAll);

async function three() {
  const h = await mountPanel(PagesPanel, {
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
  // One story threaded through a text frame on each page.
  const frames: string[] = [];
  for (const pageId of h.paged.document.handle!.pageIds) {
    const reply = (await h.mutate({
      op: "insertTextFrame",
      args: { pageId: String(pageId), bounds: [72, 72, 120, 300] },
    } as never)) as { payload?: { createdId?: { id: string } } };
    frames.push(reply.payload!.createdId!.id);
  }
  const stories = (await h.client.collection("stories")) as Array<{
    selfId: string;
    frames: string[];
  }>;
  const story = stories.find((s) => s.frames.includes(frames[0]!))!.selfId;
  await h.mutate({
    op: "insertText",
    args: { storyId: story, offset: 0, text: "The harbour opened at dawn" },
  } as never);
  for (let i = 1; i < frames.length; i++)
    await h.mutate({
      op: "linkFrames",
      args: { from: frames[i - 1]!, to: frames[i]! },
    } as never);
  await h.settle();
  await withViewport(h, [800, 600]);
  return h;
}

type H = Awaited<ReturnType<typeof three>>;

const ids = (h: H) => h.paged.document.handle!.pageIds.map(String);
const tile = (h: H, page: number) =>
  h.root.querySelector<HTMLButtonElement>(
    `button[data-page-tile="${ids(h)[page - 1]}"]`,
  )!;
const dialog = () => document.querySelector<HTMLElement>("[data-delete-pages]");
const inDialog = (sel: string) =>
  dialog()?.querySelector<HTMLButtonElement>(sel) ?? null;

/** Pages 2–3 picked; the engine's read, recorded as the dialog asks it. */
async function asked(h: H, reads: string[][]) {
  const client = h.client as unknown as {
    pageDeleteConsequences: (p: readonly string[]) => Promise<unknown>;
  };
  expect(typeof client.pageDeleteConsequences).toBe("function");
  const engine = client.pageDeleteConsequences.bind(h.client);
  client.pageDeleteConsequences = (pageIds) => {
    reads.push([...pageIds]);
    return engine(pageIds);
  };
  await h.click(tile(h, 2));
  await h.act(() => {
    fireEvent.click(tile(h, 3), { shiftKey: true });
  });
  await h.settle();
  await choosePanelMenu(h, "[data-pages-delete]");
  for (
    let i = 0;
    i < 20 && !dialog()?.hasAttribute("data-delete-pages-step");
    i++
  )
    await h.settle();
}

describe("Delete pages: the consequences", () => {
  test("DL-13.16 — deleting pages that cut a thread leads with what the engine says it breaks and offers no removal until the story is reviewed; Escape leaves the pages", async () => {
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
    ).toEqual(["Text frames · 2", "Story continues · Page 1"]);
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

  test("DL-13.16 — Review story shows where the story resumes; Remove 2 pages removes exactly them in one step", async () => {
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
