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

// The engine's doors of a worksheet that is a surface of its own: what it
// shows as a view scene the host's engine draws, and how it scrolls.

import type { GridSelection } from "../../sheet-host-model/src";

/** The part of a sheet a surface shows. */
export interface GridViewWindow {
  /** The first row and column after the frozen ones, and how far the body is
   *  scrolled into them, in points. */
  firstRow: number;
  firstCol: number;
  scrollX?: number;
  scrollY?: number;
  /** The surface's size in points, headings included. */
  widthPt: number;
  heightPt: number;
  /** The face and size of what names none; absent: the workbook's Normal
   *  style's. */
  font?: string;
  sizePt?: number;
  /** Shown unless `false`. */
  headings?: boolean;
  /** Absent: as the sheet's own view says. */
  gridlines?: boolean;
}

export interface GridCellAt {
  row: number;
  col: number;
}

/** What is drawn on the cells. */
export interface GridMarks {
  selection?: GridSelection | null;
  /** The other areas of a selection that has several. */
  areas?: readonly GridSelection[];
  /** The cell of the selection that is typed into. */
  active?: GridCellAt | null;
  /** Where a drag of the fill handle would fill. */
  fill?: GridSelection | null;
  /** The references of the formula being typed. */
  references?: readonly {
    top: number;
    left: number;
    bottom: number;
    right: number;
    color: string;
  }[];
  /** Cells that break their validation. */
  circles?: readonly GridCellAt[];
  /** The cell a text field covers: its text is not drawn. */
  editing?: GridCellAt | null;
  /** The line a resize follows, in points from the surface's corner. */
  guide?: { axis: "col" | "row"; at: number } | null;
  /** AutoFilter buttons; `on`: the column is filtered. */
  filters?: readonly { row: number; col: number; on: boolean }[];
}

export interface GridOriginAt {
  firstRow: number;
  firstCol: number;
  scrollX: number;
  scrollY: number;
}

export interface SheetEngineView {
  /** One frame of a worksheet, as the bytes of a view scene. */
  getGridView?(
    sheet: number,
    window: GridViewWindow,
    marks: GridMarks,
  ): Uint8Array;
  /** Where the window `from` starts after moving by that many points, over
   *  hidden tracks and tracks of any size. */
  scrollGrid?(
    sheet: number,
    from: GridOriginAt,
    dx: number,
    dy: number,
  ): GridOriginAt;
  /** The width to store for a column of that many points. */
  colWidthOfPt?(pt: number): number;
}
