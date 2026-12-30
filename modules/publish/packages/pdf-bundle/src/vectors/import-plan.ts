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

// The plan of one placement as the import panel shows it before Place
// (Direct Layout 29.01): which source page, onto which page, at which scale,
// and the size that lands (in points: the panel shows lengths through the
// host's numeric field, which writes them in the document's unit). Pure, so
// the panel and its spec read the same numbers; `placeVectors` places.

import type { LossLine } from "./losses";
import type { PageInfo } from "./ir";

/** The bounds a placement takes a scale in (`placeVectors`' check). */
export const SCALE_MIN = 1;
export const SCALE_MAX = 10000;

/** Why a scale cannot place: none typed, or outside 1–10000 %. */
export type ScaleProblem = "blank" | "range";

export function scaleProblem(scale: number | null): ScaleProblem | null {
  if (scale === null || !Number.isFinite(scale)) return "blank";
  if (scale < SCALE_MIN || scale > SCALE_MAX) return "range";
  return null;
}

/** The resolutions pixels may land at, and the most of them one page may
 *  make (RGBA in memory: 256 MB). */
export const PPI_MIN = 36;
export const PPI_MAX = 1200;
export const MAX_RASTER_PIXELS = 64 * 1024 * 1024;

/** Why a page cannot land as pixels at `ppi`: none typed, out of bounds, or
 *  too many of them. */
export type RasterProblem = "blankPpi" | "ppiRange" | "tooLarge";

export function rasterProblem(
  source: PageInfo,
  scale: number,
  ppi: number | null,
): RasterProblem | null {
  if (ppi === null || !Number.isFinite(ppi)) return "blankPpi";
  if (ppi < PPI_MIN || ppi > PPI_MAX) return "ppiRange";
  const { widthPt, heightPt } = placedSize(source, scale);
  const pixels = ((widthPt * ppi) / 72) * ((heightPt * ppi) / 72);
  return pixels > MAX_RASTER_PIXELS ? "tooLarge" : null;
}

/** The scale that fits `source` on `target` (100 % when it already fits),
 *  rounded down to a tenth of a percent so the result stays on the page. */
export function fitScale(
  source: PageInfo,
  target: readonly [number, number],
): number {
  const fit = Math.min(
    1,
    target[0] / source.width_pt,
    target[1] / source.height_pt,
  );
  return Math.max(SCALE_MIN, Math.floor(fit * 1000) / 10);
}

/** The size that lands: the source page at `scale` percent, in points. */
export function placedSize(
  source: PageInfo,
  scale: number,
): { widthPt: number; heightPt: number } {
  return {
    widthPt: (source.width_pt * scale) / 100,
    heightPt: (source.height_pt * scale) / 100,
  };
}

/** Facts every placement of the format shares (colours arrive as RGB, an
 *  Illustrator file's own data is not read): format notes, not losses of
 *  this conversion. */
const FORMAT_NOTES = new Set(["colours", "aiPrivate"]);

/** The report split as the panel lists it: what this conversion could not
 *  carry exactly (the count is this list's length), and the format notes. */
export function splitReport(lines: readonly LossLine[]): {
  losses: LossLine[];
  notes: LossLine[];
} {
  const losses: LossLine[] = [];
  const notes: LossLine[] = [];
  for (const l of lines) (FORMAT_NOTES.has(l.code) ? notes : losses).push(l);
  return { losses, notes };
}
