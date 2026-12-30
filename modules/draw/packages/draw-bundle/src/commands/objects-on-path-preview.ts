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

// Where "Move N objects onto path" would put the selection, before it moves
// anything: the path, and a number where each object would lie. The places are
// the engine's, asked what `putObjectsOnPath` would draw (engine ADR 1551).

import type {
  BundleHost,
  ElementId,
  PathAnchorTriple,
} from "@paged-media/plugin-api";
import { applyAffine } from "@paged-media/vector-geometry";

import { plannedOutlines } from "./drawing";
import { putOnPath, type ObjectsOnPathParams } from "./objects-on-path";

/** The preview, page-local. */
export interface OnPathPreview {
  pageId: string;
  path: PathAnchorTriple[];
  closed: boolean;
  /** Numbered from 1, in the order of the places on the path; an object that
   *  would stay where it is has none. */
  destinations: { n: number; point: [number, number] }[];
}

type Triple = Pick<PathAnchorTriple, "anchor" | "left" | "right">;

const middleOf = (anchors: readonly Triple[]): [number, number] => {
  const points = anchors.flatMap((a) => [a.anchor, a.left, a.right]);
  const mid = (axis: 0 | 1) => {
    const all = points.map((p) => p[axis]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  return [mid(0), mid(1)];
};

/** Where `objects` would land on `pathId` with `params`; null when there is no
 *  path to read. */
export async function objectsOnPathPreview(
  host: BundleHost,
  pathId: ElementId,
  objects: readonly ElementId[],
  params: ObjectsOnPathParams,
): Promise<OnPathPreview | null> {
  const read = await host.document.pathAnchors(pathId);
  if (!read?.pageId || read.anchors.length === 0) return null;
  const put = putOnPath(objects, pathId, { ...params });
  const planned = await plannedOutlines(host, put, read.pageId);
  const lands = new Map<string, Triple[]>();
  for (const { item, anchors } of planned) {
    const key = item ? `${item.kind}:${String(item.id)}` : "";
    lands.set(key, [...(lands.get(key) ?? []), ...anchors]);
  }
  const m = read.itemTransform ?? ([1, 0, 0, 1, 0, 0] as const);
  const onPage = ([x, y]: readonly [number, number]) =>
    applyAffine(m, x, y) as [number, number];
  return {
    pageId: read.pageId,
    path: read.anchors.slice(0, read.subpathStarts[1]).map((a) => ({
      anchor: onPage(a.anchor),
      left: onPage(a.left),
      right: onPage(a.right),
    })),
    closed: read.subpathOpen?.[0] !== true,
    destinations: [...lands.values()].map((anchors, i) => ({
      n: i + 1,
      point: middleOf(anchors),
    })),
  };
}
