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

// What the core tools say before and during a gesture (Direct Layout
// 09.32, 10.02, 10.04, 10.05; editor ADR 1255), driven through the gesture
// DSL against the editor-shaped fake: the gradient's paint ramp and the
// feather's opacity ramp along the drag, the Mesh's next point and its
// node colour, the Eyedropper's sample scope, the Pen's next step and
// close point, the Smooth tool's affected points, the transform tools'
// readout at the pivot and the Scissors' cut point. The claims that need
// the whole editor are in apps/canvas (test/tools/dl-core-tools.dom.test.tsx
// and test/control-bar/gradient-tool-bar.dom.test.tsx).

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/client";
import { createEditorScope } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import "../src/translations";
import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import { createEyedropperHandler } from "../src/handlers/eyedropper-tool";
import { createGradientFeatherHandler } from "../src/handlers/gradient-feather-tool";
import { createGradientSwatchHandler } from "../src/handlers/gradient-tool";
import {
  createMeshHandler,
  meshSelectionColor,
} from "../src/handlers/mesh-tool";
import { createPenHandler } from "../src/handlers/pen-tool";
import { penGuide } from "../src/handlers/pen-states";
import { decomposeLinear, pivotChange } from "../src/handlers/pivot-readout";
import { createScissorsHandler } from "../src/handlers/scissors-tool";
import { createShearHandler } from "../src/handlers/shear-tool";
import {
  createSmoothHandler,
  smoothRemoves,
  smoothSpans,
} from "../src/handlers/smooth-tool";
import {
  createRotateHandler,
  createScaleHandler,
  PIVOT_READOUT_LAYER,
} from "../src/handlers/transform-tools";
import { harness, leaves, rb } from "./support";

type Fake = ReturnType<typeof harness>["fake"];
type Shape = {
  kind?: string;
  text?: string;
  x?: number;
  y?: number;
  shape?: string;
  active?: boolean;
  points?: number[][];
  anchors?: { anchor: number[] }[];
};

const FRAME = { kind: "rectangle", id: "r1" } as ElementId;
const PATH = { kind: "polygon", id: "p1" } as ElementId;

/** The shapes of the tool-preview slot now (one shape or several). */
const shown = (fake: Fake): Shape[] => {
  const p = fake.currentPreview();
  return (p === null ? [] : Array.isArray(p) ? p : [p]) as Shape[];
};
/** The texts among `shapes`. */
const texts = (shapes: readonly Shape[]) =>
  shapes.filter((s) => s.kind === "text").map((s) => s.text);
/** What an overlay layer holds now (null when removed or never set). */
function layer(fake: Fake, key: string): Shape[] | null {
  let out: Shape[] | null = null;
  for (const e of fake.events as readonly {
    channel: string;
    method?: string;
    key?: string;
    value?: unknown;
  }[]) {
    if (e.channel !== "overlay" || e.key !== key) continue;
    out = e.method === "setOverlayLayer" ? (e.value as Shape[]) : null;
  }
  return out;
}

/** A frame whose fill is the gradient Fold (Black 0, Vermilion 40,
 *  Paper 100), or a flat colour. */
function gradientHarness(fill: "gradient" | "flat") {
  const h = harness({
    selection: [FRAME],
    collections: {
      swatches: [
        { selfId: "Color/Black", name: "Black" },
        { selfId: "Color/u9", name: "Vermilion" },
        { selfId: "Color/Paper", name: "Paper" },
      ],
    },
  });
  const client = h.fake.shell.client as Record<string, unknown>;
  client.elementProperties = async (id: ElementId) => ({
    id,
    kind: "rectangle",
    entries: [
      {
        path: "frameFillColor",
        value: {
          type: "colorRef",
          value: fill === "gradient" ? "Gradient/u7" : "Color/u9",
        },
      },
    ],
  });
  client.gradientDetail = async (id: string) =>
    id === "Gradient/u7"
      ? {
          selfId: id,
          name: "Fold",
          kind: "Linear",
          stops: [
            {
              stopColorRef: "Color/Black",
              resolvedRgbHex: "#000000",
              locationPct: 0,
              midpointPct: 50,
            },
            {
              stopColorRef: "Color/u9",
              resolvedRgbHex: "#e84e1b",
              locationPct: 40,
              midpointPct: 50,
            },
            {
              stopColorRef: "Color/Paper",
              resolvedRgbHex: "#ffffff",
              locationPct: 100,
              midpointPct: 50,
            },
          ],
        }
      : null;
  return h;
}

