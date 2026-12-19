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

// Two documents open at once (extensions ADR 1117), made from the same file,
// so the frame `urect` exists in both. The image session belongs to the
// document it was entered in: its work lands there, and the other document
// starts with nothing open and never sees a pixel of it.

import { describe, expect, it } from "bun:test";

import { createMlRegistry, type MlProvider } from "@paged-media/plugin-sdk";

import type { ImageSession } from "../src/session";
import {
  bundleOnFake,
  bundleOnHeadless,
  C,
  decoded,
  FRAME,
  quiesce,
  twoColourPng,
} from "./command-kit";
import { minimalIdml } from "./fixtures/minimal-idml";

const P = "plugin:media.paged.image";

/** A (a 4×2 picture in `urect`, taken in by the session) and B (a 6×2 one
 *  in its `urect`). A is on screen. */
async function twoDocuments() {
  const k = await bundleOnHeadless();
  const { h } = k;
  const a = h.documents.activeId()!;
  const b = await h.documents.openBeside(minimalIdml());
  const placed = await h.host.document.mutate({
    op: "replaceImageBytes",
    args: { elementId: FRAME, bytes: Array.from(await twoColourPng(6, 2)) },
  } as never);
  expect(placed.applied).toBe(true);
  await h.documents.show(a);
  await select(k);
  /** The size of the picture `urect` shows in `doc`. */
  const size = async (doc: string) => {
    const asset = await h.host.forDocument(doc)!.assets.getPlacedImage(FRAME);
    const { w, h: high } = await decoded(asset!.bytes);
    return [w, high];
  };
  return { ...k, a, b, size };
}
type Two = Awaited<ReturnType<typeof twoDocuments>>;
const select = (k: Pick<Two, "h">) =>
  k.h.host.selection.set([{ kind: "rectangle", id: FRAME } as never]);

const selectLeft = (session: ImageSession) => {
  const m = session.selectionMachine()!;
  m.begin("rect", [0, 0], "replace");
  m.update([2, 2]);
  m.end();
  session.refreshSelection();
};

/** Nothing of a picture is open or on offer. */
const expectNothingOpen = (session: ImageSession) => {
  const s = session.state();
  expect(s.source).toBeNull();
  expect(s.uncommitted).toBe(false);
  expect(s.committedRev).toBeNull();
  expect(s.history).toBeNull();
  expect(s.selection).toBeNull();
  expect(s.dialog).toBeNull();
  expect(s.compositedFrame).toBeNull();
  expect(s.busy).toBe(false);
  expect(s.layers.layers).toEqual([]);
  expect(s.ml.candidates).toEqual([]);
};

describe("a picture's layers over two open documents", () => {
  it("are read from the document on screen, not from the one read before", async () => {
    const k = await twoDocuments();
    const { objects } = k.h.host;
    const image = `${P}/image/${FRAME}`;
    expect(await objects.get(image, "width")).toEqual({
      kind: "value",
      value: 4,
    });
    await k.h.documents.show(k.b);
    expect(await objects.get(image, "width")).toEqual({
      kind: "value",
      value: 6,
    });
    k.dispose();
  });

  it("an edit of B's layer writes B's picture, and A's stays", async () => {
    const k = await twoDocuments();
    const { objects } = k.h.host;
    const layer = `${P}/layer/${FRAME}/1`;
    expect(await objects.get(layer, "name")).toMatchObject({
      kind: "value",
    });
    await k.h.documents.show(k.b);
    const out = await objects.set(layer, "opacity", 50);
    expect(out).toMatchObject({ applied: true });
    // The layers stored for B's frame are B's picture, with the edit.
    expect(await objects.get(layer, "opacity")).toEqual({
      kind: "value",
      value: 50,
    });
    expect(await objects.get(layer, "bounds")).toEqual({
      kind: "value",
      value: [0, 0, 2, 6],
    });
    expect(await k.size(k.b)).toEqual([6, 2]);
    expect(await k.size(k.a)).toEqual([4, 2]);
    k.dispose();
  });
});

