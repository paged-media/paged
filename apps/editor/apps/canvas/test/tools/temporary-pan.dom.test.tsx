/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Direct Layout 09.35, Temporary pan — D-09 of editor ADR 1201: Space held
// during a document-changing drag gives the Hand at once only when the
// drag's handler declares a lossless suspension. The Pencil declares it:
// Space mid-stroke pans, the stroke keeps its samples and its preset, and
// letting Space go hands the same stroke back. A drag that does not
// declare it (the Rectangle) still waits until it settles. Driven with
// pointer and key events on the mounted canvas over the real engine, and
// judged by the engine's model, the camera, the effective tool, the
// Pencil's live stroke (the overlay signal it draws) and the interaction
// coordinator's session.

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  INTERACTION_COORDINATOR,
  scopeOf,
  type InteractionCoordinator,
  type ToolPreviewShape,
} from "@paged-media/shell";
import {
  covers,
  gestureFixture,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import { dumpDiff, type ModelDump } from "@paged-media/test-kit/headless";

import { layoutPages } from "../../src/ui/layout";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

const PENCIL = "paged.tool.pencil";
const HAND = "paged.tool.hand";
const RECTANGLE = "paged.tool.rectangle";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

type Pt = [number, number];

/** The stroke's corners, page-local pt, on an empty part of page 1. */
const A: Pt = [280, 560];
const B: Pt = [340, 560];
const C: Pt = [340, 610];
const D: Pt = [420, 610];

/** The pointer and the keyboard as a browser delivers them, in client px. */
function driver(m: MountedCanvas) {
  /** Page-local pt on page 1 → client px under the live camera. */
  const client = (at: Pt): Pt => {
    const { pageSizesPt, pageOriginsPt } = m.state.handle!;
    const page = layoutPages(pageSizesPt, pageOriginsPt)[0]!;
    const cam = m.state.camera;
    return [
      (page.x + at[0]) * cam.scale + cam.tx,
      (page.y + at[1]) * cam.scale + cam.ty,
    ];
  };
  let at: Pt = [0, 0];
  const pointer = async (type: string, to: Pt, buttons: number) => {
    at = to;
    await act(async () => {
      m.host().dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: to[0],
          clientY: to[1],
          button: type === "pointermove" ? -1 : 0,
          buttons,
          pointerId: 1,
          pointerType: "mouse",
          pressure: buttons ? 0.5 : 0,
        }),
      );
    });
  };
  const key = async (type: "keydown" | "keyup", init: KeyboardEventInit) => {
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }),
      );
    });
  };
  return {
    client,
    down: (to: Pt) => pointer("pointerdown", to, 1),
    /** A held drag from where the pointer is to `to`, client px. */
    async drag(to: Pt, steps = 6) {
      const from = at;
      for (let i = 1; i <= steps; i++)
        await pointer(
          "pointermove",
          [
            from[0] + ((to[0] - from[0]) * i) / steps,
            from[1] + ((to[1] - from[1]) * i) / steps,
          ],
          1,
        );
    },
    /** A held drag by `dx, dy` client px. */
    by: (dx: number, dy: number) =>
      pointer("pointermove", [at[0] + dx, at[1] + dy], 1),
    up: () => pointer("pointerup", at, 0),
    spaceDown: () => key("keydown", { key: " ", code: "Space" }),
    spaceUp: () => key("keyup", { key: " ", code: "Space" }),
    escape: () => key("keydown", { key: "Escape", code: "Escape" }),
  };
}

const coordinatorOf = (m: MountedCanvas): InteractionCoordinator =>
  scopeOf(m.state.paged).get(INTERACTION_COORDINATOR);

const effectiveTool = (m: MountedCanvas) => m.state.paged.tool.effectiveTool;

/** The samples of the stroke the Pencil is drawing (what its overlay
 *  shows), or null with no stroke. */
function stroke(m: MountedCanvas): [number, number][] | null {
  const slot = m.state.paged.overlaySignals.toolPreview;
  const first: ToolPreviewShape | undefined | null = Array.isArray(slot)
    ? (slot as readonly ToolPreviewShape[])[0]
    : (slot as ToolPreviewShape | null);
  return first && "points" in first
    ? first.points.map((p): Pt => [p[0], p[1]])
    : null;
}

/** The Pencil's options (its preset). */
const pencilOptions = (m: MountedCanvas) =>
  Object.fromEntries(
    ["fidelity", "smoothing", "closeDistance"].map((k) => [
      k,
      m.state.paged.toolSettings.getValue(PENCIL, k),
    ]),
  );

