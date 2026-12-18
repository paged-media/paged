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

// The Help menu's routes: where each command's row sits (editor ADR 1248,
// Direct Layout MN-1). Command search, documentation and support.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const HELP_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.panel.show.paged.keyboard-shortcuts",
    path: "Help",
    label: "Keyboard shortcuts",
    order: 20,
    group: "learn",
  },
  {
    command: "paged.palette.toggle",
    path: "Help",
    label: "Search commands…",
    order: 5,
    group: "search",
    icon: "ui-search",
  },
  {
    command: "paged.help.docs",
    path: "Help",
    label: "Documentation",
    order: 10,
    group: "learn",
    icon: "ui-doc",
  },
  {
    command: "paged.help.idmlReference",
    path: "Help",
    label: "IDML format reference",
    order: 11,
    group: "learn",
    icon: "ui-component",
  },
  // Direct Layout PN-2 (the brief's 22.10; the migration table's address):
  // the journal, the program's local record, under Help ▸ Diagnostics, in
  // the wide bottom dock. Its panel keeps its id and its name.
  {
    command: "paged.panel.show.paged.journal",
    path: "Help/Diagnostics",
    label: "Journal",
    order: 25,
    group: "feedback",
  },
  {
    command: "paged.help.reportIssue",
    path: "Help",
    label: "Report an issue…",
    order: 30,
    group: "feedback",
    icon: "ui-warn",
  },
  {
    command: "paged.help.version",
    path: "Help",
    label: "About",
    order: 90,
    group: "about",
    kind: "label",
  },
];
