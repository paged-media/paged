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

// The page selection in the Pages module's Thumbnails (the Direct Layout
// brief's three concepts) over the real engine: the tiles pick pages apart
// from the viewed spread, and Delete pages pins the range it asks about.
// Nine pages: a blank document and eight more.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { getPageSelection } from "@paged-media/shell";

import { PagesPanel } from "../../src/panels/pages/module/panels";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import { mountPanel, unmountAll } from "./harness";
import {
  choosePanelMenu,
  closePanelMenu,
  panelMenuItem,
} from "./support/panel-menu";
import {
  cameraLandsOn,
  routeShellEvents,
  withViewport,
} from "./support/structure";

afterEach(unmountAll);

async function nine() {
  const h = await mountPanel(PagesPanel, {
    id: "paged.pages",
    document: "blank",
  });
  routeShellEvents(h);
  for (let i = 0; i < 8; i++) {
    const ids = h.paged.document.handle!.pageIds;
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: ids[ids.length - 1]!, masterId: null },
    } as never);
    await h.settle();
  }
  expect(h.paged.document.handle!.pageIds).toHaveLength(9);
  await withViewport(h, [800, 600]);
  return h;
}

type H = Awaited<ReturnType<typeof nine>>;

const ids = (h: H) => h.paged.document.handle!.pageIds.map(String);
const tile = (h: H, page: number) =>
  h.root.querySelector<HTMLButtonElement>(
    `button[data-page-tile="${ids(h)[page - 1]}"]`,
  )!;
const pressed = (h: H) =>
  ids(h)
    .map((_, i) => i + 1)
    .filter((n) => tile(h, n).getAttribute("aria-pressed") === "true");
/** Delete pages… in the panel's menu. */
const DELETE = "[data-pages-delete]";
const askDelete = (h: H) => choosePanelMenu(h, DELETE);
const dialog = () => document.querySelector<HTMLElement>("[data-delete-pages]");
const modified = async (h: H, el: Element, init: MouseEventInit) => {
  await h.act(() => {
    fireEvent.click(el, init);
  });
  await h.settle();
};

/** Pick pages 6–7: a click on 6, Shift on 7. */
async function pickSixSeven(h: H) {
  await h.click(tile(h, 6));
  await modified(h, tile(h, 7), { shiftKey: true });
  expect(pressed(h)).toEqual([6, 7]);
}

describe("Pages panel: the page selection", () => {
  test("a click jumps and picks; Shift and Cmd/Ctrl pick without moving the camera; nothing is sent", async () => {
    covers("panel:paged.pages");
    const h = await nine();
    const from = h.mark();
    await h.click(tile(h, 6));
    expect(pressed(h)).toEqual([6]);
    const rect = layoutPages(
      h.paged.document.handle!.pageSizesPt,
      h.paged.document.handle!.pageOriginsPt,
    )[5]!;
    await cameraLandsOn(h, fitCamera(800, 600, rect));
    const viewed = h.paged.camera.camera;

    await modified(h, tile(h, 7), { shiftKey: true });
    expect(pressed(h)).toEqual([6, 7]);
    await modified(h, tile(h, 9), { metaKey: true });
    expect(pressed(h)).toEqual([6, 7, 9]);
    await modified(h, tile(h, 9), { ctrlKey: true });
    expect(pressed(h)).toEqual([6, 7]);
    // The viewed spread stayed where the plain click put it.
    expect(h.paged.camera.camera).toEqual(viewed);
    expect(getPageSelection(h.scope)).toEqual([ids(h)[5], ids(h)[6]]);
    expect(h.mutations(from)).toEqual([]);
    expect(
      (await panelMenuItem(h, DELETE)).getAttribute("aria-disabled"),
    ).toBeNull();
    await closePanelMenu(h);
  });

  test("Delete pages is off until pages are picked", async () => {
    const h = await nine();
    const item = await panelMenuItem(h, DELETE);
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.textContent).toBe("Delete pages…Pick the pages first");
  });
});

describe("Pages panel: Delete pages pins its range", () => {
  test("it asks about pages 6–7, still after scrolling and moving the camera, and deletes exactly them in one undo step", async () => {
    covers("panel:paged.pages");
    const h = await nine();
    await pickSixSeven(h);
    const before = ids(h);
    const pinned = [before[5], before[6]];
    const undo = (await h.client.undoLog()).undoLen;

    await askDelete(h);
    expect(dialog()?.getAttribute("data-delete-pages")).toBe(pinned.join(" "));
    expect(
      dialog()?.querySelector("#delete-pages-title, h2, [id]")?.textContent,
    ).toContain("Delete pages 6–7?");
    // Cancel holds the focus, not Delete.
    expect(
      (document.activeElement as HTMLElement | null)?.hasAttribute(
        "data-delete-pages-cancel",
      ),
    ).toBe(true);

    // Scroll the panel and move the camera to page 1 under the dialog.
    const list = h.root.querySelector<HTMLElement>("[data-pages-list]")!;
    await h.act(() => {
      list.scrollTop = 400;
      fireEvent.scroll(list);
      h.paged.camera.setCamera({ scale: 0.3, tx: 0, ty: 0, rotation: 0 });
    });
    await h.settle();
    expect(dialog()?.textContent).toContain("Delete pages 6–7?");

    const from = h.mark();
    await h.act(() => {
      dialog()!
        .querySelector<HTMLButtonElement>("[data-delete-pages-confirm]")!
        .click();
    });
    for (let i = 0; i < 20 && dialog(); i++) await h.settle();
    expect(dialog()).toBeNull();
    // One batch of the two pinned pages, and nothing else.
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: pinned.map((pageId) => ({ op: "deletePage", args: { pageId } })),
        },
      },
    ] as never);
    const pages = (
      (await h.client.collection("pages")) as { selfId: string }[]
    ).map((p) => p.selfId);
    expect(pages).toEqual(before.filter((id) => !pinned.includes(id)));
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
    expect(getPageSelection(h.scope)).toEqual([]);
  });

  test("a pinned page that is gone: nothing is deleted, and it says so", async () => {
    const h = await nine();
    await pickSixSeven(h);
    const seven = ids(h)[6]!;
    await askDelete(h);
    expect(dialog()).not.toBeNull();
    // Page 7 goes some other way while the question is open.
    await h.mutate({ op: "deletePage", args: { pageId: seven } } as never);
    await h.settle();
    const from = h.mark();
    await h.act(() => {
      dialog()!
        .querySelector<HTMLButtonElement>("[data-delete-pages-confirm]")!
        .click();
    });
    for (let i = 0; i < 20; i++) {
      if (dialog()?.querySelector("[data-delete-pages-note]")) break;
      await h.settle();
    }
    expect(
      dialog()?.querySelector("[data-delete-pages-note]")?.textContent,
    ).toBe("The pages changed since this was opened. Nothing was deleted.");
    expect(h.mutations(from)).toEqual([]);
    expect(ids(h)).toHaveLength(8);
  });

  test("Cancel deletes nothing and keeps the selection", async () => {
    const h = await nine();
    await pickSixSeven(h);
    await askDelete(h);
    const from = h.mark();
    await h.click(
      dialog()!.querySelector<HTMLButtonElement>("[data-delete-pages-cancel]")!,
    );
    expect(dialog()).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(pressed(h)).toEqual([6, 7]);
  });
});
