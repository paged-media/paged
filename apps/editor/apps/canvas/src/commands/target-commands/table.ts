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

// The table cell's commands (Direct Layout MN-3, the brief's 08.16): while
// the caret is in a cell — or the Table panel's cell is selected — the
// cell, its row and its column. The Table panel's row and column buttons
// run the same `tableLineOp` the commands do.
//
// THE TARGET. A payload `{ storyId, tableId, row, col }` names a cell;
// without one, the cell the caret stands in, else the table selection
// (`TargetCommandDeps.tableCell`). Every write is one undo step.
//
// SELECT. Select cell selects the cell, not its text. Select row, Select
// column and Select table make the cell selection a range (Direct Layout
// 09.22): from the row's first cell to its last, the column's top to its
// bottom, or the table's first cell to its last, by the table's size
// (`tableRowCount`, `tableColumnCount`). Nothing is written.

import type { CommandContribution, PagedEditor } from "@paged-media/shell";
import type { CanvasClient, Mutation } from "@paged-media/client";
import { formatAddress } from "@paged-media/plugin-sdk";
// The A1 letters alone: the package's index would bring the whole sheet
// host model into the first load.
import { columnLetters } from "@paged-media/sheet-host-model/a1";
import { t } from "@paged-media/strings";

import { refusalOf } from "../object";
import { M } from "./messages";
import {
  HERE,
  disabled,
  live,
  needs,
  panelApplicability,
  showPanel,
  asContributions,
} from "./live";
import type { TargetCommandDeps } from "./deps";

/** One table cell, as the wire addresses it. */
export interface TableCellTarget {
  storyId: string;
  tableId: string;
  row: number;
  col: number;
}

/** The row and column ops the Table panel's buttons and the commands run. */
export type TableLineOp =
  | "insertTableRow"
  | "deleteTableRow"
  | "insertTableColumn"
  | "deleteTableColumn";

/** A cell's row number and column letter, as the brief names them on its
 *  destructive rows ("Delete row 3…", "Delete column B…"): `row` counts
 *  from 1, `column` is the sheet's A1 letters (one owner:
 *  @paged-media/sheet-host-model), `cell` the two together ("B3"). */
export function tableCellLabel(cell: { row: number; col: number }): {
  row: number;
  column: string;
  cell: string;
} {
  const column = columnLetters(cell.col);
  return { row: cell.row + 1, column, cell: `${column}${cell.row + 1}` };
}

/** The `{ storyId, tableId, row, col }` payload, or null. */
export function cellOfPayload(payload: unknown): TableCellTarget | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  return typeof p.storyId === "string" &&
    typeof p.tableId === "string" &&
    Number.isInteger(p.row) &&
    Number.isInteger(p.col)
    ? {
        storyId: p.storyId,
        tableId: p.tableId,
        row: p.row as number,
        col: p.col as number,
      }
    : null;
}

/** The cell the caret stands in, else the table selection's. */
export function liveTableCell(
  state: unknown,
  deps: Pick<TargetCommandDeps, "tableCell">,
): TableCellTarget | null {
  const sel = live(state).contentSelection?.contentSelection ?? null;
  if (sel?.cell) {
    return {
      storyId: sel.storyId,
      tableId: sel.cell.tableId,
      row: sel.cell.row,
      col: sel.cell.col,
    };
  }
  return deps.tableCell?.() ?? null;
}

/** One row / column op at index `at` of the cell's table: what the Table
 *  panel's buttons and the commands both write. */
export function tableLineMutation(
  cell: Pick<TableCellTarget, "storyId" | "tableId">,
  op: TableLineOp,
  at: number,
): Mutation {
  return {
    op,
    args: { storyId: cell.storyId, tableId: cell.tableId, at },
  } as Mutation;
}

/** Run one row / column op at `at` (one undo step); the refusal in words,
 *  or null. */
export async function tableLineOp(
  client: Pick<CanvasClient, "mutate">,
  cell: Pick<TableCellTarget, "storyId" | "tableId">,
  op: TableLineOp,
  at: number,
): Promise<string | null> {
  return refusalOf(await client.mutate(tableLineMutation(cell, op, at)));
}

/** A table address's indexed value (`rows[2].height`, `tableColumnCount`)
 *  as a number, or null. */
