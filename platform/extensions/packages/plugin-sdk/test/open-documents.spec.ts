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

// ADR 1117 — several documents open under one bundle: which one the doors
// address, what a bundle hears of a switch, and work that stays with the
// document it was begun in. Against the real engine, with two copies of one
// document, whose element ids are the same in both: what tells them apart is
// the document, never the id.

import { describe, expect, it } from "bun:test";

import type {
  ActiveDocumentChange,
  BundleHost,
  DocumentChangeEvent,
  DocumentOpenedEvent,
  ElementId,
} from "@paged-media/plugin-api";

import { createBundleHost } from "../src";
import { createHeadlessHost, type HeadlessHost } from "../src/harness";
import { silentConsole as silent } from "../src/testing";
import { makeFakeEditor } from "./fake-editor";
import { minimalIdml } from "./fixtures/minimal-idml";

async function withTwo(
  play: (h: HeadlessHost, a: string, b: string) => Promise<void>,
): Promise<void> {
  const h = await createHeadlessHost({ console: silent });
  try {
    await h.load(minimalIdml());
    const a = h.host.document.activeId()!;
    const b = await h.documents.openBeside(minimalIdml());
    await h.documents.show(a);
    await play(h, a, b);
  } finally {
    h.dispose();
  }
}

/** A frame on the first page of the document `host` addresses. */
async function addFrame(host: BundleHost): Promise<ElementId> {
  const pages = await host.document.collection<{ selfId: string }>("pages");
  const out = await host.document.mutate({
    op: "insertTextFrame",
    args: { pageId: pages[0].selfId, bounds: [10, 10, 60, 60] },
  });
  if (!out.applied) throw new Error(String(out.error));
  return out.createdId!;
}

const frames = async (host: BundleHost): Promise<number> => {
  const { roots } = { roots: await host.document.tree() };
  let n = 0;
  const walk = (nodes: typeof roots) => {
    for (const node of nodes) {
      if (node.id?.kind === "textFrame") n++;
      walk(node.children ?? []);
    }
  };
  walk(roots);
  return n;
};

