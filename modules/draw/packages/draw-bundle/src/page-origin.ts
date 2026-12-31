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

// A page's place in its spread, and the box items take on their page. The
// engine answers an item's place in the space of its page and reports that
// page's origin inside the spread as `pageOrigin`; what this module writes the
// engine places itself.

import type { ElementGeometryItem } from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";

/** A page's origin inside its spread, `[x, y]` in spread coordinates. */
export type PageOrigin = readonly [number, number];

/** The origin of a page that starts at its spread's origin — and what
 *  an engine that reads spread space amounts to. */
export const SPREAD_ORIGIN: PageOrigin = [0, 0];

/** `pageOrigin` is newer than the wire types vendored into
 *  `@paged-media/plugin-api`, so it is read through this narrow shape
 *  rather than through `any`. */
interface PageOriginRead {
  readonly pageOrigin?: unknown;
}

/** The page origin a geometry read (`elementGeometry` item,
 *  `pathAnchors` result) reports; `[0, 0]` when it reports none (an older
 *  engine, a pasteboard item, a malformed value). */
export function pageOriginOf(read: object | null | undefined): PageOrigin {
  const o = (read as PageOriginRead | null | undefined)?.pageOrigin;
  if (!Array.isArray(o) || o.length !== 2) return SPREAD_ORIGIN;
  const [x, y] = o as unknown[];
  return typeof x === "number" &&
    Number.isFinite(x) &&
    typeof y === "number" &&
    Number.isFinite(y)
    ? [x, y]
    : SPREAD_ORIGIN;
}

/** A box on a page: `[top, left, bottom, right]`. */
export type PageBox = readonly [number, number, number, number];

/** The box around `items` where they lie on their page; null for none. */
export function pageBoxOf(
  items: readonly ElementGeometryItem[],
): PageBox | null {
  const points = items.flatMap(({ bounds, itemTransform }) => {
    const [top, left, bottom, right] = bounds;
    const m = itemTransform ?? ([1, 0, 0, 1, 0, 0] as const);
    return [
      applyAffine(m, left, top),
      applyAffine(m, right, top),
      applyAffine(m, right, bottom),
      applyAffine(m, left, bottom),
    ];
  });
  if (points.length === 0) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
}
