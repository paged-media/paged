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

// The recovery journal, as one editor uses it (editor ADR 1204; the UX
// strategy's §6.2; interaction spec UXI-MUT-008 to UXI-MUT-010). The
// journal itself is the repository package's (`recovery.ts`); the app
// begins this editor's session and hands it over (`attachRecovery`), with
// the checkpoints an earlier session left behind. From here:
//
//   · `writeCheckpoint` keeps the open document's unsaved work in the
//     session (the controller calls it when editing pauses, every N
//     operations, when the page is hidden, and before the document is
//     replaced);
//   · `purgeCheckpoints` drops it once the work is saved or the document
//     is closed;
//   · the offers (`recoveryOffers`) are what the prompt shows: Restore
//     recovered work, Compare with the saved document, Discard.
//
// Restoring NEVER overwrites the source (UXI-MUT-010): the copy opens as a
// new document, "<name> (recovered)", tied to no file and to no library
// document, so its first save makes a new library document and a new file.
// Until it is saved the replace question and the unload guard treat it as
// unsaved work, and the journal keeps it.

import type {
  DocumentOrigin,
  RecoveryCheckpoint,
  RecoveryDocument,
  RecoveryJournal,
  RecoverySession,
  CheckpointReason,
} from "@paged-media/repository";
import type { CanvasClient } from "@paged-media/client";
import { t } from "@paged-media/strings";

import { loadDocumentFile } from "./document-loader";
import { openInApplication } from "./commands/application-files";
import {
  adoptKindDocument,
  applicationOf,
  documentsAsked,
  kindDocumentOf,
  kindRecoveryCopy,
  moduleDocumentOf,
  whenDocumentKind,
} from "./documents/document-kind";
import { confirmOpen, openDocumentIn } from "./documents/open-target";
import { documentIdOf } from "./documents/sessions";
import {
  documentScoped,
  documentScopeOf,
  scoped,
  type EditorScope,
} from "./editor-scope";
import { currentLibraryDocument } from "./library-document";
import { RECOVERY } from "./messages";
import { operationFeedbackOf } from "./operation-feedback";
import { getOpenFileHandle } from "./open-file-handle";
import type { PagedEditor } from "./paged-editor";
import {
  draftRevision,
  putBackDraft,
  takeDraft,
  type ContextDoor,
} from "./recovery-draft";
import {
  declareNextOrigin,
  documentNeedsSave,
  saveStateOf,
} from "./save-status";

/** What the app hands over when it begins this editor's session. */
export interface RecoveryAttachment {
  journal: RecoveryJournal;
  /** The session of the first document that keeps a copy; each further
   *  open document begins one of its own (editor ADR 1250). */
  session: RecoverySession;
  /** The identity of the open document `docId` (editor ADR 264). */
  identify(docId: string | null): { key: string; stable: boolean };
  /** Checkpoints of sessions that ended without a clean close, newest
   *  first, each claimed for this editor (`release` gives it back). */
  offers: { checkpoint: RecoveryCheckpoint; release(): void }[];
}

/** What the editor keeps for all its documents: the journal and what
 *  earlier sessions left. */
interface JournalState {
  attachment: RecoveryAttachment | null;
  /** The attachment's session is still nobody's. */
  spare: boolean;
  /** The sessions of the open documents. */
  readonly sessions: Set<RecoverySession>;
  offers: { checkpoint: RecoveryCheckpoint; release(): void }[];
  /** This browser keeps no journal for the page, though one was wanted. */
  unavailable: boolean;
  /** The user was told that. */
  told: boolean;
  readonly listeners: Set<() => void>;
}

const JOURNAL = scoped("recoveryJournal", (): JournalState => ({
  attachment: null,
  unavailable: false,
  told: false,
  spare: false,
  sessions: new Set(),
  offers: [],
  listeners: new Set(),
}));

