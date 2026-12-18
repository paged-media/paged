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

// What a repeat's CLIP FRAME does to its copies, for the Repeat options
// panel (Direct Layout 24.06): how many copies the frame cuts and where
// they are, so the panel can say "1 original + 7 copies · 2 copies partly
// clipped" and outline the clipped copies on the page, a wholly hidden
// one included.
//
// Pure geometry over what the planner itself uses: the record's params,
// the sources' current bounds and `repeatPlacementsFor`. A copy is
// measured as its source's box under the placement's affine, the same
// box the planner fits to the page, so the count and the outlines are
// what an Update builds (and what is built, while the record is not
// stale).

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  transformBounds,
  type RepeatBounds,
} from "@paged-media/vector-geometry";

import {
  repeatBoundsOf,
  repeatPageRect,
  repeatPlacementsFor,
  type RepeatRecord,
} from "./repeat";

/** One clipped copy: its box on the page and how much the frame hides. */
export interface RepeatClippedCopy {
  /** `[top, left, bottom, right]`, page-local pt. */
  bounds: RepeatBounds;
  /** `partly`: the frame's edge crosses it; `hidden`: wholly outside. */
  cut: "partly" | "hidden";
}

/** What the clip frame does to one repeat. */
export interface RepeatClipReport {
  /** The page the sources sit on (null when unreadable). */
  pageId: string | null;
  /** The frame, `[top, left, bottom, right]` (null: not clipped). */
  frame: RepeatBounds | null;
  /** Copies the frame cuts, in placement order. */
  clipped: RepeatClippedCopy[];
}

const NOT_CLIPPED: RepeatClipReport = {
  pageId: null,
  frame: null,
  clipped: [],
};

/** How a frame cuts one box. */
export function cutOf(
  box: RepeatBounds,
  frame: RepeatBounds,
): RepeatClippedCopy["cut"] | null {
  const [t, l, b, r] = box;
  const [ft, fl, fb, fr] = frame;
  if (r <= fl || l >= fr || b <= ft || t >= fb) return "hidden";
  if (l < fl || r > fr || t < ft || b > fb) return "partly";
  return null;
}

/** The copies `record`'s clip frame cuts. An unclipped record, or one
 *  whose sources cannot be measured, cuts nothing. */
export async function repeatClipReport(
  host: BundleHost,
  record: RepeatRecord,
): Promise<RepeatClipReport> {
  if (!record.params.clip) return NOT_CLIPPED;
  const sources = record.sources as ElementId[];
  const union = await repeatBoundsOf(host, sources);
  if (!union) return NOT_CLIPPED;
  const items = await host.document
    .elementGeometry([...sources])
    .catch(() => []);
  const pageId = items.find((i) => i.pageId)?.pageId ?? null;
  if (!pageId) return NOT_CLIPPED;
  let frame = record.params.clipRect;
  if (!frame) {
    const page = await repeatPageRect(host, pageId);
    if (!page) return NOT_CLIPPED;
    frame = [0, 0, page.height, page.width];
  }
  const clipped: RepeatClippedCopy[] = [];
  for (const placement of repeatPlacementsFor(record.params, union)) {
    if (placement.index === 0) continue;
    for (const item of items) {
      const box = transformBounds(item.bounds, placement.matrix);
      const cut = cutOf(box, frame);
      if (cut) clipped.push({ bounds: box, cut });
    }
  }
  return { pageId, frame, clipped };
}
