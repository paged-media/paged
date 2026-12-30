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
// the line, never over it. Any other opening is a point: below it where the
// menu fits, else above it, else moved up along the window so that every row
// is in view; a menu taller than the window takes its height and scrolls.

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

/** Where the menu goes: the anchor's top and height, and what it is held
 *  to. */
export interface ContextMenuPlace {
  top: number;
  height: number;
  /** The menu's height cap; absent: the room on its side. */
  maxHeight?: number;
  /** The side of the anchor it opens on; absent: where it fits. */
  side?: "bottom" | "top";
  /** How far from the anchor on that side: negative moves it up over the
   *  point. */
  offset?: number;
}

/** The place of a menu opened at `at`. `menuHeight`: the height of all its
 *  rows, once they are drawn. */
export function contextMenuPlacement(
  at: ContextMenuAt,
  viewportHeight: number,
  menuHeight = 0,
): ContextMenuPlace {
  if (at.lineTop === undefined) {
    const point = { top: at.y, height: 0 };
    if (menuHeight <= 0) return point;
    if (menuHeight <= viewportHeight - EDGE - at.y)
      return { ...point, side: "bottom", offset: 0 };
    if (menuHeight <= at.y - EDGE) return { ...point, side: "top", offset: 0 };
    const whole = viewportHeight - 2 * EDGE;
    return {
      ...point,
      side: "bottom",
      offset: Math.max(EDGE, viewportHeight - EDGE - menuHeight) - at.y,
      ...(menuHeight > whole ? { maxHeight: whole } : {}),
    };
  }
  const top = Math.min(at.lineTop, at.y);
  const room = Math.floor(viewportHeight - at.y - EDGE);
  return {
    top,
    height: at.y - top,
    ...(room >= MIN_ROOM_BELOW ? { maxHeight: room } : {}),
  };
}
