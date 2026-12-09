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

// @feat: plugin-platform.object-model
//
// `host.model` (extensions ADR 1112): paged's object model (engine ADR 1322)
// for plug-ins, answered by the engine's own. The generated files are the
// description's; the runtime has every member the description lists; and on
// the real engine a plug-in holds documents, references, collections, every
// item, properties, units and methods, behind the capability gates.

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ModelFrame,
  ModelObject,
  ObjectsSurface,
  PluginManifest,
} from "@paged-media/plugin-api";

// The generator is a plain .mjs, typed by scripts/gen-object-model.d.mts.
import {
  CATALOG,
  generate,
  MODEL,
  TABLE,
  TYPES,
} from "../../../scripts/gen-object-model.mjs";
import { createHeadlessHost, type HeadlessHost } from "../src/harness";
import { bundleHostModel, ModelError } from "../src/model";
import { MODEL_KINDS, MODEL_MEMBERS } from "../src/model-table.generated";
import { silentConsole as silent } from "../src/testing";

let live: HeadlessHost | null = null;
afterEach(() => {
  live?.dispose();
  live = null;
});

const manifest = (
  id: string,
  capabilities: PluginManifest["capabilities"],
): PluginManifest => ({
  id,
  name: id,
  version: "0.0.0",
  apiVersion: "^0.2.0",
  capabilities,
});

/** A headless host on a blank Letter page and a plug-in host with `caps`. */
async function setup(
  // `labels`: the steps write an item's label (engine ADR 1343, amendment 1).
  capabilities: PluginManifest["capabilities"] = {
    document: { read: "broad", write: "broad", labels: true },
  },
): Promise<{ h: HeadlessHost; host: BundleHost }> {
  const h = (live = await createHeadlessHost({ console: silent }));
  await h.newBlank(612, 792);
  let host: BundleHost | null = null;
  h.loadBundle({
    manifest: manifest("acme.model", capabilities),
    activate(given) {
      host = given;
      return { dispose() {} };
    },
  });
  return { h, host: host! };
}

describe("the generated files are the engine's description", () => {
  it("types and table are current (scripts/gen-object-model.mjs)", () => {
    const { types, table } = generate(
      readFileSync(MODEL, "utf8"),
      readFileSync(CATALOG, "utf8"),
    );
    expect(readFileSync(TYPES, "utf8")).toBe(types);
    expect(readFileSync(TABLE, "utf8")).toBe(table);
  });

  it("every kind of the description is a kind of the table", () => {
    const model = JSON.parse(readFileSync(MODEL, "utf8")) as {
      kinds: Array<{ kind: string }>;
    };
    expect(Object.keys(MODEL_KINDS)).toEqual(model.kinds.map((k) => k.kind));
  });
});

