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

// What is wrong with a document's recipe libraries, said to the person (draw
// ADR 375): in Problems from the moment the document opens, and when a
// command stops because of it. The file is never changed for it.

import type { BundleHost, Diagnostic } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { hostHere } from "./open-document";
import {
  readRecipe,
  RECIPE_VERSIONS,
  type RecipeDamage,
  type RecipeHost,
} from "./recipe-store";

const M = defineMessages("draw.recipeHealth", {
  action: "change {library}",
  step: "Change {library}",
  newer:
    "A newer version of Paged saved this document's {library}. They are kept as they are and cannot be changed here.",
  damaged:
    "This document's {library} cannot be read. They are kept as they are and cannot be changed here.",
  gone: "This document's {library} are missing from the file. The artwork is still there, but no longer linked to them.",
  graphicStyles: "graphic styles",
  symbols: "symbols",
  livePaint: "live paint groups",
  pattern: "pattern settings",
  repeat: "repeat settings",
  blend: "blend settings",
  objectsOnPath: "settings of objects on a path",
  perspective: "perspective grids",
});

const LIBRARY: Record<string, string> = {
  "graphic-styles.json": M.graphicStyles,
  "symbols.json": M.symbols,
  "live-paint.json": M.livePaint,
  "pattern.json": M.pattern,
  "repeat.json": M.repeat,
  "blend.json": M.blend,
  "objects-on-path.json": M.objectsOnPath,
  "perspective-grid.json": M.perspective,
};

const wordsFor = (legacyPart: string, damage: RecipeDamage): string =>
  t(M[damage], { library: t(LIBRARY[legacyPart] ?? legacyPart) });

/** The undo step of a command that changes only `legacyPart`. */
export const recipeStepName = (legacyPart: string): string =>
  t(M.step, { library: t(LIBRARY[legacyPart] ?? legacyPart) });

/** A command stopped because of `damage`. */
export function reportRecipeDamage(
  host: RecipeHost,
  legacyPart: string,
  damage: RecipeDamage,
): void {
  const reason = wordsFor(legacyPart, damage);
  host.log.warn(reason);
  const { notify } = host as Partial<BundleHost>;
  if (!host.supports("notify@1") || !notify) return;
  notify({
    action: t(M.action, { library: t(LIBRARY[legacyPart] ?? legacyPart) }),
    outcome: "blocked",
    reason,
    documentChanged: false,
  });
}

const KEY = "recipes";

/** Check every library of the document on screen and say what is wrong. */
export async function checkRecipes(host: BundleHost): Promise<void> {
  const here = hostHere(host);
  const found: Diagnostic[] = [];
  for (const part of Object.keys(RECIPE_VERSIONS)) {
    const { damage } = await readRecipe(here, part).catch(() => ({
      damage: null,
    }));
    if (damage)
      found.push({ severity: "warning", message: wordsFor(part, damage) });
  }
  host.diagnostics.set(KEY, found);
}

/** Check now, and whenever a document opens. */
export function contributeRecipeHealth(host: BundleHost): {
  dispose(): void;
} {
  const check = () =>
    void checkRecipes(host).catch((err: unknown) =>
      host.log.debug("recipes: the check did not finish", err),
    );
  check();
  return host.document.onDidOpen(check);
}