describe("the image session over two open documents", () => {
  it("a switch lands the open picture's edits in its own document and closes it", async () => {
    const k = await twoDocuments();
    await k.ingest();
    await k.run(`${C}.rotateCw`);
    expect(k.session.state().uncommitted).toBe(true);
    await k.h.documents.show(k.b);
    expectNothingOpen(k.session);
    expect(await k.size(k.a)).toEqual([2, 4]);
    expect(await k.size(k.b)).toEqual([6, 2]);
    // B's frame of the same id opens B's picture.
    await select(k);
    await k.ingest();
    expect(k.session.state().source?.width).toBe(6);
    await k.run(`${C}.flipHorizontal`);
    await k.commit();
    expect(await k.size(k.b)).toEqual([6, 2]);
    expect(await k.size(k.a)).toEqual([2, 4]);
    k.dispose();
  });

  it("a commit still being written at the switch is written into its own document", async () => {
    const k = await twoDocuments();
    await k.ingest();
    await k.run(`${C}.rotateCw`);
    // The host waits for a save only so long: this one, a second turn
    // after the save the switch runs, is under way when B comes on screen.
    let late: Promise<boolean> | null = null;
    const sub = k.h.host.document.onWillSave(async () => {
      await k.session.commitToDocument();
      await k.session.canvasOp("rotate-cw");
      late = k.session.commitToDocument();
    });
    await k.h.documents.show(k.b);
    sub.dispose();
    expect(await late!).toBe(true);
    await quiesce(k.session);
    expect(await k.size(k.b)).toEqual([6, 2]);
    expect(await k.size(k.a)).toEqual([4, 2]);
    expectNothingOpen(k.session);
    k.dispose();
  });

  it("a picture being taken in when the document changes is not opened in the next", async () => {
    const k = await twoDocuments();
    const taking = k.session.ingestSelection();
    await k.h.documents.show(k.b);
    await taking;
    await quiesce(k.session);
    expectNothingOpen(k.session);
    k.dispose();
  });

  it("the selection of a picture is kept for the document it was made in", async () => {
    const k = await twoDocuments();
    await k.ingest();
    selectLeft(k.session);
    expect(k.session.state().selection).not.toBeNull();
    await k.h.documents.show(k.b);
    expect(k.session.liveSelection(FRAME)).toHaveProperty("refused");
    await k.h.documents.show(k.a);
    const kept = k.session.liveSelection(FRAME);
    expect(kept).toMatchObject({ width: 4, height: 2 });
    // Taken in again, the picture has it as its live selection.
    await select(k);
    await k.ingest();
    expect(k.session.state().selection).not.toBeNull();
    k.dispose();
  });

  it("the last document closed closes its picture", async () => {
    const k = await twoDocuments();
    await k.ingest();
    await k.h.documents.close(k.b);
    expect(k.session.state().source).not.toBeNull();
    await k.h.documents.close(k.a);
    expectNothingOpen(k.session);
    k.dispose();
  });
});

describe("what was given up or answered late", () => {
  it("a discarded draft is not committed by the save that follows", async () => {
    const k = await bundleOnFake({ drafts: true });
    await k.ingest();
    await k.run(`${C}.rotateCw`);
    const ctx = k.contexts.find((c) => c.type === "rasterImage")!;
    ctx.onCancel?.();
    await k.session.settleEdits(true);
    await quiesce(k.session);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });

  it("two commits asked for at once are one", async () => {
    const k = await bundleOnFake();
    await k.ingest();
    await k.run(`${C}.rotateCw`);
    const done = await Promise.all([
      k.session.commitToDocument(),
      k.session.commitToDocument(),
    ]);
    expect(done).toEqual([true, true]);
    expect(k.docOps().map((o) => o.op)).toEqual(["batch"]);
    expect(k.session.state().committedRev).toBe(1);
    k.dispose();
  });

  /** A provider whose answers wait for `release`. */
  const held = () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const provider: MlProvider = {
      id: "held.b",
      title: "Held",
      tier: "B",
      capabilities: ["generate", "matting"],
      status: () => ({ healthy: true, model: "held" }),
      async run(capability, request) {
        await gate;
        const { image, width, height } = request as {
          image?: { width: number; height: number };
          width?: number;
          height?: number;
        };
        const w = image?.width ?? width ?? 4;
        const h = image?.height ?? height ?? 2;
        if (capability === "matting")
          return {
            alpha: { width: w, height: h, data: new Uint8Array(w * h).fill(9) },
          } as never;
        return {
          image: {
            width: w,
            height: h,
            data: new Uint8ClampedArray(w * h * 4).fill(255),
          },
        } as never;
      },
    };
    return { provider, release: () => release() };
  };

  it("a model's answer about a closed picture lands nowhere", async () => {
    const ml = createMlRegistry();
    const { provider, release } = held();
    ml.register(provider);
    const k = await bundleOnFake({ ml });
    await k.ingest();
    const cut = k.session.ml().removeBackground();
    const made = k.session.ml().generateImage("a tree", {
      variations: 2,
    });
    k.fake.emitDocumentLoaded();
    expectNothingOpen(k.session);
    await k.ingest();
    const before = k.session.state().history?.depth;
    release();
    expect(await cut).toBe(false);
    expect(await made).toBe(false);
    await quiesce(k.session);
    expect(k.session.state().ml.candidates).toEqual([]);
    expect(k.session.state().ml.busy).toBe(false);
    expect(k.session.state().layers.layers).toHaveLength(1);
    expect(k.session.state().layers.layers[0]!.hasMask).toBe(false);
    expect(k.session.state().history?.depth).toBe(before);
    k.dispose();
  });

  it("an inpainted stroke of a closed picture lands nowhere", async () => {
    const k = await bundleOnFake();
    await k.ingest();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    k.session.setInpaintProvider({
      id: "held",
      async inpaint({ rgba }) {
        await gate;
        return rgba.slice().fill(9);
      },
    });
    const stroke = k.session.removeStroke([1, 1, 1, 1], 2);
    await Promise.resolve();
    k.fake.emitDocumentLoaded();
    await k.ingest();
    const before = k.session.state().history?.depth;
    release();
    expect(await stroke).toBe(false);
    await quiesce(k.session);
    expect(k.session.state().history?.depth).toBe(before);
    expect(k.session.state().uncommitted).toBe(false);
    k.dispose();
  });
});
