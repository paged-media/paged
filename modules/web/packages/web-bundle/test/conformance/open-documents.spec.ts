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

// Several documents open under the one bundle (extensions ADR 1117),
// through the real host and the real Blitz engine. The documents here are
// COPIES: their frames have the same ids, so work that lands in the wrong
// one is accepted there, and nothing but the document tells. Each case puts
// the other document on screen while something is at work, or in between,
// and looks at both afterwards.

import { afterEach, describe, expect, it } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import {
  DEFAULT_SOURCE,
  type SceneLayer,
  type WebFrameSource,
} from "@paged-media/web-model";

import { webBundle } from "../../src";
import { autoRendererFor } from "../../src/auto-render";
import { inFrameSessionFor } from "../../src/in-frame-edit";
import { hostHere } from "../../src/open-document";
import { bakeSelectedWebFrame } from "../../src/bake-to-document";
import { insertWebFrame } from "../../src/insert";
import {
  loadWebSource,
  writeResourcePart,
  writeWebSource,
} from "../../src/source-part";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";
import { blitzPresent, layerText, primeBlitz, requireBlitz } from "./blitz";
import { openBehind, openHost } from "./host";

requireBlitz("web conformance — several open documents");

const src = (
  html: string,
  extra: Partial<WebFrameSource> = {},
): WebFrameSource => ({
  ...DEFAULT_SOURCE,
  html,
  css: "body{margin:0} p{margin:0 0 6px;font-size:16px;line-height:20px}",
  ...extra,
});
const idOf = (id: ElementId) => (id as { id: string }).id;

type Read = "tree" | "elementGeometry" | "getMetadata" | "meta";

