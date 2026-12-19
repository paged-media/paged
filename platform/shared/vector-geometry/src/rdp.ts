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

// Ramer-Douglas-Peucker polyline simplification — lifted verbatim
// from the editor's pencil handler (packages/tools/src/handlers/
// pencil-tool.ts) so the editor can re-import it from here (D1 seam
// proof). Iterative with an explicit stack: freehand strokes can run
// thousands of samples and recursion depth tracks the sample count.

import type { Vec2, Vec2Mut } from "./types";

/** Perpendicular distance from `p` to the segment a→b. */
export function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq),
  );
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Distance from `p` to the LINE through a and b, not the segment: the
 *  measure of the engine's own decimation (paged-geom's `perp_distance`,
 *  which `simplifyPath` runs before it refits), so a preview of that op
 *  keeps exactly the points it keeps. A and b at one point: the distance
 *  to it. */
export function lineDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dy) / len;
}

/** Simplify `points` to the subset whose removal would deviate the
 *  polyline by more than `tolerance` (same units as the points). */
export function simplifyRdp(
  points: ReadonlyArray<Vec2>,
  tolerance: number,
): Vec2Mut[] {
  return simplifyRdpIndices(points, tolerance).map((i) => [
    points[i][0],
    points[i][1],
  ]);
}

/**
 * RDP simplification returning the KEPT INDICES into `points` (ascending).
 * The index form lets a caller carry per-sample side data (the pencil's
 * pressure lane, B-08) through the simplification losslessly — the kept
 * points map 1:1 onto the fitted anchors downstream. `distance` measures a
 * point's deviation from its chord: the segment by default, `lineDistance`
 * for the engine's decimation.
 */
export function simplifyRdpIndices(
  points: ReadonlyArray<Vec2>,
  tolerance: number,
  distance: (p: Vec2, a: Vec2, b: Vec2) => number = segmentDistance,
): number[] {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDist = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = distance(points[i], points[first], points[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index >= 0 && maxDist > tolerance) {
      keep[index] = true;
      stack.push([first, index], [index, last]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(i);
  }
  return out;
}
