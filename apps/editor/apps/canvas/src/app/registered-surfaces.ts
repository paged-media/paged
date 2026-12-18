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

// What an editor registers, from its resolved profile: the built-in panels
// with their Window categories, without the development panels unless the
// build, the page and the profile all permit them (editor ADR 207,
// amendment of 2026-12-17; the brief's §23), then the profile's own
// allow-lists over panels, tools, modes and bundles. `createEditorInstance`
// (mount.tsx) calls it; a test calls it without the rest of the app.

import type { ResolvedProfile } from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { BUILT_IN_PANELS } from "../panels/built-in-panels";
import {
  registersDevelopmentPanels,
  withoutDevelopmentPanels,
} from "../panels/development-panels";
import { withWindowCategories } from "../panels/window-categories";
// ADR 222 — the bundles are NOT imported here: each is a dynamic import()
// in the table, so each is its own chunk and none sits in the entry.
import { PLUGIN_BUNDLES } from "../plugins/plugin-bundle-table";
import { applyProfile } from "../profiles/apply";
import { COCKPIT_MODES, PANEL_RAIL } from "./cockpit-modes";

/** The surfaces an editor with `profile` registers. `devTools`: the page
 *  entry's dev tools (an embedded editor has none). */
export function registeredSurfaces(
  profile: ResolvedProfile,
  devTools: boolean,
) {
  const built = withoutDevelopmentPanels(
    {
      // UX audit F-18 — each panel's Window-menu category.
      panels: withWindowCategories(BUILT_IN_PANELS),
      modes: COCKPIT_MODES,
      panelRail: PANEL_RAIL,
    },
    registersDevelopmentPanels(devTools, profile),
  );
  return applyProfile(profile, {
    panels: built.panels,
    tools: BUILT_IN_TOOLS,
    panelRail: built.panelRail,
    modes: built.modes,
    bundles: PLUGIN_BUNDLES,
  });
}
