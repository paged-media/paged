// The lighting publication fixture (modules/data/conformance/publication/
// lighting, its README) on the editor's path, over the REAL stack: real core
// (canvas-wasm in the headless host) and the real data-js engine.
//
// A record dropped on a design (editor ADR 291) over a query that declares
// its key (`sku`, the fixture's key; engine ADR 1381) keeps the record's key
// and follows it: after the supplier's update (rows-v2.csv inserts P-100A
// above P-101) and Update, the card placed for P-101 still shows P-101. A
// key that is gone, or held twice, fails the card's fields, which keep what
// they showed: nothing stands in. Over a query that declares no key a
// dropped record is still its POSITION (`targets.record`), and the card
// shows whatever row is there after the update: the characterisation below.
//
// Gate: the real-stack tests skip without canvas-wasm or the built data-js
// wasm, EXCEPT under REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1. The
// fixture's own check (rows-v1.csv is the bundled sample) always runs.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost, PluginManifest } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { sampleCsv } from "../src/drop-place";
import {
  dataFields,
  ENGINE_ANCHOR,
  openRealHost,
  REQUIRE_REAL_CORE,
} from "./real-core";
import {
  bootRealEngine,
  DATA_JS_WASM,
  REQUIRE_REAL_ENGINE,
} from "./real-engine";

const actualEngine = await importActual(() => import("../src/engine"));

const ready = ENGINE_ANCHOR !== null && existsSync(DATA_JS_WASM);
const required = REQUIRE_REAL_CORE || REQUIRE_REAL_ENGINE;

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../conformance/publication/lighting",
);
const read = (name: string) => readFileSync(join(FIXTURE, name), "utf8");
const V1 = read("rows-v1.csv");
const V2 = read("rows-v2.csv");
const EXPECT = JSON.parse(read("expect.json")) as {
  scope: { query: { id: string; sql: string }; key: string[] };
};
const QUERY = EXPECT.scope.query.id;

const CONSUMER: PluginManifest = {
  id: "com.example.publication",
  name: "a publication panel",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { data: { read: true, write: true, bind: true } },
};

async function loadBundleModule() {
  mock.module("../src/engine", () => ({
    ...actualEngine,
    bootEngine: (today: number) => bootRealEngine(today),
  }));
  return import("../src/index");
}

type Minted = { minted?: { element: { kind: string; id: string } }[] };

/** A text frame holding `text`; its raw id. */
async function textFrame(
  host: BundleHost,
  bounds: [number, number, number, number],
  text: string,
): Promise<string> {
  const r = (await host.document.mutate({
    op: "batch",
    args: {
      ops: [
        { op: "insertTextFrame", args: { pageId: "usp", bounds } },
        { op: "bindCreated", args: { handle: "f" } },
        { op: "insertText", args: { storyId: "$h:f", offset: 0, text } },
      ],
    },
  } as never)) as Minted;
  return r.minted![0]!.element.id;
}

describe("the lighting fixture", () => {
  it("rows-v1.csv is the editor's bundled sample, row for row", () => {
    expect(V1.trimEnd()).toBe(sampleCsv());
  });

  it("rows-v2.csv inserts P-100A before P-101 in the Lighting query's order", () => {
    const lighting = V2.trimEnd()
      .split("\n")
      .slice(1)
      .map((line) => line.split(","))
      .filter((r) => r[2] === "Lighting")
      .map((r) => r[0]!)
      .sort();
    expect(lighting).toEqual(["P-100", "P-100A", "P-101"]);
  });
});