describe.skipIf(!blitzPresent)(
  "web conformance — several open documents (real host + real Blitz)",
  () => {
    let h: HeadlessHost;
    let host: BundleHost;
    /** The documents' ids, A on screen first, and a host kept on each. */
    let a: string;
    let b: string;
    let A: BundleHost;
    let B: BundleHost;
    /** Their one web frame, the same id in both. */
    let frame: ElementId;
    /** Every layer submitted: into which document, and what it shows. */
    let drawn: { doc: string; id: string; text: string }[];
    let cleared: { doc: string; id: string }[];

    afterEach(() => h?.dispose());
    const idle = () => autoRendererFor(host)!.idle();

    async function insertFrame(into: BundleHost): Promise<ElementId> {
      const out = await into.document.mutate({
        op: "insertFrame",
        args: { pageId: W1_EMPTY_PAGE.pageId, bounds: [60, 60, 180, 300] },
      } as never);
      if (!out.applied || !out.createdId) throw new Error("no frame");
      return out.createdId as ElementId;
    }

    async function two(
      inA: WebFrameSource,
      inB: WebFrameSource,
      sheet: { url: string; a?: string; b?: string } = { url: "" },
    ): Promise<void> {
      h = await openHost();
      drawn = [];
      cleared = [];
      const editor = h.host.editor as unknown as { sceneLayers?: unknown };
      const doc = () => h.documents.activeId()!;
      editor.sceneLayers = {
        async submit(id: string, layer: SceneLayer) {
          drawn.push({ doc: doc(), id, text: layerText(layer) });
        },
        async clear(id: string) {
          cleared.push({ doc: doc(), id });
        },
      };
      await h.load(W1_EMPTY_PAGE.bytes());
      a = h.documents.activeId()!;
      b = await openBehind(h, W1_EMPTY_PAGE.bytes());
      await primeBlitz(h.host as unknown as BundleHost);
      h.loadBundle(webBundle);
      host = h.host as unknown as BundleHost;
      A = host.forDocument(a)!;
      B = host.forDocument(b)!;
      frame = await insertFrame(A);
      expect(await insertFrame(B)).toEqual(frame);
      const bytes = (s: string) => new TextEncoder().encode(s);
      if (sheet.a) await writeResourcePart(A, sheet.url, bytes(sheet.a));
      if (sheet.b) await writeResourcePart(B, sheet.url, bytes(sheet.b));
      await writeWebSource(A, frame, inA);
      await writeWebSource(B, frame, inB);
      await idle();
    }

    /** Put `id` on screen while the next `door` read of the document on
     *  screen is out: its answer arrives with the other one in front. */
    function showDuring(door: Read, id: string): void {
      const doors = [
        host.document,
        hostHere(host).document,
      ] as unknown as Record<Read, (...args: unknown[]) => Promise<unknown>>[];
      const real = doors.map((d) => d[door]);
      doors.forEach((d, i) => {
        d[door] = async (...args) => {
          doors.forEach((other, j) => (other[door] = real[j]!));
          const answer = await real[i]!.apply(d, args);
          await h.documents.show(id);
          return answer;
        };
      });
    }

    const drawnIn = (doc: string) =>
      drawn.filter((d) => d.doc === doc).map((d) => d.text);

    describe("the canvas render", () => {
      it("stops when its document is left, and is made up on the return", async () => {
        await two(src("<p>one</p>"), src("<p>other</p>"));
        expect(drawnIn(a)).toEqual(["one"]);
        await writeWebSource(host, frame, src("<p>two</p>"));
        // The first read is the pass's, the second its render's.
        showDuring("elementGeometry", b);
        await idle();
        expect(drawnIn(b)).toEqual(["other"]);
        expect(drawnIn(a)).toEqual(["one"]);
        await h.documents.show(a);
        await idle();
        expect(drawnIn(a)).toEqual(["one", "two"]);
        expect(drawnIn(b)).toEqual(["other"]);
      });

      it("does not grow a frame of the document that came on screen", async () => {
        const tall = "<p>line</p>".repeat(20);
        const grow = { ...DEFAULT_SOURCE.options, overflow: "grow" as const };
        await two(src("<p>x</p>"), src("<p>other</p>"));
        const height = async (at: BundleHost) => {
          const [geo] = await at.document.elementGeometry([frame]);
          return geo!.bounds[2] - geo!.bounds[0];
        };
        await writeWebSource(host, frame, src(tall, { options: grow }));
        showDuring("tree", b);
        await idle();
        expect(await height(B)).toBe(120);
        // The edit that may grow it is still owed when it comes back.
        await h.documents.show(a);
        await idle();
        expect(await height(A)).toBeGreaterThan(300);
        expect(await height(B)).toBe(120);
      });

      it("is not made again for a document come back to, which keeps its layers", async () => {
        await two(src("<p>one</p>"), src("<p>other</p>"));
        await h.documents.show(b);
        await idle();
        await h.documents.show(a);
        await idle();
        expect(drawnIn(a)).toEqual(["one"]);
        expect(drawnIn(b)).toEqual(["other"]);
        expect(cleared).toEqual([]);
        // Its layer is still known: the frame gone, the layer goes.
        await host.document.mutate({
          op: "deleteFrame",
          args: { frameId: idOf(frame) },
        } as never);
        await idle();
        expect(cleared).toEqual([{ doc: a, id: idOf(frame) }]);
        expect(await loadWebSource(B, frame)).not.toBeNull();
      });
    });

    describe("a resource two documents name by one URL", () => {
      // The engine is one for the whole run and keeps what it was given, so
      // each case has a URL of its own.
      const linking = (url: string) =>
        `<link rel="stylesheet" href="${url}"><p class="x">first</p><p class="y">second</p>`;

      it("is each one's own file", async () => {
        const html = linking("both.css");
        await two(src(html), src(html), {
          url: "both.css",
          a: ".x{display:none}",
          b: ".y{display:none}",
        });
        await h.documents.show(b);
        await idle();
        await h.documents.show(a);
        await writeWebSource(host, frame, src(`${html}<p>third</p>`));
        await idle();
        expect(drawnIn(b)).toEqual(["first"]);
        expect(drawnIn(a)).toEqual(["second", "second third"]);
      });

      it("is nobody's in the document that has none", async () => {
        const html = linking("one.css");
        await two(src(html), src(html), {
          url: "one.css",
          a: ".x{display:none}",
        });
        await h.documents.show(b);
        await idle();
        expect(drawnIn(a)).toEqual(["second"]);
        expect(drawnIn(b)).toEqual(["first second"]);
      });
    });

    describe("a command that takes a while", () => {
      const shape = async (at: BundleHost) =>
        JSON.stringify([
          await at.document.tree(),
          await at.document.collection("stories"),
          await at.parts.list(),
        ]);

      it("bakes into the document it was asked in", async () => {
        await two(src("<h1>one</h1>"), src("<h1>one</h1>"));
        const before = [await shape(A), await shape(B)];
        await host.selection.set([frame]);
        showDuring("elementGeometry", b);
        await bakeSelectedWebFrame(host);
        expect(h.documents.activeId()).toBe(b);
        expect(await shape(B)).toBe(before[1]!);
        expect(await shape(A)).not.toBe(before[0]!);
      });

      it("inserts a frame and its source where it was asked to", async () => {
        await two(src("<p>one</p>"), src("<p>other</p>"));
        const before = await shape(B);
        const tree = async () => JSON.stringify(await A.document.tree());
        const treeBefore = await tree();
        showDuring("meta", b);
        // Too large for the label: its source is a part of the container.
        const large = src(`<p>${"word ".repeat(16_000)}</p>`);
        const parts = (await A.parts.list()).length;
        expect(await insertWebFrame(host, "panel", large)).toBeNull();
        expect(h.documents.activeId()).toBe(b);
        expect(await shape(B)).toBe(before);
        expect((await A.parts.list()).length).toBe(parts + 1);
        expect(await tree()).not.toBe(treeBefore);
      });
    });

    describe("text typed on the canvas", () => {
      const context = () =>
        h.editContextsContributed().find((c) => c.type === "webFrame")!;
      const session = () => inFrameSessionFor(host)!;
      const html = async (at: BundleHost) =>
        (await loadWebSource(at, frame))!.html;

      async function typeInto(text: string): Promise<void> {
        h.enterEditContext({
          type: "webFrame",
          id: frame,
          contentPoint: [1, 8],
        });
        for (let i = 0; i < 50 && !session().isEditing(); i += 1)
          await new Promise((r) => setTimeout(r, 10));
        for (const key of text)
          context().onContentKey?.({
            key,
            preventDefault() {},
          } as unknown as KeyboardEvent);
      }

      it("is written to the document it was typed in, which waits for it", async () => {
        await two(src("<p>one</p>"), src("<p>one</p>"));
        await typeInto("My ");
        // The host leaves the frame in one go, then shows the other one.
        context().onCommit?.();
        context().onExit?.({ type: "webFrame", id: frame });
        await h.documents.show(b);
        expect(await html(A)).toBe("<p>My one</p>");
        expect(await html(B)).toBe("<p>one</p>");
        await idle();
        expect(drawnIn(b)).toEqual(["one"]);
        // Its history is the document's: the copy's frame has none of it.
        h.enterEditContext({ type: "webFrame", id: frame });
        expect(context().onCanUndo?.()).toBe(false);
      });

      it("opens no edit in the document that came on screen", async () => {
        await two(src("<p>one</p>"), src("<p>one</p>"));
        showDuring("elementGeometry", b);
        h.enterEditContext({
          type: "webFrame",
          id: frame,
          contentPoint: [1, 8],
        });
        context().onExit?.({ type: "webFrame", id: frame });
        await new Promise((r) => setTimeout(r, 100));
        expect(session().isEditing()).toBe(false);
        expect(session().state().frame).toBeNull();
      });
    });
  },
);
