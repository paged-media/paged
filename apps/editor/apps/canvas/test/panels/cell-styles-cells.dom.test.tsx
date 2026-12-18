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

// Cell Styles over several cells (the brief's 16.01): the canvas picks one
// cell, the panel adds more of its table; each picked cell is named with
// its style and local formatting from the engine's table read, and
// "Create from a cell" takes the chosen source cell's formatting while the
// cells keep their assignments unless asked.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { Mutation } from "@paged-media/client";

import { CellStylesPanel } from "../../src/panels/styles/cell-styles-panel";
import {
  apply,
  newestStory,
  resourcesScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(() => unmountAll());

interface PriceTable {
  pageId: string;
  storyId: string;
  tableId: string;
  red: string;
  quantity: string;
  price: string;
}

/** A 3 × 3 table: B3 in Quantity, C3 in Price with a local red fill. */
const priceTable: SceneBuilder<PriceTable> = async (ctx) => {
  const { red } = await resourcesScene(ctx);
  const { client, handle } = ctx;
  const pageId = handle.pageIds[0];
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId, bounds: [400, 72, 560, 400] },
  } as Mutation);
  const storyId = await newestStory(client);
  const table = await apply(client, {
    op: "insertTable",
    args: { storyId, rows: 3, cols: 3 },
  } as Mutation);
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  const quantity = "CellStyle/uQuantity";
  const price = "CellStyle/uPrice";
  for (const [selfId, name] of [
    [quantity, "Quantity"],
    [price, "Price"],
  ])
    await apply(client, {
      op: "createCellStyle",
      args: { selfId, name },
    } as Mutation);
  const cell = (row: number, col: number) => `cell:${tableId}/${row},${col}`;
  for (const [address, style] of [
    [cell(2, 1), quantity],
    [cell(2, 2), price],
  ])
    await apply(client, {
      op: "set",
      args: {
        address,
        path: "appliedCellStyle",
        value: { type: "text", value: style },
      },
    } as Mutation);
  await apply(client, {
    op: "set",
    args: {
      address: cell(2, 2),
      path: "cellFillColor",
      value: { type: "colorRef", value: red },
    },
  } as Mutation);
  return { pageId, storyId, tableId, red, quantity, price };
};

type H = PanelHarness<PriceTable>;

const q = (h: H, sel: string) => h.root.querySelector<HTMLElement>(sel);
const cellAddr = (h: H, row: number, col: number) =>
  `cell:${h.scene.tableId}/${row},${col}`;

async function until(h: H, ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

async function inB3(): Promise<H> {
  const h = (await mountPanel(CellStylesPanel, {
    id: "paged.cell-styles",
    scene: priceTable,
  })) as H;
  await h.enterTable({
    storyId: h.scene.storyId,
    tableId: h.scene.tableId,
    row: 2,
    col: 1,
    pageId: h.scene.pageId,
    frameBounds: null,
  });
  await until(h, () => q(h, "[data-cell-pick-grid]") !== null, "the table");
  return h;
}

const rows = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-cell-set-row]")].map((r) => [
    r.getAttribute("data-cell-set-row"),
    r.querySelector("[data-cell-set-style]")!.textContent,
  ]);

describe("Cell Styles: several cells (paged.cell-styles)", () => {
  test("DL-16.01 — B3 and C3 with different styles: Price highlight is created from C3 with Apply to both cells off; it takes C3's local fill and both cells keep their styles", async () => {
    covers("panel:paged.cell-styles");
    const h = await inB3();
    expect(rows(h)).toEqual([["B3", "Quantity"]]);
    expect(q(h, "[data-cell-set-mixed]")).toBeNull();

    // Add C3: both named with their styles, the styles mixed.
    await h.click(q(h, "[data-cell-pick-grid] summary")!);
    await h.click(q(h, '[data-cell-pick="C3"]')!);
    expect(rows(h)).toEqual([
      ["B3", "Quantity"],
      ["C3", "Price"],
    ]);
    expect(
      q(h, '[data-cell-set-row="C3"] [data-cell-set-local]')!.textContent,
    ).toContain("Fill");
    expect(q(h, "[data-cell-set-mixed]")).not.toBeNull();

    await h.click(q(h, "[data-create-from-cell] summary")!);
    const source = q(h, "[data-create-from-cell-source]") as HTMLSelectElement;
    expect([...source.options].map((o) => o.textContent)).toEqual([
      "B3 · Quantity",
      "C3 · Price",
    ]);
    await h.choose(source, "2,2");
    const name = q(h, "[data-create-from-cell-name]") as HTMLInputElement;
    await h.user.clear(name);
    await h.user.type(name, "Price highlight");
    const applyBoth = q(h, "[data-create-from-cell-apply]") as HTMLInputElement;
    expect(applyBoth.checked).toBe(false);
    expect(applyBoth.closest("label")!.textContent).toContain(
      "Apply to both cells",
    );

    const from = h.mark();
    await h.click(q(h, '[data-cockpit-action="create-cell-style-from-cell"]')!);
    await h.settle();
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: Array<{ op: string; args: Record<string, unknown> }> };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.op).toBe("batch");
    const created = sent[0]!.args.ops[0]!;
    expect(created.args.name).toBe("Price highlight");
    // No assignment in the batch.
    expect(
      sent[0]!.args.ops.filter((o) => o.args.path === "appliedCellStyle"),
    ).toEqual([]);
    const selfId = created.args.selfId as string;
    // The definition carries C3's local fill …
    expect(await h.get(`style:cell/${selfId}`, "cellFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    // … and both cells keep their own styles.
    expect(await h.get(cellAddr(h, 2, 1), "appliedCellStyle")).toEqual({
      type: "text",
      value: h.scene.quantity,
    });
    expect(await h.get(cellAddr(h, 2, 2), "appliedCellStyle")).toEqual({
      type: "text",
      value: h.scene.price,
    });
    // One undo removes the new style again.
    await h.act(() => h.client.undo());
    await until(
      h,
      () => q(h, `[data-style-id="${CSS.escape(selfId)}"]`) === null,
      "the style gone",
    );
  });

  test("Apply to both cells on: the new style is assigned to every picked cell in the same batch", async () => {
    covers("panel:paged.cell-styles");
    const h = await inB3();
    await h.click(q(h, "[data-cell-pick-grid] summary")!);
    await h.click(q(h, '[data-cell-pick="C3"]')!);
    await h.click(q(h, "[data-create-from-cell] summary")!);
    await h.click(q(h, "[data-create-from-cell-apply]")!);
    const from = h.mark();
    await h.click(q(h, '[data-cockpit-action="create-cell-style-from-cell"]')!);
    await h.settle();
    const sent = h.mutations(from) as unknown as Array<{
      args: { ops: Array<{ op: string; args: Record<string, unknown> }> };
    }>;
    const selfId = sent[0]!.args.ops[0]!.args.selfId as string;
    for (const [row, col] of [
      [2, 1],
      [2, 2],
    ])
      expect(await h.get(cellAddr(h, row, col), "appliedCellStyle")).toEqual({
        type: "text",
        value: selfId,
      });
    // Unpicking C3 leaves B3 alone again.
    await h.click(q(h, '[data-cell-pick="C3"]')!);
    expect(rows(h).map((r) => r[0])).toEqual(["B3"]);
  });
});
