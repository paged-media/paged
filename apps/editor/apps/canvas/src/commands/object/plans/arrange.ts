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

// Arrange's plan: the apply order that keeps a selection's relative
// stacking (facts 1 to 3, `./index.ts`).

import type { ElementId } from "@paged-media/client";
import type { ArrangeTarget } from "../ids";
import { type ZSlot, elementKey } from "./tree";

/**
 * Order a multi-selection so its RELATIVE stacking order survives the
 * move — Illustrator's rule, and the only reason this is not a plain
 * `forEach`.
 *
 * Two independent parts:
 *
 *  · APPLY SEQUENCE. Each op is read-modify-write against the list as
 *    the previous op left it, so the order the ops go out in decides
 *    the result. Bring to front and Send backward walk BACK-TO-FRONT;
 *    Send to back and Bring forward walk FRONT-TO-BACK. Reverse either
 *    and the selection comes out mirrored: with `[A,B,C]` all selected,
 *    Bring to front applied front-to-back lands `[C,B,A]`.
 *
 *  · BLOCKING, for the two single-step verbs only. The run of selected
 *    items already sitting AT the destination end of its sibling list
 *    cannot step further — the only thing beyond it is another selected
 *    item, and swapping those two would reverse them. `[A,B,C]` with
 *    `{A,B}` selected must stay `[A,B,C]` under Send backward, not
 *    become `[B,A,C]`. Front and Back need no blocking: everything
 *    lands at the extreme, and a no-op reorder applies cleanly (the
 *    engine logs an inverse for it, as InDesign does).
 *
 * Ids the scene tree does not carry (a stale selection) keep their
 * selection order at the end of the plan and are never blocked — a
 * partial answer still runs, and the engine gives the honest refusal
 * for an id it cannot resolve.
 */
export function arrangePlan(
  selection: readonly ElementId[],
  slots: Map<string, ZSlot>,
  target: ArrangeTarget,
): ElementId[] {
  const selectedKeys = new Set(selection.map(elementKey));

  // Blocked = the maximal run of selected items occupying the far end
  // of a sibling list, in the direction of travel.
  const blocked = new Set<string>();
  if (target === "forward" || target === "backward") {
    const buckets = new Map<string, Array<{ key: string; index: number }>>();
    for (const [key, slot] of slots) {
      const list = buckets.get(slot.bucket) ?? [];
      list.push({ key, index: slot.siblingIndex });
      buckets.set(slot.bucket, list);
    }
    for (const list of buckets.values()) {
      list.sort((a, b) => a.index - b.index);
      const ordered = target === "forward" ? [...list].reverse() : list;
      for (const entry of ordered) {
        if (!selectedKeys.has(entry.key)) break;
        blocked.add(entry.key);
      }
    }
  }

  const ascending = target === "front" || target === "backward";
  return selection
    .map((id, i) => ({
      id,
      i,
      key: elementKey(id),
      slot: slots.get(elementKey(id)),
    }))
    .filter((e) => !blocked.has(e.key))
    .sort((a, b) => {
      // Unknown ids sort last whichever way we walk.
      if (!a.slot || !b.slot) {
        if (a.slot) return -1;
        if (b.slot) return 1;
        return a.i - b.i;
      }
      const delta = ascending
        ? a.slot.rank - b.slot.rank
        : b.slot.rank - a.slot.rank;
      return delta !== 0 ? delta : a.i - b.i;
    })
    .map((e) => e.id);
}
