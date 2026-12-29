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

// The selection's footprint while a gesture moves it (editor ADR 1260), so
// X, Y, W and H run with the object.

import { useState } from "react";
import type { ElementGeometryItem } from "@paged-media/client";
import { useLiveItems, useSelection } from "@paged-media/shell";

import { isPageItem } from "../../commands/object";
import {
  composedBox,
  unionBox,
  type Footprint,
  type PageBox,
} from "./page-box";

const pageBoxes = (items: readonly ElementGeometryItem[]): PageBox | null =>
  unionBox(items.map((g) => composedBox(g.bounds, g.itemTransform)));

/** `box` carried by the map that takes `from` to `to` on each axis. */
export function carriedBox(box: PageBox, from: PageBox, to: PageBox): PageBox {
  const axis = (v: number, a: number, b: number, c: number, d: number) =>
    b - a < 1e-6 ? v - a + c : c + ((v - a) * (d - c)) / (b - a);
  return {
    top: axis(box.top, from.top, from.bottom, to.top, to.bottom),
    left: axis(box.left, from.left, from.right, to.left, to.right),
    bottom: axis(box.bottom, from.top, from.bottom, to.top, to.bottom),
    right: axis(box.right, from.left, from.right, to.left, to.right),
  };
}

/**
 * The footprint of a selection whose committed one is `rest` (read off
 * `restItems`) and whose items are now at `live`. Page items answer for
 * themselves. A group's footprint is its members' boxes, which a live
 * answer does not list: it goes along with the group's own box.
 */
export function liveFootprint(
  rest: Footprint,
  restItems: readonly ElementGeometryItem[],
  live: readonly ElementGeometryItem[],
): Footprint {
  const to = pageBoxes(live);
  if (!live.some((g) => g.id.kind === "group")) {
    const only = live.length === 1 ? live[0]! : null;
    return {
      box: to,
      leaf:
        only && isPageItem(only.id)
          ? {
              id: only.id,
              bounds: only.bounds,
              transform: only.itemTransform ?? null,
            }
          : null,
    };
  }
  const from = pageBoxes(restItems);
  if (!rest.box || !from || !to) return rest;
  return { box: carriedBox(rest.box, from, to), leaf: null };
}

/** `committed`, or where the running gesture has the selection. What the
 *  gesture left is shown until a read replaces `committed`, so the numbers
 *  never go back for a frame. */
export function useLiveFootprint(
  committed: Footprint,
  selectionKey: string,
): Footprint {
  const { elementGeometry } = useSelection();
  const live = useLiveItems();
  const [held, setHeld] = useState<{
    live: readonly ElementGeometryItem[];
    shown: Footprint;
    committed: Footprint;
    selectionKey: string;
  } | null>(null);
  if (live && committed.box) {
    if (held?.live === live) return held.shown;
    const shown = liveFootprint(committed, elementGeometry, live);
    setHeld({ live, shown, committed, selectionKey });
    return shown;
  }
  if (!held) return committed;
  if (held.committed === committed && held.selectionKey === selectionKey)
    return held.shown;
  setHeld(null);
  return committed;
}
