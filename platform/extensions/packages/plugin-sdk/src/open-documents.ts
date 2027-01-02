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

// The open documents behind a bundle's doors (ADR 1117). A bundle host's
// doors read the editor at each call (`getEditor()`), so they address the
// document on screen by themselves. What does not follow by itself is here:
// a subscription, which was made on one document's client and has to move to
// the next one's; the events that say the document changed; and the host
// kept on one document, whose `getEditor` answers with that document's
// editor instead of the one on screen.

import type {
  ActiveDocumentSurface,
  BundleHost,
  Disposable,
  DocumentCopies,
  DocumentOpenedEvent,
  DocumentsDoor,
  DocumentsSurface,
  DocumentSurface,
  ElementId,
  PagedEditor,
  PluginLogger,
  ToolPreviewShape,
} from "@paged-media/plugin-api";

import { toDisposable, type DisposableStore } from "./disposables.js";
import { exportPdfSession } from "./doors-pdf-export.js";
import { documentChangeOf, type ClientMessage } from "./document-change.js";

/** One change of the document on screen, as the host reports it. */
export interface ActiveDocumentEvent {
  docId: string | null;
  previousId: string | null;
  /** The document now on screen; null with none. */
  opened: DocumentOpenedEvent | null;
}

/**
 * A host that can hold several documents open. Without it the host is one
 * with a single document: `document.onDidOpen` follows the client's
 * `documentLoaded` broadcast, `activeId()` is null and
 * `supports("document.active@1")` is false.
 */
export interface OpenDocumentsBackend {
  /** The document `getEditor()` addresses; null when none is open. */
  activeId(): string | null;
  /** The editor handle of an open document, on screen or not: its client,
   *  binary lanes and selection. Null when no document of that id is open. */
  editorOf(docId: string): PagedEditor | null;
  /** Hear each change of the document on screen (a load in its place, a
   *  switch, the last one closed), after `getEditor()` addresses the new
   *  one. */
  onDidChange(listener: (e: ActiveDocumentEvent) => void): () => void;
  /** Open a copy of the document on screen behind everything: `editorOf`
   *  answers for it until it is disposed of, nothing else names it. Absent:
   *  `documents.withCopy` refuses and `supports("documents.copy@1")` is
   *  false. */
  copy?(): Promise<DocumentCopy>;
}

/** A copy of a document, as the host keeps it. */
export interface DocumentCopy {
  docId: string;
  exportPaged(): Promise<Uint8Array>;
  dispose(): Promise<void>;
}

type DocumentEvents = Pick<DocumentSurface, "onDidChange" | "onDidOpen"> &
  ActiveDocumentSurface;

/** A bundle's event doors of `host.document`, and the subscription the
 *  SDK's own doors follow the document on screen with. */
export function createDocumentEvents(deps: {
  getEditor: () => PagedEditor;
  backend: OpenDocumentsBackend | undefined;
  store: DisposableStore;
  requireDocRead(door: string): void;
  log: PluginLogger;
}): {
  surface: DocumentEvents;
  /** `listener` hears the client of the document on screen, whichever. */
  subscribe(listener: (msg: ClientMessage) => void): Disposable;
  /** `listener` hears the selection another document brings on screen: what
   *  it had selected, and nothing for one just opened. */
  onSelectionOfNext(listener: (ids: ElementId[]) => void): Disposable;
} {
  const { getEditor, backend, store, requireDocRead, log } = deps;
  // One registration for the bundle, so the order holds whatever order it
  // subscribed in: the subscriptions move first, then who keeps state by
  // document, then who starts over with each, then who shows the selection.
  const moves = new Set<() => void>();
  const changed = new Set<(e: ActiveDocumentEvent) => void>();
  const opened = new Set<(e: DocumentOpenedEvent) => void>();
  const selected = new Set<(ids: ElementId[]) => void>();
  let wired = false;
  const wire = () => {
    if (wired || !backend) return;
    wired = true;
    const off = backend.onDidChange((e) => {
      for (const move of [...moves]) move();
      for (const l of [...changed]) l(e);
      if (e.opened) for (const l of [...opened]) l(e.opened);
      if (e.previousId === null) return;
      const ids = e.opened?.returning
        ? getEditor().selection.elementSelection
        : [];
      for (const l of [...selected]) l([...ids]);
    });
    store.add(toDisposable(off));
  };
  const into = <T>(set: Set<T>, listener: T): Disposable => {
    wire();
    set.add(listener);
    return store.add(toDisposable(() => void set.delete(listener)));
  };
  /** A bundle's listener that throws is its own problem: the next one, and
   *  the host's switch, go on. */
  const contained =
    <T>(door: string, listener: (e: T) => void) =>
    (e: T): void => {
      try {
        listener(e);
      } catch (err) {
        log.error(`${door} listener failed: ${String(err)}`);
      }
    };

  const subscribe = (listener: (msg: ClientMessage) => void): Disposable => {
    let client = getEditor().client;
    let off = client.subscribe(listener);
    const move = () => {
      const next = getEditor().client;
      if (next === client) return;
      off();
      client = next;
      off = client.subscribe(listener);
    };
    wire();
    moves.add(move);
    return store.add(
      toDisposable(() => {
        moves.delete(move);
        off();
      }),
    );
  };

  return {
    subscribe,
    onSelectionOfNext: (listener) =>
      into(selected, contained("selection.onDidChange", listener)),
    surface: {
      onDidChange(listener) {
        requireDocRead("document.onDidChange");
        // Every committed change, whatever committed it (ADR 327): a
        // mutation, an undo/redo, a canvas gesture's commit, a script run.
        // document-change.ts is the one place that decides what counts.
        return subscribe((msg) => {
          const change = documentChangeOf(msg);
          if (change) listener(change);
        });
      },
      // W-22 — the host's report, or the raw `documentLoaded` broadcast
      // narrowed to a clonable snapshot (the handle's stats / ruler guides
      // stay host-side).
      onDidOpen(listener) {
        requireDocRead("document.onDidOpen");
        const tell = contained("document.onDidOpen", listener);
        if (backend) return into(opened, (e) => tell(snapshotOf(e)));
        return subscribe((msg) => {
          if (msg.kind === "documentLoaded") tell(snapshotOf(msg.payload));
        });
      },
      activeId() {
        requireDocRead("document.activeId");
        return backend?.activeId() ?? null;
      },
      onDidChangeActive(listener) {
        requireDocRead("document.onDidChangeActive");
        const tell = contained("document.onDidChangeActive", listener);
        return into(changed, ({ docId, previousId }) =>
          tell({ docId, previousId }),
        );
      },
    },
  };
}

