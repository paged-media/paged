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

// Taking hold of an object on a worksheet: which handle a point is on, and
// the box a drag makes of it. Points, with no workbook in it.

import type { SheetRect } from "./engine-drawn";

/** Which edges a grip moves: -1 the left or the top one, 1 the other, 0
 *  none. Both 0: the whole object. */
export interface Grip {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

/** How far from a handle's middle a press still takes it. */
const NEAR = 5;
/** The shortest side that has a handle in its middle, as they are drawn. */
const MIDDLE_FROM = 24;
/** The least a side is dragged to. */
const LEAST = 6;

const SIDES = [-1, 1, 0] as const;

/** The handle of `box` at a point; null on none. */
export function handleAt(box: SheetRect, x: number, y: number): Grip | null {
  const on = (at: number, from: number, size: number, side: -1 | 0 | 1) =>
    (side !== 0 || size >= MIDDLE_FROM) &&
    Math.abs(at - (from + ((side + 1) / 2) * size)) <= NEAR;
  for (const gy of SIDES)
    for (const gx of SIDES)
      if (
        (gx !== 0 || gy !== 0) &&
        on(x, box.x, box.w, gx) &&
        on(y, box.y, box.h, gy)
      )
        return { x: gx, y: gy };
  return null;
}

/** The pointer over a grip. */
export function cursorOf(grip: Grip): string {
  if (grip.x === 0 && grip.y === 0) return "move";
  if (grip.x === 0) return "ns-resize";
  if (grip.y === 0) return "ew-resize";
  return grip.x === grip.y ? "nwse-resize" : "nesw-resize";
}

/** What a drag by `dx`, `dy` makes of `box`. `keep` holds a move to one
 *  axis and a corner to the box's proportions. The object never leaves the
 *  sheet at its top or its left. */
export function draggedTo(
  box: SheetRect,
  grip: Grip,
  dx: number,
  dy: number,
  keep: boolean,
): SheetRect {
  if (grip.x === 0 && grip.y === 0) {
    const across = Math.abs(dx) >= Math.abs(dy);
    return {
      ...box,
      x: Math.max(0, box.x + (keep && !across ? 0 : dx)),
      y: Math.max(0, box.y + (keep && across ? 0 : dy)),
    };
  }
  /** The most a side may grow before it meets the sheet's edge. */
  const room = (side: number, from: number, size: number) =>
    side < 0 ? from + size : Infinity;
  const sized = (side: number, from: number, size: number, d: number) =>
    Math.min(room(side, from, size), Math.max(LEAST, size + side * d));
  let w = sized(grip.x, box.x, box.w, dx);
  let h = sized(grip.y, box.y, box.h, dy);
  if (keep && grip.x !== 0 && grip.y !== 0 && box.w > 0 && box.h > 0) {
    const most = Math.min(
      room(grip.x, box.x, box.w) / box.w,
      room(grip.y, box.y, box.h) / box.h,
    );
    const by = Math.min(most, Math.max(w / box.w, h / box.h));
    w = box.w * by;
    h = box.h * by;
  }
  return {
    x: grip.x < 0 ? box.x + box.w - w : box.x,
    y: grip.y < 0 ? box.y + box.h - h : box.y,
    w,
    h,
  };
}
