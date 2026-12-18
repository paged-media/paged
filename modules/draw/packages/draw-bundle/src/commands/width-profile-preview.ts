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

// The PREVIEW of a width profile on a path (Direct Layout 24.13): the
// outline the profile would give the path's stroke, as overlay polylines,
// computed from the path's anchors, its stroke weight and the profile's
// points — the same outline the Width tool draws while it drags. Reads
// only; nothing is written until the Brushes panel applies.

import type {
  BundleHost,
  ElementId,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import {
  applyAffine,
  widthOutlinePolyline,
  type AnchorTriple,
} from "@paged-media/vector-geometry";

import { readStroke, widthPointsOf } from "./brushes";

/** The outline `profile` gives `id`'s stroke, one closed polyline per
 *  contour, in page space; empty when the path cannot be read. */
export async function widthProfilePreview(
  host: BundleHost,
  id: ElementId,
  profile: string,
): Promise<ToolPreviewShape[]> {
  const table = await host.document.pathAnchors(id).catch(() => null);
  if (!table || !table.pageId || table.anchors.length < 2) return [];
  const { weight } = await readStroke(host, id);
  const points = widthPointsOf({ profile });
  const matrix = table.itemTransform ?? null;
  const starts =
    table.subpathStarts.length > 0 ? [...table.subpathStarts] : [0];
  const shapes: ToolPreviewShape[] = [];
  starts.forEach((start, i) => {
    const anchors = table.anchors.slice(
      start,
      starts[i + 1] ?? table.anchors.length,
    ) as AnchorTriple[];
    const closed = table.subpathOpen?.[i] !== true;
    const line = widthOutlinePolyline(
      anchors,
      closed,
      weight,
      points.length > 0
        ? points
        : [
            [0, 1],
            [1, 1],
          ],
    );
    if (line.length < 2) return;
    shapes.push({
      pageId: table.pageId!,
      points: line.map(
        (p) =>
          (matrix ? applyAffine(matrix, p[0], p[1]) : p) as [number, number],
      ),
      close: true,
    });
  });
  return shapes;
}
