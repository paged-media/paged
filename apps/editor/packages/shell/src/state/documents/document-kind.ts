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

// The document an application has (editor ADR 1266): the kind its profile
// names, and the one document of it that is open. Every door (New, Open, a
// drop, Save, Close, the unload question, Undo) asks here first; an editor
// without a kind has Paged documents, as before.
//
// Two sorts of kind. One keeps its document in its module (a workbook): it
// counts revisions and has its own history, and the engine holds no page
// for it. The other's document is the engine's (a Word document is pages):
// it says how such a file is read and written, and the engine's revision,
// dirty flag and undo stand.

import type {
  DocumentFile,
  DocumentFormat,
  DocumentKindContribution,
  NewDocumentAnswers,
} from "@paged-media/plugin-api";
import { useSyncExternalStore } from "react";

import type { ApplicationSpec } from "../../profile/types";
import { fileExtension } from "../../registries/document-io";
import { documentRecordOf } from "../document-context";
import {
  documentLoadsBegun,
  editedWhileLoading,
  nameOfFile,
} from "../document-loader";
import { declareDocumentSource, sourceOfFile } from "../document-source";
import {
  createEmitter,
  documentScoped,
  scoped,
  useEditorScope,
  type EditorScope,
} from "../editor-scope";
import { allowImportReplace, setPendingImportSource } from "../import-source";
import { commitOpenedFile } from "../open-file-handle";
import type { PagedEditor } from "../paged-editor";
import { declareNextOrigin } from "../save-status";

// ── the application ─────────────────────────────────────────────────

const APPLICATION = scoped("application", () => ({
  spec: null as ApplicationSpec | null,
  paged: false,
  ready: (() => Promise.resolve()) as () => Promise<unknown>,
}));

export interface ApplicationSetup {
  /** Keep Paged documents though the profile names a kind: an embedding
   *  host stores `.paged` until it asks for the kind's own files. */
  readonly pagedFiles?: boolean;
  /** Settles once the modules of the profile are there. */
  readonly ready?: () => Promise<unknown>;
}

/** Say which program `scope`'s editor is, once, as it is made. */
export function setApplication(
  scope: EditorScope,
  spec: ApplicationSpec | null,
  setup: ApplicationSetup = {},
): void {
  const state = scope.get(APPLICATION);
  state.spec = spec;
  state.paged = setup.pagedFiles === true;
  if (setup.ready) state.ready = setup.ready;
}

export function applicationOf(scope: EditorScope): ApplicationSpec | null {
  return scope.get(APPLICATION).spec;
}

/** Does the profile name a document kind whose files this editor keeps? */
export function keepsKindFiles(scope: EditorScope): boolean {
  const { spec, paged } = scope.get(APPLICATION);
  return !paged && spec?.documentKind !== undefined;
}

/** Is what one types in the document (`ApplicationSpec.text`), and not a text
 *  in a frame on a page? */
export function textIsDocument(scope: EditorScope): boolean {
  return keepsKindFiles(scope) && applicationOf(scope)?.text === "document";
}

/** Does the caret have the system's keys (`ApplicationSpec.caretKeys`)? */
export function caretKeysAreSystem(scope: EditorScope): boolean {
  return (
    textIsDocument(scope) ||
    (keepsKindFiles(scope) && applicationOf(scope)?.caretKeys === "system")
  );
}

type WithKinds = {
  readonly scope: EditorScope;
  readonly registries: Pick<PagedEditor["registries"], "documentKinds">;
};

/** The kind the application is about, if its module is there: whose Undo
 *  this is, whatever files the editor keeps. */
export function applicationKindOf(
  editor: WithKinds,
): DocumentKindContribution | null {
  const id = applicationOf(editor.scope)?.documentKind;
  return (id && editor.registries.documentKinds.get(id)) || null;
}

/** The kind that answers this editor's file doors, if it is there. */
export const documentKindOf = (
  editor: WithKinds,
): DocumentKindContribution | null =>
  keepsKindFiles(editor.scope) ? applicationKindOf(editor) : null;

/** The module that keeps the application's history, or null: the engine
 *  does (or an edit context, which is asked before either). */
