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

// The one question before a document replaces the open one (ADR 230).
//
// The editor holds one document, so every open REPLACES it: File ▸ New,
// File ▸ Open…, a file dropped on the canvas, File ▸ Open PDF…, a library
// entry, New from a brief, a plugin's `host.nativeDocument.open` (an
// importer's output) and its `host.documents.open` (a plugin-built
// document). Each of them reaches `confirmReplace` before the engine is
// asked to load anything, and nothing else decides. Before this module the
// drop, Open PDF… and every plugin open skipped the check (finding R8):
// an edited document was gone without a word, and a never-saved one was
// gone for good, since the library versions saved documents only.
//
// The question is InDesign's: Save, Don't save, Cancel. Save runs the
// app's save (the command Cmd+S runs, registered with `setDocumentSaver`)
// and continues only when the document is clean afterwards, so a save the
// user abandons (a cancelled file picker, a failed write) keeps the
// document. Cancel, Escape and the backdrop keep it too: the safe answer
// is the one an unacknowledged prompt gets.
//
// WHERE IT IS ASKED. The shell's `<ReplaceDocumentPrompt>` renders the
// queue below while it is mounted. With no prompt mounted (a failed bundle
// load that still reaches the menu, the unit tests, a host that renders no
// shell) the question falls back to the platform's `confirm`, which needs
// no React tree: OK discards, Cancel keeps. Asking nothing is never an
// option.

import { t } from "@paged-media/strings";
import { REPLACE } from "./messages";
import {
  kindDocumentDirty,
  kindDocumentOf,
  moduleDocumentOf,
} from "./documents/document-kind";
import { savesEnded } from "./documents/running-save";
import { cancelPendingPlacement } from "./pending-placement";
import {
  documentScoped,
  documentScopeOf,
  scoped,
  type EditorScope,
} from "./editor-scope";
import { saveTargetOf, type SaveTarget } from "./save-dialogs";
import { documentNeedsSave, saveStateOf } from "./save-status";
import { finishToolWork, toolIsBusy } from "./tool-work";

/** The user's answer to the replace question. */
export type ReplaceAnswer = "save" | "discard" | "cancel";

/** What is about to replace the open document. */
export interface ReplaceRequest {
  /** The replacement, as the subject of a sentence: "Opening Annual.idml",
   *  "Creating a new document". */
  action: string;
  /** The plugin asking, when a plugin asks (`host.documents.open`). */
  requester?: string | null;
  /** The document that would open in place of this one, when it has a
   *  name. */
  documentName?: string | null;
  /** Where the request came from ("Open recent", "File ▸ Open…"), when
   *  the caller says (Direct Layout 13.14). */
  from?: string | null;
  /** The document closes: nothing takes its place (File ▸ Close, a
   *  tab's close). */
  closes?: boolean;
}

/** A question waiting for its answer, as the prompt renders it. */
export interface PendingReplace {
  readonly id: number;
  readonly action: string;
  readonly requester: string | null;
  readonly documentName: string | null;
  readonly from: string | null;
  /** The document closes and nothing takes its place. */
  readonly closes: boolean;
  /** True when a save is registered: the prompt offers Save. */
  readonly canSave: boolean;
  /** The edits the open document would lose (null: not counted). */
  readonly edits: number | null;
  /** Where Save writes (13.14). */
  readonly saveTo: SaveTarget;
  /** The last save of this session, if any. */
  readonly lastSaved: {
    readonly at: number;
    readonly revision: number | null;
  } | null;
  /** Settle the question; the first answer wins. */
  answer(answer: ReplaceAnswer): void;
}

/** Where the open document's dirty flag is read. */
export interface DirtySource {
  documentMeta(): Promise<{ dirty: boolean }>;
  /** The document's undo steps, when the source has them (the engine
   *  client does): the question names the ones the last save does not
   *  hold. */
  undoLog?(): Promise<StepLog>;
}

interface StepLog {
  readonly undo: readonly Step[];
  readonly redo: readonly Step[];
}

/** When a step was made; one that does not say counts as unsaved. */
interface Step {
  readonly at?: number;
}

