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

// The TILE BOUNDS of a pattern field (Direct Layout 24.05): the cell one
// tile occupies with the spacing the form holds, drawn at the artwork, so
// "Horizontal gap −2 pt" is visible before anything is saved. The plan is
// the one the bake and the swatch use (`patternPlanFor`, one cell); this
// module only reads and draws.

import type { BundleHost } from "@paged-media/plugin-api";

import {
  patternLinks,
  patternPlanFor,
  patternStepFor,
  type PatternParams,
} from "./pattern";

/** One field's tile cell on its page, or null when it has no sources on
 *  a page. */
export async function patternTileBounds(
  host: BundleHost,
  field: string,
  params: PatternParams,
): Promise<{ pageId: string; rect: [number, number, number, number] } | null> {
  const links = await patternLinks(host, field);
  if (links.sources.length === 0) return null;
  const plan = await patternPlanFor(host, {
    field,
    params: { ...params, columns: 1, rows: 1, fitToArtboard: false },
    ids: links.sources.map((s) => s.id),
    label: "patternTileBounds",
  });
  if (!plan) return null;
  const { bounds } = plan;
  const step = patternStepFor(params, [
    bounds.right - bounds.left,
    bounds.bottom - bounds.top,
  ]);
  return {
    pageId: plan.pageId,
    // `[top, left, bottom, right]`, as the overlay's rect.
    rect: [
      bounds.top,
      bounds.left,
      bounds.top + step[1],
      bounds.left + step[0],
    ],
  };
}
