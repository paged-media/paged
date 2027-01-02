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

// Data ADR 572 — the records in use. A refresh runs each query as one
// snapshot in the engine (`snapshot_query`: the typed result and the same
// records as written, under one revision) and keeps the reference to it,
// `QueryResultRef {query, revision, keys}`. "Use N records" in Choose records
// makes the output query's current reference the one in use; preview, the
// output scope, the merge, the batch plan and the preflight read that
// reference and refuse it once the records changed (a newer revision), so
// none of them reads other records under the same name. Nothing here
// decides which records a query names or whether a reference is current:
// the engine does (paged-data-session `core/snapshot.rs`).

import type { BatchMode, BatchPlan } from "./batch-types";
import type { DataEngineLike } from "./engine";
import type { QueryHandle } from "./query/store";
import { errText } from "./err-text";

/** The suffix of the id a query's as-written result (its CSV fields as the
 *  file has them) is delivered under for a merge on an engine without
 *  snapshots; see `asWritten`. */
export const AS_WRITTEN = "::as-written";

/** A query's records as one snapshot (data ADR 572). */
export interface QueryResultRef {
  query: string;
  /** The revision of the query's result: a change of the data is a new
   *  revision; the same data again keeps it. */
  revision: number;
  /** Each record's key in record order: its key fields' values, or `#n`
   *  where the query declares no key (a position of this revision only). */
  keys: string[];
  /** The fields the keys are made of (empty: positions). */
  keyFields: string[];
  /** Whether the snapshot holds the records as written, too. */
  asWritten: boolean;
  /** Why it does not, when the sources have text to read as written. */
  asWrittenNote?: string;
}

/** Whether a reference still names its records. */
export type RefStatus =
  | { status: "current" }
  | { status: "stale"; revision: number }
  | { status: "gone" };

/** A reference that no longer names the records it was taken of. */
export class StaleRecordsError extends Error {
  constructor(
    readonly ref: QueryResultRef,
    readonly now: RefStatus,
  ) {
    super(
      now.status === "stale"
        ? `the records of query '${ref.query}' changed: revision ${ref.revision} is now revision ${now.revision}`
        : `query '${ref.query}' has no records`,
    );
    this.name = "StaleRecordsError";
  }
}

export interface RecordsState {
  /** The records in use: the reference "Use N records" took. */
  used?: QueryResultRef;
}

/** What the session remembers of one document's records. */
export interface RecordsInUse {
  used: QueryResultRef | null;
  /** The SQL each query's current snapshot ran: a query redefined since
   *  (the command line's batch redefines one query per unit) is run again
   *  before a write takes its records. */
  ranSql: Map<string, string>;
}

/** The session's methods over references (optional for a session double). */
export interface RecordsMethods {
  /** The reference to a query's current result (default: the output
   *  query's); null before it ran, or on an engine without snapshots. */
  resultRef?(query?: string): Promise<QueryResultRef | null>;
  /** Whether a reference still names its records. */
  refStatus?(ref: QueryResultRef): Promise<RefStatus>;
  /** "Use N records": the query's current records (default: the output
   *  query's) become the records in use. Null when it has none. */
  chooseRecords?(query?: string): Promise<QueryResultRef | null>;
  /** The records in use, if any were chosen. */
  usedRecords?(): QueryResultRef | null;
  /** Throws {@link StaleRecordsError} unless `ref` is current. */
  requireCurrent?(ref: QueryResultRef): Promise<void>;
  /** The records a merge of `query` reads, and the reference they are of:
   *  what the pages made in a copy of the document are filled from (data ADR
   *  574). The query is run first when it has no result. */
  recordsToMerge?(
    query: string,
  ): Promise<{ ref: QueryResultRef | null; records: unknown }>;
}

export interface RecordsDeps {
  ensureEngine(): Promise<DataEngineLike>;
  ensureStore(): Promise<QueryHandle>;
  /** A defined query's SQL, trimmed; null for none. */
  sqlOf(query: string): string | null;
  /** The sources kept as written too (CSV). */
  csvSources(): string[];
  /** The query the output reads. */
  outputQuery(): string | null;
  emit(): void;
  warn(message: string): void;
  /** Where the records in use are kept: with their document. */
  memory?(): RecordsInUse;
}

/** What a merge labels its frames with (data ADR 572): the records' keys
 *  and the revision, where the query names its records by a key. A position
 *  (`#n`) is no record's identity, and the label has the record's row. */
export function mergeLabelOf(ref: QueryResultRef | null): {
  keys?: readonly string[];
  revision?: number;
} {
  return ref && ref.keyFields.length > 0
    ? { keys: ref.keys, revision: ref.revision }
    : {};
}

