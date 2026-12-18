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

// Sections as the Pages module names and groups them, and the folios a
// section's numbering gives (the preview of Start section, Direct Layout
// 18.15).

import type { Strings } from "@paged-media/strings";

import { M } from "./messages";
import type { MapSpread, PageMap } from "./page-map";

/** "02  F": a section's place and its name (its prefix without the
 *  separator, else "Section 2"). */
export function sectionTitle(
  strings: Strings,
  map: PageMap,
  index: number,
): string {
  const section = map.sections[index];
  if (!section) return "";
  const name =
    section.prefix.replace(/[-–\s]+$/, "") ||
    strings.t(M.sectionName, { order: section.order });
  return strings.t(M.sectionHeading, {
    order: String(section.order).padStart(2, "0"),
    name,
  });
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

function roman(n: number): string {
  const table: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  let rest = n;
  for (const [v, s] of table)
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  return out;
}

function letters(n: number): string {
  // 1 → a, 26 → z, 27 → aa (InDesign repeats the letter).
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

/** The label number `n` gets in `style`, with `prefix` when it is shown. */
export function folioFor(style: string, n: number, prefix = ""): string {
  if (n < 1) return `${prefix}${n}`;
  switch (style) {
    case "upperRoman":
      return prefix + roman(n).toUpperCase();
    case "lowerRoman":
      return prefix + roman(n);
    case "upperAlpha":
      return prefix + letters(n).toUpperCase();
    case "lowerAlpha":
      return prefix + letters(n);
    default:
      return prefix + String(n);
  }
}
