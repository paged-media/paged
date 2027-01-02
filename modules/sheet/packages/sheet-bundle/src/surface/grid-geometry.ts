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

// Pure geometry of the sheet surface: cell and range rectangles in
// cell-area points, and the track (row or column) under a point.

import {
  cellRect as viewportCellRect,
  colBand,
  rowBand,
  type GridScene,
} from "../../../sheet-host-model/src";

/** A heading border is grabbed within this many points. */
const GRAB_PT = 3;

/** A cell's rectangle `[x0, y0, x1, y1]` in cell-area points, or null
 *  when its row or column is not shown. */
export function cellRect(
  scene: GridScene,
  row: number,
  col: number,
): [number, number, number, number] | null {
  const r = viewportCellRect(scene.viewport, row, col);
  return r ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : null;
}

/** The shown part of a cell range as `[x0, y0, x1, y1]`, or null. */
export function rangeRect(
  scene: GridScene,
  top: number,
  left: number,
  bottom: number,
  right: number,
): [number, number, number, number] | null {
  const vp = scene.viewport;
  const [r0, r1] = rowBand(vp, top, bottom - top + 1);
  const [c0, c1] = colBand(vp, left, right - left + 1);
  if (r0 >= r1 || c0 >= c1) return null;
  return [
    vp.xOffsets[c0]!,
    vp.yOffsets[r0]!,
    vp.xOffsets[c1]!,
    vp.yOffsets[r1]!,
  ];
}

/** Which track boundary (index into offsets, ≥ 1) lies within `grab` of
 *  `at`, or -1: the nearest one, and the later of two that are one. */
export function boundaryNear(
  offsets: readonly number[],
  at: number,
  grab = GRAB_PT,
): number {
  let near = -1;
  let least = grab;
  for (let i = 1; i < offsets.length; i++) {
    const away = Math.abs(offsets[i]! - at);
    if (away <= least) [near, least] = [i, away];
  }
  return near;
}

/** The track index under `at` along `offsets`, or -1. */
export function trackAt(offsets: readonly number[], at: number): number {
  for (let i = 0; i + 1 < offsets.length; i++) {
    if (at >= offsets[i]! && at < offsets[i + 1]!) return i;
  }
  return -1;
}
