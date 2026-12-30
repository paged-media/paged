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
// The REGIONS of a live paint group as its panel lists them (draw ADR 371):
// every region the engine answers, in its order, so "Region n" is the n-th,
// then the painted ones an edit retired, whose fill stays on the page until
// the group is updated. A region a gap opens says so: it loses its fill with
// the next update, and Show edge marks where the gap is.

import type {
  BundleHost,
  ElementId,
  LivePaintEdge,
  LivePaintFacts,
  LivePaintGap,
  LivePaintQuestion,
  PaintedEdge,
  PaintedFace,
  PlannedOutline,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";

import { linkIndex } from "../link-index";
import { livePaintFacts, type LivePaintGroup } from "./live-paint";

/** The panel's filter: every region, the painted ones, the rest. */
export type LivePaintRegionFilter = "all" | "filled" | "empty";

export const LIVE_PAINT_REGION_FILTERS: readonly LivePaintRegionFilter[] = [
  "all",
  "filled",
  "empty",
];

/** One region row. */
export interface LivePaintRegion {
  /** The engine's id of it. */
  face: string;
  /** Its number for people: "Region n", from 1. */
  n: number;
  /** Its paint, or null for a region nobody painted. */
  record: PaintedFace | null;
  /** Whether the paths still enclose it (false: only its fill is left). */
  present: boolean;
  /** The gaps that open it. */
  gaps: LivePaintGap[];
  /** Its outline on the page; null for a retired one. */
  outline: PlannedOutline | null;
}

/** A group's regions and the page they are on. */
export interface LivePaintRegionList {
  pageId: string;
  regions: LivePaintRegion[];
  counts: Record<LivePaintRegionFilter, number>;
  edges: readonly LivePaintEdge[];
  /** The gaps the group's gap size closes. */
  bridged: readonly LivePaintGap[];
}

/** The regions of `group`, from what the engine answers about it. */
export function livePaintRegionsOf(
  group: LivePaintGroup,
  facts: LivePaintFacts,
): LivePaintRegionList {
  const { faces } = group.livePaint;
  const recorded = new Map(faces.map((f) => [f.face, f]));
  const regions: LivePaintRegion[] = facts.faces.map((f, i) => ({
    face: f.id,
    n: i + 1,
    record: recorded.get(f.id) ?? null,
    present: true,
    gaps: facts.gaps.filter((g) => f.gaps.includes(g.id)),
    outline: f.outline,
  }));
  const present = new Set(facts.faces.map((f) => f.id));
  for (const record of faces) {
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
    pageId: facts.page ?? "",
    regions,
    counts: { all: regions.length, filled, empty: regions.length - filled },
    edges: facts.edges,
    bridged: facts.gaps.filter((g) => g.bridged),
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

/** `group`'s regions, read once per document revision; null when its paths
 *  have none. */
export async function readLivePaintRegions(
  host: BundleHost,
  group: LivePaintGroup,
): Promise<LivePaintRegionList | null> {
  const facts = await linkIndex(host).cached(`live-paint:${group.id}`, () =>
    livePaintFacts(host, group.id),
  );
  return facts?.page ? livePaintRegionsOf(group, facts) : null;
}

/** What an update would take from `group` now. */
export interface LivePaintLoss {
  /** The fills it removes, and those of them whose region a gap opens. */
  lost: PaintedFace[];
  opened: PaintedFace[];
  /** The edges that are gone. */
  edges: PaintedEdge[];
  /** What it would ask. */
  questions: LivePaintQuestion[];
}

export async function livePaintRegenerateLoss(
  host: BundleHost,
  group: LivePaintGroup,
): Promise<LivePaintLoss | null> {
  const facts = await livePaintFacts(host, group.id);
  if (!facts?.page) return null;
  const gone = new Set(facts.gone);
  const open = new Set(
    facts.faces.filter((f) => f.gaps.length > 0).map((f) => f.id),
  );
  const lost = group.livePaint.faces.filter((f) => gone.has(f.face));
  return {
    lost,
    opened: lost.filter((f) => open.has(f.face)),
    edges: group.livePaint.edges.filter((e) => gone.has(e.edge)),
    questions: facts.questions,
  };
}

/** The outline of the shape that fills a region, one dashed path per
 *  contour; empty when it cannot be read. */
export async function livePaintFillOutline(
  host: BundleHost,
  fill: ElementId,
): Promise<ToolPreviewShape[]> {
  const table = await host.document.pathAnchors(fill).catch(() => null);
  if (!table?.pageId || table.anchors.length < 2) return [];
  const { pageId, itemTransform } = table;
  const at = (p: readonly [number, number]): [number, number] =>
    itemTransform ? applyAffine(itemTransform, p[0], p[1]) : [p[0], p[1]];
  const starts = table.subpathStarts.length > 0 ? table.subpathStarts : [0];
  return starts.map((start, i) => ({
    pageId,
    anchors: table.anchors.slice(start, starts[i + 1]).map((a) => ({
      anchor: at(a.anchor),
      left: at(a.left),
      right: at(a.right),
    })),
    close: table.subpathOpen?.[i] !== true,
    dashed: true,
  }));
}

/** Show edge: where `gap` is, on page `pageId`: a solid line from one end to
 *  the other (the region's own outline is dashed), and a round mark on each
 *  end that meets nothing. */
export function livePaintGapMarks(
  gap: LivePaintGap,
  pageId: string,
): ToolPreviewShape[] {
  const at = (p: [number, number]) => ({ anchor: p, left: p, right: p });
  const marks: ToolPreviewShape[] = [
    { pageId, anchors: [at(gap.from), at(gap.to)], close: false },
  ];
  gap.dangling.forEach((dangling, i) => {
    if (!dangling) return;
    const [x, y] = i === 0 ? gap.from : gap.to;
    marks.push({ kind: "handle", pageId, x, y, shape: "round" });
  });
  return marks;
}
