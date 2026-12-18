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

// The Table panel's merge over the real engine (the brief's 17.13): a
// table with two header rows, B3 and C3 merged as a named proposal whose
// contents keep both values, the panel closed and opened again, and one
// Undo that returns both original cells.

import { afterEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { covers } from "@paged-media/test-kit";
import type { Mutation } from "@paged-media/client";

import { TablePanel } from "../../src/panels/tables/table-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

interface PricesScene {
  pageId: string;
  storyId: string;
  tableId: string;
}

/** Material prices: two header rows over two body rows, three columns. */
const ROWS = [
  ["Stock", "Weight", "Price"],
  ["", "gsm", "per sheet"],
  ["Cotton", "120 gsm", "€0.42"],
  ["Kraft", "180 gsm", "€0.58"],
];

const pricesScene: SceneBuilder<PricesScene> = async ({ client, handle }) => {
  const pageId = handle.pageIds[0]!;
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId, bounds: [72, 72, 400, 540] },
  } as Mutation);
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
  }>;
  const storyId = stories[stories.length - 1]!.selfId;
  const table = await apply(client, {
    op: "insertTable",
    args: { storyId, rows: 4, cols: 3, headerRows: 2 },
  } as Mutation);
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  for (const [row, cells] of ROWS.entries())
    for (const [col, text] of cells.entries())
      if (text)
        await apply(client, {
          op: "insertText",
          args: { storyId, offset: 0, text, cell: { tableId, row, col } },
        } as Mutation);
  return { pageId, storyId, tableId };
};

type H = PanelHarness<PricesScene>;

/** The panel, and a way to close it and open it again. */
function Reopenable() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-test-toggle onClick={() => setOpen((o) => !o)}>
        toggle
      </button>
      {open ? <TablePanel /> : null}
    </>
  );
}

const q = <E extends Element = HTMLElement>(h: H, selector: string) => {
  const el = h.root.querySelector<E>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};
const text = (h: H, selector: string) => q(h, selector).textContent;
const tab = (h: H, view: string) =>
  h.click(q(h, `[data-table-view-tab="${view}"]`));
const cellText = async (h: H, row: number, col: number) =>
  (
    (await h.get(`cell:${h.scene.tableId}/${row},${col}`, "text")) as {
      value: string;
    }
  ).value;
const span = async (h: H, row: number, col: number) => [
  (
    (await h.get(`cell:${h.scene.tableId}/${row},${col}`, "rowSpan")) as {
      value: number;
    }
  ).value,
  (
    (await h.get(`cell:${h.scene.tableId}/${row},${col}`, "columnSpan")) as {
      value: number;
    }
  ).value,
];

describe("Table: merge as a named proposal", () => {
  test("DL-17.13 — two header rows, B3 and C3 merged, the panel reopened shows both values and the header depth; one Undo returns both cells", async () => {
    covers("panel:paged.table");
    const h = await mountPanel(Reopenable, {
      id: "paged.table",
      scene: pricesScene,
    });
    // B3: the first body row (row 3, under two header rows), column B.
    await h.enterTable({
      storyId: h.scene.storyId,
      tableId: h.scene.tableId,
      row: 2,
      col: 1,
      pageId: h.scene.pageId,
      frameBounds: null,
    });
    expect(text(h, "[data-active-range-name]")).toBe("Row 3, Column 2");
    expect(text(h, "[data-active-range-text]")).toBe("120 gsm");
    await tab(h, "table");
    expect(text(h, "[data-header-count]")).toBe("2");

    // The proposal: one row, two columns, both values kept. Nothing is
    // written until the merge runs.
    await tab(h, "cell");
    expect(text(h, "[data-cell-span]")).toBe("1 × 1");
    const before = h.mark();
    await h.typeInto(q(h, '[data-num-input="merge-columns"]'), "2");
    expect(h.mutations(before)).toEqual([]);
    const merge = q<HTMLButtonElement>(
      h,
      '[data-cockpit-action="merge-cells"]',
    );
    expect(merge.textContent).toBe("Merge Row 3, columns 2–3");
    expect(q<HTMLSelectElement>(h, "[data-merge-keep]").value).toBe("both");
    await h.click(merge);
    // One write: the text moves and the span, as one batch.
    const sent = h.mutations(before);
    expect(sent).toHaveLength(1);
    expect((sent[0] as { op: string }).op).toBe("batch");
    expect(await cellText(h, 2, 1)).toBe("120 gsm\n€0.42");
    expect(await cellText(h, 2, 2)).toBe("");
    expect(await span(h, 2, 1)).toEqual([1, 2]);

    // Close the panel and open it again: it reads the merge back.
    await h.click(q(h, "[data-test-toggle]"));
    expect(h.root.querySelector("[data-table-panel]")).toBeNull();
    await h.click(q(h, "[data-test-toggle]"));
    expect(text(h, "[data-active-range-name]")).toBe("Row 3, columns 2–3");
    expect(text(h, "[data-active-range-text]")).toBe("120 gsm\n€0.42");
    expect(text(h, "[data-cell-span]")).toBe("1 × 2");
    await tab(h, "table");
    expect(text(h, "[data-header-count]")).toBe("2");
    expect(text(h, "[data-table-dims]")).toBe("4 × 3");

    // One Undo: both original cells, their text and their span.
    await h.act(() => h.client.undo());
    expect(await cellText(h, 2, 1)).toBe("120 gsm");
    expect(await cellText(h, 2, 2)).toBe("€0.42");
    expect(await span(h, 2, 1)).toEqual([1, 1]);
    expect(text(h, "[data-cell-span]")).toBe("1 × 1");
    expect(text(h, "[data-active-range-text]")).toBe("120 gsm");
    expect(text(h, "[data-header-count]")).toBe("2");
  });

  test("an unread table size holds the merge; a proposal of one cell runs nothing", async () => {
    covers("panel:paged.table");
    const h = await mountPanel(TablePanel, {
      id: "paged.table",
      scene: pricesScene,
    });
    await h.enterTable({
      storyId: h.scene.storyId,
      tableId: h.scene.tableId,
      row: 3,
      col: 2,
      pageId: h.scene.pageId,
      frameBounds: null,
    });
    const merge = () =>
      q<HTMLButtonElement>(h, '[data-cockpit-action="merge-cells"]');
    // 1 × 1 is no merge.
    expect(merge().disabled).toBe(true);
    expect(q(h, "[data-merge-note]").getAttribute("data-merge-note")).toBe(
      "refused",
    );
    // Two columns from the last column do not fit: refused, with the room.
    await h.typeInto(q(h, '[data-num-input="merge-columns"]'), "2");
    expect(merge().disabled).toBe(true);
    expect(text(h, "[data-merge-note]")).toContain("1 rows and 1 columns");
    // Cancel returns the proposal to the cell's own span.
    await h.click(q(h, '[data-cockpit-action="merge-cancel"]'));
    expect(
      q<HTMLInputElement>(h, '[data-num-input="merge-columns"]').value,
    ).toBe("1");
  });
});
