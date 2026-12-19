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
import type { Geometry } from "../src/vector-engine";
import { bundleOnFake, C, imageShape, quiesce } from "./command-kit";
import { controlsOf, mountBar, T } from "./bar/harness";
import { scripted } from "./ml-kit";
import { withNodeEngine } from "./node-engine";

afterEach(() => cleanup());

type Saved = { suggestedName: string };

const ingested = (saved: Saved[] = []) =>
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

describe("Image · Erasers and fills: a locked layer says why before any pixel is asked for (Direct Layout 10.16)", () => {
  it("Magic eraser on a locked layer names the lock and changes nothing; unlocked, the reason is gone", async () => {
    const k = await ingested();
    const name = k.session.state().layers.layers[0]!.name;
    k.session.setLayerLocked(0, true);
    await quiesce(k.session);
    const before = imageShape(k.session);
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.magicEraser`).settle().click([75, 25]).settle();
    await quiesce(k.session);
    expect(k.session.state().status).toBe(
      `Layer “${name}” is locked: unlock it in Layers to change its pixels.`,
    );
    expect(imageShape(k.session)).toEqual(before);
    expect(k.docOps()).toEqual([]);

    k.session.setLayerLocked(0, false);
    await quiesce(k.session);
    await g.click([75, 25]).settle();
    await quiesce(k.session);
    expect(k.session.state().status).not.toMatch(/is locked/);
    k.dispose();
  });
});
