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

// Points, distances and lengths on a polyline.

import type { Vec2 } from "./types";

/** The nearest point to `p` on the polyline, and how far it is. */
export function nearestOnPolyline(
  p: Vec2,
  points: readonly Vec2[],
): { point: [number, number]; distance: number } | null {
  if (points.length === 0) return null;
  if (points.length === 1) {
    const q = points[0];
    return {
      point: [q[0], q[1]],
      distance: Math.hypot(p[0] - q[0], p[1] - q[1]),
    };
  }
  let best: { point: [number, number]; distance: number } | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = [b[0] - a[0], b[1] - a[1]];
    const len2 = d[0] * d[0] + d[1] * d[1];
    const t =
      len2 === 0
        ? 0
        : Math.min(
            1,
            Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2),
          );
    const q: [number, number] = [a[0] + d[0] * t, a[1] + d[1] * t];
    const distance = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || distance < best.distance) best = { point: q, distance };
  }
  return best;
}

/** The distance from `p` to the polyline `line`. */
export const polylineDistance = (p: Vec2, line: readonly Vec2[]): number =>
  nearestOnPolyline(p, line)?.distance ?? Infinity;

/** Summed length of a polyline. */
export function polylineLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i]![0] - points[i - 1]![0],
      points[i]![1] - points[i - 1]![1],
    );
  }
  return total;
}
