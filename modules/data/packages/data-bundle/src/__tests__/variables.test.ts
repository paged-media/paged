// The §9.8 visibility lane and the §9.9 data-set lane wired through the SESSION
// against a capturing fake host + a fake engine. The engine's writers are
// proven in engine/core paged-script tests/it (data_variable.rs, data_set.rs);
// this pins the bundle ORCHESTRATION and, above all, the two claims that are
// only true end-to-end:
//
//   1. the C-9 caret decides WHERE a new variable field lands — both branches;
//   2. switching a data set costs the user ONE undo step: ONE handover to the
//      engine's data set writer, no `host.document.mutate` at all.

import { describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { storeDouble } from "./store-double";

import type { BundleHost, Mutation } from "@paged-media/plugin-api";

import type { DataEngineLike } from "../engine";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../engine"));
const actualStore = await importActual(() => import("../query/store"));

interface FakeOpts {
  supports?: (f: string) => boolean;
  caret?: () => { storyId: string; offset: number } | null;
  /** Omit the caret member entirely — a host that reports the capability but
   *  injects no reader (the real degrade path, not a hypothetical). */
  noCaretMember?: boolean;
  placeholders?: () => {
    storyId: string;
    offset: number;
    plugin: string;
    key: string;
    value: string | null;
  }[];
  tree?: () => unknown[];
  selection?: () => { kind: string; id: string }[];
}

/** A capturing fake host. `mutations` records every mutation; `mutateCalls`
 *  counts the CALLS — which is the undo-step count, the thing a batch
 *  collapses and a per-op loop does not. */
function fakeHost(opts?: FakeOpts) {
  const mutations: Mutation[] = [];
  let mutateCalls = 0;
  /** What the engine's variable writer was handed (`doc.dataApply`). */
  const handed: {
    variables: { key: string }[];
    story?: string;
    offset?: number;
    caret?: number;
    frame?: string;
    page?: string;
  }[] = [];
  /** What the engine's data set writer was handed. */
  const sets: DataSetHandover[] = [];
  const doc = {
    dataApply: async ({
      lowered,
    }: {
      lowered: (typeof handed)[number] | DataSetHandover;
    }) => {
      if ("kind" in lowered && lowered.kind === "dataSet")
        return answerDataSet(sets, lowered);
      lowered = lowered as (typeof handed)[number];
      handed.push(lowered);
      return {
        placed: lowered.variables.map((v) => ({
          key: v.key,
          story:
            lowered.story ??
            (lowered.frame ? `story-of-${lowered.frame}` : "story-new"),
          offset: lowered.caret ?? lowered.offset ?? 0,
        })),
      };
    },
  };
  const text: Record<string, unknown> = {
    measureString: async () => ({ advance: 0, ascender: 0, descender: 0 }),
  };
  if (!opts?.noCaretMember) text.caret = () => opts?.caret?.() ?? null;

  const host = {
    manifest: { id: "media.paged.data", version: "0.0.1" },
    log: silent,
    // Every door this fake carries; it has no object registry (`objects@1`).
    supports: (f: string) =>
      opts?.supports ? opts.supports(f) : f !== "objects@1",
    selection: { get: () => opts?.selection?.() ?? [], set: async () => [] },
    network: {
      consentedOrigins: () => [],
      requestConsent: async () => ({ granted: [], denied: [] }),
    },
    text,
    model: { activeDocument: async () => doc },
    document: {
      onWillSave: () => ({ dispose() {} }),
      mutate: async (m: Mutation) => {
        mutateCalls += 1;
        mutations.push(m);
        if (m.op === "insertTextFrame") {
          return {
            applied: true,
            createdId: { kind: "textFrame", id: "frame-new" },
            pageIds: [],
          };
        }
        if (
          m.op === "batch" &&
          (m.args as { ops: Mutation[] }).ops.some(
            (o) => o.op === "bindCreated",
          )
        ) {
          const element = { kind: "textFrame", id: "frame-new" };
          return {
            applied: true,
            createdId: element,
            pageIds: [],
            minted: [{ handle: "frame", element, storyId: "story-new" }],
          };
        }
        return { applied: true, createdId: null, pageIds: [] };
      },
      placeholders: async () => opts?.placeholders?.() ?? [],
      frameChain: async () => [],
      tree: async () => opts?.tree?.() ?? [],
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
  return { host, mutations, handed, sets, calls: () => mutateCalls };
}

interface DataSetHandover {
  kind: "dataSet";
  applies: { variable: string; kind: string }[];
  targets: {
    fields: Record<string, { storyId: string; offset: number }>;
    frames: Record<string, string>;
    elements: Record<string, string>;
  };
  hosts: Record<string, string>;
}

/** The fake engine's data set writer: a row with a target is written, one
 *  without is skipped, as `paged_merge::data_set` reports. */
function answerDataSet(sets: DataSetHandover[], lowered: DataSetHandover) {
  sets.push(lowered);
  const written: Record<string, number> = {};
  const skipped: Record<string, string> = {};
  for (const a of lowered.applies) {
    const t = lowered.targets;
    const at =
      a.kind === "text"
        ? t.fields[a.variable]
        : a.kind === "image"
          ? t.frames[a.variable]
          : t.elements[a.variable];
    if (at) written[a.variable] = 1;
    else skipped[a.variable] = "no placeholder field for this variable";
  }
  return {
    applied: Object.keys(written).length,
    undoSteps: 1,
    written,
    skipped,
  };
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
    lower_barcode: () => null,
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

// ── C-9 — the caret decides where a NEW field lands (the D-01 residual) ─────

describe("data_lower_variable_caret placement (C-9 / the D-01 residual)", () => {
  const engine = () =>
    fakeEngine({
      resolve_lowered: () => ({
        kind: "variable",
        text: "Alpha",
        hidden: false,
      }),
    });

  it("inserts AT THE CARET when the host carries the C-9 door", async () => {
    const fake = fakeHost({ caret: () => ({ storyId: "s7", offset: 42 }) });
    const s = await sessionWith(fake.host, engine());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    await s.lowerBinding("Name");

    // The engine's variable writer is handed the caret point, in the caret's
    // unit — ONE call, one undo step, and no batch of the session's own.
    expect(fake.handed).toHaveLength(1);
    expect(fake.handed[0]).toMatchObject({ story: "s7", caret: 42 });
    expect(fake.calls()).toBe(0);
  });

  it("falls back to the selected frame when the host reports the door but injects none", async () => {
    // The exact shape of an out-of-date host: supports() says yes (or the
    // capability list is stale) but host.text has no caret member.
    const fake = fakeHost({
      noCaretMember: true,
      selection: () => [{ kind: "textFrame", id: "f1" }],
    });
    const s = await sessionWith(fake.host, engine());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    await s.lowerBinding("Name");
    expect(fake.handed[0]).toMatchObject({ frame: "f1" });
    expect(fake.handed[0]!.caret).toBeUndefined();
  });

  it("falls back to the selected frame when the host does not support text.caret@1", async () => {
    const fake = fakeHost({
      supports: (f) => f !== "text.caret@1",
      // A caret reader is PRESENT but uncapable-gated — it must not be consulted.
      caret: () => ({ storyId: "s7", offset: 42 }),
      selection: () => [{ kind: "textFrame", id: "f1" }],
    });
    const s = await sessionWith(fake.host, engine());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    await s.lowerBinding("Name");
    expect(fake.handed[0]).toMatchObject({ frame: "f1" });
    expect(fake.handed[0]!.story).toBeUndefined();
  });

  it("ignores a caret that is in a DIFFERENT story than the pinned one", async () => {
    // A cell-qualified caret answers null by contract; a caret in another story
    // answers a real offset that would be nonsense here. Both must not leak.
    const fake = fakeHost({
      caret: () => ({ storyId: "elsewhere", offset: 99 }),
    });
    const s = await sessionWith(fake.host, engine());
    const { commitLoweredVariable } = await import("../lower");
    const placed = await commitLoweredVariable(
      fake.host,
      { kind: "variable", target: "a", text: "x", hidden: false },
      "Name",
      "pinned-story",
    );
    expect(placed).toEqual({ storyId: "pinned-story", offset: 0 });
    expect(fake.handed[0]).toMatchObject({ story: "pinned-story", offset: 0 });
    expect(fake.handed[0]!.caret).toBeUndefined();
    void s;
  });

  it("with no caret and no selection the engine mints the frame on the active page, in one call", async () => {
    // No caret, no selection ⇒ the engine's writer mints a frame on the active
    // page and places the variable in it, one batch, one undo step.
    const fake = fakeHost({ caret: () => null, selection: () => [] });
    const s = await sessionWith(fake.host, engine());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    await s.lowerBinding("Name");
    expect(fake.calls()).toBe(0);
    expect(fake.handed).toHaveLength(1);
    expect(fake.handed[0]).toMatchObject({ page: "p1" });
  });
});

// ── §9.9 — the data-set lane ────────────────────────────────────────────────

describe("data_dataset_apply session lane (§9.9)", () => {
  const applies = [
    { variable: "Name", kind: "text", text: "Beta", applicable: true },
    {
      variable: "Photo",
      kind: "image",
      href: "images/beta.png",
      applicable: true,
    },
    { variable: "Badge", kind: "visibility", visible: false, applicable: true },
  ];

  function engineWithSets() {
    return fakeEngine({
      variables: () => ({
        name: "binding1",
        variables: [
          { name: "Name", trait: "textcontent" },
          { name: "Photo", trait: "filereference" },
          { name: "Badge", trait: "visibility" },
        ],
        dataSets: [],
      }),
      capture_data_set: () => ({ name: "Alpha", values: {} }),
      capture_every_record: () => ["Alpha", "Beta"],
      list_data_sets: () => ["Alpha", "Beta"],
      delete_data_set: () => true,
      apply_data_set: () => applies,
      export_variable_library: () => "<svg/>",
      import_variable_library: () => ({
        setName: "binding1",
        variables: 3,
        dataSets: 2,
        unbound: ["Orphan"],
        graphOnly: ["Sales"],
      }),
      data_set_payload_bytes: () => 1234,
    });
  }

  async function wired() {
    const fake = fakeHost({
      placeholders: () => [
        {
          storyId: "s1",
          offset: 12,
          plugin: "media.paged.data",
          key: "Name",
          value: "Alpha",
        },
      ],
    });
    const s = await sessionWith(fake.host, engineWithSets());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    s.addImageBinding("Photo", "u55", "q1", "photo");
    s.addVisibilityBinding("Badge", "u77", "q1", "in_stock", {
      kind: "rectangle",
    });
    return { fake, s };
  }

  it("MEASURES the undo cost: switching a data set is ONE engine handover", async () => {
    const { fake, s } = await wired();
    const result = await s.applyDataSet("Beta");

    expect(result.applied).toBe(3);
    expect(result.skipped).toEqual({});
    // THREE variables moved. The engine's writer was handed them ONCE, in one
    // batch: one undo step; the module wrote nothing itself.
    expect(fake.sets).toHaveLength(1);
    expect(fake.calls()).toBe(0);
    expect(fake.sets[0]!.applies.map((a) => a.variable)).toEqual([
      "Name",
      "Photo",
      "Badge",
    ]);
    expect(fake.sets[0]!.targets.frames).toEqual({ Photo: "u55" });
    expect(fake.sets[0]!.targets.elements).toEqual({ Badge: "rectangle:u77" });
  });

  it("reads the placeholder offset FRESH rather than from the place-time cache", async () => {
    const { fake, s } = await wired();
    await s.applyDataSet("Beta");
    // 12 is what placeholders() answers NOW, not the 0 a first insert used.
    expect(fake.sets[0]!.targets.fields).toEqual({
      Name: { storyId: "s1", offset: 12 },
    });
  });

  it("skips — with the engine's reason — a variable whose address cannot be resolved", async () => {
    const fake = fakeHost({ placeholders: () => [] }); // the field was never placed
    const s = await sessionWith(fake.host, engineWithSets());
    s.addImageBinding("Photo", "u55", "q1", "photo");
    s.addVisibilityBinding("Badge", "u77", "q1", "in_stock", {
      kind: "rectangle",
    });
    const result = await s.applyDataSet("Beta");
    expect(fake.sets[0]!.targets.fields).toEqual({});
    expect(result.applied).toBe(2);
    expect(Object.keys(result.skipped)).toEqual(["Name"]);
    expect(result.skipped.Name).toContain("no placeholder field");
  });

  it("degrades honestly when the engine wasm predates the lane", async () => {
    const fake = fakeHost();
    const s = await sessionWith(fake.host, fakeEngine()); // no variables members
    expect(await s.variables()).toEqual([]);
    expect(await s.listDataSets()).toEqual([]);
    expect(await s.captureDataSet("X")).toEqual([]);
    expect(await s.applyDataSet("X")).toEqual({ applied: 0, skipped: {} });
    expect(await s.exportVariableLibrary()).toBe("");
    expect(await s.dataSetPayloadBytes()).toBe(0);
    // Nothing was written to the document on any of those paths.
    expect(fake.calls()).toBe(0);
    expect(s.getState().message).toContain(
      "needs a newer version of the data tools",
    );
  });

  it("marks a variable unbound when nothing in this document binds it", async () => {
    const fake = fakeHost();
    const s = await sessionWith(fake.host, engineWithSets());
    s.addVariableBinding("Name", "anchor", "q1", "name");
    const vars = await s.variables();
    expect(vars.find((v) => v.name === "Name")?.bound).toBe(true);
    expect(vars.find((v) => v.name === "Badge")?.bound).toBe(false);
  });

  it("surfaces the import report's unapplicable variables in the panel message", async () => {
    const fake = fakeHost();
    const s = await sessionWith(fake.host, engineWithSets());
    const report = await s.importVariableLibrary("<svg/>");
    expect(report.unbound).toEqual(["Orphan"]);
    expect(report.graphOnly).toEqual(["Sales"]);
    expect(s.getState().message).toContain("Orphan");
    expect(s.getState().message).toContain("never applied");
    // Import writes NOTHING to the document.
    expect(fake.calls()).toBe(0);
  });

  it("warns before a bulk capture crosses the D-08 payload cap", async () => {
    const fake = fakeHost();
    const engine = engineWithSets();
    (
      engine as { data_set_payload_bytes?: () => number }
    ).data_set_payload_bytes = () => 60_000;
    const s = await sessionWith(fake.host, engine);
    await s.captureEveryRecord("q1", { nameColumn: "name" });
    expect(s.getState().message).toContain("a document can store");
  });
});
