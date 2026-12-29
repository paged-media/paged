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

// Tab in a table cell goes to the next cell, Shift+Tab to the one before, row
// by row, as in InDesign and Word (editor ADR 1262, closing ADR 234's
// decision 5). A cell a merge covers is not there and is passed over. Tab in
// the last cell adds a row and goes on in it.

import type { CanvasClient, ContentSelection } from "@paged-media/client";
import { fromElementId } from "@paged-media/plugin-sdk";
import { mutateReported, textEnd } from "@paged-media/shell";

type InCell = ContentSelection & {
  cell: NonNullable<ContentSelection["cell"]>;
};

/** One of the table's counts, from the object model; 0 unread. */
async function count(
  client: Pick<CanvasClient, "send">,
  sel: InCell,
  path: "tableRowCount" | "tableColumnCount",
): Promise<number> {
  const address = fromElementId({
    kind: "table",
    id: { story_id: sel.storyId, table_id: sel.cell.tableId },
  });
  if (!address) return 0;
  const reply = await client.send({
    kind: "requestGet",
    payload: { address, path },
  });
  if (reply.kind !== "propertyValue") return 0;
  const value = reply.payload.value as { value?: unknown } | null;
  return typeof value?.value === "number" ? Math.round(value.value) : 0;
}

/** The caret at the end of the next cell's text (`back`: the previous
 *  one's); null before the first cell, or when the table cannot be read. */
export async function caretInNextCell(
  client: CanvasClient,
  sel: InCell,
  back: boolean,
): Promise<ContentSelection | null> {
  const [rows, cols] = await Promise.all([
    count(client, sel, "tableRowCount"),
    count(client, sel, "tableColumnCount"),
  ]);
  if (rows === 0 || cols === 0) return null;
  const { tableId, row, col } = sel.cell;
  const caretIn = async (index: number): Promise<ContentSelection | null> => {
    const cell = { tableId, row: Math.floor(index / cols), col: index % cols };
    const end = await textEnd(client, { storyId: sel.storyId, cell });
    return end === null
      ? null
      : { ...sel, cell, start: end, end, affinity: false };
  };
  const step = back ? -1 : 1;
  const total = rows * cols;
  for (let i = row * cols + col + step; i >= 0 && i < total; i += step) {
    const caret = await caretIn(i);
    if (caret) return caret;
  }
  if (back) return null;
  const reply = await mutateReported(client, {
    op: "insertTableRow",
    args: { storyId: sel.storyId, tableId, at: rows },
  });
  return reply?.kind === "mutationApplied" ? caretIn(total) : null;
}

/** Whether `sel` is in a table cell. */
export const inCell = (sel: ContentSelection): sel is InCell =>
  sel.cell != null;
