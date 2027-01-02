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

// The editor half of the open documents a plugin sees (extensions ADR 1117,
// editor ADR 1250): which one the doors address, when that changes, and the
// editor handle of one that is not on screen. The sessions say all of it;
// this file says it in the contract's words.

import { openDocument, type DocumentHandle } from "@paged-media/client";
import type { DocumentOpenedEvent } from "@paged-media/plugin-api";
import type {
  ActiveDocumentEvent,
  OpenDocumentsBackend,
} from "@paged-media/plugin-sdk";
import {
  documentRecordOf,
  documentSessionsOf,
  createDocumentScope,
  editorOfSession,
  fetchDefaultFont,
  type DocumentSession,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";

import { prepareDocument } from "../app/prepare-document";
import type { WillSaveRegistry } from "./plugin-will-save";

/** What a plugin gets of a load's answer. */
const openedEvent = (h: DocumentHandle): DocumentOpenedEvent => ({
  docId: h.docId,
  pageCount: h.pageCount,
  pageIds: h.pageIds,
  pageSizesPt: h.pageSizesPt,
});

/** `scope` is the editor's, `live` its handle as last drawn. Returned with
 *  the end of it. */
export function createOpenDocuments(
  scope: EditorScope,
  live: () => PagedEditor | null,
  willSave: Pick<WillSaveRegistry, "run">,
): { backend: OpenDocumentsBackend; dispose(): void } {
  const sessions = documentSessionsOf(scope);
  const idOf = (session: DocumentSession) =>
    session.client?.openDocument ?? null;
  /** Copies a plugin works on (`documents.withCopy`), by document: no
   *  session of the editor, so no tab, no question and no file names one. */
  const copies = new Map<string, DocumentSession>();
  const listeners = new Set<(e: ActiveDocumentEvent) => void>();
  /** The documents that have been on screen. */
  const seen = new Set<string>();
  let shown = idOf(sessions.snapshot().active);
  if (shown) seen.add(shown);

  const become = (docId: string | null, handle: DocumentHandle | null) => {
    const previousId = shown;
    shown = docId;
    const opened = handle ? openedEvent(handle) : null;
    if (opened && seen.has(opened.docId)) opened.returning = true;
    if (docId) seen.add(docId);
    for (const l of [...listeners]) l({ docId, previousId, opened });
  };

  // A load in the place of the document on screen is the engine's answer to
  // its client; another document on screen is the sessions' word.
  let offLoads = () => {};
  const follow = (session: DocumentSession) => {
    offLoads();
    offLoads =
      session.client?.subscribe((msg) => {
        if (msg.kind === "documentLoaded")
          become(msg.payload.docId, msg.payload);
      }) ?? (() => {});
  };
  follow(sessions.snapshot().active);
  const offs = [
    sessions.switched.subscribe(({ to }) => {
      follow(to);
      become(idOf(to), documentRecordOf(to.scope).handle());
    }),
    sessions.ended.subscribe(({ client }) => {
      if (client?.openDocument) seen.delete(client.openDocument);
    }),
    // What a plugin still holds for the document goes into it while it is
    // the one the doors address, as before a save.
    sessions.onLeave(async (reason) => {
      if (reason !== "switch" || shown === null) return true;
      const leaving = sessions.snapshot().active.scope;
      return (await prepareDocument(leaving, willSave, "switch")) !== "keep";
    }),
  ];

  return {
    backend: {
      activeId: () => idOf(sessions.snapshot().active),
      editorOf(docId) {
        const session = sessions.byDocument(docId) ?? copies.get(docId);
        const editor = live();
        return session && editor ? editorOfSession(editor, session) : null;
      },
      onDidChange(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async copy() {
        const root = sessions.root();
        if (!root) throw new Error("no document is open");
        const bytes = await sessions.snapshot().active.client.exportPaged();
        const { client, handle } = await openDocument(root, bytes, {
          font: await fetchDefaultFont(),
        });
        const { docId } = handle;
        copies.set(docId, {
          key: `copy-${docId}`,
          opened: 0,
          client,
          scope: createDocumentScope(scope),
        });
        return {
          docId,
          exportPaged: () => client.exportPaged(),
          async dispose() {
            copies.delete(docId);
            await client.close();
          },
        };
      },
    },
    dispose() {
      offLoads();
      for (const off of offs) off();
      for (const { client } of copies.values()) client.dispose();
      copies.clear();
      listeners.clear();
    },
  };
}
