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

// THE SETTINGS SEARCH FINDS (Direct Layout MN-2, editor ADR 1248): every
// row of Edit ▸ Settings the host offers, found by its own words and its
// group's ("dark" finds Appearance ▸ Dark, "density" the three densities),
// showing whether it is on. A setting is a command: the result stands for
// it, runs it, and is shown in its menu. The settings directory, the first
// row there, is no setting: it stays the command "settings" finds first.

import type { Strings } from "@paged-media/strings";

import { routeOfItem, type MenuRegistry } from "../registries/menu";
import type { CommandRegistry } from "../registries/command";
import type { SearchProviderContribution } from "../registries/search";
import { SETTINGS_COMMAND } from "../settings/settings-command";
import type { FeatureStore } from "../state/features";
import { menuLabel, PALETTE } from "./messages";

/** Where the settings live in the menus. */
export const SETTINGS_MENU_PATH = "Edit/Settings";

export const SETTINGS_SEARCH_PROVIDER = "paged.search.settings";

export function settingsSearchProvider(deps: {
  menus: MenuRegistry;
  commands: CommandRegistry;
  features: FeatureStore;
}): SearchProviderContribution {
  return {
    id: SETTINGS_SEARCH_PROVIDER,
    order: 60,
    heading: (strings: Strings) => strings.t(PALETTE.settings),
    results: ({ state, strings }) =>
      deps.menus
        .list()
        .filter(
          (item) =>
            (item.path === SETTINGS_MENU_PATH ||
              item.path.startsWith(`${SETTINGS_MENU_PATH}/`)) &&
            item.command !== SETTINGS_COMMAND &&
            deps.features.allows("menu", item.path) &&
            deps.commands.get(item.command) !== undefined,
        )
        .map((item) => {
          const route = routeOfItem(item);
          const groups = route.path
            .split("/")
            .slice(2)
            .map((s) => menuLabel(strings, s));
          const label = menuLabel(strings, route.label);
          let on: boolean | "mixed" = false;
          try {
            on =
              typeof route.checked === "function"
                ? route.checked(state)
                : (route.checked ?? false);
          } catch {
            on = false;
          }
          const title = [...groups, label].join(" ▸ ");
          return {
            id: item.path,
            title,
            detail:
              route.checked === undefined
                ? undefined
                : strings.t(
                    on === true ? PALETTE.settingOn : PALETTE.settingOff,
                  ),
            keywords: [
              route.label,
              ...route.path.split("/").slice(2),
              ...(route.aliases ?? []),
            ],
            command: item.command,
            primary: {
              id: "run",
              label: strings.t(PALETTE.changeSetting),
              run: () => deps.commands.invoke(item.command),
            },
          };
        }),
  };
}