async function readNumber(
  client: Pick<CanvasClient, "send">,
  address: string,
  path: string,
): Promise<number | null> {
  try {
    const reply = (await client.send({
      kind: "requestGet",
      payload: { address, path },
    })) as {
      kind: string;
      payload?: { value: unknown; error: string | null };
    };
    if (reply.kind !== "propertyValue" || !reply.payload || reply.payload.error)
      return null;
    const v = reply.payload.value as { value?: unknown } | number | null;
    const n = typeof v === "number" ? v : (v?.value as unknown);
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  } catch {
    // An unreadable value reads as none; the command says so.
    return null;
  }
}

/** What Select row, Select column and Select table select. */
export type TablePart = "row" | "column" | "table";

/** The cell range Select row, column or table makes of `cell`: its anchor
 *  (the first cell) and its far corner, by the table's size; null when the
 *  size cannot be read. */
export async function tablePartRange(
  client: Pick<CanvasClient, "send">,
  cell: TableCellTarget,
  part: TablePart,
): Promise<{
  anchor: TableCellTarget;
  focus: { row: number; col: number };
} | null> {
  const address = formatAddress({ kind: "table", id: cell.tableId });
  const [rows, cols] = await Promise.all([
    readNumber(client, address, "tableRowCount"),
    readNumber(client, address, "tableColumnCount"),
  ]);
  if (rows === null || cols === null || rows < 1 || cols < 1) return null;
  const lastRow = Math.round(rows) - 1;
  const lastCol = Math.round(cols) - 1;
  const top = part === "row" ? cell.row : 0;
  const left = part === "column" ? cell.col : 0;
  return {
    anchor: { ...cell, row: top, col: left },
    focus: {
      row: part === "row" ? cell.row : lastRow,
      col: part === "column" ? cell.col : lastCol,
    },
  };
}

/** Every column of the cell's table at their mean width: one undo step.
 *  The refusal in words, or null. */
export async function distributeColumns(
  client: Pick<CanvasClient, "send" | "mutate">,
  cell: TableCellTarget,
): Promise<string | null> {
  const address = formatAddress({ kind: "table", id: cell.tableId });
  const count = await readNumber(client, address, "tableColumnCount");
  if (count === null || count < 1) return t(M.noColumns);
  const n = Math.round(count);
  const widths: number[] = [];
  for (let col = 0; col < n; col++) {
    const w = await readNumber(client, address, `columns[${col}].width`);
    if (w === null) return t(M.noColumns);
    widths.push(w);
  }
  const each = widths.reduce((a, b) => a + b, 0) / n;
  const ops = widths.map((_, col) => ({
    op: "setColumnWidth",
    args: {
      storyId: cell.storyId,
      tableId: cell.tableId,
      col,
      width: each,
    },
  }));
  const reply = await client.mutate(
    (ops.length === 1
      ? ops[0]
      : { op: "batch", args: { ops } }) as unknown as Mutation,
  );
  return refusalOf(reply);
}

/** The cell's row back to the height its content takes: the row's own
 *  height cleared, the row left to grow (one undo step). */
export async function fitRowToContent(
  client: Pick<CanvasClient, "mutate">,
  cell: TableCellTarget,
): Promise<string | null> {
  const reply = await client.mutate({
    op: "setRowHeight",
    args: {
      storyId: cell.storyId,
      tableId: cell.tableId,
      row: cell.row,
      height: null,
      autoGrow: true,
    },
  });
  return refusalOf(reply);
}

/** Apply cell style `styleId` to the cell (one undo step). */
export async function applyCellStyle(
  client: Pick<CanvasClient, "mutate">,
  cell: TableCellTarget,
  styleId: string,
): Promise<string | null> {
  const reply = await client.mutate({
    op: "setElementProperty",
    args: {
      elementId: {
        kind: "tableCell",
        id: {
          story_id: cell.storyId,
          table_id: cell.tableId,
          row: cell.row,
          col: cell.col,
        },
      },
      path: "appliedCellStyle",
      value: { type: "text", value: styleId },
    },
  } as unknown as Mutation);
  return refusalOf(reply);
}

/** One cell style a menu can offer: its id, its name, and the payload
 *  `paged.table.applyCellStyle` takes. */
