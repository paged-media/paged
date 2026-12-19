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

// The Data overview's way into the data workspace and back (Direct Layout
// 30.02), over the real engines: the document's (canvas-wasm) and the data
// module's (data-js), through the editor's bundle loader, host options and
// schema renderer, in a right dock that keeps its tabs as the editor's does
// (ADR 240). Two bindings read the Unit price field through two queries; the
// Bindings list, searched for "price", shows both. Price caption's Open at
// Bind fields takes its address into the workspace, which names what it
// reads and where it is placed; Show frame selects that frame on page 7 and
// the inspector shows the mapping; Back to overview returns the focus to
// Price caption's row — not the other Unit price row — with the search and
// the scroll the overview had (`openPanel(id, { focus })`, extensions ADR
// 348 amendment 4).

import { existsSync } from "node:fs";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { dataBundle, sessionFor } from "@paged-media/data";

import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { apply } from "../panels/fixtures";
import { unmountAll } from "../panels/harness";
import {
  mountModulePanel,
  repoPath,
  wasmFromDisk,
} from "../panels/support/module-panel";

const DATA_WASM = repoPath(
  "modules/data/packages/data-bundle/bin/data_js_bg.wasm",
);
// The editor tests build the module wasm; locally a checkout without it
// skips.
const dataBuilt = existsSync(DATA_WASM) || process.env.CI === "true";

const OVERVIEW = "media.paged.data.panel.objects";
const WORKSPACE = "media.paged.data.panel.workspace";
const BINDING = "plugin:media.paged.data/binding/";
const PRICE_CAPTION = `${BINDING}Price caption`;
const UNIT_PRICE = `${BINDING}Unit price`;
const CSV =
  "sku,name,unit_price,stock\n0042,Ivory,4.5,16\n0083,Linen,5,0\n0017,Kraft,3.2,4\n";

let restore: () => void = () => {};
beforeAll(() => {
  restore = wasmFromDisk();
});
afterAll(() => restore());
afterEach(unmountAll);

/** Seven pages; a frame on page 2 and the price caption's on page 7. */
async function sevenPages(ctx: {
  client: Parameters<typeof apply>[0];
}): Promise<{ onTwo: string; onSeven: string; pages: string[] }> {
  const { client } = ctx;
  const pagesNow = async () =>
    ((await client.collection("pages")) as Array<{ selfId: string }>).map(
      (p) => p.selfId,
    );
  for (let i = 0; i < 6; i++) {
    const at = await pagesNow();
    await apply(client, {
      op: "insertPage",
      args: { afterPageId: at[at.length - 1]!, masterId: null },
    });
  }
  const pages = await pagesNow();
  const frame = async (page: string) => {
    const made = await apply(client, {
      op: "insertTextFrame",
      args: { pageId: page, bounds: [72, 72, 108, 288] },
    });
    return `${made.createdId!.kind}:${String(made.createdId!.id)}`;
  };
  return {
    onTwo: await frame(pages[1]!),
    onSeven: await frame(pages[6]!),
    pages,
  };
}

