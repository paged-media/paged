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

// The OpenType features the editor names, one table for every surface
// that toggles them: the Character panel's chips (W2.4, Direct Layout
// 17.02) and the control bar's OpenType controls (editor ADR 1254, 07.05
// and 07.06). Each is one tag in the run's `characterOtfFeatures`, an
// opaque space-separated tag string; turning one on or off keeps the
// others, in this table's order, then any tag it does not name
// (forward-compatible), so a round trip reads the same.

/** Standard 4-char OT feature tags: Liga = standard ligatures, Frac =
 *  fractions, Ordn = ordinals, OldS = oldstyle figures (`onum`). `label`
 *  is the Character panel chip's key; `name` the message naming it. */
export const OPENTYPE_FEATURES = [
  { label: "Liga", tag: "liga", name: "ligatures", example: "fi fl" },
  { label: "Frac", tag: "frac", name: "fractions", example: "1/2 → ½" },
  { label: "Ordn", tag: "ordn", name: "ordinals", example: "1st → 1ˢᵗ" },
  { label: "OldS", tag: "onum", name: "oldstyle", example: "2026" },
] as const;

/** The tags a `characterOtfFeatures` value holds. */
export function featureTags(value: unknown): Set<string> {
  const text =
    value && typeof value === "object" && "value" in value
      ? (value as { value?: unknown }).value
      : value;
  if (typeof text !== "string") return new Set();
  return new Set(text.split(/\s+/).filter(Boolean));
}

/** The tag string with `tag` turned on or off, the others kept. */
export function withFeature(
  tags: ReadonlySet<string>,
  tag: string,
  on: boolean,
): string {
  const next = new Set(tags);
  if (on) next.add(tag);
  else next.delete(tag);
  const ordered: string[] = OPENTYPE_FEATURES.map((f) => f.tag).filter((t) =>
    next.has(t),
  );
  for (const t of next) if (!ordered.includes(t)) ordered.push(t);
  return ordered.join(" ");
}
