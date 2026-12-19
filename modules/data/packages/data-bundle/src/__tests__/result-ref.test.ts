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

// The references a write reads (data ADR 572): a query redefined since its
// last run is run again before a merge or a batch plan takes its records.

import { describe, expect, test } from "bun:test";

import type { DataEngineLike } from "../engine";
import type { QueryHandle } from "../query/store";
import { recordRefs, type QueryResultRef } from "../result-ref";

/** An engine and a store over a table of SQL → records: one snapshot per
 *  query, its revision bumped when its records change. */
function rig(table: Record<string, string[]>) {
  const results = new Map<string, { revision: number; records: string[] }>();
  let runs = 0;
  const refOf = (query: string): QueryResultRef => {
    const r = results.get(query)!;
    return {
      query,
      revision: r.revision,
      keys: r.records.map((_, i) => `#${i + 1}`),
      keyFields: [],
      asWritten: true,
    };
  };
  const engine = {
    snapshot_query: () => undefined,
    result_ref: (q: string) => (results.has(q) ? refOf(q) : undefined),
    ref_status: (ref: QueryResultRef) => {
      const r = results.get(ref.query);
      if (!r) return { status: "gone" };
      return r.revision === ref.revision
        ? { status: "current" }
        : { status: "stale", revision: r.revision };
    },
    merge_records_of: (ref: QueryResultRef) => results.get(ref.query)!.records,
    plan_batch_of: (ref: QueryResultRef) => ({
      units: results.get(ref.query)!.records.map((_, i) => ({ records: [i] })),
    }),
  } as unknown as DataEngineLike;
  const store = {
    snapshot(query: string, sql: string) {
      runs += 1;
      const records = table[sql]!;
      const was = results.get(query);
      const same = was && was.records.join() === records.join();
      results.set(query, {
        revision: same ? was.revision : (was?.revision ?? 0) + 1,
        records,
      });
      return refOf(query);
    },
  } as unknown as QueryHandle;
  return { engine, store, runs: () => runs };
}

describe("recordRefs — a write reads the query as it is defined now", () => {
  test("a query redefined since its last run is run again before a merge takes its records, and not again while it stays", async () => {
    const table = {
      "SELECT 1": ["Widget"],
      "SELECT 2": ["Gadget"],
    };
    const r = rig(table);
    let sql = "SELECT 1";
    const refs = recordRefs({
      ensureEngine: async () => r.engine,
      ensureStore: async () => r.store,
      sqlOf: () => sql,
      csvSources: () => ["products"],
      outputQuery: () => "unit",
      emit: () => {},
      warn: () => {},
    });
    await refs.ingest(r.store, "unit", sql);
    expect((await refs.mergeInput(r.engine, "unit")).records).toEqual([
      "Widget",
    ]);
    expect(r.runs()).toBe(1);

    // The batch's next unit: the same query, redefined, not yet run.
    sql = "SELECT 2";
    expect((await refs.mergeInput(r.engine, "unit")).records).toEqual([
      "Gadget",
    ]);
    expect(r.runs()).toBe(2);
    await refs.planBatch(r.engine, "unit", { mode: "perRecord" });
    expect(r.runs()).toBe(2);
  });

  test("a reference given is checked, never re-run: a stale one is refused", async () => {
    const r = rig({ "SELECT 1": ["Widget"], "SELECT 2": ["Gadget"] });
    let sql = "SELECT 1";
    const refs = recordRefs({
      ensureEngine: async () => r.engine,
      ensureStore: async () => r.store,
      sqlOf: () => sql,
      csvSources: () => [],
      outputQuery: () => "unit",
      emit: () => {},
      warn: () => {},
    });
    await refs.ingest(r.store, "unit", sql);
    const held = (await refs.mergeInput(r.engine, "unit")).ref!;
    sql = "SELECT 2";
    await refs.ingest(r.store, "unit", sql);
    await expect(refs.mergeInput(r.engine, "unit", held)).rejects.toThrow(
      /changed/,
    );
  });
});
