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
// One object model, two doors (extensions ADR 1112, PM-0022 §2): the same
// operations through a `paged.*` script and through a plug-in's
// `host.model`, each on a fresh blank document of the same engine, give the
// same reads (objects compared as their JSON) and the same document digest
// (`paged.digest()`: every page's display list and the model's state hash).

import { afterEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ModelDocument,
  ModelSurface,
} from "@paged-media/plugin-api";

import { createHeadlessHost, type HeadlessHost } from "../src/harness";
import { silentConsole as silent } from "../src/testing";

let live: HeadlessHost | null = null;
afterEach(() => {
  live?.dispose();
  live = null;
});

interface Ctx {
  m: ModelSurface;
  d: ModelDocument;
  v: Record<string, any>;
}

/** One operation: as script source (a read is an expression, a write a
 *  statement), and through `host.model`. */
interface Step {
  name: string;
  read?: true;
  script: string;
  plugin(c: Ctx): Promise<unknown> | unknown;
}

const STEPS: Step[] = [
  {
    name: "units",
    script: `paged.units = "mm"`,
    plugin: (c) => {
      c.m.units = "mm";
    },
  },
  {
    name: "pages",
    read: true,
    script: `d.pages.length`,
    plugin: (c) => c.d.pages.length,
  },
  {
    name: "insert a text frame",
    script: `v.a = d.pages[0].insertTextFrame([20, 20, 60, 100])`,
    plugin: async (c) => {
      c.v.a = await (await c.d.pages.item(0))!.insertTextFrame([
        20, 20, 60, 100,
      ]);
    },
  },
  {
    name: "insert a frame and an oval",
    script: `v.b = d.pages[0].insertFrame([70, 20, 120, 100]); v.c = d.pages[0].insertOval([130, 20, 170, 60])`,
    plugin: async (c) => {
      const page = (await c.d.pages[0])!;
      c.v.b = await page.insertFrame([70, 20, 120, 100]);
      c.v.c = await page.insertOval([130, 20, 170, 60]);
    },
  },
  {
    name: "the frames",
    read: true,
    script: `d.frames.toArray()`,
    plugin: (c) => c.d.frames.toArray(),
  },
  {
    name: "bounds in mm",
    read: true,
    script: `v.a.frameBounds`,
    plugin: (c) => c.v.a.get("frameBounds"),
  },
  {
    name: "bounds in pt from the spread",
    read: true,
    script: `v.a.get("frameBounds", { units: "pt", origin: "spread" })`,
    plugin: (c) => c.v.a.get("frameBounds", { units: "pt", origin: "spread" }),
  },
  {
    name: "a label",
    script: `v.a.label = "headline"`,
    plugin: (c) => c.v.a.set("label", "headline"),
  },
  {
    name: "text into the story",
    script: `v.a.story.insertText(0, "Hello\\nWorld")`,
    plugin: async (c) =>
      (await c.v.a.get("story")).insertText(0, "Hello\nWorld"),
  },
  {
    name: "the story's paragraphs",
    read: true,
    script: `v.a.story.paragraphs.everyItem().content`,
    plugin: async (c) =>
      (await c.v.a.get("story")).paragraphs.everyItem().get("content"),
  },
  {
    name: "a stroke on every frame",
    script: `d.frames.everyItem().frameStrokeWeight = 0.5`,
    plugin: (c) => c.d.frames.everyItem().set("frameStrokeWeight", 0.5),
  },
  {
    name: "every frame's stroke",
    read: true,
    script: `d.frames.everyItem().frameStrokeWeight`,
    plugin: (c) => c.d.frames.everyItem().get("frameStrokeWeight"),
  },
  {
    name: "properties as one write",
    script: `v.b.properties = { frameOpacity: 50, label: "art" }`,
    plugin: (c) => c.v.b.setProperties({ frameOpacity: 50, label: "art" }),
  },
  {
    name: "a selector",
    read: true,
    script: `d.frames.where("[label.Label='art']").toArray()`,
    plugin: (c) => c.d.frames.where("[label.Label='art']").toArray(),
  },
  {
    name: "a predicate",
    read: true,
    script: `d.frames.where((f) => f.label === "headline").toArray()`,
    plugin: (c) =>
      c.d.frames
        .where(async (f) => (await f.get("label")) === "headline")
        .toArray(),
  },
  {
    name: "by id and by index",
    read: true,
    script: `[d.frames.itemById(v.b.address.split(":")[1]), d.frames[2], d.frames.item(7)]`,
    plugin: async (c) => [
      await c.d.frames.itemById(c.v.b.address.split(":")[1]),
      await c.d.frames[2],
      await c.d.frames.item(7),
    ],
  },
  {
    name: "a frame's properties",
    read: true,
    script: `v.b.properties`,
    plugin: (c) => c.v.b.properties,
  },
  {
    name: "a page's name and spread",
    read: true,
    script: `[d.pages[0].name, d.pages[0].spread, d.spreads[0].pages.length]`,
    plugin: async (c) => {
      const page = (await c.d.pages[0])!;
      return [
        await page.get("name"),
        await page.get("spread"),
        await (await c.d.spreads[0])!.pages.length,
      ];
    },
  },
  {
    name: "duplicate",
    script: `v.e = v.b.duplicate(5, 5)[0]`,
    plugin: async (c) => {
      c.v.e = (await c.v.b.duplicate(5, 5))[0];
    },
  },
  {
    name: "delete",
    script: `v.c.delete()`,
    plugin: (c) => c.v.c.delete(),
  },
  {
    name: "validity",
    read: true,
    script: `[v.a.isValid, v.c.isValid, v.e.isValid, d.frames.length]`,
    plugin: async (c) => [
      await c.v.a.isValid,
      await c.v.c.isValid,
      await c.v.e.isValid,
      await c.d.frames.length,
    ],
  },
  // Engine ADRs 1340-1342: the kinds' collections and their add, ranges,
  // groups, transforms, layers, swatches, labels by key and the rulers.
  {
    name: "add a rectangle and an oval with properties",
    script: `v.r = d.pages[0].rectangles.add({ frameBounds: [180, 20, 220, 90], label: "r" }); v.o = d.pages[0].ovals.add({ frameBounds: [230, 20, 270, 90], frameStrokeWeight: 1 })`,
    plugin: async (c) => {
      const page = (await c.d.pages[0])!;
      c.v.r = await page.rectangles.add({
        frameBounds: [180, 20, 220, 90],
        label: "r",
      });
      c.v.o = await page.ovals.add({
        frameBounds: [230, 20, 270, 90],
        frameStrokeWeight: 1,
      });
    },
  },
  {
    name: "the kinds' collections and a range",
    read: true,
    script: `[d.pages[0].rectangles.length, d.pages[0].ovals.length, d.rectangles.toArray(), d.frames.itemByRange(1, 2).toArray()]`,
    plugin: async (c) => {
      const page = (await c.d.pages[0])!;
      return [
        await page.rectangles.length,
        await page.ovals.length,
        await c.d.rectangles.toArray(),
        await c.d.frames.itemByRange(1, 2).toArray(),
      ];
    },
  },
  {
    name: "group them and move the group",
    script: `v.g = d.groups.add([v.r, v.o]); v.g.transform({ translate: [5, 10] })`,
    plugin: async (c) => {
      c.v.g = await c.d.groups.add([c.v.r, c.v.o]);
      await c.v.g.transform({ translate: [5, 10] });
    },
  },
  {
    name: "the group and its members",
    read: true,
    script: `[v.g.frames.length, v.r.group, v.g.frameBounds, v.o.frameBounds]`,
    plugin: async (c) => [
      await c.v.g.frames.length,
      await c.v.r.get("group"),
      await c.v.g.get("frameBounds"),
      await c.v.o.get("frameBounds"),
    ],
  },
  {
    name: "turn a frame about its centre",
    script: `v.a.transform({ rotate: 90 }, "CenterAnchor")`,
    plugin: (c) => c.v.a.transform({ rotate: 90 }, "CenterAnchor"),
  },
  {
    name: "a layer, a swatch and a label by key",
    script: `v.l = d.layers.add({ layerName: "Top" }); v.b.itemLayer = v.l; d.swatches.add({ name: "Spot", space: "CMYK", value: [0, 50, 100, 0], model: "Spot" }); v.b.frameFillColor = "Spot"; v.b.set("labels[job]", "4711")`,
    plugin: async (c) => {
      c.v.l = await c.d.layers.add({ layerName: "Top" });
      await c.v.b.set("itemLayer", c.v.l);
      await c.d.swatches.add({
        name: "Spot",
        space: "CMYK",
        value: [0, 50, 100, 0],
        model: "Spot",
      });
      await c.v.b.set("frameFillColor", "Spot");
      await c.v.b.set("labels[job]", "4711");
    },
  },
  {
    name: "the rulers",
    script: `d.documentRulerOrigin = "SpineOrigin"; d.documentZeroPoint = [10, 20]; d.documentHorizontalUnits = "Ciceros"`,
    plugin: async (c) => {
      await c.d.set("documentRulerOrigin", "SpineOrigin");
      await c.d.set("documentZeroPoint", [10, 20]);
      await c.d.set("documentHorizontalUnits", "Ciceros");
    },
  },
  {
    name: "overprint black, on by default",
    read: true,
    script: `d.documentOverprintBlack`,
    plugin: (c) => c.d.get("documentOverprintBlack"),
  },
  {
    name: "overprint black off",
    script: `d.documentOverprintBlack = false`,
    plugin: async (c) => {
      await c.d.set("documentOverprintBlack", false);
    },
  },
  {
    name: "overprint black, read back",
    read: true,
    script: `d.documentOverprintBlack`,
    plugin: (c) => c.d.get("documentOverprintBlack"),
  },
  {
    name: "the page size new pages take",
    script: `d.documentPageWidth = 400; d.documentPageHeight = 500`,
    plugin: async (c) => {
      await c.d.set("documentPageWidth", 400);
      await c.d.set("documentPageHeight", 500);
    },
  },
  {
    name: "the page size, read back",
    read: true,
    script: `[d.documentPageWidth, d.documentPageHeight]`,
    plugin: async (c) => [
      await c.d.get("documentPageWidth"),
      await c.d.get("documentPageHeight"),
    ],
  },
  {
    name: "reads through the rulers",
    read: true,
    script: `[v.a.frameBounds, v.b.get("frameBounds", { units: "ruler", origin: "ruler" }), v.b.get("labels[job]"), v.b.itemLayer, d.layers.length]`,
    plugin: async (c) => [
      await c.v.a.get("frameBounds"),
      await c.v.b.get("frameBounds", { units: "ruler", origin: "ruler" }),
      await c.v.b.get("labels[job]"),
      await c.v.b.get("itemLayer"),
      await c.d.layers.length,
    ],
  },
  {
    name: "a reference's JSON",
    read: true,
    script: `paged.object(JSON.parse(JSON.stringify(v.e))).frameOpacity`,
    plugin: (c) =>
      c.m
        .object(JSON.parse(JSON.stringify(c.v.e)))
        .get("frameOpacity" as never),
  },
  {
    name: "inspect",
    read: true,
    script: `v.e.inspect()`,
    plugin: (c) => c.v.e.inspect(),
  },
  // Text (engine ADRs 1345-1348): units, ranges, a frame's text, find and
  // change, tables.
  {
    name: "a frame's text written",
    script: `v.a.frameText = "Alpha beta gamma.\\nDelta epsilon."`,
    plugin: (c) => c.v.a.set("frameText", "Alpha beta gamma.\nDelta epsilon."),
  },
  {
    name: "the text in units",
    read: true,
    script: `[v.a.story.words.everyItem().content, v.a.story.characters.length, v.a.story.insertionPoints.length, v.a.lines.length, v.a.story.textStyleRanges.length]`,
    plugin: async (c) => {
      const s = await c.v.a.get("story");
      return [
        await s.words.everyItem().get("content"),
        await s.characters.length,
        await s.insertionPoints.length,
        await c.v.a.lines.length,
        await s.textStyleRanges.length,
      ];
    },
  },
  {
    name: "a range written and formatted",
    script: `v.a.story.range(6, 10).content = "BETA"; v.a.story.words[0].characterFontSize = 18`,
    plugin: async (c) => {
      const s = await c.v.a.get("story");
      await (await s.range(6, 10)).set("content", "BETA");
      await (await s.words.item(0))!.set("characterFontSize", 18);
    },
  },
  {
    name: "find and change",
    read: true,
    script: `[d.find("[aeiou]", { mode: "pattern" }), v.a.story.paragraphs[1].change("(\\\\w+)\\\\.", "<$1>", { mode: "pattern" }), v.a.story.content]`,
    plugin: async (c) => {
      const s = await c.v.a.get("story");
      return [
        await c.d.find("[aeiou]", { mode: "pattern" }),
        await (await s.paragraphs.item(1))!.change("(\\w+)\\.", "<$1>", {
          mode: "pattern",
        }),
        await s.get("content"),
      ];
    },
  },
  {
    name: "a table",
    script: `v.a.story.insertTable({ rows: 2, cols: 2 }); v.a.story.tables[0].cells[3].cellText = "D"`,
    plugin: async (c) => {
      const s = await c.v.a.get("story");
      await s.insertTable({ rows: 2, cols: 2 });
      const t = (await s.tables.item(0))!;
      await (await t.cells.item(3))!.set("cellText", "D");
    },
  },
  {
    name: "the table's cells",
    read: true,
    script: `v.a.story.tables[0].cells.everyItem().cellText`,
    plugin: async (c) => {
      const t = (await (await c.v.a.get("story")).tables.item(0))!;
      return t.cells.everyItem().get("cellText");
    },
  },
];