/** The references and the records in use of one session. */
export function recordRefs(deps: RecordsDeps) {
  const own: RecordsInUse = { used: null, ranSql: new Map() };
  const memory = () => deps.memory?.() ?? own;

  async function engineWithRefs(): Promise<DataEngineLike | null> {
    try {
      const e = await deps.ensureEngine();
      return typeof e.snapshot_query === "function" ? e : null;
    } catch {
      return null;
    }
  }

  async function statusOf(ref: QueryResultRef): Promise<RefStatus> {
    const e = await engineWithRefs();
    if (!e) return { status: "gone" };
    try {
      return e.ref_status!(ref) as RefStatus;
    } catch {
      return { status: "gone" }; // the session ended meanwhile
    }
  }

  const methods = {
    async resultRef(query?: string): Promise<QueryResultRef | null> {
      const q = query ?? deps.outputQuery();
      const e = await engineWithRefs();
      if (q === null || !e) return null;
      return (e.result_ref!(q) as QueryResultRef | undefined) ?? null;
    },
    refStatus: statusOf,
    async chooseRecords(query?: string): Promise<QueryResultRef | null> {
      const ref = await methods.resultRef(query);
      memory().used = ref;
      deps.emit();
      return ref;
    },
    usedRecords(): QueryResultRef | null {
      return memory().used;
    },
    async requireCurrent(ref: QueryResultRef): Promise<void> {
      const now = await statusOf(ref);
      if (now.status !== "current") throw new StaleRecordsError(ref, now);
    },
    async recordsToMerge(query: string) {
      const { ref, records } = await mergeInput(
        await deps.ensureEngine(),
        query,
      );
      return { ref, records };
    },
  } satisfies Required<RecordsMethods>;

  /** On an engine without snapshots: the records a merge places, read the
   *  way InDesign's Data Merge reads a CSV (every field's text as the file
   *  has it: `9.90`, `007`, `01/02/2026`). The query runs once more over the
   *  CSV sources' text twins and its result is delivered under an id of its
   *  own, which the merge plans from. Answers `query` itself when there is
   *  nothing to read as written, or the query does not run over text, and
   *  then says so. */
  async function asWritten(query: string): Promise<string> {
    const sql = deps.sqlOf(query);
    const csv = deps.csvSources();
    if (sql === null || csv.length === 0) return query;
    try {
      const d = await deps.ensureStore();
      const id = `${query}${AS_WRITTEN}`;
      if ((await d.ingestAsWritten(id, sql, csv)) === null) return query;
      return id;
    } catch (err) {
      deps.warn(
        `merge: query "${query}" does not run over its CSV as written (${errText(err)}), so its fields are typed values — CAST in the query to choose a type`,
      );
      return query;
    }
  }

  /** The reference a write of `query` reads: the one given, else the
   *  records in use when they are `query`'s, else its current result.
   *  Throws {@link StaleRecordsError} for one that is not current. Null on
   *  an engine without snapshots. */
  /** `query`'s current result, run again first when its SQL changed since
   *  its snapshot (or it has none here). */
  async function freshRef(query: string): Promise<QueryResultRef | null> {
    const sql = deps.sqlOf(query);
    const { ranSql } = memory();
    if (sql !== null && ranSql.get(query) !== sql && (await engineWithRefs())) {
      const d = await deps.ensureStore();
      if (d.snapshot) {
        const ref = await d.snapshot(query, sql, deps.csvSources());
        ranSql.set(query, sql);
        return ref;
      }
    }
    return methods.resultRef(query);
  }

  async function refFor(
    query: string,
    given?: QueryResultRef,
  ): Promise<QueryResultRef | null> {
    const { used } = memory();
    const held = given ?? (used?.query === query ? used : null);
    // A reference taken now is current, of the query as it is defined now;
    // one held is checked.
    if (!held) return freshRef(query);
    await methods.requireCurrent(held);
    return held;
  }

  /** What a merge or a repeat of `query` reads: the reference (refused
   *  when stale) and its records (as written where the snapshot holds
   *  them), the same records in the same order as the query names them.
   *  `written` is the id they are delivered under where that is not the
   *  query's (an engine without snapshots). */
  async function mergeInput(
    e: DataEngineLike,
    query: string,
    given?: QueryResultRef,
  ): Promise<{
    ref: QueryResultRef | null;
    records: unknown;
    written?: string;
  }> {
    const ref = await refFor(query, given);
    try {
      if (ref && e.merge_records_of)
        return { ref, records: e.merge_records_of(ref) };
      const written = await asWritten(query);
      return { ref, records: e.merge_records!(written), written };
    } catch (err) {
      throw new Error(`the query has no records to merge: ${errText(err)}`, {
        cause: err,
      });
    }
  }

  return {
    methods,
    state(): RecordsState {
      const { used } = memory();
      return used ? { used } : {};
    },
    /** Run a query as one snapshot where the engine takes them, else the
     *  plain ingest; the row count. */
    async ingest(d: QueryHandle, query: string, sql: string): Promise<number> {
      if (!d.snapshot) return d.ingest(query, sql);
      const ref = await d.snapshot(query, sql, deps.csvSources());
      memory().ranSql.set(query, sql);
      if (ref.asWrittenNote)
        deps.warn(`query "${query}": ${ref.asWrittenNote}`);
      return ref.keys.length;
    },
    refFor,
    mergeInput,
    /** The batch plan of `query`'s records (§10), of a current reference. */
    async planBatch(
      e: DataEngineLike,
      query: string,
      mode: BatchMode,
      given?: QueryResultRef,
    ): Promise<BatchPlan> {
      const ref = await refFor(query, given);
      return (
        ref && e.plan_batch_of
          ? e.plan_batch_of(ref, mode)
          : e.plan_batch(query, mode)
      ) as BatchPlan;
    },
  };
}
