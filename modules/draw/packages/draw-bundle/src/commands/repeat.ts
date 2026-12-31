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

// REPEATS: copies of artwork round a circle, in a grid or as a mirror image,
// made and made again by the engine (engine ADR 1551).

import type {
  BundleHost,
  Disposable,
  ElementId,
  RecipeInfo,
} from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { hostHere } from "../open-document";
import {
  asked,
  buildRecipe,
  nameIn,
  payloadOf,
  recipeCommands,
  releaseOf,
  selectOf,
  updateRecipeOf,
} from "./recipes";

const M = defineMessages("draw.repeat", {
  radial:
    "Repeat: Radial from selection (instances around a ring — rebuilt when the original changes, or by Update)",
  grid: "Repeat: Grid from selection (rows × columns, spacing, flip — rebuilt when the original changes, or by Update)",
  mirror:
    "Repeat: Mirror from selection (one reflection across an axis — rebuilt when the original changes, or by Update)",
  update:
    "Repeat: Update (new parameters + the sources' CURRENT geometry; the instances get new ids)",
  select: "Repeat: Select the instances",
  expand: "Repeat: Expand (keep every instance as ordinary artwork)",
  release: "Repeat: Release (remove the instances, keep the source)",
});

export const REPEAT_COMMAND_CATEGORY = "Repeat";

export const MAKE_RADIAL_REPEAT_COMMAND_ID =
  "media.paged.draw.command.makeRadialRepeat";
export const MAKE_GRID_REPEAT_COMMAND_ID =
  "media.paged.draw.command.makeGridRepeat";
export const MAKE_MIRROR_REPEAT_COMMAND_ID =
  "media.paged.draw.command.makeMirrorRepeat";
export const UPDATE_REPEAT_COMMAND_ID = "media.paged.draw.command.updateRepeat";
export const SELECT_REPEAT_INSTANCES_COMMAND_ID =
  "media.paged.draw.command.selectRepeatInstances";
export const EXPAND_REPEAT_COMMAND_ID = "media.paged.draw.command.expandRepeat";
export const RELEASE_REPEAT_COMMAND_ID =
  "media.paged.draw.command.releaseRepeat";

/** The contributed command ids, in registration order. */
export const REPEAT_COMMAND_IDS = [
  MAKE_RADIAL_REPEAT_COMMAND_ID,
  MAKE_GRID_REPEAT_COMMAND_ID,
  MAKE_MIRROR_REPEAT_COMMAND_ID,
  UPDATE_REPEAT_COMMAND_ID,
  SELECT_REPEAT_INSTANCES_COMMAND_ID,
  EXPAND_REPEAT_COMMAND_ID,
  RELEASE_REPEAT_COMMAND_ID,
];

export type RepeatKind = "radial" | "grid" | "mirror";

export const REPEAT_KINDS: readonly RepeatKind[] = ["radial", "grid", "mirror"];

export interface RepeatParams {
  kind: RepeatKind;
  // ---- radial
  /** Instances INCLUDING the source, Illustrator's count. */
  count: number;
  radiusPt: number;
  /** Where the source sits on the ring, degrees (y-down, so -90 is the
   *  TOP of the ring). */
  startDeg: number;
  /** The arc the instances span; 360 closes the ring. */
  sweepDeg: number;
  /** Turn each instance to follow the arc. */
  rotateInstances: boolean;
  // ---- grid
  columns: number;
  rows: number;
  /** Gutter in pt `[x, y]`. NEGATIVE values are a real overlap (the
   *  pattern-v1 convention). */
  spacing: [number, number];
  flipColumns: boolean;
  flipRows: boolean;
  // ---- mirror
  /** Axis direction in degrees; 90 = a vertical axis (left↔right). */
  angleDeg: number;
  /** How far off the source centre the axis sits, along its normal.
   *  `null` = half the source's extent, which puts the axis on the
   *  source's edge. */
  offsetPt: number | null;
  // ---- shared
  /** Nest the instances in a clip frame (module header). */
  clip: boolean;
  /** The clip frame's rect `[top, left, bottom, right]`; `null` = the
   *  PAGE rect ("clip to artboard"). */
  clipRect: [number, number, number, number] | null;
  /** Drop instances that would not land fully inside the page (C-23). */
  fitToArtboard: boolean;
}

