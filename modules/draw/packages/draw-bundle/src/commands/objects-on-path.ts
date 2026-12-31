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

// OBJECTS ON A PATH: objects moved onto a path by the engine, which remembers
// where each stood (engine ADR 1551). Nothing is copied.

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
  RecipeInfo,
} from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { refused } from "./drawing";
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
  type Payload,
} from "./recipes";
import { SYMBOL_REGISTRATIONS, type SymbolRegistration } from "./symbols";

const M = defineMessages("draw.objectsOnPath", {
  make: "Objects on Path: Make (the LAST selected item is the path — your objects MOVE onto it, nothing is copied)",
  update:
    "Objects on Path: Update (re-distribute — spacing, count, offset, align, pivot, order)",
  select: "Objects on Path: Select the objects",
  expand:
    "Objects on Path: Expand (stop tracking, leave the objects on the path)",
  release:
    "Objects on Path: Release (put every object back exactly where it was)",
});

export const OBJECTS_ON_PATH_COMMAND_CATEGORY = "Objects on Path";

export const MAKE_OBJECTS_ON_PATH_COMMAND_ID =
  "media.paged.draw.command.makeObjectsOnPath";
export const UPDATE_OBJECTS_ON_PATH_COMMAND_ID =
  "media.paged.draw.command.updateObjectsOnPath";
export const SELECT_OBJECTS_ON_PATH_COMMAND_ID =
  "media.paged.draw.command.selectObjectsOnPath";
export const EXPAND_OBJECTS_ON_PATH_COMMAND_ID =
  "media.paged.draw.command.expandObjectsOnPath";
export const RELEASE_OBJECTS_ON_PATH_COMMAND_ID =
  "media.paged.draw.command.releaseObjectsOnPath";

export const OBJECTS_ON_PATH_COMMAND_IDS = [
  MAKE_OBJECTS_ON_PATH_COMMAND_ID,
  UPDATE_OBJECTS_ON_PATH_COMMAND_ID,
  SELECT_OBJECTS_ON_PATH_COMMAND_ID,
  EXPAND_OBJECTS_ON_PATH_COMMAND_ID,
  RELEASE_OBJECTS_ON_PATH_COMMAND_ID,
];

export type OnPathDistribute = "count" | "spacing";

export const ON_PATH_DISTRIBUTIONS: readonly OnPathDistribute[] = [
  "count",
  "spacing",
];

/** Which point of an object lies on the path. */
export type OnPathPivot = SymbolRegistration;

export const ON_PATH_PIVOTS = SYMBOL_REGISTRATIONS;

export interface ObjectsOnPathParams {
  distribute: OnPathDistribute;
  /** `spacing` mode: the arc-length gap between consecutive objects. */
  spacingPt: number;
  /** Slide every object along the path — the catalog's "move along
   *  path", as a parameter. */
  startOffsetPt: number;
  /** Turn each object to follow the path's direction at its slot. */
  alignToPath: boolean;
  /** Which point of the object lands on the slot (and what
   *  `alignToPath` rotates about). */
  pivot: OnPathPivot;
  /** Walk the association order backwards. */
  reverseOrder: boolean;
  /** An explicit permutation of the association order, or null. Entries
   *  that are not valid indices are ignored; missing ones are appended
   *  in their original order, so a partial permutation is usable. */
  order: number[] | null;
  /** Refuse to move an object off the page (see the module header — this
   *  one is load-bearing). */
  fitToArtboard: boolean;
}

export const OBJECTS_ON_PATH_DEFAULTS: ObjectsOnPathParams = {
  distribute: "count",
  spacingPt: 48,
  startOffsetPt: 0,
  alignToPath: true,
  pivot: "center",
  reverseOrder: false,
  order: null,
  fitToArtboard: true,
};

/** The settings of objects on a path, all of them. */
export const onPathParams = (r: RecipeInfo): ObjectsOnPathParams =>
  ({ ...OBJECTS_ON_PATH_DEFAULTS, ...r.onPath }) as ObjectsOnPathParams;

