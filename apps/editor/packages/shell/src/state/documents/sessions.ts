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

// The documents an editor holds open (editor ADR 1250, decision 4).
//
// A `DocumentSession` is one open document: its engine client and its
// scope, the home of everything the inventory of ADR 1250 gives to a
// document (its handle, selection, camera, the file it saves to, its check
// results…). The registry below keeps them in the order their tabs stand
// and says which one is on screen.
//
// There is always at least one session. An editor that shows nothing holds
// one with no document in it (the empty canvas), and the first document
// opens there, on the editor's own client. Further ones open BESIDE it,
// each with a `DocumentClient` of its own, where the profile allows several
// (`workspace.multipleDocuments`, decision 8) and the body has a document
// row. Everywhere else the registry holds the one session for good and
// every open replaces its document, as ADR 219 describes.
//
// WHAT A SWITCH DOES. Where an edit context is entered it is left first,
// and a module with unfinished work asks: Cancel stays (amendment 2). Then,
// in this order, in one task:
//
//   1. the open gesture ends and every answer still asked for the old
//      document's screen is stale (`documentChanged`);
//   2. the engine is told the active document; every message posted after
//      it addresses the new one;
//   3. the new document's camera goes to the buffer the render worker
//      reads;
//   4. the editor's scope answers document keys from the new session, and
//      React draws it.
//
// Nothing waits for the engine's answer: the message order is the order.

import { useSyncExternalStore } from "react";

import {
  activateDocument,
  closeDocument as closeInEngine,
  newDocumentClient,
  type CanvasClient,
} from "@paged-media/client";

import { interactionCoordinatorOf } from "../../interaction/coordinator";
import { showDocumentCamera } from "../camera-context";
import { documentRecordOf } from "../document-context";
import { commitTypedField } from "../editor-dom";
import { finishToolWork } from "../tool-work";
import { editorRootOf } from "../editor-root";
import {
  createDocumentScope,
  createEmitter,
  documentScoped,
  documentScopeOf,
  editorScopeOf,
  scoped,
  setActiveDocumentScope,
  type Emitter,
  type EditorScope,
} from "../editor-scope";
import type { FeatureId } from "../features";
import { contextsOf } from "../replace-guard";

/** The profile feature that lets an editor hold several documents, as a
 *  profile's `features` names it (decision 8). */
export const MULTIPLE_DOCUMENTS_FEATURE: FeatureId =
  "chrome:workspace.multipleDocuments";

/** Does the profile let several documents open? Opt-in: only its own exact
 *  key counts, never a glob. */
export function allowsSeveralDocuments(
  features: Readonly<Record<string, boolean>> | undefined,
): boolean {
  return features?.[MULTIPLE_DOCUMENTS_FEATURE] === true;
}

/** One open document. */
export interface DocumentSession {
  /** Its own name in the registry, for its whole life: a replaced document
   *  keeps its session's, unlike the engine's `docId`. */
  readonly key: string;
  /** Its number among the documents this editor has opened. */
  readonly opened: number;
  readonly client: CanvasClient;
  readonly scope: EditorScope;
}

export interface DocumentSessionsSnapshot {
  /** In the order of their tabs. */
  readonly open: readonly DocumentSession[];
  readonly active: DocumentSession;
}

/** Why a document leaves the screen: another takes its place, or it goes. */
export type LeaveReason = "switch" | "close";
/** Answers `false` to stay: its work is not in the document, and the person
 *  chose to keep it (editor ADR 1259). */
export type LeaveListener = (reason: LeaveReason) => void | Promise<unknown>;

/** Why the document on screen changed. */
export interface DocumentSwitch {
  readonly from: DocumentSession;
  readonly to: DocumentSession;
}

