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

// The editor's window. The page is the web editor unchanged: sandboxed,
// context-isolated, no Node and no preload, so it can do nothing a browser
// tab of play.paged.media could not. What a browser does with a user's say,
// the app does the same way:
//
// - Open: the File System Access picker, a native dialog (the editor writes
//   back through the handle it keeps).
// - Save As and every export: an anchor download, which Chromium turns into
//   the native save dialog because the app never sets a save path.
// - Unsaved work: the editor's `beforeunload` guard arrives as
//   `will-prevent-unload`, and the app asks.
// - Links out: https only, in the default browser.

import { BrowserWindow, dialog, session, shell, type Session } from "electron";

import { isEditorUrl } from "./identity.ts";
import type { Strings } from "./strings.ts";

/** The permissions the editor asks for, granted to its own origin only:
 *  persistent storage (the library survives storage pressure), the
 *  clipboard (copy and paste of page items), the File System Access write
 *  grant (save back to the opened file) and fullscreen (presentation). */
export const GRANTED = new Set([
  "persistent-storage",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fileSystem",
  "fullscreen",
]);

/** Permissions, for every window of the session. */
export function guardSession(target: Session = session.defaultSession): void {
  target.setPermissionRequestHandler(
    (_contents, permission, grant, details) => {
      grant(GRANTED.has(permission) && isEditorUrl(details.requestingUrl));
    },
  );
  target.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin) => {
      return GRANTED.has(permission) && isEditorUrl(requestingOrigin);
    },
  );
}

function openOutside(url: string): void {
  try {
    if (new URL(url).protocol === "https:") void shell.openExternal(url);
  } catch {
    // Not a URL: nothing to open.
  }
}

export function createEditorWindow(
  strings: Strings,
  options: { url: string; show?: boolean },
): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: options.show ?? true,
    backgroundColor: "#0f1115",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  const contents = window.webContents;

  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isEditorUrl(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());

  // The editor refuses to unload with unsaved work. Electron reports that
  // instead of showing the browser's prompt; preventDefault() here means
  // "unload anyway".
  contents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      message: strings.unsavedTitle,
      detail: strings.unsavedDetail,
      buttons: [strings.cancel, strings.discard],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice === 1) event.preventDefault();
  });

  void window.loadURL(options.url);
  return window;
}
