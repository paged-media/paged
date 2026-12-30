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

import type {
  BundleHost,
  ElementId,
  LookupQuery,
  RecipeInfo,
  RecipeKind,
} from "@paged-media/plugin-api";

import { recipesOfKind } from "../src";

/** The recipe of `kind` that `item` belongs to, by id; null for none. */
export async function recipeIdOf(
  host: BundleHost,
  kind: RecipeKind,
  item: ElementId,
): Promise<string | null> {
  const [found] = await recipesOfKind(host, kind, [item]);
  return found?.id ?? null;
}

/** A recipe record with the given fields, for a label or a panel. */
export const recipeInfo = (
  fields: Partial<
    Omit<RecipeInfo, "repeat" | "pattern" | "blend" | "onPath">
  > & {
    kind: RecipeKind;
    repeat?: object;
    pattern?: object;
    blend?: object;
    onPath?: object;
  },
): RecipeInfo =>
  ({
    id: "r-1",
    name: "One",
    sources: [],
    made: [],
    aside: null,
    repeat: null,
    pattern: null,
    blend: null,
    onPath: null,
    length: null,
    swatch: null,
    state: "",
    ...fields,
  }) as RecipeInfo;

/** `count` items by name, for a record whose items only count. */
export const someItems = (count: number): ElementId[] =>
  Array.from({ length: count }, (_, i) => ({ kind: "polygon", id: `i${i}` }));

/** What an engine whose document has `recipes` answers about them. */
export const recipesReply =
  (...recipes: RecipeInfo[]) =>
  (message: { kind: string; payload?: unknown }) => {
    const query = message.payload as LookupQuery;
    if (message.kind !== "requestLookup" || query.kind !== "recipes")
      return undefined;
    const asked = (query.of ?? []).map((e) => JSON.stringify(e));
    const answer = recipes.filter(
      ({ sources, made }) =>
        asked.length === 0 ||
        [...sources, ...made].some((e) => asked.includes(JSON.stringify(e))),
    );
    return { kind: "lookup", payload: { kind: "recipes", answer } };
  };
