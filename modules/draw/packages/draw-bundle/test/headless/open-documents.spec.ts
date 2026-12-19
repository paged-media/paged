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
// through the REAL engine. The documents here are COPIES: their element
// ids are the same, so work that lands in the wrong one is accepted there
// and nothing but the document tells. Each case puts another document on
// screen while a flow is at work, and reads both afterwards.

import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  appearanceBakeOf,
  applyKnife,
  applyMakeRepeat,
  BIND_PATHFINDER_STATUS,
  createCurvatureHandler,
  createPerspectiveGridHandler,
  drawBundle,
  getLivePaintFill,
  getTextOnPathStory,
  LIVE_PAINT_DEFAULT_FILL,
  readPerspectiveLibrary,
  readRepeatLibrary,
  recipeAutoUpdateOf,
  setLivePaintFill,
  setTextOnPathStory,
} from "../../src";
import { brushInk } from "../../src/bar/brush-state";
import { packageWithSpread } from "../fixtures/build-idml";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { PAGE_ID, poly, squareItem } from "../panels/panel-document";
import { pointerAt, type Pt } from "../perf/pointer-stream";
import { openHost } from "./host";
import { keptHost, showDuring } from "./show-during";

const INNER = poly(F6_RING_PAIR.innerId);
const LEGACY_BAKE = readFileSync(
  join(import.meta.dir, "../fixtures/legacy/appearance-bake.idml"),
);
const CARRIER = { kind: "rectangle", id: "urect" } as ElementId;

const task = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a document holds, whichever is on screen. */
async function picture(host: BundleHost): Promise<string> {
  return JSON.stringify([
    await host.document.tree(),
    await readRepeatLibrary(host),
    (await host.document.undoLog()).undo.length,
  ]);
}

async function moveAnchor(h: HeadlessHost, by: number) {
  const table = await h.host.document.pathAnchors(INNER);
  const [x, y] = table!.anchors[0]!.anchor;
  return h.host.document.mutate({
    op: "pathPointSet",
    args: {
      elementId: INNER,
      index: 0,
      role: "anchor",
      position: [x + by, y + by],
    },
  });
}

