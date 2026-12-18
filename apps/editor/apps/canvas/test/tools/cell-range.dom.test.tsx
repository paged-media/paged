/*
 * This file is part of paged (https://paged.media).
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

// A cell range in the canvas table gesture (Direct Layout 09.22), over the
// real canvas and engine: a click selects a cell, Shift-click on another
// cell of the table makes the cells between a range, Shift+arrows move
// its far corner, and those keys are the range's while it is selected,
// not the object nudge's.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";

import type { ElementId, Mutation } from "@paged-media/client";
import { cellRangeOf } from "@paged-media/shell";
import {
  covers,
  GESTURE_TARGETS as T,
  gestureFixture,
} from "@paged-media/test-kit";

import { OBJECT_KEYBINDINGS } from "../../src/commands/object/keys";
import { apply } from "../panels/fixtures";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

interface Table {
  frame: ElementId;
  storyId: string;
  tableId: string;
}

/** A text frame with a 5 × 5 table, below the fixture's items. */
async function withTable(m: MountedCanvas): Promise<Table> {
  const pageId = m.state.handle!.pageIds[0]!;
  const made = await apply(m.client, {
    op: "insertTextFrame",
    args: { pageId, bounds: [540, 250, 770, 590] },
  } as Mutation);
  const frame = made.createdId as ElementId;
  const stories = (await m.client.collection("stories")) as Array<{
    selfId: string;
  }>;
  const storyId = stories[stories.length - 1]!.selfId;
  const table = await apply(m.client, {
    op: "insertTable",
    args: {
      storyId,
      rows: 5,
      cols: 5,
      columnWidths: [60, 60, 60, 60, 60],
      rowHeights: [30, 30, 30, 30, 30],
    },
  } as Mutation);
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  await m.settle();
  return { frame, storyId, tableId };
}

/** A point inside a cell, page-local, as the gesture DSL takes it. */
async function inCell(m: MountedCanvas, t: Table, row: number, col: number) {
  const [item] = await m.client.elementGeometry([
    {
      kind: "tableCell",
      id: { story_id: t.storyId, table_id: t.tableId, row, col },
    } as ElementId,
  ]);
  if (!item) throw new Error(`no cell ${row},${col}`);
  const [top, left, bottom, right] = item.bounds as number[];
  const tf = item.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const x = (left! + right!) / 2;
  const y = (top! + bottom!) / 2;
  return {
    page: 0,
    at: [
      tf[0]! * x + tf[2]! * y + tf[4]!,
      tf[1]! * x + tf[3]! * y + tf[5]!,
    ] as [number, number],
  };
}

const range = (m: MountedCanvas) => {
  const cell = m.state.tableCell;
  return cell ? cellRangeOf(cell) : null;
};

