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

// The Edit menu's routes: where each command's row sits (editor ADR 1248;
// Direct Layout MN-1, moved to the brief's 08.02 by MN-3). History,
// clipboard, selection, find and the settings: Go to page… went to Layout,
// Run command… to File ▸ Automate, the image editor's rows to Image.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const EDIT_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.editor.undo",
    path: "Edit",
    label: "Undo",
    order: -20,
    group: "undo",
    accelerator: "cmd+z",
  },
  {
    command: "paged.editor.redo",
    path: "Edit",
    label: "Redo",
    order: -10,
    group: "undo",
    accelerator: "cmd+shift+z",
  },
  {
    command: "paged.panel.show.paged.history",
    path: "Edit",
    label: "History",
    order: -5,
    group: "undo",
  },
  {
    command: "paged.edit.cut",
    path: "Edit",
    label: "Cut",
    order: 0,
    group: "clipboard",
  },
  {
    command: "paged.edit.copy",
    path: "Edit",
    label: "Copy",
    order: 1,
    group: "clipboard",
  },
  {
    command: "paged.edit.paste",
    path: "Edit",
    label: "Paste",
    order: 2,
    group: "clipboard",
  },
  {
    command: "paged.edit.pasteInPlace",
    path: "Edit",
    label: "Paste in place",
    order: 3,
    group: "clipboard",
  },
  {
    command: "paged.edit.duplicate",
    path: "Edit",
    label: "Duplicate",
    order: 5,
    group: "duplicate",
  },
  {
    command: "paged.edit.selectAll",
    path: "Edit",
    label: "Select all",
    order: 10,
    group: "select",
  },
  {
    command: "paged.edit.find",
    path: "Edit",
    label: "Find…",
    order: 20,
    group: "find",
  },
  {
    command: "paged.edit.replace",
    path: "Edit",
    label: "Find and replace…",
    order: 21,
    group: "find",
  },
  {
    command: "paged.edit.findNext",
    path: "Edit",
    label: "Find next",
    order: 22,
    group: "find",
  },
  {
    command: "paged.edit.findPrevious",
    path: "Edit",
    label: "Find previous",
    order: 23,
    group: "find",
  },
  {
    // Direct Layout ST — the settings directory; the submenu below keeps
    // its rows as shortcuts to the same values.
    command: "paged.settings.open",
    path: "Edit",
    label: "Settings…",
    order: 75,
    group: "settings",
  },
  {
    command: "paged.view.theme.system",
    path: "Edit/Settings/Appearance",
    label: "As the system",
    order: 76,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.theme.light",
    path: "Edit/Settings/Appearance",
    label: "Light",
    order: 77,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.theme.dark",
    path: "Edit/Settings/Appearance",
    label: "Dark",
    order: 78,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.density.comfortable",
    path: "Edit/Settings/Interface density",
    label: "Comfortable",
    order: 79,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.density.professional",
    path: "Edit/Settings/Interface density",
    label: "Professional",
    order: 79.1,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.density.compact",
    path: "Edit/Settings/Interface density",
    label: "Compact",
    order: 79.2,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.contrast.system",
    path: "Edit/Settings/Contrast",
    label: "As the system",
    order: 80,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.contrast.standard",
    path: "Edit/Settings/Contrast",
    label: "Standard",
    order: 80.1,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.view.contrast.high",
    path: "Edit/Settings/Contrast",
    label: "High",
    order: 80.2,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.preferences.modifierHints",
    path: "Edit/Settings",
    label: "Keep modifier hints visible",
    order: 81,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.panel.show.paged.models",
    path: "Edit/Settings",
    label: "Models…",
    order: 82,
    group: "settings-app",
    groupLabel: "Application",
    outerGroup: "settings",
  },
  {
    command: "paged.preferences.tabHidesPanels",
    path: "Edit/Settings",
    label: "Tab hides panels (InDesign)",
    order: 85,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
  },
  {
    // ADR 1201 D-03, amendment of 2026-12-17: a chord of the user's own
    // beside the host-reserved Cmd/Ctrl+\.
    command: "paged.preferences.chromeToggleChord",
    path: "Edit/Settings",
    label: "Panel-hide shortcut…",
    order: 86,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
  },
  {
    command: "paged.view.adaptiveWorkspace",
    path: "Edit/Settings",
    label: "Adapt the workspace to the window",
    order: 87,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
  },
  {
    command: "paged.panel.show.paged.control",
    route: "settings",
    path: "Edit/Settings",
    label: "Customize quick controls",
    order: 88,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
    formerPaths: ["Window/Utilities/Control"],
  },
  {
    command: "paged.panel.show.paged.keyboard-shortcuts",
    route: "settings",
    path: "Edit/Settings",
    label: "Shortcuts",
    order: 89,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
  },
  {
    // Registered only in a build that offers unfinished surfaces
    // (`useDirectLayoutSettingCommand`, layout/direct/flag.ts).
    command: "paged.view.directLayoutWorkspace",
    path: "Edit/Settings",
    label: "Direct Layout workspace (preview)",
    order: 89.5,
    group: "settings-workspace",
    groupLabel: "Workspace",
    outerGroup: "settings",
    preview: true,
  },
  {
    command: "paged.panel.show.paged.document-setup",
    route: "settings",
    path: "Edit/Settings",
    label: "Document setup",
    order: 90,
    group: "settings-publication",
    groupLabel: "Publication",
    outerGroup: "settings",
  },
];
