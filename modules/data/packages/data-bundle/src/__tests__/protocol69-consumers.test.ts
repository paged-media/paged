// The engine-protocol-69 consumers, each over fake hosts. The doors are the
// in-tree contract's; where a host may wire no backend (documents, the batch
// measure), both sides of the capability are covered.
//
//  1. the session version named in the document label (persistence follows
//     undo);
//  2. a variable placed at the caret is sent in the caret unit;
//  3. merge to a new document through `host.documents`, else refused with
//     the documented gap;
//  4. overset measured in one `measureStrings` call per face, else per word.
// (A merge that adds pages is ONE batch with in-batch page handles: the
// engine's merge writes it, paged-merge's tests hold it.)

import { describe, expect, it, mock } from "bun:test";
import { waitFor, importActual } from "@paged-media/test-kit";
import { storeDouble } from "./store-double";

import type {
  BundleHost,
  MutateOptions,
  Mutation,
} from "@paged-media/plugin-api";

import {
  labelMutation,
  labelRider,
  labelledVersion,
  sessionVersionPath,
  splitBase,
} from "../doc-label";
import type { DataEngineLike } from "../engine";
import { engineDoc } from "./engine-doc";
import { commitLoweredVariable } from "../lower";
import { contentHash } from "../persist";
import { measureWords, type FrameFont } from "../merge";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../engine"));
const actualStore = await importActual(() => import("../query/store"));
const actualMerge = await importActual(() => import("../merge"));

// ── 1. the session label ────────────────────────────────────────────────────

function recordingDoc(
  reply?: (m: Mutation) => { applied: boolean; error?: unknown },
) {
  const sent: Mutation[] = [];
  const host = {
    document: {
      onWillSave: () => ({ dispose() {} }),
      onDidChange: () => ({ dispose() {} }),
      mutate: async (m: Mutation) => {
        sent.push(m);
        return reply ? reply(m) : { applied: true, pageIds: [], minted: [] };
      },
      meta: async () => ({}),
    },
  } as unknown as BundleHost;
  return { host, sent };
}

