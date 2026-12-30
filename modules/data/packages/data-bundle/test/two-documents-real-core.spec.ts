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

// Several documents open in one editor (extensions ADR 1117), on the real
// core and the real data engine: the session holds one document at a time,
// so what is checked is that a switch neither mixes two documents nor loses
// what the user did in the one left. Both are the same file, so their
// elements have the same ids.

import { existsSync } from "node:fs";

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { labelledVersion, sessionVersionPath } from "../src/doc-label";
import { documentElements } from "./labelled-items";
import { dataFields, ENGINE_ANCHOR, REQUIRE_REAL_CORE } from "./real-core";
import {
  bootRealEngine,
  DATA_JS_WASM,
  REQUIRE_REAL_ENGINE,
} from "./real-engine";
import { minimalIdml } from "./fixtures/minimal-idml";

const actualEngine = await importActual(() => import("../src/engine"));

const ready = ENGINE_ANCHOR !== null && existsSync(DATA_JS_WASM);
const required = REQUIRE_REAL_CORE || REQUIRE_REAL_ENGINE;

async function loadBundleModule() {
  mock.module("../src/engine", () => ({
    ...actualEngine,
    bootEngine: (today: number) => bootRealEngine(today),
  }));
  return import("../src/index");
}

describe.skipIf(!ready && !required)(
  "the data session under several open documents, real core + engine [data.plugin.persistence]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      while (hosts.length) hosts.pop()!.dispose();
    });

    /** `waits`: whether the host waits for `document.onWillSave` before a
     *  switch (it stops waiting after a while). */
    async function open(waits = true) {
      const h = await createHeadlessHost({
        console: silent,
        resolveFrom: ENGINE_ANCHOR!,
        ...(waits ? {} : { willSave: { register: () => ({ dispose() {} }) } }),
      });
      hosts.push(h);
      await h.load(minimalIdml());
      const mod = await loadBundleModule();
      h.loadBundle(mod.dataBundle);
      const s = mod.sessionFor(h.host)!;
      await s.whenRestored();
      return {
        h,
        s,
        /** The document on screen. */
        id: () => h.host.document.activeId()!,
        async beside(bytes = minimalIdml()) {
          const id = await h.documents.openBeside(bytes);
          await s.whenRestored();
          return id;
        },
        async show(id: string) {
          await h.documents.show(id);
          await s.whenRestored();
        },
        /** The data fields of the document on screen. */
        fields: async () =>
          (await dataFields(h.host as never)).map((f) => [f.key, f.value]),
      };
    }
    type Open = Awaited<ReturnType<typeof open>>;

    async function bind(s: Open["s"], csv: string) {
      await s.registerCsvSource("products", csv);
      s.addQuery("q", "SELECT sku FROM products ORDER BY sku", "recordStream");
      s.addVariableBinding("v", "anchor", "q", "sku");
      await s.lowerAll();
    }

    it("each document has its own data, and the one come back to is as it was left [data.plugin.persistence]", async () => {
      const { h, s, id, beside, show, fields } = await open();
      const a = id();
      await bind(s, "sku\nA-1\nA-2\nA-3\n");
      s.addQuery("q2", "SELECT sku FROM products", "recordStream");
      s.setOutput!("q2");
      s.setPropertyDraft({
        selector: "rectangle:urect",
        path: "x",
        schema: "",
      });
      s.setLocale("de");
      // Null on a data engine from before it named its records.
      const used = await s.chooseRecords!("q");

      const b = await beside();
      expect(s.getState().sources).toEqual([]);
      expect(s.getState().bindings).toEqual([]);
      expect(s.outputQuery!()).toBeNull();
      expect(s.getPropertyDraft()).toBeNull();
      expect(s.usedRecords!()).toBeNull();
      expect(s.getLocale()).toBe("en");
      expect(await h.host.parts.read("session.json")).toBeNull();
      await bind(s, "sku\nB-1\n");
      expect(await fields()).toEqual([["v", "B-1"]]);

      await show(a);
      expect(await fields()).toEqual([["v", "A-1"]]);
      expect(s.getState().queries).toEqual(["q", "q2"]);
      expect(s.outputQuery!()).toBe("q2");
      expect(s.getPropertyDraft()?.selector).toBe("rectangle:urect");
      expect(s.getLocale()).toBe("de");
      // The rows are still there: no query ran again.
      expect(s.getState().records).toMatchObject({ q: 3 });
      expect(s.usedRecords!()).toEqual(used);
      if (used) expect(await s.refStatus!(used)).toEqual({ status: "current" });
      await s.previewRecord("v", 1);
      expect(await fields()).toEqual([["v", "A-2"]]);
      await show(b);
      expect(await fields()).toEqual([["v", "B-1"]]);
    }, 30_000);

    it("a switch leaves a document with nothing waiting as it is [data.plugin.persistence]", async () => {
      const { h, s, id, beside, show } = await open();
      const a = id();
      await bind(s, "sku\nA-1\n");
      await s.flushPersist();
      const bytes = await h.host.documents.exportPaged();
      const b = await beside(bytes);
      expect(s.getState().bindings).toEqual(["v"]);
      const dirty = async () =>
        (await h.host.editor.client.documentMeta()).dirty;
      expect(await dirty()).toBe(false);
      await show(a);
      await show(b);
      expect(s.getState().bindings).toEqual(["v"]);
      expect(await dirty()).toBe(false);
    }, 30_000);

    it("work still running when another document is on screen ends in its own [data.plugin.persistence]", async () => {
      const { h, s, id } = await open(false);
      const a = id();
      await s.registerCsvSource("products", "sku\nA-1\n");
      s.addQuery("q", "SELECT sku FROM products", "recordStream");
      s.addTableBinding("t", "region", "q", [{ header: "SKU", expr: "sku" }]);
      const lowering = s.lowerAll();
      // The host waited as long as it does, and went on.
      const b = await h.documents.openBeside(minimalIdml());
      await lowering;
      await s.whenRestored();
      const stories = (doc: string) =>
        h.host.forDocument(doc)!.document.collection("stories");
      expect(await stories(a)).toHaveLength(1);
      expect(await stories(b)).toHaveLength(0);
      expect(await h.host.parts.read("session.json")).toBeNull();
      expect(s.getState().sources).toEqual([]);
      // What the lowering left to save is in the document it is of.
      const part = await h.host.forDocument(a)!.parts.read("session.json");
      expect(new TextDecoder().decode(part!)).toContain("A-1");
    }, 30_000);

    it("a document's label never names another one's session [data.plugin.persistence]", async () => {
      const { h, s, id, beside, show } = await open();
      const a = id();
      await bind(s, "sku\nA-1\nA-2\n");
      const b = await beside(await h.host.documents.exportPaged());
      await s.refreshData();
      await show(a);
      // Saved by the switch, and waiting for a write to name it.
      s.addVariableBinding("later", "anchor", "q", "sku");
      await show(b);
      await s.refreshData();
      const frame = documentElements(
        (await h.host.document.tree()) as never,
      ).find((e) => e.element.kind === "textFrame")!;
      await s.placeField("q", "sku", frame.element);
      const named = labelledVersion(
        await h.host.document.getDocumentMetadata(),
      )!;
      expect(named).not.toBeNull();
      const version = await h.host.parts.read(sessionVersionPath(named));
      expect(version).not.toBeNull();
      expect(new TextDecoder().decode(version!)).not.toContain("later");
    }, 30_000);

    it("what was defined before the engine was needed is kept too [data.plugin.persistence]", async () => {
      const { s, id, beside, show } = await open();
      const a = id();
      s.addRemoteSource("feed", "https://data.example/x.csv", "csv");
      await beside();
      expect(s.getState().remote).toEqual([]);
      await show(a);
      expect(s.getState().remote.map((r) => r.name)).toEqual(["feed"]);
    }, 30_000);
  },
);