/** What puts `selection` without `path` on `path`. */
export function putOnPath(
  selection: readonly ElementId[],
  path: ElementId,
  payload: Payload,
): Mutation {
  const items = selection.filter((id) => String(id.id) !== String(path.id));
  const settings = asked(payload, OBJECTS_ON_PATH_DEFAULTS).set;
  const args = { items, path, settings, name: nameIn(payload) };
  return { op: "putObjectsOnPath", args };
}

/** Put the selection on a path: the payload's `pathId`, else the last item
 *  selected. Answers the objects. */
export async function applyMakeObjectsOnPath(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = MAKE_OBJECTS_ON_PATH_COMMAND_ID;
  const p = payloadOf(payload);
  const selection = host.selection.get();
  const path = (p.pathId as ElementId | undefined) ?? selection.at(-1);
  const items = selection.filter((id) => String(id.id) !== String(path?.id));
  if (!path || items.length === 0) {
    const why = "invalidValue: targets: name the objects, and the path last";
    refused(host, label, why);
    return [];
  }
  const put = putOnPath(selection, path, p);
  const made = await buildRecipe(host, label, "objectsOnPath", put, { items });
  return made?.sources ?? [];
}

/** Lay the objects along the path again. Answers them. */
export async function applyUpdateObjectsOnPath(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const p = payloadOf(payload);
  const label = UPDATE_OBJECTS_ON_PATH_COMMAND_ID;
  const made = await updateRecipeOf(
    host,
    label,
    "objectsOnPath",
    p.onPathId,
    p,
    OBJECTS_ON_PATH_DEFAULTS,
  );
  return made?.sources ?? [];
}

/** Select the objects, or `which`: `path` or `all`. */
export function applySelectObjectsOnPath(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  const p = payloadOf(payload);
  const label = SELECT_OBJECTS_ON_PATH_COMMAND_ID;
  return selectOf(host, label, "objectsOnPath", p.onPathId, (r) => {
    const path = r.aside ? [r.aside] : [];
    if (p.which === "path") return path;
    return p.which === "all" ? [...r.sources, ...path] : r.sources;
  });
}

/** Leave the objects where they are on the path. */
export async function applyExpandObjectsOnPath(
  host: BundleHost,
  payload?: unknown,
): Promise<boolean> {
  const id = payloadOf(payload).onPathId;
  const label = EXPAND_OBJECTS_ON_PATH_COMMAND_ID;
  return (await releaseOf(host, label, "objectsOnPath", id, true)) !== null;
}

/** Put the objects back where they stood. Answers how many there are. */
export async function applyReleaseObjectsOnPath(
  host: BundleHost,
  payload?: unknown,
): Promise<number> {
  const id = payloadOf(payload).onPathId;
  const label = RELEASE_OBJECTS_ON_PATH_COMMAND_ID;
  const was = await releaseOf(host, label, "objectsOnPath", id, false);
  return was?.sources.length ?? 0;
}

/** Payloads: make `{ name?, pathId?, …settings }`, update `{ onPathId?, name?,
 *  …settings }`, select `{ onPathId?, which? }`, expand and release
 *  `{ onPathId? }`. */
export const contributeObjectsOnPathCommands = (host: BundleHost): Disposable =>
  recipeCommands(host, OBJECTS_ON_PATH_COMMAND_CATEGORY, [
    [
      MAKE_OBJECTS_ON_PATH_COMMAND_ID,
      M.make,
      (p) => applyMakeObjectsOnPath(host, p),
    ],
    [
      UPDATE_OBJECTS_ON_PATH_COMMAND_ID,
      M.update,
      (p) => applyUpdateObjectsOnPath(host, p),
    ],
    [
      SELECT_OBJECTS_ON_PATH_COMMAND_ID,
      M.select,
      (p) => applySelectObjectsOnPath(host, p),
    ],
    [
      EXPAND_OBJECTS_ON_PATH_COMMAND_ID,
      M.expand,
      (p) => applyExpandObjectsOnPath(host, p),
    ],
    [
      RELEASE_OBJECTS_ON_PATH_COMMAND_ID,
      M.release,
      (p) => applyReleaseObjectsOnPath(host, p),
    ],
  ]);
