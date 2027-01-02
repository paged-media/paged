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

// Several documents open in the headless host (ADR 1117). One engine holds
// them, as the editor's does, so a bundle's tests can play the one thing a
// single document cannot show: a user who switches to another document and
// comes back while the bundle holds state, or work in flight, for the first.

import type { DocumentOpenedEvent, PagedEditor } from "@paged-media/plugin-api";

import type {
  ActiveDocumentEvent,
  OpenDocumentsBackend,
} from "./open-documents.js";

/** `HeadlessHost.documents`. Ids are the engine's (`activeId()`). */
export interface HeadlessDocuments {
  /** The documents open, in the order they were opened. */
  list(): readonly string[];
  activeId(): string | null;
  /** Open `bytes` beside the open documents and show them, as the editor
   *  does where several documents may be open: `document.onWillSave` runs
   *  for the one left first. Resolves to the new document's id. */
  openBeside(bytes: Uint8Array): Promise<string>;
  /** Switch to an open document, as the user's click on its tab does. */
  show(docId: string): Promise<void>;
  /** Close an open document without asking; its neighbour is shown. */
  close(docId: string): Promise<void>;
}

/** What the harness lends: its editor, and the engine's messages. */
export interface HeadlessDocumentsDeps {
  editor: PagedEditor;
  /** Load `bytes` beside the open documents; the handle, or a throw. */
  add(bytes: Uint8Array): DocumentOpenedEvent;
  /** The document its message is addressed to, as a file. */
  bytes(): Promise<Uint8Array>;
  /** The engine's reply to a message about documents. */
  ask(kind: string, payload: unknown): { kind: string };
  /** Run `work` with every message it sends addressed to `docId`. */
  addressed<T>(docId: string, work: () => T): T;
  /** The document on screen changed: what the harness keeps for it goes. */
  shown(docId: string | null): void;
  /** `document.onWillSave`'s listeners. */
  settle(): Promise<unknown>;
}

export interface HeadlessDocumentsHandle {
  surface: HeadlessDocuments;
  backend: OpenDocumentsBackend;
  /** A document was loaded in the place of the one on screen. */
  replaced(opened: DocumentOpenedEvent): void;
}

export function createHeadlessDocuments(
  deps: HeadlessDocumentsDeps,
): HeadlessDocumentsHandle {
  const open = new Map<string, DocumentOpenedEvent>();
  /** `documents.withCopy`'s, which no list names. */
  const copies = new Set<string>();
  const listeners = new Set<(e: ActiveDocumentEvent) => void>();
  let active: string | null = null;

  const become = (docId: string | null, returning: boolean) => {
    const previousId = active;
    active = docId;
    deps.shown(docId);
    const handle = docId === null ? null : open.get(docId)!;
    const opened =
      handle && returning ? { ...handle, returning: true as const } : handle;
    for (const l of [...listeners]) l({ docId, previousId, opened });
  };
  const known = (docId: string) => {
    if (!open.has(docId)) throw new Error(`no open document "${docId}"`);
  };
  const engineShows = (docId: string) => {
    const reply = deps.ask("activateDocument", { doc: docId });
    if (reply.kind !== "documentActivated")
      throw new Error(`unexpected reply: ${reply.kind}`);
  };
  const activate = (docId: string) => {
    engineShows(docId);
    become(docId, true);
  };

  /** The editor over one open document. Its client's messages name the
   *  document; the direct lanes, which address the one on screen, are left
   *  out, so the SDK takes the message lane. */
  const editorOf = (docId: string): PagedEditor | null => {
    if (!open.has(docId) && !copies.has(docId)) return null;
    const client = new Proxy(deps.editor.client, {
      get(target, key, receiver) {
        const member: unknown = Reflect.get(target, key, receiver);
        if (typeof member !== "function") return member;
        return (...args: unknown[]) =>
          deps.addressed(docId, () => Reflect.apply(member, target, args));
      },
    });
    return {
      ...deps.editor,
      client,
      parts: undefined,
      images: undefined,
      mutateWithBytes: undefined,
      amendWithBytes: undefined,
    };
  };

  return {
    replaced(opened) {
      if (active !== null) open.delete(active);
      open.set(opened.docId, opened);
      become(opened.docId, false);
    },
    backend: {
      activeId: () => active,
      editorOf,
      onDidChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async copy() {
        const { docId } = deps.add(await deps.bytes());
        copies.add(docId);
        return {
          docId,
          exportPaged: () => deps.addressed(docId, () => deps.bytes()),
          async dispose() {
            copies.delete(docId);
            deps.ask("closeDocument", { doc: docId });
          },
        };
      },
    },
    surface: {
      list: () => [...open.keys()],
      activeId: () => active,
      async openBeside(bytes) {
        if (active !== null) await deps.settle();
        const opened = deps.add(bytes);
        open.set(opened.docId, opened);
        engineShows(opened.docId);
        become(opened.docId, false);
        return opened.docId;
      },
      async show(docId) {
        known(docId);
        if (docId === active) return;
        await deps.settle();
        activate(docId);
      },
      async close(docId) {
        known(docId);
        const ids = [...open.keys()];
        const next = ids[ids.indexOf(docId) + 1] ?? ids[ids.indexOf(docId) - 1];
        open.delete(docId);
        deps.ask("closeDocument", { doc: docId });
        if (docId !== active) return;
        if (next === undefined) become(null, false);
        else activate(next);
      },
    },
  };
}
