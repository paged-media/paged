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

// Two read-only looks at a Live paint group for its panel: the outline
// of one painted region (drawn on the canvas while its row has focus,
// the selection untouched) and what Regenerate would cost now (the
// recorded regions that no longer resolve against the members, whose
// fills an update removes). Neither writes; Regenerate itself stays in
// commands/live-paint.ts.
//
// A region the engine reports has no stable edge ids, so neither look
// can say WHICH edge opened a region or where a gap is (the panel's
// note and the design brief's "Show edge" wait on that).

import type {
  BundleHost,
  ElementId,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";

import {
  livePaintArrangement,
  type LivePaintFaceRecord,
  type LivePaintRecipe,
} from "./live-paint";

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

/** What Regenerate would do to `group` now: how many regions the members
 *  enclose, and the recorded painted regions that would lose their fill.
 *  Null when the arrangement cannot be read (the reason is logged). */
export async function livePaintRegenerateLoss(
  host: BundleHost,
  group: LivePaintRecipe,
): Promise<{ regions: number; lost: LivePaintFaceRecord[] } | null> {
  const arrangement = await livePaintArrangement(
    host,
    group,
    "Live paint preview",
  );
  if (!arrangement) return null;
  const ids = new Set(arrangement.faces.map((f) => f.id));
  return {
    regions: arrangement.faces.length,
    lost: group.faces.filter((f) => !ids.has(f.face)),
  };
}