/** One open document's copies (editor ADR 1250, row 33). */
interface RecoveryState {
  /** Its journal session, under a lock of its own: one document's crash
   *  copy never waits for, or goes with, another's. Begun with its first
   *  copy. */
  session: Promise<RecoverySession> | null;
  /** The edit mark the newest checkpoint holds, so an unchanged document
   *  is not written again. */
  checkpointMark: number | null;
  /** The revision of the unapplied work it holds (0: none). */
  draftMark: number;
  /** The edit mark at the document's last save (or its opening): the
   *  edits a checkpoint holds count from here. */
  baseMark: number;
  writing: Promise<RecoveryCheckpoint | null> | null;
  /** Why the newest work has no copy, once the user was told. */
  gap: Exclude<RecoveryGap, "unavailable"> | null;
  /** The newest checkpoint of the open document the journal confirmed
   *  (Direct Layout 13.25: Editing stopped names it). */
  point: RecoveryPoint | null;
  /** Bumped by every purge: a checkpoint whose export started before one
   *  is not written after it (it would hold work that was just saved). */
  generation: number;
  readonly listeners: Set<() => void>;
}

/**
 * A document's copies follow its save state, synchronously (a React effect
 * would run too late for a restore, which keeps its copy right after it
 * opens): another document opening in its place purges the checkpoints of
 * the one it replaced (that one was saved, or the user chose not to save
 * it), and a save that left the document clean purges them too (the work is
 * in the library, the file or a download).
 */
const STATE = documentScoped("recovery", (scope): RecoveryState => {
  const store = saveStateOf(scope);
  let openedAt = store.get().document?.openedAt ?? null;
  let savedAt = store.get().saved?.at ?? null;
  store.subscribe(() => {
    const now = store.get();
    const opened = now.document?.openedAt ?? null;
    const saved = now.saved?.at ?? null;
    if (opened !== openedAt) {
      openedAt = opened;
      savedAt = saved;
      scope.get(STATE).gap = null;
      void purgeCheckpoints(scope);
      return;
    }
    if (saved !== savedAt) {
      savedAt = saved;
      if (saved !== null && !now.dirty) void purgeCheckpoints(scope);
    }
  });
  return {
    session: null,
    checkpointMark: null,
    draftMark: 0,
    baseMark: 0,
    writing: null,
    gap: null,
    point: null,
    generation: 0,
    listeners: new Set(),
  };
});

function changed(st: { readonly listeners: ReadonlySet<() => void> }): void {
  for (const l of [...st.listeners]) l();
}

/** The journal session `st`'s document writes to, begun when it first
 *  does. */
function sessionFor(
  journal: JournalState,
  attachment: RecoveryAttachment,
  st: RecoveryState,
): Promise<RecoverySession> {
  if (st.session) return st.session;
  if (journal.spare) {
    journal.spare = false;
    st.session = Promise.resolve(attachment.session);
    return st.session;
  }
  const begun = attachment.journal.begin().then((session) => {
    journal.sessions.add(session);
    return session;
  });
  st.session = begun;
  begun.catch(() => {
    if (st.session === begun) st.session = null;
  });
  return begun;
}

/** `scope`'s document closed: its session ends with it, and its copies
 *  go. */
export async function endDocumentRecovery(scope: EditorScope): Promise<void> {
  const journal = scope.get(JOURNAL);
  const st = scope.get(STATE);
  const held = st.session;
  st.session = null;
  st.generation += 1;
  st.point = null;
  changed(st);
  if (!held) return;
  await held
    .then((session) => {
      journal.sessions.delete(session);
      return session.end();
    })
    .catch((err: unknown) => {
      console.warn("recovery: could not end a document's session:", err);
    });
}

/** The app began this editor's session (and found `offers`). Returns the
 *  clean close: every open document's checkpoints go and their locks are
 *  let go. From here each open document keeps its own copies. */