describe("draw conformance — several open documents", () => {
  let h: HeadlessHost;
  afterEach(() => h?.dispose());

  /** The bundle over two copies of `bytes`, the first on screen. */
  async function two(
    bytes: () => Uint8Array,
  ): Promise<{ a: string; b: string; A: BundleHost; B: BundleHost }> {
    h = await openHost();
    await h.load(bytes());
    h.loadBundle(drawBundle);
    const a = h.host.document.activeId()!;
    const b = await h.documents.openBeside(bytes());
    const B = keptHost(h);
    await h.documents.show(a);
    return { a, b, A: keptHost(h), B };
  }

  const idle = () => recipeAutoUpdateOf(h.host)!.idle();
  const makeRepeat = async () => {
    await h.host.selection.set([INNER]);
    const made = await applyMakeRepeat(h.host, "radial", { count: 3 });
    expect(made).toHaveLength(2);
    await idle();
  };
  const copies = async (host: BundleHost) =>
    (await readRepeatLibrary(host)).repeats[0]?.instances.map((i) => i.id);

  describe("the automatic recipe update", () => {
    it("finishes an edit in the document it was made in", async () => {
      const { a, b, A, B } = await two(F6_RING_PAIR.bytes);
      await makeRepeat();
      await h.documents.show(b);
      await makeRepeat();
      await h.documents.show(a);
      await idle();
      const before = await copies(A);
      const other = await picture(B);

      expect((await moveAnchor(h, -20)).applied).toBe(true);
      // Straight on to the other document: the rebuild is still to come.
      await h.documents.show(b);
      await idle();
      expect(await picture(B)).toBe(other);

      await h.documents.show(a);
      await idle();
      expect(await copies(A)).not.toEqual(before);
      expect(await copies(A)).toHaveLength(2);
    });

    it("knows its own steps by document: the same number in another is an edit", async () => {
      const { b, B } = await two(F6_RING_PAIR.bytes);
      await makeRepeat();
      const edit = await moveAnchor(h, -20);
      await idle();
      const seqOf = (out: typeof edit) => (out.applied ? out.appliedSeq! : -1);

      await h.documents.show(b);
      await makeRepeat();
      // Steps no recipe follows, up to the number the rebuild above got.
      let at = 0;
      const nudge = async () => {
        const out = await h.host.document.mutate({
          op: "setElementProperty",
          args: {
            elementId: poly(F6_RING_PAIR.openId),
            path: "frameStrokeWeight",
            value: { type: "length", value: 1 + ++at },
          },
        });
        expect(out.applied).toBe(true);
        await idle();
        return seqOf(out);
      };
      while ((await nudge()) < seqOf(edit)) {
        /* one number at a time */
      }
      const before = await copies(B);
      const colliding = await moveAnchor(h, -20);
      expect(seqOf(colliding)).toBe(seqOf(edit) + 1);
      await idle();
      expect(await copies(B)).not.toEqual(before);
    });
  });

  describe("the appearance migration", () => {
    const legacy = () => new Uint8Array(LEGACY_BAKE);
    const baked = async (host: BundleHost) =>
      appearanceBakeOf(await host.document.getMetadata(CARRIER)) !== null;
    /** The migration runs on its own when a document opens. */
    const moved = async (host: BundleHost) => {
      const deadline = Date.now() + 10_000;
      while ((await baked(host)) && Date.now() < deadline) await task(20);
      expect(await baked(host)).toBe(false);
    };

    /** The older document open, moved, and taken back by one undo. */
    const undone = async (): Promise<{ id: string; host: BundleHost }> => {
      h = await openHost();
      h.loadBundle(drawBundle);
      await h.load(legacy());
      await moved(h.host);
      await h.host.document.undo();
      expect(await baked(h.host)).toBe(true);
      return { id: h.host.document.activeId()!, host: keptHost(h) };
    };

    it("is done once: a document come back to keeps what was undone", async () => {
      const first = await undone();
      const before = await picture(first.host);
      await h.documents.openBeside(F6_RING_PAIR.bytes());
      await h.documents.show(first.id);
      await task(100);
      expect(await picture(first.host)).toBe(before);
    });

    it("moves the document it read, with another on screen by then", async () => {
      const first = await undone();
      const before = await picture(first.host);
      let second = first.host;
      const sub = h.host.document.onDidOpen(() => {
        sub.dispose();
        second = keptHost(h);
        showDuring(h, "tree", first.id);
      });
      await h.documents.openBeside(legacy());
      await task(100);
      expect(h.host.document.activeId()).toBe(first.id);
      await moved(second);
      expect(await picture(first.host)).toBe(before);
    });
  });

  describe("a command, with another document on screen before it ends", () => {
    it("Repeat: the artwork and the recipe are the first document's", async () => {
      const { b, A, B } = await two(F6_RING_PAIR.bytes);
      await h.host.selection.set([INNER]);
      const other = await picture(B);
      showDuring(h, "pathAnchors", b);
      const made = await applyMakeRepeat(h.host, "radial", { count: 3 });
      expect(h.host.document.activeId()).toBe(b);
      expect(made).toHaveLength(2);
      expect(await copies(A)).toEqual(made.map((id) => String(id.id)));
      expect(await picture(B)).toBe(other);
    });

    it("Knife: the probe is taken back where it was made", async () => {
      const square = () => packageWithSpread(squareItem("sq", 100, 100, 100));
      const { b, A, B } = await two(square);
      await h.host.selection.set([poly("sq")]);
      const other = await picture(B);
      showDuring(h, "planarRegions", b);
      const cut = await applyKnife(h.host, PAGE_ID, [
        [60, 150],
        [260, 150],
      ]);
      expect(h.host.document.activeId()).toBe(b);
      expect(cut.pieces).toHaveLength(2);
      expect(cut.undoSteps).toBe(1);
      expect(await picture(B)).toBe(other);
      // One step, and it is the whole cut.
      await A.document.undo();
      expect((await A.document.pathAnchors(poly("sq")))!.anchors).toHaveLength(
        4,
      );
      expect((await A.document.undoLog()).undo).toHaveLength(0);
    });
  });

  it("a tool's last click draws in the document it was made over", async () => {
    const { b, A, B } = await two(F6_RING_PAIR.bytes);
    const steps = async (host: BundleHost) =>
      (await host.document.undoLog()).undo.length;
    const curve = createCurvatureHandler(h.host);
    curve.onActivate(undefined as never);
    for (const p of [
      [100, 500],
      [200, 560],
      [300, 500],
    ] as Pt[]) {
      curve.onPointerDown(pointerAt(F6_RING_PAIR.pageId, p));
      curve.onPointerUp(pointerAt(F6_RING_PAIR.pageId, p));
    }
    showDuring(h, "meta", b);
    curve.onKey?.({ key: "Enter" } as KeyboardEvent);
    const deadline = Date.now() + 5_000;
    while ((await steps(A)) + (await steps(B)) < 1 && Date.now() < deadline)
      await task(5);
    expect(h.host.document.activeId()).toBe(b);
    expect(await steps(A)).toBe(1);
    expect(await steps(B)).toBe(0);
    curve.onDeactivate("switch");
  });

  it("a perspective tool in hand makes no grid in a document that only came on screen", async () => {
    const { b, A, B } = await two(F6_RING_PAIR.bytes);
    const grids = async (host: BundleHost) =>
      Object.keys((await readPerspectiveLibrary(host)).grids).length;
    const tool = createPerspectiveGridHandler(h.host);
    tool.onActivate(undefined as never, "pick");
    const deadline = Date.now() + 5_000;
    while ((await grids(A)) < 1 && Date.now() < deadline) await task(5);
    expect(await grids(A)).toBe(1);
    tool.onDeactivate("switch");

    await h.documents.show(b);
    const there = createPerspectiveGridHandler(h.host);
    there.onActivate(undefined as never, "document");
    await task(50);
    expect(await grids(B)).toBe(0);
    there.onDeactivate("switch");
  });

  it("what a tool was given is the document's, and back with it", async () => {
    const { a, b } = await two(F6_RING_PAIR.bytes);
    setLivePaintFill("Color/OfA");
    setTextOnPathStory("story-of-a");
    brushInk(h.host).set("Color/InkOfA");
    h.host.bindings.publish(BIND_PATHFINDER_STATUS, "about a");

    await h.documents.show(b);
    expect(getLivePaintFill()).toBe(LIVE_PAINT_DEFAULT_FILL);
    expect(getTextOnPathStory()).toBeNull();
    expect(brushInk(h.host).get()).toBeNull();
    expect(h.host.bindings.get(BIND_PATHFINDER_STATUS)).toBeNull();

    await h.documents.show(a);
    expect(getLivePaintFill()).toBe("Color/OfA");
    expect(getTextOnPathStory()).toBe("story-of-a");
    expect(brushInk(h.host).get()).toBe("Color/InkOfA");
  });
});
