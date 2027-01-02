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

// A web page as a document of its own (ADR 422), over the real document engine
// and the real layout engine: its pages follow its source inside the step of
// the edit, it opens and saves, and a flattened copy takes nothing from it.
// In the browser: tests/journey/focused/solo-web.journey.spec.ts of the editor.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type {
  BundleHost,
  DocumentKindContribution,
  ElementId,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { webBundle } from "../../src";
import { discoverWebFrames } from "../../src/auto-render";
import { flattenedCopy } from "../../src/document/flattened-copy";
import {
  createWebDocument,
  type WebDocument,
} from "../../src/document/web-document";
import {
  contributeWebKind,
  newWebForm,
  starterCss,
  webFormats,
} from "../../src/document/web-kind";
import type { WebEngine } from "../../src/engine-loader";
import { loadWebSource } from "../../src/source-part";
import { insertWebFrame } from "../../src/insert";
import { blitzPresent, primeBlitz, requireBlitz } from "./blitz";
import { openHost } from "./host";

requireBlitz("web conformance — a web document");

const A4 = [595.3, 841.9];
const A5 = [419.5, 595.3];
const LINES = "<p>One line of text</p>\n";
const utf8 = (text: string) => new TextEncoder().encode(text);

describe.skipIf(!blitzPresent)("a web document", () => {
  let h: HeadlessHost;
  let host: BundleHost;
  let engine: WebEngine;
  let web: WebDocument & { dispose(): void };
  let kind: DocumentKindContribution;
  let entered: ElementId[];
  let told: string[];
  let clock: number;

  beforeAll(async () => {
    h = await openHost();
    // Nothing of the bundle but its manifest: the kind is tried by itself.
    h.loadBundle({ ...webBundle, activate: () => ({ dispose() {} }) });
    engine = await primeBlitz(h.host);
  });
  afterAll(() => h.dispose());

  beforeEach(async () => {
    web?.dispose();
    await h.newBlank(200, 200);
    entered = [];
    told = [];
    clock = 0;
    // The application's doors, which a headless host has none of.
    host = Object.create(h.host, {
      supports: { value: () => true },
      contribute: {
        value: {
          documentKind(contribution: DocumentKindContribution) {
            kind = contribution;
            return { active: true, dispose() {} };
          },
        },
      },
      shell: {
        value: {
          async enterEditContext(_type: string, id: ElementId) {
            entered.push(id);
            return true;
          },
        },
      },
      notify: { value: (n: { title?: string }) => told.push(n.title ?? "") },
    }) as BundleHost;
    web = createWebDocument(host, {
      engine: async () => engine,
      pauseMs: 0,
      now: () => (clock += 5000),
    });
    const file = { name: "" };
    expect(
      contributeWebKind(host, {
        document: web,
        file,
        engine: async () => engine,
      }).active,
    ).toBe(true);
  });

  const sizes = async () => {
    const rows = await host.document.collection<{ sizePt: number[] }>("pages");
    return rows.map(({ sizePt }) =>
      sizePt.map((pt) => Math.round(pt * 10) / 10),
    );
  };
  const steps = async () => (await host.document.undoLog()).undoLen;
  const type = async (part: "html" | "css", text: string) => {
    web.write(part, text);
    await web.flush();
  };
  const frames = async () => (await discoverWebFrames(host)).found.length;

  it("is made with its paper, its source and nothing to undo", async () => {
    await kind.newDocument();
    expect(await sizes()).toEqual([A4]);
    expect(await steps()).toBe(0);
    expect(web.get()).toMatchObject({
      html: "",
      css: starterCss(),
      pages: 1,
      begun: 1,
      problem: null,
    });
    expect(entered).toEqual([web.get().frame!]);
    await kind.newDocument(undefined, { width: 148, height: 210, margin: 10 });
    expect(await sizes()).toEqual([A5]);
    expect(web.get().css).toContain("size: A5;\n  margin: 10mm;");
  });

  it("takes pages as it grows and gives them back, one undo each", async () => {
    await kind.newDocument();
    await type("html", LINES);
    expect(await steps()).toBe(1);
    await type("html", LINES.repeat(80));
    const long = web.get().pages;
    expect(long).toBeGreaterThan(1);
    expect(await sizes()).toEqual(Array(long).fill(A4));
    expect(await steps()).toBe(2);
    await type("html", LINES);
    expect(await sizes()).toEqual([A4]);
    expect(await steps()).toBe(3);

    await web.undo();
    expect(web.get()).toMatchObject({ html: LINES.repeat(80), pages: long });
    expect(await sizes()).toHaveLength(long);
    await web.undo();
    expect(web.get()).toMatchObject({ html: LINES, pages: 1 });
    expect(await sizes()).toEqual([A4]);
    await web.redo();
    expect(web.get()).toMatchObject({ html: LINES.repeat(80), pages: long });
    expect(await sizes()).toHaveLength(long);
    expect(await steps()).toBe(2);
  });

  it("gives the pages the paper its CSS names, in the edit's step", async () => {
    await kind.newDocument();
    await type("html", LINES.repeat(80));
    const onA4 = web.get().pages;
    await type("css", starterCss({ width: 148, height: 210 }));
    expect(web.get().pages).toBeGreaterThan(onA4);
    expect(await sizes()).toEqual(Array(web.get().pages).fill(A5));
    expect(await steps()).toBe(2);
    await web.undo();
    expect(await sizes()).toEqual(Array(onA4).fill(A4));
  });

  it("keeps HTML and CSS typed in one breath two steps, and a burst one", async () => {
    await kind.newDocument();
    web.write("html", "<p>A</p>");
    web.write("css", "p { color: red }");
    await web.flush();
    expect(await steps()).toBe(2);
    await web.undo();
    expect(web.get()).toMatchObject({ html: "<p>A</p>", css: starterCss() });
    await web.redo();
    expect(web.get().css).toBe("p { color: red }");

    clock = 0;
    const quick = createWebDocument(host, {
      engine: async () => engine,
      pauseMs: 0,
      now: () => (clock += 10),
    });
    await quick.begin(web.get().frame!);
    for (const text of ["<p>AB</p>", "<p>ABC</p>", LINES.repeat(80)]) {
      quick.write("html", text);
      await quick.flush();
    }
    expect(await steps()).toBe(3);
    await quick.undo();
    expect(quick.get()).toMatchObject({ html: "<p>A</p>", pages: 1 });
    expect(await sizes()).toHaveLength(1);
    quick.dispose();
  });

  // A write that fails is a refusal (`applied: false`) or a host that does
  // not answer (a rejection): either way what was typed is still to be saved.
  for (const [how, breaking] of [
    ["is refused", 1],
    ["breaks off", 1],
    ["breaks off while the pages follow", 2],
  ] as const)
    it(`keeps what was typed for the next save when a write ${how}`, async () => {
      await kind.newDocument();
      const frame = web.get().frame!;
      // One application follows the document.
      web.dispose();
      let left = 0;
      const document = new Proxy(host.document, {
        get(own, door) {
          const value = Reflect.get(own, door) as unknown;
          if (door !== "mutate")
            return typeof value === "function" ? value.bind(own) : value;
          return async (...args: Parameters<typeof own.mutate>) => {
            left -= 1;
            if (left !== 0) return own.mutate(...args);
            if (how === "is refused")
              return { applied: false, error: "no such frame" };
            throw new Error("the engine did not answer");
          };
        },
      });
      const broken = Object.create(host, {
        document: { value: document },
        forDocument: { value: () => broken },
      }) as BundleHost;
      const own = createWebDocument(broken, {
        engine: async () => engine,
        pauseMs: 60_000,
      });
      await own.begin(frame);
      const text = LINES.repeat(80);
      own.write("html", text);
      left = breaking;
      await expect(own.flush()).rejects.toThrow(
        "The source could not be put into the document",
      );
      expect(own.get()).toMatchObject({ html: text });
      expect(own.get().problem).toBeTruthy();

      await own.flush();
      expect((await loadWebSource(host, frame))!.html).toBe(text);
      expect(own.get()).toMatchObject({ html: text, problem: null });
      expect(own.get().pages).toBeGreaterThan(1);
      expect(await sizes()).toHaveLength(own.get().pages);
      own.dispose();
    });

  it("opens an HTML file on its paper and says what was taken out", async () => {
    await kind.open({
      name: "flyer.html",
      mimeType: "text/html",
      bytes: utf8(
        `<html><head><style>@page { size: A5; margin: 15mm }</style></head>
        <body>${LINES.repeat(60)}<script>alert(1)</script></body></html>`,
      ),
    });
    expect(web.get().pages).toBeGreaterThan(1);
    expect(await sizes()).toEqual(Array(web.get().pages).fill(A5));
    expect(await steps()).toBe(0);
    expect(told.join()).toContain("script");
    await kind.open({
      name: "plain.htm",
      mimeType: "",
      bytes: utf8("<p>No paper named</p>"),
    });
    expect(await sizes()).toEqual([A4]);
    expect(told).toHaveLength(1);
  });

  it("is saved as a project and opens as it was", async () => {
    await kind.newDocument();
    await type("html", LINES.repeat(80));
    const { html, css, pages } = web.get();
    web.write("html", `${html}<p>Typed last</p>`);
    await kind.finishEdit();
    const { bytes, losses } = await kind.serialize("paged");
    expect(losses).toEqual([]);

    await kind.newDocument();
    expect(web.get().html).toBe("");
    await kind.open({ name: "a.paged", mimeType: "", bytes });
    expect(web.get()).toMatchObject({
      html: `${html}<p>Typed last</p>`,
      css,
      pages,
    });
    expect(await steps()).toBe(0);
  });

  it("refuses another project before the open document is let go", async () => {
    await insertWebFrame(h.host, "");
    await insertWebFrame(h.host, "");
    const two = await h.host.documents.exportPaged();
    await kind.newDocument();
    await type("html", "<p>Kept</p>");
    for (const bytes of [two, utf8("no project")])
      await expect(
        kind.open({ name: "other.paged", mimeType: "", bytes }),
      ).rejects.toThrow("not one web document");
    expect(web.get().html).toBe("<p>Kept</p>");
    expect(await steps()).toBe(1);
  });

  it("makes a flattened copy and keeps its source, its pages and its steps", async () => {
    await kind.newDocument();
    await type("html", LINES.repeat(80));
    const before = { ...web.get(), steps: await steps() };
    const { bytes } = await flattenedCopy(host, engine);
    expect({ ...web.get(), steps: await steps() }).toEqual(before);
    expect((await host.document.undoLog()).redoLen).toBe(0);
    expect(await loadWebSource(host, before.frame!)).toMatchObject({
      html: before.html,
    });

    await h.host.nativeDocument.open(bytes);
    expect(await sizes()).toHaveLength(before.pages);
    expect(await frames()).toBe(0);
    const stories = await host.document.collection("stories");
    expect(stories.length).toBeGreaterThanOrEqual(80);
  });
});

describe("what New asks for a web document", () => {
  const form = newWebForm();
  it("offers sizes by name and holds back a margin without room", () => {
    expect(form.presets!.map((p) => p.label)).toEqual([
      "A4",
      "A4 landscape",
      "A5",
      "US Letter",
    ]);
    const fine = { width: 210, height: 297, margin: 20 };
    expect(form.check!(fine).problem).toBeUndefined();
    expect(form.check!({ ...fine, margin: 104 }).problem).toBeTruthy();
    expect(starterCss({ width: 100.5, height: 80, margin: 5 })).toContain(
      "size: 100.5mm 80mm;\n  margin: 5mm;",
    );
  });

  it("saves as a project and only opens HTML", () => {
    const [project, html] = webFormats();
    expect(project!.extensions).toEqual([".paged"]);
    expect(html).toMatchObject({ save: false, template: false });
  });
});
