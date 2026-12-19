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

// The Window menu's routes a table places (editor ADR 1248; Direct Layout
// MN-3, the brief's 08.09): the Workspace chooser first, its workspaces
// above these actions (`useWorkspaceChooserRows`); Find panel… heads the
// panels' categories; Reset current workspace… is last. The panels' own
// rows are a family the panels derive (`shell/registration/window-menu.ts`):
// the eight direct panels, then a submenu per category. Window ▸ Documents
// (editor ADR 1250) is there where the profile allows several documents;
// its rows for the open ones are `useDocumentCommands`. The Direct Layout
// body registers these rows while it is mounted.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const WINDOW_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.document.next",
    path: "Window/Documents",
    label: "Next document",
    order: 1,
    group: "step",
    body: "direct",
  },
  {
    command: "paged.document.previous",
    path: "Window/Documents",
    label: "Previous document",
    order: 2,
    group: "step",
    body: "direct",
  },
  {
    command: "paged.workspace.saveAs",
    path: "Window/Workspace",
    label: "Save workspace as…",
    order: -1,
    group: "named",
    body: "direct",
  },
  {
    command: "paged.workspace.rename",
    path: "Window/Workspace",
    label: "Rename workspace…",
    order: -0.99,
    group: "named",
    body: "direct",
  },
  {
    command: "paged.workspace.delete",
    path: "Window/Workspace",
    label: "Delete workspace",
    order: -0.98,
    group: "named",
    body: "direct",
  },
  {
    command: "paged.workspace.undo",
    path: "Window/Workspace",
    label: "Undo workspace change",
    order: -0.9,
    group: "history",
    body: "direct",
    formerPaths: ["Window/Undo workspace change"],
  },
  {
    command: "paged.workspace.redo",
    path: "Window/Workspace",
    label: "Redo workspace change",
    order: -0.89,
    group: "history",
    body: "direct",
    formerPaths: ["Window/Redo workspace change"],
  },
  {
    command: "paged.workspace.movePanel",
    path: "Window/Workspace",
    label: "Move panel…",
    order: -0.8,
    group: "move",
    body: "direct",
    formerPaths: ["Window/Move panel…"],
  },
  {
    command: "paged.workspace.allPanels",
    path: "Window",
    label: "Find panel…",
    order: 5,
    group: "Panels",
    groupLabel: "Panels",
    body: "direct",
    formerPaths: ["Window/All panels…"],
  },
  {
    command: "paged.workspace.reset",
    path: "Window",
    label: "Reset current workspace…",
    order: 1000,
    group: "reset",
    body: "direct",
    formerPaths: ["Window/Workspace/Reset workspace…"],
  },
];