describe("the label rides the document write [data.plugin.persistence]", () => {
  const hash = "0123456789abcdef0123456789abcdef";
  const setField: Mutation = {
    op: "setFieldValue",
    args: { storyId: "s", offset: 0, value: "x" },
  };

  it("appends the pending label to a batch and to a field write, nothing else [data.plugin.persistence]", async () => {
    const rec = recordingDoc();
    let pending: string | null = hash;
    const written: string[] = [];
    const host = labelRider(rec.host, {
      pending: () => pending,
      written: (h) => (written.push(h), (pending = null)),
      refused: () => {},
    });
    await host.document.mutate({
      op: "batch",
      args: { ops: [setField] },
    } as Mutation);
    expect(
      (rec.sent[0]!.args as { ops: Mutation[] }).ops.map((o) => o.op),
    ).toEqual(["setFieldValue", "setDocumentMetadata"]);
    expect(written).toEqual([hash]);
    // Nothing pending: the write goes as it is.
    await host.document.mutate(setField);
    expect(rec.sent[1]).toEqual(setField);
    // A pending label wraps a single field write; any other single op is left alone.
    pending = hash;
    const other: Mutation = {
      op: "deleteFrame",
      args: { frameId: "f" },
    } as Mutation;
    await host.document.mutate(other);
    expect(rec.sent[2]).toEqual(other);
    await host.document.mutate(setField);
    expect(rec.sent[3]).toEqual({
      op: "batch",
      args: { ops: [setField, labelMutation(hash)] },
    });
  });

  it("a handover to the engine's writer carries the pending label as docLabel, and the engine's answer settles it [data.plugin.persistence]", async () => {
    const handed: Record<string, unknown>[] = [];
    let answer: Record<string, unknown> = { label: "written" };
    const rec = recordingDoc();
    const host = labelRider(
      {
        ...rec.host,
        manifest: { id: "media.paged.data", version: "0.0.1" },
        model: {
          activeDocument: async () => ({
            dataApply: async (o: { lowered?: Record<string, unknown> }) => (
              handed.push(o.lowered ?? {}),
              answer
            ),
          }),
        },
      } as unknown as BundleHost,
      {
        pending: () => pending,
        written: (h) => (written.push(h), (pending = null)),
        refused: () => (refused += 1),
      },
    );
    let pending: string | null = hash;
    const written: string[] = [];
    let refused = 0;
    const doc = (await host.model.activeDocument())!;
    await doc.dataApply({ lowered: { kind: "table", binding: "t" } } as never);
    expect(handed[0]).toEqual({
      kind: "table",
      binding: "t",
      docLabel: (
        labelMutation(hash, "x-paged:media.paged.data") as {
          args: unknown;
        }
      ).args,
    });
    expect(written).toEqual([hash]);
    // Nothing pending: the handover goes as it is.
    await doc.dataApply({ lowered: { kind: "table", binding: "t" } } as never);
    expect(handed[1]).toEqual({ kind: "table", binding: "t" });
    // An engine that refused the label: the rider stops.
    pending = hash;
    answer = { label: "refused" };
    await doc.dataApply({ lowered: { kind: "table", binding: "t" } } as never);
    expect(refused).toBe(1);
    // A write that changed nothing carries none: still pending.
    pending = hash;
    answer = {};
    await doc.dataApply({ lowered: { kind: "table", binding: "t" } } as never);
    expect(pending).toBe(hash);
    // A preview writes a copy: the label waits for a write of the document.
    const tried = {
      lowered: { kind: "table", binding: "t" },
      preview: {},
    } as never;
    answer = { label: "written" };
    await doc.dataApply(tried);
    expect(handed.at(-1)).toEqual({ kind: "table", binding: "t" });
    expect(pending).toBe(hash);
    // The document's own writes are left as they were.
    expect(rec.sent).toEqual([]);
  });

  it("a composition the engine writes carries the pending label as its docLabel [data.plugin.persistence]", async () => {
    const handed: Record<string, unknown>[] = [];
    const rec = recordingDoc();
    let pending: string | null = hash;
    const written: string[] = [];
    const host = labelRider(
      {
        ...rec.host,
        manifest: { id: "media.paged.data", version: "0.0.1" },
        model: {
          activeDocument: async () => ({
            dataCompose: async (o: Record<string, unknown>) => (
              handed.push(o),
              { frames: 1, label: "written" }
            ),
          }),
        },
      } as unknown as BundleHost,
      {
        pending: () => pending,
        written: (h) => (written.push(h), (pending = null)),
        refused: () => {},
      },
    );
    const doc = (await host.model.activeDocument())!;
    await doc.dataCompose({ binding: "b", page: "p", flow: {} } as never);
    expect(handed[0]).toEqual({
      binding: "b",
      page: "p",
      flow: {},
      docLabel: (
        labelMutation(hash, "x-paged:media.paged.data") as {
          args: unknown;
        }
      ).args,
    });
    expect(written).toEqual([hash]);
    // Nothing pending: the composition goes as it is.
    await doc.dataCompose({ binding: "b", page: "p", flow: {} } as never);
    expect(handed[1]).toEqual({ binding: "b", page: "p", flow: {} });
    expect(rec.sent).toEqual([]);
  });

  it("an engine that refuses the label op: the write goes again without it, and the rider stops [data.plugin.persistence]", async () => {
    const rec = recordingDoc((m) =>
      m.op === "batch"
        ? {
            applied: false,
            error:
              "Mutation::Batch child 1 (setDocumentMetadata): unknown — batch rolled back",
          }
        : { applied: true },
    );
    let pending: string | null = hash;
    const host = labelRider(rec.host, {
      pending: () => pending,
      written: () => {},
      refused: () => (pending = null),
    });
    const o = await host.document.mutate(setField);
    expect(o.applied).toBe(true);
    expect(rec.sent.map((m) => m.op)).toEqual(["batch", "setFieldValue"]);
    expect(pending).toBeNull();
  });

  it("the caller's options ride every send: the labelled batch, the bare retry, a write it leaves alone [data.plugin.persistence]", async () => {
    const sent: { op: string; options?: MutateOptions }[] = [];
    let refuseBatch = false;
    const host = labelRider(
      {
        document: {
          mutate: async (m: Mutation, options?: MutateOptions) => {
            sent.push({ op: m.op, ...(options ? { options } : {}) });
            return refuseBatch && m.op === "batch"
              ? {
                  applied: false,
                  error:
                    "Mutation::Batch child 1 (setDocumentMetadata): unknown — batch rolled back",
                }
              : { applied: true, pageIds: [], appliedSeq: 9 };
          },
        },
      } as unknown as BundleHost,
      { pending: () => hash, written: () => {}, refused: () => {} },
    );
    const options: MutateOptions = { amend: 4, label: "Refresh fields" };
    // Labelled: the batch that carries the label joins and names the step.
    await host.document.mutate(setField, options);
    // Not wrapped: sent as it is, with its options.
    await host.document.mutate(
      { op: "deleteFrame", args: { frameId: "f" } } as Mutation,
      options,
    );
    // The label refused: the bare retry keeps them too.
    refuseBatch = true;
    await host.document.mutate(setField, options);
    expect(sent).toEqual([
      { op: "batch", options },
      { op: "deleteFrame", options },
      { op: "batch", options },
      { op: "setFieldValue", options },
    ]);
  });

  it("reads the version a label names, and nothing else [data.plugin.persistence]", () => {
    expect(labelledVersion({ v: 1, data: { session: hash } })).toBe(hash);
    expect(labelledVersion({ v: 1, data: { session: "../x" } })).toBeNull();
    expect(labelledVersion(null)).toBeNull();
    expect(sessionVersionPath(hash)).toBe(`sessions/${hash}.json`);
  });
});

