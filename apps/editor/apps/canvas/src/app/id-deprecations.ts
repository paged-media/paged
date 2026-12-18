/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// PM-0013, amendment 2: ids that left the editor keep working through their
// deprecation window. A host's old ids (its profile, its feature set) are read
// as their replacements and each is reported once (the console here; the
// handle's `idDeprecated` event); a user's saved layout opens a renamed
// panel's replacement in place of its old tab.
//
// The menu ids have their own file (`deprecated-menu-ids.json`, every moved
// menu row's old address): only a host names a menu id, so the page entry
// never loads them, and an embedded editor loads them before it mounts
// (`loadMenuDeprecations`). The rest (panels, regions, commands) load with
// the page: a saved layout needs its panel renames before the first render.

import {
  createIdAliases,
  deprecationWarning,
  PANEL_RENAMES,
  panelRenames,
  type EditorScope,
  type IdAliases,
  type IdDeprecation,
} from "@paged-media/shell";

import DEPRECATED_IDS from "../../deprecated-ids.json" with { type: "json" };

/** The deprecated menu ids, loaded on demand. */
export async function loadMenuDeprecations(): Promise<
  readonly IdDeprecation[]
> {
  const { default: file } = await import("../../deprecated-menu-ids.json");
  return file.deprecated as readonly IdDeprecation[];
}

/** This editor's aliases of the deprecated ids, with `menus` (the menu ids,
 *  when its host may name one); its saved layout's panel renames set in
 *  `scope`. */
export function editorIdAliases(
  scope: EditorScope,
  menus: readonly IdDeprecation[] = [],
): IdAliases {
  const list = [
    ...(DEPRECATED_IDS.deprecated as readonly IdDeprecation[]),
    ...menus,
  ];
  const aliases = createIdAliases(list);
  aliases.subscribe((d) =>
    console.warn(`[editor profile] ${deprecationWarning(d)}`),
  );
  const renames = scope.get(PANEL_RENAMES);
  for (const [from, to] of panelRenames(list)) renames.set(from, to);
  return aliases;
}
