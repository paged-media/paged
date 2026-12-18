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

// Where "Move N objects onto path" would put the selection, BEFORE it
// moves anything (Direct Layout 24.08): the path outlined and each
// destination numbered on the page, so a wrong path — the selection order
// decides it — is seen and corrected with Change path before a write.
//
// It reads what the command's own planner reads (the path's measure, each
// object's box and home transform, the page rect when objects are kept on
// the page) and runs the same pure placement, `placeObjectsOnPath`, so
// the numbers are where the objects land. It writes nothing and logs
// nothing: a preview that cannot be made is simply absent.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import {
  orderedIndices,
  placeObjectsOnPath,
  readOnPathObject,
  readOnPathSpine,
  type ObjectsOnPathParams,
  type OnPathObject,
} from "./objects-on-path";
import { repeatPageRect } from "./repeat";

/** The preview, page-local. */
export interface OnPathPreview {
  pageId: string;
  /** The path's flattened run, page-local pt. */
  path: [number, number][];
  closed: boolean;
  /** Numbered destinations (1-based, in placement order); an object that
   *  would stay where it is has none. */
  destinations: { n: number; point: [number, number] }[];
}

/** Where `objects` would land on `pathId` with `params`; null when the
 *  path or every object is unreadable. */
export async function objectsOnPathPreview(
  host: BundleHost,
  pathId: ElementId,
  objects: readonly ElementId[],
  params: ObjectsOnPathParams,
): Promise<OnPathPreview | null> {
  const spine = await readOnPathSpine(host, pathId);
  if (!spine) return null;
  const resolved: OnPathObject[] = [];
  for (const id of objects) {
    if (String(id.id) === String(pathId.id)) continue;
    const read = await readOnPathObject(host, id);
    if (read) resolved.push(read.object);
  }
  if (resolved.length === 0) return null;
  const ordered = orderedIndices(resolved.length, params).map(
    (i) => resolved[i]!,
  );
  const rect = params.fitToArtboard
    ? await repeatPageRect(host, spine.pageId)
    : null;
  const placements = placeObjectsOnPath({
    objects: ordered,
    metric: spine.metric,
    params,
    page: rect ? { ...rect, origin: spine.pageOrigin } : null,
  });
  const [ox, oy] = spine.pageOrigin;
  const local = (p: readonly [number, number]): [number, number] => [
    p[0] - ox,
    p[1] - oy,
  ];
  const destinations: OnPathPreview["destinations"] = [];
  for (const placement of placements) {
    if (placement.matrix === null || placement.point === null) continue;
    destinations.push({
      n: placement.slot + 1,
      point: local(placement.point),
    });
  }
  return {
    pageId: spine.pageId,
    path: spine.metric.stations.map((s) => local(s.point)),
    closed: spine.metric.closed,
    destinations,
  };
}
