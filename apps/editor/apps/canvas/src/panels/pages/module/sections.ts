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

// Sections as the Pages module names and groups them, and the number
// styles Start section offers (Direct Layout 18.15). The folios a style
// gives are the engine's numbering, never computed here.

import type { Strings } from "@paged-media/strings";

import { M } from "./messages";
import type { MapSpread, PageMap } from "./page-map";

/** A section's place ("02") and its name: its prefix without the
 *  separator, else "Section 2". */
export function sectionWords(
  strings: Strings,
  map: PageMap,
  index: number,
): { order: string; name: string } {
  const section = map.sections[index];
  if (!section) return { order: "", name: "" };
  return {
    order: String(section.order).padStart(2, "0"),
    name:
      section.prefix.replace(/[-–\s]+$/, "") ||
      strings.t(M.sectionName, { order: section.order }),
  };
}

/** "02  F": a section's place and its name in one line. */
export function sectionTitle(
  strings: Strings,
  map: PageMap,
  index: number,
): string {
  if (!map.sections[index]) return "";
  return strings.t(M.sectionHeading, sectionWords(strings, map, index));
}

/** `units` (spreads, or single pages) under the section each starts in. */
export function groupBySection(
  units: readonly MapSpread[],
): { section: number; spreads: MapSpread[] }[] {
  const out: { section: number; spreads: MapSpread[] }[] = [];
  for (const u of units) {
    const last = out[out.length - 1];
    if (last && last.section === u.section) last.spreads.push(u);
    else out.push({ section: u.section, spreads: [u] });
  }
  return out;
}

/** The number styles a section can use, as the engine spells them on the
 *  wire (`SectionSummary.labelStyle`) and in IDML (what `insertSection`
 *  and `editSection` take). */
export const NUMBER_STYLES = [
  { wire: "arabic", idml: "Arabic", sample: "1, 2, 3, …" },
  { wire: "upperRoman", idml: "UpperRoman", sample: "I, II, III, …" },
  { wire: "lowerRoman", idml: "LowerRoman", sample: "i, ii, iii, …" },
  { wire: "upperAlpha", idml: "UpperLetters", sample: "A, B, C, …" },
  { wire: "lowerAlpha", idml: "LowerLetters", sample: "a, b, c, …" },
] as const;

export type NumberStyle = (typeof NUMBER_STYLES)[number]["wire"];