export const REPEAT_DEFAULTS: RepeatParams = {
  kind: "radial",
  count: 6,
  radiusPt: 120,
  startDeg: -90,
  sweepDeg: 360,
  rotateInstances: true,
  columns: 3,
  rows: 3,
  spacing: [12, 12],
  flipColumns: false,
  flipRows: false,
  angleDeg: 90,
  offsetPt: null,
  clip: false,
  clipRect: null,
  fitToArtboard: true,
};

/** A repeat's settings, all of them. */
export const repeatParams = (r: RecipeInfo): RepeatParams =>
  ({ ...REPEAT_DEFAULTS, ...r.repeat }) as RepeatParams;

const MAKE_IDS: Record<RepeatKind, string> = {
  radial: MAKE_RADIAL_REPEAT_COMMAND_ID,
  grid: MAKE_GRID_REPEAT_COMMAND_ID,
  mirror: MAKE_MIRROR_REPEAT_COMMAND_ID,
};

/** Repeat the selection. Answers the copies. */
export async function applyMakeRepeat(
  host: BundleHost,
  kind: RepeatKind,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = [...host.selection.get()];
  const label = MAKE_IDS[kind];
  const p = payloadOf(payload);
  const settings = { ...asked(p, REPEAT_DEFAULTS).set, kind };
  const args = { items, settings, name: nameIn(p) };
  const made = await buildRecipe(
    host,
    label,
    "repeat",
    { op: "makeRepeat", args },
    { items },
  );
  return made?.made ?? [];
}

/** Make the copies again, from the artwork as it is now. */
export async function applyUpdateRepeat(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const p = payloadOf(payload);
  const label = UPDATE_REPEAT_COMMAND_ID;
  const made = await updateRecipeOf(
    host,
    label,
    "repeat",
    p.repeatId,
    p,
    REPEAT_DEFAULTS,
  );
  return made?.made ?? [];
}

export function applySelectRepeatInstances(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  const p = payloadOf(payload);
  const label = SELECT_REPEAT_INSTANCES_COMMAND_ID;
  return selectOf(host, label, "repeat", p.repeatId, (r) =>
    p.includeSources === true ? [...r.sources, ...r.made] : r.made,
  );
}

/** Keep the copies as artwork of their own. */
export async function applyExpandRepeat(
  host: BundleHost,
  payload?: unknown,
): Promise<boolean> {
  const id = payloadOf(payload).repeatId;
  const label = EXPAND_REPEAT_COMMAND_ID;
  return (await releaseOf(host, label, "repeat", id, true)) !== null;
}

/** Take the copies away. Answers how many there were. */
export async function applyReleaseRepeat(
  host: BundleHost,
  payload?: unknown,
): Promise<number> {
  const id = payloadOf(payload).repeatId;
  const label = RELEASE_REPEAT_COMMAND_ID;
  const was = await releaseOf(host, label, "repeat", id, false);
  return was?.made.length ?? 0;
}

/** Payloads: make `{ name?, …settings }`, update `{ repeatId?, name?,
 *  …settings }`, select `{ repeatId?, includeSources? }`, expand and release
 *  `{ repeatId? }`. */
export const contributeRepeatCommands = (host: BundleHost): Disposable =>
  recipeCommands(host, REPEAT_COMMAND_CATEGORY, [
    [
      MAKE_RADIAL_REPEAT_COMMAND_ID,
      M.radial,
      (p) => applyMakeRepeat(host, "radial", p),
    ],
    [
      MAKE_GRID_REPEAT_COMMAND_ID,
      M.grid,
      (p) => applyMakeRepeat(host, "grid", p),
    ],
    [
      MAKE_MIRROR_REPEAT_COMMAND_ID,
      M.mirror,
      (p) => applyMakeRepeat(host, "mirror", p),
    ],
    [UPDATE_REPEAT_COMMAND_ID, M.update, (p) => applyUpdateRepeat(host, p)],
    [
      SELECT_REPEAT_INSTANCES_COMMAND_ID,
      M.select,
      (p) => applySelectRepeatInstances(host, p),
    ],
    [EXPAND_REPEAT_COMMAND_ID, M.expand, (p) => applyExpandRepeat(host, p)],
    [RELEASE_REPEAT_COMMAND_ID, M.release, (p) => applyReleaseRepeat(host, p)],
  ]);