describe("host.model on the real engine", () => {
  it("has every member the description lists for objects, collections and documents", async () => {
    const { host } = await setup();
    const doc = (await host.model.activeDocument())!;
    const page = (await doc.pages.item(0))!;
    for (const m of MODEL_MEMBERS["object"]!) expect(m in page).toBe(true);
    for (const m of MODEL_MEMBERS["collection"]!)
      expect(m in doc.pages).toBe(true);
    // `within` selects the document for the calls a function makes; every
    // call of host.model names its document already.
    for (const m of MODEL_MEMBERS["document"]!.filter((x) => x !== "within"))
      expect(m in doc).toBe(true);
    for (const f of MODEL_MEMBERS["documents"]!)
      expect(f.replace(/^paged\./, "") in host.model).toBe(true);
    for (const [kind, row] of Object.entries(MODEL_KINDS)) {
      const obj = host.model.object({
        document: 0,
        address: kind === "document" ? "doc" : `${kind}:x`,
        kind,
      }) as unknown as Record<string, unknown>;
      for (const c of Object.keys(row.collections)) expect(c in obj).toBe(true);
      for (const m of Object.keys(row.methods))
        expect(typeof obj[m]).toBe("function");
    }
    expect(host.supports("model@1")).toBe(true);
  });

  it("documents, collections, references and units", async () => {
    const { host } = await setup();
    const model = host.model;
    const docs = await model.documents();
    expect(docs.map((d) => d.handle)).toEqual([0]);
    const doc = (await model.activeDocument())!;
    expect(doc.equals(docs[0])).toBe(true);
    expect(await doc.isValid).toBe(true);
    expect(await doc.pageCount).toBe(1);
    expect(await doc.pages.length).toBe(1);

    model.units = "mm";
    const page = (await doc.pages[0])!;
    expect(page.kind).toBe("page");
    const a = (await page.insertTextFrame([10, 10, 30, 60])) as ModelFrame;
    const b = (await page.insertFrame([40, 10, 60, 60])) as ModelFrame;
    expect(a.kind).toBe("frame");
    expect(a.address).toMatch(/^textFrame:/);
    // Lengths in the plug-in's unit, or the call's.
    const mm = await a.get("frameBounds");
    expect(mm.map((n) => Math.round(n * 1000) / 1000)).toEqual([
      10, 10, 30, 60,
    ]);
    const pt = await a.get("frameBounds", { units: "pt" });
    expect(pt.map((n) => Math.round(n * 100) / 100)).toEqual([
      28.35, 28.35, 85.04, 170.08,
    ]);
    expect(() => {
      model.units = "furlong" as never;
    }).toThrow(/units/);

    // Collections: index, item, name, id, filters, iteration.
    expect(await doc.frames.length).toBe(2);
    expect((await doc.frames.item(1))!.equals(b)).toBe(true);
    expect(
      (await doc.frames.itemById(a.address.slice(a.address.indexOf(":") + 1)))!
        .address,
    ).toBe(a.address);
    await a.set("label", "headline");
    expect(await doc.frames.where("[label.Label='headline']").length).toBe(1);
    const texty = doc.frames.where((f) => f.address.startsWith("textFrame:"));
    expect((await texty.toArray()).map((f) => f.address)).toEqual([a.address]);
    expect(await texty.length).toBe(1);
    const seen: string[] = [];
    for await (const f of doc.frames) seen.push(f.address);
    expect(seen).toEqual([a.address, b.address]);
    expect(await doc.frames.map((f) => f.kind)).toEqual(["frame", "frame"]);

    // A reference is the object at its address, through its JSON too.
    const again = model.object(JSON.parse(JSON.stringify(a)));
    expect(again.equals(a)).toBe(true);
    expect(await (again as ModelFrame).get("label")).toBe("headline");
    // A reference row reads as an object.
    const story = (await a.get("story"))!;
    expect(story.kind).toBe("story");
    await story.insertText(0, "Hello\nWorld");
    expect(await story.paragraphs.length).toBe(2);
    expect(await story.paragraphs.everyItem().get("content")).toEqual([
      "Hello",
      "World",
    ]);
    expect((await story.frames.item(0))!.equals(a)).toBe(true);

    // Deleted: it reads nothing and says so.
    await b.delete();
    expect(await b.isValid).toBe(false);
    expect(await a.isValid).toBe(true);
    expect(await doc.frames.length).toBe(1);
  });

  it("every item: arrays, one batch, one undo step", async () => {
    const { h, host } = await setup();
    const doc = (await host.model.activeDocument())!;
    const page = (await doc.pages.item(0))!;
    for (const y of [10, 60, 110]) await page.insertFrame([y, 10, y + 40, 100]);
    const every = doc.frames.everyItem();
    expect(await every.length).toBe(3);
    const before = await every.get("frameOpacity");
    await every.set("frameStrokeWeight", 4);
    expect(await every.get("frameStrokeWeight")).toEqual([4, 4, 4]);
    await every.setProperties({ frameOpacity: 25 });
    expect(await every.get("frameOpacity")).toEqual([25, 25, 25]);
    // All or nothing: a refused value leaves every item as it was.
    const refused = await every.set("frameOpacity", "lots" as never).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(ModelError);
    expect((refused as ModelError).code).toBe("invalidValue");
    expect(await every.get("frameOpacity")).toEqual([25, 25, 25]);
    // One write, one step.
    await h.host.document.undo();
    expect(await every.get("frameOpacity")).toEqual(before);
    // Methods of every item; none on an empty collection.
    const empty = doc.frames.where("[label.Label='none']").everyItem();
    expect(await empty.get("frameOpacity")).toEqual([]);
    expect(await empty.call("delete")).toEqual([]);
    expect(
      (await every.call("inspect")).every((i) => typeof i === "object"),
    ).toBe(true);
    await every.call("delete");
    expect(await doc.frames.length).toBe(0);
  });

  it("refusals carry the engine's code; the lifecycle needs a document host", async () => {
    const { host } = await setup({
      document: { read: "broad", write: "broad" },
      documents: { export: true, open: true },
    });
    const doc = (await host.model.activeDocument())!;
    const page = (await doc.pages.item(0))!;
    const f = (await page.insertTextFrame([72, 72, 200, 300]))!;
    const readOnly = await f.set("overflows" as never, true as never).then(
      () => null,
      (e: unknown) => e as ModelError,
    );
    expect(readOnly).toBeInstanceOf(ModelError);
    expect(readOnly!.message).toMatch(/read-only/);
    const save = await doc.save("/x.paged").then(
      () => null,
      (e: unknown) => e as ModelError,
    );
    expect(save!.code).toBe("noDocumentHost");
    const open = await host.model.open("/x.idml").then(
      () => null,
      (e: unknown) => e as ModelError,
    );
    expect(open!.code).toBe("noDocumentHost");
  });

  it("reads the XML structure as the engine's elements read; importing needs a document host (engine ADR 1358)", async () => {
    const { host } = await setup({
      document: { read: "broad", write: "broad" },
    });
    const doc = (await host.model.activeDocument())!;
    const tags = await doc.xmlTags;
    const root = await doc.xmlRoot;
    expect(Array.isArray(tags)).toBe(true);
    for (const t of tags)
      expect(Object.keys(t).sort()).toEqual(["color", "name"]);
    expect(await doc.xmlElements).toEqual(root === null ? [] : [root]);
    if (root !== null) {
      expect(root.parent).toBeNull();
      expect(tags.map((t) => t.name)).toContain(root.tag);
    }
    const imported = await doc.importXml("<Root/>").then(
      () => null,
      (e: unknown) => e as ModelError,
    );
    expect(imported).toBeInstanceOf(ModelError);
  });

  it("is gated like the other doors", async () => {
    const { host } = await setup({ document: { read: "broad" } });
    const doc = (await host.model.activeDocument())!;
    expect(await doc.pages.length).toBe(1);
    const page = (await doc.pages.item(0))! as ModelObject & {
      insertFrame(b: readonly number[]): Promise<unknown>;
    };
    await expect(page.insertFrame([0, 0, 10, 10])).rejects.toThrow(/denied/);
    await expect(
      (page as unknown as ModelFrame).set("label", "x"),
    ).rejects.toThrow(/denied/);
    expect(await doc.frames.length).toBe(0);
    // The lifecycle is the documents door's.
    await expect(doc.save("/x.paged")).rejects.toThrow(/documents\.export/);
  });

  it("writes a plain label only with capabilities.document.labels (engine ADR 1343, amendment 1)", async () => {
    const { host } = await setup({
      document: { read: "broad", write: "broad" },
    });
    const doc = (await host.model.activeDocument())!;
    const page = (await doc.pages.item(0))! as ModelObject & {
      insertFrame(b: readonly number[]): Promise<ModelFrame>;
    };
    const frame = await page.insertFrame([0, 0, 10, 10]);
    await expect(frame.set("label", "x")).rejects.toThrow(/plain label/);
    await expect(
      frame.set("labels[x-paged:someone.else]", '{"v":1,"data":{}}'),
    ).rejects.toThrow(/label write refused/);
    expect(await frame.get("label")).not.toBe("x");
  });

  it("refuses a read without capabilities.document.read", async () => {
    const { host } = await setup({});
    await expect(host.model.activeDocument()).rejects.toThrow(/document\.read/);
  });
});