describe("several open documents (ADR 1117)", () => {
  it("names the document on screen, and says when it changes", async () => {
    await withTwo(async (h, a, b) => {
      const { document } = h.host;
      expect(h.host.supports("document.active@1")).toBe(true);
      expect(document.activeId()).toBe(a);
      const changes: ActiveDocumentChange[] = [];
      const opens: DocumentOpenedEvent[] = [];
      const order: string[] = [];
      // Subscribed the wrong way round: who keeps state by document still
      // hears it first.
      document.onDidOpen((e) => {
        order.push("open");
        opens.push(e);
      });
      document.onDidChangeActive((e) => {
        order.push("active");
        changes.push(e);
        expect(document.activeId()).toBe(e.docId);
      });
      await h.documents.show(b);
      expect(changes).toEqual([{ docId: b, previousId: a }]);
      expect(opens.map((e) => [e.docId, e.returning])).toEqual([[b, true]]);
      expect(order).toEqual(["active", "open"]);
      // A load in the place of the one on screen is a document never seen.
      await h.load(minimalIdml());
      expect(opens[1].returning).toBeUndefined();
      expect(changes[1].previousId).toBe(b);
      expect(h.documents.list()).toEqual([a, document.activeId()!]);
      await h.documents.close(document.activeId()!);
      expect(document.activeId()).toBe(a);
      await h.documents.close(a);
      expect(document.activeId()).toBeNull();
      expect(changes.at(-1)).toEqual({ docId: null, previousId: a });
      expect(opens).toHaveLength(3);
    });
  });

  it("gives a bundle its turn to write into the document being left", async () => {
    await withTwo(async (h, a, b) => {
      const left: unknown[] = [];
      h.host.document.onWillSave(async (e) => {
        await Promise.resolve();
        left.push([h.host.document.activeId(), e.switching]);
      });
      await h.documents.show(b);
      expect(left).toEqual([[a, true]]);
    });
  });

  it("an object batch planned for a document is never carried out in another", async () => {
    await withTwo(async (h, a, b) => {
      const kind = {
        kind: "pin",
        title: "Pin",
        schema: [{ path: "x", type: { kind: "number" as const } }],
      };
      let during = async () => {};
      const pageId = (await h.host.document.collection<{ selfId: string }>(
        "pages",
      ))![0]!.selfId;
      h.loadBundle({
        manifest: {
          id: "acme.pins",
          name: "Pins",
          version: "0.0.0",
          apiVersion: "^0.2.0",
          capabilities: { document: { read: "broad", write: "broad" } },
          contributes: { objectModel: { kinds: [kind] } },
        },
        activate: (host) =>
          host.contribute.objectModel({
            kinds: [
              {
                ...kind,
                hostOf: () => "doc",
                list: () => [],
                get: () => ({ kind: "absent" }),
                async batch() {
                  await during();
                  const args = { pageId, bounds: [10, 10, 60, 60] };
                  return {
                    kind: "mutations",
                    mutations: [{ op: "insertTextFrame", args }] as never,
                  };
                },
              },
            ],
          }),
      });
      const make = () =>
        h.objects.batch([
          { op: "create", parent: "doc", kind: "plugin:acme.pins/pin" },
        ] as never);
      const none = await frames(h.host);
      during = () => h.documents.show(b);
      expect(await make()).toMatchObject({
        applied: false,
        reason: expect.stringContaining("another document"),
      });
      expect(await frames(h.host)).toBe(none);
      await h.documents.show(a);
      expect(await frames(h.host)).toBe(none);
      during = async () => {};
      await make();
      expect(await frames(h.host)).toBe(none + 1);
    });
  });

  it("the headless engine shows what was opened beside, and each document keeps its selection", async () => {
    await withTwo(async (h, a, b) => {
      const inA = await addFrame(h.host);
      await h.host.selection.set([inA]);
      // The selection changes for who shows it, too.
      const heard: unknown[] = [];
      h.host.selection.onDidChange((ids) => heard.push(ids));
      await h.documents.show(b);
      expect(h.host.selection.get()).toEqual([]);
      const before = await frames(h.host);
      const c = await h.documents.openBeside(minimalIdml());
      await addFrame(h.host);
      expect(await frames(h.host)).toBe(1);
      await h.documents.show(b);
      expect(await frames(h.host)).toBe(before);
      expect(h.documents.list()).toEqual([a, b, c]);
      await h.documents.show(a);
      expect(h.host.selection.get()).toEqual([inA]);
      expect(heard).toEqual([[], [], [], [inA]]);
    });
  });

  it("moves a subscription to the document on screen", async () => {
    await withTwo(async (h, a, b) => {
      const heard: DocumentChangeEvent[] = [];
      h.host.document.onDidChange((e) => heard.push(e));
      const frame = await addFrame(h.host);
      expect(heard).toHaveLength(1);
      // The parent index is the document's: the same ids, another tree.
      expect(await h.host.document.parentOf(frame)).toBeNull();
      await h.documents.show(b);
      const before = heard.length;
      await addFrame(h.host);
      expect(heard).toHaveLength(before + 1);
      // Work on the other one is not a change to the one on screen.
      await addFrame(h.host.forDocument(a)!);
      expect(heard).toHaveLength(before + 1);
    });
  });

  it("keeps a piece of work on the document it was begun in", async () => {
    await withTwo(async (h, a, b) => {
      const here = h.host.forDocument(a)!;
      expect(h.host.forDocument(a)).toBe(here);
      const [inA, inB] = [
        await frames(here),
        await frames(h.host.forDocument(b)!),
      ];
      await h.documents.show(b);
      // The answer of something slow, begun in A, arrives with B on screen.
      const frame = await addFrame(here);
      await here.parts.write("result.json", new TextEncoder().encode("{}"));
      expect(await frames(here)).toBe(inA + 1);
      expect(await frames(h.host)).toBe(inB);
      expect(await here.parts.list()).toContain("result.json");
      expect(await h.host.parts.list()).not.toContain("result.json");
      // The rest is the bundle's own host.
      expect(here.manifest).toBe(h.host.manifest);
      expect(here.contribute).toBe(h.host.contribute);
      await h.documents.show(a);
      expect(
        (await h.host.document.elementGeometry([frame])).map((g) => g.id),
      ).toEqual([frame]);
    });
  });

  it("refuses the work of a document that closed", async () => {
    await withTwo(async (h, a, b) => {
      const there = h.host.forDocument(b)!;
      const pages = await h.host.document.collection<{ selfId: string }>(
        "pages",
      );
      const before = await frames(h.host);
      await h.documents.close(b);
      expect(h.host.forDocument(b)).toBeNull();
      const out = await there.document.mutate({
        op: "insertTextFrame",
        args: { pageId: pages[0].selfId, bounds: [10, 10, 60, 60] },
      });
      expect(out.applied).toBe(false);
      await expect(there.document.meta()).rejects.toThrow("no longer open");
      there.document.onDidChange(() => {}).dispose();
      expect(h.host.document.activeId()).toBe(a);
      expect(await frames(h.host)).toBe(before);
    });
  });

  it("is honest under a host with one document", () => {
    const fake = makeFakeEditor();
    const { host } = createBundleHost(
      () => fake.editor,
      {
        id: "media.paged.test",
        name: "test",
        version: "1.0.0",
        apiVersion: "^0.2",
        capabilities: { document: { read: "broad" } },
      },
      { console: silent },
    );
    expect(host.supports("document.active@1")).toBe(false);
    expect(host.supports("document.forDocument@1")).toBe(false);
    expect(host.document.activeId()).toBeNull();
    expect(host.forDocument("d1")).toBeNull();
    host.document.onDidChangeActive(() => {
      throw new Error("never");
    });
  });
});
