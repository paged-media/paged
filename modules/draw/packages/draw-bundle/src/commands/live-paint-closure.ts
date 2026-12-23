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

// WHEN A GAP COUNTS AS CLOSED (draw ADR 378). A group may name a gap size:
// a gap no wider than it is treated as if it were closed, and the paths stay
// as they are. There are two ways a gap can be that small: the open path's
// own two ends are that near each other, or each loose end stops that near
// another path. Closing one for good (`live-paint-gaps.ts`) does the same
// two things to the path itself. Pure.

import { nearestOnPolyline } from "@paged-media/vector-geometry";

import {
  edgePolyline,
  type PageEdge,
  type PageGap,
} from "../handlers/planar-regions";

/** How a gap closes. */
export type GapClosure =
  /** Its path's two ends are joined. */
  | { kind: "join" }
  /** Its loose ends move onto the path they stop short of (null: that end
   *  meets another path already). */
  | {
      kind: "reach";
      from: [number, number] | null;
      to: [number, number] | null;
    };

const DRAWN_BY_OTHERS = (gap: PageGap) => (e: PageEdge) =>
  e.drawn && e.inputs.some((i) => i !== gap.input);

/** How `gap` closes within `size` pt, or null when it is wider. */
export function gapClosure(
  gap: PageGap,
  edges: readonly PageEdge[],
  size: number,
): GapClosure | null {
  if (!(size > 0)) return null;
  if (Math.hypot(gap.from[0] - gap.to[0], gap.from[1] - gap.to[1]) <= size) {
    return { kind: "join" };
  }
  const others = edges.filter(DRAWN_BY_OTHERS(gap));
  const reach = (p: [number, number]): [number, number] | null => {
    let best: { point: [number, number]; distance: number } | null = null;
    for (const edge of others) {
      const near = nearestOnPolyline(p, edgePolyline(edge));
      if (near && (!best || near.distance < best.distance)) best = near;
    }
    return best && best.distance <= size ? best.point : null;
  };
  const from = gap.dangling[0] ? reach(gap.from) : null;
  const to = gap.dangling[1] ? reach(gap.to) : null;
  if ((gap.dangling[0] && !from) || (gap.dangling[1] && !to)) return null;
  return { kind: "reach", from, to };
}
