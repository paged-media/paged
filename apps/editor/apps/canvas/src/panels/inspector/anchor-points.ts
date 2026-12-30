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

// What the point-level controls show for the anchors Direct Selection has
// selected (the UX strategy's §7.1; paged.draw ADR 370). The path-edit view
// hands the inspector page-local points; the engine works out every edit of
// them (`editAnchors`, engine ADR 1529).

import {
  isCornerAnchor,
  type AnchorTriple,
} from "@paged-media/vector-geometry";

/** One anchor as the engine or the view gives it. */
export interface PointTriple {
  anchor: readonly [number, number];
  left: readonly [number, number];
  right: readonly [number, number];
}

/** What the inspector shows for the selection: where it is (one anchor's
 *  point, or the selected anchors' bounds), and whether they are corners,
 *  smooth points or both. */
export interface PointSummary {
  count: number;
  /** Left / top of the selected anchors, page-local pt (one anchor: its
   *  point). */
  x: number;
  y: number;
  width: number;
  height: number;
  kind: "corner" | "smooth" | "mixed";
}

export function summarizePoints(
  anchors: readonly PointTriple[],
  selected: readonly number[],
): PointSummary | null {
  const picked = selected
    .map((i) => anchors[i])
    .filter((a): a is PointTriple => a !== undefined);
  if (picked.length === 0) return null;
  const xs = picked.map((a) => a.anchor[0]);
  const ys = picked.map((a) => a.anchor[1]);
  const corners = picked.filter((a) => isCornerAnchor(a as AnchorTriple));
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    count: picked.length,
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
    kind:
      corners.length === picked.length
        ? "corner"
        : corners.length === 0
          ? "smooth"
          : "mixed",
  };
}
