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

import { t } from "@paged-media/strings";

import {
  MAX_HEIGHT_PT,
  a1OfRange,
  rectOfA1,
  tableFrameHeightPt,
  totalHeightPt,
  type FrameSizing,
  type LoweredContent,
  type Placement,
  type TableFit,
} from "../../sheet-host-model/src";
import { COMMANDS, NOTICES } from "./messages";

/** The most rows one placement puts on pages. The engine adds 2,000 pages at
 *  most, and long before that a document is slow to work in. */
export const MAX_PLACED_ROWS = 10_000;

/** `range`, cut to the rows a placement takes; itself when it fits. */
export function firstRows(range: string): string {
  const r = rectOfA1(range);
  if (!r || r.bottom - r.top < MAX_PLACED_ROWS) return range;
  const sheet = range.slice(0, range.lastIndexOf("!") + 1);
  return sheet + a1OfRange(r.top, r.left, r.top + MAX_PLACED_ROWS - 1, r.right);
}

/** Say, once `range` is placed, that only its first rows are on the pages;
 *  nothing for a range that is there whole. */
export function tellFirstRows(host: BundleHost, range: string): void {
  const r = rectOfA1(range);
  if (!r || firstRows(range) === range) return;
  host.notify({
    action: t(NOTICES.placeRange),
    outcome: "success",
    prominent: true,
    title: t(NOTICES.firstRows, {
      shown: MAX_PLACED_ROWS,
      total: r.bottom - r.top + 1,
    }),
    remedy: {
      label: t(COMMANDS.openGrid),
      command: "media.paged.sheet.command.openGrid",
    },
    key: "sheet.first-rows",
  });
}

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

/** Whether the table keeps the sheet's own column widths. */
export const sheetSized = (sizing: FrameSizing | undefined): boolean =>
  sizing === "window" || sizing === "flow";

/** How a fresh placement's frame takes a table's height. */
export function tableFrameHeightOp(
  frameId: string,
  sizing: FrameSizing | undefined,
): Mutation {
  return sizing === "flow"
    ? tableFrameFlowOp(frameId)
    : tableFrameAutoSizeOp(frameId);
}

/** Where the table of `content` goes when it reaches past the bottom edge
 *  of its page (sheet ADR 536): from the placement's corner, kept inside the
 *  margins, down to the bottom margin. Null when the table ends on the page,
 *  or the page is not known. */
export async function flowPlacement(
  host: BundleHost,
  placement: Placement,
  content: LoweredContent,
): Promise<Placement | null> {
  const heightPt = totalHeightPt(content);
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

/** `placement` with its height replaced by the height of the native table
 *  the engine lays out for `content` (clamped like every default placement);
 *  its page, top, left and width stand. */
export function fittedPlacement(
  placement: Placement,
  content: LoweredContent,
  fit: TableFit,
): Placement {
  const [top, left, , right] = placement.bounds;
  const height = Math.min(tableFrameHeightPt(content, fit), MAX_HEIGHT_PT);
  return { pageId: placement.pageId, bounds: [top, left, top + height, right] };
}