/**
 * The steps a document would lose: those made since `savedAt` (every step
 * when it was never saved), and those the save holds that were undone
 * since. Null when the log has none to name: a document recovered after a
 * crash has unsaved work and no steps.
 */
export function unsavedSteps(
  log: StepLog,
  savedAt: number | null,
): number | null {
  const since = savedAt ?? -Infinity;
  const steps =
    log.undo.filter((s) => (s.at ?? Infinity) > since).length +
    log.redo.filter((s) => (s.at ?? Infinity) <= since).length;
  return steps > 0 ? steps : null;
}

/** One editor's question queue, prompt surfaces and save (plan task E1:
 *  the replace question is about THIS editor's document). */
interface GuardState {
  seq: number;
  surfaces: number;
  saver: (() => void | Promise<void>) | null;
  readonly queue: PendingReplace[];
  readonly listeners: Set<() => void>;
  readonly prompts: ReplacePrompts;
}

/** What one open document has to settle before it goes (editor ADR 1250,
 *  row 34): the question is asked for the document it closes or
 *  replaces. */
const OWN = documentScoped("replaceGuardDocument", () => ({
  /** Runs before an edited document may be replaced: the recovery
   *  journal keeps a checkpoint (editor ADR 1204), since a load can fail
   *  or take the tab down. */
  beforeReplace: null as (() => Promise<unknown>) | null,
  /** Its open edit contexts. */
  contexts: null as ContextResolver | null,
}));

/** A document's open edit contexts, as the guard settles them (editor ADR
 *  1214, D-04). */
export interface ContextResolver {
  /** Resolve them before the question: false keeps the document and the
   *  contexts. */
  resolve(): Promise<boolean>;
  /** Does one hold unfinished work? */
  dirty(): boolean;
  /** Does one that stays (editor ADR 1268) hold work the document has not:
   *  unsaved work, with nothing to resolve first? */
  unsaved(): boolean;
  /** Is one entered at all? */
  open(): boolean;
  /** Leave them all, because another document comes on screen: false when
   *  the user kept one. */
  leave(): Promise<boolean>;
  /** Drop them with the document that went. */
  clear(): void;
}

/** The question queue a prompt renders. */
export interface ReplacePrompts {
  subscribe(listener: () => void): () => void;
  current(): PendingReplace | null;
}

const GUARD = scoped("replaceGuard", (): GuardState => {
  const queue: PendingReplace[] = [];
  const listeners = new Set<() => void>();
  return {
    seq: 0,
    surfaces: 0,
    saver: null,
    queue,
    listeners,
    prompts: {
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      current: () => queue[0] ?? null,
    },
  };
});

const notify = (g: GuardState): void => {
  for (const l of [...g.listeners]) l();
};

/** The question queue `scope`'s prompt renders (one at a time, oldest
 *  first). */
export function replacePrompts(scope: EditorScope): ReplacePrompts {
  return scope.get(GUARD).prompts;
}

/** A prompt that renders `replacePrompts` mounts itself here; while one is
 *  mounted the question is asked through it instead of `confirm`. Returns
 *  the detach. */
export function attachReplacePromptSurface(scope: EditorScope): () => void {
  const g = scope.get(GUARD);
  g.surfaces += 1;
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    g.surfaces -= 1;
    // A surface going away with questions open (an unmount mid-prompt)
    // answers them the safe way rather than leaving the opens hanging.
    if (g.surfaces === 0) {
      for (const p of [...g.queue]) p.answer("cancel");
    }
  };
}

/** Register what `scope`'s prompt Save button runs (the app's save, the
 *  one Cmd+S runs). Without one the prompt offers Don't save and Cancel
 *  only. Returns the unregister. */
export function setDocumentSaver(
  scope: EditorScope,
  save: () => void | Promise<void>,
): () => void {
  const g = scope.get(GUARD);
  g.saver = save;
  return () => {
    if (g.saver === save) g.saver = null;
  };
}

/** Register what runs before `scope`'s edited document may be replaced
 *  (the recovery journal's checkpoint). Returns the unregister. */
export function setBeforeReplace(
  scope: EditorScope,
  run: () => Promise<unknown>,
): () => void {
  const own = scope.get(OWN);
  own.beforeReplace = run;
  return () => {
    if (own.beforeReplace === run) own.beforeReplace = null;
  };
}