describe("DL-10.05 — Gradient Swatch: the paint ramp along the drag", () => {
  it("each stop of the selection's gradient sits on the axis at its place, named; a flat fill says so", async () => {
    covers("tool:paged.tool.gradientSwatch");
    const { fake, g } = gradientHarness("gradient");
    await g
      .tool(createGradientSwatchHandler)
      .down([100, 100])
      .settle()
      .move([200, 100])
      .move([300, 100])
      .settle();
    const shapes = shown(fake);
    expect(shapes[0]).toMatchObject({
      points: [
        [100, 100],
        [300, 100],
      ],
    });
    expect(texts(shapes)).toEqual(["Black", "Vermilion", "Paper"]);
    // The markers at 0 %, 40 % and 100 % of the 200 pt axis.
    const at = shapes
      .filter((s) => s.points && s.points.length > 2)
      .map((s) => {
        const xs = s.points!.map((p) => p[0]!);
        return (Math.min(...xs) + Math.max(...xs)) / 2;
      });
    expect(at).toEqual([100, 180, 300]);
    await g.up([300, 100]).settle();

    const flat = gradientHarness("flat");
    await flat.g
      .tool(createGradientSwatchHandler)
      .down([100, 100])
      .settle()
      .move([200, 100])
      .move([300, 100])
      .settle();
    expect(texts(shown(flat.fake))).toEqual([
      "Fill the object with a gradient swatch first",
    ]);
  });
});

describe("DL-10.05 — Gradient Feather: the opacity ramp along the drag", () => {
  it("both ends say their opacity (the tool's options); the release writes the same ramp", async () => {
    covers(
      "tool:paged.tool.gradientFeather",
      "setting:paged.tool.gradientFeather.startOpacity",
      "setting:paged.tool.gradientFeather.endOpacity",
    );
    const { fake, g } = harness({
      selection: [FRAME],
      toolSettings: {
        "paged.tool.gradientFeather": { startOpacity: 80, endOpacity: 20 },
      },
    });
    await g
      .tool(createGradientFeatherHandler)
      .down([100, 100])
      .move([200, 100])
      .move([300, 100])
      .settle();
    const shapes = shown(fake);
    expect(texts(shapes)).toEqual(["80% opacity", "20% opacity"]);
    expect(
      shapes.filter((s) => s.kind === "handle").map((s) => [s.x, s.y]),
    ).toEqual([
      [100, 100],
      [300, 100],
    ]);
    await g.up([300, 100]).settle();
    const spec = (
      leaves(fake)[0]!.args as {
        value: { value: { stops: { alphaPct: number }[] } };
      }
    ).value.value;
    expect(spec.stops.map((s) => s.alphaPct)).toEqual([80, 20]);
  });

  it("the options are on the tool (the bar, the popover and Settings draw them)", () => {
    const feather = BUILT_IN_TOOLS.find(
      (t) => t.id === "paged.tool.gradientFeather",
    )!;
    expect(feather.options?.fields.map((f) => f.key)).toEqual([
      "startOpacity",
      "endOpacity",
    ]);
  });
});

/** The Mesh harness: one red rectangle under every point (no mesh yet,
 *  until one is written), a scope for the paint target. */
function meshHarness() {
  const BOX: [number, number, number, number] = [100, 100, 200, 300];
  const h = harness({
    selection: [FRAME],
    hitTest: () => FRAME,
    geometry: (id) =>
      ({ id, pageId: "page-1", spreadId: "s1", bounds: BOX }) as never,
  });
  const shell = h.fake.shell as Record<string, unknown>;
  shell.scope = createEditorScope();
  const client = shell.client as Record<string, unknown>;
  const written = () =>
    leaves(h.fake)
      .filter((m) => (m.args as { path?: string }).path === "frameFillMesh")
      .map((m) => (m.args as { value: { value: unknown } }).value.value)
      .at(-1) ?? null;
  client.elementProperties = async (id: ElementId) => ({
    id,
    kind: "rectangle",
    entries: [
      {
        path: "frameFillColor",
        value: { type: "colorRef", value: "Color/Red" },
      },
      { path: "frameFillMesh", value: { type: "fillMesh", value: written() } },
    ],
  });
  client.colorPreview = async () => ({
    selfId: "Color/Red",
    name: "Red",
    model: "process",
    cmyk: [0, 100, 100, 0],
    rgbHex: "#ed1c24",
    space: "CMYK",
    value: [0, 100, 100, 0],
  });
  return h;
}

