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

// Direct Layout 31.01 — what a paginated placement put on the page: the
// frames of its chain, the rows that fit, and the first row that did not
// (the engine's pagination stops when the chain runs out of frames; the
// rows after the last frame are not placed anywhere).

import { rectOfA1 } from "../../sheet-host-model/src";
import type { ChainLowerResult } from "./chain-lower";

export interface ChainPlacementSummary {
  storyId: string;
  /** The chain's frames, in thread order. */
  frameIds: string[];
  /** The frames the placement fills. */
  framesUsed: number;
  /** The range's rows (header band included) and how many are placed. */
  rows: number;
  rowsPlaced: number;
  /** Header rows repeated at the top of every frame. */
  headerRows: number;
  /** The first sheet row (1-based) no frame holds; null when all fit. */
  firstUnplacedRow: number | null;
  /** The frame the next rows would follow on (the chain's last). */
  lastFrameId: string | null;
}

/** The summary of one chain pass over `range` (a single range; a print
 *  area of several areas counts all its rows). */
export function chainPlacementSummary(
  result: ChainLowerResult,
  range: string | readonly string[],
  headerRows: number,
): ChainPlacementSummary {
  const areas = typeof range === "string" ? [range] : [...range];
  let rows = 0;
  let top = 0;
  for (const [i, a] of areas.entries()) {
    const rect = rectOfA1(a);
    if (!rect) continue;
    if (i === 0) top = rect.top;
    rows += rect.bottom - rect.top + 1;
  }
  const header = headerRows > 0 ? headerRows : 0;
  // Every page shows the header band when one repeats; the body rows are
  // the rest of it.
  const body = result.pages.reduce(
    (n, p) => n + Math.max(0, p.content.rows.length - header),
    0,
  );
  const rowsPlaced = Math.min(rows, header + body);
  const frameIds = result.chain.map((c) => c.frameId);
  return {
    storyId: result.storyId,
    frameIds,
    framesUsed: result.pages.length,
    rows,
    rowsPlaced,
    headerRows: header,
    firstUnplacedRow:
      areas.length === 1 && rowsPlaced < rows ? top + rowsPlaced + 1 : null,
    lastFrameId: frameIds.at(-1) ?? null,
  };
}