/** A fake engine: only what persistence, refresh and merge touch. */
function fakeEngine(over?: Partial<DataEngineLike>): DataEngineLike {
  const bindings: { id: string }[] = [];
  return {
    define_source() {},
    define_query() {},
    define_binding(def: unknown) {
      bindings.push({
        id: String((def as { id?: unknown })?.id ?? bindings.length),
      });
    },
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
    payload: () => ({ bindings: [...bindings], queries: [] }),
    load_payload() {},
    free() {},
    ...over,
  } as unknown as DataEngineLike;
}

async function sessionWith(
  host: BundleHost,
  engine: DataEngineLike,
  mergeMock?: Record<string, unknown>,
) {
  mock.module("../engine", () => ({
    ...actualEngine,
    bootEngine: async () => engine,
  }));
  mock.module("../query/store", () => ({
    ...actualStore,
    storeHandle: (e: DataEngineLike) => storeDouble(e),
  }));
  if (mergeMock) {
    mock.module("../merge", () => ({
      ...actualMerge,
      ...mergeMock,
    }));
  }
  const { createSession } = await import("../session");
  return createSession(host, 20613);
}

/** A host with container parts, field placeholders and, when `v69`, the
 *  document label doors over an in-memory label that `mutate` writes. */
function labelHost(opts: {
  v69: boolean;
  label?: string | null;
  parts?: Record<string, string>;
}) {
  const parts = new Map<string, Uint8Array>(
    Object.entries(opts.parts ?? {}).map(([k, v]) => [
      k,
      new TextEncoder().encode(v),
    ]),
  );
  let label: string | null = opts.label ?? null;
  const mutations: Mutation[] = [];
  const reads: string[] = [];
  type Saving = { format: "paged"; switching?: true };
  const willSave: ((ev: Saving) => Promise<void>)[] = [];
  const changes: ((ev: { kind: string }) => void)[] = [];
  const apply = (m: Mutation) => {
    const ops = m.op === "batch" ? (m.args as { ops: Mutation[] }).ops : [m];
    for (const op of ops) {
      if (op.op === ("setDocumentMetadata" as Mutation["op"]))
        label = (op.args as { value: string }).value;
    }
  };
  const document: Record<string, unknown> = {
    mutate: async (m: Mutation) => (
      mutations.push(m),
      apply(m),
      { applied: true, pageIds: [], minted: [] }
    ),
    meta: async () => ({
      activePage: "p1",
      ...(opts.v69 ? { pluginMetadata: [] } : {}),
    }),
    collection: async () => [{ selfId: "p1" }],
    placeholders: async () => [
      {
        storyId: "s1",
        offset: 0,
        plugin: "media.paged.data",
        key: "v",
        value: "old",
      },
    ],
    onWillSave: (f: (ev: Saving) => Promise<void>) => (
      willSave.push(f),
      { dispose() {} }
    ),
    onDidChange: (f: (ev: { kind: string }) => void) => (
      changes.push(f),
      { dispose() {} }
    ),
  };
  if (opts.v69) {
    document.getDocumentMetadata = async () =>
      label ? JSON.parse(label) : null;
    document.setDocumentMetadata = async (env: unknown) => {
      const m = {
        op: "setDocumentMetadata",
        args: { key: "x-paged:media.paged.data", value: JSON.stringify(env) },
      } as unknown as Mutation;
      mutations.push(m);
      apply(m);
      return { applied: true, pageIds: [] };
    };
  }
  const host = {
    manifest: { id: "media.paged.data", version: "0.0.1" },
    log: silent,
    supports: () => true,
    selection: { get: () => [], set: async () => [] },
    network: {
      consentedOrigins: () => [],
      requestConsent: async () => ({ granted: [], denied: [] }),
    },
    parts: {
      write: async (p: string, b: Uint8Array) => void parts.set(p, b),
      read: async (p: string) => (reads.push(p), parts.get(p) ?? null),
      list: async () => [...parts.keys()],
      delete: async (p: string) => void parts.delete(p),
    },
    document,
    // The engine's writers (PM-0023 D9): a refresh's values and the label
    // the handover carries land as one batch on this document.
    model: {
      activeDocument: async () =>
        engineDoc({ document: document as never }).doc,
    },
  } as unknown as BundleHost;
  return {
    host,
    parts,
    mutations,
    reads,
    label: () => (label ? labelledVersion(JSON.parse(label)) : null),
    setLabel: (hash: string | null) =>
      (label = hash ? JSON.stringify({ v: 1, data: { session: hash } }) : null),
    save: async (ev?: { switching: true }) => {
      for (const f of willSave) await f({ format: "paged", ...ev });
    },
    undo: () => {
      for (const f of changes) f({ kind: "undoApplied" });
    },
  };
}

