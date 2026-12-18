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

// Table Styles over several tables (the brief's 16.07): the document's
// tables with their header, body and footer rows from the engine's table
// read, the picked style's region cell styles, the local exceptions of
// the picked tables, and "Apply to N" as one batch and one undo step.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { Mutation, TableFacts } from "@paged-media/client";

import { TableStylesPanel } from "../../src/panels/styles/table-styles-panel";
import {
  apply,
  newestStory,
  resourcesScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(() => unmountAll());

interface TwoTables {
  pageId: string;
  first: { storyId: string; tableId: string };
  second: { storyId: string; tableId: string };
  material: string;
}

const EDGES = ["Top", "Bottom", "Left", "Right"].flatMap((e) => [
  `cell${e}EdgeStrokeColor`,
  `cell${e}EdgeStrokeWeight`,
]);

/** Two price tables, one and two header rows deep, text in their cells,
 *  no local formatting but three filled cells, and a Material prices
 *  style. */
const twoTables: SceneBuilder<TwoTables> = async (ctx) => {
  const { red } = await resourcesScene(ctx);
  const { client, handle } = ctx;
  const pageId = handle.pageIds[0];
  const table = async (top: number, rows: number, headerRows: number) => {
    await apply(client, {
      op: "insertTextFrame",
      args: { pageId, bounds: [top, 72, top + 150, 400] },
    } as Mutation);
    const storyId = await newestStory(client);
    const reply = await apply(client, {
      op: "insertTable",
      args: { storyId, rows, cols: 2, headerRows },
    } as Mutation);
    const tableId = (reply.createdId as { id: { table_id: string } }).id
      .table_id;
    const ops: Mutation[] = [];
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < 2; col++)
        for (const path of EDGES)
          ops.push({
            op: "clearProperty",
            args: { address: `cell:${tableId}/${row},${col}`, path },
          } as Mutation);
    await apply(client, { op: "batch", args: { ops } } as Mutation);
    for (let row = 0; row < rows; row++)
      await apply(client, {
        op: "insertText",
        args: {
          storyId,
          offset: 0,
          text: row < headerRows ? `Head ${row + 1}` : `Paper ${row}`,
          cell: { tableId, row, col: 0 },
        },
      } as Mutation);
    return { storyId, tableId };
  };
  const first = await table(400, 3, 1);
  const second = await table(560, 4, 2);
  for (const [tableId, row, col] of [
    [first.tableId, 1, 1],
    [second.tableId, 2, 0],
    [second.tableId, 3, 1],
  ] as const)
    await apply(client, {
      op: "set",
      args: {
        address: `cell:${tableId}/${row},${col}`,
        path: "cellFillColor",
        value: { type: "colorRef", value: red },
      },
    } as Mutation);
  const material = "TableStyle/uMaterial";
  await apply(client, {
    op: "createTableStyle",
    args: { selfId: material, name: "Material prices" },
  } as Mutation);
  return { pageId, first, second, material };
};

type H = PanelHarness<TwoTables>;

const q = (h: H, sel: string) => h.root.querySelector<HTMLElement>(sel);

