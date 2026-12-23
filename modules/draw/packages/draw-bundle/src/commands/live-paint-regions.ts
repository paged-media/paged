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

// The REGIONS of a Live paint group as its panel lists them (draw ADR
// 371): every face of the members' arrangement in the engine's order, so
// "Region n" is the n-th face, then the recorded painted faces the
// arrangement no longer has (an edit retired them; their fill stays on
// the page until the group is updated). Each region says whether it is
// filled and which gaps open it (engine ADR 1395): a region whose outline
// is closed only by a segment no member draws loses its fill on the next
// update, and Show edge marks where that segment is.
//
// The arrangement is read once per document revision per member list
// (the link index's revision cache), quietly: a refusal here is no
// region list, and the commands still report it when they run.

import type { BundleHost } from "@paged-media/plugin-api";
import type { RegionFace } from "@paged-media/vector-tools";

import {
  planarInputKey,
  type PageEdge,
  type PageGap,
} from "../handlers/planar-regions";
import { linkIndex } from "../link-index";
import {
  livePaintArrangement,
  livePaintInputs,
  type LivePaintArrangement,
  type LivePaintFaceRecord,
  type LivePaintRecipe,
} from "./live-paint";

/** The panel's filter: every region, the painted ones, the rest. */
export type LivePaintRegionFilter = "all" | "filled" | "empty";

export const LIVE_PAINT_REGION_FILTERS: readonly LivePaintRegionFilter[] = [
  "all",
  "filled",
  "empty",
];

/** One region row. */
export interface LivePaintRegion {
  /** The engine's face id. */
  face: string;
  /** Its number for people: "Region n", 1-based. */
  n: number;
  /** The recorded paint, or null for a region nobody painted. */
  record: LivePaintFaceRecord | null;
  /** Whether the arrangement still has the face (false: an edit retired
   *  it, and only its recorded fill is left). */
  present: boolean;
  /** The gaps that open it, in page space. */
  gaps: PageGap[];
  /** Its outline in page space (null for a retired one). */
  outline: RegionFace | null;
}

/** A group's regions and the page they are on. */
export interface LivePaintRegionList {
  pageId: string;
  regions: LivePaintRegion[];
  counts: Record<LivePaintRegionFilter, number>;
  /** The arrangement's edges, and the gaps the group's size bridges. */
  edges?: readonly PageEdge[];
  bridged?: readonly PageGap[];
}

/** The regions of `group` over its arrangement (pure). */
export function livePaintRegionsOf(
  group: LivePaintRecipe,
  arrangement: Pick<LivePaintArrangement, "faces" | "gaps" | "pageId"> &
    Partial<Pick<LivePaintArrangement, "edges" | "bridged">>,
): LivePaintRegionList {
  const recorded = new Map(group.faces.map((f) => [f.face, f]));
  const regions: LivePaintRegion[] = arrangement.faces.map((f, i) => ({
    face: f.id,
    n: i + 1,
    record: recorded.get(f.id) ?? null,
    present: true,
    gaps: arrangement.gaps.filter((g) => g.faceIds.includes(f.id)),
    outline: f,
  }));
  const present = new Set(arrangement.faces.map((f) => f.id));
  for (const record of group.faces) {
    if (present.has(record.face)) continue;
    regions.push({
      face: record.face,
      n: regions.length + 1,
      record,
      present: false,
      gaps: [],
      outline: null,
    });
  }
  const filled = regions.filter((r) => r.record !== null).length;
  return {
    pageId: arrangement.pageId,
    regions,
    counts: { all: regions.length, filled, empty: regions.length - filled },
    ...(arrangement.edges ? { edges: arrangement.edges } : {}),
    ...(arrangement.bridged ? { bridged: arrangement.bridged } : {}),
  };
}

/** Whether `region` is listed under `filter`. */
export function livePaintRegionShown(
  region: LivePaintRegion,
  filter: LivePaintRegionFilter,
): boolean {
  if (filter === "filled") return region.record !== null;
  if (filter === "empty") return region.record === null;
  return true;
}

/** The painted regions a gap opens: what the next update removes even
 *  though the region is still there. */
export function livePaintOpenedFills(
  list: LivePaintRegionList,
): LivePaintRegion[] {
  return list.regions.filter((r) => r.record !== null && r.gaps.length > 0);
}

/** Read `group`'s regions; null when its arrangement cannot be read. */
export async function readLivePaintRegions(
  host: BundleHost,
  group: LivePaintRecipe,
): Promise<LivePaintRegionList | null> {
  const key = `live-paint-arrangement:${group.gapSize ?? 0}:${planarInputKey(livePaintInputs(group))}`;
  const arrangement = await linkIndex(host).cached(key, () =>
    livePaintArrangement(host, group, "Live paint panel", { quiet: true }),
  );
  return arrangement ? livePaintRegionsOf(group, arrangement) : null;
}
