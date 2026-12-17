// Wave 7 against the REAL stack (real core headless host, real data-js
// engine with its query store), through the loaded bundle:
//
//   · a field's display pattern and its own locale are written into the
//     document, and survive a save and reopen;
//   · a pinned field is left alone by a refresh, the row diff names the row
//     that changed and the binding it reaches, and accept-source writes the
//     source value and re-links;
//   · a rule's condition preview agrees with what it applies, and a
//     per-record paragraph rule styles exactly the paragraphs of the records
//     that fire, with a style read from the document's own collection.
//
// Gate: skips without canvas-wasm or the built data-js wasm, EXCEPT
// under REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1, where a missing piece is a
// failure.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { existsSync } from "node:fs";

import type { BundleHost, PluginManifest } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { defaultDecision } from "../src/panels/refresh-review";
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

// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../src/engine"));

const CSV = "sku,price\nA-1,9.99\nB-2,19.99\nC-3,29.99\n";
// The same products after a price change of A-1.
const CSV2 = "sku,price\nA-1,12.5\nB-2,19.99\nC-3,29.99\n";

const ready = ENGINE_ANCHOR !== null && existsSync(DATA_JS_WASM);
const required = REQUIRE_REAL_CORE || REQUIRE_REAL_ENGINE;

// A plugin that reads the data door's problems.
const CONSUMER: PluginManifest = {
  id: "com.example.problems",
  name: "a problem reader",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { data: { read: true } },
};

async function loadBundleModule() {
  mock.module("../src/engine", () => ({
    ...actualEngine,
    bootEngine: (today: number) => bootRealEngine(today),
  }));
  return import("../src/index");
}

async function exportPaged(host: BundleHost): Promise<Uint8Array> {
  const reply = (await host.editor.client.send({
    kind: "exportPaged",
    payload: {},
  } as never)) as {
    kind: string;
    payload: { bytes?: number[]; error?: string };
  };
  if (reply.kind !== "pagedExported")
    throw new Error(`exportPaged: ${reply.kind} ${reply.payload.error ?? ""}`);
  return Uint8Array.from(reply.payload.bytes!);
}

async function fieldValue(
  host: BundleHost,
  key: string,
): Promise<string | null | undefined> {
  // A placeholder field, or (protocol 71) the text variable `paged:<key>`.
  return (await dataFields(host as never)).find((p) => p.key === key)?.value;
}

