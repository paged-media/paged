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

// Three read-only looks at a Live paint group for its panel: the outline
// of one painted region (drawn on the canvas while its row has focus,
// the selection untouched), what an update would cost now (the recorded
// regions that no longer resolve against the members, or that a gap
// opens, whose fills an update removes), and where a region's gap is
// (Show edge: the segment no member draws and the open ends, engine ADR
// 1395). None writes; the update itself stays in commands/live-paint.ts.

import type {
  BundleHost,
  ElementId,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";
import type { RegionFace } from "@paged-media/vector-tools";

import type { PageEdge, PageGap } from "../handlers/planar-regions";
import type {
  LivePaintEdgeRecord,
  LivePaintFaceRecord,
  LivePaintRecipe,
} from "./live-paint";
import type { LivePaintQuestion } from "./live-paint-succession";
import { planLivePaintUpdate } from "./live-paint-update";

/** The outline of a painted region's fill, one dashed path per contour,
 *  in page space; empty when the fill cannot be read. */
export async function livePaintFillOutline(
  host: BundleHost,
  fill: ElementId,
): Promise<ToolPreviewShape[]> {
  const table = await host.document.pathAnchors(fill).catch(() => null);
  if (!table || !table.pageId || table.anchors.length < 2) return [];
  const matrix = table.itemTransform ?? null;
  const at = (p: readonly [number, number]): [number, number] => {
    const q = matrix ? applyAffine(matrix, p[0], p[1]) : p;
    return [q[0], q[1]];
  };
  const starts =
    table.subpathStarts.length > 0 ? [...table.subpathStarts] : [0];
  return starts.map((start, i) => ({
    pageId: table.pageId!,
    anchors: table.anchors
      .slice(start, starts[i + 1] ?? table.anchors.length)
      .map((a) => ({
        anchor: at(a.anchor),
        left: at(a.left),
        right: at(a.right),
      })),
    close: table.subpathOpen?.[i] !== true,
    dashed: true,
  }));
}

/** The outline of a region with no fill on the page, from the
 *  arrangement's page-space face: one dashed path per contour. */
export function livePaintFaceOutline(
  face: RegionFace,
  pageId: string,
): ToolPreviewShape[] {
  const starts =
    face.subpathStarts && face.subpathStarts.length > 0
      ? [...face.subpathStarts]
      : [0];
  return starts.map((start, i) => ({
    pageId,
    anchors: face.anchors
      .slice(start, starts[i + 1] ?? face.anchors.length)
      .map((a) => ({
        anchor: [a.anchor[0], a.anchor[1]] as [number, number],
        left: [a.left[0], a.left[1]] as [number, number],
        right: [a.right[0], a.right[1]] as [number, number],
      })),
    close: true,
    dashed: true,
  }));
}

/** What an update would cost `group` now: how many regions the members
 *  enclose, the painted ones that would lose their fill — every one, and
 *  (`opened`) those that still exist but a gap opens —, the painted edges
 *  that are gone, and what it would ask. Null when the arrangement cannot
 *  be read (the reason is logged). */
export async function livePaintRegenerateLoss(
  host: BundleHost,
  group: LivePaintRecipe,
): Promise<{
  regions: number;
  lost: LivePaintFaceRecord[];
  opened: LivePaintFaceRecord[];
  edges: LivePaintEdgeRecord[];
  questions: LivePaintQuestion[];
} | null> {
  const plan = await planLivePaintUpdate(host, group, "Live paint preview");
  if (!plan) return null;
  const { arrangement, faces } = plan;
  return {
    regions: arrangement.faces.length,
    lost: faces.lost,
    opened: faces.lost.filter((f) => arrangement.opened.has(f.face)),
    edges: plan.edges.lost,
    questions: plan.questions,
  };
}

/** Where `edge` is, on page `pageId`. */
export function livePaintEdgeOutline(
  edge: Pick<PageEdge, "anchors" | "closed">,
  pageId: string,
): ToolPreviewShape {
  return { pageId, anchors: edge.anchors, close: edge.closed };
}

/** Show edge: where `gap` is, on page `pageId` — the segment no member
 *  draws as a solid line (the region's own outline is dashed), and a
 *  round mark on each end that meets nothing. */
export function livePaintGapMarks(
  gap: PageGap,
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
