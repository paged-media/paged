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

// The selected cell is the one the caret is in: a caret that goes to another
// cell (Tab) takes the cell's outline and the Table panel along, as a click
// in that cell does.

import { useEffect } from "react";

import {
  cellAabb,
  tableCellElementId,
  useCanvasClient,
  useContentSelection,
  useOptionalTableSelection,
} from "@paged-media/shell";

export function useCellFollowsCaret(): void {
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  const tables = useOptionalTableSelection();
  const selectCell = tables?.selectCell;
  const selected = tables?.cell ?? null;
  const cell = contentSelection?.cell ?? null;
  const storyId = contentSelection?.storyId ?? "";
  const tableId = cell?.tableId ?? null;
  const row = cell?.row ?? 0;
  const col = cell?.col ?? 0;
  const already =
    selected?.tableId === tableId &&
    selected?.row === row &&
    selected?.col === col;
  useEffect(() => {
    if (tableId === null || already || !selectCell) return;
    let live = true;
    const at = { storyId, tableId, row, col };
    void client
      .elementGeometry([tableCellElementId(at)])
      .then(([item]) => {
        if (live && item?.pageId)
          selectCell({
            ...at,
            pageId: item.pageId,
            frameBounds: null,
            cellRect: cellAabb(item),
          });
      })
      .catch(() => {
        // The engine cannot say where the cell is: the old outline stays.
      });
    return () => {
      live = false;
    };
  }, [client, selectCell, already, storyId, tableId, row, col]);
}
