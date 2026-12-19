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

// One editor's own state (plan task E1, docs/composable-editor.md §8).
//
// The shell used to keep its small stores at module scope: the palette's
// open/close emitter, the export dialog's, the context menu's point, the
// view toggles, the replace question's queue, the file a document came
// from, the cockpit's panel placement. One editor per page made that
// harmless; two editors on one page shared every one of them (Cmd+K in one
// opened the palette in both, a Save wrote the other editor's file).
//
// A scope is the editor's own: `PagedShell` provides one per mount (or the
// host's, through `scope`), and each store is created on first use from a
// key the module that owns it defines once:
//
//     const VIEW_TOGGLES = scoped("viewToggles", () => createToggles());
//     useScoped(VIEW_TOGGLES)            // in a component
//     paged.scope.get(VIEW_TOGGLES)      // in a command handler
//
// Keys are constants; what they create lives in the scope, so it is
// created again for the next editor and dropped with it.
//
// ONE SCOPE PER OPEN DOCUMENT (editor ADR 1250, decision 4). An editor holds
// several documents, and what belongs to one of them (its selection, its
// camera, the file it saves to, its check results) is a DOCUMENT key:
//
//     const CHECKS = documentScoped("checkResults", () => createChecks());
//
// Each open document has a scope of its own (`createDocumentScope`): an
// `EditorScope` whose document keys are that document's and whose other keys
// are the editor's. Components and commands are handed the scope of the
// document they were drawn for or invoked on (`useEditorScope`,
// `paged.scope`), and keep it across an await: what they started for one
// document never lands on another (decision 3). The editor's own scope
// answers a document key with the ACTIVE document's store at the time of the
// call; code that holds it (the app's services, a host) takes
// `documentScopeOf(scope)` before its first await.

import { createContext, useContext, type ReactNode } from "react";

/** A store kept per editor, or per open document, created on first use. */
export interface ScopedKey<T> {
  /** For diagnostics only: stores are found by the key's identity. */
  readonly name: string;
  readonly create: (scope: EditorScope) => T;
  /** `document`: one store for each open document ({@link documentScoped}).
   *  Absent: one for the editor. */
  readonly per?: "document";
}

/** One editor's stores, or one open document's over them. */
export interface EditorScope {
  /** This scope's instance of `key` (created on first use). */
  get<T>(key: ScopedKey<T>): T;
}

/** Define a per-editor store. Call once, at module scope. */
export function scoped<T>(
  name: string,
  create: (scope: EditorScope) => T,
): ScopedKey<T> {
  return { name, create };
}

/** Define a store each open document has for itself (editor ADR 1250). Call
 *  once, at module scope. `create` gets the document's own scope. */
export function documentScoped<T>(
  name: string,
  create: (scope: EditorScope) => T,
): ScopedKey<T> {
  return { name, create, per: "document" };
}

/** What a scope made here knows beyond {@link EditorScope}. */
interface ScopeLinks extends EditorScope {
  /** The editor's own scope: itself, or the one a document's is over. */
  readonly editor: EditorScope;
  /** The document's scope: itself, or the editor's active one. */
  readonly document: () => EditorScope;
  /** The editor's alone: make `document` the active one. */
  readonly activate?: (document: EditorScope) => void;
}

const linksOf = (scope: EditorScope): Partial<ScopeLinks> =>
  scope as Partial<ScopeLinks>;

/** A new, empty editor scope. It starts with one document's scope, which
 *  its document keys answer from until another becomes active. */
export function createEditorScope(): EditorScope {
  const stores = new Map<ScopedKey<unknown>, unknown>();
  let active: EditorScope | null = null;
  const document = (): EditorScope => {
    active ??= createDocumentScope(scope);
    return active;
  };
  const scope: ScopeLinks = {
    get<T>(key: ScopedKey<T>): T {
      if (key.per === "document") return document().get(key);
      if (!stores.has(key)) stores.set(key, key.create(scope));
      return stores.get(key) as T;
    },
    get editor() {
      return scope;
    },
    document,
    activate(next) {
      active = next;
    },
  };
  return scope;
}