describe("DL-10.05 — Mesh: the node grid before the click, and the selected node's colour", () => {
  it("a hover rings the point a click there adds; the click selects it and the bar reads its colour", async () => {
    covers("tool:paged.tool.mesh");
    const { fake, g } = meshHarness();
    await g.tool(createMeshHandler).settle();
    await g.hover([150, 120]).settle();
    const ring = shown(fake).filter(
      (s) => s.kind === "handle" && s.shape === "round",
    );
    expect(ring.map((s) => rb([s.x!, s.y!]))).toEqual([[150, 120]]);
    expect(leaves(fake)).toEqual([]);
    await g.click([150, 120]).settle();
    const settings = fake.shell.toolSettings as {
      getValue(id: string, key: string): unknown;
    };
    expect(settings.getValue("paged.tool.mesh", "nodeColor")).toBe(
      "CMYK 0 100 100 0",
    );
    expect(
      meshSelectionColor(
        {
          nodes: [
            { color: { space: "RGB", value: [1, 2, 3] } },
            { color: { space: "RGB", value: [4, 5, 6] } },
          ],
        } as never,
        [0, 1],
      ),
    ).toBe("Mixed");
  });
});

describe("DL-10.05 — Eyedropper: the sample scope is named before the click", () => {
  it("the hover says Pixel color or Object appearance after the mode; the press takes it away", async () => {
    covers("tool:paged.tool.eyedropper", "setting:paged.tool.eyedropper.mode");
    const { fake, g } = harness();
    await g.tool(createEyedropperHandler).hover([120, 140]).settle();
    expect(texts(layer(fake, "paged.tool.eyedropper.scope") ?? [])).toEqual([
      "Samples: Pixel color",
    ]);
    expect((await g.hints()).hints.map((h) => h.label)).toEqual([
      "Click to sample Pixel color",
    ]);
    fake.setToolSetting("paged.tool.eyedropper", "mode", "object");
    await g.hover([130, 140]).settle();
    expect(texts(layer(fake, "paged.tool.eyedropper.scope") ?? [])).toEqual([
      "Samples: Object appearance",
    ]);
    expect((await g.hints()).hints).toEqual([
      { label: "Click to sample Object appearance" },
      { label: "Alt-click reviews without applying", keys: ["alt"] },
    ]);
    await g.down([130, 140]).settle();
    expect(layer(fake, "paged.tool.eyedropper.scope")).toBeNull();
  });
});

describe("DL-10.02 — Pen: the next segment, the close point and the finish and cancel hints", () => {
  it("before the first click it says how to start; from two points on it marks the first point and says how to close, finish and cancel", async () => {
    covers("tool:paged.tool.pen");
    const { fake, g } = harness();
    const pen = g.tool(createPenHandler);
    expect((await pen.hints()).hints.map((h) => h.label)).toEqual([
      "Click to start a page path",
    ]);
    await g.click([100, 100]).settle().click([220, 160]).settle();
    await g.hover([150, 260]).settle();
    // The next segment: the rubber band from the last point to the pointer.
    const band = shown(fake).at(-1) as Shape;
    expect(band.anchors?.at(-1)?.anchor ?? band.points?.at(-1)).toEqual([
      150, 260,
    ]);
    const marker = (layer(fake, "paged.tool.pen.hint") ?? []).find(
      (s) => s.kind === "handle",
    );
    expect(marker).toMatchObject({
      x: 100,
      y: 100,
      shape: "round",
      active: false,
    });
    expect((await g.hints()).hints.map((h) => h.label)).toEqual([
      "Click or drag the next point",
      "Click the first point to close the path",
      "Enter or a click on the last point finishes",
      "Esc cancels the path",
    ]);
    // Over the first point the marker lights: the click there closes.
    await g.hover([101, 101]).settle();
    expect(
      (layer(fake, "paged.tool.pen.hint") ?? []).find(
        (s) => s.kind === "handle",
      ),
    ).toMatchObject({ x: 100, y: 100, active: true });
    expect(penGuide("dragging", 2).map((h) => h.label)).toEqual([
      "Release to set the curve",
      "Constrain to 45°",
    ]);
  });
});

