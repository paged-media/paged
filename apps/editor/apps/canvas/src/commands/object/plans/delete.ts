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

// Delete's plan: the one batch that removes a selection (facts 5, 6 and 13).

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import {
  type PageItemId,
  type TreePlace,
  elementKey,
  isPageItem,
  treePlaces,
} from "./tree";

/** What `deletePlan` hands the runner. */
export type DeletePlan =
  | {
      ok: true;
      /** The wire ops, in order. Empty when the selection holds no page
       *  item — an honest no-op. */
      ops: Mutation[];
      /** Every LEAF that will be gone (group members included). */
      removed: PageItemId[];
    }
  | { ok: false; reason: string };

/**
 * Turn a selection into the ONE batch that deletes it.
 *
 *  · A LEAF is a `deleteFrame` (the op takes the bare id).
 *  · A GROUP is a `dissolveGroup` for itself and for every group nested
 *    inside it, OUTERMOST FIRST, then a `deleteFrame` per leaf. Order
 *    matters only in that every dissolve precedes the deletes: a group
 *    whose leaves all go while it still stands is left behind empty
 *    (fact 6).
 *  · A selected item INSIDE a selected group is covered by the group
 *    and emits nothing of its own (the engine would refuse the second
 *    delete of an id that is already gone).
 *  · A selected item inside a group that is NOT selected is deleted
 *    on its own (fact 6) — a nested group as a whole — and the group
 *    keeps its other members. A group left with NO members is
 *    dissolved in the same batch, outermost first, ahead of everything
 *    else, so nothing empty stays behind and one undo restores it.
 *
 * An id the tree does not carry still gets its op — a stale leaf is
 * the engine's to refuse, in its own words, and a pasted-into child is
 * absent from the tree by design and refused with the reason
 * ("release it before removing").
 *
 *  · A FRAME goes with its pasted-in content (fact 13). `clipContent`
 *    maps a container's key to the nested items it holds, when a caller
 *    wants them spelled out; each is released and
 *    removed BEFORE the container, deepest first, so the engine never
 *    sees a delete of a nested item and one undo re-nests every one of
 *    them. Without the map the container is deleted alone, and the
 *    engine (0.65+) takes its content with it; up to 0.64 it popped the
 *    content back out (engine-findings §12).
 */
export function deletePlan(
  selection: readonly ElementId[],
  roots: readonly SceneTreeNode[],
  clipContent: ReadonlyMap<string, readonly PageItemId[]> = new Map(),
): DeletePlan {
  const places = treePlaces(roots);
  const targets: PageItemId[] = [];
  const seen = new Set<string>();
  for (const id of selection) {
    if (!isPageItem(id)) continue;
    const key = elementKey(id);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(id);
  }

  const dissolves: Mutation[] = [];
  const deletes: Mutation[] = [];
  const removed: PageItemId[] = [];
  const unnested = new Set<string>();
  /** Groups that hold a deleted member but are not themselves selected. */
  const ancestors = new Map<string, ElementId>();

  /** Release + remove everything clipped inside `container`, deepest
   *  first. Guarded, so an index that lists an item twice (or a cycle
   *  no engine would allow) cannot emit a second delete. */
  const removeContent = (container: PageItemId) => {
    for (const child of clipContent.get(elementKey(container)) ?? []) {
      const key = elementKey(child);
      if (unnested.has(key)) continue;
      unnested.add(key);
      removeContent(child);
      deletes.push({ op: "releaseFrom", args: { childId: child } });
      deletes.push({ op: "deleteFrame", args: { frameId: child.id } });
      removed.push(child);
    }
  };

  const collect = (node: SceneTreeNode) => {
    const id = node.id;
    if (!id || !isPageItem(id)) return;
    if (id.kind === "group") {
      dissolves.push({ op: "dissolveGroup", args: { groupId: id.id } });
      for (const child of node.children ?? []) collect(child);
    } else {
      removeContent(id);
      removed.push(id);
      deletes.push({ op: "deleteFrame", args: { frameId: id.id } });
    }
  };

  for (const id of targets) {
    const place = places.get(elementKey(id));
    if (!place) {
      // Not in the tree: let the engine answer for it.
      if (id.kind === "group") {
        dissolves.push({ op: "dissolveGroup", args: { groupId: id.id } });
      } else {
        removed.push(id);
        deletes.push({ op: "deleteFrame", args: { frameId: id.id } });
      }
      continue;
    }
    if (place.groups.some((g) => seen.has(elementKey(g)))) continue; // covered.
    // A member of a group that is NOT selected goes on its own (fact 6):
    // the engine takes it out and keeps the rest of the group.
    for (const g of place.groups) ancestors.set(elementKey(g), g);
    collect(place.node);
  }

  // A group whose every member is going is dissolved in the same batch,
  // so no empty `group:<id>` is left behind and one undo brings it back
  // (fact 5). Checked innermost first, so a group emptied only because
  // its last child was an emptied group goes too; dissolved outermost
  // first, ahead of every other op, like a selected group.
  const gone = new Set(removed.map(elementKey));
  for (const op of dissolves) {
    if (op.op === "dissolveGroup") gone.add(`group:${op.args.groupId}`);
  }
  const emptied: { id: PageItemId; depth: number }[] = [];
  const byDepth = [...ancestors.values()]
    .map((id) => ({ id, place: places.get(elementKey(id)) }))
    .filter((a): a is { id: ElementId; place: TreePlace } => !!a.place)
    .sort((a, b) => b.place.groups.length - a.place.groups.length);
  for (const { id, place } of byDepth) {
    const children = place.node.children ?? [];
    const allGone =
      children.length > 0 &&
      children.every((c) => !!c.id && gone.has(elementKey(c.id)));
    if (allGone && isPageItem(id)) {
      gone.add(elementKey(id));
      emptied.push({ id, depth: place.groups.length });
    }
  }
  const emptiedOps: Mutation[] = emptied
    .sort((a, b) => a.depth - b.depth)
    .map(({ id }) => ({ op: "dissolveGroup", args: { groupId: id.id } }));

  return { ok: true, ops: [...emptiedOps, ...dissolves, ...deletes], removed };
}