export interface CellStyleChoice {
  styleId: string;
  name: string;
  payload: { styleId: string };
}

/** The document's cell styles, as choices of `paged.table.applyCellStyle`
 *  (the brief's "Apply cell style ›"); empty when they cannot be read. */
export async function cellStyleChoices(
  client: Pick<CanvasClient, "collection">,
): Promise<CellStyleChoice[]> {
  let rows: ReadonlyArray<{ selfId: string; name?: string | null }> = [];
  try {
    rows = await client.collection<{ selfId: string; name?: string | null }>(
      "cellStyles",
    );
  } catch {
    rows = [];
  }
  return rows.map((r) => ({
    styleId: r.selfId,
    name: displayStyleName(r.name ?? r.selfId),
    payload: { styleId: r.selfId },
  }));
}

/** "$ID/[None]" → "[None]" (IDML's raw prefix off a style's name). */
export function displayStyleName(name: string): string {
  return name.startsWith("$ID/") ? name.slice(4) : name;
}

export const TABLE_COMMAND_IDS = {
  editCellText: "paged.table.editCellText",
  cellOptions: "paged.table.cellOptions",
  formatting: "paged.table.formatting",
  insertRowAbove: "paged.table.insertRowAbove",
  insertRowBelow: "paged.table.insertRowBelow",
  insertColumnLeft: "paged.table.insertColumnLeft",
  insertColumnRight: "paged.table.insertColumnRight",
  deleteRow: "paged.table.deleteRow",
  deleteColumn: "paged.table.deleteColumn",
  fitRowToContent: "paged.table.fitRowToContent",
  distributeColumns: "paged.table.distributeColumns",
  selectCell: "paged.table.selectCell",
  selectRow: "paged.table.selectRow",
  selectColumn: "paged.table.selectColumn",
  selectTable: "paged.table.selectTable",
  applyCellStyle: "paged.table.applyCellStyle",
} as const;

/** The Table panel, where a cell's options are. */
const TABLE_PANEL = "paged.table";
/** The table styles, the table's formatting. */
const TABLE_STYLES_PANEL = "paged.table-styles";

