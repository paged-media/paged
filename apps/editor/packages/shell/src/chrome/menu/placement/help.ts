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

// The Help menu's routes: where each command's row sits (editor ADR 1248;
// Direct Layout MN-1, moved to the brief's 08.10 by MN-3). Command search,
// the guides and documentation (marked as other sites), the diagnostics,
// and support: Report an issue… opens a report the user reviews, About
// Paged… the running versions.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const HELP_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.palette.toggle",
    path: "Help",
    label: "Search commands…",
    order: 5,
    group: "search",
    icon: "ui-search",
  },
  {
    command: "paged.help.topic.scripting",
    path: "Help/Guides",
    label: "Scripting the editor",
    order: 10,
    group: "learn",
    external: true,
  },
  {
    command: "paged.help.topic.templates",
    path: "Help/Guides",
    label: "Templates and fields",
    order: 10.1,
    group: "learn",
    external: true,
  },
  {
    command: "paged.help.topic.plugins",
    path: "Help/Guides",
    label: "Built-in modules",
    order: 10.2,
    group: "learn",
    external: true,
  },
  {
    command: "paged.panel.show.paged.keyboard-shortcuts",
    path: "Help",
    label: "Keyboard shortcuts",
    order: 11,
    group: "learn",
  },
  {
    command: "paged.help.docs",
    path: "Help",
    label: "Documentation",
    order: 12,
    group: "learn",
    icon: "ui-doc",
    external: true,
  },
  {
    command: "paged.help.idmlReference",
    path: "Help",
    label: "IDML format reference",
    order: 13,
    group: "learn",
    icon: "ui-component",
    external: true,
  },
  {
    command: "paged.panel.show.paged.journal",
    path: "Help/Diagnostics",
    label: "Journal",
    order: 20,
    group: "diagnostics",
    formerPaths: ["Window/Utilities/Journal"],
  },
  {
    command: "paged.panel.show.paged.problems",
    path: "Help/Diagnostics",
    label: "Activity and errors",
    order: 20.1,
    group: "diagnostics",
  },
  {
    command: "paged.help.reportIssue",
    path: "Help",
    label: "Report an issue…",
    order: 30,
    group: "feedback",
    icon: "ui-warn",
    external: true,
  },
  {
    command: "paged.help.copyVersion",
    path: "Help",
    label: "Copy version details",
    order: 31,
    group: "feedback",
  },
  {
    command: "paged.help.version",
    path: "Help",
    label: "About Paged…",
    order: 32,
    group: "feedback",
    formerPaths: ["Help/About"],
  },
];
