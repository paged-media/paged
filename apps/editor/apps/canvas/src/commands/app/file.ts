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
  keepsKindFiles,
  kindDocumentOf,
  placed,
  saveTargetOf,
  scopeOf,
  PAGED_FILE_OPEN_IDML,
  whenNeeds,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";
import { PAGED_FILE_PRINT } from "../../app/print-pdf";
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
  PAGED_FILE_SAVE_AS,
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
      applicability: commandNeeds("file"),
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
      when: whenNeeds("file"),
      applicability: commandNeeds("file"),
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
 * this browser's library when that is the document's destination, or the
 * question a first save asks ("Save as .paged…"). Plain "Save" where an
 * embedding host stores the document or the browser only downloads.
 * Save a copy… and Export IDML copy… never move it: the label reads the
 * same after either.
 */
export function saveLabel(state: unknown): string | null {
  const open = (state as { document?: { handle?: unknown } | null } | null)
    ?.document?.handle;
  const own = (state as { scope?: EditorScope } | null)?.scope
    ? kindDocumentOf(scopeOf(state))
    : null;
  if (!open && !own) return null;
  const target = saveTargetOf(scopeOf(state));
  // A first save of an application's document asks for its own format.
  if (own && target.kind === "ask") return null;
  switch (target.kind) {
    case "file":
      return t(M.saveTo, { name: target.name });
    case "library":
      return t(M.saveToLibrary);
    case "ask":
      return t(M.saveAsPaged);
    default:
      return null;
  }
}

/** Does an application keep its own files here (a workbook)? Its Save as…
 *  changes the document's file, as the key does in every application. */
const ofApplication = (state: unknown) =>
  !!(state as { scope?: EditorScope } | null)?.scope &&
  keepsKindFiles(scopeOf(state));

export const FILE_KEYBINDINGS: KeybindingContribution[] = [
  // Unbound, the browser would open the file over the editor.
  { key: "cmd+o", command: PAGED_FILE_OPEN_IDML },
  { key: "ctrl+o", command: PAGED_FILE_OPEN_IDML },
  // Unbound, it would print the editor's own screen.
  { key: "cmd+p", command: PAGED_FILE_PRINT },
  { key: "ctrl+p", command: PAGED_FILE_PRINT },
  // Cmd+S saves; Cmd+Shift+S is Save as, which is Save a copy… in the
  // general editor. The IDML export has no key: an interchange copy is not
  // a save.
  { key: "cmd+s", command: PAGED_FILE_SAVE_PAGED },
  { key: "ctrl+s", command: PAGED_FILE_SAVE_PAGED },
  {
    key: "cmd+shift+s",
    command: PAGED_FILE_SAVE_COPY,
    when: (state) => !ofApplication(state),
  },
  {
    key: "ctrl+shift+s",
    command: PAGED_FILE_SAVE_COPY,
    when: (state) => !ofApplication(state),
  },
  {
    key: "cmd+shift+s",
    command: PAGED_FILE_SAVE_AS,
    when: ofApplication,
  },
  {
    key: "ctrl+shift+s",
    command: PAGED_FILE_SAVE_AS,
    when: ofApplication,
  },
];
