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

// Insert table: into the story at the caret, or a frame and its table in
// one batch (fact 3, `./index.ts`).

import type { PagedEditor } from "@paged-media/shell";
import { mutateAndSelect } from "@paged-media/tools";
import {
  TABLE_COLS,
  TABLE_FRAME_SIZE_PT,
  TABLE_ROWS,
  TABLE_ROW_HEIGHT_PT,
  boundsInView,
  currentPageTarget,
  evenColumnWidths,
} from "./geometry";
import {
  type InsertOutcome,
  type InsertReport,
  REFUSED,
  blockedFor,
  outcomeOf,
  refusedTap,
} from "./guards";
import { M } from "./messages";
import { t } from "@paged-media/strings";

/** The width of the frame hosting `storyId` (its chain's FIRST frame)
 *  — the honest total for the caret-case even column widths. `null`
 *  when unreadable; the engine's own default widths then apply. */
async function storyFrameWidth(
  paged: PagedEditor,
  storyId: string,
): Promise<number | null> {
  try {
    const links = await paged.client.frameChain(storyId);
    const first = links[0];
    if (!first) return null;
    const items = await paged.client.elementGeometry([
      { kind: "textFrame", id: first.frameId },
    ]);
    const b = items[0]?.bounds;
    if (!b) return null;
    const w = b[3] - b[1];
    return w > 0 ? w : null;
  } catch {
    // No readable frame for the story: the table takes the engine's
    // default column widths.
    return null;
  }
}

/** Take back `step`, the FIRST half of a compound insert, after its second
 *  half refused, so a refusal never strands an empty frame (fact 3) and
 *  Redo never brings one back. */
export async function rollBackFirstStep(
  paged: PagedEditor,
  step: number,
): Promise<void> {
  try {
    await paged.client.withdrawStep(step);
  } catch {
    /* the report already carries the refusal; a failed rollback
       leaves the frame, which the user can undo by hand. */
  }
}

/** A new table's rows and columns (Insert ▸ Table… asks for them). */
export interface TableSize {
  rows: number;
  cols: number;
}

export const DEFAULT_TABLE_SIZE: TableSize = {
  rows: TABLE_ROWS,
  cols: TABLE_COLS,
};

/** The largest table Insert ▸ Table… makes in one step. */
export const MAX_TABLE_ROWS = 200;
export const MAX_TABLE_COLS = 50;

/** `{ rows, cols }` as whole numbers in range, else the default size. */
export function tableSizeOf(payload: unknown): TableSize {
  const p = payload as Partial<TableSize> | null | undefined;
  const whole = (v: unknown, max: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max;
  return p && whole(p.rows, MAX_TABLE_ROWS) && whole(p.cols, MAX_TABLE_COLS)
    ? { rows: p.rows as number, cols: p.cols as number }
    : DEFAULT_TABLE_SIZE;
}

function newRowHeights(rows: number): number[] {
  return Array.from({ length: rows }, () => TABLE_ROW_HEIGHT_PT);
}

/** Put the caret in the new table's first cell, as InDesign does: the
 *  next keys fill the table. Without it the caret stayed where it was —
 *  in the empty paragraph the engine leaves ABOVE a table it appends — so
 *  the text typed next landed above the table (ED-7). */
function enterFirstCell(paged: PagedEditor, outcome: InsertOutcome): void {
  const id = outcome.createdId;
  if (!outcome.applied || id?.kind !== "table") return;
  const table = id.id as unknown as { story_id?: string; table_id?: string };
  if (!table.story_id || !table.table_id) return;
  paged.contentSelection.setContentSelection({
    storyId: table.story_id,
    start: 0,
    end: 0,
    affinity: false,
    cell: { tableId: table.table_id, row: 0, col: 0 },
  });
}

/**
 * Insert a `size` table (`TABLE_ROWS × TABLE_COLS` unless Insert ▸ Table…
 * asked) with even column widths.
 *
 * Caret in a story → the table lands AT THE STORY the caret is in
 * (columns split the hosting frame's width evenly). No caret → one batch
 * that mints a text frame and inserts the table in the story it minted
 * (fact 3): one undo step, nothing stranded if the table half refuses.
 */
export async function insertTable(
  paged: PagedEditor,
  report: InsertReport,
  size: TableSize = DEFAULT_TABLE_SIZE,
): Promise<InsertOutcome> {
  const { rows, cols } = size;
  if (blockedFor(paged, report, "Insert table")) return REFUSED;
  const caret = paged.contentSelection.contentSelectionRef.current;
  if (caret) {
    const width = await storyFrameWidth(paged, caret.storyId);
    const reply = await mutateAndSelect(
      paged,
      {
        op: "insertTable",
        args: {
          storyId: caret.storyId,
          rows,
          cols,
          rowHeights: newRowHeights(rows),
          ...(width != null
            ? { columnWidths: evenColumnWidths(width, cols) }
            : {}),
        },
      },
      "insertTable",
      refusedTap(report, "Insert table"),
    );
    const outcome = outcomeOf(reply);
    enterFirstCell(paged, outcome);
    return outcome;
  }

  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const bounds = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    TABLE_FRAME_SIZE_PT[0],
    TABLE_FRAME_SIZE_PT[1],
  );
  const frameWidth = bounds[3] - bounds[1];

  // One batch, one undo step (SH-202): the frame's minted story is
  // addressed through a batch handle (`$h:frame` in the `storyId`
  // position takes the story the insert minted), and a refused table
  // half rolls the whole batch back, so nothing is stranded.
  const reply = await mutateAndSelect(
    paged,
    {
      op: "batch",
      args: {
        ops: [
          { op: "insertTextFrame", args: { pageId: target.pageId, bounds } },
          { op: "bindCreated", args: { handle: "frame" } },
          {
            op: "insertTable",
            args: {
              storyId: "$h:frame",
              rows,
              cols,
              columnWidths: evenColumnWidths(frameWidth, cols),
              rowHeights: newRowHeights(rows),
            },
          },
        ],
        label: t(M.insertTable),
      },
    },
    "insertTable",
    refusedTap(report, "Insert table"),
  );
  const table = outcomeOf(reply);
  if (!table.applied) return REFUSED;
  enterFirstCell(paged, table);
  return table;
}
