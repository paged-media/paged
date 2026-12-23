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

// PAINT THE EDGES of a Live Paint group (engine ADR 1508, draw ADR 378). An
// edge is the part of a path between two places where paths meet. Painting
// one puts an open stroked path over the members, linked to the group; the
// path under it keeps its own stroke. Taking the paint off removes that path.

import type { BundleHost } from "@paged-media/plugin-api";

import { nearestEdge } from "../handlers/planar-regions";
import { oneStep } from "../step-host";
import {
  emitLivePaint,
  livePaintArrangement,
  livePaintDeleteBatchFor,
  livePaintLinks,
  readLivePaintLibrary,
  resolveLivePaintGroup,
  upsertLivePaintGroup,
  withLivePaintEdges,
  writeLivePaintLibrary,
  type LivePaintRecipe,
} from "./live-paint";
import { edgesAlike } from "./live-paint-succession";

export const PAINT_LIVE_PAINT_EDGE_COMMAND_ID =
  "media.paged.draw.command.paintLivePaintEdge";

/** The stroke an edge gets when nothing names one. */
export const LIVE_PAINT_DEFAULT_STROKE = "Color/Black";
export const LIVE_PAINT_DEFAULT_WEIGHT = 1;

/** How near a page point is to be to name an edge, in pt. */
const NEAR = 6;

/** Paint `edges` of `group` with `stroke` at `weight` pt; `stroke: null`
 *  takes their paint off. ONE batch ⇒ 1 undo step. Answers the edges
 *  changed. */
export async function paintLivePaintEdges(
  host: BundleHost,
  group: LivePaintRecipe,
  edges: readonly string[],
  stroke: string | null,
  weight: number,
  label: string,
): Promise<string[]> {
  host = oneStep(host);
  const links = await livePaintLinks(host, group.id);
  const stale = links.edges.filter((e) => edges.includes(e.ref.edge));
  const others = (group.edges ?? []).filter((e) => !edges.includes(e.edge));
  let painted: string[];
  let records = others;
  if (stroke === null) {
    if (stale.length > 0) {
      const outcome = await host.document.mutate(
        livePaintDeleteBatchFor(stale.map((e) => e.id)),
      );
      if (!outcome.applied) {
        host.log.warn(
          `${label}: rejected by engine: ${JSON.stringify(outcome.error)}`,
        );
        return [];
      }
    }
    painted = (group.edges ?? [])
      .map((e) => e.edge)
      .filter((e) => edges.includes(e));
  } else {
    const arrangement = await livePaintArrangement(host, group, label);
    if (!arrangement) return [];
    const known = new Set(
      arrangement.edges.filter((e) => e.drawn).map((e) => e.id),
    );
    const result = await emitLivePaint(host, {
      group,
      wanted: [],
      edges: edges.map((edge) => ({ edge, stroke, weight })),
      stale: stale.filter((e) => known.has(e.ref.edge)).map((e) => e.id),
      arrangement,
      label,
    });
    painted = result.paintedEdges;
    records = [
      ...(group.edges ?? []).filter((e) => !painted.includes(e.edge)),
      ...painted.map((edge) => ({
        edge,
        stroke,
        weight,
        of: edgesAlike(arrangement.edges, edge),
      })),
    ];
  }
  if (painted.length === 0) return [];
  const library = await readLivePaintLibrary(host);
  await writeLivePaintLibrary(
    host,
    upsertLivePaintGroup(library, withLivePaintEdges(group, records)),
  );
  return painted;
}

/** PAINT EDGE(S): the named ones, or the one nearest a page point. */
export async function applyPaintLivePaintEdge(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    edge?: unknown;
    edges?: unknown;
    x?: unknown;
    y?: unknown;
    stroke?: unknown;
    weight?: unknown;
  },
): Promise<string[]> {
  host = oneStep(host);
  const label = PAINT_LIVE_PAINT_EDGE_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(
      `${label}: no Live Paint group resolved from the payload or the ` +
        "selection — make one first",
    );
    return [];
  }
  let ids: string[] = [];
  if (Array.isArray(payload?.edges)) {
    ids = payload.edges.filter((e): e is string => typeof e === "string");
  } else if (typeof payload?.edge === "string") {
    ids = [payload.edge];
  } else if (typeof payload?.x === "number" && typeof payload?.y === "number") {
    const read = await livePaintArrangement(host, group, label);
    const at = nearestEdge(read?.edges ?? [], [payload.x, payload.y], NEAR);
    if (at) ids = [at.id];
  }
  if (ids.length === 0) {
    host.log.debug(`${label}: no edge named or near — no-op`);
    return [];
  }
  const stroke =
    payload?.stroke === null
      ? null
      : typeof payload?.stroke === "string" && payload.stroke.length > 0
        ? payload.stroke
        : LIVE_PAINT_DEFAULT_STROKE;
  const weight =
    typeof payload?.weight === "number" && payload.weight > 0
      ? payload.weight
      : LIVE_PAINT_DEFAULT_WEIGHT;
  return paintLivePaintEdges(host, group, ids, stroke, weight, label);
}