describe.skipIf(!ready && !required)(
  "sync review through the real stack [data.bind.sync-review]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      while (hosts.length) hosts.pop()!.dispose();
    });

    async function open(bytes?: Uint8Array) {
      const h = await openRealHost();
      if (bytes) await h.load(bytes);
      hosts.push(h);
      return h;
    }

    it("pattern + locale, pin, row diff, accept source, save and reopen [data.bind.sync-review]", async () => {
      expect(
        ready,
        "real core and the data-js wasm must both be available",
      ).toBe(true);
      const mod = await loadBundleModule();
      const h1 = await open();
      h1.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h1.host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products ORDER BY sku",
        "recordStream",
      );
      s.addVariableBinding("v_price", "anchor", "q", "price");
      await s.lowerAll();
      expect(await fieldValue(h1.host, "v_price")).toBe("9.99");

      // A display pattern and the field's own locale are written now.
      expect(
        await s.setBindingFormat("v_price", { kind: "currency", decimals: 2 }),
      ).toBe(true);
      expect(await fieldValue(h1.host, "v_price")).toBe("$9.99");
      await s.setBindingLocale("v_price", "fr");
      expect(await fieldValue(h1.host, "v_price")).toBe("9,99 €");
      expect(await s.previewBinding("v_price", 1)).toBe("19,99 €");

      // Pin it; the data changes; a refresh leaves the pinned field alone.
      await s.pin("v_price");
      await s.registerCsvSource("products_v2", CSV2);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products_v2 ORDER BY sku",
        "recordStream",
      );
      await s.refreshData();
      const [diff] = await s.rowDiff();
      expect(diff.query).toBe("q");
      expect(diff.key).toEqual(["sku"]);
      expect([
        diff.insertedCount,
        diff.removedCount,
        diff.updatedCount,
      ]).toEqual([0, 0, 1]);
      expect(diff.updated[0]).toEqual({
        index: 0,
        key: "A-1",
        changes: [{ column: "price", before: "9.99", after: "12.5" }],
      });
      expect(diff.affected.map((a) => a.binding)).toEqual(["v_price"]);
      await s.refreshFields();
      expect(await fieldValue(h1.host, "v_price")).toBe("9,99 €");
      const sync = await s.bindingSync();
      expect(sync.find((b) => b.id === "v_price")).toMatchObject({
        status: "pinned",
        locale: "fr",
        format: { inner: "price", pattern: { kind: "currency", decimals: 2 } },
      });

      // Accept the source: the new price, and the binding follows it again.
      expect(await s.acceptSource("v_price")).toBe(true);
      expect(await fieldValue(h1.host, "v_price")).toBe("12,50 €");
      expect(
        (await s.bindingSync()).find((b) => b.id === "v_price")?.status,
      ).toBe("linked");

      // Pin again and save: the decision, the locale and the pattern reopen.
      await s.pin("v_price");
      await h1.willSave.fire();
      const saved = await exportPaged(h1.host);
      const h2 = await open(saved);
      h2.loadBundle(mod.dataBundle);
      const s2 = mod.sessionFor(h2.host)!;
      await s2.whenRestored();
      expect(
        (await s2.bindingSync()).find((b) => b.id === "v_price"),
      ).toMatchObject({
        status: "pinned",
        locale: "fr",
        format: { inner: "price", pattern: { kind: "currency", decimals: 2 } },
      });
      expect(await fieldValue(h2.host, "v_price")).toBe("12,50 €");
    });

    it("an applied data set outlives a preview, a capture and the problem check [data.bind.sync-review]", async () => {
      expect(ready).toBe(true);
      const mod = await loadBundleModule();
      const h = await open();
      h.loadBundle(mod.dataBundle);
      // `h.host` is the last bundle's: the data module's is kept.
      const dataHost = h.host;
      const s = mod.sessionFor(dataHost)!;
      let consumer!: BundleHost;
      h.loadBundle({
        manifest: CONSUMER,
        activate(bh: BundleHost) {
          consumer = bh;
          return { dispose() {} };
        },
      } as never);
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products ORDER BY sku",
        "recordStream",
      );
      s.addVariableBinding("v_price", "anchor", "q", "price");
      await s.lowerAll();
      await s.captureDataSet("Third", 2);
      expect((await s.applyDataSet("Third")).applied).toBe(1);
      expect(await fieldValue(dataHost, "v_price")).toBe("29.99");

      // What the workspace does while the user looks around.
      expect(await s.newlyOversetAt(1)).toEqual([]);
      await s.captureDataSet("Second", 1);
      await consumer.data.issues();
      await s.refreshData();

      // The field is still the user's: a refresh proposes the source and
      // starts at Keep mine, and the loop without a review leaves it.
      const [row] = (await s.reviewRefresh())!;
      expect(row).toMatchObject({
        binding: "v_price",
        current: "29.99",
        incoming: "9.99",
        status: "overridden",
      });
      expect(defaultDecision(row!)).toBe("keep");
      expect(await s.refreshFields()).toBe(0);
      expect(await fieldValue(dataHost, "v_price")).toBe("29.99");
    });

    it("the document update leaves the user's fields; a data set replaces a kept text [data.bind.sync-review]", async () => {
      expect(ready).toBe(true);
      const mod = await loadBundleModule();
      const h1 = await open();
      h1.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h1.host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products ORDER BY sku",
        "recordStream",
      );
      s.addVariableBinding("v_price", "anchor", "q", "price");
      s.addVariableBinding("v_sku", "anchor", "q", "sku");
      await s.lowerAll();
      await s.captureDataSet("Second", 1);
      await s.captureDataSet("Third", 2);

      // The third record's values, kept in a refresh review.
      await s.applyDataSet("Third");
      await s.refreshData();
      await s.commitRefresh({ v_price: "keep", v_sku: "keep" });
      expect(await fieldValue(h1.host, "v_price")).toBe("29.99");

      // Another set replaces them: what was kept before goes with it, and
      // an update of the whole document writes neither it nor the source.
      expect((await s.applyDataSet("Second")).applied).toBe(2);
      expect(await fieldValue(h1.host, "v_price")).toBe("19.99");
      await s.lowerAll();
      expect(await fieldValue(h1.host, "v_price")).toBe("19.99");
      expect(await fieldValue(h1.host, "v_sku")).toBe("B-2");
      expect(
        (await s.bindingSync()).find((b) => b.id === "v_price")?.status,
      ).toBe("overridden");

      // The same in the document reopened.
      await h1.willSave.fire();
      const h2 = await open(await exportPaged(h1.host));
      h2.loadBundle(mod.dataBundle);
      const s2 = mod.sessionFor(h2.host)!;
      await s2.whenRestored();
      await s2.lowerAll();
      expect(await fieldValue(h2.host, "v_price")).toBe("19.99");

      // The source is written when the user asks for it, the kept text of a
      // field they accept it for included.
      await s2.commitRefresh({ v_price: "keep" });
      expect(await s2.acceptSource("v_price")).toBe(true);
      expect(await fieldValue(h2.host, "v_price")).toBe("9.99");
    });

    it("the document update leaves a pinned table, and places one not in the document yet [data.bind.sync-review]", async () => {
      expect(ready).toBe(true);
      const mod = await loadBundleModule();
      const h = await open();
      h.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h.host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      const query = (source: string) =>
        s.addQuery(
          "q",
          `SELECT sku, price FROM ${source} ORDER BY sku`,
          "recordStream",
        );
      query("products");
      s.addTableBinding("t", "region", "q", [
        { header: "Price", expr: "price" },
      ]);
      await s.lowerAll();

      // Every table's cells, as the document has them.
      const tables = async () => {
        const doc = (await h.host.model.activeDocument())!;
        const stories = await doc.stories.map((story) =>
          story.tables.map((table) =>
            table.cells.map((cell) => cell.get("cellText")),
          ),
        );
        return stories.flat().sort();
      };
      const before = ["Price", "9.99", "19.99", "29.99"];
      expect(await tables()).toEqual([before]);

      await s.pin("t");
      await s.registerCsvSource("products_v2", CSV2);
      query("products_v2");
      s.addTableBinding("t_new", "region", "q", [
        { header: "SKU", expr: "sku" },
      ]);
      await s.lowerAll();
      const placed = ["SKU", "A-1", "B-2", "C-3"];
      expect(await tables()).toEqual([before, placed]);

      await s.unpin("t");
      await s.lowerAll();
      const after = ["Price", "12.50", "19.99", "29.99"];
      expect(await tables()).toEqual([after, placed]);
    });

    it("a field at another record keeps that record when its format or locale changes [data.bind.sync-review]", async () => {
      expect(ready).toBe(true);
      const mod = await loadBundleModule();
      const h = await open();
      h.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h.host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products ORDER BY sku",
        "recordStream",
      );
      s.addVariableBinding("v_price", "anchor", "q", "price");
      await s.lowerAll();
      // Place this record: the second.
      await s.previewRecord("v_price", 1);
      expect(await fieldValue(h.host, "v_price")).toBe("19.99");
      await s.setBindingFormat("v_price", { kind: "currency", decimals: 2 });
      expect(await fieldValue(h.host, "v_price")).toBe("$19.99");
      await s.setBindingLocale("v_price", "fr");
      expect(await fieldValue(h.host, "v_price")).toBe("19,99\u00a0€");
      await s.pin("v_price");
      expect(await s.acceptSource("v_price")).toBe(true);
      expect(await fieldValue(h.host, "v_price")).toBe("19,99\u00a0€");
    });

    it("a per-record paragraph rule styles the paragraphs of the records that fire [data.rule.authoring]", async () => {
      expect(ready).toBe(true);
      const mod = await loadBundleModule();
      const h = await open();
      h.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h.host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", CSV);
      s.addQuery(
        "q",
        "SELECT sku, price FROM products ORDER BY sku",
        "recordStream",
      );
      // A story to style: the variable field lands in a fresh frame; three
      // paragraphs go in front of it, one per record.
      s.addVariableBinding("v_sku", "anchor", "q", "sku");
      await s.lowerAll();
      // The variable's frame is the only story (its field may be a text
      // variable, protocol 71, which names no story).
      const stories = await h.host.document.collection<{ selfId: string }>(
        "stories",
      );
      expect(stories).toHaveLength(1);
      const storyId = stories[0]!.selfId;
      const ins = await h.host.document.mutate({
        op: "insertText",
        args: { storyId, offset: 0, text: "A-1\nB-2\nC-3\n" },
      });
      expect(ins.applied).toBe(true);
      const made = await h.host.document.mutate({
        op: "createParagraphStyle",
        args: { selfId: "ParagraphStyle/Low", name: "Low" },
      });
      expect(made.applied).toBe(true);

      // The style is offered from the document's own collection.
      const styles = await s.documentStyles("paragraph");
      expect(styles).toContainEqual({
        selfId: "ParagraphStyle/Low",
        name: "Low",
      });

      // The preview and the applied rule agree: records 0 and 1 fire.
      expect(await s.previewCondition("q", "price < 20")).toEqual({
        fires: [0, 1],
        total: 3,
      });
      expect((await s.checkExpression("stock < 5", "q")).unknownFields).toEqual(
        ["stock"],
      );
      s.addRuleBinding(
        "r_low",
        "r_low",
        "q",
        "price < 20",
        { action: "paragraphStyle", name: "ParagraphStyle/Low" },
        { kind: "storyParagraphs", storyId, firstParagraph: 0 },
      );
      expect(await s.applyRule("r_low")).toBe(2);
      const story = await h.host.document.storyContent(storyId);
      const styled = story!.paragraphs.map((p) => p.paragraphStyle ?? null);
      expect(styled.slice(0, 3)).toEqual([
        "ParagraphStyle/Low",
        "ParagraphStyle/Low",
        styled[2],
      ]);
      expect(styled[2]).not.toBe("ParagraphStyle/Low");
    });
  },
);