export function historyKindOf(
  editor: WithKinds,
): DocumentKindContribution | null {
  const kind = applicationKindOf(editor);
  return kind && holdsItsDocument(kind) ? kind : null;
}

/** Hear the history of the application's own document change, from now on
 *  and whenever its module comes in. */
export function onKindHistory(
  editor: WithKinds,
  listener: () => void,
): () => void {
  const kinds = editor.registries.documentKinds;
  let heard: { dispose(): void } | undefined;
  const follow = () => {
    heard?.dispose();
    heard = historyKindOf(editor)?.onDidChange?.(listener);
  };
  const registered = kinds.onChange(() => {
    follow();
    listener();
  });
  follow();
  return () => {
    registered.dispose();
    heard?.dispose();
  };
}

/** The module that should answer is not there. */
export class DocumentKindMissing extends Error {
  constructor(readonly kindId: string) {
    super(`the document kind "${kindId}" is not registered`);
    this.name = "DocumentKindMissing";
  }
}

/** As `documentKindOf`, once the profile's modules are in. Null for an
 *  editor of Paged documents. */
export async function whenDocumentKind(
  editor: WithKinds,
): Promise<DocumentKindContribution | null> {
  if (!keepsKindFiles(editor.scope)) return null;
  const state = editor.scope.get(APPLICATION);
  if (!documentKindOf(editor)) await state.ready();
  const kind = documentKindOf(editor);
  if (!kind) throw new DocumentKindMissing(state.spec!.documentKind!);
  return kind;
}

/** Is the document in the module, and no page of the engine's? */
export function holdsItsDocument(kind: DocumentKindContribution): boolean {
  return kind.revision !== undefined;
}

// ── the open document ───────────────────────────────────────────────

/** The application's open document. */
export interface KindDocument {
  /** Its own name for as long as it is open. */
  readonly key: string;
  readonly kind: DocumentKindContribution;
  /** The name of its file, or null for a new one. */
  readonly name: string | null;
  /** What Save writes. */
  readonly format: DocumentFormat;
  /** The number of its latest change, and of the one a destination holds
   *  (0 and 0 where the engine counts). */
  readonly revision: number;
  readonly saved: number;
  /** What the person agreed to lose in the file it saves to. */
  readonly accepted: readonly string[];
}

const DOCUMENT = documentScoped("kindDocument", () => ({
  current: null as KindDocument | null,
  changed: createEmitter<void>(),
  /** Stops listening to the kind. */
  off: null as (() => void) | null,
  /** The last document asked for: they open one after the other. */
  work: Promise.resolve() as Promise<unknown>,
  /** How many this document's place has held: their keys. */
  opened: 0,
  /** Requests at work, and whether the first was answered. */
  busy: 0,
  asked: 0,
  started: false,
}));

const set = (scope: EditorScope, next: KindDocument | null): void => {
  const state = scope.get(DOCUMENT);
  state.current = next;
  state.changed.emit();
};

/** The application's open document; null when none is, or the editor's
 *  documents are Paged ones. */
export function kindDocumentOf(scope: EditorScope): KindDocument | null {
  const { current } = scope.get(DOCUMENT);
  if (!current || holdsItsDocument(current.kind)) return current;
  // The engine's document: another one may have taken its place since.
  return documentRecordOf(scope).handle()?.docId === current.key
    ? current
    : null;
}

export function onKindDocument(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(DOCUMENT).changed.subscribe(listener);
}

/** The application's open document, re-read as it changes. */
export function useKindDocument(): KindDocument | null {
  const scope = useEditorScope();
  const read = () => kindDocumentOf(scope);
  return useSyncExternalStore((l) => onKindDocument(scope, l), read, read);
}

/** Which document the application has open, by its key; null for none. It
 *  changes as one is opened or closed, and not with every edit. */
export function useKindDocumentKey(): string | null {
  const scope = useEditorScope();
  const read = () => kindDocumentOf(scope)?.key ?? null;
  return useSyncExternalStore((l) => onKindDocument(scope, l), read, read);
}

