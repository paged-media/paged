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

// Release clipping mask's batch for pasted-in content (fact 12).

import type { Mutation, SceneTreeNode } from "@paged-media/client";
import { type PageItemId, elementKey, treePlaces, zSlots } from "./tree";

/** One frame and the pasted-in content Release pops out of it. */
export interface ClipRelease {
  container: PageItemId;
  content: readonly PageItemId[];
}

/**
 * The batch that releases clipping masks (fact 12): every `releaseFrom`
 * first, then a `reorderElement { index }` per released item that puts
 * it directly beneath its frame — or beneath the outermost group holding
 * the frame — in the order it held inside.
 *
 * The indices are computed by REPLAYING the batch against the spread's
 * list as the engine will hold it at each step: a release appends, an
 * index reorder is remove-then-insert. That replay is the engine's own
 * rule (the Node tier's `applyReorder` model), so an out-of-range index
 * would be the engine's refusal, never a silent clamp.
 */
export function releasePlan(
  releases: readonly ClipRelease[],
  roots: readonly SceneTreeNode[],
): Mutation[] {
  const places = treePlaces(roots);
  const slots = zSlots(roots);
  const lists = new Map<string, string[]>();
  for (const [key, slot] of slots) {
    const list = lists.get(slot.bucket) ?? [];
    list[slot.siblingIndex] = key;
    lists.set(slot.bucket, list);
  }

  const releaseOps: Mutation[] = [];
  const reorderOps: Mutation[] = [];
  const anchored: Array<{ anchor: string; bucket: string; child: PageItemId }> =
    [];
  for (const { container, content } of releases) {
    const place = places.get(elementKey(container));
    const anchorId = place?.groups[0] ?? container;
    const anchorSlot = slots.get(elementKey(anchorId));
    for (const child of content) {
      releaseOps.push({ op: "releaseFrom", args: { childId: child } });
      if (anchorSlot) {
        lists.get(anchorSlot.bucket)!.push(elementKey(child));
        anchored.push({
          anchor: elementKey(anchorId),
          bucket: anchorSlot.bucket,
          child,
        });
      }
    }
  }
  for (const { anchor, bucket, child } of anchored) {
    const list = lists.get(bucket)!;
    list.splice(list.indexOf(elementKey(child)), 1);
    const index = list.indexOf(anchor);
    list.splice(index, 0, elementKey(child));
    reorderOps.push({
      op: "reorderElement",
      args: { elementId: child, to: { index } },
    });
  }
  return [...releaseOps, ...reorderOps];
}
