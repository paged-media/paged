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

// SDK Phase 5 (D1) — document-collection + document-meta hooks.
//
// React side of the `documentCollection:<name>` ReadSpec form. Each
// hook subscribes to `mutationApplied` / `undoApplied` / `redoApplied`
// and re-fetches, matching the snapshot discipline `useBindings`
// uses (sdk.md §11.1: every panel reads from the same one snapshot
// the Operation log applies to).
//
// Generic over the consumer's expected summary type — callers
// pass the typed shape they want:
//
//   const swatches = useCollection<SwatchSummary>("swatches");
//   const styles   = useCollection<ParagraphStyleSummary>("paragraphStyles");
//
// `null` represents "fetch pending"; an empty array means "fetched,
// no entries" (the wire-shape-only collections also return this).
// Same convention `useBindings` follows.

import { useEffect, useRef, useState } from "react";
import {
  changesTheDocument,
  type CollectionName,
  type DocumentMeta,
  type DocumentStats,
  type WorkerToMain,
} from "@paged-media/client";

import {
  useCanvasClient,
  useOptionalCanvasClient,
} from "../state/canvas-client-context";
import { useDocument } from "../state/document-context";

/**
 * Hook returning the live array for a named document collection.
 * Re-fetches on every change to the document (`changesTheDocument`:
 * mutation, undo, redo, a gesture's commit, a script, a font registered).
 *
 * The cast to `T[]` is the deliberate boundary where the caller
 * commits to a typed `*Summary` shape — the wire-format
 * `CollectionReply.items` is `any` so one envelope serves every
 * collection. Use the matching summary type from `@paged-media/client`
 * (e.g. `SwatchSummary`, `ParagraphStyleSummary`,
 * `CharacterStyleSummary`, `GradientSummary`, `LayerSummary`,
 * `StorySummary`).
 *
 * Returns `null` until the first fetch completes; empty arrays
 * after that for collections with no entries or not yet wired
 * to a backing accessor.
 */
export function useCollection<T>(name: CollectionName): T[] | null {
  const read = useCollectionRead<T>(name);
  // A failed read reads as empty here, as it always has; a panel whose
  // empty state says something about the document reads the failure apart
  // (`useCollectionRead`).
  return read.error !== null ? ([] as T[]) : read.items;
}

/** A collection as last read: its items, or why the read failed. */
export interface CollectionRead<T> {
  /** The items of the last read that succeeded; `null` before one. While
   *  a newer read runs they stay (the last verified data), never blanked. */
  items: T[] | null;
  /** Why the last read failed (the engine's words); `null` when it did
   *  not. A failure is never an empty collection. */
  error: string | null;
  /** Read again: the same read. While one runs, it is that one (a second
   *  Retry starts nothing more). */
  retry: () => void;
  /** The document and revision `items` were read at (the client's
   *  `documentRevision` when the read was asked); null before a read or
   *  without a document. */
  revision: { docId: string; revision: number } | null;
  /** A read is running: `items` are the previous verified ones. */
  loading: boolean;
}

interface ReadState<T> {
  items: T[] | null;
  error: string | null;
  revision: { docId: string; revision: number } | null;
  loading: boolean;
}

/** A template's fields say what this session may do with them (`canCrop`,
 *  engine ADR 1399), so a new role or host override is read again although
 *  the document did not change. */
const answersPerSession = (name: CollectionName, msg: WorkerToMain): boolean =>
  name === "templateFields" && msg.kind === "sessionPolicyApplied";

/**
 * `useCollection` with the failure told apart from an empty collection
 * (Direct Layout, PP): a panel that says "No fonts in use" for an empty
 * list must not say it when the list could not be read, and offers Retry
 * instead (`LoadFailed` of `@paged-media/panel-kit`).
 *
 * Reads are numbered: only the answer to the LAST read asked applies, so
 * an older read whose answer comes late never overwrites a newer one
 * (the brief's ch32 Loading: stale results never reach a row a user acts
 * on). While a read runs, the previous items stay with the revision they
 * were read at.
 */
export function useCollectionRead<T>(name: CollectionName): CollectionRead<T> {
  const client = useCanvasClient();
  const [read, setRead] = useState<ReadState<T>>({
    items: null,
    error: null,
    revision: null,
    loading: true,
  });
  // Another document's rows are never this one's (editor ADR 1250).
  const [readOf, setReadOf] = useState(client);
  if (readOf !== client) {
    setReadOf(client);
    setRead({ items: null, error: null, revision: null, loading: true });
  }
  const [attempt, setAttempt] = useState(0);
  // A read is running (asked and not answered): Retry joins it.
  const running = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let asked = 0;
    const refetch = () => {
      asked += 1;
      const seq = asked;
      const at = client.documentRevision;
      running.current = true;
      setRead((prev) => (prev.loading ? prev : { ...prev, loading: true }));
      const settle = (next: Partial<ReadState<T>>) => {
        // An answer to a read asked before the last one is stale.
        if (cancelled || seq !== asked) return;
        running.current = false;
        setRead((prev) => ({ ...prev, ...next, loading: false }));
      };
      void client.collection<T>(name).then(
        (next) => settle({ items: next as T[], error: null, revision: at }),
        (err: unknown) =>
          settle({ error: err instanceof Error ? err.message : String(err) }),
      );
    };
    refetch();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg) || answersPerSession(name, msg)) refetch();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [client, name, attempt]);

  return {
    items: read.items,
    error: read.error,
    revision: read.revision,
    loading: read.loading,
    retry: () => {
      if (running.current) return;
      running.current = true;
      setAttempt((n) => n + 1);
    },
  };
}

