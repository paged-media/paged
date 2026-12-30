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

// THE PLANE WIDGET is Illustrator's plane switcher: four cells (left plane,
// right plane, floor, no plane) in a 2 × 2 block at the page's top-left corner,
// the same size on screen at any zoom. Keys 1–4 choose the same four.

import type {
  BundleHost,
  PerspectivePlane,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import type { Vec2 } from "@paged-media/vector-geometry";

import { polyShape } from "./preview-shapes";

const CELL_PX = 18;
const MARGIN_PX = 10;

export interface PlaneCell {
  plane: PerspectivePlane;
  /** `[x0, y0, x1, y1]`, page pt. */
  box: [number, number, number, number];
}

/** The widget's cells on a page at the current zoom: left and right above,
 *  floor and none below. */
export function widgetCells(host: BundleHost): PlaneCell[] {
  const at = host.viewport.pxToPt(MARGIN_PX);
  const c = host.viewport.pxToPt(CELL_PX);
  const cell = (plane: PerspectivePlane, i: number, j: number): PlaneCell => {
    const [x, y] = [at + i * c, at + j * c];
    return { plane, box: [x, y, x + c, y + c] };
  };
  return [
    cell("left", 0, 0),
    cell("right", 1, 0),
    cell("floor", 0, 1),
    cell("none", 1, 1),
  ];
}

/** The plane of the cell under `p`; null off the widget. */
export const widgetHit = (
  cells: readonly PlaneCell[],
  [x, y]: Vec2,
): PerspectivePlane | null =>
  cells.find(
    ({ box: [x0, y0, x1, y1] }) => x >= x0 && x <= x1 && y >= y0 && y <= y1,
  )?.plane ?? null;

const KEYS: Readonly<Record<string, PerspectivePlane>> = {
  1: "left",
  2: "floor",
  3: "right",
  4: "none",
};

export const planeForKey = (key: string): PerspectivePlane | null =>
  KEYS[key] ?? null;

/** Every cell outlined, the active one doubled. */
export function widgetShapes(
  pageId: string,
  cells: readonly PlaneCell[],
  activePlane: PerspectivePlane,
): ToolPreviewShape[] {
  const frame = ([x0, y0, x1, y1]: PlaneCell["box"], dashed: boolean) =>
    polyShape(
      pageId,
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      { close: true, dashed },
    );
  return cells.flatMap(({ plane, box }) => {
    if (plane !== activePlane) return [frame(box, true)];
    const [x0, y0, x1, y1] = box;
    const k = (x1 - x0) * 0.2;
    return [frame(box, false), frame([x0 + k, y0 + k, x1 - k, y1 - k], false)];
  });
}
