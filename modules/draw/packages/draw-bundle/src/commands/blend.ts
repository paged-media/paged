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

// BLENDS: the steps between two shapes, or two groups of shapes, made and made
// again by the engine (engine ADR 1551).

import type {
  BundleHost,
  Disposable,
  ElementId,
  RecipeInfo,
} from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import { hostHere } from "../open-document";
import { refused } from "./drawing";
import { supportsPathOps } from "./path-ops";
import {
  asked,
  buildRecipe,
  nameIn,
  payloadOf,
  recipeCommands,
  recipeFor,
  releaseOf,
  selectOf,
  updateRecipeOf,
} from "./recipes";

const M = defineMessages("draw.blend", {
  make: "Blend: Make from the two selected objects (smooth color / steps / distance — rebuilt when a key changes, or by Update)",
  update:
    "Blend: Update (new options + the keys' CURRENT geometry; the intermediates get new ids)",
  replaceSpine:
    "Blend: Replace spine with the selected path (it keeps its own paint and stays outside the blend's group)",
  reverseSpine: "Blend: Reverse spine (the intermediates travel the other way)",
  reverseFrontToBack:
    "Blend: Reverse front to back (paint order only — nothing moves)",
  selectKeys: "Blend: Select the key objects (edit them; the blend follows)",
  expand: "Blend: Expand (keep every intermediate as ordinary artwork)",
  release: "Blend: Release (remove the intermediates, keep the key objects)",
});

export const BLEND_COMMAND_CATEGORY = "Blend";

export const BLEND_COMMAND_ID = "media.paged.draw.command.blendSelected";
export const UPDATE_BLEND_COMMAND_ID = "media.paged.draw.command.updateBlend";
export const REPLACE_BLEND_SPINE_COMMAND_ID =
  "media.paged.draw.command.replaceBlendSpine";
export const REVERSE_BLEND_SPINE_COMMAND_ID =
  "media.paged.draw.command.reverseBlendSpine";
export const REVERSE_BLEND_ORDER_COMMAND_ID =
  "media.paged.draw.command.reverseBlendFrontToBack";
export const SELECT_BLEND_OBJECTS_COMMAND_ID =
  "media.paged.draw.command.selectBlendObjects";
export const EXPAND_BLEND_COMMAND_ID = "media.paged.draw.command.expandBlend";
export const RELEASE_BLEND_COMMAND_ID = "media.paged.draw.command.releaseBlend";

export const BLEND_COMMAND_IDS = [
  BLEND_COMMAND_ID,
  UPDATE_BLEND_COMMAND_ID,
  REPLACE_BLEND_SPINE_COMMAND_ID,
  REVERSE_BLEND_SPINE_COMMAND_ID,
  REVERSE_BLEND_ORDER_COMMAND_ID,
  SELECT_BLEND_OBJECTS_COMMAND_ID,
  EXPAND_BLEND_COMMAND_ID,
  RELEASE_BLEND_COMMAND_ID,
];

/** The most steps a blend may ask for. */
export const BLEND_MAX_STEPS = 200;

export type StepSpacing = "smoothColor" | "steps" | "distance";

/** `page`: the steps stand as the shapes do. `path`: they turn with the line
 *  they follow. */
export type StepOrientation = "page" | "path";

/** How the steps gather speed from the first shape to the second. */
export const EASE_KINDS = ["linear", "easeIn", "easeOut", "easeInOut"] as const;
export type EaseKind = (typeof EASE_KINDS)[number];

export const BLEND_SPACINGS: readonly StepSpacing[] = [
  "smoothColor",
  "steps",
  "distance",
];

export const BLEND_ORIENTATIONS: readonly StepOrientation[] = ["page", "path"];

export interface BlendParams {
  spacing: StepSpacing;
  /** `steps` mode: the intermediate count. */
  steps: number;
  /** `distance` mode: the arc-length gap between consecutive objects. */
  distancePt: number;
  orientation: StepOrientation;
  easing: EaseKind;
  /** 0 = no easing at all (the identity, for every kind); 1 = the full
   *  curve. */
  easingStrength: number;
  /** INDEPENDENT COLOUR ACCELERATION: `null` means colour follows the
   *  SHAPE's easing (not independent). Anything else gives colour its
   *  own curve, so a blend can move evenly while its colour accelerates. */
  colorEasing: EaseKind | null;
  colorEasingStrength: number;
  /** Travel the spine from the far end. */
  reverseSpine: boolean;
  /** Emit the intermediates in the other order, i.e. flip paint order. */
  reverseFrontToBack: boolean;
  /** Drop intermediates that would not land fully inside the page
   *  (RFI C-23). Only a REPLACED spine can produce one. */
  fitToArtboard: boolean;
}

export const BLEND_DEFAULTS: BlendParams = {
  spacing: "steps",
  steps: 3,
  distancePt: 24,
  orientation: "page",
  easing: "linear",
  easingStrength: 1,
  colorEasing: null,
  colorEasingStrength: 1,
  reverseSpine: false,
  reverseFrontToBack: false,
  fitToArtboard: true,
};

/** A blend's settings, all of them. */
export const blendParams = (r: RecipeInfo): BlendParams =>
  ({ ...BLEND_DEFAULTS, ...r.blend }) as BlendParams;

/** Blend the two shapes, or the two groups, selected. Answers the steps. */
export async function applyMakeBlend(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = [...host.selection.get()];
  const p = payloadOf(payload);
  const settings = asked(p, BLEND_DEFAULTS).set;
  const args = { items, settings, name: nameIn(p) };
  const made = await buildRecipe(
    host,
    BLEND_COMMAND_ID,
    "blend",
    { op: "makeBlend", args },
    { items },
  );
  return made?.made ?? [];
}

