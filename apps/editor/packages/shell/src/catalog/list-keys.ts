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

// The schema list's keyboard and narrowing arithmetic (renderer v2,
// plugin-api schema v1.3), pure so a unit test holds it:
//
//   · which rows a search and a filter keep (label, secondary line and the
//     declared fields; case and accents ignored);
//   · a row's siblings in the order they are drawn, read off the depths the
//     tree hands the leaf (a flat list is one sibling group);
//   · a keyboard MOVE proposal: the row, its slot now and the slot it would
//     take, and the row whose place it takes (what a drop on that row
//     means, so the renderer's reorder arithmetic is the same for a drag
//     and for the keys).

import { normalizeSearch } from "./property-search";

/** A drawn row: its id and how deep it sits (0 for a flat list). */
export interface ListRowPlace {
  id: string;
  depth: number;
}

/** Each row's parent, read off depth order: the nearest row above it one
 *  level up. Roots (and every row of a flat list) have none. */
export function parentsByDepth(
  rows: readonly ListRowPlace[],
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const stack: ListRowPlace[] = [];
  for (const row of rows) {
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= row.depth)
      stack.pop();
    out.set(row.id, stack.length > 0 ? stack[stack.length - 1]!.id : null);
    stack.push(row);
  }
  return out;
}

/** The ids of `id`'s sibling group (itself included), as drawn. */
export function siblingsOf(
  rows: readonly ListRowPlace[],
  id: string,
): string[] {
  const parents = parentsByDepth(rows);
  if (!parents.has(id)) return [];
  const parent = parents.get(id) ?? null;
  return rows
    .filter((r) => (parents.get(r.id) ?? null) === parent)
    .map((r) => r.id);
}

/** Whether a row's words hold every word of `query` (an empty query keeps
 *  every row). */
export function rowMatches(query: string, words: readonly string[]): boolean {
  const q = normalizeSearch(query);
  if (q === "") return true;
  const hay = words.map(normalizeSearch).join(" | ");
  return q.split(" ").every((w) => hay.includes(w));
}

/** A keyboard move, proposed and not yet made. Slots count from 0 in the
 *  drawn order of the row's siblings. */
export interface MoveProposal {
  id: string;
  /** Its slot now. */
  from: number;
  /** The slot it would take. */
  to: number;
  /** How many siblings there are. */
  count: number;
  /** The sibling whose slot it takes (the drop target), null while the
   *  proposal is where it started. */
  targetId: string | null;
  /** It lands before the target (moving up), else after it. */
  before: boolean;
}

/** Start or extend a move of `id` by `step` slots among `siblings`,
 *  clamped to the group. */
export function proposeMove(
  siblings: readonly string[],
  current: MoveProposal | null,
  id: string,
  step: number,
): MoveProposal | null {
  const from = siblings.indexOf(id);
  if (from < 0) return null;
  const at = current && current.id === id ? current.to : from;
  const to = Math.max(0, Math.min(siblings.length - 1, at + step));
  return {
    id,
    from,
    to,
    count: siblings.length,
    targetId: to === from ? null : siblings[to]!,
    before: to < from,
  };
}
