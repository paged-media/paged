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

// The documents of an embedded editor, as its host's handle names them
// (editor ADR 1250, decision 8). Where the profile switches
// `workspace.multipleDocuments` on, the host opens further documents beside
// the first, lists them, shows one and closes one; everywhere else the
// editor holds one document and `open` and `close` refuse.
//
// A document's id here is its tab's: it stays while a checkpoint or a
// layout variant takes the document's place, so a host that saves by it
// keeps writing the same record. (`JobToken.docId` is the engine's id,
// which each load renews.)
//
// The job (editor ADR 1253) has a document of its own among them. It stays
// the job's while the customer is in another tab: the proof, the values and
// the submission are read there, and a host's next `load` replaces that
// document and no other the customer has open.

import {
  onDocumentChange,
  type CanvasClient,
  type DocumentChange,
} from "@paged-media/client";
import {
  closeDocumentTab,
  documentNames,
  documentNeedsSave,
  documentRecordOf,
  documentSessionOf,
  documentSessionsOf,
  kindDocumentOf,
  kindRecoveryCopy,
  moduleDocumentOf,
  onDocumentNames,
  onModuleRevision,
  openDocumentFile,
  MULTIPLE_DOCUMENTS_FEATURE,
  type DocumentSession,
  type PagedEditor,
} from "@paged-media/shell";
import type { Strings } from "@paged-media/strings";

import { formStore, type FormState } from "../panels/data/template/form-state";
import { bytesOf } from "./config";
import type { Opened } from "./job";
import { editorError, invalidConfig, notPermitted } from "./errors";
import { revisionIn } from "./revision";

/** One open document of an editor that holds several. */
export interface OpenDocument {
  /** The id `activate` and `close` take. */
  readonly id: string;
  /** The name its tab shows. */
  readonly name: string;
  /** Is it the one on screen: what `save`, `exportPdf` and the field
   *  methods act on. */
  readonly active: boolean;
  /** Has it changes that are not saved. */
  readonly unsaved: boolean;
}

/** A document the host hands over. */
export interface DocumentFile {
  bytes: Uint8Array;
  name?: string;
}

export interface HostDocuments {
  /** Does this editor hold several? */
  several(): boolean;
  /** The document on screen. */
  active(): DocumentSession;
  list(): readonly OpenDocument[];
  open(file: DocumentFile): Promise<{ id: string }>;
  activate(id: string): Promise<boolean>;
  close(id: string, options?: { discard?: boolean }): Promise<boolean>;
  /** Hear a document that opened, went, was shown or was renamed. */
  onChange(listener: (documents: readonly OpenDocument[]) => void): () => void;
}

const refuse = (what: string) =>
  notPermitted(
    what,
    `the editor's profile holds one document (its feature "${MULTIPLE_DOCUMENTS_FEATURE}" is off)`,
  );

/** Where a load says what went wrong, kept for the refusal. */
export function listening() {
  const said: string[] = [];
  return {
    said,
    sinks: {
      setStatus: () => {},
      pushWarning: (w: string) => {
        said.push(w);
        console.warn(`[paged editor] ${w}`);
      },
    },
  };
}

const fileOf = (file: DocumentFile) =>
  new File([file.bytes.slice()], file.name ?? "document.paged");

/** The id of the document `session` holds: the engine's, or that of a
 *  document its application keeps itself (editor ADR 1266). */
const documentIdIn = ({ scope }: DocumentSession): string | null =>
  kindDocumentOf(scope)?.key ?? documentRecordOf(scope).handle()?.docId ?? null;

export function createHostDocuments(
  paged: PagedEditor,
  strings: Strings,
): HostDocuments {
  const sessions = documentSessionsOf(paged.scope);
  /** A tab that is still opening its first document is not one yet. */
  const opened = () =>
    sessions.snapshot().open.filter((s) => documentIdIn(s) !== null);
  const list = (): readonly OpenDocument[] => {
    const names = documentNames(paged.scope, strings);
    const { active } = sessions.snapshot();
    return opened().map((s) => ({
      id: s.key,
      name: names.get(s.key) ?? "",
      active: s.key === active.key,
      unsaved: documentNeedsSave(s.scope),
    }));
  };
  return {
    several: () => sessions.multiple(),
    active: () => sessions.snapshot().active,
    list,
    async open(given) {
      if (!sessions.multiple()) throw refuse("Opening a document beside");
      const bytes = bytesOf(given?.bytes);
      if (!bytes)
        throw invalidConfig(
          "bytes",
          "the file's bytes: a Uint8Array or an ArrayBuffer",
        );
      const file = { ...given, bytes };
      const { said, sinks } = listening();
      const { landed, scope } = await openDocumentFile(
        paged,
        fileOf(file),
        sinks,
      );
      const session = documentSessionOf(scope);
      if (!landed || !session)
        throw editorError(
          "documentRejected",
          `The document "${file.name ?? "document.paged"}" did not open${said.length > 0 ? ` (${said.join("; ")})` : ""}.`,
        );
      return { id: session.key };
    },
    activate: async (id) =>
      sessions.byKey(id) !== null && sessions.activate(id),
    async close(id, options) {
      if (!sessions.multiple()) throw refuse("Closing a document");
      if (!sessions.byKey(id)) return false;
      if (!options?.discard) return closeDocumentTab(paged, id);
      await sessions.drop(id);
      return true;
    },
    onChange(listener) {
      const key = (documents: readonly OpenDocument[]) =>
        JSON.stringify(documents.map((d) => [d.id, d.name, d.active]));
      let last = key(list());
      return onDocumentNames(paged.scope, () => {
        const now = list();
        const next = key(now);
        if (next === last) return;
        last = next;
        listener(now);
      });
    },
  };
}

