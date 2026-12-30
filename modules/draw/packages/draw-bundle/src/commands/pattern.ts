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

// PATTERNS: a field of tiles made of artwork, made and made again by the engine
// (engine ADR 1551), and saved as a swatch any fill or stroke can take.

import type {
  BundleHost,
  Disposable,
  ElementId,
  RecipeInfo,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { hostHere } from "../open-document";
import { draw, refused, sayRefused } from "./drawing";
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

const M = defineMessages("draw.pattern", {
  make: "Pattern: Bake a re-editable tile field from selection (artwork — NOT a pattern swatch)",
  edit: "Pattern: Re-plan the field (layout, tile size, spacing, overlap, copies, dimming)",
  selectTiles: "Pattern: Select the field's tiles",
  deleteTiles: "Pattern: Delete the tiles (un-bake; the sources are kept)",
  release: "Pattern: Release the field (keep the artwork, drop the recipe)",
  swatchAction: "save the pattern swatch",
  saveSwatch:
    "Pattern: Save the field as a pattern swatch (a fill or stroke any object can take)",
});

export const PATTERN_COMMAND_CATEGORY = "Pattern";

export const MAKE_PATTERN_COMMAND_ID =
  "media.paged.draw.command.makePatternFromSelection";
export const EDIT_PATTERN_COMMAND_ID =
  "media.paged.draw.command.editPatternField";
export const SELECT_PATTERN_TILES_COMMAND_ID =
  "media.paged.draw.command.selectPatternTiles";
export const DELETE_PATTERN_TILES_COMMAND_ID =
  "media.paged.draw.command.deletePatternTiles";
export const RELEASE_PATTERN_COMMAND_ID =
  "media.paged.draw.command.releasePatternField";

export const SAVE_PATTERN_SWATCH_COMMAND_ID =
  "media.paged.draw.command.savePatternSwatch";

export const PATTERN_COMMAND_IDS = [
  MAKE_PATTERN_COMMAND_ID,
  EDIT_PATTERN_COMMAND_ID,
  SELECT_PATTERN_TILES_COMMAND_ID,
  DELETE_PATTERN_TILES_COMMAND_ID,
  RELEASE_PATTERN_COMMAND_ID,
  SAVE_PATTERN_SWATCH_COMMAND_ID,
];

/** Tiles of the first pattern format, which kept no settings and no name. */
export const PATTERN_LEGACY_FIELD = "";

export type PatternLayout = "grid" | "brick" | "hex";

export interface PatternOverlapOrder {
  horizontal: "leftInFront" | "rightInFront";
  vertical: "topInFront" | "bottomInFront";
}

export interface PatternParams {
  layout: PatternLayout;
  /** Tile size in pt `[w, h]`, BEFORE spacing. `null` = the selection
   *  bounds, which is what v0 always used. */
  tile: [number, number] | null;
  /** Gutter in pt `[x, y]`. NEGATIVE values are a real overlap. */
  spacing: [number, number];
  columns: number;
  rows: number;
  /** Odd-row shift as a fraction of the horizontal step (brick + hex). */
  offset: number;
  /** Copy dimming, 0–100 % — written as `frameOpacity` on every COPY. */
  dim: number;
  overlap: PatternOverlapOrder;
  /** Drop tiles that would not land fully inside the page (RFI C-23). */
  fitToArtboard: boolean;
}

export const PATTERN_DEFAULTS: PatternParams = {
  layout: "grid",
  tile: null,
  spacing: [6, 6],
  columns: 3,
  rows: 3,
  offset: 0.5,
  dim: 100,
  overlap: { horizontal: "rightInFront", vertical: "bottomInFront" },
  fitToArtboard: true,
};

/** A pattern's settings, all of them. */
export const patternParams = (r: RecipeInfo): PatternParams =>
  ({ ...PATTERN_DEFAULTS, ...r.pattern }) as PatternParams;

/** Lay the selection out as tiles. Answers the copies. */
export async function applyMakePattern(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = [...host.selection.get()];
  const p = payloadOf(payload);
  const settings = asked(p, PATTERN_DEFAULTS).set;
  const args = { items, settings, name: nameIn(p) };
  const made = await buildRecipe(
    host,
    MAKE_PATTERN_COMMAND_ID,
    "pattern",
    { op: "makePattern", args },
    { items },
  );
  return made?.made ?? [];
}

/** Lay the tiles again, from the artwork as it is now. */
export async function applyEditPattern(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const p = payloadOf(payload);
  const label = EDIT_PATTERN_COMMAND_ID;
  const made = await updateRecipeOf(
    host,
    label,
    "pattern",
    p.patternId,
    p,
    PATTERN_DEFAULTS,
  );
  return made?.made ?? [];
}

export function applySelectPatternTiles(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  const p = payloadOf(payload);
  const label = SELECT_PATTERN_TILES_COMMAND_ID;
  return selectOf(host, label, "pattern", p.patternId, (r) =>
    p.includeSources === true ? [...r.sources, ...r.made] : r.made,
  );
}

/** Take the copies away. Answers how many there were. */
export async function applyDeletePatternTiles(
  host: BundleHost,
  payload?: unknown,
): Promise<number> {
  const id = payloadOf(payload).patternId;
  const label = DELETE_PATTERN_TILES_COMMAND_ID;
  const was = await releaseOf(host, label, "pattern", id, false);
  return was?.made.length ?? 0;
}

/** Keep the copies as artwork of their own. */
export async function applyReleasePattern(
  host: BundleHost,
  payload?: unknown,
): Promise<boolean> {
  const id = payloadOf(payload).patternId;
  const label = RELEASE_PATTERN_COMMAND_ID;
  return (await releaseOf(host, label, "pattern", id, true)) !== null;
}

const patternSwatches = async (host: BundleHost): Promise<string[]> =>
  (await host.document.collection("swatches"))
    .map((s) => (s as { selfId: string }).selfId)
    .filter((id) => id.startsWith("Pattern/"));

/** Save a pattern as a swatch; `exit` then takes the copies away. Answers the
 *  swatch, or null and says why. */
export async function applySavePatternSwatch(
  host: BundleHost,
  payload?: unknown,
): Promise<string | null> {
  host = hostHere(host);
  const label = SAVE_PATTERN_SWATCH_COMMAND_ID;
  const p = payloadOf(payload);
  const recipe = await recipeFor(host, "pattern", p.patternId);
  if (!recipe) {
    refused(host, label, "make a pattern first");
    return null;
  }
  const settings = asked(p, PATTERN_DEFAULTS).set;
  const release = p.exit === true;
  const before = await patternSwatches(host);
  const args = { recipe: recipe.id, settings, name: nameIn(p), release };
  const done = await draw(host, { op: "savePatternSwatch", args });
  if (!done.done) {
    sayRefused(host, label, t(M.swatchAction), done.why);
    return null;
  }
  if (release) await host.selection.set(recipe.sources);
  const made = (await patternSwatches(host)).find((id) => !before.includes(id));
  return made ?? recipe.swatch ?? null;
}

/** Payloads: make `{ name?, …settings }`, edit `{ patternId?, name?,
 *  …settings }`, select `{ patternId?, includeSources? }`, delete tiles and
 *  release `{ patternId? }`, save `{ patternId?, name?, exit?, …settings }`. */
export const contributePatternCommands = (host: BundleHost): Disposable =>
  recipeCommands(host, PATTERN_COMMAND_CATEGORY, [
    [MAKE_PATTERN_COMMAND_ID, M.make, (p) => applyMakePattern(host, p)],
    [EDIT_PATTERN_COMMAND_ID, M.edit, (p) => applyEditPattern(host, p)],
    [
      SELECT_PATTERN_TILES_COMMAND_ID,
      M.selectTiles,
      (p) => applySelectPatternTiles(host, p),
    ],
    [
      DELETE_PATTERN_TILES_COMMAND_ID,
      M.deleteTiles,
      (p) => applyDeletePatternTiles(host, p),
    ],
    [
      RELEASE_PATTERN_COMMAND_ID,
      M.release,
      (p) => applyReleasePattern(host, p),
    ],
    [
      SAVE_PATTERN_SWATCH_COMMAND_ID,
      M.saveSwatch,
      (p) => applySavePatternSwatch(host, p),
      true,
    ],
  ]);
