// The session's Data Merge over a template it has consumed before.
//
// A `consume` merge removes the template frames, so the session keeps the
// template the engine merged through and hands it back with every later
// merge of the same id; the engine uses it only when the page holds no
// template (after an undo of the merge the frames are back, and the engine
// consumes them again: paged-merge's `a_consumed_template_merges_again`).

import { describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";

import type { BundleHost } from "@paged-media/plugin-api";

import type { DataEngineLike } from "../engine";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../engine"));
const actualMerge = await importActual(() => import("../merge"));

function fakeEngine(): DataEngineLike {
  return {
    define_source() {},
    define_query() {},
    define_binding() {},
    define_placeholder() {},
    set_param() {},
    set_locale() {},
    ingest_result() {},
    resolve_lowered: () => null,
    sync_state: () => null,
    sync_report: () => [],
    pin() {},
    mark_overridden() {},
    relink() {},
    payload: () => ({ bindings: [], queries: [{ id: "q", sql: "SELECT 1" }] }),
    load_payload() {},
    free() {},
    merge_records: () => ({
      schema: { fields: [] },
      columns: [],
      row_count: 3,
    }),
    query_record_count: () => 3,
  } as unknown as DataEngineLike;
}

const host = {
  manifest: { id: "media.paged.data", version: "0.0.1" },
  log: silent,
  supports: () => false,
  selection: { get: () => [], set: async () => [] },
  document: {
    onWillSave: () => ({ dispose() {} }),
    onDidChange: () => ({ dispose() {} }),
    mutate: async () => ({ applied: true, pageIds: [] }),
    meta: async () => ({ activePage: "p1", documentName: "Catalog" }),
    collection: async () => [{ selfId: "p1" }],
    tree: async () => [],
  },
} as unknown as BundleHost;

const template = {
  pageId: "p1",
  frames: [{ element: { id: "f1" } }],
  spec: { marginBox: [0, 0, 1, 1], frames: [] },
};

/** A session whose engine merge answers the template it merged through,
 *  and records the stored template it was handed. */
async function session() {
  const writes: { storedTemplate: unknown }[] = [];
  mock.module("../engine", () => ({
    ...actualEngine,
    bootEngine: async () => fakeEngine(),
  }));
  mock.module("../merge", () => ({
    ...actualMerge,
    mergeRecords: async (
      _h: unknown,
      _records: unknown,
      o: { storedTemplate?: unknown },
    ) => {
      writes.push({ storedTemplate: o.storedTemplate ?? null });
      return {
        ok: true,
        plan: null,
        pages: [],
        records: [],
        overset: [],
        mutateCalls: 1,
        diagnostics: [],
        template,
      };
    },
  }));
  const { createSession } = await import("../session");
  const s = createSession(host, 20613);
  s.addQuery("q", "SELECT 1", "recordStream");
  return { s, writes };
}

describe("a consumed template merged again [data.lower.merge-writer]", () => {
  it("the template the engine merged through is handed back with the next consuming merge", async () => {
    const { s, writes } = await session();
    expect((await s.mergeRecords({ query: "q", template: "consume" })).ok).toBe(
      true,
    );
    expect((await s.mergeRecords({ query: "q", template: "consume" })).ok).toBe(
      true,
    );
    expect(writes.map((w) => w.storedTemplate)).toEqual([null, template]);
  });

  it("a merge that keeps its template hands none back", async () => {
    const { s, writes } = await session();
    await s.mergeRecords({ query: "q", template: "keep" });
    await s.mergeRecords({ query: "q", template: "keep" });
    expect(writes.map((w) => w.storedTemplate)).toEqual([null, null]);
  });
});
