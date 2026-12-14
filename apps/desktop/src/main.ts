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

// Paged for macOS (docs/adr/PM-0024): the editor's production build served
// at app://paged/ in one window, the native `paged` beside it in
// Contents/Helpers, and the app's own menu, updates and command line link.

import { join } from "node:path";

import { app, type BrowserWindow } from "electron";

import { installCommandLineTools } from "./cli-install.ts";
import { DEV_PROFILE_NAME, ORIGIN, REPOSITORY } from "./identity.ts";
import { installMenu } from "./menu.ts";
import { registerScheme, serveEditor } from "./protocol.ts";
import { runSmoke, type SmokeLog } from "./smoke.ts";
import { stringsFor } from "./strings.ts";
import { startUpdates, type Updates } from "./update.ts";
import { createEditorWindow, guardSession } from "./window.ts";

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const development = !app.isPackaged;
const smokeReport = argument("smoke");

// A checkout's runs keep their own profile, never an installed app's.
if (development)
  app.setPath("userData", join(app.getPath("appData"), DEV_PROFILE_NAME));

/** The editor's build: inside the app, or a checkout's (`--editor=<dist>`). */
const editorRoot = app.isPackaged
  ? join(process.resourcesPath, "editor")
  : (argument("editor") ?? process.env.PAGED_EDITOR_DIST);

registerScheme();

// One app per profile: a second copy would share the editor's storage.
if (!smokeReport && !app.requestSingleInstanceLock()) {
  app.quit();
} else if (!editorRoot) {
  console.error(
    "paged desktop: no editor build; run with --editor=<apps/editor/apps/canvas/dist>",
  );
  app.exit(2);
} else {
  let window: BrowserWindow | undefined;
  let updates: Updates | undefined;
  const smokeLog: SmokeLog = { cspReports: [], misses: [] };

  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  // One window holds every document; closing it ends the app.
  app.on("window-all-closed", () => app.quit());

  void app.whenReady().then(() => {
    const strings = stringsFor(app.getPreferredSystemLanguages());
    const version = app.getVersion();
    guardSession();
    serveEditor(editorRoot, {
      cspReport: (report) => {
        smokeLog.cspReports.push(report);
        console.warn(`paged desktop: policy report ${report}`);
      },
      miss: (pathname) => smokeLog.misses.push(pathname),
    });
    // The licence and the source of this exact version (AGPL-3.0 §6).
    const source = version === "0.0.0" ? "main" : `v${version}`;
    app.setAboutPanelOptions({
      applicationName: "Paged",
      applicationVersion: version,
      copyright: "© And The Next GmbH",
      credits: `AGPL-3.0-only OR Paged Media Enterprise License (PMEL)\nSource: https://github.com/${REPOSITORY}/tree/${source}`,
    });

    const rebuildMenu = () =>
      installMenu(strings, {
        installCli: () => void installCommandLineTools(window, strings),
        checkForUpdates: () => updates?.check(),
        restartToUpdate: () => updates?.restart(),
        updateReady: () => updates?.ready(),
        updatesEnabled: updates?.enabled ?? false,
        development,
      });
    if (!smokeReport)
      updates = startUpdates({
        strings,
        window: () => window,
        onChange: rebuildMenu,
      });
    rebuildMenu();

    window = createEditorWindow(strings, { url: `${ORIGIN}/` });
    window.on("closed", () => {
      window = undefined;
    });
    if (smokeReport) void runSmoke(window, smokeReport, smokeLog);
  });
}