export interface DocumentSessions {
  /** Has the shell handed over the editor's client? A scope without a shell
   *  (a unit test, a bare command) has no session to open in. */
  attached(): boolean;
  /** The editor's own client: the first document's, and the one whose
   *  messages about the whole session (settings, the engine's state) go to
   *  every document. Null before the shell handed it over. */
  root(): CanvasClient | null;
  /** May a second document open beside the first? */
  multiple(): boolean;
  snapshot(): DocumentSessionsSnapshot;
  subscribe(listener: () => void): () => void;
  byKey(key: string): DocumentSession | null;
  /** The session whose document the engine knows as `docId`. */
  byDocument(docId: string): DocumentSession | null;
  /** Show `key`'s document: at once, or after the edit context entered in
   *  the one on screen has been left. While the screen is held, once it is
   *  let go (`now`: the importer's own document, which it is held for).
   *  Resolves to whether it is the one on screen: not when the user kept
   *  the context, another was asked for meanwhile, or it is held. */
  activate(key: string, options?: { now?: boolean }): Promise<boolean>;
  /** Keep the document on screen until the returned function is called: an
   *  importer builds it through the doors that address the active document,
   *  and a switch under it would send the rest of the file to another. The
   *  last document asked for meanwhile is shown then. `inPlace`: what opens
   *  meanwhile replaces it (a batch, which opens its files one by one in a
   *  document of its own). */
  hold(options?: { inPlace?: boolean }): () => void;
  /** The session the next document opens in: the one on screen when it
   *  holds none, or when the editor holds one document; else a new one
   *  beside, behind the one on screen until it is activated. */
  begin(): DocumentSession;
  /** Let `key`'s document go, without asking: its engine document closes
   *  and its state goes with it. The neighbour is shown when it was on
   *  screen; the last one leaves an empty session. */
  drop(key: string): Promise<void>;
  /** Move `key`'s tab to place `index`. */
  move(key: string, index: number): void;
  /** Before the document on screen leaves it: `listener` finishes what is
   *  under way there (the tool's path, a plugin's pending parts), with that
   *  document still the active one. A switch waits for its promise; a
   *  `close` takes only what it does at once, as the document goes. */
  onLeave(listener: LeaveListener): () => void;
  /** A value typed in a field and not entered goes into the document on
   *  screen, as with a click beside the field, and the person types on. */
  enterTyped(): void;
  /** Finish what is under way in the document on screen, as before a
   *  switch, and stay in it: what a close asks about is then all there.
   *  False when some of it could not go in and the person goes on editing. */
  finish(): Promise<boolean>;
  /** Hear each switch, after it is made. */
  readonly switched: Emitter<DocumentSwitch>;
  /** Hear each session that begins, and each that went. */
  readonly began: Emitter<DocumentSession>;
  readonly ended: Emitter<DocumentSession>;
}

interface Registry extends DocumentSessions {
  attach(client: CanvasClient, multiple: boolean): void;
}

/** The session a document scope belongs to. */
const SESSION = documentScoped("documentSession", () => ({
  current: null as DocumentSession | null,
}));

const SESSIONS = scoped("documentSessions", (editor): Registry => {
  let root: CanvasClient | null = null;
  let several = false;
  let held = 0;
  let inPlace = 0;
  let asked: string | null = null;
  let seq = 0;
  /** The switches asked for: the newest one wins. */
  let turns = 0;
  let state: DocumentSessionsSnapshot;
  const listeners = new Set<() => void>();
  const switched = createEmitter<DocumentSwitch>();
  const began = createEmitter<DocumentSession>();
  const ended = createEmitter<DocumentSession>();
  const leaving = new Set<LeaveListener>();
  /** Let who works in the document on screen finish there. One that fails
   *  has said so itself: it does not keep the user where they are. False
   *  when one of them stays. */
  const leave = async (reason: LeaveReason): Promise<boolean> => {
    // First: a listener starts the tool over, and what it holds would go.
    if (reason === "switch" && !(await finishToolWork(editor))) return false;
    const left = await Promise.allSettled(
      [...leaving].map(async (l) => l(reason)),
    );
    return !left.some((r) => r.status === "fulfilled" && r.value === false);
  };

  const make = (scope: EditorScope, client: CanvasClient): DocumentSession => {
    seq += 1;
    const session = { key: `document-${seq}`, opened: seq, client, scope };
    scope.get(SESSION).current = session;
    return session;
  };
  const publish = (next: DocumentSessionsSnapshot) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const holds = (session: DocumentSession) => {
    const record = documentRecordOf(session.scope);
    const loading = record.loading();
    return record.handle() !== null || (loading !== null && !loading.expected);
  };

  /** Put `next` on screen, with `open` as the sessions left. */
  const show = (
    next: DocumentSession,
    open: readonly DocumentSession[],
  ): void => {
    const from = state.active;
    interactionCoordinatorOf(editor).documentChanged("document-switch");
    if (next.client.openDocument !== null)
      void activateDocument(next.client).catch(() => {
        // The engine stopped, or the document closed under the switch: the
        // failure notice, or the close, says so.
      });
    setActiveDocumentScope(editor, next.scope);
    showDocumentCamera(next.scope, next.client);
    publish({ open, active: next });
    switched.emit({ from, to: next });
  };

  /** Leave what the document on screen has open, then show `key`'s. */
  const turnTo = async (key: string): Promise<boolean> => {
    const turn = ++turns;
    const contexts = contextsOf(state.active.scope);
    // A key switches documents with the focus still in a field: what was
    // typed there is written first, into the document it is about.
    const refocus =
      key === state.active.key
        ? () => {}
        : commitTypedField(editorRootOf(editor));
    if (contexts?.open() && key !== state.active.key) {
      if (!(await contexts.leave().catch(() => false))) return false;
      // What leaving puts back (the docks' tabs, the tool) is drawn first:
      // it is this document's, not the next one's.
      await new Promise((drawn) => setTimeout(drawn, 0));
      if (turn !== turns) return false;
    }
    if (key !== state.active.key && leaving.size > 0) {
      if (!(await leave("switch")) || turn !== turns) return false;
    }
    const next = state.open.find((s) => s.key === key);
    if (!next) return false;
    if (next !== state.active) show(next, state.open);
    // A field of the editor, not of the document left, is typed in on.
    setTimeout(refocus, 0);
    return true;
  };

  // The editor's first session: no document yet.
  const first = make(documentScopeOf(editor), null as never);
  state = { open: [first], active: first };

  return {
    attach(client, multiple) {
      if (root === client && several === multiple) return;
      root = client;
      several = multiple;
      const session = { ...state.active, client };
      session.scope.get(SESSION).current = session;
      publish({
        open: state.open.map((s) => (s.key === session.key ? session : s)),
        active: session,
      });
    },
    attached: () => root !== null,
    root: () => root,
    multiple: () => several && inPlace === 0,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    byKey: (key) => state.open.find((s) => s.key === key) ?? null,
    byDocument: (docId) =>
      state.open.find((s) => s.client?.openDocument === docId) ?? null,
    async activate(key, options) {
      if (held > 0 && !options?.now && holds(state.active)) {
        asked = key;
        return false;
      }
      return turnTo(key);
    },
    hold(options) {
      let mine = true;
      held += 1;
      if (options?.inPlace) inPlace += 1;
      return () => {
        if (!mine) return;
        mine = false;
        held -= 1;
        if (options?.inPlace) inPlace -= 1;
        if (held > 0 || asked === null) return;
        const key = asked;
        asked = null;
        void turnTo(key);
      };
    },
    begin() {
      if (!several || inPlace > 0 || !root || !holds(state.active))
        return state.active;
      const session = make(
        createDocumentScope(editor),
        newDocumentClient(root),
      );
      publish({ ...state, open: [...state.open, session] });
      began.emit(session);
      return session;
    },
    async drop(key) {
      const at = state.open.findIndex((s) => s.key === key);
      const session = state.open[at];
      if (!session) return;
      const rest = state.open.filter((s) => s !== session);
      contextsOf(session.scope)?.clear();
      if (session === state.active) void leave("close");
      if (session !== state.active) {
        publish({ ...state, open: rest });
      } else if (rest.length > 0) {
        show(rest[Math.min(at, rest.length - 1)]!, rest);
      } else if (root) {
        const empty = make(createDocumentScope(editor), root);
        show(empty, [empty]);
      }
      ended.emit(session);
      await closeInEngine(session.client).catch(() => {
        // The engine stopped: there is nothing left to close.
      });
      // Its pages' pictures are object URLs: let them go.
      documentRecordOf(session.scope).resetForNewDocument();
    },
    move(key, index) {
      const session = state.open.find((s) => s.key === key);
      if (!session) return;
      const open = state.open.filter((s) => s !== session);
      open.splice(Math.max(0, Math.min(index, open.length)), 0, session);
      if (open.some((s, i) => s !== state.open[i])) publish({ ...state, open });
    },
    onLeave(listener) {
      leaving.add(listener);
      return () => {
        leaving.delete(listener);
      };
    },
    enterTyped() {
      setTimeout(commitTypedField(editorRootOf(editor)), 0);
    },
    finish() {
      commitTypedField(editorRootOf(editor));
      return leave("switch");
    },
    switched,
    began,
    ended,
  };
});