export function attachRecovery(
  scope: EditorScope,
  attachment: RecoveryAttachment,
): RecoveryClose {
  const journal = scope.get(JOURNAL);
  journal.attachment = attachment;
  journal.spare = true;
  journal.sessions.add(attachment.session);
  journal.offers = [...attachment.offers];
  // The document open now follows its save state from here.
  scope.get(STATE);
  changed(journal);
  return async (options = {}) => {
    if (journal.attachment !== attachment) return;
    for (const o of journal.offers) o.release();
    journal.offers = [];
    journal.attachment = null;
    const sessions = [...journal.sessions];
    journal.sessions.clear();
    changed(journal);
    // An editor whose engine stopped keeps its copies for the next start
    // (Direct Layout 13.25): its unsaved work was never saved.
    await Promise.all(
      sessions.map((session) =>
        options.keep ? session.leave() : session.end(),
      ),
    );
  };
}

/** How an editor's recovery session closes as the editor is disposed:
 *  one whose engine stopped keeps its copies, to be offered at the next
 *  start (its host's restart, or a reload); any other closes cleanly
 *  (Direct Layout 13.25). */
export function recoveryCloseFor(
  client: Pick<CanvasClient, "failure"> | null,
): { keep: boolean } {
  return { keep: client?.failure != null };
}

/** How an editor's recovery session closes: cleanly (its checkpoints go),
 *  or, with `keep`, leaving them to be offered at the next start. */
export type RecoveryClose = (options?: { keep?: boolean }) => Promise<void>;

/** Is a journal kept for this editor? */
export function recoveryAttached(scope: EditorScope): boolean {
  return scope.get(JOURNAL).attachment !== null;
}

/** A recovery copy of the open document the journal confirmed: when it
 *  was kept and the unsaved changes it holds. */
export interface RecoveryPoint {
  readonly at: number;
  readonly edits: number;
  /** The document's revision the copy holds (the edits since it was
   *  opened, as the save dialogs count it), when the client counts it. */
  readonly revision: number | null;
}

/** What `scope`'s editor can say about getting its unsaved work back: no
 *  journal kept, none confirmed yet, or the newest confirmed copy. A
 *  `useSyncExternalStore` source (the snapshot is stable until it
 *  changes). */
export interface RecoveryPointView {
  subscribe(listener: () => void): () => void;
  current(): RecoveryPoint | "none" | "not-kept";
}

export function recoveryPoint(scope: EditorScope): RecoveryPointView {
  const journal = scope.get(JOURNAL);
  const st = scope.get(STATE);
  return {
    subscribe(listener) {
      journal.listeners.add(listener);
      st.listeners.add(listener);
      return () => {
        journal.listeners.delete(listener);
        st.listeners.delete(listener);
      };
    },
    current: () =>
      journal.attachment === null ? "not-kept" : (st.point ?? "none"),
  };
}

/** Why unsaved work has no recovery copy: this browser keeps none for the
 *  page, the document is larger than a copy may be, the work not applied yet
 *  does not fit beside it, or the browser's storage refused the last one. */
export type RecoveryGap =
  "unavailable" | "too-large" | "draft-too-large" | "refused";

/** This editor was to keep a journal and the browser does not let it (no
 *  locks, no private file system, storage refused). The user is told once,
 *  when there is work to protect. */
export function recoveryUnavailable(scope: EditorScope): void {
  const journal = scope.get(JOURNAL);
  journal.unavailable = true;
  changed(journal);
}

/** Why the newest unsaved work of `scope`'s document has no recovery copy,
 *  or null: it has one, none was tried yet, or none is wanted. A
 *  `useSyncExternalStore` source. */
export function recoveryGap(scope: EditorScope): {
  subscribe(listener: () => void): () => void;
  current(): RecoveryGap | null;
} {
  const journal = scope.get(JOURNAL);
  const st = scope.get(STATE);
  return {
    subscribe: recoveryPoint(scope).subscribe,
    current: () => (journal.unavailable ? "unavailable" : st.gap),
  };
}

/** The checkpoints offered for recovery, oldest question first. */
export interface RecoveryOffers {
  subscribe(listener: () => void): () => void;
  current(): RecoveryCheckpoint | null;
  /** All of them, the one asked about first. */
  list(): readonly RecoveryCheckpoint[];
}

