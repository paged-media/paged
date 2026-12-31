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

// The recipes of a document (engine ADR 1551): artwork the engine makes from
// other artwork, and makes again when it is asked to. A command names the
// recipe and the settings; which items belong to it is the engine's to say.

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
  RecipeInfo,
  RecipeKind,
  SceneTreeNode,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { hostHere, ifNoneOpen } from "../open-document";
import { defineMessages, t } from "@paged-media/strings";
import { draw, refused, sayRefused } from "./drawing";
import { noteRecipeRebuilt } from "./recipe-steps";

/** What a notice says could not be done. */
const DOING = defineMessages("draw.recipes", {
  repeat: "repeat the artwork",
  pattern: "make the pattern",
  blend: "blend the artwork",
  objectsOnPath: "put the objects on the path",
  livePaint: "update the live paint",
});

/** The recipes `of` belong to, or all; in the order they are updated. */
export async function recipes(
  host: BundleHost,
  of: readonly ElementId[] = [],
): Promise<RecipeInfo[]> {
  const query = { kind: "recipes" as const, of: [...of] };
  const answer = await host.document.lookup(query).catch(ifNoneOpen);
  return answer?.kind === "recipes" ? answer.answer : [];
}

export async function recipesOfKind(
  host: BundleHost,
  kind: RecipeKind,
  of: readonly ElementId[] = [],
): Promise<RecipeInfo[]> {
  return (await recipes(host, of)).filter((r) => r.kind === kind);
}

/** What a recipe is made from, the path it follows included. */
export const sourcesOf = (r: RecipeInfo): ElementId[] =>
  r.aside && r.kind !== "repeat" ? [...r.sources, r.aside] : r.sources;

/** The recipe a command or a panel is about: the one named, else the one the
 *  selection belongs to, else the only one of its kind. `all` when they have
 *  been read. */
export async function recipeFor(
  host: BundleHost,
  kind: RecipeKind,
  named?: unknown,
  all?: readonly RecipeInfo[],
): Promise<RecipeInfo | null> {
  const every = all ?? (await recipesOfKind(host, kind));
  if (typeof named === "string")
    return every.find((r) => r.id === named) ?? null;
  const selection = host.selection.get();
  if (selection.length > 0) {
    const [here] = await recipesOfKind(host, kind, selection);
    if (here) return here;
  }
  return every.length === 1 ? every[0]! : null;
}

export type Payload = Record<string, unknown>;

export const payloadOf = (payload: unknown): Payload =>
  payload && typeof payload === "object" ? (payload as Payload) : {};

/** What a payload asks of a recipe's settings. */
export interface Asked {
  set: Payload;
  /** Those it sets back to what they are without a value. */
  unset: string[];
}

const WHOLE: ReadonlySet<string> = new Set([
  "count",
  "columns",
  "rows",
  "steps",
]);

/** The settings of `payload` that `settings` has. */
export function asked(payload: Payload, settings: object): Asked {
  const out: Asked = { set: {}, unset: [] };
  for (const key of Object.keys(settings)) {
    const value = payload[key];
    if (value === undefined) continue;
    if (value === null) out.unset.push(key);
    else if (WHOLE.has(key) && typeof value === "number")
      out.set[key] = Math.max(0, Math.round(value));
    else if (key === "spacing" && typeof value === "number")
      out.set[key] = [value, value];
    else out.set[key] = value;
  }
  return out;
}

export const nameIn = (payload: Payload): string | undefined =>
  typeof payload.name === "string" && payload.name.trim() !== ""
    ? payload.name.trim()
    : undefined;

const same = (a: ElementId, b: ElementId): boolean =>
  a.kind === b.kind && String(a.id) === String(b.id);

/** The innermost group of `tree` that holds all of `items`. */
export function groupAround(
  tree: readonly SceneTreeNode[],
  items: readonly ElementId[],
): ElementId | null {
  if (items.length === 0) return null;
  let found: ElementId | null = null;
  const walk = (nodes: readonly SceneTreeNode[]): ElementId[] =>
    nodes.flatMap((node) => {
      const under = walk(node.children ?? []);
      const group = node.id?.kind === "group" ? node.id : null;
      if (group && !found && items.every((i) => under.some((u) => same(i, u))))
        found = group;
      return node.id ? [node.id, ...under] : under;
    });
  walk(tree);
  return found;
}

/** Select what a recipe consists of: its group, else its items. */
async function selectRecipe(host: BundleHost, r: RecipeInfo): Promise<void> {
  const tree = await host.document.tree();
  const group = groupAround(tree, r.made);
  const stands = r.repeat?.clip || r.kind === "objectsOnPath";
  const made = stands && r.aside ? [r.aside] : r.made;
  if (!group) return void (await host.selection.set([...r.sources, ...made]));
  const all = groupAround(tree, [...r.sources, ...r.made]);
  const whole = all !== null && same(all, group);
  await host.selection.set(whole ? [group] : [...r.sources, group]);
}

/** Apply `mutation`, which makes a recipe of `kind` from `items`, or makes the
 *  one called `id` again, and select it. Answers the recipe as it is then, or
 *  null and says why. */
