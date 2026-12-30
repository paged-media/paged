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

// What a repeat's clip frame does to its copies, for the Repeat options panel:
// how many it cuts and where they are, a wholly hidden one included.

import type { BundleHost, RecipeInfo } from "@paged-media/plugin-api";

import { pageBoxOf, type PageBox } from "../page-origin";

/** One clipped copy: its box on the page and how much the frame hides. */
export interface RepeatClippedCopy {
  bounds: PageBox;
  /** `partly`: the frame's edge crosses it; `hidden`: wholly outside. */
  cut: "partly" | "hidden";
}

/** What the clip frame does to one repeat. */
export interface RepeatClipReport {
  /** The page the copies are on; null when it is not clipped. */
  pageId: string | null;
  /** Copies the frame cuts, back to front. */
  clipped: RepeatClippedCopy[];
}

const NOT_CLIPPED: RepeatClipReport = { pageId: null, clipped: [] };

/** How a frame cuts one box. */
export function cutOf(
  box: PageBox,
  frame: PageBox,
): RepeatClippedCopy["cut"] | null {
  const [t, l, b, r] = box;
  const [ft, fl, fb, fr] = frame;
  if (r <= fl || l >= fr || b <= ft || t >= fb) return "hidden";
  if (l < fl || r > fr || t < ft || b > fb) return "partly";
  return null;
}

/** The copies the clip frame of `repeat` cuts. */
export async function repeatClipReport(
  host: BundleHost,
  repeat: RecipeInfo,
): Promise<RepeatClipReport> {
  if (!repeat.aside) return NOT_CLIPPED;
  const [clip, ...copies] = await host.document.elementGeometry([
    repeat.aside,
    ...repeat.made,
  ]);
  const frame = clip && pageBoxOf([clip]);
  if (!frame || !clip.pageId) return NOT_CLIPPED;
  const clipped = copies.flatMap((copy) => {
    const bounds = pageBoxOf([copy]);
    const cut = bounds && cutOf(bounds, frame);
    return bounds && cut ? [{ bounds, cut }] : [];
  });
  return { pageId: clip.pageId, clipped };
}