const variable = (text: string) => ({
  kind: "variable",
  target: "anchor",
  text,
  hidden: false,
});

describe("the session version is named in the document label (protocol 69) [data.plugin.persistence]", () => {
  it("with the doors: each version is its own part, and the refresh that follows carries its label [data.plugin.persistence]", async () => {
    const h = labelHost({ v69: true });
    const s = await sessionWith(
      h.host,
      fakeEngine({ resolve_lowered: () => variable("new") }),
    );
    s.addVariableBinding("v", "anchor", "q", "a");
    await s.refreshFields();
    const versions = [...h.parts.keys()].filter((p) =>
      p.startsWith("sessions/"),
    );
    expect(versions).toHaveLength(1);
    expect(h.parts.has("session.json")).toBe(true);
    // The refresh's one write carries the label naming that version.
    const write = h.mutations.at(-1)!;
    expect(write.op).toBe("batch");
    expect((write.args as { ops: Mutation[] }).ops.map((o) => o.op)).toEqual([
      "setFieldValue",
      "setDocumentMetadata",
    ]);
    expect(sessionVersionPath(h.label()!)).toBe(versions[0]);
  });

  it("a change no write carried takes no undo step: the part records the label it extends [data.plugin.persistence]", async () => {
    const h = labelHost({ v69: true });
    const s = await sessionWith(
      h.host,
      fakeEngine({ resolve_lowered: () => variable("new") }),
    );
    s.addVariableBinding("v", "anchor", "q", "a");
    await s.refreshFields();
    const labelled = h.label()!;
    const writes = h.mutations.length;
    s.addVariableBinding("w", "anchor", "q", "b"); // no document write
    await h.save();
    expect(h.mutations.length).toBe(writes); // nothing written to the document
    expect(h.label()).toBe(labelled);
    const part = JSON.parse(
      new TextDecoder().decode(h.parts.get("session.json")!),
    );
    expect(part.base).toBe(labelled);
  });

  for (const [what, ev] of [
    ["a save", undefined],
    ["a switch to another document", { switching: true }],
  ] as const)
    it(`${what} is refused while the data is not in the document, and the next one tries again [data.plugin.persistence]`, async () => {
      const h = labelHost({ v69: true });
      const s = await sessionWith(h.host, fakeEngine({}));
      const write = h.host.parts.write;
      h.host.parts.write = async () => {
        throw new Error("no room is left");
      };
      s.addVariableBinding("v", "anchor", "q", "a");
      // The host asks the person, with the reason.
      for (let n = 0; n < 2; n += 1)
        await expect(h.save(ev)).rejects.toThrow("no room is left");
      expect(s.getState().persistence.status).toBe("pending");
      expect(h.parts.has("session.json")).toBe(false);

      h.host.parts.write = write;
      await h.save(ev);
      expect(s.getState().persistence).toMatchObject({
        status: "saved",
        failed: undefined,
      });
      expect(h.parts.has("session.json")).toBe(true);
    });

  it("reopen: the part while the label names its base, else the labelled version [data.plugin.persistence]", async () => {
    const base = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const other = "cccccccccccccccccccccccccccccccc";
    const latest = JSON.stringify({ v: 1, engine: { tag: "latest" }, base });
    const versions = {
      [sessionVersionPath(other)]: JSON.stringify({
        v: 1,
        engine: { tag: "older" },
      }),
      "session.json": latest,
    };
    const same = labelHost({
      v69: true,
      label: JSON.stringify({ v: 1, data: { session: base } }),
      parts: versions,
    });
    await (await sessionWith(same.host, fakeEngine())).restore();
    expect(same.reads).toEqual(["session.json"]);
    const moved = labelHost({
      v69: true,
      label: JSON.stringify({ v: 1, data: { session: other } }),
      parts: versions,
    });
    await (await sessionWith(moved.host, fakeEngine())).restore();
    expect(moved.reads).toEqual(["session.json", sessionVersionPath(other)]);
  });

  it("restore reads the version the label names before the session part [data.plugin.persistence]", async () => {
    const hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const older = JSON.stringify({
      v: 1,
      engine: { tag: "labelled" },
      locale: "de",
    });
    const latest = JSON.stringify({
      v: 1,
      engine: { tag: "latest" },
      locale: "en",
    });
    const loaded: unknown[] = [];
    const h = labelHost({
      v69: true,
      label: JSON.stringify({ v: 1, data: { session: hash } }),
      parts: { [sessionVersionPath(hash)]: older, "session.json": latest },
    });
    const s = await sessionWith(
      h.host,
      fakeEngine({
        load_payload: (p: unknown) => void loaded.push(p),
      } as never),
    );
    await s.restore();
    // The part does not extend that label (no base): the labelled version.
    expect(h.reads).toEqual(["session.json", sessionVersionPath(hash)]);
  });

  it("the write the data was applied by names the version holding its applied snapshot [data.plugin.persistence]", async () => {
    // The payload's `applied` (editor ADR 291) changes when the document is
    // written from the results. The label that write carries must name the
    // version with the new snapshot: else the session moves past its label
    // right after the write, and the next document write (or a reopen)
    // labels another version than the one the write left.
    const h = labelHost({ v69: true });
    let applied = 0;
    const s = await sessionWith(
      h.host,
      fakeEngine({
        resolve_lowered: () => variable("new"),
        payload: () => ({
          bindings: [{ id: "v" }],
          queries: [],
          ...(applied > 0 ? { applied: { q: { n: applied } } } : {}),
        }),
        mark_rows_applied: () => void applied++,
      } as never),
    );
    s.addVariableBinding("v", "anchor", "q", "a");
    expect(await s.refreshFields()).toBe(1);
    expect(applied).toBeGreaterThan(0);
    const labelled = h.label()!;
    const writes = h.mutations.length;
    await h.save();
    expect(h.mutations.length).toBe(writes);
    expect(h.label()).toBe(labelled);
    // The part on save IS the labelled version, snapshot included.
    const { base, version } = splitBase(h.parts.get("session.json")!);
    expect(base).toBe(labelled);
    expect(await contentHash(version)).toBe(labelled);
    expect(
      new TextDecoder().decode(h.parts.get(sessionVersionPath(labelled))!),
    ).toContain('"applied"');
  });

  it("an undo that takes the label back reloads the version it names, keeping the engines [data.plugin.persistence]", async () => {
    const h = labelHost({ v69: true });
    let freed = 0;
    const loaded: unknown[] = [];
    const s = await sessionWith(
      h.host,
      fakeEngine({
        resolve_lowered: () => variable("new"),
        free: () => void freed++,
        load_payload: (p: unknown) => void loaded.push(p),
      } as never),
    );
    s.addVariableBinding("v", "anchor", "q", "a");
    await s.refreshFields();
    const first = h.label()!;
    s.addVariableBinding("w", "anchor", "q", "b");
    await s.refreshFields();
    const second = h.label()!;
    expect(second).not.toBe(first);
    // Undo the second write: the document's label names the first version.
    h.setLabel(first);
    h.reads.length = 0;
    h.undo();
    await waitFor(() => expect(h.reads).toContain(sessionVersionPath(first)));
    await s.whenRestored();
    // The data engine took the version's recipe; neither engine rebooted.
    expect(loaded).toHaveLength(1);
    expect(freed).toBe(0);
  });
});