export async function buildRecipe(
  host: BundleHost,
  label: string,
  kind: RecipeKind,
  mutation: Mutation,
  of: { id: string } | { items: readonly ElementId[] },
): Promise<RecipeInfo | null> {
  const done = await draw(host, mutation);
  if (!done.done) {
    sayRefused(host, label, t(DOING[kind]), done.why);
    return null;
  }
  const from = "items" in of && done.made.length === 0 ? of.items : done.made;
  const found =
    "id" in of
      ? (await recipesOfKind(host, kind)).find((r) => r.id === of.id)
      : (await recipesOfKind(host, kind, from)).pop();
  if (!found) return null;
  noteRecipeRebuilt(host, kind, found.id, done.step);
  // An update of objects on a path only moves them.
  if (kind !== "objectsOnPath" || "items" in of)
    await selectRecipe(host, found);
  return found;
}

/** The field that names a recipe of a kind in a call, and what one is called
 *  in a refusal; `paged` has the same. */
const CALLED: Record<RecipeKind, readonly [field: string, one: string]> = {
  pattern: ["pattern", "pattern"],
  repeat: ["repeat", "repeat"],
  blend: ["blend", "blend"],
  objectsOnPath: ["onPath", "row of objects on a path"],
  livePaint: ["group", "live paint group"],
};

/** {@link recipeFor} for the command `label`, which is refused when there is
 *  none. */
export async function recipeMeant(
  host: BundleHost,
  label: string,
  kind: RecipeKind,
  named?: unknown,
): Promise<RecipeInfo | null> {
  const all = await recipesOfKind(host, kind);
  const found = await recipeFor(host, kind, named, all);
  if (found) return found;
  const [field, one] = CALLED[kind];
  const why =
    all.length === 0
      ? `the document has no ${one}`
      : typeof named === "string"
        ? `unknownAddress: ${field}: there is no ${one} ${named}`
        : `invalidValue: ${field}: name the ${one}; nothing selected belongs to one`;
  refused(host, label, why);
  return null;
}

/** The settings of a kind, where an update takes them. */
const FIELD = {
  repeat: "repeat",
  pattern: "pattern",
  blend: "blend",
  objectsOnPath: "onPath",
  livePaint: "livePaint",
} as const satisfies Record<RecipeKind, string>;

/** What makes the recipe called `id` again, with the settings of `payload`
 *  over its own. */
export function updateOf(
  id: string,
  kind: RecipeKind,
  payload: Payload,
  settings: object,
  extra: { path?: ElementId; unset?: string[]; settingsOnly?: boolean } = {},
): Mutation {
  const { set, unset } = asked(payload, settings);
  const args = {
    recipe: id,
    [FIELD[kind]]: set,
    unset: [...unset, ...(extra.unset ?? [])],
    name: nameIn(payload),
    path: extra.path,
    settingsOnly: extra.settingsOnly,
  };
  return { op: "updateRecipe", args };
}

/** Make a recipe again, with the settings of `payload` over its own. */
export async function updateRecipeOf(
  host: BundleHost,
  label: string,
  kind: RecipeKind,
  named: unknown,
  payload: Payload,
  settings: object,
  extra: { path?: ElementId; unset?: string[] } = {},
): Promise<RecipeInfo | null> {
  const recipe = await recipeMeant(host, label, kind, named);
  if (!recipe) return null;
  const again = updateOf(recipe.id, kind, payload, settings, extra);
  return buildRecipe(host, label, kind, again, recipe);
}

/** Select a recipe's items: those `which` names. */
export async function selectOf(
  host: BundleHost,
  label: string,
  kind: RecipeKind,
  named: unknown,
  which: (recipe: RecipeInfo) => ElementId[],
): Promise<ElementId[]> {
  host = hostHere(host);
  const recipe = await recipeMeant(host, label, kind, named);
  if (!recipe) return [];
  const ids = which(recipe);
  await host.selection.set(ids);
  return ids;
}

/** Stop keeping a recipe. With `keepArtwork` what it made stays; without, only
 *  what it was made from does, and that is selected. Answers the recipe as it
 *  was. */
export async function releaseOf(
  host: BundleHost,
  label: string,
  kind: RecipeKind,
  named: unknown,
  keepArtwork: boolean,
): Promise<RecipeInfo | null> {
  host = hostHere(host);
  const recipe = await recipeMeant(host, label, kind, named);
  if (!recipe) return null;
  const args = { recipe: recipe.id, keepArtwork };
  const done = await draw(host, { op: "releaseRecipe", args });
  if (!done.done) {
    host.log.warn(`${label}: ${done.why}`);
    return null;
  }
  if (!keepArtwork) await host.selection.set(recipe.sources);
  return recipe;
}

/** Register the commands of a kind of recipe. One that `answers` hands a
 *  script what it ran to. */
export function recipeCommands(
  host: BundleHost,
  category: string,
  rows: readonly [
    id: string,
    title: string,
    run: (payload: unknown) => Promise<unknown>,
    answers?: true,
  ][],
): Disposable {
  const commands = rows.map(([id, title, run, answers]) =>
    registerCommand(host, {
      id,
      title,
      category,
      handler: async (_paged, payload) => {
        const result = await run(payload);
        return answers ? result : undefined;
      },
    }),
  );
  return {
    dispose() {
      for (const c of commands) c.dispose();
    },
  };
}
