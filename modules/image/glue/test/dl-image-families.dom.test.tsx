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

// Image's tool families at work (Direct Layout 10.13, 10.14, 10.19 and
// 10.21; editor
// ADR 1255, amendment of 2026-12-19): each tool mounted from its
// REGISTERED contribution over the real image engine on the fake editor,
// driven in document points over the 4×2 image in its 200×100 pt frame
// (50 pt per pixel), its bar drawn as the host's control bar draws it.
// What reaches the page is read from the fake editor: the frame's
// geometry and every mutation sent to the document.

import { afterEach, describe, expect, it } from "bun:test";
import type { ToolContribution } from "@paged-media/plugin-api";
import {
  createMlRegistry,
  inMemoryToolSettings,
} from "@paged-media/plugin-sdk";
import { gestures } from "@paged-media/test-kit";
import { cleanup } from "@testing-library/react";

import { selectionCombine } from "../src/bar/state";
import { REST_MS } from "../src/flood-tools";
import type { Geometry } from "../src/vector-engine";
import {
  bundleOnFake,
  C,
  imageShape,
  quiesce,
  sourcePixels,
  spyOn,
  twoColourPng,
} from "./command-kit";
import { controlsOf, mountBar, T } from "./bar/harness";
import { scripted } from "./ml-kit";
import { withNodeEngine } from "./node-engine";

afterEach(() => cleanup());

type Saved = { suggestedName: string };

const ingested = (saved: Saved[] = [], size?: [number, number]) =>
  withNodeEngine(async () => {
    const k = await bundleOnFake({
      toolSettings: inMemoryToolSettings(),
      shell: {
        saveFile: async (o) => {
          saved.push(o);
          return true;
        },
      },
    });
    if (size) k.fake.placed.set("u1", await twoColourPng(...size));
    await k.ingest();
    return k;
  });
type K = Awaited<ReturnType<typeof ingested>>;

const frameBounds = (k: K) => k.fake.geometry.get("u1")?.bounds;

/** The work path's geometry. */
function work(k: K): Geometry {
  const p = k.session
    .masking()
    .state()
    .info.paths.find((q) => q.work);
  if (!p) throw new Error("no work path");
  return k.session.masking().engine()!.pathGeometry(p.id).geometry;
}

/** The anchors of the first subpath, rounded to 1/100 px. */
function anchors(g: Geometry): [number, number][] {
  const a = g.subpaths[0]!.anchors;
  const out: [number, number][] = [];
  for (let i = 0; i < a.length; i += 6)
    out.push([
      Math.round(a[i]! * 100) / 100,
      Math.round(a[i + 1]! * 100) / 100,
    ]);
  return out;
}

