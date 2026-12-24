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

// File menu: Open PDF, the two saves, Open recent and Close, with the
// save keys.

import {
  closeDocument,
  commandNeeds,
  getOpenFileHandle,
  importedSourceName,
  placed,
  savesToLibraryOnly,
  scopeOf,
  whenNeeds,
  type PagedEditor,
} from "@paged-media/shell";
import { openRecentDialog } from "../../panels/review/open-recent-dialog";
import type {
  CommandContribution,
  KeybindingContribution,
  RouteContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import {
  PAGED_FILE_CLOSE,
  PAGED_FILE_OPEN_PDF,
  PAGED_FILE_OPEN_RECENT,
  PAGED_FILE_SAVE_AS_IDML,
  PAGED_FILE_SAVE_COPY,
  PAGED_FILE_SAVE_PAGED,
} from "./ids";
import type { AppCommandHandlers } from "./handlers";

/** File: open PDF, the two saves, Open recent and Close. */
export function fileCommands(
  handlers: AppCommandHandlers,
): CommandContribution[] {
  return [
    {
      id: PAGED_FILE_OPEN_PDF,
      title: t(M.openPdf),
      category: "File",
      handler: () => handlers.openPdf(),
    },
    {
      id: PAGED_FILE_SAVE_AS_IDML,
      title: t(M.saveAsIdml),
      category: "File",
      applicability: commandNeeds("document"),
      handler: () => handlers.saveAsIdml(),
    },
    {
      id: PAGED_FILE_SAVE_PAGED,
      title: t(M.savePaged),
      category: "File",
      handler: () => handlers.savePaged(),
    },
    // UX audit F-06 — the library's and the recent files, and Close.
    {
      id: PAGED_FILE_OPEN_RECENT,
      title: t(M.openRecent),
      category: "File",
      handler: (paged) => openRecentDialog(scopeOf(paged)),
    },
    {
      id: PAGED_FILE_CLOSE,
      title: t(M.close),
      category: "File",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: async (paged) => {
        await closeDocument(paged as PagedEditor);
      },
    },
  ];
}

export const FILE_MENU_ITEMS: RouteContribution[] = [
  // File menu — "Open PDF…" sits right after the shell's "Open IDML…"
  // (order 10, group "open"), the plugin-format sibling of the native open.
  placed(PAGED_FILE_OPEN_PDF),
  // File menu — real "Save As IDML…" (W3.B2). Sits in the "save"
  // group just below the disabled "Save as…" kit seam.
  // File menu — the native container save. It takes slot 31, which
  // `cockpit-menus.ts` held as a disabled `soon(...)` seam until the
  // engine's protocol-51 export door got a caller; the MenuRegistry
  // dedupes by path and would throw on a collision, so the seam is
  // gone rather than shadowed.
  placed(PAGED_FILE_OPEN_RECENT),
  placed(PAGED_FILE_CLOSE),
  placed(PAGED_FILE_SAVE_PAGED, { labelFor: saveLabel }),
  placed(PAGED_FILE_SAVE_COPY),
  placed(PAGED_FILE_SAVE_AS_IDML),
];

/**
 * File ▸ Save names the working destination (the Direct Layout brief's
 * 08.01): the file the document writes back to ("Save to report.paged"),
 * this browser's library when that is the destination the user chose, or
 * the question a first save of an imported source asks ("Save as .paged…").
 * With none of them (a new document, an embedding host), plain "Save".
 * Save a copy… and Export IDML copy… never move it: the label reads the
 * same after either.
 */
export function saveLabel(state: unknown): string | null {
  const open = (state as { document?: { handle?: unknown } | null } | null)
    ?.document?.handle;
  if (!open) return null;
  const scope = scopeOf(state);
  const file = getOpenFileHandle(scope);
  if (file) return t(M.saveTo, { name: file.name });
  if (savesToLibraryOnly(scope)) return t(M.saveToLibrary);
  if (importedSourceName(scope) !== null) return t(M.saveAsPaged);
  return null;
}

export const FILE_KEYBINDINGS: KeybindingContribution[] = [
  // Save. Both commands shipped without a key, so the single most
  // reflexive gesture in any editor did nothing at all — and the app has
  // no autosave, so the reflex failing is not a small matter. Cmd+S is
  // the native container (.paged); Cmd+Shift+S is the interchange
  // export, which mirrors how the File menu orders them.
  //
  // Note this is still SAVE-AS-DOWNLOAD, not a save: the handler mints a
  // Blob and clicks an <a download>, so a second Cmd+S produces
  // "document (1).paged" rather than overwriting. Binding the key does
  // not fix that; it stops the gesture being silently inert while the
  // fix lands.
  { key: "cmd+s", command: PAGED_FILE_SAVE_PAGED },
  { key: "ctrl+s", command: PAGED_FILE_SAVE_PAGED },
  { key: "cmd+shift+s", command: PAGED_FILE_SAVE_AS_IDML },
  { key: "ctrl+shift+s", command: PAGED_FILE_SAVE_AS_IDML },
];
