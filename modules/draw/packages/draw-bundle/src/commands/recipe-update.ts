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

// UPDATE LINKED RECIPES: make the recipes built from a changed source again,
// without the caller having to know which they are.
//
//   updateLinkedRecipes { all: false }   the recipes made FROM what is
//                                        selected (the twin selects its
//                                        `targets` first)
//   updateLinkedRecipes { all: true }    every recipe in the document
//
// It answers the addresses of the recipes it made again. A source is what a
// recipe is made from, the path a blend or objects follow included; a copy, a
// tile or a step is none. A recipe that refuses is left out of the answer;
// when none was made again a caller with a payload (the typed twin, a script)
// gets `failed: <why>`, and a bare run (the menu row, the palette) says why in
// the log.
//
// Where the host can amend an undo step (engine ADR 1004),
// `recipe-auto-update.ts` does the same inside the edit's own step. The
// command stays for a host without it, for a script run that names no step
// and for an update that lost the race to the next edit.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { linkIndex } from "../link-index";
import { addressOf, localIdOf } from "../object-model/shared";
import { defineMessages } from "@paged-media/strings";
import { hostHere, isOnScreen } from "../open-document";
import { applyUpdateBlend } from "./blend";
import { livePaintMemberOf, readLivePaintLibrary } from "./live-paint";
import { applyRegenerateLivePaint } from "./live-paint-update";
import { applyUpdateObjectsOnPath } from "./objects-on-path";
import { applyEditPattern } from "./pattern";
import { recipes, sourcesOf } from "./recipes";
import { applyUpdateRepeat } from "./repeat";

/** The command title, a message key `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.recipeUpdate", {
  command: "Update the recipes built from the selection",
  open: "Open a recipe in its options panel",
});

export const UPDATE_LINKED_RECIPES_COMMAND_ID =
  "media.paged.draw.command.updateLinkedRecipes";
export const RECIPE_UPDATE_COMMAND_CATEGORY = "Object";
/** Direct Layout 24.01: "Open in Repeat options" (and its four twins) on
 *  Draw settings' saved definitions. */
export const OPEN_RECIPE_OPTIONS_COMMAND_ID =
  "media.paged.draw.command.openRecipeOptions";
export const RECIPE_UPDATE_COMMAND_IDS = [
  UPDATE_LINKED_RECIPES_COMMAND_ID,
  OPEN_RECIPE_OPTIONS_COMMAND_ID,
] as const;

/** The five generator recipes, by their object-model kind. */
export const RECIPE_KINDS = [
  "pattern",
  "repeat",
  "blend",
  "objectsOnPath",
  "livePaint",
] as const;
export type RecipeKind = (typeof RECIPE_KINDS)[number];

/** One recipe: its kind and library-local id. */
export interface RecipeRef {
  kind: RecipeKind;
  id: string;
}

const failed = (why: string): never => {
  throw new Error(`failed: ${why}`);
};

const inOrder = (a: RecipeRef, b: RecipeRef): number =>
  RECIPE_KINDS.indexOf(a.kind) - RECIPE_KINDS.indexOf(b.kind);

const same = (a: ElementId, b: ElementId): boolean =>
  a.kind === b.kind && String(a.id) === String(b.id);

/** The inputs of each live paint group. */
export async function livePaintInputs(
  host: BundleHost,
): Promise<Map<string, ElementId[]>> {
  const out = new Map<string, ElementId[]>();
  if ((await readLivePaintLibrary(host)).groups.length === 0) return out;
  for (const { id, envelope } of (await linkIndex(host).snapshot()).linked) {
    const group = livePaintMemberOf(envelope)?.group;
    if (group) out.set(group, [...(out.get(group) ?? []), id]);
  }
  return out;
}

/** The recipes made from the given elements, each once, in
 *  {@link RECIPE_KINDS} order. A group stands for all it holds. */
