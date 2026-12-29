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

// Which resize handles a box shows and where, by its size on screen (editor
// ADR 1260, `UXI-HND-001`, `UXI-HND-003`). A handle takes the pointer in a
// 12 px square around its place, so on a box hardly larger than that the
// handles took every press and the object could only be resized, never moved.
// On a small box they therefore stand outside it, and the middle of a side
// has a handle only while one fits between the corners.

import type { ElementGeometryItem, ResizeHandle } from "@paged-media/client";

import { applyAffine } from "./affine";

/** The square a handle takes the pointer in, screen px. */
export const HANDLE_HIT_PX = 12;
/** A side shorter than this on screen has its handles outside the box: two
 *  halves of a corner and the middle one would fill it. */
const SMALL_PX = HANDLE_HIT_PX * 2;

export type Point = readonly [number, number];

/** A handle to draw, in the space of the page. */
export interface PlacedHandle {
  name: ResizeHandle;
  at: Point;
  /** From the box's centre to the handle: which way it pulls. */
  outward: Point;
}

/** Each handle's place on the box, from its centre in half sides. */
const PLACES: ReadonlyArray<readonly [ResizeHandle, -1 | 0 | 1, -1 | 0 | 1]> = [
  ["northWest", -1, -1],
  ["north", 0, -1],
  ["northEast", 1, -1],
  ["east", 1, 0],
  ["southEast", 1, 1],
  ["south", 0, 1],
  ["southWest", -1, 1],
  ["west", -1, 0],
];

/** The box of an item (its own axes) or of a selection (the page's). */
export interface HandleFrame {
  bounds: ElementGeometryItem["bounds"];
  itemTransform?: ElementGeometryItem["itemTransform"];
}

/** The box in the space of the page: its centre, its two half sides, and
 *  how far out along each a handle stands on a box this small. */
function frameOnPage(frame: HandleFrame, scale: number) {
  const [top, left, bottom, right] = frame.bounds;
  const m = frame.itemTransform ?? null;
  const centre = applyAffine(m, (left + right) / 2, (top + bottom) / 2);
  const origin = applyAffine(m, 0, 0);
  const half = (x: number, y: number): Point => {
    const [px, py] = applyAffine(m, x, y);
    return [px - origin[0], py - origin[1]];
  };
  const px = 1 / scale;
  const side = (by: Point, axis: Point) => {
    const length = Math.hypot(axis[0], axis[1]) || 1;
    const onScreen = 2 * Math.hypot(by[0], by[1]) * scale;
    const out = onScreen < SMALL_PX ? (HANDLE_HIT_PX / 2) * px : 0;
    return {
      onScreen,
      // From the centre to the handles on this side.
      reach: [
        by[0] + (axis[0] / length) * out,
        by[1] + (axis[1] / length) * out,
      ] as Point,
    };
  };
  return {
    centre,
    across: side(half((right - left) / 2, 0), half(1, 0)),
    down: side(half(0, (bottom - top) / 2), half(0, 1)),
  };
}

/** The resize handles of `frame` at `scale` (screen px per pt). */
export function handlesOf(frame: HandleFrame, scale: number): PlacedHandle[] {
  const { centre, across, down } = frameOnPage(frame, scale > 0 ? scale : 1);
  const shown = PLACES.filter(([, x, y]) => {
    if (x === 0) return across.onScreen >= HANDLE_HIT_PX;
    if (y === 0) return down.onScreen >= HANDLE_HIT_PX;
    return true;
  });
  return shown.map(([name, x, y]) => {
    const outward: Point = [
      x * across.reach[0] + y * down.reach[0],
      x * across.reach[1] + y * down.reach[1],
    ];
    return {
      name,
      at: [centre[0] + outward[0], centre[1] + outward[1]],
      outward,
    };
  });
}

/** Which way a straight line runs in its box: down to the right, or up. */
export type LineSlope = "down" | "up";

/** The slope of the line from `a` to `b` in its own space; null when they
 *  are one point. */
export function lineSlope(a: Point, b: Point): LineSlope | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return null;
  return dx * dy >= 0 ? "down" : "up";
}

/** The two ends of a straight line, as the corners of its box they are. The
 *  handles of a short line stand off its ends, along it. */
export function lineEndsOf(
  frame: HandleFrame,
  slope: LineSlope,
  scale: number,
): PlacedHandle[] {
  const [top, left, bottom, right] = frame.bounds;
  const m = frame.itemTransform ?? null;
  const [low, high] = slope === "down" ? [top, bottom] : [bottom, top];
  const a = applyAffine(m, left, low);
  const b = applyAffine(m, right, high);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const along: Point =
    length > 0 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0];
  const px = 1 / (scale > 0 ? scale : 1);
  const out = length / px < SMALL_PX ? (HANDLE_HIT_PX / 2) * px : 0;
  const end = (name: ResizeHandle, at: Point, sign: -1 | 1): PlacedHandle => ({
    name,
    at: [at[0] + sign * along[0] * out, at[1] + sign * along[1] * out],
    outward: [
      sign * along[0] * (length / 2 || px),
      sign * along[1] * (length / 2 || px),
    ],
  });
  return slope === "down"
    ? [end("northWest", a, -1), end("southEast", b, 1)]
    : [end("southWest", a, -1), end("northEast", b, 1)];
}
