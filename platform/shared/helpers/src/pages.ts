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

// A list of pages as every surface writes it (`1-3,5`, `all`): counted from
// 1, each span forwards. The engine's `parse_page_list` (paged-host
// render.rs) is the rule; this is it for a field that answers while someone
// types, and both read the same cases (test/page-lists.json).

/** One part of a page list, `3` or `1-3`: the pages it says, counted from 1,
 *  or what is wrong with it. */
export function pageSpan(
  part: string,
): { from: number; to: number } | "malformed" | "backwards" | "zero" {
  const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part.trim());
  if (!m) return "malformed";
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (from === 0 || to === 0) return "zero";
  return from > to ? "backwards" : { from, to };
}

/** The pages `spec` names in a document of `count`, as 0-based indices in
 *  the order given, each once; null when it names none, or one there is not. */
export function parsePageList(spec: string, count: number): number[] | null {
  if (spec.trim().toLowerCase() === "all")
    return Array.from({ length: count }, (_, i) => i);
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    if (part.trim() === "") continue;
    const span = pageSpan(part);
    if (typeof span === "string" || span.to > count) return null;
    for (let n = span.from; n <= span.to; n++) out.add(n - 1);
  }
  return out.size === 0 ? null : [...out];
}
