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

// Where the canvas context menu sits (ADR 232 §3 as amended). A menu the
// keyboard opens under text is anchored to the LINE, not to a point at its
// foot: it opens below the line and scrolls rather than flip over the text
// it is about, and with too little room below for a few rows it opens above
// the line, never over it. Any other opening is a point, placed where the
// menu fits.

/** Where the menu is open, in client space. `lineTop`: the menu was opened
 *  under a line of text whose foot is `y`. */
export interface ContextMenuAt {
  x: number;
  y: number;
  lineTop?: number;
}

/** The room a menu kept below a line leaves to the window's bottom edge. */
const EDGE = 8;
/** Below this much room (a few rows) the menu opens above the line. */
const MIN_ROOM_BELOW = 160;

/** The anchor's top and height, and the menu's height cap when it is held
 *  below its line (`maxHeight` absent: the menu goes where it fits). */
export function contextMenuPlacement(
  at: ContextMenuAt,
  viewportHeight: number,
): { top: number; height: number; maxHeight?: number } {
  if (at.lineTop === undefined) return { top: at.y, height: 0 };
  const top = Math.min(at.lineTop, at.y);
  const room = Math.floor(viewportHeight - at.y - EDGE);
  return {
    top,
    height: at.y - top,
    ...(room >= MIN_ROOM_BELOW ? { maxHeight: room } : {}),
  };
}