export function buildTableCommands(
  deps: TargetCommandDeps,
): CommandContribution[] {
  const target = (state: unknown, payload?: unknown) =>
    cellOfPayload(payload) ?? liveTableCell(state, deps);
  const applies = (state: unknown) =>
    needs(state, "document") ??
    (target(state) ? HERE : disabled(t(M.needsCell)));
  const panelApplies = (panelId: string) => (state: unknown) => {
    const own = applies(state);
    return own.state !== "here"
      ? own
      : (panelApplicability(state, panelId) ?? HERE);
  };
  /** A write on the target cell; its refusal reported. */
  const write =
    (
      run: (
        paged: PagedEditor,
        cell: TableCellTarget,
        payload: unknown,
      ) => Promise<string | null>,
    ) =>
    async (paged: PagedEditor, payload?: unknown) => {
      deps.clear();
      const cell = target(paged, payload);
      if (!cell) {
        deps.report("error", t(M.needsCell));
        return;
      }
      const refusal = await run(paged, cell, payload);
      if (refusal) deps.report("error", refusal);
    };
  const line = (op: TableLineOp, at: (c: TableCellTarget) => number) =>
    write((paged, cell) => tableLineOp(paged.client, cell, op, at(cell)));
  return asContributions([
    {
      id: TABLE_COMMAND_IDS.editCellText,
      title: t(M.editCellText),
      category: "Table",
      applicability: applies,
      handler: (paged: PagedEditor, payload?: unknown) => {
        const cell = target(paged, payload);
        if (!cell) return;
        const now = paged.contentSelection.contentSelection;
        if (
          now?.cell &&
          now.storyId === cell.storyId &&
          now.cell.tableId === cell.tableId &&
          now.cell.row === cell.row &&
          now.cell.col === cell.col
        )
          return;
        paged.contentSelection.setContentSelection({
          storyId: cell.storyId,
          start: 0,
          end: 0,
          affinity: false,
          cell: { tableId: cell.tableId, row: cell.row, col: cell.col },
        });
      },
    },
    {
      id: TABLE_COMMAND_IDS.cellOptions,
      title: t(M.cellOptions),
      category: "Table",
      applicability: panelApplies(TABLE_PANEL),
      handler: (paged: PagedEditor) => showPanel(paged, TABLE_PANEL),
    },
    {
      id: TABLE_COMMAND_IDS.formatting,
      title: t(M.tableFormatting),
      category: "Table",
      applicability: panelApplies(TABLE_STYLES_PANEL),
      handler: (paged: PagedEditor) => showPanel(paged, TABLE_STYLES_PANEL),
    },
    {
      id: TABLE_COMMAND_IDS.insertRowAbove,
      title: t(M.insertRowAbove),
      category: "Table",
      applicability: applies,
      handler: line("insertTableRow", (c) => c.row),
    },
    {
      id: TABLE_COMMAND_IDS.insertRowBelow,
      title: t(M.insertRowBelow),
      category: "Table",
      applicability: applies,
      handler: line("insertTableRow", (c) => c.row + 1),
    },
    {
      id: TABLE_COMMAND_IDS.insertColumnLeft,
      title: t(M.insertColumnLeft),
      category: "Table",
      applicability: applies,
      handler: line("insertTableColumn", (c) => c.col),
    },
    {
      id: TABLE_COMMAND_IDS.insertColumnRight,
      title: t(M.insertColumnRight),
      category: "Table",
      applicability: applies,
      handler: line("insertTableColumn", (c) => c.col + 1),
    },
    {
      id: TABLE_COMMAND_IDS.deleteRow,
      title: t(M.deleteRow),
      category: "Table",
      applicability: applies,
      handler: line("deleteTableRow", (c) => c.row),
    },
    {
      id: TABLE_COMMAND_IDS.deleteColumn,
      title: t(M.deleteColumn),
      category: "Table",
      applicability: applies,
      handler: line("deleteTableColumn", (c) => c.col),
    },
    {
      id: TABLE_COMMAND_IDS.fitRowToContent,
      title: t(M.fitRowToContent),
      category: "Table",
      applicability: applies,
      handler: write((paged, cell) => fitRowToContent(paged.client, cell)),
    },
    {
      id: TABLE_COMMAND_IDS.distributeColumns,
      title: t(M.distributeColumns),
      category: "Table",
      applicability: applies,
      handler: write((paged, cell) => distributeColumns(paged.client, cell)),
    },
    {
      id: TABLE_COMMAND_IDS.selectCell,
      title: t(M.selectCell),
      category: "Table",
      applicability: applies,
      handler: (paged: PagedEditor, payload?: unknown) => {
        const cell = target(paged, payload);
        if (!cell) return;
        // The cell, not its text: the caret leaves, the cell is selected.
        paged.contentSelection.setContentSelection(null);
        deps.selectTableCell?.(cell);
      },
    },
    ...(
      [
        [TABLE_COMMAND_IDS.selectRow, M.selectRow, "row"],
        [TABLE_COMMAND_IDS.selectColumn, M.selectColumn, "column"],
        [TABLE_COMMAND_IDS.selectTable, M.selectTable, "table"],
      ] as const
    ).map(([id, title, part]) => ({
      id,
      title: t(title),
      category: "Table",
      applicability: applies,
      handler: write(async (paged, cell) => {
        const range = await tablePartRange(paged.client, cell, part);
        if (!range) return t(M.noTableSize);
        // Cells, not their text: the caret leaves, the range is selected.
        paged.contentSelection.setContentSelection(null);
        deps.selectTableCell?.(range.anchor, range.focus);
        return null;
      }),
    })),
    {
      id: TABLE_COMMAND_IDS.applyCellStyle,
      title: t(M.applyCellStyle),
      category: "Table",
      // ADR 323 — a typed command: the style is required; the cell is
      // the live one unless the payload names it.
      args: {
        kind: "struct",
        fields: {
          styleId: { kind: "text" },
          storyId: { kind: "text", optional: true },
          tableId: { kind: "text", optional: true },
          row: { kind: "number", optional: true },
          col: { kind: "number", optional: true },
        },
      },
      applicability: applies,
      handler: write((paged, cell, payload) =>
        applyCellStyle(
          paged.client,
          cell,
          String((payload as { styleId?: unknown }).styleId),
        ),
      ),
    },
  ]);
}
