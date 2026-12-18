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

// The session's ONE open cell edit (Direct Layout 31.02, 09.63): the cell it
// belongs to, on its own sheet, and the text typed. The in-frame cell
// editor, the frame surface's formula field, the control bar's formula
// field and the Grid panel's formula bar and cell editor all type into
// this one draft; it is written once, to its own cell.

/** How an edit began: typing (`"enter"`) or F2 (`"edit"`). */
export type EditMode = "enter" | "edit";

/** An open cell edit: its sheet, cell and text. */
export interface OpenEdit {
  sheet: number;
  row: number;
  col: number;
  text: string;
}

/** The edit of `text` on `at`, on `sheet` (the active one; 0 without). */
export const openEditOf = (
  sheet: number | null,
  at: { row: number; col: number },
  text: string,
): OpenEdit => ({ sheet: sheet ?? 0, row: at.row, col: at.col, text });
