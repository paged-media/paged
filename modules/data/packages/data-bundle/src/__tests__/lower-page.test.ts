// Lowered content lands where its frame is, whatever page is active (data ADR
// 551, amendment of 2026-11-18). A `lowerAll` pass re-lowers every binding:
// each barcode is drawn on its bound frame's own page, and a table whose frame
// a re-lower replaces keeps that frame's page. Before, both read the ACTIVE
// page: a pass run from page 1 drew page 2's symbol at its frame's coordinates
// on page 1 (the showcase's catalog chapter found one on the cover).

import { describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { storeDouble } from "./store-double";

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import { BINDING_KEY, makeEnvelope } from "../../../data-host-model/src";
import type { DataEngineLike } from "../engine";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
// bun:test hoists no vi.mock: the real exports are taken once, before anything
// is mocked, and mock.module patches the loaded module in place.
const actualEngine = await importActual(() => import("../engine"));
const actualStore = await importActual(() => import("../query/store"));

/** The document's frames: the page each sits on and its page-local bounds
 *  (`[top, left, bottom, right]`, identity transform). */
const FRAMES: Record<string, { pageId: string; bounds: number[] }> = {
  "rect-p2": { pageId: "p2", bounds: [200, 60, 260, 200] },
  "rect-p3": { pageId: "p3", bounds: [400, 300, 496, 396] },
  "table-p2": { pageId: "p2", bounds: [120, 48, 300, 400] },
};

function fakeHost(tree: unknown[] = []) {
  const batches: Mutation[][] = [];
  /** What the session handed the engine's writer (`doc.dataApply`). */
  const applied: { lowered?: Record<string, unknown> }[] = [];
  const host = {
    model: {
      activeDocument: async () => ({
        dataApply: async (o: {
          lowered?: { kind?: string; barcode?: { modules: [] } };
        }) => {
          applied.push(o);
          if (o.lowered?.kind === "table")
            return {
              frame: "textFrame:table-p2",
              story: "s2",
              tableId: "t9",
              placed: "fresh",
            };
          const n = o.lowered?.barcode?.modules.length ?? 0;
          return {
            targets: Array.from({ length: n }, (_, i) => `polygon:m${i}`),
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
      onDidChange: () => ({ dispose() {} }),
      mutate: async (m: Mutation) => {
        const ops =
          m.op === "batch" ? (m.args as { ops: Mutation[] }).ops : [m];
        batches.push(ops);
        const minted = ops
          .filter((o) => o.op === "insertTextFrame")
          .map(() => ({
            handle: "frame",
            element: { kind: "textFrame", id: "t-new" },
            storyId: "Story/new",
          }));
        return { applied: true, pageIds: [], minted };
      },
      elementGeometry: async (ids: { kind: string; id: string }[]) =>
        ids.flatMap((i) =>
          FRAMES[i.id]
            ? [{ id: i, itemTransform: [1, 0, 0, 1, 0, 0], ...FRAMES[i.id] }]
            : [],
        ),
      tree: async () => tree,
      placeholders: async () => [],
      frameChain: async () => [],
      hitTest: async () => null,
      // The user is on page 1 throughout.
      meta: async () => ({ activePage: "p1" }),
      collection: async () => [
        { selfId: "p1" },
        { selfId: "p2" },
        { selfId: "p3" },
      ],
    },
  } as unknown as BundleHost;
  return { host, batches, applied };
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

async function sessionWith(host: BundleHost, engine: DataEngineLike) {
  mock.module("../engine", () => ({
    ...actualEngine,
    bootEngine: async () => engine,
  }));
  mock.module("../query/store", () => ({
    ...actualStore,
    storeHandle: (e: DataEngineLike) => storeDouble(e),
  }));
  const { createSession: make } = await import("../session");
  return make(host, 20613);
}

const symbol = (target: string) => ({
  target,
  symbology: "code128",
  modules: [
    { xPt: 0, yPt: 0, wPt: 2, hPt: 40 },
    { xPt: 6, yPt: 0, wPt: 2, hPt: 40 },
  ],
  text: "",
});

type PathArgs = { pageId: string; anchors: { anchor: [number, number] }[] };

/** Every `insertPath` the pass sent, with the binding batch it rode in. */
const pathsOf = (batches: Mutation[][]) =>
  batches.flatMap((ops, batch) =>
    ops
      .filter((o) => o.op === "insertPath")
      .map((o) => ({ batch, ...(o.args as unknown as PathArgs) })),
  );

describe("lowerAll lands every binding on its frame's page [data.barcode.symbology]", () => {
  it("hands each barcode to the engine's writer with its own frame, while page 1 is active", async () => {
    // Where the symbol lands is the engine's (`paged_merge::barcode`, PM-0023
    // D9; paged-script data_barcode.rs and lower-page-real-core.spec.ts): the
    // session's part is to name each binding's frame, never the active page
    // alone, and to send no batch of its own.
    const fake = fakeHost();
    const s = await sessionWith(
      fake.host,
      fakeEngine({
        lower_barcode: (id: string) =>
          symbol(id === "bc2" ? "rect-p2" : "rect-p3"),
      } as Partial<DataEngineLike>),
    );
    s.addBarcodeBinding("bc2", "rect-p2", "q_all", "code128", "sku", {
      missing: "skip",
    });
    s.addBarcodeBinding("bc3", "rect-p3", "q_all", "code128", "sku", {
      missing: "skip",
    });
    await s.lowerAll();

    expect(pathsOf(fake.batches)).toEqual([]);
    expect(
      fake.applied.map((o) => [
        o.lowered?.kind,
        o.lowered?.binding,
        o.lowered?.frame,
        o.lowered?.page,
      ]),
    ).toEqual([
      ["barcode", "bc2", "rect-p2", "p1"],
      ["barcode", "bc3", "rect-p3", "p1"],
    ]);
  });

  it("hands a re-lowered table to the engine's writer, which finds the frame the last lowering labelled", async () => {
    // The table this binding lowered before a reload: a labelled frame on
    // page 2. The session knows no frame or table id for it; the engine's
    // writer finds the frame by its label and, its table gone, places a fresh
    // one where it stood (paged-script data_table.rs).
    const tree = [
      {
        kind: "Spread",
        children: [{ kind: "Page", children: [] }],
      },
      {
        kind: "Spread",
        children: [
          {
            kind: "Page",
            children: [
              {
                kind: "TextFrame",
                id: { kind: "textFrame", id: "table-p2" },
                pluginMetadata: [
                  {
                    key: BINDING_KEY,
                    value: makeEnvelope({ kind: "table", binding: "t1" }),
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
    const fake = fakeHost(tree);
    const s = await sessionWith(
      fake.host,
      fakeEngine({
        resolve_lowered: () => ({
          kind: "table",
          region: "region",
          columns: [{ index: 0, header: "SKU", xPt: 0, widthPt: 50 }],
          rows: [{ cells: ["SKU"], yPt: 0, heightPt: 12, header: true }],
          rules: [],
          text: "SKU",
          bounds: { widthPt: 50, heightPt: 12 },
        }),
      }),
    );
    s.addTableBinding("t1", "region", "q_all", [
      { header: "SKU", expr: "sku" },
    ]);
    await s.lowerAll();

    const table = fake.applied.find((a) => a.lowered?.kind === "table");
    expect(table?.lowered).toMatchObject({ kind: "table", binding: "t1" });
    expect(table?.lowered).not.toHaveProperty("frame");
    expect(
      fake.batches.some((b) => b.some((o) => o.op === "insertTextFrame")),
    ).toBe(false);
  });
});
