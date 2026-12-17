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

// The scene-tree reads every object plan shares: element keys, stacking
// slots, group parentage and the page items.

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "../messages";

/** Key an element id the way the scene tree's leaves key (the
 *  pathfinder panel's convention — `id` is a string for every page
 *  item; story/table addresses never carry a stacking position). */
export function elementKey(id: ElementId): string {
  return `${id.kind}:${String((id as { id: unknown }).id)}`;
}

/** One node's place in the engine's stacking model, read off the
 *  scene tree. */
export interface ZSlot {
  /** The sibling list the node belongs to. `reorderElement` moves it
   *  only WITHIN this list. */
  bucket: string;
  /** Index inside that list — 0 = BACKMOST, matching the engine
   *  (`ZOrderTarget::Back => 0`, `Front => last`). */
  siblingIndex: number;
  /** Position in the whole-document paint walk. Orders the APPLY
   *  sequence across buckets; monotonic within any one bucket. */
  rank: number;
}

/** Derive every addressable node's sibling list + slot from the scene
 *  tree.
 *
 *  The bucket is the nearest ID-BEARING ancestor — a group (its
 *  `members`) or a container frame (its nested children). Spread and
 *  Page rows carry no `ElementId`, and the engine's top-level list is
 *  the SPREAD's `frames_in_order`, not the page's: two pages of one
 *  spread share one stacking list, so they deliberately share one
 *  bucket here even though the tree nests them separately. */
export function zSlots(roots: readonly SceneTreeNode[]): Map<string, ZSlot> {
  const out = new Map<string, ZSlot>();
  const counters = new Map<string, number>();
  let rank = 0;
  const walk = (nodes: readonly SceneTreeNode[], bucket: string) => {
    for (const node of nodes) {
      let childBucket = bucket;
      if (node.id) {
        const key = elementKey(node.id);
        const siblingIndex = counters.get(bucket) ?? 0;
        counters.set(bucket, siblingIndex + 1);
        out.set(key, { bucket, siblingIndex, rank: rank++ });
        childBucket = key;
      }
      if (node.children) walk(node.children, childBucket);
    }
  };
  roots.forEach((root, i) => walk([root], `spread:${i}`));
  return out;
}

/** The nearest GROUP ancestor of `target` in the scene tree, or null
 *  when the element is not inside a group (or is not in the tree).
 *
 *  PARENTAGE DOOR: `document.tree()` is the only CLICK-FREE parentage
 *  read. `hitTest`'s `groupChain` carries ancestry too but needs a
 *  pointer event, and `elementProperties` exposes no parent member.
 *  The cost is a whole-tree read per invocation — fine at a menu
 *  verb's cadence; a targeted `parentOf(id)` door is the RFI candidate
 *  if it ever bites. */
export function parentGroupOf(
  roots: readonly SceneTreeNode[],
  target: ElementId,
): ElementId | null {
  if (typeof target.id !== "string") return null;
  const targetId = target.id;
  let found: ElementId | null = null;
  const walk = (
    nodes: readonly SceneTreeNode[],
    groups: ElementId[],
  ): boolean => {
    for (const node of nodes) {
      const id = node.id ?? null;
      if (id && typeof id.id === "string" && id.id === targetId) {
        found = groups.length > 0 ? groups[groups.length - 1] : null;
        return true;
      }
      const children = node.children ?? [];
      if (children.length > 0) {
        const nextGroups = id && id.kind === "group" ? [...groups, id] : groups;
        if (walk(children, nextGroups)) return true;
      }
    }
    return false;
  };
  walk(roots, []);
  return found;
}

/** A group node's DIRECT selectable children — the members Ungroup
 *  re-selects after the dissolve. A facade-only read on purpose: the
 *  wire's `requestGroupLeaves` flattens to LEAVES, which would lose a
 *  nested sub-group. */
export function groupMembersOf(
  roots: readonly SceneTreeNode[],
  groupId: string,
): ElementId[] {
  const stack: SceneTreeNode[] = [...roots];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.id && node.id.kind === "group" && node.id.id === groupId) {
      return (node.children ?? [])
        .map((c) => c.id)
        .filter((id): id is ElementId => id != null);
    }
    if (node.children) stack.push(...node.children);
  }
  return [];
}

/** A page item — the six kinds that sit on a spread and that delete
 *  and nudge act on. A story range, a table and a table cell are
 *  CONTENT addresses; they have no place on the page to remove or move. */
export type PageItemId = Extract<ElementId, { id: string }>;

const PAGE_ITEM_KINDS: ReadonlySet<string> = new Set([
  "textFrame",
  "rectangle",
  "oval",
  "polygon",
  "graphicLine",
  "group",
]);

export function isPageItem(id: ElementId): id is PageItemId {
  return PAGE_ITEM_KINDS.has(id.kind) && typeof id.id === "string";
}

const KIND_WORDS: Record<string, string> = {
  textFrame: M.kindTextFrame,
  rectangle: M.kindRectangle,
  oval: M.kindOval,
  polygon: M.kindPolygon,
  graphicLine: M.kindGraphicLine,
  group: M.kindGroup,
};

/** How a diagnostic names an element: the word a user would use, and
 *  the id the Layers panel shows. */
export function describeElement(id: ElementId): string {
  const word = KIND_WORDS[id.kind];
  return `${word ? t(word) : id.kind} ${String((id as { id: unknown }).id)}`;
}

/** One id-bearing node's place in the group structure. */
export interface TreePlace {
  node: SceneTreeNode;
  /** The groups enclosing it, OUTERMOST FIRST. Empty at the top level. */
  groups: ElementId[];
}

/** Index every id-bearing node of the scene tree by `elementKey`, with
 *  the chain of groups around it. One walk serves delete and nudge. */
export function treePlaces(
  roots: readonly SceneTreeNode[],
): Map<string, TreePlace> {
  const out = new Map<string, TreePlace>();
  const walk = (nodes: readonly SceneTreeNode[], groups: ElementId[]) => {
    for (const node of nodes) {
      const id = node.id ?? null;
      if (id) out.set(elementKey(id), { node, groups });
      if (node.children) {
        walk(
          node.children,
          id && id.kind === "group" ? [...groups, id] : groups,
        );
      }
    }
  };
  walk(roots, []);
  return out;
}
