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

// GAPS of a Live Paint group (draw ADR 378). The gap size is a setting of the
// group: a gap no wider than it counts as closed while the paths stay as
// they are. Closing a gap changes the open path for good: its two ends are
// joined, or its loose ends move onto the paths they stop short of.

import type { BundleHost, ElementId, Mutation } from "@paged-media/plugin-api";
import { inverseApplyAffine } from "@paged-media/vector-geometry";

import { oneStep } from "../step-host";
import type { PageGap } from "../handlers/planar-regions";
import { closePathMutationFor, pathPointSetMutationFor } from "./join-average";
import {
  livePaintArrangement,
  livePaintInputs,
  readLivePaintLibrary,
  resolveLivePaintGroup,
  upsertLivePaintGroup,
  writeLivePaintLibrary,
  type LivePaintArrangement,
} from "./live-paint";
import { gapClosure } from "./live-paint-closure";

export const SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID =
  "media.paged.draw.command.setLivePaintGapSize";
export const CLOSE_LIVE_PAINT_GAP_COMMAND_ID =
  "media.paged.draw.command.closeLivePaintGap";

/** SET GAP SIZE: how wide a gap may be, in pt, and still count as closed;
 *  0 for none. The paint changes with the next fill or update. */
export async function applySetLivePaintGapSize(
  host: BundleHost,
  payload?: { groupId?: unknown; size?: unknown },
): Promise<boolean> {
  host = oneStep(host);
  const label = SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  const size = payload?.size;
  if (!group || typeof size !== "number" || !(size >= 0)) {
    host.log.warn(`${label}: needs a group and a size of 0 pt or more — no-op`);
    return false;
  }
  if (size === (group.gapSize ?? 0)) return true;
  const { gapSize: _, ...rest } = group;
  const library = await readLivePaintLibrary(host);
  return writeLivePaintLibrary(
    host,
    upsertLivePaintGroup(library, size > 0 ? { ...rest, gapSize: size } : rest),
  );
}

/** The ops that close `gap` for good. A gap named by hand is closed at any
 *  width: at what its loose ends nearly reach, else end to end. */
async function closeOps(
  host: BundleHost,
  member: ElementId,
  gap: PageGap,
  arrangement: LivePaintArrangement,
  size: number,
): Promise<Mutation[]> {
  const how = gapClosure(gap, arrangement.edges, size) ?? { kind: "join" };
  if (how.kind === "join") return [closePathMutationFor(member, gap.subpath)];
  const table = await host.document.pathAnchors(member).catch(() => null);
  if (!table) return [];
  const starts = table.subpathStarts.length > 0 ? table.subpathStarts : [0];
  const first = starts[gap.subpath] ?? 0;
  const last = (starts[gap.subpath + 1] ?? table.anchors.length) - 1;
  const ops: Mutation[] = [];
  for (const [index, to] of [
    [last, how.from],
    [first, how.to],
  ] as const) {
    const at =
      to && inverseApplyAffine(table.itemTransform ?? null, to[0], to[1]);
    if (at) ops.push(pathPointSetMutationFor(member, index, [at[0], at[1]]));
  }
  return ops;
}

/** CLOSE GAP: repair the named gap in its path, or every gap the group's
 *  gap size bridges. ONE batch ⇒ 1 undo step. Answers the gaps closed. */
export async function applyCloseLivePaintGap(
  host: BundleHost,
  payload?: { groupId?: unknown; gap?: unknown },
): Promise<string[]> {
  host = oneStep(host);
  const label = CLOSE_LIVE_PAINT_GAP_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(`${label}: no Live Paint group resolved — no-op`);
    return [];
  }
  const arrangement = await livePaintArrangement(host, group, label);
  if (!arrangement) return [];
  const { gaps, bridged } = arrangement;
  const wanted =
    typeof payload?.gap === "string"
      ? [...gaps, ...bridged].filter((g) => g.id === payload.gap)
      : bridged;
  const members = livePaintInputs(group);
  const ops: Mutation[] = [];
  const closed: string[] = [];
  for (const gap of wanted) {
    const member = members[gap.input];
    if (!member) continue;
    const some = await closeOps(
      host,
      member,
      gap,
      arrangement,
      group.gapSize ?? 0,
    );
    if (some.length === 0) continue;
    ops.push(...some);
    closed.push(gap.id);
  }
  if (ops.length === 0) {
    host.log.debug(`${label}: no gap to close — no-op`);
    return [];
  }
  const outcome = await host.document.mutate({ op: "batch", args: { ops } });
  if (!outcome.applied) {
    host.log.warn(
      `${label}: rejected by engine: ${JSON.stringify(outcome.error)}`,
    );
    return [];
  }
  return closed;
}
