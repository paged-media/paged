// A view (data ADR 568) of the lighting fixture's query over the REAL stack:
// saved through the data door it is a query of its own, compiled by the
// engine from the grid's filter and sort, read in its order, named by its
// base's key, compiled again when the base changes, and saved with the
// document.
//
// Gate: skips without canvas-wasm or the built data-js wasm, EXCEPT under
// REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  BundleHost,
  DataView,
  PluginManifest,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { ENGINE_ANCHOR, openRealHost, REQUIRE_REAL_CORE } from "./real-core";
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
  id: "com.example.views",
  name: "a view of the data",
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
  "a view of a query over the real stack [data.query.views]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      for (const h of hosts.splice(0)) h.dispose?.();
    });

    it("saved through the data door, a view reads its records in its order, follows its base and is saved with the document", async () => {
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
      expect(s.setQueryKey(QUERY, EXPECT.scope.key)).toBeNull();
      const data = consumer.data;

      // The grid showed Lighting by price, dearest first; saved as a view.
      const view: DataView = {
        base: QUERY,
        filter: [{ field: "price", op: ">", value: "40" }],
        sort: [{ field: "price", desc: true }],
      };
      await data.saveView("dearest", view);
      const skus = async () => {
        const rs = await data.records("dearest");
        const at = rs.schema.fields.findIndex((f) => f.name === "sku");
        return rs.columns[at];
      };
      const table = (await data.tables()).find((t) => t.name === "dearest");
      expect(table).toMatchObject({
        kind: "query",
        key: EXPECT.scope.key,
        view,
        writable: false,
      });
      expect(await skus()).toEqual(["P-101"]);

      // The supplier's update: the view reads the new rows in its order.
      await s.registerCsvSource("products", V2);
      await data.refresh();
      expect(await skus()).toEqual(["P-101", "P-100A", "P-100"]);

      // The base changes: the view is compiled again over it.
      s.addQuery(
        QUERY,
        EXPECT.scope.query.sql.replace("ORDER BY", "AND price < 80 ORDER BY"),
        "recordStream",
      );
      expect(await skus()).toEqual(["P-100A", "P-100"]);

      // Saved with the document: the engine's payload names it a view.
      await h.willSave.fire();
      const part = JSON.parse(
        new TextDecoder().decode((await dataHost.parts.read("session.json"))!),
      ) as {
        engine: { views?: Record<string, DataView> };
      };
      expect(part.engine.views).toEqual({
        dearest: {
          base: QUERY,
          filter: [{ field: "price", op: ">", value: "40" }],
          sort: [{ field: "price", desc: true }],
        },
      });

      // Refused, with the reason: no such base, a view of itself, a table's
      // name.
      await expect(data.saveView("x", { base: "nowhere" })).rejects.toThrow(
        "no query or table nowhere",
      );
      await expect(
        data.saveView("dearest", { base: "dearest" }),
      ).rejects.toThrow("would read itself");
      await expect(data.saveView("products", { base: QUERY })).rejects.toThrow(
        '"products" is a table',
      );
    });
  },
);