/** The document the active job is about. */
export interface JobDocument {
  /** Its engine client, of the moment it is read. */
  readonly client: CanvasClient;
  /** Is `id` its document? */
  is(id: string): boolean;
  /** Its id, null while there is none; and the number of its latest change,
   *  an application's own document's as much as the engine's. */
  docId(): string | null;
  revision(): number;
  /** A file of an application's document as it is now, to put it back from;
   *  null when there is none, or it cannot be written. */
  keep(): Promise<{ bytes: Uint8Array; name: string } | null>;
  pages(): readonly string[];
  /** Put a file in its place; a job whose document the customer closed
   *  opens as a new one. Resolves to whether the file opened, and what
   *  the load said when it did not. */
  open(file: { bytes: Uint8Array; name: string }): Promise<Opened>;
  /** What its form shows beside the document. */
  form(): FormState;
  /** Hear what its form shows change. */
  watchForm(listener: () => void): () => void;
  /** Hear the changes of the job's document, whichever that is. What
   *  changed is the engine's to say. */
  watch(listener: (change?: DocumentChange) => void): () => void;
  dispose(): void;
}

const both = (a: () => void, b: () => void) => () => {
  a();
  b();
};

export function createJobDocument(paged: PagedEditor): JobDocument {
  const sessions = documentSessionsOf(paged.scope);
  const listeners = new Set<(change?: DocumentChange) => void>();
  let at = sessions.snapshot().active;
  const listen = () =>
    both(
      onDocumentChange(at.client, (change) => {
        if (moduleDocumentOf(at.scope)) return;
        for (const l of [...listeners]) l(change);
      }),
      onModuleRevision(at.scope, () => {
        for (const l of [...listeners]) l();
      }),
    );
  const formListeners = new Set<() => void>();
  const listenToForm = () =>
    formStore(at.scope).subscribe(() => {
      for (const l of [...formListeners]) l();
    });
  let off = listen();
  let offForm = listenToForm();
  const move = (to: DocumentSession) => {
    if (to.key === at.key) return;
    off();
    offForm();
    at = to;
    off = listen();
    offForm = listenToForm();
  };
  return {
    get client() {
      return at.client;
    },
    is: (id) => at.key === id,
    docId: () => kindDocumentOf(at.scope)?.key ?? at.client.openDocument,
    revision: () => revisionIn(at),
    async keep() {
      const doc = kindDocumentOf(at.scope);
      if (!doc) return null;
      const file = await kindRecoveryCopy(doc).catch(() => null);
      if (!file) return null;
      const { bytes, extension } = file;
      const title = doc.name?.replace(/\.[^.]+$/, "") ?? "document";
      return { bytes, name: `${title}${extension}` };
    },
    pages: () => documentRecordOf(at.scope).handle()?.pageIds ?? [],
    form: () => formStore(at.scope).get(),
    watchForm(listener) {
      formListeners.add(listener);
      return () => {
        formListeners.delete(listener);
      };
    },
    async open(file) {
      const mine = sessions.byKey(at.key) !== null;
      // Replacing the document on screen when the job's is behind it would
      // take the customer's other work: the job's comes forward first.
      if (mine && !(await sessions.activate(at.key))) return { landed: false };
      const { said, sinks } = listening();
      const { landed, scope } = await openDocumentFile(
        paged,
        fileOf(file),
        sinks,
        { replace: mine },
      );
      const session = documentSessionOf(scope);
      if (landed && session) {
        move(session);
        formStore(at.scope).belongTo(at.client.openDocument);
      }
      return {
        landed,
        ...(!landed && said.length > 0 ? { why: said.join("; ") } : {}),
      };
    },
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      off();
      offForm();
      formListeners.clear();
      listeners.clear();
    },
  };
}
