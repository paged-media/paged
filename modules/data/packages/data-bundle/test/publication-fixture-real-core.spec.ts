// The lighting publication fixture (modules/data/conformance/publication/
// lighting, its README) on the editor's path, over the REAL stack: real core
// (canvas-wasm in the headless host) and the real data-js engine.
//
// CHARACTERISATION: these tests pin what the record drop does today. A
// record dropped on a design (editor ADR 291) is stored as its POSITION in
// the query's result (`targets.record`), so after the supplier's update
// (rows-v2.csv inserts P-100A above P-101) and Update, the card placed for
// P-101 shows the inserted row. The keyed behaviour the programme's Phase 1
// brings is written as `test.failing` below, and must be turned into a plain
// test when Phase 1 lands.
//
// Gate: the real-stack tests skip without canvas-wasm or the built data-js
// wasm, EXCEPT under REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1. The
// fixture's own check (rows-v1.csv is the bundled sample) always runs.

import { afterEach, describe, expect, it, mock, test } from "bun:test";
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
  scope: { query: { id: string; sql: string } };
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
    async function designedThenUpdated() {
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
          record,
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
      ) as { targets: { record?: Record<string, unknown> } };
      const saved = p101.map((b) => part.targets.record?.[b]);

      // The supplier's update, imported over the same source; then Update.
      await s.registerCsvSource("products", V2);
      await data.refresh();
      return {
        designed,
        stored,
        saved,
        updated: { p100: await shown(p100), p101: await shown(p101) },
      };
    }

    it("a dropped record is stored as its position; after the update the P-101 card shows the inserted row", async () => {
      const r = await designedThenUpdated();
      expect(r.designed.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      expect(r.designed.p101.slice(0, 2)).toEqual(["P-101", "Floor lamp"]);
      // The drop keeps a number, in the session and in the saved part.
      expect(r.stored).toEqual([1, 1, 1]);
      expect(r.saved).toEqual([1, 1, 1]);
      // P-100 is still record 0: its price follows the data.
      expect(r.updated.p100.slice(0, 2)).toEqual(["P-100", "Desk lamp"]);
      expect(String(r.updated.p100[2])).toContain("44.9");
      // TODAY'S DEFECT (Phase 1): record 1 is P-100A now, so the card placed
      // for P-101 shows the inserted row.
      expect(r.updated.p101.slice(0, 2)).toEqual([
        "P-100A",
        "Clip-on reading lamp",
      ]);
    });

    // Phase 1: a placed record is a key (`{ sku: "P-101" }`), so the P-101
    // card shows P-101's new name after the update (expect.json
    // `v2.placed[1]`). Expected to fail until Phase 1 lands.
    test.failing(
      "phase 1: after the update the P-101 card still shows P-101",
      async () => {
        const r = await designedThenUpdated();
        expect(r.updated.p101.slice(0, 2)).toEqual([
          "P-101",
          "Brass floor lamp with pleated linen shade",
        ]);
      },
    );
  },
);
