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
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import type {
  DocumentHandle,
  PageId,
  ResolutionResult,
} from "@paged-media/client";

import { useInteractionCoordinator } from "../interaction/coordinator";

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

export function DocumentProvider({ children }: PropsWithChildren) {
  const [handle, setHandle] = useState<DocumentHandle | null>(null);
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [loading, setLoading] = useState<LoadingState | null>(null);
  const [snapshots, setSnapshots] = useState<Map<PageId, string>>(new Map());
  const [snapshotsReady, setSnapshotsReady] = useState(false);
  const [resolution, setResolution] = useState<ResolutionResult | null>(null);
  // The interaction contract (§7.2, `UXI-INV-015`): a document replaced or
  // closed ends every open gesture first, and an answer asked of the old
  // document is never applied to the new one (the document epoch).
  const interactions = useInteractionCoordinator();
  const docId = handle?.docId ?? null;
  useLayoutEffect(() => {
    interactions.documentChanged(docId ? "document-open" : "document-close");
  }, [interactions, docId]);

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const resetForNewDocument = useCallback(() => {
    // A load is starting: what was asked of the open document is stale.
    interactions.documentChanged("document-load");
    setSnapshots((prev) => {
      for (const url of prev.values()) URL.revokeObjectURL(url);
      return new Map();
    });
    setResolution(null);
    setSnapshotsReady(false);
    // The loader re-sets sourceName right after this reset; clearing
    // here keeps a failed load from wearing the previous file's name.
    setSourceName(null);
  }, [interactions]);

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
      sourceName,
      loading,
      snapshots,
      snapshotsReady,
      resolution,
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
