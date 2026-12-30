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

// Where the document's pages lie on the canvas, in document points: each
// at its canvas origin (engine ADR 1011, `DocumentHandle.pageOriginsPt`:
// where somebody put it, else beside the pages of its spread, the spreads
// in one column). React-free: the canvas, the overlays, the rulers, the
// tools and the render worker all read this one layout.

export interface ShellPageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The gap between two spreads, pt (the engine's `CANVAS_PAGE_GAP_PT`). */
const PAGE_GAP_PT = 24;

/**
 * One rect per page, in the same order as `pageSizesPt`. With
 * `pageOriginsPt` (the engine's canvas origins, one per page) each page
 * sits at its origin; without them — an older worker, a test — the
 * pages stack vertically at x = 0 with `gapPt` between them, where the
 * engine puts the pages of a document that has no facing pages.
 */
export function layoutPageRects(
  pageSizesPt: ReadonlyArray<readonly [number, number]>,
  pageOriginsPt?: ReadonlyArray<readonly [number, number]> | null,
  gapPt = PAGE_GAP_PT,
): ShellPageRect[] {
  const out: ShellPageRect[] = [];
  const placed =
    pageOriginsPt != null && pageOriginsPt.length === pageSizesPt.length;
  let y = 0;
  pageSizesPt.forEach(([w, h], i) => {
    const at = placed ? pageOriginsPt[i] : null;
    out.push(at ? { x: at[0], y: at[1], w, h } : { x: 0, y, w, h });
    y += h + gapPt;
  });
  return out;
}

/** The page nearest to a document point, with its rect: the page itself
 *  over one, the closest from the pasteboard. Null without pages. */
export function nearestPage<K>(
  rects: ReadonlyArray<ShellPageRect>,
  ids: ReadonlyArray<K>,
  docX: number,
  docY: number,
): [K, ShellPageRect] | null {
  let best: [K, ShellPageRect] | null = null;
  let bestD = Infinity;
  rects.forEach((r, i) => {
    const id = ids[i];
    if (id === undefined) return;
    const dx = Math.max(r.x - docX, 0, docX - (r.x + r.w));
    const dy = Math.max(r.y - docY, 0, docY - (r.y + r.h));
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = [id, r];
    }
  });
  return best;
}

/** How close two edges are to touch, pt. */
const TOUCH_PT = 0.5;

/** Whether two pages lie side by side with nothing between them. */
function touch(a: ShellPageRect, b: ShellPageRect): boolean {
  return (
    (Math.abs(a.x + a.w - b.x) < TOUCH_PT ||
      Math.abs(b.x + b.w - a.x) < TOUCH_PT) &&
    a.y < b.y + b.h &&
    b.y < a.y + a.h
  );
}

/**
 * The spread page `index` is seen in, as page indices in document order:
 * the pages before and after it that touch side by side (engine ADR 1011,
 * amendment 2). A page somebody put elsewhere on the canvas is a spread of
 * its own there. Empty for no such page.
 */
export function spreadOnCanvas(
  rects: ReadonlyArray<ShellPageRect>,
  index: number,
): number[] {
  if (!rects[index]) return [];
  let from = index;
  let to = index;
  while (from > 0 && touch(rects[from - 1]!, rects[from]!)) from--;
  while (to + 1 < rects.length && touch(rects[to]!, rects[to + 1]!)) to++;
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** The box around `rects`, or null for none. */
export function boxAround(
  rects: ReadonlyArray<ShellPageRect>,
): ShellPageRect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** The box around the pages at `indices` (those that exist), or null. */
export function pagesRect(
  rects: ReadonlyArray<ShellPageRect>,
  indices: readonly number[],
): ShellPageRect | null {
  return boxAround(indices.flatMap((i) => (rects[i] ? [rects[i]] : [])));
}

/** The box around `spreadOnCanvas`, or null for no such page. */
export function spreadRectOnCanvas(
  rects: ReadonlyArray<ShellPageRect>,
  index: number,
): ShellPageRect | null {
  return pagesRect(rects, spreadOnCanvas(rects, index));
}

/**
 * The stretch a guide is drawn across, along its line, in document points
 * (engine ADR 1011, amendment 3): its page for a page guide; for a guide of
 * the whole spread (InDesign's spread guide, IDML `FitToPage="false"`)
 * every page of the spread its page is seen in, and the pasteboard beside
 * them — a page's width to either side, and half the gap to the next
 * spread above and below. Null for a page not on the canvas.
 */
export function guideSpan<K>(
  pageRects: ReadonlyMap<K, ShellPageRect>,
  pageId: K,
  orientation: "horizontal" | "vertical",
  spread = false,
): { from: number; to: number } | null {
  const page = pageRects.get(pageId);
  if (!page) return null;
  const vertical = orientation === "vertical";
  if (!spread) {
    return vertical
      ? { from: page.y, to: page.y + page.h }
      : { from: page.x, to: page.x + page.w };
  }
  const rects = [...pageRects.values()];
  const pages = spreadOnCanvas(rects, [...pageRects.keys()].indexOf(pageId));
  const box = pagesRect(rects, pages) ?? page;
  if (vertical) {
    const reach = PAGE_GAP_PT / 2;
    return { from: box.y - reach, to: box.y + box.h + reach };
  }
  const reach = Math.max(page.w, ...pages.map((i) => rects[i]!.w));
  return { from: box.x - reach, to: box.x + box.w + reach };
}

/** Whether another page touches page `index` on its left and its right:
 *  there the page has no pasteboard of its own. */
export function pageNeighbours(
  rects: ReadonlyArray<ShellPageRect>,
  index: number,
): { left: boolean; right: boolean } {
  const page = rects[index];
  const beside = page
    ? spreadOnCanvas(rects, index).filter((i) => i !== index)
    : [];
  return {
    left: beside.some((i) => rects[i]!.x < page!.x),
    right: beside.some((i) => rects[i]!.x > page!.x),
  };
}
