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

// How a placed table's frame takes the table's height (sheet ADR 536): it
// grows with a table that ends on its page, and a longer one goes on over
// pages the engine adds.

import type {
  BundleHost,
  Mutation,
  PageSummary,
} from "@paged-media/plugin-api";

import type { LoweredContent, Placement } from "../../sheet-host-model/src";

/** A placed table's frame grows with its table (Text Frame Options ▸ Auto-
 *  Size, height only): the fitted height is measured with the host's font
 *  metrics, and a host that lays the cells out in other faces (a browser
 *  with real fonts, a document whose styles the cells take) needs rows taller
 *  than measured. The engine's layout is the word on that, so the frame
 *  takes its table's height, and keeps it when the workbook's data grows. */
function tableFrameAutoSizeOp(frameId: string): Mutation {
  return {
    op: "setElementProperty",
    args: {
      elementId: { kind: "textFrame", id: frameId },
      path: "textFrameAutoSizing",
      value: { type: "text", value: "HeightOnly" },
    },
  } as Mutation;
}

/** Sheet ADR 536 — a table longer than its page continues on pages the
 *  engine adds after it (engine ADR 026), as a Word document's text does.
 *  They are laid out, not authored: fewer rows take them away again. */
function tableFrameFlowOp(frameId: string): Mutation {
  return {
    op: "setFlowGrowRule",
    args: {
      storyId: frameId,
      grow: true,
      maxPages: null,
      copyFrameOptions: false,
    },
  };
}

/** How a fresh placement's frame takes a table's height. */
export function tableFrameHeightOp(
  frameId: string,
  flow: boolean | undefined,
): Mutation {
  return flow ? tableFrameFlowOp(frameId) : tableFrameAutoSizeOp(frameId);
}

/** Where a table `heightPt` tall goes when it reaches past the bottom edge
 *  of its page (sheet ADR 536): from the placement's corner, kept inside the
 *  margins, down to the bottom margin. Null when the table ends on the page,
 *  or the page is not known. */
async function flowPlacement(
  host: BundleHost,
  placement: Placement,
  heightPt: number,
): Promise<Placement | null> {
  const pages = await host.document.collection<PageSummary>("pages");
  const page = pages.find((p) => p.selfId === placement.pageId);
  if (!page) return null;
  const [top, left, , right] = placement.bounds;
  if (top + heightPt <= page.sizePt[1]) return null;
  const marginTop = page.marginTopPt ?? 0;
  const bottom = page.sizePt[1] - (page.marginBottomPt ?? 0);
  const x = Math.max(left, page.marginLeftPt ?? 0);
  // Little room under the corner: the table starts at the top margin.
  const y = bottom - top < MIN_FLOW_HEIGHT_PT ? marginTop : top;
  const start = Math.max(y, marginTop);
  if (bottom - start < MIN_FLOW_HEIGHT_PT) return null;
  return {
    pageId: placement.pageId,
    bounds: [start, x, bottom, x + (right - left)],
  };
}

/** The least height (pt) a flowing table's first frame is worth. */
const MIN_FLOW_HEIGHT_PT = 72;

/** What a range that reaches past its page is placed as: the placement down
 *  to the page's margin, and the range's own content (`whole`), which a frame
 *  of a fixed range shows. A window is cut to its box, so it would end at the
 *  first page. Null when `content` ends on the page. */
export async function flowing(
  host: BundleHost,
  placement: Placement,
  content: LoweredContent,
  whole: () => LoweredContent,
): Promise<{ placement: Placement; content: LoweredContent } | null> {
  const height = content.rows.reduce((a, r) => a + r.heightPt, 0);
  const over = await flowPlacement(host, placement, height);
  return over && { placement: over, content: whole() };
}
