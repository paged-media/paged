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

// Paged ▸ Install Command Line Tools: the plan of cli-link.ts, carried out
// and reported in the app's own dialogs.

import { app, dialog, type BrowserWindow } from "electron";

import {
  dirWritable,
  helperPath,
  inspectLink,
  installLink,
  planLink,
} from "./cli-link.ts";
import { format, type Strings } from "./strings.ts";

export async function installCommandLineTools(
  window: BrowserWindow | undefined,
  strings: Strings,
): Promise<void> {
  const show = (options: Electron.MessageBoxOptions) =>
    window
      ? dialog.showMessageBox(window, options)
      : dialog.showMessageBox(options);
  const plan = planLink({
    exePath: app.getPath("exe"),
    inApplications: app.isInApplicationsFolder(),
    existing: await inspectLink(),
    dirWritable: await dirWritable(),
  });
  switch (plan.action) {
    case "move-app": {
      const { response } = await show({
        type: "info",
        message: strings.cliMoveApp,
        detail: strings.cliMoveAppDetail,
        buttons: [strings.moveToApplications, strings.cancel],
        defaultId: 0,
        cancelId: 1,
      });
      // Moves the app, relaunches it from Applications and quits this copy.
      if (response === 0) app.moveToApplicationsFolder();
      return;
    }
    case "none":
      await show({
        type: "info",
        message: strings.cliAlready,
        detail: format(strings.cliInstalledDetail, {
          link: plan.link,
          target: plan.target,
        }),
      });
      return;
    case "conflict":
      await show({
        type: "warning",
        message: format(strings.cliConflict, { link: plan.link }),
        detail: format(strings.cliConflictDetail, {
          target: helperPath(app.getPath("exe")),
        }),
      });
      return;
    case "create":
    case "replace": {
      const result = await installLink(plan);
      if (result.ok) {
        await show({
          type: "info",
          message: strings.cliInstalled,
          detail: format(strings.cliInstalledDetail, {
            link: plan.link,
            target: plan.target,
          }),
        });
      } else if (!result.cancelled) {
        await show({
          type: "error",
          message: strings.cliFailed,
          detail: result.message,
        });
      }
      return;
    }
  }
}
