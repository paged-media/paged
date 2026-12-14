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

// Updates: the same Paged-mac-universal.zip a person downloads, from the
// GitHub release of each stable tag, through Electron's public update service
// (update.electronjs.org serves a darwin-arm64 or darwin-x64 request the
// universal asset). Squirrel.Mac downloads it in the background, checks that
// it is signed by the same team as the running app, and swaps the app in
// place when the app quits, so a damaged or foreign download never replaces
// a working app.
//
// Which feed a build asks is decided when it is built (scripts/build.mjs,
// `--update-feed`), never at run time: a release build asks the public
// service, a test build a local static feed, and every other build nothing.

import { app, autoUpdater, dialog, type BrowserWindow } from "electron";
import {
  UpdateSourceType,
  updateElectronApp,
  type IUpdateSource,
} from "update-electron-app";

import { REPOSITORY } from "./identity.ts";
import { format, type Strings } from "./strings.ts";

declare const __PAGED_UPDATE_FEED__: string;

/** "public", a static feed's https or loopback http base URL, or "" (none). */
export const UPDATE_FEED: string =
  typeof __PAGED_UPDATE_FEED__ === "string" ? __PAGED_UPDATE_FEED__ : "";

export function updateSource(feed: string): IUpdateSource | undefined {
  if (feed === "public")
    return {
      type: UpdateSourceType.ElectronPublicUpdateService,
      repo: REPOSITORY,
    };
  if (/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/.test(feed)) {
    return {
      type: UpdateSourceType.StaticStorage,
      baseUrl: feed.replace(/\/$/, ""),
    };
  }
  return undefined;
}

export interface Updates {
  /** True when this build updates itself. */
  enabled: boolean;
  /** The downloaded version waiting for a restart, if any. */
  ready(): string | undefined;
  /** Paged ▸ Check for Updates… */
  check(): void;
  /** Restart into the downloaded version (the unsaved-work guard may stop it). */
  restart(): void;
}

export function startUpdates(options: {
  strings: Strings;
  window: () => BrowserWindow | undefined;
  /** The menu shows or hides "Restart to Update". */
  onChange: () => void;
}): Updates {
  const { strings, window } = options;
  const source = updateSource(UPDATE_FEED);
  let downloaded: string | undefined;
  let asked = false;
  const show = (o: Electron.MessageBoxOptions) => {
    const w = window();
    return w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o);
  };
  const restart = () => {
    // Closes the window (the editor's beforeunload guard may keep it open:
    // window.ts), then quits and swaps the app. Kept open, the update stays
    // downloaded and is installed the next time Paged quits.
    autoUpdater.quitAndInstall();
  };

  if (!source || !app.isPackaged) {
    return {
      enabled: false,
      ready: () => undefined,
      check: () =>
        void show({
          type: "info",
          message: strings.updateUnavailable,
          detail: strings.updateUnavailableDetail,
        }),
      restart: () => undefined,
    };
  }

  autoUpdater.on("update-not-available", () => {
    if (!asked) return;
    asked = false;
    void show({
      type: "info",
      message: strings.updateNone,
      detail: format(strings.updateNoneDetail, { version: app.getVersion() }),
    });
  });
  updateElectronApp({
    updateSource: source,
    updateInterval: "1 hour",
    notifyUser: true,
    onNotifyUser: ({ releaseName }) => {
      downloaded = releaseName.replace(/^v/, "") || "";
      asked = false;
      options.onChange();
      void show({
        type: "info",
        message: format(strings.updateReady, { version: downloaded }),
        detail: strings.updateReadyDetail,
        buttons: [strings.restartAndUpdate, strings.later],
        defaultId: 0,
        cancelId: 1,
      }).then(({ response }) => {
        if (response === 0) restart();
      });
    },
  });

  return {
    enabled: true,
    ready: () => downloaded,
    check: () => {
      if (downloaded) return restart();
      asked = true;
      autoUpdater.checkForUpdates();
      void show({ type: "info", message: strings.updateChecking });
    },
    restart,
  };
}
