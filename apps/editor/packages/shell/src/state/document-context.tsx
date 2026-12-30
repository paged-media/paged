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

import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  type PropsWithChildren,
} from "react";

import type {
  DocumentHandle,
  PageId,
  ResolutionResult,
} from "@paged-media/client";

import {
  interactionCoordinatorOf,
  useInteractionCoordinator,
} from "../interaction/coordinator";
import {
  documentState,
  useDocumentScope,
  useDocumentState,
} from "./document-state";
import {
  documentScoped,
  isActiveDocumentScope,
  type EditorScope,
} from "./editor-scope";

/**
 * Where a document load is (UXI-PRF-003; strategy §9.1; editor ADR "Docks
 * are resizable and the workspace adapts", progressive loading). Real
 * stages only — no percentage is invented:
 *
 *   recognized  the file is accepted: its name and size are known, the
 *               engine is reading it
 *   geometry    the document's structure is read: its page count and each
 *               page's size and place, so the canvas can show where the
 *               pages will be while the first one is composed
 *   firstPaint  the first page is composed and on the canvas
 *   refining    the remaining pages are being prepared, `pagesReady` of
 *               `pageCount` so far; while the composition is
 *               `provisional` (a progressive load, engine ADR 1314), the
 *               pages composed so far, the pages in view first, until the
 *               whole document's build makes every page final
 *
 * Ready is the end of the load: `loading` is null again and the document
 * context's `snapshotsReady` is true.
 */
export type LoadingStage =
  "recognized" | "geometry" | "firstPaint" | "refining";

export interface LoadingState {
  name: string;
  bytes: number;
  /** The stage the load has reached (absent: `recognized`). */
  stage?: LoadingStage;
  /** No load yet: a host's document is on its way (`expectDocument`). It
   *  takes no document's place. */
  expected?: boolean;
  /** The page count, once the structure is read. */
  pageCount?: number;
  /** Pages prepared so far, from the first useful paint on. */
  pagesReady?: number;
  /** v84 (engine ADR 1314) — the pages are a provisional composition: only
   *  `composedPageIds` are laid out, and none is final until the last
   *  composition step. */
  provisional?: boolean;
  /** v84 — while `provisional`, the pages composed so far. */
  composedPageIds?: readonly PageId[];
  /** v91 (engine ADR 1389) — the faces the text asks for that the document
   *  lacks, as this load last reported them (its handle, then each
   *  composition step). A load's own: a new load starts without. */
  fontAlerts?: number;
  /** The load can be cancelled now: its composition runs
   *  (`cancelDocumentLoad`; study 09.02). */
  cancellable?: boolean;
}

interface DocumentContextValue {
  /** Loaded document descriptor; null until the first IDML loads. */
  handle: DocumentHandle | null;
  /** A handle, or (v84, engine ADR 1314) an update of the latest one: the
   *  end of a progressive load's composition patches the handle the
   *  loader set even before it renders. */
  setHandle: React.Dispatch<React.SetStateAction<DocumentHandle | null>>;

  /** U14 — the loaded file's display name (extension stripped), set by
   * the loader from `File.name`. Fallback identity for documents whose
   * meta carries no `documentName` (most generated/corpus IDMLs):
   * `meta.documentName || sourceName || "Untitled document"`. Null for
   * a blank File ▸ New document or before anything loads. */
  sourceName: string | null;
  setSourceName: (name: string | null) => void;

  /** In-flight file load; null when idle. */
  loading: LoadingState | null;
  setLoading: (l: LoadingState | null) => void;

  /** Per-page thumbnail object-URLs (revoked on document swap). */
  snapshots: ReadonlyMap<PageId, string>;
  setSnapshots: React.Dispatch<React.SetStateAction<Map<PageId, string>>>;

  /** Flag flipped true after every page has a snapshot — Playwright
   * polls this to avoid contending with the navigator pre-fetch. */
  snapshotsReady: boolean;
  setSnapshotsReady: (ready: boolean) => void;

  /** Tier 3 resolution result. Null before the first resolve fires. */
  resolution: ResolutionResult | null;
  setResolution: (r: ResolutionResult | null) => void;

  /** Convenience reset: clears every per-document field. Called by
   * the loader before kicking off a fresh `loadDocument` so a
   * partial load doesn't show stale snapshots. */
  resetForNewDocument: () => void;
}

const Context = createContext<DocumentContextValue | null>(null);

// One of each per open document (editor ADR 1250, rows 17 and 26).
const HANDLE = documentState<DocumentHandle | null>(
  "documentHandle",
  () => null,
);
const SOURCE_NAME = documentState<string | null>("documentName", () => null);
const LOADING = documentState<LoadingState | null>(
  "documentLoading",
  () => null,
);
const SNAPSHOTS = documentState<Map<PageId, string>>(
  "documentSnapshots",
  () => new Map(),
);
const SNAPSHOTS_READY = documentState("documentSnapshotsReady", () => false);
const RESOLUTION = documentState<ResolutionResult | null>(
  "documentResolution",
  () => null,
);

/** One open document's record outside React: what the loader, a command or
 *  the document row reads and writes, whichever document is on screen. */
