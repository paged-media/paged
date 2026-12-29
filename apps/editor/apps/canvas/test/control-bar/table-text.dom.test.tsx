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

// Text in a table cell on the Direct Layout control bar (study 09.21, CB-2b)
// over the real engine: the cell context's level (Cell text), the cell's
// name, the text's own controls, the held style at a caret in the cell,
// and Select cell, the table's own command, handing over to the cell
// range's bar (CB-2a). The canvas puts a caret in a cell together with its
// cell (`canvas-panel.tsx`, ED-8); the test does both, as it does.

import { afterEach, describe, expect, test } from "bun:test";
import type { ContentSelection, Mutation } from "@paged-media/client";
import {
  useContentSelection,
  useOptionalTableSelection,
  useRegistries,
  type TableCellSelection,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import {
  buildTableCommands,
  TABLE_COMMAND_IDS,
} from "../../src/commands/target-commands/table";
import { registerHostControls } from "../../src/control-bar/contributions";
import { insertAt } from "../../src/ui/text-editing/text-edits";
import {
  apply,
  newestStory,
  resourcesScene,
  type SceneBuilder,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

const EMPHASIS = "CharacterStyle/Emphasis";
/** B3's text and its neighbour's, C3. */
const B3 = "Cotton bale";
const C3 = "Kraft";

interface TableScene {
  pageId: string;
  storyId: string;
  tableId: string;
}

/** A 4 × 4 table, B3 and C3 holding text; B3 filled Red with a 2 pt top
 *  rule; Emphasis, an italic character style. */
const tableScene: SceneBuilder<TableScene> = async (ctx) => {
  const { client, handle } = ctx;
  const { red } = await resourcesScene(ctx);
  const m = (x: unknown) => apply(client, x as Mutation);
  const pageId = handle.pageIds[0]!;
  await m({
    op: "insertTextFrame",
    args: { pageId, bounds: [72, 72, 400, 540] },
  });
  const storyId = await newestStory(client);
  const table = await m({
    op: "insertTable",
    args: {
      storyId,
      rows: 4,
      cols: 4,
      columnWidths: [100, 100, 100, 100],
      rowHeights: [30, 30, 30, 30],
    },
  });
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  for (const [row, col, text] of [
    [2, 1, B3],
    [2, 2, C3],
  ] as const)
    await m({
      op: "insertText",
      args: { storyId, offset: 0, text, cell: { tableId, row, col } },
    });
  const cell = `cell:${tableId}/2,1`;
  await m({
    op: "set",
    args: {
      address: cell,
      path: "cellFillColor",
      value: { type: "colorRef", value: red },
    },
  });
  await m({
    op: "set",
    args: {
      address: cell,
      path: "cellTopEdgeStrokeWeight",
      value: { type: "length", value: 2 },
    },
  });
  await m({
    op: "createCharacterStyle",
    args: { selfId: EMPHASIS, name: "Emphasis" },
  });
  return { pageId, storyId, tableId };
};

type H = PanelHarness<TableScene>;

let tables: ReturnType<typeof useOptionalTableSelection> = null;
let selected: ContentSelection | null = null;
let setSelected: (s: ContentSelection | null) => void = () => {};

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const t = useOptionalTableSelection();
  const { contentSelection, setContentSelection } = useContentSelection();
  useEffect(() => {
    tables = t;
    selected = contentSelection;
    setSelected = setContentSelection;
  });
  return <ControlBar width={2400} />;
}

async function mount(): Promise<H> {
  localStorage.clear();
  return (await mountPanel(Bar, {
    id: "paged.test.tableTextBar",
    scene: tableScene,
    // The table's own Select cell and Edit cell text, wired to this
    // editor's cell selection as the app wires it (`register-commands.ts`).
    registries: (r) => {
      for (const command of buildTableCommands({
        report: () => {},
        clear: () => {},
        role: () => "designer" as never,
        addressOf: () => "",
        tableCell: () => tables?.cell ?? null,
        selectTableCell: (cell) =>
          tables?.selectCell({
            ...cell,
            pageId: "" as TableCellSelection["pageId"],
            frameBounds: null,
            cellRect: null,
          }),
      }))
        if (
          command.id === TABLE_COMMAND_IDS.selectCell ||
          command.id === TABLE_COMMAND_IDS.editCellText
        )
          r.commands.register(command);
    },
  })) as H;
}

/** Text in B3 (`start`..`end`), its cell selected with it. */
async function inB3(h: H, start: number, end: number) {
  const { storyId, tableId, pageId } = h.scene;
  await h.act(async () => {
    tables!.selectCell({
      storyId,
      tableId,
      row: 2,
      col: 1,
      pageId: pageId as TableCellSelection["pageId"],
      frameBounds: null,
      cellRect: null,
    });
    setSelected({ storyId, start, end, cell: { tableId, row: 2, col: 1 } });
  });
  await h.settle();
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);
const control = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-bar-field="paged.layout.${id}"]`);
const level = (h: H) =>
  bar(h).querySelector<HTMLElement>("[data-bar-target-level]");
const cellText = (h: H, row: number, col: number, a: number, b: number) =>
  `storyRange:${h.scene.storyId}@${h.scene.tableId}/${row},${col}@${a}..${b}`;
const cellAddress = (h: H) => `cell:${h.scene.tableId}/2,1`;

describe("DL-09.21 — table text: Cell text, the cell's name, Select cell", () => {
  test("Change one word's size in B3, then Select cell: B3's fill and rule and C3's text are as they were", async () => {
    const h = await mount();
    const fill = await h.get(cellAddress(h), "cellFillColor");
    const rule = await h.get(cellAddress(h), "cellTopEdgeStrokeWeight");
    const baleSize = await h.get(cellText(h, 2, 1, 7, 11), "characterFontSize");
    const kraft = await h.get(cellText(h, 2, 2, 0, 5), "characterFontSize");

    // "Cotton" selected in B3: the text's bar, the cell's level and name.
    await inB3(h, 0, 6);
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.cell);
    expect(level(h)!.getAttribute("data-bar-target-level")).toBe("text");
    expect(level(h)!.querySelector('[aria-checked="true"]')!.textContent).toBe(
      "Cell text",
    );
    expect(field(h, "cell-name")!.textContent).toBe("B3");
    expect(field(h, "select-cell")!.textContent).toBe("Select cell");
    for (const id of ["paragraph-style", "font-family", "character-style"])
      expect(field(h, id)).not.toBeNull();
    expect(control(h, "justification")).not.toBeNull();

    // Size 14 on "Cotton" alone: one write on B3's own text, one step.
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    const from = h.mark();
    await h.typeInto(control(h, "fontSize")!.querySelector("input")!, "14");
    const writes = h.mutations(from);
    expect(writes.length).toBe(1);
    expect(
      (writes[0] as { args: { address: string; path: string } }).args,
    ).toMatchObject({
      address: cellText(h, 2, 1, 0, 6),
      path: "characterFontSize",
    });
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    expect(await h.get(cellText(h, 2, 1, 0, 6), "characterFontSize")).toEqual({
      type: "length",
      value: 14,
    });
    expect(await h.get(cellText(h, 2, 1, 7, 11), "characterFontSize")).toEqual(
      baleSize,
    );

    // Up: Select cell. The caret leaves, B3 is selected as a cell: the
    // cell range's bar, B3's fill and rule and C3's text as they were.
    await h.click(field(h, "select-cell")!);
    await h.settle();
    expect(selected).toBeNull();
    expect(tables!.cell).toMatchObject({ row: 2, col: 1 });
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.cellRange);
    expect(level(h)!.getAttribute("data-bar-target-level")).toBe("cell");
    expect(await h.get(cellAddress(h), "cellFillColor")).toEqual(fill);
    expect(await h.get(cellAddress(h), "cellTopEdgeStrokeWeight")).toEqual(
      rule,
    );
    expect(await h.get(cellText(h, 2, 2, 0, 5), "characterFontSize")).toEqual(
      kraft,
    );

    // And down again: Cell text puts the caret at the start of B3's text.
    await h.click(level(h)!.querySelector('[data-target-level="text"]')!);
    await h.settle();
    expect(selected).toMatchObject({
      start: 0,
      end: 0,
      cell: { row: 2, col: 1 },
    });
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.cell);
  });

  test("At a caret in B3, Next text holds Emphasis: the character typed there takes it, B3's other text does not", async () => {
    const h = await mount();
    await inB3(h, 6, 6);
    const next = field(h, "next-text") as HTMLSelectElement | null;
    expect(next).not.toBeNull();
    const from = h.mark();
    await h.choose(next!, EMPHASIS);
    expect(h.mutations(from)).toEqual([]);
    expect(next!.value).toBe(EMPHASIS);

    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await h.act(async () => {
      await insertAt(h.client, selected!, "x", setSelected);
    });
    await h.settle();
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    const style = async (a: number, b: number) =>
      (
        (await h.get(cellText(h, 2, 1, a, b), "appliedCharacterStyle")) as {
          value: string;
        }
      ).value;
    expect(await style(6, 7)).toBe(EMPHASIS);
    expect(await style(5, 6)).not.toBe(EMPHASIS);
    expect(await style(7, 8)).not.toBe(EMPHASIS);
  });

  // The selection's offsets count bytes and paragraph breaks, the style's
  // range characters: past an umlaut and a break they are not the same.
  test("In B3's second paragraph, after umlauts, the held style still takes exactly the character typed", async () => {
    const h = await mount();
    const { storyId, tableId } = h.scene;
    const cell = { tableId, row: 2, col: 1 };
    await h.act(async () => {
      await apply(h.client, {
        op: "set",
        args: {
          address: cellAddress(h),
          path: "cellText",
          value: { type: "text", value: "Größe\nfür Käse" },
        },
      } as Mutation);
    });
    // After "fü": "Größe" is 7 bytes, its break 1, "fü" 3.
    await inB3(h, 11, 11);
    await h.choose(field(h, "next-text") as HTMLSelectElement, EMPHASIS);
    await h.act(async () => {
      await insertAt(h.client, selected!, "ß", setSelected);
    });
    await h.settle();
    expect(await h.get(cellAddress(h), "cellText")).toEqual({
      type: "text",
      value: "Größe\nfüßr Käse",
    });
    const style = async (a: number, b: number) =>
      (
        (await h.get(cellText(h, 2, 1, a, b), "appliedCharacterStyle")) as {
          value: string;
        }
      ).value;
    // Characters without the break: "Größe" 0–5, "fü" 5–7, "ß" 7–8.
    expect(await style(7, 8)).toBe(EMPHASIS);
    expect(await style(6, 7)).not.toBe(EMPHASIS);
    expect(await style(8, 9)).not.toBe(EMPHASIS);
    expect(selected).toMatchObject({ storyId, start: 13, end: 13, cell });
  });

  test("Alignment at a caret in B3's second paragraph sets that paragraph alone", async () => {
    const h = await mount();
    await h.act(async () => {
      await apply(h.client, {
        op: "set",
        args: {
          address: cellAddress(h),
          path: "cellText",
          value: { type: "text", value: "Größe\nfür Käse" },
        },
      } as Mutation);
    });
    const before = await h.get(
      cellText(h, 2, 1, 0, 5),
      "paragraphJustification",
    );
    // The second paragraph's start: one character offset with the first's end.
    await inB3(h, 8, 8);
    await h.click(
      control(h, "justification")!.querySelector(
        '[data-cockpit-action="justify-CenterAlign"]',
      )!,
    );
    await h.settle();
    expect(
      await h.get(cellText(h, 2, 1, 5, 13), "paragraphJustification"),
    ).toEqual({ type: "text", value: "CenterAlign" });
    expect(
      await h.get(cellText(h, 2, 1, 0, 5), "paragraphJustification"),
    ).toEqual(before);
  });
});