/** Where an application with documents of its own stands: its first one is
 *  on its way, one is being opened and nothing else is there, one is open,
 *  or none is (closed, or it could not be made). */
export type ApplicationStage = "starting" | "opening" | "open" | "none";

export function applicationStage(scope: EditorScope): ApplicationStage {
  if (kindDocumentOf(scope)) return "open";
  const { busy, started } = scope.get(DOCUMENT);
  if (!started) return "starting";
  return busy > 0 ? "opening" : "none";
}

export function useApplicationStage(): ApplicationStage {
  const scope = useEditorScope();
  const read = () => applicationStage(scope);
  return useSyncExternalStore((l) => onKindDocument(scope, l), read, read);
}

/** Counts the documents the person asked for: what was asked for before the
 *  last one must not take its place. */
export const documentsAsked = (scope: EditorScope): number =>
  scope.get(DOCUMENT).asked;

/** Run a request for a document, which is what the stage says meanwhile.
 *  `own`: the person asked for it, now. */
export async function askingForDocument<T>(
  scope: EditorScope,
  request: () => Promise<T>,
  own = true,
): Promise<T> {
  const state = scope.get(DOCUMENT);
  if (own) state.asked += 1;
  state.busy += 1;
  state.changed.emit();
  try {
    return await request();
  } finally {
    state.busy -= 1;
    state.started = true;
    state.changed.emit();
  }
}

/** `moduleDocumentOf`, re-read as it changes. */
export function useModuleDocument(): KindDocument | null {
  const scope = useEditorScope();
  const read = () => moduleDocumentOf(scope);
  return useSyncExternalStore((l) => onKindDocument(scope, l), read, read);
}

/** Has the module's document changes no destination holds? */
export function kindDocumentDirty(doc: KindDocument | null): boolean {
  return doc !== null && doc.revision !== doc.saved;
}

/** Is a module's own document open: one the engine has no page of? */
export function moduleDocumentOf(scope: EditorScope): KindDocument | null {
  const doc = kindDocumentOf(scope);
  return doc && holdsItsDocument(doc.kind) ? doc : null;
}

/** Hear the module's open document change; its opening is no change. */
export function onModuleRevision(
  scope: EditorScope,
  listener: () => void,
): () => void {
  let last = moduleDocumentOf(scope);
  return onKindDocument(scope, () => {
    const before = last;
    last = moduleDocumentOf(scope);
    if (last && last.key === before?.key && last.revision !== before.revision)
      listener();
  });
}

/** The person agreed to leave `losses` out of `key`'s file: not asked
 *  again. */
export function acceptKindLosses(
  scope: EditorScope,
  key: string,
  losses: readonly string[],
): void {
  const doc = scope.get(DOCUMENT).current;
  if (doc?.key === key)
    set(scope, { ...doc, accepted: [...doc.accepted, ...losses] });
}

/** A destination confirmed `revision` of `key`'s document, and what the
 *  person agreed to leave out of it. */
export function kindDocumentSaved(
  scope: EditorScope,
  key: string,
  saved: {
    revision: number;
    format: DocumentFormat;
    accepted: readonly string[];
    name?: string;
  },
): void {
  const doc = scope.get(DOCUMENT).current;
  if (doc?.key !== key) return;
  set(scope, {
    ...doc,
    name: saved.name ?? doc.name,
    saved: saved.revision,
    format: saved.format,
    accepted: saved.accepted,
  });
  if (saved.name !== undefined) {
    documentRecordOf(scope).setSourceName(nameOfFile(saved.name));
    doc.kind.savedAs?.(saved.name);
  }
}

// ── formats ─────────────────────────────────────────────────────────

const opens = (f: DocumentFormat) => f.open !== false;
const saves = (f: DocumentFormat) => f.save !== false;
const isTemplate = (f: DocumentFormat) => f.template ?? !saves(f);

/** The format a file is in by its name, among those `kind` opens. */
export function formatOfFile(
  kind: DocumentKindContribution,
  fileName: string,
  may: "open" | "save" = "open",
): DocumentFormat | null {
  const ext = fileExtension(fileName);
  return (
    kind.formats.find(
      (f) =>
        (may === "open" ? opens(f) : saves(f)) && f.extensions.includes(ext),
    ) ?? null
  );
}