/** A new document's scope over `editor`'s: its own document stores, the
 *  editor's everything else. */
export function createDocumentScope(editor: EditorScope): EditorScope {
  const owner = editorScopeOf(editor);
  const stores = new Map<ScopedKey<unknown>, unknown>();
  const scope: ScopeLinks = {
    get<T>(key: ScopedKey<T>): T {
      if (key.per !== "document") return owner.get(key);
      if (!stores.has(key)) stores.set(key, key.create(scope));
      return stores.get(key) as T;
    },
    editor: owner,
    document: () => scope,
  };
  return scope;
}

/** The editor's own scope: `scope` itself, or the editor of the document
 *  whose scope it is. What registers once per editor (a command, a window
 *  listener) is bound to it. */
export function editorScopeOf(scope: EditorScope): EditorScope {
  return linksOf(scope).editor ?? scope;
}

/** The scope of one document: `scope` itself when it is a document's, else
 *  the one active now. Work that crosses an await takes it first, so what
 *  it writes stays with the document it started on. */
export function documentScopeOf(scope: EditorScope): EditorScope {
  return linksOf(scope).document?.() ?? scope;
}

/** Is `scope` the document on screen (or the editor's own scope)? What a
 *  document behind another does never moves the one view they share. */
export function isActiveDocumentScope(scope: EditorScope): boolean {
  return documentScopeOf(editorScopeOf(scope)) === documentScopeOf(scope);
}

/** Make `document` the one `editor`'s scope answers document keys from.
 *  The documents' registry (`document-sessions.ts`) calls it, alone. */
export function setActiveDocumentScope(
  editor: EditorScope,
  document: EditorScope,
): void {
  linksOf(editor).activate?.(document);
}

const ScopeContext = createContext<EditorScope | null>(null);

export function EditorScopeProvider({
  scope,
  children,
}: {
  scope: EditorScope;
  children: ReactNode;
}) {
  return (
    <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>
  );
}

// A component rendered outside any editor (a standalone panel, a unit
// test) gets one scope for the page, so the shell's pieces still work on
// their own; every editor mount provides its own.
let detached: EditorScope | null = null;

/** The scope a component outside an editor uses (see above). */
export function detachedEditorScope(): EditorScope {
  detached ??= createEditorScope();
  return detached;
}

/** The scope of the editor a command handler was invoked in: its first
 *  argument, the `PagedEditor` (typed `unknown` by the contract). */
export function scopeOf(paged: unknown): EditorScope {
  const scope = (paged as { scope?: EditorScope } | null | undefined)?.scope;
  return scope ?? detachedEditorScope();
}

/** The scope this component is drawn in: the one of the document on screen
 *  (or of the document a subtree is bound to). It changes when another
 *  document becomes active. */
export function useEditorScope(): EditorScope {
  return useContext(ScopeContext) ?? detachedEditorScope();
}

/** The scope a provider is mounted in, or null outside an editor (a unit
 *  test that mounts the provider alone keeps its state to itself). */
export function useProvidedScope(): EditorScope | null {
  return useContext(ScopeContext);
}

/** The editor's own scope, the same whichever document is active: what an
 *  effect that registers once per editor depends on. A document key read
 *  from it answers for the active document at the time of the call. */
export function useOwnEditorScope(): EditorScope {
  return editorScopeOf(useEditorScope());
}

/** This editor's (or its document's) instance of a scoped store. */
export function useScoped<T>(key: ScopedKey<T>): T {
  return useEditorScope().get(key);
}

/** A per-editor event: a command emits, the mounted component listens. */
export interface Emitter<T> {
  emit(value: T): void;
  subscribe(listener: (value: T) => void): () => void;
}

export function createEmitter<T>(): Emitter<T> {
  const listeners = new Set<(value: T) => void>();
  return {
    emit(value) {
      for (const l of [...listeners]) l(value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** A per-editor value a component reads with `useSyncExternalStore`. */
export interface ValueStore<T> {
  get(): T;
  set(value: T): void;
  subscribe(listener: () => void): () => void;
}

export function createValueStore<T>(initial: T): ValueStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
