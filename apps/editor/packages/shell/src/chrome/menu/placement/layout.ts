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

// The Layout menu's routes: where each command's row sits (editor ADR 1248,
// Direct Layout MN-1). Pages, view history and publication setup.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const LAYOUT_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.insert.newPage",
    path: "Layout",
    label: "Add page",
    order: 5,
    group: "pages",
    icon: "ui-plus",
  },
  {
    // Direct Layout 15.01 — Append at end, beside Insert after.
    command: "paged.insert.appendPage",
    path: "Layout",
    label: "Append page",
    order: 5.5,
    group: "pages",
  },
  {
    command: "paged.insert.deletePage",
    path: "Layout",
    label: "Delete page",
    order: 6,
    group: "pages",
    icon: "ui-minus",
  },
  {
    command: "paged.core.movePage",
    path: "Layout",
    label: "Move page…",
    order: 7,
    group: "pages",
  },
  {
    command: "paged.core.createMaster",
    path: "Layout",
    label: "New master…",
    order: 10,
    group: "masters",
  },
  {
    command: "paged.view.firstPage",
    path: "Layout",
    label: "First page",
    order: 20,
    group: "navigate",
  },
  {
    command: "paged.view.previousPage",
    path: "Layout",
    label: "Previous page",
    order: 21,
    group: "navigate",
  },
  {
    command: "paged.view.nextPage",
    path: "Layout",
    label: "Next page",
    order: 22,
    group: "navigate",
  },
  {
    command: "paged.view.lastPage",
    path: "Layout",
    label: "Last page",
    order: 23,
    group: "navigate",
  },
  {
    command: "paged.view.navigateBack",
    path: "Layout",
    label: "Go back",
    order: 24,
    group: "navigate",
  },
  {
    command: "paged.view.navigateForward",
    path: "Layout",
    label: "Go forward",
    order: 25,
    group: "navigate",
  },
  {
    command: "paged.panel.show.paged.margins-columns",
    path: "Layout",
    label: "Margins and columns…",
    order: 20,
    group: "page-setup",
  },
  {
    command: "paged.panel.show.paged.guides",
    path: "Layout",
    label: "Ruler guides…",
    order: 30,
    group: "guides",
  },
  {
    command: "paged.layout.createGuides",
    path: "Layout",
    label: "Create guides…",
    order: 31,
    group: "guides",
  },
  {
    command: "paged.panel.show.paged.section-options",
    path: "Layout",
    label: "Numbering and section options…",
    order: 40,
    group: "numbering",
  },
];
