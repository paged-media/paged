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

// The contours of an anchor table. Making, winding and dividing compound paths
// is the engine's (`paged-vector-ops`).

import { flattenAnchorRun } from "./bezier";
import type { AnchorTriple } from "./types";

/** `[from, to)` anchor ranges, one per contour. No `subpathStarts` is one
 *  contour. Empty ranges are left out, so position `i` here is not index `i`
 *  of `subpathStarts` once a table holds an empty contour. */
export function contourRanges(
  anchorCount: number,
  subpathStarts: readonly number[] = [],
): [number, number][] {
  if (anchorCount <= 0) return [];
  const starts = subpathStarts.length > 0 ? subpathStarts : [0];
  return starts
    .map((from, i): [number, number] => [from, starts[i + 1] ?? anchorCount])
    .filter(([from, to]) => to > from && from >= 0 && to <= anchorCount);
}

/** The area one contour encloses, as a closed ring; the sign is its
 *  direction. */
export function contourSignedArea(
  anchors: readonly AnchorTriple[],
  options?: { samplesPerSegment?: number },
): number {
  if (anchors.length < 2) return 0;
  const ring = flattenAnchorRun(anchors, {
    close: true,
    samplesPerSegment: options?.samplesPerSegment,
  });
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
}