/** A collection list's state for its container: `aria-busy` while a read
 *  runs (the rows are the previous ones) and the revision they were read
 *  at. */
export function collectionListProps(read: {
  loading: boolean;
  revision: { revision: number } | null;
}): {
  "aria-busy"?: true;
  "data-collection-revision"?: number;
  "data-collection-loading"?: "";
} {
  return {
    ...(read.loading
      ? { "aria-busy": true, "data-collection-loading": "" }
      : {}),
    ...(read.revision
      ? { "data-collection-revision": read.revision.revision }
      : {}),
  };
}

/**
 * The names a collection gives its members, by `selfId` (R13, ADR 254):
 * what a field shows for a reference (`Color/u12` → "Brand red") instead
 * of the id. `null` asks for nothing (a field whose items reference no
 * collection); an entry with no name is left out, so the caller decides
 * the fallback.
 */
export function useCollectionNames(
  name: CollectionName | null,
): ReadonlyMap<string, string> {
  // Optional: a field can mount without an engine (a standalone kit
  // mount); it then names nothing and falls back to the ids.
  const client = useOptionalCanvasClient();
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [namesOf, setNamesOf] = useState(client);
  if (namesOf !== client) {
    setNamesOf(client);
    setNames(new Map());
  }
  useEffect(() => {
    if (name === null || !client) return;
    let cancelled = false;
    const refetch = () => {
      void client
        .collection<{ selfId?: string; name?: string }>(name)
        .then((items) => {
          if (cancelled) return;
          const m = new Map<string, string>();
          for (const it of items as Array<{ selfId?: string; name?: string }>)
            if (it?.selfId && it.name) m.set(it.selfId, it.name);
          setNames(m);
        })
        .catch(() => {
          if (!cancelled) setNames(new Map());
        });
    };
    refetch();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) refetch();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [client, name]);
  return names;
}

/**
 * Hook returning the live document-meta snapshot — `pageCount`,
 * `activePage`, `units`, `colorMode`, `documentName`, `dirty`.
 * Re-fetches on Operation-log pushes. `null` until first fetch.
 *
 * The Info panel and status bar bind individual `documentMeta:<key>`
 * ReadSpecs against this object; binding-renderer support lives in
 * a follow-up. For v1 the hook is consumed directly by expert
 * leaves.
 */
export function useDocumentMeta(): DocumentMeta | null {
  const client = useCanvasClient();
  const [meta, setMeta] = useState<DocumentMeta | null>(null);
  const [metaOf, setMetaOf] = useState(client);
  if (metaOf !== client) {
    setMetaOf(client);
    setMeta(null);
  }

  useEffect(() => {
    let cancelled = false;
    const refetch = () => {
      void client
        .documentMeta()
        .then((next) => {
          if (cancelled) return;
          setMeta(next);
        })
        .catch(() => {
          if (cancelled) return;
          setMeta(null);
        });
    };
    refetch();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) refetch();
    });
    // A save flips `dirty` with no worker message to say so.
    const offSaved = client.onSaved(refetch);
    return () => {
      cancelled = true;
      off();
      offSaved();
    };
  }, [client]);

  return meta;
}

/**
 * Cockpit — live `DocumentStats` (spreads/pages/frames/stories/
 * paragraphs/runs/glyphs/lines). Seeds from the worker's `stats`
 * push (sent after load + rebuilds); `null` before the first one.
 */
export function useDocumentStats(): DocumentStats | null {
  const client = useCanvasClient();
  // The `documentLoaded` / `stats` messages are one-shot and unsolicited
  // (there's no `requestStats` to re-pull). A panel that mounts AFTER the
  // load fires would miss them and wedge at null, so seed from the
  // document handle's stats (persisted in context across mounts) and let
  // the live subscription override on later stats pushes (post-mutation).
  const { handle } = useDocument();
  const [stats, setStats] = useState<DocumentStats | null>(
    handle?.stats ?? null,
  );

  // A new handle brings its load's counts (taken while rendering, React's
  // "storing information from previous renders").
  const [statsOf, setStatsOf] = useState(handle);
  if (statsOf !== handle) {
    setStatsOf(handle);
    // Null without them: another document's counts are never this one's.
    setStats(handle?.stats ?? null);
  }
  const hasDocument = handle != null;

  useEffect(() => {
    let live = true;
    // An edit pushes no counts, so they are read again after every
    // change to the document (PN-300, PN-304: the tiles kept the load's
    // numbers after an edit added a frame or a story).
    const reread = () => {
      void client
        .documentStats()
        .then((next) => {
          if (live && next) setStats(next);
        })
        .catch(() => {});
    };
    // …and once on mount: the handle's counts are the load's, and a
    // panel opened after an edit would show those.
    if (hasDocument) reread();
    const off = client.subscribe((msg) => {
      if (msg.kind === "stats") {
        setStats(msg.payload);
      } else if (msg.kind === "documentLoaded") {
        setStats(msg.payload.stats);
      } else if (msg.kind === "scriptResult") {
        // Engine ≥ 0.71.5 puts the counts on every script reply: a script
        // writes without the round trip that pushes `stats`.
        const after = (msg.payload as { stats?: DocumentStats }).stats;
        if (after) setStats(after);
        else reread();
      } else if (changesTheDocument(msg)) {
        reread();
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [client, hasDocument]);

  return stats;
}
