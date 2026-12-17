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

// The clipping mask's plan and what a clip holds (facts 10, 11 and 13).

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "../messages";
import {
  type PageItemId,
  describeElement,
  elementKey,
  isPageItem,
  treePlaces,
  zSlots,
} from "./tree";

/** The three kinds the engine clips BY (fact 10). */
const CLIP_PATH_KINDS: ReadonlySet<string> = new Set([
  "rectangle",
  "oval",
  "polygon",
]);

/** Can this page item be a clipping path? */
export function canClipBy(id: ElementId): id is PageItemId {
  return isPageItem(id) && CLIP_PATH_KINDS.has(id.kind);
}

/** The ids of a tree node's direct children. */
function childIds(node: SceneTreeNode): PageItemId[] {
  return (node.children ?? [])
    .map((c) => c.id)
    .filter((id): id is PageItemId => id != null && isPageItem(id));
}

/** What a frame holds pasted in (fact 11): its tree row's children. A
 *  group's row lists members, not pasted-in content, so it holds none. */
export function pastedInContentOf(
  roots: readonly SceneTreeNode[],
  container: PageItemId,
): PageItemId[] {
  if (!canClipBy(container)) return [];
  const place = treePlaces(roots).get(elementKey(container));
  return place ? childIds(place.node) : [];
}

/** A clip group a selected id names (fact 10): the group itself when it
 *  clips, else the innermost clip group around it. */
export function clipGroupFor(
  roots: readonly SceneTreeNode[],
  id: ElementId,
): PageItemId | null {
  const places = treePlaces(roots);
  const place = places.get(elementKey(id));
  if (!place) return null;
  if (place.node.clip === true && isPageItem(id)) return id;
  for (const g of [...place.groups].reverse()) {
    if (places.get(elementKey(g))?.node.clip === true && isPageItem(g)) {
      return g;
    }
  }
  return null;
}

/** A clip group's content: its members but the top-most one, which is
 *  the clipping path (fact 10). */
export function clipGroupContent(
  roots: readonly SceneTreeNode[],
  group: PageItemId,
): { path: PageItemId | null; content: PageItemId[] } {
  const place = treePlaces(roots).get(elementKey(group));
  const members = place ? childIds(place.node) : [];
  return { path: members.at(-1) ?? null, content: members.slice(0, -1) };
}

/** What `clipPlan` hands the runner. */
export type ClipPlan =
  | {
      ok: true;
      /** The ONE op: `createGroup { clip: true }` over the selection. */
      ops: Mutation[];
      /** The topmost selected object — the clipping path. */
      clip: PageItemId;
      /** The rest, back to front. */
      content: PageItemId[];
    }
  | { ok: false; reason: string };

/**
 * Turn a selection into the op that makes a clipping mask of it (fact
 * 10): one clip group of the selection, whose topmost member clips.
 *
 * TOPMOST is the renderer's order: layer first (`layerZ`, higher paints
 * later — absent means one layer), then the paint walk of the scene
 * tree (`zSlots` rank). The engine orders a group's members by stacking
 * order itself; the plan names them back to front all the same.
 *
 * Every refusal here is one the engine would make anyway, said in words
 * a user can act on and BEFORE the wire.
 */
export function clipPlan(
  selection: readonly ElementId[],
  roots: readonly SceneTreeNode[],
  options: {
    layerZ?: ReadonlyMap<string, number>;
  } = {},
): ClipPlan {
  const targets: PageItemId[] = [];
  const seen = new Set<string>();
  for (const id of selection) {
    if (!isPageItem(id)) continue;
    const key = elementKey(id);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(id);
  }
  if (targets.length < 2) {
    return {
      ok: false,
      reason: t(M.clipNeedsTwo),
    };
  }

  const places = treePlaces(roots);
  const slots = zSlots(roots);
  for (const id of targets) {
    if (!places.has(elementKey(id)) || !slots.has(elementKey(id))) {
      return {
        ok: false,
        reason: t(M.clipNotFree, { item: describeElement(id) }),
      };
    }
  }
  const layerOf = (id: PageItemId) => options.layerZ?.get(elementKey(id)) ?? 0;
  const ordered = [...targets].sort((a, b) => {
    const byLayer = layerOf(a) - layerOf(b);
    if (byLayer !== 0) return byLayer;
    return slots.get(elementKey(a))!.rank - slots.get(elementKey(b))!.rank;
  });
  const clip = ordered[ordered.length - 1];
  const content = ordered.slice(0, -1);

  if (!canClipBy(clip)) {
    return {
      ok: false,
      reason: t(M.clipTopmost, { item: describeElement(clip) }),
    };
  }
  for (const item of ordered) {
    const parent = places.get(elementKey(item))!.groups.at(-1);
    if (parent) {
      return {
        ok: false,
        reason: t(M.clipGrouped, {
          item: describeElement(item),
          group: describeElement(parent),
        }),
      };
    }
  }

  const ops: Mutation[] = [
    { op: "createGroup", args: { memberIds: ordered, clip: true } },
  ];
  return { ok: true, ops, clip, content };
}

/** Every clipping-path-kind leaf inside `groups`, at any depth. */
export function clipPathsInside(
  groups: readonly PageItemId[],
  roots: readonly SceneTreeNode[] | null,
): PageItemId[] {
  if (!roots || groups.length === 0) return [];
  const places = treePlaces(roots);
  const out: PageItemId[] = [];
  const walk = (node: SceneTreeNode) => {
    for (const child of node.children ?? []) {
      if (child.id && canClipBy(child.id)) out.push(child.id);
      walk(child);
    }
  };
  for (const group of groups) {
    const place = places.get(elementKey(group));
    if (place) walk(place.node);
  }
  return out;
}

/** Everything pasted into `containers`, at any depth (a frame can
 *  itself be content, inside a frame or inside a pasted-in group), each
 *  item once, read off the tree (fact 11). A pasted-in group is listed,
 *  not its members: it moves whole. */
export function clippedContent(
  roots: readonly SceneTreeNode[],
  containers: readonly PageItemId[],
): PageItemId[] {
  const out: PageItemId[] = [];
  const seen = new Set<string>();
  const visit = (container: PageItemId) => {
    for (const child of pastedInContentOf(roots, container)) {
      const key = elementKey(child);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(child);
      if (child.kind === "group") {
        clipPathsInside([child], roots).forEach(visit);
      } else {
        visit(child);
      }
    }
  };
  containers.forEach(visit);
  return out;
}