/** Register how `scope`'s open edit contexts are resolved before a
 *  document replaces this one (the edit-context stack does): a dirty
 *  context is committed, discarded or kept as its module's `exitPolicy`
 *  and the user say (editor ADR 1214). `false` keeps the document.
 *  Returns the unregister. */
export function setContextResolver(
  scope: EditorScope,
  contexts: ContextResolver,
): () => void {
  const own = scope.get(OWN);
  own.contexts = contexts;
  return () => {
    if (own.contexts === contexts) own.contexts = null;
  };
}

/** Does an edit context of `scope`'s document hold unfinished work, the
 *  application's document an entry that is still being typed, or the tool in
 *  hand a path that is still being drawn? */
export function hasUnfinishedContext(scope: EditorScope): boolean {
  return (
    (scope.get(OWN).contexts?.dirty() ?? false) ||
    (kindDocumentOf(scope)?.kind.unfinished?.() ?? false) ||
    toolIsBusy(scope)
  );
}

/** Is the engine's document in `scope` changed since `mark`, or is there
 *  work in a context that stays (a stroke on a picture)? What a save that
 *  held `mark` leaves unsaved. */
export const changedSince = (
  scope: EditorScope,
  client: { readonly editMark: number },
  mark: number,
): boolean =>
  client.editMark !== mark || (contextsOf(scope)?.unsaved() ?? false);

/** Resolve the unfinished edit contexts of `scope`'s document (a clean one
 *  stays): false when the user kept one. */
export async function resolveContexts(scope: EditorScope): Promise<boolean> {
  const contexts = documentScopeOf(scope).get(OWN).contexts;
  return contexts ? contexts.resolve().catch(() => false) : true;
}

/** The contexts of `scope`'s document, for the documents' registry. */
export function contextsOf(scope: EditorScope): ContextResolver | null {
  return scope.get(OWN).contexts;
}

/** How long the question waits for the checkpoint before it is asked. */
const BEFORE_REPLACE_WAIT_MS = 3_000;

function runBeforeReplace(scope: EditorScope): Promise<unknown> {
  const run = scope.get(OWN).beforeReplace;
  if (!run) return Promise.resolve();
  return Promise.race([
    run().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, BEFORE_REPLACE_WAIT_MS)),
  ]);
}

/** The save `scope` registered (the app's Cmd+S), if any: the replace
 *  question's Save, and the save status's Retry. */
export function documentSaver(
  scope: EditorScope,
): (() => void | Promise<void>) | null {
  return scope.get(GUARD).saver;
}

