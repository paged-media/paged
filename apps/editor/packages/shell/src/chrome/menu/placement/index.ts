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

// THE PLACEMENT TABLES (editor ADR 1248, Direct Layout MN-1): one per menu
// root, each a list of data rows saying where a command's route sits and
// how it reads (path, label, order, group, heading, icon, accelerator,
// seam). They replace the path literals that were spread over the modules
// that register the rows, so moving a row (MN-3, the brief's chapter 33)
// is an edit here and nowhere else: the command, its behaviour and its
// registration stay where they are.
//
// A module that registers a row asks for it by command, adding what only
// it knows, the functions of the editor state:
//
//   menus.register(placed(PAGED_EDIT_CUT, { when: clipboardSelectionApplies }))
//
// The rows' addresses are the editor's public `menu:` ids
// (`scripts/feature-ids.mjs` reads them here). A row whose route moves
// keeps its command and its route name, gets the old address in
// `formerPaths`, and its old id becomes a deprecation
// (`bun scripts/feature-ids.mjs --deprecate-moved`). The Window and
// Plugins rows the panels derive (`shell/registration/window-menu.ts`) and
// the effect rows the catalog derives (the canvas app's `effect-menu.ts`)
// are families, not rows of a table.

import {
  MENU_ROUTE,
  routeName,
  type RouteBehaviour,
  type RouteContribution,
  type RoutePlacement,
} from "../../../registries/menu";
import { DATA_ROUTES } from "./data";
import { EDIT_ROUTES } from "./edit";
import { FILE_ROUTES } from "./file";
import { HELP_ROUTES } from "./help";
import { INSERT_ROUTES } from "./insert";
import { LAYOUT_ROUTES } from "./layout";
import { OBJECT_ROUTES } from "./object";
import { TYPE_ROUTES } from "./type";
import { VIEW_ROUTES } from "./view";
import { WINDOW_ROUTES } from "./window";
import "./words";

/** The placement tables, by the menu root their rows register under. */
export const MENU_PLACEMENT: Readonly<
  Record<string, readonly RoutePlacement[]>
> = {
  File: FILE_ROUTES,
  Edit: EDIT_ROUTES,
  Insert: INSERT_ROUTES,
  Object: OBJECT_ROUTES,
  Type: TYPE_ROUTES,
  Layout: LAYOUT_ROUTES,
  View: VIEW_ROUTES,
  Window: WINDOW_ROUTES,
  Help: HELP_ROUTES,
  Data: DATA_ROUTES,
};

const key = (command: string, route: string) => `${command}\u0000${route}`;

/** Every row of every table, in table order. */
export function menuPlacements(): readonly RoutePlacement[] {
  return Object.values(MENU_PLACEMENT).flat();
}

let index: Map<string, RoutePlacement> | null = null;

function placementIndex(): Map<string, RoutePlacement> {
  if (index) return index;
  const built = new Map<string, RoutePlacement>();
  for (const [root, rows] of Object.entries(MENU_PLACEMENT)) {
    for (const row of rows) {
      if (row.path.split("/")[0] !== root)
        throw new Error(
          `menu placement: "${row.command}" sits under "${row.path}", not in the ${root} table's menu`,
        );
      const k = key(row.command, routeName(row));
      if (built.has(k))
        throw new Error(
          `menu placement: "${row.command}" has two "${routeName(row)}" routes`,
        );
      built.set(k, row);
    }
  }
  index = built;
  return built;
}

/** Where a table places a command's route, if one does. */
export function placementOf(
  command: string,
  route: string = MENU_ROUTE,
): RoutePlacement | undefined {
  return placementIndex().get(key(command, route));
}

/** Whether a table places a command's route: a module whose commands are
 *  partly menu rows, partly palette doors only, asks this. */
export function isPlaced(command: string, route: string = MENU_ROUTE): boolean {
  return placementIndex().has(key(command, route));
}

/**
 * A command's route as its table places it, with the behaviour the caller
 * adds. Throws when no table places that route: a row registered without
 * a placement would be a path literal again, and the public ids could no
 * longer be read from the tables.
 */
export function placed(
  command: string,
  behaviour: RouteBehaviour = {},
  route: string = MENU_ROUTE,
): RouteContribution {
  const row = placementOf(command, route);
  if (!row)
    throw new Error(
      `menu placement: no table places the "${route}" route of "${command}"`,
    );
  return { ...row, ...behaviour };
}