// ── 2. insertField at the caret ─────────────────────────────────────────────

describe("a variable placed at the caret is sent in the caret's unit (protocol 69) [data.lower.content]", () => {
  function caretHost(caret: { storyId: string; offset: number } | null) {
    const sent: Record<string, unknown>[] = [];
    const doc = {
      dataApply: async ({ lowered }: { lowered: Record<string, unknown> }) => (
        sent.push(lowered),
        { placed: [{ key: "v", story: "s9", offset: 0 }] }
      ),
    };
    const host = {
      log: silent,
      supports: () => true,
      text: { caret: () => caret },
      selection: { get: () => [] },
      model: { activeDocument: async () => doc },
      document: {
        onWillSave: () => ({ dispose() {} }),
        onDidChange: () => ({ dispose() {} }),
        meta: async () => ({ activePage: "p1" }),
      },
    } as unknown as BundleHost;
    return { host, sent };
  }

  it("at the caret: the story and the caret point, which the engine converts [data.lower.content]", async () => {
    const h = caretHost({ storyId: "s1", offset: 17 });
    await commitLoweredVariable(h.host, variable("x") as never, "v");
    expect(h.sent[0]).toMatchObject({ story: "s1", caret: 17 });
    expect(h.sent[0]).not.toHaveProperty("offset");
  });

  it("without a caret: no caret point (offsets are not caret units) [data.lower.content]", async () => {
    const h = caretHost(null);
    await commitLoweredVariable(h.host, variable("x") as never, "v");
    expect(h.sent[0]).toMatchObject({ page: "p1" });
    expect(h.sent[0]).not.toHaveProperty("caret");
  });
});