/** A bundle's own copy of what opened. */
function snapshotOf(e: DocumentOpenedEvent): DocumentOpenedEvent {
  return {
    docId: e.docId,
    pageCount: e.pageCount,
    pageIds: [...e.pageIds],
    pageSizesPt: e.pageSizesPt.map(([w, h]) => [w, h] as [number, number]),
    ...(e.returning ? { returning: true as const } : {}),
  };
}

/** The editor of a document that is gone: every question rejects, nothing
 *  is ever heard. */
const CLOSED = {
  client: new Proxy({} as PagedEditor["client"], {
    get: (_none, member) =>
      member === "subscribe"
        ? () => () => {}
        : () => Promise.reject(new Error("the document is no longer open")),
  }),
  selection: {
    elementSelection: [],
    setElementSelection() {},
    setElementGeometry() {},
  },
} as unknown as PagedEditor;

/** Where `overlay.layer` draws the layer `key`: over the document on
 *  screen at each write. One drawn over a document stays its own until the
 *  layer is taken out, of every document it was drawn over. */
export function layerSinks(
  signals: () => PagedEditor["overlaySignals"] | undefined,
  key: string,
) {
  const drawn = new Set<(key: string) => void>();
  const sink = () => {
    const s = signals();
    return s?.setOverlayLayer && s.removeOverlayLayer ? s : null;
  };
  return {
    wired: sink() !== null,
    set(shapes: readonly ToolPreviewShape[]): void {
      const s = sink();
      if (!s) return;
      drawn.add(s.removeOverlayLayer!);
      s.setOverlayLayer!(key, shapes);
    },
    remove(): void {
      for (const take of drawn) take(key);
      drawn.clear();
    },
  };
}

/** The doors of a bundle host that address a document. */
const DOCUMENT_DOORS = [
  "document",
  "selection",
  "render",
  "text",
  "parts",
  "media",
  "assets",
  "images",
  "comments",
  "nativeDocument",
  "model",
] as const satisfies readonly (keyof BundleHost)[];

/**
 * `host.forDocument` and `host.documents.withCopy`: `host` with its document
 * doors made over the editor of one document. `build` makes a bundle host
 * over an editor (the SDK's `createBundleHost`); each open document's is
 * made once, a copy's goes with the copy.
 */
export function createDocumentsDoor(deps: {
  host: () => BundleHost;
  backend: OpenDocumentsBackend | undefined;
  store: DisposableStore;
  build(getEditor: () => PagedEditor): { host: BundleHost; dispose(): void };
  /** Throws when the bundle may not export. */
  requireExport(door: string): void;
}): DocumentsDoor & DocumentCopies {
  /** `host` over `docId`. Built at the first use: asking whether a document
   *  is open costs nothing. */
  const over = (
    { editorOf }: Pick<OpenDocumentsBackend, "editorOf">,
    docId: string,
    own: (editor: () => PagedEditor) => PropertyDescriptorMap = () => ({}),
  ): { host: BundleHost; dispose(): void } => {
    const editor = () => editorOf(docId) ?? CLOSED;
    let inner: { host: BundleHost; dispose(): void } | null = null;
    const doors = () => (inner ??= deps.build(editor)).host;
    return {
      // The host's own members stay live (`editor` is a getter), so they are
      // inherited, never copied.
      host: Object.create(deps.host(), {
        ...Object.fromEntries(
          DOCUMENT_DOORS.map((door) => [
            door,
            { get: () => doors()[door], enumerable: true },
          ]),
        ),
        ...own(editor),
      }) as BundleHost,
      dispose: () => inner?.dispose(),
    };
  };
  const made = new Map<string, BundleHost>();
  return {
    forDocument(docId) {
      const { backend } = deps;
      if (!backend?.editorOf(docId)) return null;
      let kept = made.get(docId);
      if (!kept) {
        const open = over(backend, docId);
        deps.store.add(open);
        made.set(docId, (kept = open.host));
      }
      return kept;
    },
    async withCopy(work) {
      deps.requireExport("documents.withCopy");
      const { backend } = deps;
      if (!backend?.copy)
        throw new Error(
          "host.documents.withCopy: the host keeps no copy of a document " +
            '(supports("documents.copy@1") is false)',
        );
      const copy = await backend.copy();
      const kept = over(backend, copy.docId, (editor) => ({
        documents: {
          enumerable: true,
          value: {
            ...deps.host().documents,
            exportPaged: () => copy.exportPaged(),
            exportPdf: (options, hooks) =>
              exportPdfSession(
                (message) => editor().client.send(message),
                options,
                hooks,
              ),
          } satisfies DocumentsSurface,
        },
      }));
      try {
        return await work(kept.host);
      } finally {
        kept.dispose();
        await copy.dispose();
      }
    },
  };
}