describe.skipIf(!ready && !required)(
  "the lighting fixture's record drop over the real stack [data.bind.record-status]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      for (const h of hosts.splice(0)) h.dispose?.();
    });

    /** The designer's session: v1 imported, the `lighting` query, a card
     *  for P-100 (record 0) and one for P-101 (record 1), each a text frame
     *  `<<sku>>|<<name>>|<<price>>` filled by the record drop. Then the
     *  supplier's update is imported and Update runs (the data door's
     *  refresh: refresh the data, write the document from it). */
    async function designedThenUpdated(
      opts: {
        key?: "before" | "after";
        update?: string;
        /** Place each card by its key, not its number (data ADR 568). */
        byKey?: boolean;
      } = {},
    ) {
      expect(
        ready,
        "real core and the data-js wasm must both be available",
      ).toBe(true);
      const mod = await loadBundleModule();
      const h = await openRealHost();
      hosts.push(h);
      let dataHost!: BundleHost;
      h.loadBundle({
        ...mod.dataBundle,
        activate: (bh: BundleHost) => {
          dataHost = bh;
          return mod.dataBundle.activate(bh);
        },
      } as typeof mod.dataBundle);
      let consumer!: BundleHost;
      h.loadBundle({
        manifest: CONSUMER,
        activate(bh: BundleHost) {
          consumer = bh;
          return { dispose() {} };
        },
      } as never);
      const s = mod.sessionFor(dataHost)!;
      await s.whenRestored();
      await s.registerCsvSource("products", V1);
      s.addQuery(QUERY, EXPECT.scope.query.sql, "recordStream");
      await s.refreshData();
      expect(s.suggestKey(QUERY)).toEqual(EXPECT.scope.key);
      if (opts.key === "before")
        expect(s.setQueryKey(QUERY, EXPECT.scope.key)).toBeNull();
      const data = consumer.data;

      const fill = async (record: number, top: number) => {
        const frame = await textFrame(
          dataHost,
          [top, 72, top + 20, 400],
          "<<sku>>|<<name>>|<<price>>",
        );
        const placed = await data.placeRecord!(
          `textFrame:${frame}`,
          QUERY,
          opts.byKey ? { key: { sku: ["P-100", "P-101"][record]! } } : record,
        );
        expect(placed.map((p) => p.kind)).toEqual([
          "variable",
          "variable",
          "variable",
        ]);
        return placed.map((p) => p.binding);
      };
      const p100 = await fill(0, 204);
      const p101 = await fill(1, 240);
      if (opts.key === "after")
        expect(s.setQueryKey(QUERY, EXPECT.scope.key)).toBeNull();
      const shown = async (bindings: string[]) => {
        const fields = await dataFields(dataHost as never);
        return bindings.map((b) => fields.find((f) => f.key === b)?.value);
      };
      const designed = {
        p100: await shown(p100),
        p101: await shown(p101),
      };
      // What the drop stored for each field: the record's position.
      const stored = p101.map((b) => s.recordOfBinding(b));
      await h.willSave.fire();
      const part = JSON.parse(
        new TextDecoder().decode((await dataHost.parts.read("session.json"))!),
      ) as {
        targets: { record?: Record<string, unknown> };
        engine: {
          queries: { id: string; key?: string[] }[];
          bindings: { id: string; record?: unknown }[];
        };
      };
      const saved = p101.map((b) => part.targets.record?.[b]);
      const kept = p101.map(
        (b) => part.engine.bindings.find((d) => d.id === b)?.record,
      );

      // The supplier's update, imported over the same source; then Update.
      const before = s.getState().diagnostics.length;
      await s.registerCsvSource("products", opts.update ?? V2);
      await data.refresh();
      return {
        designed,
        stored,
        saved,
        kept,
        queryKey: part.engine.queries.find((q) => q.id === QUERY)?.key,
        updated: { p100: await shown(p100), p101: await shown(p101) },
        positions: p101.map((b) => s.recordOfBinding(b)),
        reported: s
          .getState()
          .diagnostics.slice(before)
          .filter((d) => d.binding && p101.includes(d.binding))
          .map((d) => d.message),
      };
    }

    const P101_KEY = {
      fields: ["sku"],
      values: [{ t: "text", v: "P-101" }],
    };

    it("over a query without a key, a dropped record is its position; after the update the P-101 card shows the inserted row", async () => {
      const r = await designedThenUpdated();
      expect(r.designed.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      expect(r.designed.p101.slice(0, 2)).toEqual(["P-101", "Floor lamp"]);
      // The drop keeps a number, in the session and in the saved part.
      expect(r.stored).toEqual([1, 1, 1]);
      expect(r.saved).toEqual([1, 1, 1]);
      // P-100 is still record 0: its price follows the data.
      expect(r.updated.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      expect(String(r.updated.p100[2])).toContain("44.9");
      // No key: record 1 is P-100A now, so the card placed for P-101 shows
      // the inserted row.
      expect(r.kept).toEqual([undefined, undefined, undefined]);
      expect(r.updated.p101.slice(0, 2)).toEqual([
        "P-100A",
        "Clip-on reading lamp",
      ]);
    });

    it("over a query that declares its key, the P-101 card follows P-101 through the update", async () => {
      const r = await designedThenUpdated({ key: "before" });
      expect(r.designed.p101.slice(0, 2)).toEqual(["P-101", "Floor lamp"]);
      // The key is saved with the query and each field keeps P-101's key;
      // the position stays for a reader that knows only positions.
      expect(r.queryKey).toEqual(["sku"]);
      expect(r.kept).toEqual([P101_KEY, P101_KEY, P101_KEY]);
      expect(r.saved).toEqual([1, 1, 1]);
      // expect.json `v2.placed[1]`: P-101 with its new name, now record 2.
      expect(r.updated.p101.slice(0, 2)).toEqual([
        "P-101",
        "Brass floor lamp with pleated linen shade",
      ]);
      expect(r.positions).toEqual([2, 2, 2]);
      expect(r.updated.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      expect(r.reported).toEqual([]);
    });

    it("a record placed by its key is that record and follows it", async () => {
      const r = await designedThenUpdated({ key: "before", byKey: true });
      expect(r.designed.p101.slice(0, 2)).toEqual(["P-101", "Floor lamp"]);
      expect(r.kept).toEqual([P101_KEY, P101_KEY, P101_KEY]);
      expect(r.updated.p101.slice(0, 2)).toEqual([
        "P-101",
        "Brass floor lamp with pleated linen shade",
      ]);
    });

    it("a key over a query that names its records by none is refused", async () => {
      await expect(designedThenUpdated({ byKey: true })).rejects.toThrow(
        'the query "lighting" names its records by no key',
      );
    });

    it("a key declared after the drop is kept by the records already placed", async () => {
      const r = await designedThenUpdated({ key: "after" });
      expect(r.kept).toEqual([P101_KEY, P101_KEY, P101_KEY]);
      expect(r.updated.p101.slice(0, 2)).toEqual([
        "P-101",
        "Brass floor lamp with pleated linen shade",
      ]);
    });

    it("a key gone from the data, or held twice, fails the card's fields and they keep what they showed", async () => {
      const header = V2.split("\n")[0]!;
      const rows = V2.trimEnd().split("\n").slice(1);
      const gone = [header, ...rows.filter((r) => !r.startsWith("P-101,"))];
      const twice = [
        header,
        ...rows,
        rows.find((r) => r.startsWith("P-101,"))!,
      ];
      for (const update of [gone, twice]) {
        const r = await designedThenUpdated({
          key: "before",
          update: update.join("\n") + "\n",
        });
        expect(r.updated.p101.slice(0, 2)).toEqual(["P-101", "Floor lamp"]);
        expect(r.reported.length).toBeGreaterThan(0);
        expect(r.reported.join("\n")).toContain("sku=P-101");
        // P-100 follows its key as before.
        expect(r.updated.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      }
    });
  },
);