/** A path that is a straight run with one kink: (0,0) (50,0.5) (100,0)
 *  (100,100), open; at 1.5 pt the middle point of the run goes. */
const KINKED = {
  id: PATH,
  pageId: "page-1",
  anchors: [
    [100, 100],
    [150, 100.5],
    [200, 100],
    [200, 200],
  ].map((p) => ({ anchor: p, left: p, right: p })),
  subpathStarts: [0],
  subpathOpen: [true],
  itemTransform: null,
};

describe("DL-10.02 — Smooth: the tolerance's effect is shown before the click", () => {
  it("the hover marks the points the click removes and the portion it redraws, with the tolerance", async () => {
    covers("tool:paged.tool.smooth", "setting:paged.tool.smooth.tolerance");
    const { fake, g } = harness({
      hitTest: () => PATH,
      pathAnchors: () => KINKED as never,
    });
    await g.tool(createSmoothHandler).hover([150, 101]).settle();
    const shapes = shown(fake);
    expect(
      shapes.filter((s) => s.kind === "handle").map((s) => [s.x, s.y, s.shape]),
    ).toEqual([[150, 100.5, "square"]]);
    expect(
      shapes
        .filter((s) => s.anchors)
        .map((s) => s.anchors!.map((a) => a.anchor)),
    ).toEqual([
      [
        [100, 100],
        [150, 100.5],
        [200, 100],
      ],
    ]);
    expect(texts(shapes)).toEqual(["1 point within 1.5 pt"]);
    // A tighter tolerance removes nothing, and says so.
    fake.setToolSetting("paged.tool.smooth", "tolerance", 0.2);
    await g.hover([150, 102]).settle();
    expect(texts(shown(fake))).toEqual(["No points to remove within 0.2 pt"]);
    expect(fake.mutations()).toEqual([]);
    // The press takes the highlight away; the click smooths as before.
    await g.click([150, 101]).settle();
    expect(fake.mutations()).toEqual([
      { op: "simplifyPath", args: { elementId: PATH, tolerance: 0.2 } },
    ]);
  });

  it("measures as the engine does: to the chord's line, a closed contour round from its first point", () => {
    const square = {
      anchors: [
        [0, 0],
        [50, 0.4],
        [100, 0],
        [100, 100],
        [0, 100],
      ].map((p) => ({ anchor: p, left: p, right: p })),
      subpathStarts: [0],
      subpathOpen: [false],
    } as never;
    expect(smoothRemoves(square, 1)).toEqual([1]);
    expect(smoothSpans(square, [1])).toEqual([[0, 1, 2]]);
    expect(smoothRemoves(square, 0.1)).toEqual([]);
  });
});

/** Rotate, Scale and Shear over one 100 × 50 pt frame at (100,100). */
function transformHarness() {
  return harness({
    selection: [FRAME],
    geometry: (id) =>
      ({
        id,
        pageId: "page-1",
        bounds: [100, 100, 150, 200],
        itemTransform: [1, 0, 0, 1, 0, 0],
      }) as never,
  });
}

