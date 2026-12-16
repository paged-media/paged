// A record tried on a copy of the document (data ADRs 566 and 569, engine ADR
// 1382) over the REAL stack: real core (canvas-wasm in the headless host) and
// the real data-js engine. A card's narrow title frame holds P-100's short
// name; after the supplier's update, record 2 (P-101) has a long one. Tried
// on a copy, P-101 overflows the frame and P-100 does not, and the document
// keeps what it showed.
//
// Gate: skips without canvas-wasm or the built data-js wasm, EXCEPT under
// REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost, PluginManifest } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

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
const EXPECT = JSON.parse(read("expect.json")) as {
  scope: { query: { id: string; sql: string } };
};
const QUERY = EXPECT.scope.query.id;

const CONSUMER: PluginManifest = {
  id: "com.example.candidates",
  name: "a candidate reader",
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

describe.skipIf(!ready && !required)(
  "a record tried on a copy over the real stack [data.bind.preview-step]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      for (const h of hosts.splice(0)) h.dispose?.();
    });

    it("the long title overflows on the copy, the short one does not, and the document keeps what it showed", async () => {
      expect(
        ready,
        "real core and the data-js wasm must both be available",
      ).toBe(true);
      const mod = await loadBundleModule();
      // A face, so the engine sets the text and can measure overset.
      const h = await openRealHost({
        defaultFont: readFileSync(
          join(
            dirname(fileURLToPath(import.meta.url)),
            "../../../../../engine/core/corpus/fonts/Inter.ttf",
          ),
        ),
      } as never);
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
      await s.registerCsvSource("products", read("rows-v1.csv"));
      s.addQuery(QUERY, EXPECT.scope.query.sql, "recordStream");
      await s.refreshData();

      // A one-line title frame, filled with P-100's short name.
      const r = (await dataHost.document.mutate({
        op: "batch",
        args: {
          ops: [
            {
              op: "insertTextFrame",
              args: { pageId: "usp", bounds: [204, 72, 220, 172] },
            },
            { op: "bindCreated", args: { handle: "f" } },
            {
              op: "insertText",
              args: { storyId: "$h:f", offset: 0, text: "<<name>>" },
            },
          ],
        },
      } as never)) as { minted?: { element: { id: string } }[] };
      const frame = r.minted![0]!.element.id;
      await consumer.data.placeRecord!(`textFrame:${frame}`, QUERY, 0);
      const shown = async () =>
        (await dataFields(dataHost as never)).map((f) => f.value);
      const before = await shown();
      expect(before).toEqual(["Desk lamp"]);

      // The supplier's update: record 2 is now P-101's long name.
      await s.registerCsvSource("products", read("rows-v2.csv"));
      await s.refreshData();
      const long = await s.newlyOversetAt(2);
      expect(long?.length, JSON.stringify(long)).toBe(1);
      expect(await s.newlyOversetAt(0)).toEqual([]);
      // The copy's page, drawn (data ADR 569's picture), even for a record
      // that writes nothing.
      const doc = (await dataHost.model.activeDocument())!;
      const drawn = (await doc.dataApply({
        lowered: {
          kind: "several",
          parts: [{ kind: "fieldValues", writes: [] }],
        },
        preview: { page: "usp", widthPx: 200 },
      })) as { snapshot?: { widthPx: number; png: string } };
      expect(drawn.snapshot?.widthPx).toBe(200);
      // A PNG's signature, in base64.
      expect(drawn.snapshot?.png.startsWith("iVBORw0KGgo")).toBe(true);
      // Nothing was written.
      expect(await shown()).toEqual(before);
    });
  },
);