export function recoveryOffers(scope: EditorScope): RecoveryOffers {
  const st = scope.get(JOURNAL);
  return {
    subscribe(listener) {
      st.listeners.add(listener);
      return () => {
        st.listeners.delete(listener);
      };
    },
    current: () => st.offers[0]?.checkpoint ?? null,
    list: () => st.offers.map((o) => o.checkpoint),
  };
}

/** The document a checkpoint of the open document is a copy of. */
function describeOpenDocument(
  scope: EditorScope,
  attachment: RecoveryAttachment,
  name: string,
  extension: string | undefined,
): RecoveryDocument {
  const state = saveStateOf(scope).get();
  const library = currentLibraryDocument(scope);
  const file = getOpenFileHandle(scope);
  const identity = attachment.identify(documentIdOf(scope));
  return {
    key: identity.key,
    stable: identity.stable,
    name,
    source: library
      ? { kind: "library", documentId: library.id }
      : file
        ? { kind: "file", name: file.name }
        : { kind: "none" },
    openedAt: state.document?.openedAt ?? Date.now(),
    savedAt: state.saved?.at ?? null,
    ...inApplication(scope, extension),
  };
}

const inApplication = (scope: EditorScope, extension?: string) => {
  const id = applicationOf(scope)?.id;
  if (id === undefined) return {};
  // A document of the application's kind that the engine holds is kept as
  // its pages.
  const format = extension ? undefined : kindDocumentOf(scope)?.format.id;
  return {
    application: {
      id,
      ...(extension ? { extension } : {}),
      ...(format ? { format } : {}),
    },
  };
};

/** Is `checkpoint` this editor's to offer? An application has its own
 *  documents, and the editor of Paged documents those of no application. */
export const offersCheckpoint = (
  scope: EditorScope,
  checkpoint: RecoveryCheckpoint,
): boolean => checkpoint.document.application?.id === applicationOf(scope)?.id;

/** The open document was saved, or another one opened: its edits count
 *  from `mark` now. */
export function resetEditBase(scope: EditorScope, mark: number): void {
  scope.get(STATE).baseMark = mark;
}

/**
 * Keep the open document's unsaved work as a checkpoint, and beside it the
 * work that is not applied to it yet (`recovery-draft.ts`). Nothing when no
 * journal is kept, nothing is unsaved, or nothing has changed since the
 * newest checkpoint (unless `force`). Never throws: a checkpoint that cannot
 * be written leaves the work as unsaved as it was.
 */