describe("DL-10.04 — Rotate, Scale and Shear: the before and after at the pivot", () => {
  it("Rotate reads 0° → 90° at the centre while the drag turns a quarter; Escape takes the readout and the drag away", async () => {
    covers("tool:paged.tool.rotate");
    const { fake, g } = transformHarness();
    // Pivot (150,125): from (250,125) to (150,225) is a quarter turn.
    await g
      .tool(createRotateHandler)
      .down([250, 125])
      .move([220, 180])
      .move([150, 225])
      .settle();
    const shapes = layer(fake, PIVOT_READOUT_LAYER)!;
    expect(texts(shapes)).toEqual(["0° → 90°"]);
    expect(shapes[0]).toMatchObject({ kind: "handle", x: 150, y: 125 });
    await g.key("Escape").settle();
    expect(layer(fake, PIVOT_READOUT_LAYER)).toBeNull();
    expect(fake.gestureMessages().at(-1)?.message).toBe("cancelGesture");
  });

  it("Scale reads the size before and after; Shift keeps the proportions", async () => {
    covers("tool:paged.tool.scale");
    const { fake, g } = transformHarness();
    await g
      .tool(createScaleHandler)
      .down([200, 125])
      .move([230, 125])
      .move([250, 125])
      .settle();
    expect(texts(layer(fake, PIVOT_READOUT_LAYER)!)).toEqual([
      "100 pt × 50 pt → 200 pt × 50 pt",
    ]);
    await g.move([250, 125], { mods: ["shift"] }).settle();
    expect(texts(layer(fake, PIVOT_READOUT_LAYER)!)).toEqual([
      "100 pt × 50 pt → 200 pt × 100 pt",
    ]);
    await g.up([250, 125], { mods: ["shift"] }).settle();
    expect(layer(fake, PIVOT_READOUT_LAYER)).toBeNull();
  });

  it("Shear reads the skew: a run of half the lever's height is 26.6°", async () => {
    covers("tool:paged.tool.shear");
    const { fake, g } = transformHarness();
    // Lever: the press 50 pt below the pivot; 25 pt across.
    await g
      .tool(createShearHandler)
      .down([150, 175])
      .move([165, 175])
      .move([175, 175])
      .settle();
    expect(texts(layer(fake, PIVOT_READOUT_LAYER)!)).toEqual([
      "Skew 0° → 26.6°",
    ]);
  });

  it("the arithmetic is the engine's: a turned frame reads its own angle, a mirror folds into it", () => {
    const turn = (deg: number) => {
      const r = (deg * Math.PI) / 180;
      return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)] as const;
    };
    expect(decomposeLinear(turn(30)).angleDeg).toBeCloseTo(30, 9);
    const session = {
      kind: "rotate" as const,
      pivot: [0, 0] as const,
      anchor: [10, 0] as const,
      linear: turn(170),
      size: [10, 10] as const,
      single: true,
    };
    // 170° + 20° wraps to -170°.
    const delta: [number, number] = [
      10 * Math.cos((20 * Math.PI) / 180) - 10,
      10 * Math.sin((20 * Math.PI) / 180),
    ];
    expect(pivotChange(session, delta, false)).toEqual({
      kind: "rotate",
      before: 170,
      after: -170,
    });
  });
});

/** A 100 pt square path at (100,100), open at nothing (closed). */
const SQUARE = {
  id: PATH,
  pageId: "page-1",
  anchors: [
    [100, 100],
    [200, 100],
    [200, 200],
    [100, 200],
  ].map((p) => ({ anchor: p, left: p, right: p })),
  subpathStarts: [0],
  subpathOpen: [false],
};

describe("DL-10.04 — Scissors: the cut point is previewed, and the click cuts there", () => {
  it("the hover rings the point on the path a click cuts at; the click inserts one point there and opens the path at it", async () => {
    covers("tool:paged.tool.scissors");
    const { fake, g } = harness({
      hitTest: () => PATH,
      pathAnchors: () => SQUARE as never,
    });
    await g.tool(createScissorsHandler).hover([160, 103]).settle();
    const shapes = shown(fake);
    const ring = shapes.find((s) => s.kind === "handle")!;
    expect(
      rb([ring.x!, ring.y!].map((v) => Math.round(v * 1e4) / 1e4)),
    ).toEqual([160, 100]);
    expect(texts(shapes)).toEqual(["Cut here"]);
    await g.click([160, 103]).settle();
    const [m] = fake.mutations() as {
      op: string;
      args: { ops: { op: string; args: Record<string, unknown> }[] };
    }[];
    expect(fake.mutations()).toHaveLength(1);
    const insert = m!.args.ops.find((o) => o.op === "pathPointInsert")!;
    // The point inserted is the point ringed, exactly.
    expect(
      (insert.args as { anchor: { anchor: number[] } }).anchor.anchor,
    ).toEqual([ring.x!, ring.y!]);
    expect(m!.args.ops.at(-1)).toEqual({
      op: "pathOpenAt",
      args: { elementId: PATH, index: 1 },
    });
    // The cut took the preview away.
    expect(shown(fake)).toEqual([]);
  });
});
