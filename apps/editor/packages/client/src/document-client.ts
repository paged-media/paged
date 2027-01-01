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

// Several documents in one editor (editor ADR 1250; engine ADR 1396): a
// `DocumentClient` per open document over the editor's one `CanvasClient`.

import { CanvasClient } from "./client";
import type { DocumentEntry, DocumentHandle } from "./protocol";
import { ClientCore, documentClosed } from "./client-impl/core";

/**
 * One open document of an editor: a `CanvasClient` that names its document
 * on every request and hears only that document's replies and notices
 * (and the session's). It shares the editor's worker, sequence, pending
 * table, fatal state and bridges with the editor's `CanvasClient`, and
 * holds what is the document's own: its edit count and save point, its
 * revision, its undo group and history holds, its gestures, its
 * composition, its selection and its subscribers.
 *
 * The session's faces, colour profiles and settings (view, snap, role,
 * history depth) are shared: one set on any of an editor's clients reaches
 * every open document. {@link registerDocumentFont} gives a face to this
 * document alone. The raw methods of the screen (the camera and gesture
 * buffers, the presenter, `renderPageVelloPng`) act on the active document:
 * {@link activate} makes this one active.
 *
 * Made by {@link openDocument}, {@link openBlankDocument} or
 * {@link documentClientOf}; never constructed.
 */
export class DocumentClient extends CanvasClient {
  /** Never called: {@link adopt} makes a document's client. */
  private constructor() {
    super(undefined as never);
  }

  /** The document's id (a load that replaces the document gives it a new
   *  one), or null once it closed. */
  get docId(): string | null {
    return coreOf(this).openDocId;
  }

  /** Whether the document closed (by {@link close} or elsewhere): every
   *  request rejects at once, and a late answer is dropped. */
  get closed(): boolean {
    return coreOf(this).closed !== null;
  }

  /** Make this document the active one: the one the screen shows, the
   *  gesture buffer moves and the editor's own client addresses. */
  activate(): Promise<void> {
    return activateDocument(this);
  }

  /**
   * Close the document without saving: its model, history, sessions,
   * faces, pictures and scenes go (engine ADR 1396). Its requests still in
   * flight reject at once, and their answers are dropped (editor ADR 1250,
   * decision 3). Closing the active document leaves none active.
   */
  async close(): Promise<void> {
    const core = coreOf(this);
    const doc = core.openDocId;
    if (core.closed) return;
    // A client whose document never opened holds nothing in the engine.
    if (doc === null) return core.forget(documentClosed(null));
    // Sent by the editor's client: this one's requests are dropped next.
    const reply = closeInEngine(core.shared.root, doc);
    core.forget(documentClosed(doc));
    await reply;
  }

  /** Close the document ({@link close}); the editor's worker stays. */
  override dispose(): void {
    this.close().catch(() => undefined);
  }
}

/** The cores of the documents' clients. */
const cores = new WeakMap<CanvasClient, ClientCore>();

function coreOf(client: CanvasClient): ClientCore {
  const core =
    cores.get(client) ??
    (client as unknown as { core: ClientCore | undefined }).core;
  if (!core) throw new Error("not an editor's client");
  return core;
}

/** A document's client of `editor`, for document `docId` (null: one that
 *  opens its document next). */
function adopt(editor: CanvasClient, docId: string | null): DocumentClient {
  if (editor instanceof DocumentClient)
    throw new Error("a document's client cannot hold another document");
  const root = coreOf(editor);
  if (!root.shared?.worker) throw new Error("not a constructed CanvasClient");
  const client = Object.create(DocumentClient.prototype) as DocumentClient;
  const core = new ClientCore(client, root.shared);
  core.openDocId = docId;
  Object.assign(client, {
    coreState: core,
    camera: editor.camera,
    gestureSab: editor.gestureSab,
  });
  cores.set(client, core);
  return client;
}

/** Close `doc` in the engine, asked by `core`. */
async function closeInEngine(core: ClientCore, doc: string): Promise<void> {
  const answer = await core.post({ kind: "closeDocument", payload: { doc } });
  if (answer.kind !== "documentClosed")
    throw new Error(`unexpected reply: ${answer.kind}`);
}

/** Make the document `client` holds the active one ({@link
 *  DocumentClient.activate}), whichever client it is: the editor's own for
 *  the document it opened, or a document's. The request is posted before
 *  this returns, so what is posted next addresses that document. */