export async function writeCheckpoint(
  at: EditorScope,
  client: Pick<CanvasClient, "exportPaged" | "editMark" | "documentMeta"> & {
    readonly editsSinceOpen?: number;
  },
  input: {
    reason: CheckpointReason;
    name: string;
    pages: number | null;
    force?: boolean;
  },
): Promise<RecoveryCheckpoint | null> {
  const scope = documentScopeOf(at);
  const journal = scope.get(JOURNAL);
  const st = scope.get(STATE);
  const attachment = journal.attachment;
  const unsaved = () => documentNeedsSave(scope) || draftRevision(scope) !== 0;
  if (!unsaved()) return null;
  if (!attachment) {
    if (journal.unavailable && !journal.told) {
      journal.told = true;
      reportGap(scope, "unavailable");
    }
    return null;
  }
  // An application's own document counts its changes itself (ADR 1266).
  const own = moduleDocumentOf(scope);
  const mark = own?.revision ?? client.editMark;
  const revision =
    own?.revision ??
    (typeof client.editsSinceOpen === "number" ? client.editsSinceOpen : null);
  const draftMark = draftRevision(scope);
  const current = () => st.checkpointMark === mark;
  if (!input.force && current() && st.draftMark === draftMark) return null;
  if (st.writing) await st.writing.catch(() => null);
  const generation = st.generation;
  let draftLeftOut = false;
  const run = (async () => {
    const copy = own ? await kindRecoveryCopy(own) : null;
    const bytes = copy?.bytes ?? (await client.exportPaged());
    let draft = await takeDraft(scope);
    if (st.generation !== generation || !unsaved()) return null;
    // Not to be had right now: the copy that may hold it stays.
    if (!draft && draftRevision(scope) !== 0 && current()) return null;
    if (bytes.length > attachment.journal.maxCheckpointBytes) {
      // Not written out again until it is edited again.
      st.checkpointMark = mark;
      noCopy(scope, st, "too-large");
      return null;
    }
    if (
      draft &&
      bytes.length + draft.bytes.length > attachment.journal.maxCheckpointBytes
    ) {
      draftLeftOut = true;
      draft = null;
    }
    const session = await sessionFor(journal, attachment, st);
    if (st.generation !== generation) return null;
    const checkpoint = await session.write({
      document: describeOpenDocument(
        scope,
        attachment,
        input.name,
        copy?.extension,
      ),
      bytes,
      reason: input.reason,
      edits: Math.max(0, mark - (own?.saved ?? st.baseMark)) + (draft ? 1 : 0),
      pages: input.pages,
      ...(draft ? { draft } : {}),
    });
    if (checkpoint) {
      st.checkpointMark = mark;
      st.draftMark = draftMark;
      st.point = { at: checkpoint.at, edits: checkpoint.edits, revision };
      changed(st);
      saveStateOf(scope).dispatch({ type: "checkpoint", at: checkpoint.at });
    }
    return checkpoint;
  })().then(
    (checkpoint) => {
      if (checkpoint && draftLeftOut) noCopy(scope, st, "draft-too-large");
      // A copy is kept again: what the user was told of is over.
      else if (checkpoint && st.gap) {
        st.gap = null;
        changed(st);
        operationFeedbackOf(scope).resolve(CHECKPOINT_FAILURE);
      }
      return checkpoint;
    },
    (err: unknown) => {
      console.warn("recovery: could not keep a checkpoint:", err);
      noCopy(scope, st, "refused", err);
      return null;
    },
  );
  st.writing = run;
  const result = await run;
  if (st.writing === run) st.writing = null;
  return result;
}

/** The repeat key of a checkpoint that could not be written. */
const CHECKPOINT_FAILURE = "paged.recovery|checkpoint";

const GAP_REASON: Record<RecoveryGap, string> = {
  unavailable: RECOVERY.unavailableReason,
  "too-large": RECOVERY.tooLargeReason,
  "draft-too-large": RECOVERY.draftTooLargeReason,
  refused: RECOVERY.checkpointReason,
};

/** The newest work has no copy: the save status says why, and the user is
 *  told once, however many attempts follow. */
function noCopy(
  scope: EditorScope,
  st: RecoveryState,
  gap: Exclude<RecoveryGap, "unavailable">,
  err?: unknown,
): void {
  if (st.gap === gap) return;
  st.gap = gap;
  changed(st);
  reportGap(scope, gap, err);
}

/** Tell the user that unsaved work has no recovery copy: one toast and one
 *  Problems entry, which the next checkpoint that lands resolves. */
function reportGap(scope: EditorScope, gap: RecoveryGap, err?: unknown): void {
  operationFeedbackOf(scope).report({
    action: t(RECOVERY.checkpointAction),
    outcome: "recoverable-failure",
    reason: t(GAP_REASON[gap]),
    ...(err === undefined
      ? {}
      : { detail: err instanceof Error ? err.message : String(err) }),
    source: "paged.recovery",
    key: CHECKPOINT_FAILURE,
    persistent: true,
  });
}

/** The work is saved, or the document closed on purpose: its checkpoints
 *  go. */
export async function purgeCheckpoints(at: EditorScope): Promise<void> {
  const scope = documentScopeOf(at);
  const st = scope.get(STATE);
  if (!scope.get(JOURNAL).attachment) return;
  st.checkpointMark = null;
  st.point = null;
  changed(st);
  st.generation += 1;
  // Queued in the session at once: a checkpoint written after this call
  // lands after the purge, never under it.
  await st.session
    ?.then((session) => session.purge())
    .catch((err: unknown) => {
      console.warn("recovery: could not clear the checkpoints:", err);
    });
  saveStateOf(scope).dispatch({ type: "checkpoint", at: null });
}

