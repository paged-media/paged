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

// Where each binding resolves in the document (editor ADR 291, data ADR 568):
// the record a dropped record placed it at, the record the preview stepped it
// to, and the record whose key it keeps (engine ADR 1381), which the engine
// finds wherever the data has moved it; and the keys a query's records are
// named by, which the user confirms from the engine's suggestion.

import { t as say } from "@paged-media/strings";
import { ENGINE } from "./messages";
import type { DataEngineLike } from "./engine";
import type { QueryDef } from "./query-defs";

/** What the placement state needs of its session. */
export interface PlacementContext {
  engine(): DataEngineLike | null;
  queries: Map<string, QueryDef>;
  /** Keep the views' SQL and keys as the engine compiled them again. */
  syncViews(e: DataEngineLike): void;
  markDirty(): void;
  /** Write a pending session change now, so the next document write
   *  carries the document label naming it. */
  settleLabel(): Promise<void>;
  emit(): void;
}

/** The session's methods for the keys a query's records are named by. */
export interface RecordKeyMethods {
  /** Engine ADR 1381: the fields `query`'s records are named by (empty:
   *  none declared, and a placed record is its position). */
  queryKey(query: string): string[];
  /** The fields `query`'s records could be named by, for the user to
   *  confirm: the first field unique in its result (empty: none is). */
  suggestKey(query: string): string[];
  /** Declare the fields `query`'s records are named by (empty forgets the
   *  key). Every record placed over the query keeps its record's key from
   *  then on and follows it through the data's updates. Returns why it was
   *  refused, else null. */
  setQueryKey(query: string, fields: readonly string[]): string | null;
}

