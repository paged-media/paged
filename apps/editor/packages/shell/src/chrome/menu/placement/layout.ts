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

// The Layout menu's routes: where each command's row sits (editor ADR 1248;
// Direct Layout MN-1, moved to the brief's 08.06 by MN-3). Page
// navigation, then view history (apart from page order), the pages, the
// masters and the publication's setup.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const LAYOUT_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.edit.goTo",
    path: "Layout",
    label: "Go to page…",
    order: 1,
    group: "navigate",
    formerPaths: ["Edit/Go to page…"],
  },
  {
    command: "paged.view.previousPage",
    path: "Layout",
    label: "Previous page",
    order: 2,
    group: "navigate",
  },
  {
    command: "paged.view.nextPage",
    path: "Layout",
    label: "Next page",
    order: 3,
    group: "navigate",
  },
  {
    command: "paged.view.firstPage",
    path: "Layout",
    label: "First page",
    order: 4,
    group: "navigate",
  },
  {
    command: "paged.view.lastPage",
    path: "Layout",
    label: "Last page",
    order: 5,
    group: "navigate",
  },
  {
    command: "paged.view.navigateBack",
    path: "Layout",
    label: "Back to previous view",
    order: 6,
    group: "navigate",
    formerPaths: ["Layout/Go back"],
  },
  {
    command: "paged.view.navigateForward",
    path: "Layout",
    label: "Forward to next view",
    order: 7,
    group: "navigate",
    formerPaths: ["Layout/Go forward"],
  },
  {
    command: "paged.insert.newPage",
    path: "Layout",
    label: "Add page",
    order: 10,
    group: "pages",
    icon: "ui-plus",
  },
  {
    // Direct Layout 15.01 — Append at end, beside Insert after.
    command: "paged.insert.appendPage",
    path: "Layout",
    label: "Append page",
    order: 10.5,
    group: "pages",
  },
  {
    command: "paged.core.movePage",
    path: "Layout",
    label: "Move pages…",
    order: 11,
    group: "pages",
    formerPaths: ["Layout/Move page…"],
  },
  {
    // The highlighted pages, else the page in view, behind a confirmation
    // that names them; the label names them too ("Delete pages 6–7…", a
    // `labelFor` of the command's module).
    command: "paged.insert.deletePage",
    path: "Layout",
    label: "Delete pages…",
    order: 12,
    group: "pages",
    icon: "ui-minus",
    formerPaths: ["Layout/Delete page"],
  },
  {
    command: "paged.panel.show.paged.master-pages",
    path: "Layout",
    label: "Master pages",
    order: 20,
    group: "masters",
  },
  {
    command: "paged.core.createMaster",
    path: "Layout",
    label: "New master…",
    order: 21,
    group: "masters",
  },
  {
    command: "paged.panel.show.paged.section-options",
    path: "Layout",
    label: "Numbering and sections",
    order: 30,
    group: "setup",
    formerPaths: ["Layout/Numbering and section options…"],
  },
  {
    // Direct Layout 18.05: Document setup is Publication setup's section.
    command: "paged.file.publicationSetup",
    route: "layout",
    path: "Layout",
    label: "Document setup",
    order: 31,
    group: "setup",
  },
  {
    // Direct Layout 18.11: Publication setup at Margins and columns.
    command: "paged.layout.marginsColumns",
    path: "Layout",
    label: "Margins and columns",
    order: 32,
    group: "setup",
    formerPaths: ["Layout/Margins and columns…"],
  },
  {
    command: "paged.panel.show.paged.guides",
    path: "Layout",
    label: "Ruler guides",
    order: 33,
    group: "setup",
    formerPaths: ["Layout/Ruler guides…"],
  },
  {
    command: "paged.layout.createGuides",
    path: "Layout",
    label: "Create guides…",
    order: 34,
    group: "setup",
  },
];