export const openFormats = (kind: DocumentKindContribution) =>
  kind.formats.filter(opens);

/** The formats the open document saves in, the kind's default first. */
export function saveFormats(
  kind: DocumentKindContribution,
): readonly DocumentFormat[] {
  const all = kind.formats.filter(saves);
  const now = all.filter((f) => kind.savesAs?.(f.id) ?? true);
  return now.length > 0 ? now : all;
}

/** The extensions `kind` opens, as a person reads them: ".xlsx, .csv". */
export const openExtensions = (kind: DocumentKindContribution): string =>
  [...new Set(openFormats(kind).flatMap((f) => f.extensions))].join(", ");

/** `doc` as a recovery copy keeps it: its own format if that holds all of
 *  it, else the kind's first. What is being typed stays where it is. */
export async function kindRecoveryCopy(
  doc: KindDocument,
): Promise<{ bytes: Uint8Array; extension: string }> {
  const first = saveFormats(doc.kind)[0]!;
  const own = await doc.kind.serialize(doc.format.id);
  const whole = own.losses.length === 0 || doc.format.id === first.id;
  const { bytes } = whole ? own : await doc.kind.serialize(first.id);
  return { bytes, extension: (whole ? doc.format : first).extensions[0]! };
}

// ── opening, making and closing one ─────────────────────────────────

/** Hear the module's document change: its revision is the dirty flag. */
function follow(scope: EditorScope, key: string): void {
  const state = scope.get(DOCUMENT);
  state.off?.();
  const { kind } = state.current!;
  const heard = kind.onDidChange?.(() => {
    const doc = state.current;
    if (doc?.key !== key) return;
    const revision = kind.revision?.() ?? 0;
    if (revision === doc.revision) state.changed.emit();
    else set(scope, { ...doc, revision });
  });
  state.off = heard ? () => heard.dispose() : null;
}

/** What to put on screen. */
export interface KindRequest {
  /** The file to open, or the template of a new document; absent: a blank
   *  one. */
  readonly file?: File;
  /** The file is a template: the document has no name and no destination. */
  readonly template?: boolean;
  /** The file is a recovery copy: the document has no destination, and is
   *  unsaved work from the start. */
  readonly recovered?: boolean;
  /** What the person said the new document is to be (`newForm`). */
  readonly answers?: NewDocumentAnswers;
  /** Give up when a document is open by its turn, or when the kind begins
   *  with a choice (`start`): the blank document an editor starts with. */
  readonly yields?: boolean;
}

/** Bytes of a file as a kind takes them. */
const readFile = async (file: File): Promise<DocumentFile> => ({
  name: file.name,
  bytes: new Uint8Array(await file.arrayBuffer()),
  mimeType: file.type,
});

/**
 * Put a document of `kind` on screen: a new one, or `file`'s. They are made
 * one after the other, so the last one asked for is the one that stays. A
 * request that fails leaves the open document as it was and rejects.
 * Resolves false when it yielded to one that is open.
 */
export async function openKindDocument(
  editor: Pick<PagedEditor, "scope" | "client">,
  kind: DocumentKindContribution,
  request: KindRequest = {},
): Promise<boolean> {
  const { scope } = editor;
  const state = scope.get(DOCUMENT);
  const before = state.work;
  const run = async (): Promise<boolean> => {
    await before.catch(() => undefined);
    if (
      request.yields &&
      (kind.start || state.current || opensPages(scope, kind))
    )
      return false;
    await load(editor, kind, request);
    return true;
  };
  const work = run();
  state.work = work;
  return work;
}

/** Has the editor's engine a document, or is one on its way, that `kind`'s
 *  blank one would take the place of: a Paged file, a recovery copy? */
const opensPages = (scope: EditorScope, kind: DocumentKindContribution) =>
  !holdsItsDocument(kind) &&
  (documentRecordOf(scope).handle() !== null || documentLoadsBegun(scope) > 0);