// ── 3. merge to a new document ──────────────────────────────────────────────

describe("merge to a new document (D-26) [data.lower.merge-writer]", () => {
  function docsHost(docs?: { declined?: boolean; shows?: string }) {
    const calls: string[] = [];
    let opened: Uint8Array | null = null;
    // The editor announces the opened document (documentLoaded); here the
    // test plays that part.
    const announce: { to: (() => void) | null } = { to: null };
    // `shows`: an editor with tabs, and the one on screen once the copy
    // ("copy") is open.
    let active = "a";
    const heard = new Set<(e: { docId: string }) => void>();
    const host: BundleHost = {
      manifest: { id: "media.paged.data", version: "0.0.1" },
      log: silent,
      // Without `docs` the host wires no documents backend.
      supports: (f: string) => !!docs || !f.startsWith("documents."),
      selection: { get: () => [], set: async () => [] },
      // The copy carries the session part (the query `q`), as an exported
      // `.paged` does.
      parts: {
        write: async () => {},
        read: async (p: string) =>
          p === "session.json"
            ? new TextEncoder().encode(JSON.stringify({ v: 1, engine: {} }))
            : null,
        list: async () => [],
        delete: async () => {},
      },
      document: {
        onWillSave: () => ({ dispose() {} }),
        onDidChange: () => ({ dispose() {} }),
        mutate: async () => ({ applied: true, pageIds: [] }),
        meta: async () => ({ activePage: "p1", documentName: "Catalog" }),
        collection: async () => [{ selfId: "p1" }],
        tree: async () => [],
        ...(docs?.shows
          ? {
              activeId: () => active,
              onDidOpen: (l: (e: { docId: string }) => void) => {
                heard.add(l);
                return { dispose: () => void heard.delete(l) };
              },
            }
          : {}),
      },
      ...(docs?.shows ? { forDocument: () => host } : {}),
      ...(docs
        ? {
            documents: {
              exportPaged: async () => (
                calls.push("export"),
                new Uint8Array([1, 2, 3])
              ),
              open: async (bytes: Uint8Array, o?: { name?: string }) => {
                calls.push(`open:${o?.name}`);
                opened = bytes;
                if (docs.declined) return { opened: false, reason: "declined" };
                if (docs.shows)
                  for (const id of new Set(["copy", docs.shows])) {
                    active = id;
                    for (const l of [...heard]) l({ docId: id });
                  }
                setTimeout(() => announce.to?.(), 0);
                return { opened: true, pageIds: ["p1"] };
              },
            },
          }
        : {}),
    } as unknown as BundleHost;
    return { host, calls, opened: () => opened, announce };
  }
  const engine = () =>
    fakeEngine({
      merge_records: () => ({
        schema: { fields: [] },
        columns: [],
        row_count: 3,
      }),
      query_record_count: () => 3,
      payload: () => ({
        queries: [{ id: "q", sql: "SELECT 1" }],
        bindings: [],
      }),
    } as never);

  it("without the door: refused with the documented gap, the document untouched [data.lower.merge-writer]", async () => {
    const h = docsHost();
    const s = await sessionWith(h.host, engine(), {
      probeTemplate: async () => ({ ok: true, diagnostics: [] }),
    });
    s.addQuery("q", "SELECT 1", "recordStream");
    const r = await s.mergeRecords({ query: "q", destination: "newDocument" });
    expect(r.ok).toBe(false);
    expect(r.diagnostics.join(" ")).toMatch(/cannot open a second document/);
  });

  it("with the door: copies the document, opens the copy and merges there, consuming the template [data.lower.merge-writer]", async () => {
    const h = docsHost({});
    const merged: { template: string }[] = [];
    const s = await sessionWith(h.host, engine(), {
      probeTemplate: async () => ({ ok: true, diagnostics: [] }),
      mergeRecords: async (
        _h: unknown,
        _records: unknown,
        o: { template: string },
      ) => {
        merged.push(o);
        return {
          ok: true,
          plan: null,
          pages: [],
          records: [],
          overset: [],
          mutateCalls: 1,
          diagnostics: [],
        };
      },
    });
    s.addQuery("q", "SELECT 1", "recordStream");
    h.announce.to = () => void s.documentOpened();
    const r = await s.mergeRecords({ query: "q", destination: "newDocument" });
    expect(h.calls).toEqual(["export", "open:Catalog (merged)"]);
    expect([...h.opened()!]).toEqual([1, 2, 3]);
    expect(r.ok).toBe(true);
    expect(merged.map((m) => m.template)).toEqual(["consume"]);
  });

  it("merges in the copy, or not at all where another document is on screen by then [data.lower.merge-writer]", async () => {
    for (const shows of ["copy", "other"]) {
      const h = docsHost({ shows });
      const merged: unknown[] = [];
      const s = await sessionWith(h.host, engine(), {
        probeTemplate: async () => ({ ok: true, diagnostics: [] }),
        mergeRecords: async (_h: unknown, _r: unknown, o: unknown) => {
          merged.push(o);
          return {
            ok: true,
            plan: null,
            pages: [],
            records: [],
            overset: [],
            mutateCalls: 1,
            diagnostics: [],
          };
        },
      });
      s.addQuery("q", "SELECT 1", "recordStream");
      h.host.document.onDidOpen((e) => void s.documentOpened(e));
      const r = await s.mergeRecords({
        query: "q",
        destination: "newDocument",
      });
      expect(r.ok).toBe(shows === "copy");
      expect(merged).toHaveLength(shows === "copy" ? 1 : 0);
    }
  });

  it("the user keeps the current document: nothing merged [data.lower.merge-writer]", async () => {
    const h = docsHost({ declined: true });
    const s = await sessionWith(h.host, engine(), {
      probeTemplate: async () => ({ ok: true, diagnostics: [] }),
    });
    s.addQuery("q", "SELECT 1", "recordStream");
    const r = await s.mergeRecords({ query: "q", destination: "newDocument" });
    expect(r.ok).toBe(false);
    expect(r.diagnostics).toEqual([
      "merge: the user kept the current document",
    ]);
  });
});

