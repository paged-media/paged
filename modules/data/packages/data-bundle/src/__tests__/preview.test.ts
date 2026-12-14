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

// The §9 record-preview stepper wired through the SESSION against a capturing
// fake host + a fake engine (the per-record resolve is proven in Rust:
// data-conformance/tests/it/bind.rs::data_bind_preview_step_record). This pins the
// bundle ORCHESTRATION: recordCount reads the engine's "of N" bound, and
// previewRecord resolves a binding against the chosen record index and commits
// it through the SAME lower lanes a normal lower uses (so preview == output).

import { describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { storeDouble } from "./store-double";

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import type { DataEngineLike } from "../engine";
import { engineDoc } from "./engine-doc";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../engine"));
const actualStore = await importActual(() => import("../query/store"));

/** A batch the fake host understands the way core does for what these tests
 *  send: a batch that names what it mints has each child applied in order, `bindCreated` naming the frame the
 *  previous child minted, and a `$h:` story address resolved to its story. */
async function applyBatch(
  m: Mutation,
  one: (
    m: Mutation,
  ) => Promise<{ applied: boolean; createdId?: unknown; error?: unknown }>,
) {
  const ops = m.op === "batch" ? (m.args as { ops: Mutation[] }).ops : [];
  if (!ops.some((o) => o.op === "bindCreated")) return one(m);
  const minted: {
    handle: string | null;
    element: unknown;
    storyId: string | null;
  }[] = [];
  let last: unknown = null;
  for (const raw of ops) {
    if (raw.op === "bindCreated") {
      minted.push({
        handle: (raw.args as { handle: string }).handle,
        element: last,
        storyId: "story-new",
      });
      continue;
    }
    const child = JSON.parse(
      JSON.stringify(raw).replace(/"\$h:frame"/g, '"story-new"'),
    ) as Mutation;
    const out = await one(child);
    if (!out.applied) return out;
    if (out.createdId) last = out.createdId;
  }
  return { applied: true, createdId: last, pageIds: [], minted };
}

function fakeHost() {
  const mutations: Mutation[] = [];
  // The placeholder fields the host holds — insertField adds one, setFieldValue
  // updates it — so the session's fresh placeholders() read sees what it placed.
  const fields: {
    storyId: string;
    offset: number;
    plugin: string;
    key: string;
    value: string | null;
  }[] = [];
  /** What the session handed the engine's writers (`doc.dataApply`). */
  const applied: { lowered?: Record<string, unknown> }[] = [];
  const host = {
    model: {
      activeDocument: async () => ({
        dataApply: async (o: { lowered?: Record<string, unknown> }) => {
          applied.push(o);
          // A refresh's values: the engine writes them as one batch.
          if (o.lowered?.kind === "fieldValues")
            return engineDoc(
              host as unknown as Parameters<typeof engineDoc>[0],
            ).doc.dataApply(o);
          // The variable writer (PM-0023 D9) places each variable; this fake
          // holds it as a field the session's fresh read sees, with its value.
          const vars = o.lowered?.variables as
            | { key: string; variable: { text: string; hidden: boolean } }[]
            | undefined;
          if (!vars) return { targets: [] };
          for (const v of vars)
            fields.push({
              storyId: "story-new",
              offset: 0,
              plugin: "media.paged.data",
              key: v.key,
              value: v.variable.hidden ? null : v.variable.text,
            });
          return {
            placed: vars.map((v) => ({
              key: v.key,
              story: "story-new",
              offset: 0,
            })),
          };
        },
      }),
    },
    manifest: { id: "media.paged.data", version: "0.0.1" },
    log: silent,
    supports: () => true,
    selection: { get: () => [], set: async () => [] },
    network: {
      consentedOrigins: () => [],
      requestConsent: async () => ({ granted: [], denied: [] }),
    },
    document: {
      onWillSave: () => ({ dispose() {} }),
      mutate: async (batch: Mutation) =>
        applyBatch(batch, async (m: Mutation) => {
          mutations.push(m);
          if (m.op === "insertTextFrame") {
            return {
              applied: true,
              createdId: { kind: "textFrame", id: "frame-new" },
              pageIds: [],
            };
          }
          if (
            m.op === "insertField" &&
            typeof m.args.field === "object" &&
            "placeholder" in m.args.field
          ) {
            const p = m.args.field.placeholder;
            fields.push({
              storyId: m.args.storyId,
              offset: m.args.offset,
              plugin: p.plugin,
              key: p.key,
              value: p.value ?? null,
            });
          }
          if (m.op === "setFieldValue") {
            const f = fields.find(
              (x) => x.storyId === m.args.storyId && x.offset === m.args.offset,
            );
            if (!f) return { applied: false, error: "no placeholder field" };
            f.value = m.args.value ?? null;
          }
          return { applied: true, createdId: null, pageIds: [] };
        }),
      placeholders: async () => fields.map((f) => ({ ...f })),
      frameChain: async () => [],
      elementGeometry: async (ids: { id: string }[]) =>
        ids.map((i) => ({
          id: { kind: "textFrame", id: i.id },
          pageId: "p1",
          bounds: [0, 0, 100, 200],
        })),
      hitTest: async () => ({ storyId: "story-new" }),
      meta: async () => ({ activePage: "p1" }),
      collection: async () => [{ selfId: "p1" }],
      onDidChange: () => ({ dispose() {} }),
    },
  } as unknown as BundleHost;
  return { host, mutations, applied };
}

/** The value of the variable the session handed the engine's writer. */
function placedValue(fake: ReturnType<typeof fakeHost>): string | undefined {
  const lowered = fake.applied.find((a) => a.lowered?.kind === "variable")
    ?.lowered as { variables: { variable: { text: string } }[] } | undefined;
  return lowered?.variables[0]?.variable.text;
}

function fakeEngine(over?: Partial<DataEngineLike>): DataEngineLike {
  return {
    define_source() {},
    define_query() {},
    define_binding() {},
    define_placeholder() {},
    set_param() {},
    set_locale() {},
    ingest_result() {},
    resolve_lowered: () => null,
    publish_provider: () => ({}),
    governed_catalog: () => ({}),
    plan_batch: () => ({}),
    run_record_flow_batch: () => [],
    evaluate_rule: () => ({
      scope: "x",
      fires: [],
      apply: { action: "tableStyle", name: "s" },
      total: 0,
    }),
    lower_record_flow: () => ({
      frames: [],
      overflow: false,
      placed: 0,
      total: 0,
    }),
    sync_state: () => ({}),
    pin() {},
    mark_overridden() {},
    relink() {},
    sync_report: () => ({}),
    source_manifest: () => ({}),
    authorize_report: () => ({}),
    payload: () => ({}),
    metadata: () => ({}),
    free() {},
    ...over,
  } as DataEngineLike;
}

async function sessionWith(host: BundleHost, engine: DataEngineLike, rows = 0) {
  mock.module("../engine", () => ({
    ...actualEngine,
    bootEngine: async () => engine,
  }));
  mock.module("../query/store", () => ({
    ...actualStore,
    storeHandle: (e: DataEngineLike) =>
      storeDouble(e, {
        query: () => ({
          schema: { fields: [] },
          columns: [],
          row_count: rows,
        }),
      }),
  }));
  const { createSession: make } = await import("../session");
  return make(host, 20613);
}

describe("data_bind_preview_step session lane (§9)", () => {
  it("recordCount reads the engine's of-N bound", async () => {
    const fake = fakeHost();
    const engine = fakeEngine({
      query_record_count: (q: string) => (q === "q_all" ? 5 : 0),
    });
    const s = await sessionWith(fake.host, engine);
    expect(await s.recordCount("q_all")).toBe(5);
    expect(await s.recordCount("other")).toBe(0);
  });

  it("the session keeps each query's record count and the stepped-to record, for a panel shown again", async () => {
    const fake = fakeHost();
    // The count is what the store delivered (no engine call per refresh).
    const s = await sessionWith(fake.host, fakeEngine(), 24);
    s.addQuery("q_all", "SELECT * FROM people", "recordStream");
    await s.refreshData();
    expect(s.getState().records).toEqual({ q_all: 24 });
    s.setPreviewPosition("q_all", 7);
    expect(s.getState().preview).toEqual({ q_all: 7 });
  });

  it("recordCount degrades to 0 when the wasm predates the lane", async () => {
    const fake = fakeHost();
    const engine = fakeEngine(); // no query_record_count
    const s = await sessionWith(fake.host, engine);
    expect(await s.recordCount("q_all")).toBe(0);
  });

  it("previewRecord resolves a variable binding against the chosen record index", async () => {
    const fake = fakeHost();
    const seen: number[] = [];
    const engine = fakeEngine({
      resolve_lowered_at: (id: string, record: number) => {
        seen.push(record);
        return id === "v_name"
          ? {
              kind: "variable",
              text: ["ALPHA", "BETA", "GAMMA"][record] ?? "",
              hidden: false,
            }
          : null;
      },
    });
    const s = await sessionWith(fake.host, engine);
    s.addVariableBinding("v_name", "anchor", "q_all", "UPPER(name)");

    // First preview (record 0) has the engine place the variable with the
    // previewed value.
    await s.previewRecord("v_name", 0);
    expect(placedValue(fake)).toBe("ALPHA");

    // Stepping to record 2 re-resolves the SAME field to that record's value.
    await s.previewRecord("v_name", 2);
    const set = fake.mutations
      .filter((m) => m.op === "setFieldValue")
      .at(-1) as { args: { value: string | null } } | undefined;
    expect(set?.args.value).toBe("GAMMA");
    expect(seen).toEqual([0, 2]);
  });

  it("previewRecord falls back to the record-0 resolve when the wasm predates the lane", async () => {
    const fake = fakeHost();
    let calledAt = false;
    const engine = fakeEngine({
      // no resolve_lowered_at — the session must use resolve_lowered
      resolve_lowered: () => {
        calledAt = true;
        return { kind: "variable", text: "ZERO", hidden: false };
      },
    });
    const s = await sessionWith(fake.host, engine);
    s.addVariableBinding("v0", "anchor", "q_all", "name");
    await s.previewRecord("v0", 3);
    expect(calledAt).toBe(true);
    expect(placedValue(fake)).toBe("ZERO");
  });

  it("previewRecord on a barcode uses lower_barcode_at against the chosen record", async () => {
    const fake = fakeHost();
    const seen: number[] = [];
    const engine = fakeEngine({
      lower_barcode_at: (_id: string, record: number) => {
        seen.push(record);
        return {
          target: "rect-1",
          symbology: "ean-13",
          modules: [{ xPt: 0, yPt: 0, wPt: 1, hPt: 10 }],
          text: "",
        };
      },
    } as Partial<DataEngineLike>);
    const s = await sessionWith(fake.host, engine);
    s.addBarcodeBinding("bc1", "rect-1", "q_all", "ean13", "ean", {
      missing: "skip",
    });
    await s.previewRecord("bc1", 4);
    expect(seen).toEqual([4]);
    // The engine's barcode writer draws it (PM-0023 D9), not a batch here.
    expect(fake.mutations).toEqual([]);
    expect(fake.applied.map((o) => o.lowered?.binding)).toEqual(["bc1"]);
  });

  it("previewRecord on a table commits nothing: a table shows every record [data.bind.preview-step]", async () => {
    const fake = fakeHost();
    let resolved = 0;
    const engine = fakeEngine({
      resolve_lowered_at: () => {
        resolved += 1;
        return {
          kind: "table",
          region: "r",
          columns: [],
          rows: [],
          rules: [],
          text: "",
          bounds: { widthPt: 1, heightPt: 1 },
        };
      },
    });
    const s = await sessionWith(fake.host, engine);
    s.addTableBinding("t1", "region", "q_all", [
      { header: "SKU", expr: "sku" },
    ]);
    await s.previewRecord("t1", 0);
    await s.previewRecord("t1", 1);
    expect(fake.mutations).toEqual([]);
    expect(resolved).toBe(0);
  });

  // Update in place (Wave 5; was a pinned DEFECT): a barcode preview step
  // replaces the previous symbol instead of adding one. Since PM-0023 D9 the
  // engine's writer does it (it finds the last symbol by its stamps and
  // removes it in the batch that draws the new one: paged-script
  // data_barcode.rs), so the session hands over each step's symbol for the
  // same binding and frame and removes nothing itself.
  it("a barcode preview step replaces the previous symbol instead of adding one [data.bind.preview-step]", async () => {
    const fake = fakeHost();
    const engine = fakeEngine({
      lower_barcode_at: () => ({
        target: "rect-1",
        symbology: "code128",
        modules: [
          { xPt: 0, yPt: 0, wPt: 1, hPt: 10 },
          { xPt: 2, yPt: 0, wPt: 1, hPt: 10 },
        ],
        text: "",
      }),
    } as Partial<DataEngineLike>);
    const s = await sessionWith(fake.host, engine);
    s.addBarcodeBinding("bc1", "rect-1", "q_all", "code128", "sku", {
      missing: "skip",
    });
    await s.previewRecord("bc1", 0);
    await s.previewRecord("bc1", 1);
    await s.previewRecord("bc1", 2);
    expect(fake.mutations).toEqual([]);
    expect(
      fake.applied.map((o) => [o.lowered?.binding, o.lowered?.frame]),
    ).toEqual([
      ["bc1", "rect-1"],
      ["bc1", "rect-1"],
      ["bc1", "rect-1"],
    ]);
  });
});
