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

// The shapes a colour of the selection paints (Direct Layout 24.11): when
// a mapping row of the Recolor panel takes focus, the panel outlines the
// shapes whose fill or stroke uses that swatch, so a reduction that
// merges two colours shows where. A read on request; nothing is written.

import type {
  BundleHost,
  ElementId,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { transformBounds } from "@paged-media/vector-geometry";

import type { PaintSlot } from "./recolor";

/** The elements whose slots use `ref`, each once. */
export function elementsUsing(
  slots: readonly PaintSlot[],
  ref: string,
): ElementId[] {
  const seen = new Set<string>();
  const out: ElementId[] = [];
  for (const slot of slots) {
    if (slot.ref !== ref) continue;
    const key = `${slot.element.kind}:${String(slot.element.id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(slot.element);
  }
  return out;
}

/** Outlines of `ids` on their pages, as overlay shapes. */
export async function affectedOutlines(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<ToolPreviewShape[]> {
  if (ids.length === 0) return [];
  const items = await host.document.elementGeometry([...ids]).catch(() => []);
  const shapes: ToolPreviewShape[] = [];
  for (const item of items) {
    if (!item.pageId) continue;
    const [top, left, bottom, right] = item.itemTransform
      ? transformBounds(item.bounds, item.itemTransform)
      : item.bounds;
    shapes.push({
      pageId: item.pageId,
      points: [
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
      ],
      close: true,
    });
  }
  return shapes;
}
