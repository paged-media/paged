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

// PERF BUDGETS — paged.data's BOOT and its REFLOW subscription. Feature
// `data.perf.gates`. The rules are in
// `perf-budgets-commands.spec.ts` and bind here too.

import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  mock,
} from "bun:test";
import { importActual } from "@paged-media/test-kit";

import type { BundleHost } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import manifest from "../../manifest.json";
import { openRealHost } from "../real-core";
import { countingHost, type WorkLog } from "./counting-host";
import {
  BUDGET_TIMEOUT_MS,
  bootCountedStore,
  bootCountedEngine,
  expectBudget,
  onLabelled,
  measure,
  openDataHost,
  printTable,
  productCsv,
  report,
  RUN_BUDGETS,
  sessionOver,
  type CountedStore,
  type Measured,
} from "./harness";

// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../../src/engine"));
const actualStore = await importActual(() => import("../../src/query/store"));

setDefaultTimeout(BUDGET_TIMEOUT_MS);

const settle = () => new Promise((r) => setTimeout(r, 0));

// Protocol 69 (LABELLED, harness.ts): the session version is named in the
// document label (doc-label.ts), so a write from data carries the label op
// (+1 mutation op, same undo step) and first writes the session change it
// is labelled with: the session part and its content-addressed version
// (parts.write ×2, or +1 where the command already flushed), and buildPersisted's
// payload + sync_report (+2 wasm) where nothing flushed before.
// W6: the debounced session write lands inside the 200-event window, and
// writes the version part too (+1). W7: the restore reads the document label
// first (getDocumentMetadata): +1 call, +2 reads. (Until B3b the session also
// probed the engine for labels once per document and asked supports() before
// each label read: 3 calls more.)
describe.skipIf(!RUN_BUDGETS)(
  "perf budgets — boot and reflow [data.perf.gates]",
  () => {
    let h: HeadlessHost | null = null;
    let store: CountedStore | null = null;
    afterEach(() => {
      h?.dispose();
      h = null;
    });
    afterAll(async () => {
      printTable();
    });

    // ── W6: 200 reflow events on a record-flow chain ──────────────────────────
    // AS FOUND (Wave 1): every reflow event re-reads the chain (frameChain +
    // elementGeometry) and re-paginates the WHOLE flow — a resolve, a full
    // stabilize sort of every record — with no debounce or coalescing: 200
    // resize events cost 200 full re-paginations, even though only the last one
    // is ever shown.
    // Wave 4 (persistence): +1 parts.write +1 supports, +1 payload +1 sync_report — one session write for the whole burst.
    // Wave 2: the subscription coalesces the burst — one chain read and one
    // pagination once it is quiet. hostCalls 402 → 4, reads 400 → 2, wasm
    // calls 202 → 3, resolves / sorts 200 → 1, sort keys 665,600 → 3,328.
    const W6: Measured = onLabelled(
      {
        hostCalls: 4,
        hostReads: 2,
        mutates: 0,
        mutationOps: 0,
        undoSteps: null,
        placeholdersRead: 0,
        wasmCalls: 3,
        cellsIn: 0,
        // Was 200 resolves and 200 sorts: every reflow event re-paginated. The
        // TS debounce coalesces the burst into one; the engine caches the
        // stabilized order per result content.
        resolves: 1,
        // 1 → 0: the flow's query is a scan of one table, numbered as delivered
        // (ADR 553, amendment 2026-10-12): no sort.
        stabilizeCalls: 0,
        // Was 665 600: stabilize built two Vec<u8> keys per column per
        // comparison. Wave 2 (engine) compares values in place.
        keyAllocs: 0,
        fingerprints: 0,
        storeQueries: 0,
      },
      { hostCalls: 4 },
    );
    it("W6 re-paginates a record flow across 200 reflow events [data.perf.gates]", async () => {
      h = await openDataHost();
      const { host, work } = countingHost(h.host);
      const engine = await bootCountedEngine();
      store = bootCountedStore(engine);
      const s = await sessionOver(host, engine, store);
      await s.registerCsvSource("products_w6", productCsv(200));
      s.addQuery(
        "q1",
        "SELECT sku, name, price FROM products_w6",
        "recordStream",
      );
      await s.refreshData();
      // Record flow has no session define method yet; define it on the
      // engine directly, the way the pipeline parts do.
      (
        engine.engine as unknown as { define_template(t: unknown): void }
      ).define_template({
        id: "tmpl",
        fields: [{ label: "", expr: "name" }],
        lineHeightPt: 3, // 200 records × 3 pt fit the two frames
      });
      engine.engine.define_binding({
        id: "rf",
        kind: "recordFlow",
        chain: "chain",
        query: "q1",
        template: "tmpl",
        options: { groupBy: [], repeatHeader: false, continuedMarker: false },
      });
      // A two-frame chain.
      const a = await h.host.document.mutate({
        op: "insertTextFrame",
        args: { pageId: "usp" as never, bounds: [50, 50, 400, 250] },
      });
      const b = await h.host.document.mutate({
        op: "insertTextFrame",
        args: { pageId: "usp" as never, bounds: [50, 300, 400, 500] },
      });
      if (!a.applied || !b.applied) throw new Error("frames refused");
      const fa = (a.createdId as { id: string }).id;
      const fb = (b.createdId as { id: string }).id;
      expect(
        (
          await h.host.document.mutate({
            op: "linkFrames",
            args: { from: fa, to: fb },
          })
        ).applied,
      ).toBe(true);
      const story = (await h.host.document.hitTest("usp" as never, [150, 200]))!
        .storyId as string;
      expect((await h.host.document.frameChain(story)).length).toBe(2);

      const flows: { placed: number; frames: unknown[] }[] = [];
      // The debounce runs on timers the test holds: the burst is fired, then
      // the clock is let go once.
      const held: (() => void)[] = [];
      const timers = {
        setTimeout: (fn: () => void) => held.push(fn),
        clearTimeout: (n: unknown) => {
          held[(n as number) - 1] = () => {};
        },
      };
      const sub = s.subscribeChainReflow(
        "rf",
        story,
        (flow) => flows.push(flow as never),
        { timers },
      );
      engine.reset();
      work.reset();
      store.reset();
      const t0 = performance.now();
      for (let i = 1; i <= 200; i++) {
        // Grow frame A by one point per event (a drag-resize's stream).
        const out = await h.host.document.mutate({
          op: "resizeFrame",
          args: { frameId: fa, bounds: [50, 50, 400 + i, 250] },
        });
        expect(out.applied).toBe(true);
        await settle();
      }
      await settle();
      expect(flows.length).toBe(0); // nothing while the burst runs
      for (const fn of held.splice(0)) fn();
      for (let i = 0; i < 20 && flows.length === 0; i++) await settle();
      const ms = performance.now() - t0;
      sub.dispose();
      const snap = work.snapshot();
      const m = measure(snap, engine, store, null);
      // Behaviour: the burst re-paginated ONCE, over the settled chain, and that
      // flow places all 200.
      expect(flows.length).toBe(1);
      expect(flows[0]!.placed).toBe(200);
      report(
        "W6.reflow-200-events",
        m,
        {
          ms,
          bytesIn: engine.log.bytesIn,
          bytesOut: engine.log.bytesOut,
          detail: { repaginations: flows.length },
        },
        snap,
        engine,
      );
      expectBudget("W6", m, W6);
    });

    // ── W7: cold boot ─────────────────────────────────────────────────────────
    // What activate costs the host, and that it boots NO wasm (both engines are
    // lazy: the first command pays). The engine and DuckDB boot times are the
    // first-command price, trended.
    // Wave 4 (persistence): restore on open: +1 parts.read, onDidChange (document switch), onWillSave (flush before save), editor.client.subscribe, +1 log.
    // Wave 6 (sources and query): +5 — contribute.panel (Data query),
    // supports("contribute.importer@1"), contribute.importer (JSON/Parquet),
    // contribute.command (editQuery), contribute.menu (Data ▸ Data query…).
    // Wave 5 (Data Merge): +2 — contribute.command (mergeRecords),
    // contribute.menu (Data ▸ Merge records into the document).
    // Object model (ADR 323/558/559): +4 — supports("contribute.objectModel@1"),
    // contribute.objectModel, contribute.command (bindProperty), and ONE
    // document.tree read: a document without a session part may carry its
    // bindings in labels (an InDesign save drops parts). The document label the
    // open already read is reused, not read again.
    // SDK 0.2.44 / protocol 71 (ADR 559): +2 (measured on 0.70 and 0.71) —
    // the session asks once, as it starts, whether variables are text
    // variables (supports("objects@1") + objects.kinds()), so no command pays
    // for it. The pre-69 base moves by the same two calls (not runnable here).
    // ADR 323 §4 ("Data objects" schema panel): +2 — supports("contribute.
    // schemaPanel@1") and contribute.schemaPanel; its lists start with the
    // first READY session, so activation pays nothing else for them.
    // Panel UX pass: −2 — the Data ▸ Sources… and Dataset catalog… menu rows
    // are gone (the host's Data menu raises those panels by name).
    // The data door (extensions ADR 343): +2 — supports("data@1") and
    // data.serve; the service answers only when another bundle asks.
    // Record templates and pagination (PM-0015 L4): +2 — contribute.panel
    // twice; both panels read the engine only once it runs.
    // Data issues (data ADR 564): +1 — supports("diagnostics.publish@1"),
    // asked once here so no command and no edit pays for it.
    // The door probes are gone (ADR 305, PM-0017): importer, edit context,
    // schema panel and object model are static — −4 supports() calls.
    // Repeat with data (data ADR 571): +2 — contribute.command
    // (repeatWithData), contribute.menu (Data ▸ Repeat the selected group).
    // The data workspace (editor ADR 1245): +1 — contribute.panel.
    // The Data menu's one owner per row (editor ADR 1245): +1 —
    // contribute.menu (Data ▸ Data sources…, a host row before).
    // The six data panels folded into the workspace (editor ADR 1245): −6 —
    // contribute.panel for sources, bindings, dataset preview, query, record
    // templates and record flow pagination.
    // The Data layout's bar (Direct Layout 09.65, 09.66): +9 —
    // supports("contribute.control@1"), contribute.controlGroup twice and
    // contribute.control six times; it reads the session only on a change.
    // Several open documents (extensions ADR 1117): +3, +2 reads — the
    // session asks which document it opens in (document.activeId) and takes
    // that document's own doors (forDocument); the bar's record preview
    // starts over with each document (document.onDidOpen).
    // An application of data templates (data ADR 574): +9 — the three doors it
    // needs (supports()), contribute.documentKind, whose answer says whether
    // the editor keeps templates, and contribute.command for its five
    // commands, which decline elsewhere. Its studio watches nothing before a
    // template opens.
    const W7: Measured = onLabelled(
      {
        hostCalls: 59,
        hostReads: 4,
        mutates: 0,
        mutationOps: 0,
        undoSteps: null,
        placeholdersRead: 0,
        wasmCalls: 0,
        cellsIn: 0,
        resolves: 0,
        stabilizeCalls: 0,
        keyAllocs: 0,
        fingerprints: 0,
        storeQueries: 0,
      },
      { hostCalls: 58, hostReads: 6 },
    );
    it("W7 activates without booting either engine [data.perf.gates]", async () => {
      h = await openRealHost();
      let work: WorkLog | null = null;
      const boots = { engine: 0, store: 0 };
      mock.module("../../src/engine", () => ({
        ...actualEngine,
        bootEngine: async () => {
          boots.engine += 1;
          throw new Error("activate must not boot the engine");
        },
      }));
      mock.module("../../src/query/store", () => ({
        ...actualStore,
        storeHandle: () => {
          boots.store += 1;
          throw new Error("activate must not open the query store");
        },
      }));
      const { activate } = await import("../../src/activate");
      const t0 = performance.now();
      const bundle = h.loadBundle({
        manifest: manifest as never,
        activate: (raw: BundleHost) => {
          const c = countingHost(raw);
          work = c.work;
          return activate(c.host);
        },
      } as never);
      const activateMs = performance.now() - t0;
      await settle();
      const snap = work!.snapshot();
      const m = measure(snap, null, null, null);
      // Behaviour: the data workspace (editor ADR 1245) and the "Data
      // overview" schema panel, the commands and the importer registered, no
      // engine booted.
      expect(h.panelsContributed().length).toBe(2);
      expect(h.schemaPanelsContributed().map((p) => p.id)).toEqual([
        "media.paged.data.panel.objects",
      ]);
      expect(h.importersContributed().map((c) => c.id)).toEqual([
        "media.paged.data.importer.table",
      ]);
      expect(
        h.contributions.filter((c) => c.kind === "command").length,
      ).toBeGreaterThanOrEqual(7);
      expect(boots).toEqual({ engine: 0, store: 0 });

      // The first command's price: boot the data-js wasm, its query store
      // inside it (trended).
      let t1 = performance.now();
      const booted = await bootCountedEngine();
      const engineMs = performance.now() - t1;
      t1 = performance.now();
      await bootCountedStore(booted).handle.tables();
      const storeMs = performance.now() - t1;
      report(
        "W7.cold-boot",
        m,
        {
          ms: activateMs,
          bytesIn: 0,
          bytesOut: 0,
          detail: {
            engineBootMs: Math.round(engineMs),
            storeBootMs: Math.round(storeMs),
          },
        },
        snap,
        null,
      );
      bundle.dispose();
      expectBudget("W7", m, W7);
    });
  },
);