/** The steps as one `paged.*` script: what it read, in order. */
function asScript(steps: readonly Step[]): string {
  const body = steps
    .map((s) =>
      s.read ? `reads.push(JSON.stringify(${s.script}));` : `${s.script};`,
    )
    .join("\n");
  return `const d = paged.activeDocument();
const v = {};
const reads = [];
${body}
console.log("READS " + JSON.stringify(reads));`;
}

async function digest(h: HeadlessHost): Promise<unknown> {
  const r = await h.runScript("console.log('DIGEST ' + paged.digest())");
  expect(r.error).toBeNull();
  const line = r.output.find((l) => l.includes("DIGEST "))!;
  return JSON.parse(line.slice(line.indexOf("DIGEST ") + 7));
}

describe("a paged.* script and host.model are one object model", () => {
  it("the same operations read the same and leave the same document", async () => {
    const h = (live = await createHeadlessHost({ console: silent }));
    let host: BundleHost | null = null;
    h.loadBundle({
      manifest: {
        id: "acme.parity",
        name: "parity",
        version: "0.0.0",
        apiVersion: "^0.2.0",
        capabilities: { document: { read: "broad", write: "broad" } },
      },
      activate(given) {
        host = given;
        return { dispose() {} };
      },
    });

    // Through a script.
    await h.newBlank(612, 792);
    // Without the console's two seconds: this asks what a script does, not
    // how fast a busy machine runs it.
    const run = await h.runScript(asScript(STEPS), {
      budget: { wallClockMs: 0 },
    });
    expect(run.error).toBeNull();
    const line = run.output.find((l) => l.includes("READS "))!;
    const scriptReads = JSON.parse(
      line.slice(line.indexOf("READS ") + 6),
    ) as string[];
    const scriptDigest = await digest(h);

    // Through the plug-in API, on a fresh document.
    await h.newBlank(612, 792);
    const m = host!.model;
    const c: Ctx = { m, d: (await m.activeDocument())!, v: {} };
    const pluginReads: string[] = [];
    for (const s of STEPS) {
      const out = await s.plugin(c);
      if (s.read) pluginReads.push(JSON.stringify(out));
    }
    const pluginDigest = await digest(h);

    const names = STEPS.filter((s) => s.read).map((s) => s.name);
    expect(pluginReads.length).toBe(names.length);
    for (let i = 0; i < names.length; i++)
      expect({ read: names[i], value: pluginReads[i] }).toEqual({
        read: names[i],
        value: scriptReads[i],
      });
    expect(pluginDigest).toEqual(scriptDigest);
    // Not vacuous: the operations wrote.
    await h.newBlank(612, 792);
    expect(await digest(h)).not.toEqual(scriptDigest);
  });
});