describe("DL-09.22 — a cell range: anchor plus focus, Shift-click and Shift+arrows in the canvas table gesture", () => {
  test("DL-09.22 — a click selects one cell, Shift-click a range from it, Shift+arrows move its far corner inside the table; the frame never moves", async () => {
    covers("command:paged.table.extendLeft");
    covers("command:paged.table.extendRight");
    covers("command:paged.table.extendUp");
    covers("command:paged.table.extendDown");
    covers("keybinding:shift+arrowleft→paged.table.extendLeft");
    covers("keybinding:shift+arrowright→paged.table.extendRight");
    covers("keybinding:shift+arrowup→paged.table.extendUp");
    covers("keybinding:shift+arrowdown→paged.table.extendDown");
    const m = (c = await mountCanvas(gestureFixture("targets")));
    const t = await withTable(m);
    // The object nudge on the same keys, as the app registers it, and a
    // spy on its command: Shift+arrows must not reach it here.
    const nudged: string[] = [];
    act(() => {
      for (const b of OBJECT_KEYBINDINGS)
        m.state.registries.keybindings.register(b);
      for (const id of new Set(OBJECT_KEYBINDINGS.map((b) => b.command)))
        if (!m.state.registries.commands.get(id))
          m.state.registries.commands.register({
            id,
            title: id,
            handler: () => void nudged.push(id),
          });
    });

    // B3: one cell, the degenerate range.
    await m.g
      .tool("paged.tool.select")
      .click(await inCell(m, t, 2, 1))
      .settle();
    expect(m.state.tableCell).toMatchObject({ row: 2, col: 1 });
    expect(m.state.tableCell?.focus ?? null).toBeNull();
    expect(range(m)).toEqual({ top: 2, left: 1, bottom: 2, right: 1 });
    const framed = m.state.elementSelection;
    const before = await m.bounds(t.frame);

    // Shift-click D4: B3–D4, the anchor kept, the frame still selected.
    await m.g.click(await inCell(m, t, 3, 3), { mods: ["shift"] }).settle();
    expect(m.state.tableCell).toMatchObject({
      row: 2,
      col: 1,
      focus: { row: 3, col: 3 },
    });
    expect(range(m)).toEqual({ top: 2, left: 1, bottom: 3, right: 3 });
    expect(m.state.elementSelection).toEqual(framed);
    // The range's cells, resolved for the outline.
    await m.settle();
    expect(m.state.tableCell?.rangeRects?.length).toBe(6);

    // Shift+Down, Shift+Right: the far corner moves to E5.
    await m.g.key("ArrowDown", { mods: ["shift"] }).settle();
    await m.g.key("ArrowRight", { mods: ["shift"] }).settle();
    expect(range(m)).toEqual({ top: 2, left: 1, bottom: 4, right: 4 });
    // The table's edge: one more stays where it is.
    await m.g.key("ArrowRight", { mods: ["shift"] }).settle();
    await m.g.key("ArrowDown", { mods: ["shift"] }).settle();
    expect(range(m)).toEqual({ top: 2, left: 1, bottom: 4, right: 4 });
    // Back over the anchor: the range turns, A1 to B3.
    for (let i = 0; i < 4; i++)
      await m.g.key("ArrowUp", { mods: ["shift"] }).settle();
    for (let i = 0; i < 4; i++)
      await m.g.key("ArrowLeft", { mods: ["shift"] }).settle();
    expect(range(m)).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });

    // None of it nudged the frame.
    expect(nudged).toEqual([]);
    expect(await m.bounds(t.frame)).toEqual(before);

    // A plain click on a cell: one cell again.
    await m.g.click(await inCell(m, t, 1, 1)).settle();
    expect(range(m)).toEqual({ top: 1, left: 1, bottom: 1, right: 1 });
    expect(m.state.tableCell?.focus ?? null).toBeNull();
  });

  test("DL-09.22 — Shift-click on the anchor's own cell shrinks a range to the cell; off the table it adds to the selection as before", async () => {
    const m = (c = await mountCanvas(gestureFixture("targets")));
    const t = await withTable(m);
    await m.g
      .tool("paged.tool.select")
      .click(await inCell(m, t, 0, 0))
      .settle();
    await m.g.click(await inCell(m, t, 1, 2), { mods: ["shift"] }).settle();
    expect(range(m)).toEqual({ top: 0, left: 0, bottom: 1, right: 2 });
    await m.g.click(await inCell(m, t, 0, 0), { mods: ["shift"] }).settle();
    expect(range(m)).toEqual({ top: 0, left: 0, bottom: 0, right: 0 });
    expect(m.state.tableCell?.focus ?? null).toBeNull();
    // Off the table, Shift-click is the selection's: the other frame is
    // added, and no cell is selected any more.
    await m.g
      .click(
        { page: 0, at: [T.frame.at[0], T.frame.at[1]] },
        { mods: ["shift"] },
      )
      .settle();
    expect(m.state.elementSelection).toEqual([t.frame, T.frame.id]);
    expect(m.state.tableCell).toBeNull();
  });
});