// ── 4. overset measurement ──────────────────────────────────────────────────

describe("overset words are measured in one call per face (D-27) [data.lower.merge-writer]", () => {
  const font = (sizePt: number) => ({
    family: "Minion",
    style: null,
    sizePt,
    leadingPt: sizePt * 1.2,
  });
  const tpl: { frames: { font: FrameFont }[] } = {
    frames: [{ font: font(10) }, { font: font(10) }, { font: font(12) }],
  };
  const words = [["a", "bb"], ["bb", "ccc"], ["a"]];

  it("with measureStrings: one call per distinct face and size [data.lower.merge-writer]", async () => {
    const calls: string[][] = [];
    const host = {
      supports: () => true,
      text: {
        measureStrings: async (
          _f: string,
          _s: string | null,
          texts: readonly string[],
        ) => (
          calls.push([...texts]),
          texts.map((t) => ({ advance: t.length }))
        ),
        measureString: async () => {
          throw new Error("must not measure per word");
        },
      },
    } as unknown as BundleHost;
    const m = await measureWords(host, tpl, words);
    expect(calls).toEqual([["a", "bb", "ccc"], ["a"]]);
    expect(m[1]!.advances).toEqual({ bb: 2, ccc: 3 });
    expect(m[2]!.leadingPt).toBeCloseTo(14.4);
  });

  it("without it: one measureString per word, as before [data.lower.merge-writer]", async () => {
    let n = 0;
    // A host that serves no batch (`text.measureStrings@1` false).
    const host = {
      supports: (f: string) => f !== "text.measureStrings@1",
      text: {
        measureString: async (_f: string, _s: string | null, t: string) => (
          n++,
          { advance: t.length }
        ),
      },
    } as unknown as BundleHost;
    const m = await measureWords(host, tpl, words);
    expect(n).toBe(5);
    expect(m[0]!.advances).toEqual({ a: 1, bb: 2 });
  });
});
