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

// Structured properties (Direct Layout 11.31): a list's items keep their
// identity through a move, and a struct over several objects says per
// member whether they agree.
//
//   · ITEM IDENTITY. A list item is a value, not an object with an id the
//     engine keeps. The field gives each row an identity of its own and
//     carries it through the edits it sends: a moved item keeps its row
//     (its open state, the focus inside it), a removed one takes its row
//     with it, an added one gets a new one. An item that names itself
//     (`id`, `selfId`, `self`) is known by that name instead.
//   · MEMBERS. Over several objects a struct is not Mixed as a whole: each
//     member reads the value the objects share, or Mixed where they differ.

import type { ShellObjectValue, ShellValueEdit } from "./object-model-types";

/** The name an item gives itself, or null. */
export function ownItemId(item: unknown): string | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const r = item as Record<string, unknown>;
  for (const key of ["id", "selfId", "self"]) {
    const v = r[key];
    if (typeof v === "string" && v !== "") return v;
  }
  return null;
}

/** Mints identities none of `used` has. */
function minter(used: readonly string[]): () => string {
  const taken = new Set(used);
  let k = used.length;
  return () => {
    while (taken.has(`n${k}`)) k += 1;
    taken.add(`n${k}`);
    return `n${k}`;
  };
}

/** `ids` made as long as the list: kept in order, new ones at the end,
 *  extra ones dropped. */
export function alignItemIds(ids: readonly string[], length: number): string[] {
  const out = ids.slice(0, length);
  const fresh = minter(out);
  while (out.length < length) out.push(fresh());
  return out;
}

/** The row identities after `edit`, which the field sends: a move carries
 *  its item's identity to the new place, a remove drops it, an add mints
 *  one where the item goes. Other edits keep them. */
export function followListEdit(
  ids: readonly string[],
  edit: ShellValueEdit,
): string[] {
  const out = [...ids];
  switch (edit.edit) {
    case "move": {
      if (edit.from < 0 || edit.from >= out.length) return out;
      const [moved] = out.splice(edit.from, 1);
      out.splice(Math.max(0, Math.min(edit.to, out.length)), 0, moved!);
      return out;
    }
    case "remove":
      if (edit.index >= 0 && edit.index < out.length) out.splice(edit.index, 1);
      return out;
    case "add": {
      const at =
        edit.index === undefined
          ? out.length
          : Math.max(0, Math.min(edit.index, out.length));
      out.splice(at, 0, minter(out)());
      return out;
    }
    default:
      return out;
  }
}

/** The key of each row: the item's own name where it has one, else the
 *  identity the field keeps for its place. Unique even when two items
 *  claim the same name. */
export function rowKeys(
  items: readonly unknown[],
  ids: readonly string[],
): string[] {
  const seen = new Set<string>();
  return items.map((item, i) => {
    const own = ownItemId(item);
    const key = own !== null && !seen.has(`own:${own}`) ? `own:${own}` : null;
    const k = key ?? `row:${ids[i] ?? i}`;
    seen.add(k);
    return k;
  });
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** Several objects' struct, member by member. */
export interface MergedMembers {
  /** The members every object has the same value for. */
  value: Record<string, unknown>;
  /** The members they differ in. */
  mixed: ReadonlySet<string>;
  /** One object's own struct: what each member's control is typed by. */
  sample: Record<string, unknown>;
}

/** One struct for several objects' values: each member the objects share,
 *  and the members they differ in. Null when a value is not a struct (or
 *  is missing), so there is nothing to show per member. */
export function mergeMembers(
  values: readonly ShellObjectValue[],
): MergedMembers | null {
  const recs: Record<string, unknown>[] = [];
  for (const v of values) {
    if (
      v.kind !== "value" ||
      !v.value ||
      typeof v.value !== "object" ||
      Array.isArray(v.value)
    )
      return null;
    recs.push(v.value as Record<string, unknown>);
  }
  if (recs.length === 0) return null;
  const value: Record<string, unknown> = {};
  const mixed = new Set<string>();
  const members = new Set(recs.flatMap((r) => Object.keys(r)));
  for (const m of members) {
    const first = recs[0]![m];
    if (recs.every((r) => same(r[m], first))) value[m] = first;
    else mixed.add(m);
  }
  return { value, mixed, sample: recs[0]! };
}

/** Per item of several objects' lists, the same: null unless every value
 *  is a list of the same length. */
export function mergeItemMembers(
  values: readonly ShellObjectValue[],
): Array<MergedMembers | null> | null {
  const lists: unknown[][] = [];
  for (const v of values) {
    if (v.kind !== "value" || !Array.isArray(v.value)) return null;
    lists.push(v.value);
  }
  const length = lists[0]?.length;
  if (length === undefined || lists.some((l) => l.length !== length))
    return null;
  return Array.from({ length }, (_, i) =>
    mergeMembers(lists.map((l) => ({ kind: "value", value: l[i] }))),
  );
}
