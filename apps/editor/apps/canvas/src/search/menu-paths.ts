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

// OLD MENU PATHS FIND THEIR COMMANDS (Direct Layout MN-2, RC2; editor ADR
// 1248). Every address the menu migration table moves a command away from
// stays a word search finds it by, as the menus spell it in each shipped
// language ("Window › Utilities › Script", "Fenster › Hilfsprogramme ›
// Skript"), with the brief's extra words. A panel's row is also spelled
// with the panel's title in the editor's language, which the menus' own
// words do not hold. Search only: running the command from there does what
// the command does and nothing else.

import type {
  PanelRegistry,
  SearchProviderContribution,
} from "@paged-media/shell";
import { activeStrings, BUILT_IN_LOCALES } from "@paged-media/strings";

import { loadSearchLanguages, searchLanguages } from "./languages";

// The table is search's alone, and large: it loads right after the first
// paint, not with it. Until it is in, a menu path adds no words.
type MenuMigration = typeof import("../commands/menu-migration");

export const MENU_PATHS_SEARCH_PROVIDER = "paged.search.menu-paths";

const PANEL_SHOW = "paged.panel.show.";

export function menuPathsSearchProvider(
  panels: Pick<PanelRegistry, "get">,
  /** The table, when the caller holds it (a test); else it is fetched. */
  migration?: MenuMigration,
): SearchProviderContribution {
  let table: MenuMigration | null = migration ?? null;
  if (!table)
    void import("../commands/menu-migration").then((m) => {
      table = m;
    });
  let cache: {
    key: string;
    words: Map<string, string[]>;
    moved: Map<string, string[]>;
  } | null = null;
  // The shipped languages, asked for when search first wants the words:
  // the index is built again once they are in.
  let languages: Promise<void> | null = null;
  const index = (t: MenuMigration) => {
    const { MENU_MIGRATION, menuSearchAliases } = t;
    languages ??= loadSearchLanguages().then(() => {
      cache = null;
    });
    const key = `${activeStrings().locale}:${Object.keys(BUILT_IN_LOCALES).join(",")}`;
    if (cache?.key === key) return cache;
    const all = searchLanguages();
    const words = new Map<string, string[]>();
    const moved = new Map<string, string[]>();
    for (const move of MENU_MIGRATION) {
      const command = move.command;
      if (!command) continue;
      if (!words.has(command))
        words.set(command, menuSearchAliases(command, all));
      if (move.to !== move.from)
        moved.set(command, [...(moved.get(command) ?? []), move.from]);
    }
    cache = { key, words, moved };
    return cache;
  };
  return {
    id: MENU_PATHS_SEARCH_PROVIDER,
    aliases(command) {
      if (!table) return [];
      const { menuPathAliases } = table;
      const { words, moved } = index(table);
      const known = words.get(command);
      if (!known) return [];
      if (!command.startsWith(PANEL_SHOW)) return known;
      // The panel's title as the editor names it now, in place of the
      // row's last segment.
      const title = panels.get(command.slice(PANEL_SHOW.length))?.title;
      if (!title) return known;
      const strings = activeStrings();
      const extra = (moved.get(command) ?? []).flatMap((from) =>
        menuPathAliases(from.split("/").slice(0, -1).join("/"), [strings]).map(
          (path) => `${path} › ${title}`,
        ),
      );
      return [...known, ...extra];
    },
  };
}