export async function activateDocument(client: CanvasClient): Promise<void> {
  const core = coreOf(client);
  const doc = core.openDocId;
  if (doc === null) throw core.closed ?? documentClosed(null);
  const reply = await core.post({ kind: "activateDocument", payload: { doc } });
  if (reply.kind !== "documentActivated")
    throw new Error(`unexpected reply: ${reply.kind}`);
}

/** Close the document `client` holds without saving ({@link
 *  DocumentClient.close}). The editor's own client stays usable: it holds
 *  no document until it opens another. Nothing open: nothing happens. */
export async function closeDocument(client: CanvasClient): Promise<void> {
  if (client instanceof DocumentClient) return client.close();
  const core = coreOf(client);
  const doc = core.openDocId;
  if (doc !== null) await closeInEngine(core, doc);
}

/** A client that opens its document next, beside the editor's open ones:
 *  its `loadDocument` or `newBlankDocument` replaces none. One whose load
 *  failed is let go with {@link DocumentClient.close}. {@link openDocument}
 *  does both steps at once. */
export function newDocumentClient(editor: CanvasClient): DocumentClient {
  return adopt(editor, null);
}

/**
 * Open a document beside the editor's open ones (editor ADR 1250): a load
 * of `bytes` that replaces none, answered with the new document's client.
 * It becomes the active document only when none is ({@link
 * DocumentClient.activate}). Options as `CanvasClient.loadDocument`'s.
 */
export async function openDocument(
  editor: CanvasClient,
  bytes: Uint8Array,
  options: {
    font?: Uint8Array;
    cmykIccProfile?: Uint8Array;
    firstPages?: readonly number[];
  } = {},
): Promise<{ client: DocumentClient; handle: DocumentHandle }> {
  const client = adopt(editor, null);
  try {
    const handle = await client.loadDocument(
      bytes,
      options.font,
      options.cmykIccProfile,
      options.firstPages ? { firstPages: options.firstPages } : {},
    );
    return { client, handle };
  } catch (err) {
    coreOf(client).forget(err instanceof Error ? err : new Error(String(err)));
    throw err;
  }
}

/** {@link openDocument} for a new blank document (as
 *  `CanvasClient.newBlankDocument`). */
export async function openBlankDocument(
  editor: CanvasClient,
  widthPt: number,
  heightPt: number,
  options: { font?: Uint8Array; pages?: number; facingPages?: boolean } = {},
): Promise<{ client: DocumentClient; handle: DocumentHandle }> {
  const client = adopt(editor, null);
  try {
    const handle = await client.newBlankDocument(
      widthPt,
      heightPt,
      options.font,
      { pages: options.pages, facingPages: options.facingPages },
    );
    return { client, handle };
  } catch (err) {
    coreOf(client).forget(err instanceof Error ? err : new Error(String(err)));
    throw err;
  }
}

/**
 * The client of document `docId`, open in `editor`'s engine: the one
 * already made for it, or a new one (the document the editor's own client
 * opened, say). It hears that document's notices from now on; its edit
 * count and revision start here.
 */
export function documentClientOf(
  editor: CanvasClient,
  docId: string,
): DocumentClient {
  const root = coreOf(editor);
  for (const core of root.shared.documents) {
    if (core.openDocId === docId) return core.client as DocumentClient;
  }
  return adopt(editor, docId);
}

/**
 * Await `hook` before a PDF export begins, from whichever of `editor`'s
 * clients (the one asked is handed over): the editor puts the modules' open
 * work into the document here, since a PDF is drawn from the document
 * (editor ADR 1259). A rejection refuses the export with its reason.
 */
export function setBeforePdfExport(
  editor: CanvasClient,
  hook: (client: CanvasClient) => Promise<void>,
): void {
  coreOf(editor).shared.beforePdfExport = hook;
}

/** How many messages the engine has sent `editor`. A count that stands
 *  still says the engine has nothing left to answer, or is at one long
 *  piece of work; one that grows says whoever waits is being served. */
export function engineAnswers(editor: CanvasClient): number {
  return coreOf(editor).shared.answers;
}

/** The documents open in `editor`'s engine, in the order they opened, and
 *  the active one. */
export async function listDocuments(
  editor: CanvasClient,
): Promise<{ docs: DocumentEntry[]; active: string | null }> {
  const core = coreOf(editor);
  const reply = await core.post({ kind: "requestDocuments" });
  if (reply.kind !== "documents")
    throw new Error(`unexpected reply: ${reply.kind}`);
  return { docs: reply.payload.docs, active: reply.payload.active ?? null };
}
