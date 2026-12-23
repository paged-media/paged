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

// A traced region's SHAPE KEY (Direct Layout 24.10): its anchor count,
// the page-space box of its anchors (to a tenth of a point) and a hash of
// every anchor and handle (to half a point, so a point moved inside the box
// counts too). The trace stamps it on each region it makes; a region whose
// key, read back later, differs (moved, reshaped, points added) was edited by
// hand, and a Re-trace would discard that edit. Pure.

import { fnv1a32 } from "@paged-media/helpers";

type Point = readonly [number, number];

/** The key of anchors given in page space. */
export function shapeKeyOf(
  anchors: readonly {
    readonly anchor: Point;
    readonly left: Point;
    readonly right: Point;
  }[],
): string {
  if (anchors.length === 0) return "0";
  let top = Infinity;
  let left = Infinity;
  let bottom = -Infinity;
  let right = -Infinity;
  for (const { anchor } of anchors) {
    const [x, y] = anchor;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  // As the engine keeps a coordinate, so the traced value and the one read
  // back round alike.
  const r = (v: number) => (Math.round(Math.fround(v) * 10) / 10).toFixed(1);
  const half = (v: number) => String(Math.round(Math.fround(v) * 2));
  const hash = fnv1a32(
    anchors
      .flatMap((a) => [a.anchor, a.left, a.right])
      .map(([x, y]) => `${half(x)},${half(y)}`)
      .join(";"),
  ).toString(36);
  return `${anchors.length}:${r(top)},${r(left)},${r(bottom)},${r(right)}:${hash}`;
}