interface PathAnchors {
  pageId: string;
  anchors: { anchor: Pt; left: Pt; right: Pt }[];
  subpathOpen: boolean[];
}

/** The paths the model gained since `before`. */
function newPaths(before: ModelDump, after: ModelDump): PathAnchors[] {
  return Object.keys(after.anchors)
    .filter((k) => k.startsWith("polygon:") && !(k in before.anchors))
    .map((k) => after.anchors[k] as PathAnchors);
}

/** The anchor points of a path drawn with corner points, rounded to the
 *  tenth of a point; each anchor's handles sit on it. */
function corners(path: PathAnchors): Pt[] {
  for (const a of path.anchors) {
    expect(a.left).toEqual(a.anchor);
    expect(a.right).toEqual(a.anchor);
  }
  return path.anchors.map(
    (a) => a.anchor.map((v) => Math.round(v * 10) / 10) as Pt,
  );
}

const undo = async (m: MountedCanvas) => {
  await act(async () => {
    await m.client.undo();
  });
  await m.settle();
};

/** The canvas with the frame selected and the Pencil in hand, set to a
 *  preset of its own: corner points (the path keeps the stroke's corners
 *  as anchors) and a fidelity of 2 px. */
async function pencilWithPreset() {
  const m = (c = await mountCanvas(gestureFixture("targets")));
  await m.g.tool("paged.tool.select").zoom(1).settle();
  await m.g.click({ page: 0, at: [T.frame.at[0], T.frame.at[1]] }).settle();
  await m.g.tool(PENCIL).settle();
  await act(async () => {
    m.state.paged.toolSettings.set(PENCIL, "smoothing", "corners");
    m.state.paged.toolSettings.set(PENCIL, "fidelity", 2);
  });
  await m.settle();
  return { m, d: driver(m), before: await m.dump() };
}