function ask(
  scope: EditorScope,
  g: GuardState,
  request: ReplaceRequest,
  edits: number | null,
): Promise<ReplaceAnswer> {
  const saved = saveStateOf(scope).get().saved;
  return new Promise<ReplaceAnswer>((resolve) => {
    const id = ++g.seq;
    g.queue.push({
      id,
      action: request.action,
      requester: request.requester ?? null,
      documentName: request.documentName ?? null,
      from: request.from ?? null,
      closes: request.closes === true,
      canSave: g.saver !== null,
      edits,
      saveTo: saveTargetOf(scope),
      lastSaved: saved ? { at: saved.at, revision: saved.revision } : null,
      answer(answer) {
        const idx = g.queue.findIndex((p) => p.id === id);
        if (idx === -1) return; // already settled
        g.queue.splice(idx, 1);
        resolve(answer);
        notify(g);
      },
    });
    notify(g);
  });
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

/** The platform `confirm` text, for when no prompt is mounted. Names the
 *  save chord of THIS platform (F-05: it said Cmd+S everywhere). */
export function replaceConfirmText(request: ReplaceRequest): string {
  const who = request.requester
    ? t(REPLACE.requester, {
        requester: request.requester,
        document: request.documentName ?? t(REPLACE.aDocument),
      })
    : "";
  return (
    t(REPLACE.unsaved, { who, action: request.action }) +
    "\n\n" +
    t(REPLACE.saveFirst, { chord: IS_MAC ? "⌘S" : "Ctrl+S" })
  );
}

/** Would `scope`'s document lose work if it went now? */
export async function documentDirty(
  scope: EditorScope,
  client: DirtySource,
): Promise<boolean> {
  // A module's own document (editor ADR 1266): the engine holds none of it.
  const own = moduleDocumentOf(scope);
  if (own) return kindDocumentDirty(own) || documentNeedsSave(scope);
  if (contextsOf(scope)?.unsaved()) return true;
  try {
    if ((await client.documentMeta()).dirty) return true;
  } catch {
    // No document, or the worker is not answering — nothing to lose.
    return false;
  }
  // A document restored from the recovery journal and not saved since is
  // clean in the engine (it was just loaded) but saved nowhere: replacing
  // it asks too (editor ADR 1204, UXI-MUT-010).
  return documentNeedsSave(scope);
}

/**
 * Ask before `request` replaces the open document. Resolves `true` when it
 * is safe to go on: there is no document, it has no unsaved edits, the user
 * chose Don't save, or chose Save and the save left it clean. `false` keeps
 * the document; the caller must then change nothing.
 */
export async function confirmReplace(
  at: EditorScope,
  client: DirtySource,
  request: ReplaceRequest,
): Promise<boolean> {
  // The document it is asked for, whichever is on screen by the answer.
  const scope = documentScopeOf(at);
  const g = scope.get(GUARD);
  // A placement armed against the OUTGOING document must not resolve
  // into the incoming one. Clicking a menu already cancels it (a click
  // outside the canvas stands the placement down), but the keyboard
  // route — Cmd+N with an image loaded — reaches here with the placement
  // still armed, and the next canvas click would drop that image into a
  // document the user never chose it for.
  cancelPendingPlacement(scope);
  // A save at work ends first: its bytes go to this document's file, and
  // what it stored is asked about no more.
  await savesEnded(scope);
  // An edit context holding unfinished work is resolved first, whether or
  // not the document itself is dirty: typed source not yet committed is
  // no document edit, and would be lost with the document (UXI-T43).
  // Cancel there keeps the document and the context as they were.
  if (!(await resolveContexts(scope))) return false;
  if (!(await finishToolWork(scope))) return false;
  if (!(await documentDirty(scope, client))) return true;
  await runBeforeReplace(scope);
  if (g.surfaces === 0) return globalThis.confirm(replaceConfirmText(request));
  const log = moduleDocumentOf(scope)
    ? undefined
    : await Promise.resolve(client.undoLog?.()).catch(() => undefined);
  const edits = log
    ? unsavedSteps(log, saveStateOf(scope).get().saved?.at ?? null)
    : null;
  const answer = await ask(scope, g, request, edits);
  if (answer === "discard") return true;
  if (answer === "cancel") return false;
  const save = g.saver;
  if (!save) return false;
  try {
    await save();
  } catch {
    // The save reports its own failure (the app's Cmd+S save publishes a file
    // problem); here it only means the document is kept.
    return false;
  }
  const own = moduleDocumentOf(scope);
  if (own) return !kindDocumentDirty(own);
  try {
    return !(await client.documentMeta()).dirty && !documentNeedsSave(scope);
  } catch {
    // An engine that cannot say the document is saved keeps it: the replace
    // is not made.
    return false;
  }
}

/** `confirmReplace` for an editor-shaped caller (File ▸ New, File ▸ Open,
 *  the library, New from a brief): `what` is the action. */
export function confirmDiscard(
  editor: { client: DirtySource; scope: EditorScope },
  what: string,
): Promise<boolean> {
  return confirmReplace(editor.scope, editor.client, { action: what });
}

/** `confirmReplace` for a document that closes: nothing takes its place. */
export function confirmClose(
  editor: { client: DirtySource; scope: EditorScope },
  name: string,
): Promise<boolean> {
  return confirmReplace(editor.scope, editor.client, {
    action: t(REPLACE.closing, { name }),
    closes: true,
  });
}

/** The error a plugin open rejects with when the user keeps the document:
 *  an `AbortError`, the platform's name for "the user cancelled". */
export function replaceDeclinedError(): Error {
  const message = "the user kept the open document";
  if (typeof DOMException === "function") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

/** True for the error `replaceDeclinedError` makes (or any AbortError). */
export function isReplaceDeclined(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "AbortError"
  );
}