/** Resolves once the save state shows the document `origin` opened (the
 *  shell's controller declares it after the load lands), or after
 *  `timeoutMs`. */
function untilOpened(
  scope: EditorScope,
  checkpointAt: number,
  timeoutMs = 10_000,
): Promise<boolean> {
  const store = saveStateOf(scope);
  const opened = () => {
    const origin = store.get().document?.origin;
    return origin?.kind === "recovered" && origin.checkpointAt === checkpointAt;
  };
  if (opened()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(false);
    }, timeoutMs);
    const off = store.subscribe(() => {
      if (!opened()) return;
      clearTimeout(timer);
      off();
      resolve(true);
    });
  });
}

function takeOffer(st: JournalState, checkpoint: RecoveryCheckpoint) {
  const i = st.offers.findIndex(
    (o) => o.checkpoint.session === checkpoint.session,
  );
  if (i < 0) return null;
  const [offer] = st.offers.splice(i, 1);
  changed(st);
  return offer ?? null;
}

/** Not now: the checkpoint stays in the journal and is offered again at
 *  the next start. */
export function postponeCheckpoint(
  scope: EditorScope,
  checkpoint: RecoveryCheckpoint,
): void {
  takeOffer(scope.get(JOURNAL), checkpoint)?.release();
}

/** Discard the recovered copy: it is gone from the journal. The source is
 *  not touched. */
export async function discardCheckpoint(
  scope: EditorScope,
  checkpoint: RecoveryCheckpoint,
): Promise<void> {
  const st = scope.get(JOURNAL);
  const offer = takeOffer(st, checkpoint);
  await st.attachment?.journal.discard(checkpoint.session);
  offer?.release();
}

/** What Compare shows of the saved version a checkpoint departs from. */
export interface SavedVersion {
  kind: "library" | "file" | "none";
  name: string | null;
  /** When the saved version was last written, when known. */
  savedAt: number | null;
}

/** The saved version a checkpoint's document came from, as far as this
 *  editor can tell without opening it. */
export async function savedVersionOf(
  checkpoint: RecoveryCheckpoint,
  listLibrary:
    (() => Promise<{ id: string; name: string; updatedAt: number }[]>) | null,
): Promise<SavedVersion> {
  const source = checkpoint.document.source;
  if (source.kind === "library") {
    const entries = listLibrary ? await listLibrary().catch(() => []) : [];
    const entry = entries.find((e) => e.id === source.documentId) ?? null;
    return {
      kind: "library",
      name: entry?.name ?? checkpoint.document.name,
      savedAt: entry?.updatedAt ?? checkpoint.document.savedAt,
    };
  }
  if (source.kind === "file")
    return {
      kind: "file",
      name: source.name,
      savedAt: checkpoint.document.savedAt,
    };
  return { kind: "none", name: null, savedAt: null };
}

/**
 * Restore recovered work: the checkpoint opens as a new document, never
 * over its source. Asks first when the open document has unsaved work.
 * Resolves true when the copy opened; the journal then holds it again in
 * this editor's session and forgets the old one.
 */
