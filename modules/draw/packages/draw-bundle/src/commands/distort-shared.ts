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

// What the distortion tools and Type on a Path read to draw their previews:
// a path in the space of its page. What they write is the engine's (engine
// ADR 1556).

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  rectToPath,
  type Affine,
  type AnchorTable,
} from "@paged-media/vector-geometry";

import { leafIdsOf } from "../link-index";
import {
  anchorsToPage,
  EDITABLE_PATH_KINDS,
  readEditablePath,
  tableOfRead,
} from "./path-rewrite";

/** A path a tool previews on. */
export interface DistortTarget {
  id: ElementId;
  pageId: string;
  /** In page space. */
  page: AnchorTable;
}

const through = (table: AnchorTable, m: Affine | null): AnchorTable => ({
  ...table,
  anchors: anchorsToPage(table.anchors, m),
});

/** A rectangle drawn as a box has no path to read: its box is its outline. */
async function boxRectangle(
  host: BundleHost,
  id: ElementId,
): Promise<DistortTarget | null> {
  if (id.kind !== "rectangle") return null;
  const [g] = await host.document.elementGeometry([id]).catch(() => []);
  if (!g?.pageId || !g.bounds) return null;
  const [top, left, bottom, right] = g.bounds;
  const table = rectToPath(left, top, right - left, bottom - top);
  if (table.anchors.length === 0) return null;
  const matrix = (g.itemTransform ?? null) as Affine | null;
  return { id, pageId: g.pageId, page: through(table, matrix) };
}

/** The paths of `ids`; an item that is none is left out. */
export async function readDistortTargets(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<DistortTarget[]> {
  const out: DistortTarget[] = [];
  for (const id of ids) {
    const read = await readEditablePath(host, id);
    if (!read) {
      const box = await boxRectangle(host, id);
      if (box) out.push(box);
      continue;
    }
    const { table, matrix } = tableOfRead(read);
    out.push({ id, pageId: read.pageId ?? "", page: through(table, matrix) });
  }
  return out;
}

/** The selected paths. */
export const selectedPaths = (host: BundleHost): ElementId[] =>
  host.selection.get().filter((i) => EDITABLE_PATH_KINDS.has(i.kind));

/** The selected paths on `pageId`; with nothing selected every path of the
 *  page, for that is what a Liquify brush bends then. */
export async function distortTargetsOn(
  host: BundleHost,
  pageId: string,
): Promise<DistortTarget[]> {
  let ids = selectedPaths(host);
  if (ids.length === 0) {
    const roots = await host.document.tree().catch(() => []);
    ids = leafIdsOf(roots).filter((i) => EDITABLE_PATH_KINDS.has(i.kind));
  }
  const read = await readDistortTargets(host, ids);
  return read.filter((t) => t.pageId === pageId);
}

export type Pt = [number, number];

export const payloadOf = (p: unknown): Record<string, unknown> =>
  p && typeof p === "object" ? (p as Record<string, unknown>) : {};

export const pointOf = (v: unknown): Pt | null =>
  Array.isArray(v) &&
  v.length === 2 &&
  typeof v[0] === "number" &&
  typeof v[1] === "number" &&
  Number.isFinite(v[0]) &&
  Number.isFinite(v[1])
    ? [v[0], v[1]]
    : null;

export const pointsOf = (v: unknown): Pt[] =>
  Array.isArray(v) ? v.map(pointOf).filter((p): p is Pt => p !== null) : [];

export const numberOr = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