export async function recipesOfSources(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<RecipeRef[]> {
  if (ids.length === 0) return [];
  const from = (sources: readonly ElementId[]) =>
    ids.some((id) => id.kind === "group" || sources.some((s) => same(s, id)));
  const found: RecipeRef[] = (await recipes(host, ids)).filter((r) =>
    from(sourcesOf(r)),
  );
  for (const [id, inputs] of await livePaintInputs(host))
    if (inputs.some((i) => ids.some((s) => same(s, i))))
      found.push({ kind: "livePaint", id });
  return found.map(({ kind, id }) => ({ kind, id })).sort(inOrder);
}

/** Every recipe the document keeps, in {@link RECIPE_KINDS} order. */
export async function allRecipes(host: BundleHost): Promise<RecipeRef[]> {
  const kept = (await recipes(host)).filter((r) => r.id !== "");
  const { groups } = await readLivePaintLibrary(host);
  const all: RecipeRef[] = [
    ...kept.map(({ kind, id }) => ({ kind, id })),
    ...groups.map((g) => ({ kind: "livePaint" as const, id: g.id })),
  ];
  return all.sort(inOrder);
}

/** Each generator's options panel (the panels' own ids, held to them by
 *  a spec), which resolves its recipe from the selection. */
export const RECIPE_OPTIONS_PANELS: Readonly<Record<RecipeKind, string>> = {
  pattern: "media.paged.draw.panel.pattern",
  repeat: "media.paged.draw.panel.repeat",
  blend: "media.paged.draw.panel.blend",
  objectsOnPath: "media.paged.draw.panel.objectsOnPath",
  livePaint: "media.paged.draw.panel.livePaint",
};

/** The recipe an object-model address names; null when it names none. */
export function recipeOfAddress(address: unknown): RecipeRef | null {
  if (typeof address !== "string") return null;
  for (const kind of RECIPE_KINDS) {
    const id = localIdOf(address, kind);
    if (id !== null) return { kind, id };
  }
  return null;
}

/** The elements a recipe is built from. */
export async function recipeSources(
  host: BundleHost,
  recipe: RecipeRef,
): Promise<ElementId[]> {
  if (recipe.kind === "livePaint")
    return (await livePaintInputs(host)).get(recipe.id) ?? [];
  const all = await recipes(host);
  const found = all.find((r) => r.kind === recipe.kind && r.id === recipe.id);
  return found ? sourcesOf(found) : [];
}

/** Select a recipe's source artwork and open its options panel: the panel
 *  resolves its recipe from that selection, so it opens on the same
 *  definition with the settings saved so far (Direct Layout 24.01).
 *  Answers the sources selected. */
export async function applyOpenRecipeOptions(
  host: BundleHost,
  payload: unknown,
): Promise<ElementId[]> {
  const here = hostHere(host);
  const recipe = recipeOfAddress(
    payload && typeof payload === "object"
      ? (payload as { recipe?: unknown }).recipe
      : null,
  );
  if (!recipe)
    failed(
      "the payload names no pattern, repeat, blend, objects on a path or live paint",
    );
  const sources = await recipeSources(here, recipe!);
  if (sources.length > 0) await here.selection.set(sources);
  // The panel is about the document on screen.
  if (isOnScreen(here) && host.supports("shell.openPanel@1"))
    host.shell.openPanel(RECIPE_OPTIONS_PANELS[recipe!.kind]);
  return sources;
}

/** Run one recipe's own update. Answers whether it rebuilt anything. */
export async function updateRecipe(
  host: BundleHost,
  recipe: RecipeRef,
): Promise<boolean> {
  host = hostHere(host);
  switch (recipe.kind) {
    case "pattern":
      return (
        (await applyEditPattern(host, { patternId: recipe.id })).length > 0
      );
    case "repeat":
      return (
        (await applyUpdateRepeat(host, { repeatId: recipe.id })).length > 0
      );
    case "blend":
      return (await applyUpdateBlend(host, { blendId: recipe.id })).length > 0;
    case "objectsOnPath":
      return (
        (await applyUpdateObjectsOnPath(host, { onPathId: recipe.id })).length >
        0
      );
    case "livePaint": {
      const r = await applyRegenerateLivePaint(host, { groupId: recipe.id });
      return r.rebuilt > 0 || r.dropped.length > 0;
    }
  }
}

/** Rebuild the recipes the selection is a source of (or, with `all`,
 *  every recipe). Answers the addresses of the recipes rebuilt. */
export async function applyUpdateLinkedRecipes(
  host: BundleHost,
  payload: unknown,
): Promise<string[]> {
  host = hostHere(host);
  const all =
    !!payload &&
    typeof payload === "object" &&
    (payload as { all?: unknown }).all === true;
  const found = all
    ? await allRecipes(host)
    : await recipesOfSources(host, host.selection.get());
  if (found.length === 0)
    failed(
      all
        ? "the document has no pattern, repeat, blend, objects on a path or live paint"
        : "nothing selected is the source of a recipe",
    );
  const updated: string[] = [];
  for (const recipe of found)
    if (await updateRecipe(host, recipe))
      updated.push(addressOf(recipe.kind, recipe.id));
  if (updated.length === 0)
    failed(
      `every update was refused (${found
        .map((r) => addressOf(r.kind, r.id))
        .join(", ")}); the log says why`,
    );
  return updated;
}

export function contributeRecipeUpdateCommands(host: BundleHost): Disposable {
  const update = registerCommand(host, {
    id: UPDATE_LINKED_RECIPES_COMMAND_ID,
    title: M.command,
    category: RECIPE_UPDATE_COMMAND_CATEGORY,
    handler: async (_paged, payload) => {
      if (payload !== undefined) return applyUpdateLinkedRecipes(host, payload);
      try {
        return await applyUpdateLinkedRecipes(host, payload);
      } catch (e) {
        host.log.info(`${UPDATE_LINKED_RECIPES_COMMAND_ID}: ${String(e)}`);
        return [];
      }
    },
  });
  const open = registerCommand(host, {
    id: OPEN_RECIPE_OPTIONS_COMMAND_ID,
    title: M.open,
    category: RECIPE_UPDATE_COMMAND_CATEGORY,
    handler: async (_paged, payload) => {
      try {
        return await applyOpenRecipeOptions(host, payload);
      } catch (e) {
        host.log.info(`${OPEN_RECIPE_OPTIONS_COMMAND_ID}: ${String(e)}`);
        return [];
      }
    },
  });
  return {
    dispose() {
      open.dispose();
      update.dispose();
    },
  };
}
