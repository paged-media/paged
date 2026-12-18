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

// Shift+arrows on table cells (Direct Layout 09.22): with cells selected
// as cells (a cell selection and no caret), Shift+Arrow moves the range's
// far corner a cell that way, inside the table. The four are commands
// with their keys, so the palette offers them where they apply, and the
// keys outrank the object nudge on the same keys only while they apply:
// the table's frame is selected too, and a cell range is what the user is
// working on.

import { useEffect, useLayoutEffect, useRef } from "react";

import {
  tableCellElementId,
  useCanvasClient,
  useContentSelection,
  useObjectModel,
  useOptionalTableSelection,
  useRegistries,
  type TableCellSelection,
} from "@paged-media/shell";
import type { CanvasClient, ElementId } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.cellRange", {
  extendLeft: "Extend cell selection left",
  extendRight: "Extend cell selection right",
  extendUp: "Extend cell selection up",
  extendDown: "Extend cell selection down",
});

/** The commands, their keys and their step. */
export const CELL_RANGE_KEYS = [
  ["paged.table.extendLeft", "shift+arrowleft", 0, -1, M.extendLeft],
  ["paged.table.extendRight", "shift+arrowright", 0, 1, M.extendRight],
  ["paged.table.extendUp", "shift+arrowup", -1, 0, M.extendUp],
  ["paged.table.extendDown", "shift+arrowdown", 1, 0, M.extendDown],
] as const;

/** Above a guarded binding's 1: the object nudge on the same keys. */
const OUTRANKS_NUDGE = 2;

type Model = ReturnType<typeof useObjectModel>;

/** The table's rows and columns, from the object model; null unread. */
async function tableSize(
  model: Model,
  cell: TableCellSelection,
): Promise<{ rows: number; cols: number } | null> {
  if (!model) return null;
  const address = model.addressOf({
    kind: "table",
    id: { story_id: cell.storyId, table_id: cell.tableId },
  } as ElementId);
  const [rows, cols] = await Promise.all([
    model.objects.get(address, "tableRowCount").catch(() => null),
    model.objects.get(address, "tableColumnCount").catch(() => null),
  ]);
  const n = (v: typeof rows) =>
    v?.kind === "value" && typeof v.value === "number"
      ? Math.round(v.value)
      : null;
  const r = n(rows);
  const c = n(cols);
  return r !== null && c !== null ? { rows: r, cols: c } : null;
}

/** Whether the engine has the cell (when the table's size is unread). */
async function cellExists(
  client: CanvasClient,
  cell: TableCellSelection,
  at: { row: number; col: number },
): Promise<boolean> {
  if (at.row < 0 || at.col < 0) return false;
  const found = await client
    .elementGeometry([tableCellElementId({ ...cell, ...at })])
    .catch(() => []);
  return found.length > 0;
}

/** Register the four, for the canvas that shows the cells. */
export function useCellRangeKeys(): void {
  const registries = useRegistries();
  const client = useCanvasClient();
  const tables = useOptionalTableSelection();
  const { contentSelection } = useContentSelection();
  const model = useObjectModel();
  const latest = useRef({ tables, contentSelection, model, client });
  useLayoutEffect(() => {
    latest.current = { tables, contentSelection, model, client };
  });

  useEffect(() => {
    const applies = () => {
      const now = latest.current;
      return !!now.tables?.cell && now.contentSelection == null;
    };
    const step = async (dRow: number, dCol: number) => {
      const now = latest.current;
      const cell = now.tables?.cell;
      if (!now.tables || !cell) return;
      const far = cell.focus ?? cell;
      const next = { row: far.row + dRow, col: far.col + dCol };
      const size = await tableSize(now.model, cell);
      const inside = size
        ? next.row >= 0 &&
          next.col >= 0 &&
          next.row < size.rows &&
          next.col < size.cols
        : await cellExists(now.client, cell, next);
      // The table's edge: the range stays as it is.
      if (!inside || latest.current.tables?.cell !== cell) return;
      now.tables.extendCell(next);
    };
    const offs = CELL_RANGE_KEYS.flatMap(([id, key, dRow, dCol, title]) => [
      registries.commands.register({
        id,
        title: t(title),
        category: "Table",
        when: applies,
        handler: () => step(dRow, dCol),
      }),
      registries.keybindings.register({
        key,
        command: id,
        when: applies,
        precedence: () => OUTRANKS_NUDGE,
      }),
    ]);
    return () => {
      for (const off of offs) off.dispose();
    };
  }, [registries]);
}