describe("DL-10.19 — Image · Image paths: a work path edited inside the image", () => {
  it("DL-10.19 — a Freeform pen work path is named on the bar and Direct selection reads its operation; one anchor moved leaves the page frame where it was, the path stays editable, and one image undo restores that anchor alone", async () => {
    const k = await ingested();
    const frame = frameBounds(k);
    const g = gestures(k.toolTarget);

    // The Freeform pen: the operation is its own option, on the bar.
    const pen = k.fake.tools.get(
      `${T}.freeformPen`,
    ) as unknown as ToolContribution;
    expect(pen.options?.fields.map((f) => f.key)).toContain("operation");
    await g.tool(`${T}.freeformPen`).settle();
    await g
      .drag({ from: [10, 50], via: [[100, 10]], to: [190, 50], steps: 12 })
      .settle();
    await quiesce(k.session);
    const drawn = anchors(work(k));
    expect(drawn.length).toBeGreaterThanOrEqual(3);
    expect(drawn[0]).toEqual([0.2, 1]);

    // Direct selection: the bar names the work path and the operation.
    await g.tool(`${T}.directSelect`).settle();
    const bar = mountBar(k, "directSelect");
    expect(bar.text('[data-bar-readout="image.path.destination"]')).toBe(
      "Image path",
    );
    expect(bar.text('[data-bar-readout="image.path.name"]')).toBe("Work Path");
    expect(bar.text('[data-bar-readout="image.path.operation"]')).toBe(
      "Combine shapes",
    );

    // One anchor, the first, moved down by 0.6 px.
    const depth = k.session.state().history!.depth;
    await g.drag({ from: [10, 50], to: [10, 80], steps: 4 }).settle();
    await quiesce(k.session);
    const moved = anchors(work(k));
    expect(moved[0]).toEqual([0.2, 1.6]);
    expect(moved.slice(1)).toEqual(drawn.slice(1));
    expect(k.session.state().history!.depth).toBe(depth + 1);
    expect(k.session.state().history!.undoSteps.at(-1)).toBe("Edit path");
    // The page frame did not move; nothing reached the document.
    expect(frameBounds(k)).toEqual(frame);
    expect(k.docOps()).toEqual([]);

    // One image undo: that anchor alone is back, the path is still there.
    await k.run(`${C}.undo`);
    expect(anchors(work(k))).toEqual(drawn);
    expect(bar.text('[data-bar-readout="image.path.name"]')).toBe("Work Path");
    // ...and still editable: the last anchor moves under the same tool.
    const last = drawn.at(-1)!;
    await g
      .drag({
        from: [last[0] * 50, last[1] * 50],
        to: [last[0] * 50, last[1] * 50 + 20],
        steps: 4,
      })
      .settle();
    await quiesce(k.session);
    expect(anchors(work(k)).at(-1)).toEqual([last[0], last[1] + 0.4]);
    expect(frameBounds(k)).toEqual(frame);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});

describe("DL-10.21 — Image · Inspect and slice: notes and slices stay with the image", () => {
  it("DL-10.21 — an image note and two slices, each slice's name and bounds shown before it is made; through the Ruler and back both output areas and the note remain, with no page comment, no crop and no file written", async () => {
    const saved: Saved[] = [];
    const k = await ingested(saved);
    const frame = frameBounds(k);
    const info = () => k.session.workspace().state().info;
    const g = gestures(k.toolTarget);

    // A note on the image.
    await g.tool(`${T}.note`).settle().click([60, 40]).settle();
    k.session.workspace().editNote(0, "Retouch the logo");
    expect(info().notes).toEqual([
      { at: [1.2, 0.8], author: "", text: "Retouch the logo" },
    ]);

    // Two slices: before each lands, its outline, name and bounds.
    await g.tool(`${T}.slice`).settle();
    const shown = () => k.fake.overlayLists.at(-1) ?? null;
    const label = () =>
      (shown() ?? [])
        .filter((s) => (s as { kind?: string }).kind === "text")
        .map((s) => (s as { text: string }).text);
    await g.down([10, 10]).move([90, 60]).settle();
    expect(label()).toEqual(["slice_01 · 2 × 1 px at 0, 0"]);
    expect(info().slices).toEqual([]);
    await g.up([90, 60]).settle();
    expect(shown()).toBeNull();
    await g.down([110, 10]).move([190, 90]).settle();
    expect(label()).toEqual(["slice_02 · 2 × 2 px at 2, 0"]);
    await g.up([190, 90]).settle();
    const slices = [
      { x: 0, y: 0, w: 2, h: 1, name: "slice_01" },
      { x: 2, y: 0, w: 2, h: 2, name: "slice_02" },
    ];
    expect(info().slices).toEqual(slices);

    // To the Ruler, a line measured, and back to Slice.
    await g
      .tool(`${T}.ruler`)
      .settle()
      .drag({ from: [0, 0], to: [150, 0] })
      .settle();
    expect(k.session.workspace().rulerReadout()?.distance).toBe(3);
    await g.tool(`${T}.slice`).settle();

    // Both output areas and the note are there, and labelled on the image.
    expect(info().slices).toEqual(slices);
    expect(info().notes.map((n) => n.text)).toEqual(["Retouch the logo"]);
    const marks = k.session
      .workspace()
      .shapes()
      .filter((s) => (s as { kind?: string }).kind === "text")
      .map((s) => (s as { text: string }).text);
    expect(marks).toContain("slice_01 · 2 × 1 px at 0, 0");
    expect(marks).toContain("slice_02 · 2 × 2 px at 2, 0");
    expect(marks).toContain("Retouch the logo");

    // No page comment, no crop, no file.
    expect(k.docOps()).toEqual([]);
    expect([
      k.session.state().source?.width,
      k.session.state().source?.height,
    ]).toEqual([4, 2]);
    expect(frameBounds(k)).toEqual(frame);
    expect(saved).toEqual([]);
    k.dispose();
  });
});

const selection = (k: K) => {
  const v = k.session.state().selection;
  return v && [v.x, v.y, v.w, v.h];
};

describe("Image · Selections: Object selection says whether a model can segment (Direct Layout 10.13)", () => {
  it("with no model its bar says how to enable one and offers Quick selection; a model registered, the bar says so; the bar's Combine is its base", async () => {
    const ml = createMlRegistry();
    const s = scripted();
    const k = await withNodeEngine(async () => {
      const k = await bundleOnFake({ ml });
      await k.ingest();
      return k;
    });
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.objectSelection`).settle();
    const bar = mountBar(k, "objectSelection");
    expect(bar.text('[data-bar-readout="image.objectModel"]')).toBe(
      "Object selection needs a local image model. Install one in Settings ▸ Models; until then, select by hand with Quick selection or the Lasso.",
    );
    const manual = controlsOf(k).find(
      (c) => c.id === "media.paged.image.bar.objectManual",
    )!;
    expect(manual.type).toBe("action");
    expect(manual.command).toBe(`paged.tool.activate.${T}.quickSelect`);
    expect(manual.contexts).toEqual([`paged.layout.tool:${T}.objectSelection`]);

    // A drag with no model asks nothing and changes nothing.
    await g.drag({ from: [25, 25], to: [175, 75], steps: 2 }).settle();
    await quiesce(k.session);
    expect(s.seen).toEqual([]);
    expect(selection(k)).toBeNull();

    const reg = ml.register(s.provider);
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.objectModel"]')).toBe(
      "Local image model ready",
    );

    // The right half by hand, then Add on the bar: the model's left half
    // joins it.
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [101, 1], to: [199, 99], steps: 2 }).settle();
    expect(selection(k)).toEqual([2, 0, 2, 2]);
    selectionCombine(k.session).set("add");
    await g.tool(`${T}.objectSelection`).settle();
    await g.drag({ from: [25, 25], to: [75, 75], steps: 2 }).settle();
    await new Promise((r) => setTimeout(r, 20));
    await quiesce(k.session);
    expect(s.seen).toHaveLength(1);
    expect(selection(k)).toEqual([0, 0, 4, 2]);
    reg.dispose();
    k.dispose();
  });
});

describe("Image · Pixels and crop: the header names the layer, the selected bounds and the output size (Direct Layout 10.14)", () => {
  it("Move, Transform, Crop and Perspective crop lead with the layer, the selection's bounds and the size the image comes out at; the quad's upright size follows its corners", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.move`).settle();
    const move = mountBar(k, "move");
    expect(move.fields().slice(1, 4)).toEqual([
      "media.paged.image.bar.pixels.layer",
      "media.paged.image.bar.pixels.bounds",
      "media.paged.image.bar.pixels.output",
    ]);
    const layer = move.text('[data-bar-readout="image.pixels.layer"]');
    expect(layer).toBe(k.session.state().layers.layers[0]!.name);
    expect(move.text('[data-bar-readout="image.pixels.bounds"]')).toBe(
      "None (the whole layer)",
    );
    expect(move.text('[data-bar-readout="image.pixels.output"]')).toBe(
      "4 × 2 px",
    );
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [51, 1], to: [149, 99], steps: 2 }).settle();
    await g.tool(`${T}.move`).settle();
    await quiesce(k.session);
    expect(selection(k)).toEqual([1, 0, 2, 2]);
    expect(move.text('[data-bar-readout="image.pixels.bounds"]')).toBe(
      "2 × 2 px at 1, 0",
    );
    move.view.unmount();

    for (const tool of ["transform", "crop"]) {
      const bar = mountBar(k, tool);
      expect(bar.text('[data-bar-readout="image.pixels.layer"]')).toBe(layer);
      expect(bar.text('[data-bar-readout="image.pixels.output"]')).toBe(
        "4 × 2 px",
      );
      bar.view.unmount();
    }

    await g.tool(`${T}.perspectiveCrop`).settle();
    const crop = mountBar(k, "perspectiveCrop");
    expect(crop.text('[data-bar-readout="image.pixels.bounds"]')).toBe(
      "2 × 2 px at 1, 0",
    );
    await g.drag({ from: [0, 0], to: [200, 100], steps: 4 }).settle();
    expect(crop.text('[data-bar-readout="image.pixels.output"]')).toBe(
      "4 × 2 px",
    );
    await g.drag({ from: [0, 100], to: [100, 100], steps: 4 }).settle();
    expect(crop.text('[data-bar-readout="image.pixels.output"]')).toBe(
      "3 × 2 px",
    );
    crop.click('[data-bar-action="image.crop.cancel"]');
    await quiesce(k.session);
    expect(crop.text('[data-bar-readout="image.pixels.output"]')).toBe(
      "4 × 2 px",
    );
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});

/** Another tool held over this one (Space for the Hand), as the editor's
 *  gesture spine does it: the same handler is told it is suspended and
 *  handed back on release, and nothing activates it again. */
function inHand(k: K, tool: string) {
  const spec = k.fake.tools.get(`${T}.${tool}`) as unknown as ToolContribution;
  const g = spec.gesture!();
  const at = (x: number, y: number) =>
    ({
      pagePoint: [x, y],
      clientPoint: [x, y],
      modifiers: { alt: false, shift: false, meta: false, ctrl: false },
      pressure: 0.5,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
    }) as never;
  return {
    async take() {
      g.onActivate(k.fake.editor as never);
      await new Promise((r) => setTimeout(r, 5));
    },
    async hand() {
      g.onDeactivate("suspend");
    },
    async putDown() {
      g.onDeactivate("switch");
    },
    hover: (x: number, y: number) => g.onPointerMove(at(x, y)),
    async stroke(...points: [number, number][]) {
      const [first, ...rest] = points;
      g.onPointerDown(at(...first!));
      for (const p of rest) g.onPointerMove(at(...p));
      g.onPointerUp(at(...points.at(-1)!));
      await new Promise((r) => setTimeout(r, 5));
      await quiesce(k.session);
    },
  };
}

/** What the retained overlay layers show. */
const overlay = (k: K) => [...k.fake.overlayLayers.values()].flat();

describe("DL-10.15 — Image · Brushes and history: the brush lands where the bar says and comes back from the Hand as it was", () => {
  it("DL-10.15 — with a layer mask the target, the bar leads with the layer and the Mask; the Hand held with Space and released, the next stroke is the same brush at the same size on the same mask, and the ring is off the canvas while the Hand pans", async () => {
    const k = await ingested();
    const frame = frameBounds(k);
    const name = k.session.state().layers.layers[0]!.name;
    await k.run(`${C}.addLayerMask`);
    k.session.setBrushParams({ size: 37, hardness: 0.4 });
    const bar = mountBar(k, "brush");
    expect(bar.fields()[1]).toBe("media.paged.image.bar.landing.layer");
    expect(bar.text('[data-bar-readout="image.landing.layer"]')).toBe(name);
    expect(bar.has('[data-image-target="mask"]')).toBe(true);

    // Painting itself is the GPU journey's; what reaches the engine is the
    // gesture's, stroke by stroke.
    const calls = spyOn(k.session, {
      brushBegin: true,
      brushExtend: true,
      brushCommit: true,
    });
    const begins = () => calls.filter((c) => c.startsWith("brushBegin"));
    const b = inHand(k, "brush");
    await b.take();
    await b.stroke([50, 50], [100, 50]);
    expect(begins()).toEqual(['brushBegin("brush")']);
    b.hover(120, 50);
    expect(k.fake.overlayShapes.at(-1)).not.toBeNull();
    const held = () => {
      const s = k.session.state();
      return {
        size: s.brush.size,
        hardness: s.brush.hardness,
        target: s.layers.editTarget,
        layer: s.layers.active,
      };
    };
    const before = held();
    expect(before).toEqual({
      size: 37,
      hardness: 0.4,
      target: "mask",
      layer: 0,
    });

    await b.hand();
    expect(k.fake.overlayShapes.at(-1)).toBeNull();
    // Released: the same handler paints on, at the place under the pointer.
    calls.length = 0;
    await b.stroke([100, 50], [150, 50]);
    expect(begins()).toEqual(['brushBegin("brush")']);
    expect(calls.filter((c) => c.startsWith("brushExtend"))[0]).toMatch(
      /"x":2,"y":1/,
    );
    expect(calls.at(-1)).toBe("brushCommit()");
    expect(held()).toEqual(before);

    // One undo inside the image takes back the mask's step; the page has
    // recorded nothing and the frame is where it was.
    await k.run(`${C}.undo`);
    expect(k.session.state().layers.layers[0]!.hasMask).toBe(false);
    expect(frameBounds(k)).toEqual(frame);
    expect(k.docOps()).toEqual([]);
    await b.putDown();
    k.dispose();
  });

  it("DL-10.15 — a History brush names the state it restores from and outlines what that state brings back; on a mask, or with the state no longer kept, it says why and paints nothing", async () => {
    // 32 × 16 px, so a content-aware fill (no GPU) has a patch to copy.
    const k = await ingested([], [32, 16]);
    k.session.takeSnapshot();
    await quiesce(k.session);
    const snap = k.session.state().history!.snapshots.at(-1)!;
    const bar = mountBar(k, "historyBrush");
    const recovers = () =>
      bar.text('[data-bar-readout="image.landing.recovers"]');
    const choices = () =>
      [
        ...bar
          .q('[data-image-bar-field="landing.source"]')
          .querySelectorAll("option"),
      ].map((o) => o.textContent);
    expect(choices()).toEqual([
      "As opened",
      "Before the last edit",
      "Snapshot: Opened",
      `Snapshot: ${snap.name}`,
    ]);
    expect(recovers()).toBe("Nothing: the layer is the same");

    // An edit in the middle: the snapshot can bring back what it changed.
    const was = (await sourcePixels(k.session)).px;
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [76, 26], to: [124, 74], steps: 2 }).settle();
    await k.run(`${C}.contentAwareFill`);
    const now = (await sourcePixels(k.session)).px;
    const changed = Array.from({ length: 32 * 16 }, (_, i) => i).filter((i) =>
      [0, 1, 2, 3].some((c) => was[i * 4 + c] !== now[i * 4 + c]),
    );
    expect(changed.length).toBeGreaterThan(0);
    const xs = changed.map((i) => i % 32);
    const ys = changed.map((i) => Math.floor(i / 32));
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    const [x1, y1] = [Math.max(...xs) + 1, Math.max(...ys) + 1];
    const region = `${x1 - x0} × ${y1 - y0} px at ${x0}, ${y0}`;
    bar.choose(
      '[data-image-bar-field="landing.source"]',
      `snapshot:${snap.id}`,
    );
    expect(recovers()).toBe(region);
    // In hand, the same pixels are outlined on the page (6.25 pt each).
    const b = inHand(k, "historyBrush");
    await b.take();
    const outline = overlay(k)[0] as {
      dashed: boolean;
      anchors: { anchor: [number, number] }[];
    };
    expect(outline.dashed).toBe(true);
    const px = outline.anchors.map((p) => p.anchor.map((v) => v / 6.25));
    expect(Math.min(...px.map((p) => p[0]!))).toBe(x0);
    expect(Math.max(...px.map((p) => p[0]!))).toBe(x1);
    expect(Math.min(...px.map((p) => p[1]!))).toBe(y0);
    expect(Math.max(...px.map((p) => p[1]!))).toBe(y1);

    // On the mask: the reason, and no stroke.
    await k.run(`${C}.addLayerMask`);
    expect(recovers()).toBe(
      "History brushes restore a layer's pixels. Set the target to Pixels.",
    );
    const before = imageShape(k.session);
    await b.stroke([150, 50], [160, 50]);
    expect(k.session.state().status).toBe(recovers());
    expect(imageShape(k.session)).toEqual(before);
    k.session.setEditTarget(0, "pixels");
    await quiesce(k.session);
    expect(recovers()).toBe(region);

    // The image turned: the state is another size now, so it says so.
    await k.run(`${C}.rotateCw`);
    expect(recovers()).toBe(
      "This source is no longer kept, or the image changed size since. Choose another source.",
    );
    await b.stroke([150, 50], [160, 50]);
    expect(k.session.state().status).toBe(recovers());
    expect(k.session.state().strokeActive).toBe(false);
    await b.putDown();
    expect(overlay(k)).toEqual([]);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});

const landing = (bar: ReturnType<typeof mountBar>, id: string) =>
  bar.text(`[data-bar-readout="image.landing.${id}"]`);

/** The bounds, in image px (50 pt each), of the preview's outlines. */
function previewed(k: K) {
  const p = k.fake.overlayShapes.at(-1) as {
    fill?: string;
    anchors: { anchor: [number, number] }[];
  } | null;
  if (!p) return null;
  const xs = p.anchors.map((a) => a.anchor[0] / 50);
  const ys = p.anchors.map((a) => a.anchor[1] / 50);
  return {
    fill: p.fill,
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
}
const rest = () => new Promise((r) => setTimeout(r, REST_MS + 40));

describe("DL-10.16 — Image · Erasers and fills: what goes or is filled is shown first, and a locked layer says why", () => {
  it("DL-10.16 — Magic eraser on a locked layer gives the reason and changes no pixel, and so do the Eraser, the Paint bucket and the Gradient; unlocked, the reason is gone", async () => {
    const k = await ingested();
    const name = k.session.state().layers.layers[0]!.name;
    const pixels = async () => (await sourcePixels(k.session)).px;
    k.session.setLayerLocked(0, true);
    await quiesce(k.session);
    const before = { shape: imageShape(k.session), px: await pixels() };
    const why = `Layer “${name}” is locked: unlock it in Layers to change its pixels.`;
    const g = gestures(k.toolTarget);
    for (const [tool, go] of [
      ["magicEraser", () => g.click([75, 25])],
      ["eraser", () => g.drag({ from: [25, 25], to: [75, 25] })],
      ["bucket", () => g.click([75, 25])],
      ["gradient", () => g.drag({ from: [10, 25], to: [150, 25] })],
    ] as const) {
      k.session.setBrushParams({ size: 2 });
      await g.tool(`${T}.${tool}`).settle();
      await go().settle();
      await quiesce(k.session);
      expect([tool, k.session.state().status]).toEqual([tool, why]);
      const bar = mountBar(k, tool);
      expect(landing(bar, "layer")).toBe(`${name} · locked`);
      bar.view.unmount();
      expect({ shape: imageShape(k.session), px: await pixels() }).toEqual(
        before,
      );
      // Nothing to preview either: the click would be refused.
      if (tool === "eraser" || tool === "gradient") continue;
      await g.hover([75, 25]).settle();
      await rest();
      expect(previewed(k)).toBeNull();
    }
    expect(k.docOps()).toEqual([]);

    k.session.setLayerLocked(0, false);
    await quiesce(k.session);
    await g.tool(`${T}.magicEraser`).settle().click([75, 25]).settle();
    await quiesce(k.session);
    expect(k.session.state().status).not.toMatch(/is locked/);

    // Only the transparency locked: an eraser says so, a fill may land.
    k.session.setLayerLocks(0, { transparency: true });
    await quiesce(k.session);
    const bar = mountBar(k, "eraser");
    expect(landing(bar, "erases")).toBe("Transparency is locked");
    await g.click([75, 25]).settle();
    expect(k.session.state().status).toBe(
      `Layer “${name}” keeps its transparency: unlock it in Layers to erase.`,
    );
    await g.tool(`${T}.bucket`).settle().click([75, 25]).settle();
    await quiesce(k.session);
    expect(k.session.state().status).not.toMatch(/locked|unlock/);
    k.dispose();
  });

  it("DL-10.16 — at rest over the image the Magic eraser outlines what goes and the Paint bucket shows the region in the image's colour, inside the selection; the bar names the layer or mask, the colour and the area", async () => {
    const k = await ingested();
    const name = k.session.state().layers.layers[0]!.name;
    k.session.setForeground([0, 0.5, 0, 1]);
    const g = gestures(k.toolTarget);

    await g.tool(`${T}.magicEraser`).settle().hover([75, 25]).settle();
    expect(previewed(k)).toBeNull();
    await rest();
    // The red half: what one click clears.
    expect(previewed(k)).toMatchObject({ box: [0, 0, 2, 2] });
    const erase = mountBar(k, "magicEraser");
    expect(landing(erase, "layer")).toBe(name);
    expect(landing(erase, "erases")).toBe("Transparency");
    erase.view.unmount();

    await g.tool(`${T}.bucket`).settle().hover([125, 25]).settle();
    await rest();
    expect(previewed(k)).toMatchObject({ box: [2, 0, 4, 2] });
    const fill = mountBar(k, "bucket");
    const paint = () =>
      fill
        .q('[data-image-bar-field="landing.paint"]')
        .getAttribute("data-paint");
    expect(paint()).toBe("#008000");
    expect(landing(fill, "area")).toBe("Similar pixels");
    await g.hover([125, 26]).settle();
    expect(previewed(k)).toBeNull();

    // Inside a selection, and a gradient's two ends.
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [100, 0], to: [150, 50], steps: 2 }).settle();
    await quiesce(k.session);
    expect(landing(fill, "area")).toBe("Similar pixels in the selection");
    await g.tool(`${T}.bucket`).settle().hover([125, 25]).settle();
    await rest();
    expect(previewed(k)).toMatchObject({ box: [2, 0, 3, 1] });
    const ramp = mountBar(k, "gradient");
    expect(landing(ramp, "area")).toBe("The selection");
    expect(
      ramp
        .q('[data-image-bar-field="landing.paint"]')
        .getAttribute("data-paint"),
    ).toBe("#008000 #ffffff");

    // On the mask the colours are the grays it takes, and erasing reveals.
    await k.run(`${C}.addLayerMask`);
    expect(ramp.has('[data-image-target="mask"]')).toBe(true);
    expect(paint()).toBe("#4b4b4b");
    const onMask = mountBar(k, "eraser");
    expect(landing(onMask, "erases")).toBe("White, which reveals");
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});
