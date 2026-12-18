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

// The Styles browser's cell and table faces (the brief's 16.01 and 16.07),
// headless over the real engine: the selected cell or table is named with
// its style, a row applies to it, and "Create from this cell" makes a style
// from the cell's own formatting without touching its assignment.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { CellStylesPanel } from "../../src/panels/styles/cell-styles-panel";
import { TableStylesPanel } from "../../src/panels/styles/table-styles-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(() => unmountAll());

type H = PanelHarness<RichScene>;

const enter = (h: H, row: number, col: number) =>
  h.enterTable({
    storyId: h.scene.tableStoryId,
    tableId: h.scene.tableId,
    row,
    col,
    pageId: h.scene.pageId,
    frameBounds: null,
  });

const cellAddr = (h: H, row: number, col: number) =>
  `cell:${h.scene.tableId}/${row},${col}`;

const q = (h: H, sel: string) => h.root.querySelector<HTMLElement>(sel);

describe("Styles browser: cell styles", () => {
  test("Create from this cell, Apply to this cell off: the new style takes the cell's fill, the cell keeps its assignment; a row then applies the style in one undo step", async () => {
    covers("panel:paged.cell-styles");
    const h = await mountPanel(CellStylesPanel, {
      id: "paged.cell-styles",
      scene: richScene,
    });
    expect(q(h, "[data-cell-style-target]")?.textContent).toContain(
      "Select a table cell",
    );
    await enter(h, 1, 1);
    await h.mutate({
      op: "set",
      args: {
        address: cellAddr(h, 1, 1),
        path: "cellFillColor",
        value: { type: "colorRef", value: h.scene.red },
      },
    } as never);
    await h.settle();
    const target = q(h, "[data-cell-style-target]")!;
    expect(target.getAttribute("data-cell-style-target")).toBe("2,2");
    expect(target.textContent).toContain("Row 2, Column 2");
    const assigned = await h.get(cellAddr(h, 1, 1), "appliedCellStyle");

    await h.click(q(h, "[data-create-from-cell] summary")!);
    await h.user.clear(
      h.root.querySelector<HTMLInputElement>("[data-create-from-cell-name]")!,
    );
    await h.user.type(
      h.root.querySelector<HTMLInputElement>("[data-create-from-cell-name]")!,
      "Price highlight",
    );
    expect(
      h.root.querySelector<HTMLInputElement>("[data-create-from-cell-apply]")!
        .checked,
    ).toBe(false);
    const mark = h.mark();
    await h.click(q(h, '[data-cockpit-action="create-cell-style-from-cell"]')!);
    await h.settle();
    const sent = h.mutations(mark) as unknown as Array<{
      op: string;
      args: { ops: Array<{ op: string; args: Record<string, unknown> }> };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.op).toBe("batch");
    const created = sent[0]!.args.ops[0]!;
    expect(created.op).toBe("createCellStyle");
    expect(created.args.name).toBe("Price highlight");
    const selfId = created.args.selfId as string;
    expect(await h.get(`style:cell/${selfId}`, "cellFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    expect(await h.get(cellAddr(h, 1, 1), "appliedCellStyle")).toEqual(
      assigned,
    );
    expect(q(h, `[data-style-id="${CSS.escape(selfId)}"]`)).not.toBeNull();

    // A row applies its style to the selected cell, one undo step.
    await h.click(q(h, `[data-apply-cell-style="${CSS.escape(selfId)}"]`)!);
    expect(await h.get(cellAddr(h, 1, 1), "appliedCellStyle")).toEqual({
      type: "text",
      value: selfId,
    });
    expect(
      q(h, `[data-style-id="${CSS.escape(selfId)}"]`)?.getAttribute(
        "data-applied",
      ),
    ).toBe("true");
    await h.act(() => h.client.undo());
    expect(await h.get(cellAddr(h, 1, 1), "appliedCellStyle")).toEqual(
      assigned,
    );
  });
});

describe("Styles browser: table styles", () => {
  test("the selected table: its regions as the model counts them, and a row assigns its style in one undo step", async () => {
    covers("panel:paged.table-styles");
    const h = await mountPanel(TableStylesPanel, {
      id: "paged.table-styles",
      scene: richScene,
    });
    expect(q(h, "[data-table-style-target]")?.textContent).toContain(
      "Select a table cell",
    );
    await enter(h, 0, 0);
    await h.settle();
    expect(
      q(h, "[data-table-regions]")?.getAttribute("data-table-regions"),
    ).toBe("0/2/0");
    const table = `table:${h.scene.tableId}`;
    const before = await h.get(table, "appliedTableStyle");
    const mark = h.mark();
    await h.click(
      q(h, `[data-apply-table-style="${CSS.escape(h.scene.tableStyle)}"]`)!,
    );
    expect(h.mutations(mark)).toEqual([
      {
        op: "set",
        args: {
          address: table,
          path: "appliedTableStyle",
          value: { type: "text", value: h.scene.tableStyle },
        },
      },
    ] as never);
    expect(await h.get(table, "appliedTableStyle")).toEqual({
      type: "text",
      value: h.scene.tableStyle,
    });
    await h.act(() => h.client.undo());
    expect(await h.get(table, "appliedTableStyle")).toEqual(before);
  });
});