async function load(
  editor: Pick<PagedEditor, "scope" | "client">,
  kind: DocumentKindContribution,
  request: KindRequest,
): Promise<void> {
  const { scope, client } = editor;
  const { file } = request;
  const given = file ? await readFile(file) : undefined;
  if (!kind.formats.some(saves))
    throw new Error(`the document kind "${kind.id}" saves in no format`);
  const format = file ? formatOfFile(kind, file.name) : null;
  const own = format && saves(format) && !isTemplate(format) ? format : null;
  const template =
    request.template === true || (format !== null && isTemplate(format));
  // One that saves in another format than its own has a title and no file.
  const named = own && !template && !request.recovered ? file! : null;
  const titled = template && !request.recovered ? null : file;
  const before = documentRecordOf(scope).handle()?.docId;
  // A module whose document is the engine's opens it through the host's own
  // doors: the question was asked, and the file names the document.
  setPendingImportSource(scope, file?.name ?? kind.title, { ofKind: true });
  allowImportReplace(scope);
  // The bytes have a name, a blank document's too; only a file the person
  // opened is one the document came from. A restore says its own.
  if (!request.recovered)
    declareNextOrigin(
      scope,
      titled ? { kind: "opened", name: titled.name } : { kind: "blank" },
    );
  try {
    if (given && !template) await kind.open(given);
    else await kind.newDocument(given, request.answers);
  } catch (err) {
    declareNextOrigin(scope, null);
    throw err;
  } finally {
    setPendingImportSource(scope, null);
  }
  const state = scope.get(DOCUMENT);
  let key = `${kind.id}#${state.opened + 1}`;
  if (holdsItsDocument(kind)) {
    state.opened += 1;
    declareDocumentSource(
      scope,
      key,
      named ? sourceOfFile(named) : { kind: "transient" },
    );
  } else {
    const docId = documentRecordOf(scope).handle()?.docId;
    // The one that was open is not what was asked for.
    if (docId === undefined || docId === before)
      throw new Error(`"${kind.id}" opened no document in the editor`);
    key = docId;
    // The pages came from bytes of the module's making: their file is this.
    declareDocumentSource(
      scope,
      docId,
      named ? sourceOfFile(named) : { kind: "transient" },
    );
    // Editable before its last page is there: what was typed meanwhile is
    // in no file.
    if (!editedWhileLoading(scope, docId)) client.markSaved();
  }
  commitOpenedFile(scope, { file: named, own: true });
  documentRecordOf(scope).setSourceName(
    titled ? nameOfFile(titled.name) : null,
  );
  const revision = kind.revision?.() ?? 0;
  set(scope, {
    key,
    kind,
    name: named?.name ?? null,
    format: own ?? saveFormats(kind)[0]!,
    revision,
    saved: request.recovered ? revision - 1 : revision,
    accepted: [],
  });
  follow(scope, key);
}

/**
 * The pages on screen are a document of `kind` with no file: a recovery
 * copy of one, which the editor keeps as pages (they hold all of it, and a
 * copy is wanted most when the module could not write its own file). Its
 * first save asks where, and writes `format`. The kind then does what it
 * does with a file it opened; where it cannot, the pages stay.
 */
export async function adoptKindDocument(
  scope: EditorScope,
  kind: DocumentKindContribution,
  format: string,
): Promise<void> {
  const docId = documentRecordOf(scope).handle()?.docId;
  if (docId === undefined || holdsItsDocument(kind)) return;
  const formats = saveFormats(kind);
  commitOpenedFile(scope, { file: null });
  set(scope, {
    key: docId,
    kind,
    name: null,
    format: formats.find((f) => f.id === format) ?? formats[0]!,
    revision: 0,
    saved: 0,
    accepted: [],
  });
  follow(scope, docId);
  await kind.adopted?.();
}

/** Let the open document go: nothing of it is on screen afterwards. The
 *  caller asked about unsaved work. */
export async function closeKindDocument(scope: EditorScope): Promise<void> {
  const state = scope.get(DOCUMENT);
  const doc = state.current;
  state.off?.();
  state.off = null;
  set(scope, null);
  commitOpenedFile(scope, { file: null });
  documentRecordOf(scope).setSourceName(null);
  await doc?.kind.close?.();
}