const isElementId = (v: unknown): v is ElementId =>
  typeof (v as { kind?: unknown } | null)?.kind === "string" &&
  typeof (v as { id?: unknown }).id === "string";

/** Make the steps again, from the two ends as they are now. `spineId` is the
 *  path they follow; null is the straight line. */
export async function applyUpdateBlend(
  host: BundleHost,
  payload?: unknown,
  label: string = UPDATE_BLEND_COMMAND_ID,
): Promise<ElementId[]> {
  host = hostHere(host);
  const p = payloadOf(payload);
  const made = await updateRecipeOf(
    host,
    label,
    "blend",
    p.blendId,
    p,
    BLEND_DEFAULTS,
    {
      ...(isElementId(p.spineId) ? { path: p.spineId } : {}),
      ...(p.spineId === null ? { unset: ["path"] } : {}),
    },
  );
  return made?.made ?? [];
}

/** Let the steps follow a path: the payload's `spineId`, else the one selected
 *  that is no part of the blend. Null goes back to the straight line. */
export async function applyReplaceBlendSpine(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = REPLACE_BLEND_SPINE_COMMAND_ID;
  const p = payloadOf(payload);
  if (p.spineId === null || isElementId(p.spineId))
    return applyUpdateBlend(host, p, label);
  const blend = await recipeFor(host, "blend", p.blendId);
  if (!blend) {
    refused(host, label, "make a blend first");
    return [];
  }
  const owned = new Set(
    [...blend.sources, ...blend.made].map((id) => String(id.id)),
  );
  const [path, ...more] = host.selection
    .get()
    .filter((id) => supportsPathOps(id) && !owned.has(String(id.id)));
  if (!path || more.length > 0) {
    host.log.warn(
      `${label}: select one path that is not part of the blend for it to follow`,
    );
    return [];
  }
  return applyUpdateBlend(
    host,
    { ...p, blendId: blend.id, spineId: path },
    label,
  );
}

async function toggle(
  host: BundleHost,
  label: string,
  payload: unknown,
  setting: "reverseSpine" | "reverseFrontToBack",
): Promise<ElementId[]> {
  host = hostHere(host);
  const p = payloadOf(payload);
  const blend = await recipeFor(host, "blend", p.blendId);
  if (!blend) {
    refused(host, label, "make a blend first");
    return [];
  }
  const now = blend.blend?.[setting] ?? false;
  return applyUpdateBlend(
    host,
    { ...p, blendId: blend.id, [setting]: !now },
    label,
  );
}

/** Let the steps go the other way along the line they follow. */
export const applyReverseBlendSpine = (host: BundleHost, payload?: unknown) =>
  toggle(host, REVERSE_BLEND_SPINE_COMMAND_ID, payload, "reverseSpine");

/** Paint the steps in the other order. */
export const applyReverseBlendOrder = (host: BundleHost, payload?: unknown) =>
  toggle(host, REVERSE_BLEND_ORDER_COMMAND_ID, payload, "reverseFrontToBack");

/** Select the two ends, or `which`: `steps`, `spine` or `all`. */
export function applySelectBlendObjects(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  const p = payloadOf(payload);
  const label = SELECT_BLEND_OBJECTS_COMMAND_ID;
  return selectOf(host, label, "blend", p.blendId, (r) => {
    const spine = r.aside ? [r.aside] : [];
    if (p.which === "steps") return r.made;
    if (p.which === "spine") return spine;
    return p.which === "all" ? [...r.sources, ...r.made, ...spine] : r.sources;
  });
}

/** Keep the steps as artwork of their own. */
export async function applyExpandBlend(
  host: BundleHost,
  payload?: unknown,
): Promise<boolean> {
  const id = payloadOf(payload).blendId;
  const label = EXPAND_BLEND_COMMAND_ID;
  return (await releaseOf(host, label, "blend", id, true)) !== null;
}

/** Take the steps away. Answers how many there were. */
export async function applyReleaseBlend(
  host: BundleHost,
  payload?: unknown,
): Promise<number> {
  const id = payloadOf(payload).blendId;
  const label = RELEASE_BLEND_COMMAND_ID;
  const was = await releaseOf(host, label, "blend", id, false);
  return was?.made.length ?? 0;
}

/** Payloads: make `{ name?, …settings }`, update `{ blendId?, name?, spineId?,
 *  …settings }`, replace spine `{ blendId?, spineId? }`, the two reverses
 *  `{ blendId? }`, select `{ blendId?, which? }`, expand and release
 *  `{ blendId? }`. */
export const contributeBlendCommands = (host: BundleHost): Disposable =>
  recipeCommands(host, BLEND_COMMAND_CATEGORY, [
    [BLEND_COMMAND_ID, M.make, (p) => applyMakeBlend(host, p)],
    [UPDATE_BLEND_COMMAND_ID, M.update, (p) => applyUpdateBlend(host, p)],
    [
      REPLACE_BLEND_SPINE_COMMAND_ID,
      M.replaceSpine,
      (p) => applyReplaceBlendSpine(host, p),
    ],
    [
      REVERSE_BLEND_SPINE_COMMAND_ID,
      M.reverseSpine,
      (p) => applyReverseBlendSpine(host, p),
    ],
    [
      REVERSE_BLEND_ORDER_COMMAND_ID,
      M.reverseFrontToBack,
      (p) => applyReverseBlendOrder(host, p),
    ],
    [
      SELECT_BLEND_OBJECTS_COMMAND_ID,
      M.selectKeys,
      (p) => applySelectBlendObjects(host, p),
    ],
    [EXPAND_BLEND_COMMAND_ID, M.expand, (p) => applyExpandBlend(host, p)],
    [RELEASE_BLEND_COMMAND_ID, M.release, (p) => applyReleaseBlend(host, p)],
  ]);
