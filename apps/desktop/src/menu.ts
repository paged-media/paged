/*
 * This file is part of paged (https://paged.media).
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

// The app's menu bar. The editor draws its own menus (File, Edit, …) inside
// the window and binds its own shortcuts, so the native bar carries only what
// belongs to the app: the Paged menu, the clipboard roles macOS text fields
// need, the window and the documentation.
//
// The native Edit menu has no Undo or Redo: their accelerators would take
// Cmd+Z and Shift+Cmd+Z from the editor, whose undo is the document's
// history, not the text field's.

import { Menu, shell, type MenuItemConstructorOptions } from "electron";

import { format, type Strings } from "./strings.ts";

export interface MenuActions {
  installCli(): void;
  checkForUpdates(): void;
  restartToUpdate(): void;
  /** The downloaded update's version, if one waits for a restart. */
  updateReady(): string | undefined;
  updatesEnabled: boolean;
  development: boolean;
}

export function menuTemplate(
  strings: Strings,
  actions: MenuActions,
): MenuItemConstructorOptions[] {
  const ready = actions.updateReady();
  const updates: MenuItemConstructorOptions[] = !actions.updatesEnabled
    ? []
    : ready
      ? [
          {
            label: format(strings.restartToUpdate, { version: ready }),
            click: () => actions.restartToUpdate(),
          },
        ]
      : [
          {
            label: strings.checkForUpdates,
            click: () => actions.checkForUpdates(),
          },
        ];
  const view: MenuItemConstructorOptions[] = actions.development
    ? [
        {
          label: strings.view,
          submenu: [
            { label: strings.reload, role: "reload" },
            { label: strings.devTools, role: "toggleDevTools" },
          ],
        },
      ]
    : [];
  return [
    {
      label: "Paged",
      submenu: [
        { label: strings.about, role: "about" },
        ...updates,
        { type: "separator" },
        { label: strings.installCli, click: () => actions.installCli() },
        { type: "separator" },
        { label: strings.services, role: "services" },
        { type: "separator" },
        { label: strings.hide, role: "hide" },
        { label: strings.hideOthers, role: "hideOthers" },
        { label: strings.showAll, role: "unhide" },
        { type: "separator" },
        { label: strings.quit, role: "quit" },
      ],
    },
    {
      label: strings.edit,
      submenu: [
        { label: strings.cut, role: "cut" },
        { label: strings.copy, role: "copy" },
        { label: strings.paste, role: "paste" },
        { label: strings.selectAll, role: "selectAll" },
      ],
    },
    ...view,
    {
      label: strings.window,
      role: "windowMenu",
      submenu: [
        { label: strings.minimize, role: "minimize" },
        { label: strings.zoom, role: "zoom" },
        { type: "separator" },
        { label: strings.front, role: "front" },
      ],
    },
    {
      label: strings.help,
      role: "help",
      submenu: [
        {
          label: strings.documentation,
          click: () => void shell.openExternal("https://docs.paged.media"),
        },
      ],
    },
  ];
}

export function installMenu(strings: Strings, actions: MenuActions): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(menuTemplate(strings, actions)),
  );
}
