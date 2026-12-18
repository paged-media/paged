/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Direct Layout 15.04 — what the document map's page rows say beyond their
// range, and only on the rows it concerns: a master other than the one
// most pages show ("B master"), and the overset stories whose text runs out
// on one of the row's pages. Pure, for the panel and its tests.

import type { ElementId } from "@paged-media/client";
import type { PublicationIssue } from "@paged-media/shell";

import type { PageMap } from "./module/page-map";

/** Each page (0-based index) whose master differs from the one most pages
 *  show, with that master's prefix or name; "" for a page with none. */
export function masterDifferences(map: PageMap): Map<number, string> {
  const counts = new Map<string | null, number>();
  for (const p of map.pages)
    counts.set(p.masterId, (counts.get(p.masterId) ?? 0) + 1);
  let usual: string | null = null;
  let most = -1;
  for (const [id, n] of counts)
    if (n > most) {
      usual = id;
      most = n;
    }
  const out = new Map<number, string>();
  for (const p of map.pages) {
    if (p.masterId === usual) continue;
    const m = p.masterId ? map.master.get(p.masterId) : undefined;
    out.set(
      p.position - 1,
      p.masterId ? m?.prefix || m?.name || p.masterId : "",
    );
  }
  return out;
}

/** The overset stories by the page (0-based index) of the frame their text
 *  runs out of, each as that frame; and how many have no page (their last
 *  frame on the pasteboard, or not placed yet). */
export function oversetByPage(issues: readonly PublicationIssue[]): {
  byPage: Map<number, ElementId[]>;
  unplaced: number;
} {
  const byPage = new Map<number, ElementId[]>();
  let unplaced = 0;
  for (const i of issues) {
    if (i.kind !== "overset") continue;
    if (i.pageIndex == null || !i.element) {
      unplaced++;
      continue;
    }
    const list = byPage.get(i.pageIndex) ?? [];
    list.push(i.element);
    byPage.set(i.pageIndex, list);
  }
  return { byPage, unplaced };
}