describe("host.model's runs", () => {
  it("are host operations: the engine's guards, no wall clock (ADR 1112, amendment of 2026-12-08)", async () => {
    // A call of the model is the SDK's own one-expression script around
    // one member: the user-script deadline (the engine's 2 s default)
    // could not stop the engine's work inside it, only report a write that
    // had committed as a failure. The loop, recursion and stack guards
    // stand; a script keeps its own budget.
    const sent: { kind: string; payload: Record<string, unknown> }[] = [];
    const client = {
      async send(message: { kind: string; payload: Record<string, unknown> }) {
        sent.push(message);
        return {
          kind: "scriptResult",
          payload: { output: ['paged-model:{"value":null}'], error: null },
        };
      },
    };
    const model = bundleHostModel(
      { plugin: "com.example.brand", labels: false },
      () => ({ client: client as never }),
      {} as ObjectsSurface,
      { read() {}, write() {}, documents() {} },
    );
    expect(await model.activeDocument()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.kind).toBe("executeScript");
    expect(sent[0]!.payload["budget"]).toEqual({ wallClockMs: 0 });
    expect(sent[0]!.payload["hostObjects"]).toBe(true);
    // Engine ADR 1343, amendment 1: the run acts for the bundle, from its
    // first statement, on the script's first line.
    const source = String(sent[0]!.payload["source"]);
    expect(source.startsWith('paged.runAs("com.example.brand"); ')).toBe(true);
    expect(source.split("\n")[0]).toContain("paged.runAs");

    // With `capabilities.document.labels`, the run says so.
    sent.length = 0;
    const labelled = bundleHostModel(
      { plugin: "com.example.brand", labels: true },
      () => ({ client: client as never }),
      {} as ObjectsSurface,
      { read() {}, write() {}, documents() {} },
    );
    await labelled.activeDocument();
    expect(
      String(sent[0]!.payload["source"]).startsWith(
        'paged.runAs("com.example.brand", { labels: true }); ',
      ),
    ).toBe(true);
  });
});
