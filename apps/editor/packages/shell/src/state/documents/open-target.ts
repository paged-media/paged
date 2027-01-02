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

// Where the next document opens (editor ADR 1250, decision 4): every path
// that loads one — File ▸ New and Open…, a drop, the library, Open recent,
// a recovered copy, a plugin's document, a host's — goes through
// `openDocumentIn`. Where the editor holds several documents the new one
// opens beside the others, behind the one on screen until its first page
// is there; a load that fails or is refused leaves nothing behind, and the
// document on screen never heard of it. Everywhere else it replaces the
// open document, as before.

import type { CanvasClient, DocumentHandle } from "@paged-media/client";

import { documentRecordOf, type DocumentRecord } from "../document-context";
import type { DocumentLoaderCallbacks } from "../document-loader";
import { editorScopeOf, scoped, type EditorScope } from "../editor-scope";
import type { PagedEditor } from "../paged-editor";
import {
  confirmReplace,
  replaceDeclinedError,
  resolveContexts,
  type DirtySource,
  type ReplaceRequest,
} from "../replace-guard";
import { documentSessionsOf, type DocumentSession } from "./sessions";

/** Where a load says what it is doing. */
export interface OpenSinks {
  /** The size of a blank page made to hold a file that only adds content:
   *  the profile's. Absent: US Letter. */
  defaultSizePt?: readonly [number, number];
  setStatus: (s: string) => void;
  pushWarning: (w: string) => void;
}

/** The document a load opens into, and how it reports there. */
export interface OpenTarget {
  readonly client: CanvasClient;
  readonly scope: EditorScope;
  /** Is the document opened beside the open ones? */
  readonly beside: boolean;
  /** The loader's callbacks, written to this document's record. */
  callbacks(
    sinks: OpenSinks,
    extra?: Partial<DocumentLoaderCallbacks>,
  ): DocumentLoaderCallbacks;
}

/** What came of an open. */
export interface OpenOutcome<T> {
  readonly result: T;
  readonly client: CanvasClient;
  readonly scope: EditorScope;
  /** A document landed there. */
  readonly landed: boolean;
}

/** The document setters a live editor carries. */
type Setters = Pick<
  DocumentRecord,
  | "setHandle"
  | "setSourceName"
  | "setLoading"
  | "setSnapshots"
  | "setSnapshotsReady"
  | "resetForNewDocument"
>;

/** The opens begun, per editor: the newest one takes the screen. */
const OPENS = scoped("documentOpens", () => ({ newest: 0 }));

function callbacksOf(
  scope: EditorScope,
  setters: Setters,
  sinks: OpenSinks,
  landed: (handle: DocumentHandle) => void,
  extra: Partial<DocumentLoaderCallbacks>,
): DocumentLoaderCallbacks {
  return {
    setHandle: (handle) => {
      setters.setHandle(handle);
      if (handle) landed(handle);
    },
    setSourceName: setters.setSourceName,
    setLoading: setters.setLoading,
    setSnapshotsReady: setters.setSnapshotsReady,
    addSnapshot: (pageId, url) =>
      setters.setSnapshots((prev) => {
        const next = new Map(prev);
        next.set(pageId, url);
        return next;
      }),
    resetForNewDocument: setters.resetForNewDocument,
    setStatus: sinks.setStatus,
    pushWarning: sinks.pushWarning,
    scope,
    ...extra,
  };
}

/**
 * Open a document with `run` (a loader call) where the next one belongs.
 * `replace` loads over the document on screen whatever the editor allows (a
 * host's `load`); `now` shows the new one even while the screen is held
 * (the importer it is held for); `background` leaves it behind the one on
 * screen.
 */
export async function openDocumentIn<T>(
  editor: Pick<PagedEditor, "client" | "scope" | "document">,
  run: (target: OpenTarget) => Promise<T>,
  options: { replace?: boolean; now?: boolean; background?: boolean } = {},
): Promise<OpenOutcome<T>> {
  const sessions = documentSessionsOf(editor.scope);
  const opens = editor.scope.get(OPENS);
  const open = options.background ? 0 : ++opens.newest;
  const shown = sessions.snapshot().active;
  const session: DocumentSession | null = !sessions.attached()
    ? null
    : options.replace
      ? shown
      : sessions.begin();
  const beside = session !== null && session !== shown;
  const client = session?.client ?? editor.client;
  const scope = session?.scope ?? editor.scope;
  const setters = session ? documentRecordOf(scope) : editor.document;
  const before = client.openDocument;
  let shownNow: Promise<boolean> | null = null;
  const landed = () => {
    if (beside && !options.background && open === opens.newest)
      shownNow ??= sessions.activate(session.key, { now: options.now });
  };
  try {
    const result = await run({
      client,
      scope,
      beside,
      callbacks: (sinks, extra = {}) =>
        callbacksOf(scope, setters, sinks, landed, extra),
    });
    // The importer's next call must find its document on screen.
    if (options.now && shownNow && !(await shownNow))
      throw replaceDeclinedError();
    // A load the user cancelled while it composed has closed its document.
    const now = client.openDocument;
    return { result, client, scope, landed: now !== null && now !== before };
  } finally {
    // Nothing landed: the tab of the load that failed goes again.
    if (beside && documentRecordOf(scope).handle() === null)
      await sessions.drop(session.key);
  }
}

/**
 * The question before a document opens (ADR 230). One that opens beside the
 * others replaces nothing: only an edit context with unfinished work asks,
 * since the new document takes the screen. Else it is the replace question. Resolves `true` when the open may go on.
 */
export function confirmOpen(
  scope: EditorScope,
  client: DirtySource,
  request: ReplaceRequest,
): Promise<boolean> {
  if (documentSessionsOf(editorScopeOf(scope)).multiple())
    return resolveContexts(scope);
  return confirmReplace(scope, client, request);
}