export interface DocumentRecord {
  handle(): DocumentHandle | null;
  sourceName(): string | null;
  loading(): LoadingState | null;
  readonly setHandle: DocumentContextValue["setHandle"];
  readonly setSourceName: DocumentContextValue["setSourceName"];
  readonly setLoading: DocumentContextValue["setLoading"];
  readonly setSnapshots: DocumentContextValue["setSnapshots"];
  readonly setSnapshotsReady: DocumentContextValue["setSnapshotsReady"];
  readonly setResolution: DocumentContextValue["setResolution"];
  readonly resetForNewDocument: () => void;
  /** Hear a change of the handle, the name or the load. */
  subscribe(listener: () => void): () => void;
}

const RECORD = documentScoped("documentRecord", (scope): DocumentRecord => {
  const handle = scope.get(HANDLE);
  const name = scope.get(SOURCE_NAME);
  const loading = scope.get(LOADING);
  const snapshots = scope.get(SNAPSHOTS);
  const ready = scope.get(SNAPSHOTS_READY);
  const resolution = scope.get(RESOLUTION);
  return {
    handle: handle.get,
    sourceName: name.get,
    loading: loading.get,
    setHandle: handle.write,
    setSourceName: name.write,
    setLoading: loading.write,
    setSnapshots: snapshots.write,
    setSnapshotsReady: ready.write,
    setResolution: resolution.write,
    resetForNewDocument() {
      // A load is starting: what was asked of the open document is stale.
      // A document behind another has no gesture and no pending answer of
      // the screen's to end.
      if (isActiveDocumentScope(scope))
        interactionCoordinatorOf(scope).documentChanged("document-load");
      snapshots.write((prev) => {
        for (const url of prev.values()) URL.revokeObjectURL(url);
        return new Map();
      });
      resolution.write(null);
      ready.write(false);
      // The loader re-sets sourceName right after this reset; clearing
      // here keeps a failed load from wearing the previous file's name.
      name.write(null);
    },
    subscribe(listener) {
      const off = [handle, name, loading].map((s) => s.subscribe(listener));
      return () => {
        for (const un of off) un();
      };
    },
  };
});

/** The record of the document of `scope`. */
export function documentRecordOf(scope: EditorScope): DocumentRecord {
  return scope.get(RECORD);
}

/**
 * Say from the first paint that a document is on its way: an embedding host
 * brings it, and the engine is still starting (editor ADR 274, amendment of
 * 2026-12-30). The canvas and the header show the first stage of a load;
 * the load itself replaces it. Call the answer once the host's document is
 * open, or none came: it ends the wait and leaves a load alone.
 */
export function expectDocument(scope: EditorScope, name = ""): () => void {
  const record = documentRecordOf(scope);
  const wait: LoadingState = {
    name,
    bytes: 0,
    stage: "recognized",
    expected: true,
  };
  record.setLoading(wait);
  return () => {
    if (record.loading() === wait) record.setLoading(null);
  };
}

/** Draws the record of the document of its scope. `headless`: for the
 *  services of an open document that may not be the one on screen. */
export function DocumentProvider({
  headless = false,
  children,
}: PropsWithChildren<{ headless?: boolean }>) {
  const scope = useDocumentScope();
  const [handle, setHandle] = useDocumentState(scope, HANDLE);
  const [sourceName, setSourceName] = useDocumentState(scope, SOURCE_NAME);
  const [loading, setLoading] = useDocumentState(scope, LOADING);
  const [snapshots, setSnapshots] = useDocumentState(scope, SNAPSHOTS);
  const [snapshotsReady, setSnapshotsReady] = useDocumentState(
    scope,
    SNAPSHOTS_READY,
  );
  const [resolution, setResolution] = useDocumentState(scope, RESOLUTION);
  const { resetForNewDocument } = documentRecordOf(scope);
  // The interaction contract (§7.2, `UXI-INV-015`): a document replaced,
  // closed or switched away from ends every open gesture first, and an
  // answer asked of the old document is never applied to the new one (the
  // document epoch).
  const interactions = useInteractionCoordinator();
  const docId = handle?.docId ?? null;
  useLayoutEffect(() => {
    if (headless) return;
    interactions.documentChanged(docId ? "document-open" : "document-close");
  }, [headless, interactions, docId]);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<DocumentContextValue>(
    () => ({
      handle,
      setHandle,
      sourceName,
      setSourceName,
      loading,
      setLoading,
      snapshots,
      setSnapshots,
      snapshotsReady,
      setSnapshotsReady,
      resolution,
      setResolution,
      resetForNewDocument,
    }),
    [
      handle,
      setHandle,
      sourceName,
      setSourceName,
      loading,
      setLoading,
      snapshots,
      setSnapshots,
      snapshotsReady,
      setSnapshotsReady,
      resolution,
      setResolution,
      resetForNewDocument,
    ],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDocument(): DocumentContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useDocument called outside DocumentProvider");
  }
  return ctx;
}

/** The document context, or `null` outside a DocumentProvider. */
export function useOptionalDocument(): DocumentContextValue | null {
  return useContext(Context);
}