export function placementState(ctx: PlacementContext) {
  // Editor ADR 291: the record a binding placed by a dropped record shows
  // (every refresh resolves it at that record).
  const recordOf = new Map<string, number>();
  // Editor ADR 291: the record the record preview stepped a binding to, where
  // it is not the record the binding shows otherwise (the first, or its
  // dropped record). A field refresh keeps it; Lower writes the document from
  // the data again and drops it.
  const steppedAt = new Map<string, number>();
  // The bindings that keep a record key (engine ADR 1381). Only they ask the
  // engine where their record is now, so a document without keys makes no
  // more engine calls than before. Read from each recipe the engine loads.
  const keyed = new Set<string>();

  /** The bindings of a recipe the engine loads that keep a key. */
  function noteKeyed(payload: unknown): void {
    keyed.clear();
    const recipe = (payload ?? {}) as {
      bindings?: { id: string; record?: unknown }[];
    };
    for (const b of recipe.bindings ?? []) if (b.record) keyed.add(b.id);
  }

  /** The record a binding shows in the document, when it is not the first. */
  const shownRecord = (id: string): number | undefined =>
    steppedAt.get(id) ?? recordOf.get(id);

  /** The record preview is about to write `record` into the document for
   *  `ids`: from then on they show that record (editor ADR 291), so the
   *  per-record status counts them placed, their placements name it, and a
   *  field refresh keeps them there (Lower goes back to a binding's own
   *  record). Recorded BEFORE the write, with the session version written, so
   *  the label the write carries names the version that holds the record (as
   *  the applied snapshot, `markAppliedBeforeWrite`). Returns what takes it
   *  back for the bindings nothing was written for (all, by default). */
  async function steppedTo(
    ids: readonly string[],
    record: number,
    atRecord: boolean,
  ): Promise<(unwritten?: readonly string[]) => void> {
    // An engine without the record lane writes the first record.
    const at = atRecord ? record : 0;
    const set = (id: string, n: number | undefined) => {
      if (n === undefined || n === (recordOf.get(id) ?? 0))
        steppedAt.delete(id);
      else steppedAt.set(id, n);
    };
    const moved = new Map<string, number | undefined>();
    for (const id of ids) {
      const before = steppedAt.get(id);
      set(id, at);
      if (steppedAt.get(id) !== before) moved.set(id, before);
    }
    if (moved.size === 0) return () => {};
    ctx.markDirty();
    await ctx.settleLabel();
    return (unwritten = ids) => {
      const back = unwritten.filter((id) => moved.has(id));
      if (back.length === 0) return;
      for (const id of back) set(id, moved.get(id));
      ctx.markDirty();
    };
  }

  /** Resolve a binding at the record it shows: the record the preview
   *  stepped it to, else the record a dropped record fixed (editor ADR 291),
   *  else the first. A lower (`lowering`) writes the binding's own record. */
  function resolveFor(
    e: DataEngineLike,
    id: string,
    lowering = false,
  ): unknown {
    const at = (!lowering ? steppedAt.get(id) : undefined) ?? placedAt(e, id);
    return at !== undefined && typeof e.resolve_lowered_at === "function"
      ? e.resolve_lowered_at(id, at)
      : e.resolve_lowered(id);
  }

  /** The record a binding is placed at: where the key it keeps is now in
   *  the data (engine ADR 1381; the position follows it), else the record
   *  a dropped record fixed, else none (the first). Throws why when its key
   *  is gone or held twice: nothing stands in for it. */
  function placedAt(e: DataEngineLike, id: string): number | undefined {
    const at = keyed.has(id) ? e.kept_placement?.(id) : undefined;
    if (!at) return recordOf.get(id);
    if (at.kind === "unresolved") throw new Error(at.reason);
    if (recordOf.get(id) !== at.record) {
      recordOf.set(id, at.record);
      ctx.markDirty();
    }
    return at.record;
  }

  /** A restored recipe's bindings that keep a key: each is placed at its
   *  record (the first until the data is read), never at the first. */
  function restoreKeyed(
    e: DataEngineLike,
    bindings: readonly { id: string; record?: unknown }[],
  ): void {
    for (const b of bindings) {
      if (!b.record) continue;
      keyed.add(b.id);
      if (!recordOf.has(b.id)) {
        const at = e.kept_placement?.(b.id);
        recordOf.set(b.id, at?.kind === "at" ? at.record : 0);
      }
    }
  }

  /** A record dropped on a design places binding `id` at record `n`: over a
   *  query that declares its key, the binding keeps the record's key and
   *  follows it (engine ADR 1381). */
  function place(e: DataEngineLike, id: string, n: number): void {
    recordOf.set(id, n);
    if (e.place_binding_at?.(id, n)) keyed.add(id);
    else keyed.delete(id);
  }

  /** Forget where a removed binding was placed. */
  function forget(id: string): void {
    recordOf.delete(id);
    keyed.delete(id);
    steppedAt.delete(id);
  }

  const methods: RecordKeyMethods = {
    queryKey(query) {
      const e = ctx.engine();
      return e?.query_key?.(query) ?? ctx.queries.get(query)?.key ?? [];
    },
    suggestKey(query) {
      return ctx.engine()?.suggest_key?.(query) ?? [];
    },
    setQueryKey(query, fields) {
      const q = ctx.queries.get(query);
      if (!q) return `no query "${query}"`;
      const e = ctx.engine();
      if (!e) return "the data is not loaded yet: refresh it first";
      if (typeof e.set_query_key !== "function") return say(ENGINE.outdated);
      try {
        e.set_query_key(query, [...fields]);
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      const next: QueryDef = { ...q, key: [...fields] };
      if (fields.length === 0) delete next.key;
      ctx.queries.set(query, next);
      // The views over it name their records by its key.
      ctx.syncViews(e);
      // A record placed over the query keeps the key of the record it
      // shows from now on (a key it already keeps stays).
      if (fields.length > 0 && typeof e.place_binding_at === "function") {
        const recipe = (e.payload() ?? {}) as {
          bindings?: { id: string; query?: string }[];
        };
        const over = new Set(
          (recipe.bindings ?? [])
            .filter((b) => b.query === query)
            .map((b) => b.id),
        );
        for (const [id, n] of recordOf)
          if (over.has(id) && !keyed.has(id) && e.place_binding_at(id, n))
            keyed.add(id);
      }
      ctx.markDirty();
      ctx.emit();
      return null;
    },
  };

  return {
    recordOf,
    steppedAt,
    keyed,
    noteKeyed,
    shownRecord,
    steppedTo,
    resolveFor,
    placedAt,
    restoreKeyed,
    place,
    forget,
    methods,
  };
}