async function until(h: H, ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

async function facts(h: H, tableId: string): Promise<TableFacts> {
  const reply = await h.client.lookup({ kind: "table", tableId });
  return (reply as { answer: TableFacts }).answer;
}

const content = async (h: H, storyId: string) =>
  JSON.stringify(
    await h.client.send({ kind: "requestStoryContent", payload: { storyId } }),
  ).replace(/"seq":\d+,/, "");

const filled = (f: TableFacts) =>
  f.cells
    .filter((c) => c.overrides.includes("fillColor"))
    .map((c) => `${c.row},${c.column}`);

describe("Table Styles: several tables (paged.table-styles)", () => {
  test("DL-16.07 — Material prices applied to tables with one and two header rows keeps each header depth and its cell text; one undo restores the prior styles and the three local exceptions", async () => {
    covers("panel:paged.table-styles");
    const h = (await mountPanel(TableStylesPanel, {
      id: "paged.table-styles",
      scene: twoTables,
    })) as H;
    const { first, second } = h.scene;
    await h.enterTable({
      storyId: first.storyId,
      tableId: first.tableId,
      row: 0,
      col: 0,
      pageId: h.scene.pageId,
      frameBounds: null,
    });
    await until(
      h,
      () => h.root.querySelectorAll("[data-table-pick-row]").length === 2,
      "the tables",
    );
    expect(
      [...h.root.querySelectorAll("[data-table-rows]")].map((e) =>
        e.getAttribute("data-table-rows"),
      ),
    ).toEqual(["1/2/0", "2/2/0"]);
    const before = [
      (await facts(h, first.tableId)).tableStyle,
      (await facts(h, second.tableId)).tableStyle,
    ];
    const text = [
      await content(h, first.storyId),
      await content(h, second.storyId),
    ];

    await h.choose(
      q(h, "[data-table-style-pick]") as HTMLSelectElement,
      h.scene.material,
    );
    // The canvas table is picked; add the second.
    expect(
      (q(h, `[data-table-pick="${first.tableId}"]`) as HTMLInputElement)
        .checked,
    ).toBe(true);
    await h.click(q(h, `[data-table-pick="${second.tableId}"]`)!);
    const action = q(h, '[data-cockpit-action="table-style-apply"]')!;
    expect(action.textContent).toBe("Apply to 2 tables");
    expect(
      q(h, "[data-table-exceptions]")!.getAttribute("data-table-exceptions"),
    ).toBe("3");
    // Clear the three exceptions.
    for (const box of [
      ...h.root.querySelectorAll<HTMLInputElement>(
        "[data-table-exception-keep]",
      ),
    ])
      await h.click(box);

    const from = h.mark();
    await h.click(action);
    await h.settle();
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { ops: Array<{ op: string }> };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.op).toBe("batch");
    const after = [
      await facts(h, first.tableId),
      await facts(h, second.tableId),
    ];
    expect(after.map((f) => f.tableStyle)).toEqual([
      h.scene.material,
      h.scene.material,
    ]);
    // Header depths and cell text as they were.
    expect(after.map((f) => f.headerRows)).toEqual([1, 2]);
    expect([
      await content(h, first.storyId),
      await content(h, second.storyId),
    ]).toEqual(text);
    expect(after.flatMap(filled)).toEqual([]);

    // One undo: the prior styles and the three exceptions.
    await h.act(() => h.client.undo());
    const undone = [
      await facts(h, first.tableId),
      await facts(h, second.tableId),
    ];
    expect(undone.map((f) => f.tableStyle)).toEqual(before);
    expect(undone.map(filled)).toEqual([["1,1"], ["2,0", "3,1"]]);
  });

  test("exceptions kept by default: Apply assigns the style and leaves the local fills", async () => {
    covers("panel:paged.table-styles");
    const h = (await mountPanel(TableStylesPanel, {
      id: "paged.table-styles",
      scene: twoTables,
    })) as H;
    const { second } = h.scene;
    await h.enterTable({
      storyId: second.storyId,
      tableId: second.tableId,
      row: 0,
      col: 0,
      pageId: h.scene.pageId,
      frameBounds: null,
    });
    await until(
      h,
      () => q(h, "[data-table-style-apply]") !== null,
      "the panel",
    );
    await h.choose(
      q(h, "[data-table-style-pick]") as HTMLSelectElement,
      h.scene.material,
    );
    const action = q(h, '[data-cockpit-action="table-style-apply"]')!;
    expect(action.textContent).toBe("Apply to this table");
    expect(
      q(h, "[data-table-exceptions]")!.getAttribute("data-table-exceptions"),
    ).toBe("2");
    await h.click(action);
    await h.settle();
    const f = await facts(h, second.tableId);
    expect(f.tableStyle).toBe(h.scene.material);
    expect(filled(f)).toEqual(["2,0", "3,1"]);
  });
});
