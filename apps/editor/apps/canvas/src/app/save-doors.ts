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

// The save's doors (Direct Layout 13.11, 13.12): File ▸ Save a copy…, and
// the answers of Couldn't update file — Retry access, Replace file and
// Save a copy — over the one save (`save-paged.ts`). Registered with the
// canvas app's commands; the shell's dialogs reach them through
// `saveDoorsOf`.

import type { CanvasClient } from "@paged-media/client";
import {
  applicationOf,
  commandNeeds,
  documentRecordOf,
  liveDocumentOf,
  setSaveDoors,
  type CommandContribution,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import type { EditorInstance } from "./instance";
import type { Registries } from "./integration/types";
import {
  chooseSaveDestination,
  savePagedAs,
  savePagedCopy,
  savePagedFile,
  savePagedToLibrary,
  type SaveMode,
  type SavePagedContext,
} from "./save-paged";

import { PAGED_FILE_SAVE_AS, PAGED_FILE_SAVE_COPY } from "../commands/app/ids";

const M = defineMessages("app.saveDoors", {
  saveCopy: "Save a copy…",
  saveAs: "Save as…",
  save: "Save",
});

defineMessages("menu", {
  "Save a copy…": "Save a copy…",
});

export interface SaveDoorsContext {
  instance: EditorInstance;
  client: CanvasClient;
  sourceName: string | null | undefined;
  /** Says a save failed (the Problems channel). */
  failed: (what: string, err: unknown) => void;
}

/** The context every save of this editor runs with. */
export function savePagedContext(
  c: SaveDoorsContext,
  mode: SaveMode = "save",
): SavePagedContext {
  // The document on screen now: the command may have been registered for
  // the one that was there before it (editor ADR 1250).
  const { client, scope } = liveDocumentOf({
    client: c.client,
    scope: c.instance.scope,
  });
  return {
    scope,
    client,
    willSave: c.instance.services.willSave,
    ...(c.instance.actions.save ? { hostSave: c.instance.actions.save } : {}),
    sourceName:
      client === c.client ? c.sourceName : documentRecordOf(scope).sourceName(),
    // Editor ADR 1203 — the first save of a document with no destination
    // asks where its `.paged` goes (the Save a working copy dialog, else the picker).
    chooseDestination: chooseSaveDestination,
    mode,
  };
}

/** File ▸ Save a copy…, and Save as… in an application: its menus name
 *  both (editor ADR 1265). In the general editor Save a copy… can make the
 *  copy the document's file. */
export function saveCopyCommands(c: SaveDoorsContext): CommandContribution[] {
  return [
    ...(applicationOf(c.instance.scope)
      ? [
          {
            id: PAGED_FILE_SAVE_AS,
            title: t(M.saveAs),
            category: "File",
            when: () => !c.instance.actions.save,
            applicability: commandNeeds("file"),
            handler: () =>
              savePagedAs(savePagedContext(c)).catch((err: unknown) =>
                c.failed(t(M.saveAs), err),
              ),
          },
        ]
      : []),
    {
      id: PAGED_FILE_SAVE_COPY,
      title: t(M.saveCopy),
      category: "File",
      // An embedding host stores the document itself: no copy to choose.
      when: () => !c.instance.actions.save,
      handler: () =>
        savePagedCopy(savePagedContext(c)).catch((err: unknown) =>
          c.failed(t(M.saveCopy), err),
        ),
    },
  ];
}

/** Couldn't update file's answers, for this editor. Returns the
 *  unregister. */
export function registerSaveDoors(
  c: SaveDoorsContext,
  registries: Registries,
): () => void {
  const run = (mode: SaveMode) => () =>
    savePagedFile(savePagedContext(c, mode)).catch((err: unknown) =>
      c.failed(t(M.save), err),
    );
  const unregister = setSaveDoors(c.instance.scope, {
    hostStores: c.instance.actions.save !== undefined,
    asksWhere: () => !["filler", "viewer"].includes(c.instance.role.get()),
    retry: run("retry"),
    overwrite: run("overwrite"),
    toLibrary: (name) =>
      savePagedToLibrary(savePagedContext(c), name).catch((err: unknown) =>
        c.failed(t(M.save), err),
      ),
    saveCopy: () =>
      registries.commands.invoke(PAGED_FILE_SAVE_COPY).then(() => undefined),
  });
  return unregister;
}
