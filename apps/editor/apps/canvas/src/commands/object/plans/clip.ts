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

// What a clip holds, read off the scene tree (facts 10, 11 and 13). The
// engine makes and releases one (`makeClippingMask`, `releaseClippingMask`).

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import { type PageItemId, elementKey, isPageItem, treePlaces } from "./tree";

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