describe("DL-09.35 — Temporary pan (Space during a Pencil stroke)", () => {
  test("DL-09.35 — Space mid-stroke gives the Hand at once and pans with the pointer, recording nothing; let go, the Pencil goes on with the same stroke and its preset: one path with the points from before and after the pan", async () => {
    covers("tool:paged.tool.pencil", "tool:paged.tool.hand");
    const { m, d, before } = await pencilWithPreset();
    const preset = pencilOptions(m);
    expect(preset).toEqual({
      fidelity: 2,
      smoothing: "corners",
      closeDistance: 8,
    });
    const selection = m.state.elementSelection;
    expect(selection).toEqual([T.frame.id]);
    const coordinator = coordinatorOf(m);

    // The stroke, A → B → C, held.
    await d.down(d.client(A));
    await d.drag(d.client(B));
    await d.drag(d.client(C));
    const session = coordinator.current();
    expect(session?.toolId).toBe(PENCIL);
    expect(session?.mutating).toBe(true);
    expect(session?.suspendable).toBe(true);
    const drawn = stroke(m)!;
    expect(drawn[0]).toEqual(A);
    expect(drawn.at(-1)).toEqual(C);

    // Space: the Hand, at once, over the same press.
    await d.spaceDown();
    expect(effectiveTool(m)).toBe(HAND);
    expect(coordinator.current()?.id).toBe(session!.id);
    // The drag pans the view by the pointer's travel; the stroke takes no
    // sample, the document does not change, the selection stays.
    const cam = m.state.camera;
    await d.by(30, 20);
    expect(m.host().style.cursor).toBe("grabbing");
    await d.by(50, 30);
    expect(m.state.camera).toEqual({
      scale: cam.scale,
      tx: cam.tx + 80,
      ty: cam.ty + 50,
      rotation: 0,
    });
    expect(stroke(m)).toEqual(drawn);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
    expect(m.state.elementSelection).toEqual(selection);

    // Space let go: the Pencil, its preset, the same press and stroke.
    await d.spaceUp();
    expect(effectiveTool(m)).toBe(PENCIL);
    expect(pencilOptions(m)).toEqual(preset);
    expect(coordinator.current()?.id).toBe(session!.id);
    expect(stroke(m)).toEqual(drawn);
    expect(m.host().style.cursor).not.toBe("grabbing");

    // The stroke goes on from C (the pan kept it under the pointer) to D.
    await d.drag(d.client(D));
    const longer = stroke(m)!;
    expect(longer.slice(0, drawn.length)).toEqual(drawn);
    expect(longer.at(-1)).toEqual(D);
    await d.up();
    await m.settle();

    // One path, one undo step, its corners from both sides of the pan.
    expect(coordinator.current()).toBeNull();
    const after = await m.dump();
    const paths = newPaths(before, after);
    expect(paths).toHaveLength(1);
    expect(paths[0]!.subpathOpen).toEqual([true]);
    expect(corners(paths[0]!)).toEqual([A, B, C, D]);
    await undo(m);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });

  test("DL-09.35 — let go of the pointer while the Hand pans: the stroke commits as drawn, ending where it stopped; letting Space go gives back the Pencil with nothing pending", async () => {
    covers("tool:paged.tool.pencil", "tool:paged.tool.hand");
    const { m, d, before } = await pencilWithPreset();
    await d.down(d.client(A));
    await d.drag(d.client(B));
    await d.spaceDown();
    expect(effectiveTool(m)).toBe(HAND);
    await d.by(40, -30);
    await d.up();
    await m.settle();
    // Committed at the release, with the points the Pencil drew: the
    // release under the Hand adds none.
    const paths = newPaths(before, await m.dump());
    expect(paths).toHaveLength(1);
    expect(corners(paths[0]!)).toEqual([A, B]);
    expect(stroke(m)).toBeNull();
    expect(coordinatorOf(m).current()).toBeNull();
    // Space still held: still the Hand; its release, the Pencil, idle.
    expect(effectiveTool(m)).toBe(HAND);
    await d.spaceUp();
    expect(effectiveTool(m)).toBe(PENCIL);
    expect(stroke(m)).toBeNull();
    expect(newPaths(before, await m.dump())).toHaveLength(1);
  });

  test("DL-09.35 — Escape while the Hand holds a stroke cancels the stroke: nothing is drawn", async () => {
    covers("tool:paged.tool.pencil", "tool:paged.tool.hand");
    const { m, d, before } = await pencilWithPreset();
    await d.down(d.client(A));
    await d.drag(d.client(B));
    await d.spaceDown();
    await d.by(40, 20);
    await d.escape();
    expect(stroke(m)).toBeNull();
    expect(coordinatorOf(m).current()).toBeNull();
    await d.up();
    await d.spaceUp();
    await m.settle();
    expect(effectiveTool(m)).toBe(PENCIL);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });

  test("DL-09.35 — the window losing focus while the Hand holds a stroke cancels the stroke and gives the Pencil back", async () => {
    covers("tool:paged.tool.pencil", "tool:paged.tool.hand");
    const { m, d, before } = await pencilWithPreset();
    await d.down(d.client(A));
    await d.drag(d.client(B));
    await d.spaceDown();
    await d.by(40, 20);
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
    });
    await m.settle();
    expect(effectiveTool(m)).toBe(PENCIL);
    expect(stroke(m)).toBeNull();
    expect(coordinatorOf(m).current()).toBeNull();
    await d.up();
    await m.settle();
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });
});

describe("D-09 — a drag whose handler declares no lossless suspension", () => {
  test("D-09 — Space during a Rectangle drag waits until the drag settles: the drag keeps its tool and draws, then the Hand is in hand", async () => {
    covers("tool:paged.tool.rectangle", "tool:paged.tool.hand");
    const m = (c = await mountCanvas(gestureFixture("targets")));
    await m.g.tool(RECTANGLE).zoom(1).settle();
    const d = driver(m);
    const before = await m.dump();
    const rectangles = (dump: ModelDump) =>
      Object.keys(dump.elements).filter((k) => k.startsWith("rectangle:"));
    await d.down(d.client([280, 540]));
    await d.drag(d.client([340, 580]));
    expect(coordinatorOf(m).current()?.suspendable).toBe(false);
    await d.spaceDown();
    // Deferred: the Rectangle keeps the drag, and the drag does not pan.
    expect(effectiveTool(m)).toBe(RECTANGLE);
    const cam = m.state.camera;
    await d.drag(d.client([380, 620]));
    expect(m.state.camera).toEqual(cam);
    await d.up();
    await m.settle();
    expect(rectangles(await m.dump())).toHaveLength(
      rectangles(before).length + 1,
    );
    // Settled: the held Space gives the Hand now; its release the Rectangle.
    expect(effectiveTool(m)).toBe(HAND);
    await d.spaceUp();
    expect(effectiveTool(m)).toBe(RECTANGLE);
  });
});