export async function restoreCheckpoint(
  editor: PagedEditor,
  checkpoint: RecoveryCheckpoint,
  sinks: { setStatus: (s: string) => void; pushWarning: (w: string) => void },
  door: () => ContextDoor | null = () => null,
): Promise<boolean> {
  const attachment = editor.scope.get(JOURNAL).attachment;
  if (!attachment) return false;
  const name = t(RECOVERY.recoveredName, { name: checkpoint.document.name });
  const extension = checkpoint.document.application?.extension;
  if (
    !extension &&
    !(await confirmOpen(editor.scope, editor.client, {
      action: t(RECOVERY.restoring, { name: checkpoint.document.name }),
      documentName: name,
    }))
  )
    return false;
  const asked = documentsAsked(editor.scope);
  const bytes = await attachment.journal.read(checkpoint).catch(() => null);
  // A document asked for since is the one to show; the copy stays on offer.
  if (documentsAsked(editor.scope) !== asked) return false;
  if (!bytes) {
    sinks.pushWarning(
      t(RECOVERY.unreadable, { name: checkpoint.document.name }),
    );
    return false;
  }
  const origin: DocumentOrigin = {
    kind: "recovered",
    name: checkpoint.document.name,
    checkpointAt: checkpoint.at,
  };
  if (extension) {
    // The application's own file: its kind opens it, and asks first.
    const { scope, client } = editor;
    declareNextOrigin(scope, origin);
    const outcome = await openInApplication(
      editor,
      {
        file: new File([bytes.slice()], `${name}${extension}`),
        recovered: true,
      },
      sinks,
    );
    if (outcome !== "opened") {
      declareNextOrigin(scope, null);
      if (outcome === "failed") postponeCheckpoint(scope, checkpoint);
      return false;
    }
    await untilOpened(scope, checkpoint.at);
    await keepRestoredCopy(scope, client, checkpoint, { name, pages: null });
    return true;
  }
  const opened = await openDocumentIn(editor, (target) => {
    // Never write back to the file the source came from: the copy carries no
    // handle, so the loader leaves it none once it lands (R01, ADR 1248).
    declareNextOrigin(target.scope, origin);
    return loadDocumentFile(
      target.client,
      new File([bytes.slice()], `${name}.paged`, {
        type: "application/x-paged+zip",
      }),
      target.callbacks(sinks, { remember: false }),
    );
  });
  const { scope, client } = opened;
  if (!opened.landed) {
    // The copy did not open: it stays in the journal for the next start.
    declareNextOrigin(scope, null);
    postponeCheckpoint(scope, checkpoint);
    sinks.pushWarning(
      t(RECOVERY.notRestored, { name: checkpoint.document.name }),
    );
    return false;
  }
  // The application's own document, kept as its pages: its first save
  // writes the application's file.
  const format = checkpoint.document.application?.format;
  const kind = format ? await whenDocumentKind(editor).catch(() => null) : null;
  if (format && kind)
    await adoptKindDocument(scope, kind, format).catch((err: unknown) =>
      console.error(err),
    );
  await untilOpened(scope, checkpoint.at);
  const { draft } = checkpoint;
  if (draft) {
    const held = await attachment.journal.readDraft(checkpoint);
    if (!held || !(await putBackDraft(door, draft, held)))
      sinks.pushWarning(
        t(RECOVERY.draftNotRestored, { name: checkpoint.document.name }),
      );
  }
  const meta = await client.documentMeta().catch(() => null);
  await keepRestoredCopy(scope, client, checkpoint, {
    name,
    pages: meta?.pageCount ?? checkpoint.pages,
  });
  return true;
}

/**
 * The restored document is kept again by this editor's session, and only
 * then is the checkpoint it came from forgotten: there is always one copy.
 * (The session purged what it held for the replaced document when this one
 * opened; the new checkpoint lands after that.) When the new checkpoint is
 * not written (the export failed, the storage refused, the copy is too
 * large to keep), or lacks the unapplied work the old one has, the old one
 * STAYS in the journal and is offered again at the next start. Resolves true
 * when the new copy is kept.
 */
export async function keepRestoredCopy(
  scope: EditorScope,
  client: Pick<CanvasClient, "exportPaged" | "editMark" | "documentMeta">,
  checkpoint: RecoveryCheckpoint,
  input: { name: string; pages: number | null },
): Promise<boolean> {
  const kept = await writeCheckpoint(scope, client, {
    reason: "recovered",
    name: input.name,
    pages: input.pages,
    force: true,
  });
  if (!kept || (checkpoint.draft && !kept.draft)) {
    postponeCheckpoint(scope, checkpoint);
    return false;
  }
  await discardCheckpoint(scope, checkpoint);
  return true;
}