describe.skipIf(!dataBuilt)("the Data overview's way back (DL-30.02)", () => {
  test("DL-30.02 — Open at Bind fields for Price caption, Show frame on page 7, Back to overview: the focus returns to Price caption's row while the Unit price row of another query matches the search too", async () => {
    covers(
      "panel:media.paged.data.panel.objects",
      "command:media.paged.data.command.defineBinding",
    );
    const h = await mountModulePanel(dataBundle, OVERVIEW, {
      scene: sevenPages,
      dock: [OVERVIEW, WORKSPACE],
      pages: true,
    });
    const { onTwo, onSeven, pages } = h.scene;
    // The canvas's camera, as the editor registers it: going to a page
    // makes it the page the user is on.
    const doors = pageDoorsOf(h.scope);
    doors.setPageGoTo((page) => {
      doors.publishActivePage(page);
      return true;
    });
    const session = sessionFor(h.bundleHost)!;
    await session.whenRestored();
    await session.registerCsvSource("papers", CSV);
    session.addQuery("all_papers", "SELECT * FROM papers", "recordStream");
    session.addQuery(
      "in_stock",
      "SELECT * FROM papers WHERE stock > 0",
      "recordStream",
    );
    await session.refreshData();
    // Unit price first: the row a search for "price" lists first.
    for (const [id, query, target] of [
      ["Unit price", "all_papers", onTwo],
      ["Price caption", "in_stock", onSeven],
    ] as const) {
      const r = await session.addPropertyBinding(id, {
        target,
        path: "frameText",
        query,
        expr: "unit_price",
      });
      expect(r.ok).toBe(true);
    }

    const overview = () =>
      h.root.querySelector<HTMLElement>(
        `[data-dl-id="${OVERVIEW}"][data-dl-content]`,
      )!;
    const row = (address: string) =>
      overview().querySelector<HTMLElement>(
        `[data-list-row="${address}"] [data-list-row-select]`,
      );
    const until = async (check: () => boolean, what: string) => {
      for (let i = 0; i < 300; i++) {
        if (check()) return;
        await h.act(() => new Promise((r) => setTimeout(r, 10)));
      }
      throw new Error(`timed out waiting for ${what}`);
    };
    await until(
      () => row(PRICE_CAPTION) !== null && row(UNIT_PRICE) !== null,
      "the two binding rows",
    );

    // The Bindings list, searched for "price": both rows.
    const list = row(PRICE_CAPTION)!.closest<HTMLElement>("[data-list]")!;
    const search = list.querySelector<HTMLInputElement>("[data-list-search]")!;
    expect(search.placeholder).toBe("Find a binding");
    await h.act(() => fireEvent.change(search, { target: { value: "price" } }));
    const shownRows = () =>
      [...list.querySelectorAll("[data-list-row]")].map((r) =>
        r.getAttribute("data-list-row"),
      );
    expect(shownRows()).toEqual([UNIT_PRICE, PRICE_CAPTION]);
    await h.act(() => fireEvent.click(row(PRICE_CAPTION)!));
    expect(h.bundleHost.bindings.get("data.objects.binding")).toBe(
      PRICE_CAPTION,
    );
    overview().scrollTop = 240;

    // Open at Bind fields: the workspace, with what the binding reads and
    // where it is placed.
    await h.act(() =>
      fireEvent.click(
        overview().querySelector<HTMLElement>(
          `[data-list-row="${PRICE_CAPTION}"] [data-list-action]`,
        )!,
      ),
    );
    expect(h.activeTab()).toBe(WORKSPACE);
    const workspace = h.root.querySelector<HTMLElement>(
      `[data-dl-id="${WORKSPACE}"][data-dl-content]`,
    )!;
    const from = () =>
      workspace.querySelector<HTMLElement>(
        `[data-data-from-overview="${PRICE_CAPTION}"]`,
      );
    await until(
      () => from()?.querySelector("[data-data-from-overview-frame]") != null,
      "the binding's frame",
    );
    expect(
      workspace
        .querySelector("[data-data-workspace]")!
        .getAttribute("data-data-workspace"),
    ).toBe("bind");
    expect(
      from()!.querySelector("[data-data-from-overview-reads]")!.textContent,
    ).toBe("Reads unit_price from in_stock");
    expect(
      from()!.querySelector("[data-data-from-overview-frame]")!.textContent,
    ).toMatch(/ on p\. 7$/);

    // Show frame: that frame on page 7 is selected, and the inspector shows
    // the mapping.
    await h.act(() =>
      fireEvent.click(from()!.querySelector("[data-data-show-frame]")!),
    );
    const selected = () =>
      h.bundleHost.selection.get().map((e) => `${e.kind}:${String(e.id)}`);
    await until(
      () => selected().join() === onSeven,
      "the frame on page 7 selected",
    );
    const geometry = await h.bundleHost.document.elementGeometry(
      h.bundleHost.selection.get(),
    );
    expect(geometry[0]?.pageId).toBe(pages[6]!);
    expect(h.bundleHost.viewport.activePage()).toBe(pages[6]!);
    await until(
      () =>
        workspace.querySelector('[data-data-inspected="Price caption"]') !==
        null,
      "the inspector's mapping",
    );

    // Back to overview: the overview, its search and scroll as they were,
    // the focus on Price caption's row, which is scrolled into view.
    const scrolled = spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      await h.act(() =>
        fireEvent.click(
          from()!.querySelector<HTMLElement>("[data-data-back-to-overview]")!,
        ),
      );
      expect(h.activeTab()).toBe(OVERVIEW);
      await until(
        () => document.activeElement === row(PRICE_CAPTION),
        "the focus on Price caption's row",
      );
      expect(document.activeElement).not.toBe(row(UNIT_PRICE));
      expect(scrolled.mock.contexts.at(-1)).toBe(row(PRICE_CAPTION));
    } finally {
      scrolled.mockRestore();
    }
    expect(search.value).toBe("price");
    expect(shownRows()).toEqual([UNIT_PRICE, PRICE_CAPTION]);
    expect(overview().scrollTop).toBe(240);
    expect(h.bundleHost.bindings.get("data.objects.binding")).toBe(
      PRICE_CAPTION,
    );
    expect(row(PRICE_CAPTION)!.getAttribute("aria-selected")).toBe("true");
    expect(row(PRICE_CAPTION)!.tabIndex).toBe(0);
  }, 120000);
});