/** `scope`'s open documents. */
export function documentSessionsOf(scope: EditorScope): DocumentSessions {
  return scope.get(SESSIONS);
}

/** The shell hands over the editor's own client and says whether several
 *  documents may be open. */
export function attachDocumentSessions(
  scope: EditorScope,
  client: CanvasClient,
  multiple: boolean,
): void {
  scope.get(SESSIONS).attach(client, multiple);
}

/** The session of a document's scope (the active one's, for the editor's
 *  own scope); null for a scope no editor gave a session. */
export function documentSessionOf(scope: EditorScope): DocumentSession | null {
  return documentScopeOf(scope).get(SESSION).current;
}

/** The engine's id of the document of `scope`, null when none is open. */
export function documentIdOf(scope: EditorScope): string | null {
  return documentSessionOf(scope)?.client?.openDocument ?? null;
}

/** The open documents, re-read when one opens, goes, moves or is shown. */
export function useDocumentSessions(
  scope: EditorScope,
): DocumentSessionsSnapshot {
  const sessions = documentSessionsOf(editorScopeOf(scope));
  return useSyncExternalStore(
    sessions.subscribe,
    sessions.snapshot,
    sessions.snapshot,
  );
}

/** The document on screen of `editor` now: its session's client and scope.
 *  What a command that awaited reads instead of the editor it was handed,
 *  when it goes on with the document it just opened. */
export function liveDocumentOf(editor: {
  readonly client: CanvasClient;
  readonly scope: EditorScope;
}): { readonly client: CanvasClient; readonly scope: EditorScope } {
  const sessions = documentSessionsOf(editor.scope);
  return sessions.attached() ? sessions.snapshot().active : editor;
}

/** Bring `scope`'s document on screen (a notice's remedy that is about it);
 *  false when it has closed, or the user kept an edit context open. */
export async function showDocumentOf(scope: EditorScope): Promise<boolean> {
  const sessions = documentSessionsOf(scope);
  const session = documentSessionOf(scope);
  if (!session || !sessions.attached()) return true;
  return sessions.byKey(session.key) !== null && sessions.activate(session.key);
}
