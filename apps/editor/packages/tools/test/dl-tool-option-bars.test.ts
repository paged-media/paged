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

// Direct Layout CB-2c (editor ADR 1255): what the tool-option bars of the
// Polygon, the Pencil and the Measure do with the tool, over the fake
// editor and the gesture DSL. The bar itself (the fields, `when`, the
// document unit) is apps/canvas/test/control-bar/tool-option-bars.
// dom.test.tsx.

import { describe, expect, it } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";
import type { ToolSettings } from "@paged-media/shell";
import { shownToolOptions } from "@paged-media/shell/control-bar-ui";
import { covers } from "@paged-media/test-kit";

import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import { createEyedropperHandler } from "../src/handlers/eyedropper-tool";
import {
  createMeasureHandler,
  measureEdgeName,
  MEASURE_TOOL_ID,
} from "../src/handlers/measure-tool";
import {
  createPencilHandler,
  PENCIL_TOOL_ID,
} from "../src/handlers/pencil-tool";
import { createPolygonHandler } from "../src/handlers/polygon-tool";
import { TOOL_OPTION_DEFAULTS } from "../src/tool-option-defaults";
import { harness, leaves, previews } from "./support";

const POLYGON = "paged.tool.polygon";
const polygonSpec = BUILT_IN_TOOLS.find((t) => t.id === POLYGON)!.options!;

/** The fake editor's tool-options store, as the tools reach it. */
const settingsOf = (fake: ReturnType<typeof harness>["fake"]) =>
  (
    fake.shell as unknown as {
      toolSettings: { get(toolId: string): ToolSettings };
    }
  ).toolSettings;

/** The batch's property writes, by path. */
function written(fake: ReturnType<typeof harness>["fake"]) {
  const out: Record<string, unknown> = {};
  for (const m of leaves(fake) as Mutation[]) {
    const a = m as {
      op: string;
      args: { path?: string; value?: { value: unknown } };
    };
    if (a.op === "setElementProperty" && a.args.path)
      out[a.args.path] = a.args.value?.value;
  }
  return out;
}

describe("DL-09.30 — Polygon: the inset is the star's, hidden while Star is off and kept through the toggle", () => {
  it("eight sides and a 35% inset, Star off and on again, then a drag: a star of eight tips with that inset @level:gesture", async () => {
    covers("tool:paged.tool.polygon", "setting:paged.tool.polygon.star");
    const { fake, g } = harness({
      toolSettings: { [POLYGON]: { sides: 8, star: true, starInset: 35 } },
    });
    const values = () => settingsOf(fake).get(POLYGON);
    const shown = () =>
      shownToolOptions(polygonSpec, values()).map((f) => f.key);
    expect(shown()).toEqual(["sides", "star", "starInset"]);
    // Star off: the inset leaves the bar, its value stays.
    fake.setToolSetting(POLYGON, "star", false);
    expect(shown()).toEqual(["sides", "star"]);
    expect(values().starInset).toBe(35);
    // Star on again: the same inset.
    fake.setToolSetting(POLYGON, "star", true);
    expect(shown()).toEqual(["sides", "star", "starInset"]);

    await g
      .tool(() => createPolygonHandler())
      .drag({ from: [100, 100], to: [300, 300] })
      .settle();
    expect(written(fake)).toMatchObject({
      frameShapeSides: 8,
      frameShapeStarInset: 35,
    });
    // The shape the tool makes is the one it previewed (engine ADR 1047).
    const preview = previews(fake).at(-1) as { points: number[][] } | undefined;
    const r = (preview?.points ?? []).map((p) =>
      Math.hypot(p[0]! - 200, p[1]! - 200),
    );
    // Eight tips, eight valleys at 65% of the radius.
    expect(r).toHaveLength(16);
    r.forEach((x, i) => expect(x).toBeCloseTo(i % 2 === 0 ? 100 : 65, 6));
  });

  it("with Star off the same drag is a plain octagon: the kept inset draws nothing @level:gesture", async () => {
    covers("setting:paged.tool.polygon.starInset");
    const { fake, g } = harness({
      toolSettings: { [POLYGON]: { sides: 8, star: false, starInset: 35 } },
    });
    await g
      .tool(() => createPolygonHandler())
      .drag({ from: [100, 100], to: [300, 300] })
      .settle();
    expect(written(fake).frameShapeSides).toBe(8);
    expect(written(fake)).not.toHaveProperty("frameShapeStarInset");
  });

  it("a preset sets the fields it names at once; the spec holds together", () => {
    const sides = polygonSpec.fields.find((f) => f.key === "sides")!;
    const star = sides.preset!.find((p) => p.values.star === true)!;
    expect(star.values).toMatchObject({ sides: 5, star: true });
    for (const p of sides.preset!)
      for (const key of Object.keys(p.values))
        expect(polygonSpec.fields.some((f) => f.key === key)).toBe(true);
  });
});

const START: [number, number] = [450, 150];
const LOOP_VIA: [number, number][] = [
  [520, 150],
  [520, 220],
  [450, 220],
];

/** The shapes the overlay holds now, as a list. */
function shapes(fake: ReturnType<typeof harness>["fake"]) {
  const p = fake.currentPreview() as unknown;
  return (Array.isArray(p) ? p : p ? [p] : []) as Array<
    Record<string, unknown>
  >;
}

describe("DL-09.31 — Pencil: Close within on the bar; the closing segment shows inside the radius", () => {
  it("Close within 6 px: a stroke finished 5 px from its start closes, one finished 7 px away stays open @level:gesture", async () => {
    covers("tool:paged.tool.pencil", "setting:paged.tool.pencil.closeDistance");
    const stroke = async (end: [number, number]) => {
      const { fake, g } = harness({
        toolSettings: { [PENCIL_TOOL_ID]: { closeDistance: 6 } },
      });
      await g.tool(createPencilHandler).down(START);
      for (const p of LOOP_VIA) await g.move(p);
      await g.move(end).settle();
      const closing = shapes(fake).some((s) => s.dashed === true);
      const marker = shapes(fake).find((s) => s.kind === "handle");
      await g.up(end).settle();
      const insert = leaves(fake).find((m) => m.op === "insertPath");
      return {
        closing,
        marker: marker ? [marker.x, marker.y] : null,
        open: (insert?.args as { open: boolean } | undefined)?.open,
      };
    };
    // 5 px from the start (3, 4): the closing segment and the start shown
    // before the release, and the path closes.
    expect(await stroke([453, 154])).toEqual({
      closing: true,
      marker: START,
      open: false,
    });
    // 7 px away: nothing proposed, the path stays open.
    expect(await stroke([457, 150])).toEqual({
      closing: false,
      marker: null,
      open: true,
    });
  });
});

const FRAME = { kind: "textFrame", id: "caption" } as ElementId;
const RULE = { kind: "graphicLine", id: "rule" } as ElementId;

/** A page with a caption frame whose bottom is at y 346 and a rule at
 *  y 358, answered as the engine's hit test would. */
function measurePage(fake: ReturnType<typeof harness>["fake"]) {
  (fake.shell.client as Record<string, unknown>).send = async (r: {
    kind: string;
    payload: { docPoint?: [number, number] };
  }) => {
    if (r.kind !== "hitTest") return { kind: "error", payload: {} };
    const y = r.payload.docPoint?.[1] ?? 0;
    if (Math.abs(y - 346) < 1)
      return {
        kind: "hitResult",
        payload: {
          element: FRAME,
          frameBounds: { left: 72, top: 300, right: 300, bottom: 346 },
          itemTransform: null,
        },
      };
    if (Math.abs(y - 358) < 1)
      return {
        kind: "hitResult",
        payload: {
          element: RULE,
          frameBounds: { left: 72, top: 358, right: 300, bottom: 358 },
          itemTransform: null,
        },
      };
    return { kind: "hitResult", payload: { element: null } };
  };
}

describe("DL-09.34 — Measure: named edges, signed deltas beside the unsigned distance", () => {
  it("from Y 346 to Y 358 and back: the distance stays 12 pt, Down changes sign, both edges are named @level:gesture", async () => {
    covers("tool:paged.tool.measure");
    const measure = async (from: [number, number], to: [number, number]) => {
      const { fake, g } = harness();
      measurePage(fake);
      await g.tool(createMeasureHandler).drag({ from, to }).settle();
      // The two edges are named once the engine has answered.
      await new Promise((r) => setTimeout(r, 0));
      await g.settle();
      const labels = shapes(fake)
        .filter((s) => s.kind === "text")
        .map((s) => s.text);
      return {
        readouts: settingsOf(fake).get(MEASURE_TOOL_ID),
        labels,
        writes: fake.mutations().length,
      };
    };
    const down = await measure([200, 346], [200, 358]);
    expect(down.readouts).toEqual({
      from: "Text frame bottom",
      to: "Line top",
      across: 0,
      down: 12,
      distance: 12,
      angle: 90,
    });
    // Labelled on the page at both ends, beside the distance.
    expect(down.labels).toEqual(
      expect.arrayContaining(["Text frame bottom", "Line top"]),
    );
    expect(down.writes).toBe(0);

    const up = await measure([200, 358], [200, 346]);
    expect(up.readouts).toMatchObject({
      from: "Line top",
      to: "Text frame bottom",
      across: 0,
      down: -12,
      distance: 12,
      angle: -90,
    });
  });

  it("an edge is named only within reach of it; off any object it is the page", () => {
    const frame = {
      kind: "rectangle",
      bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    };
    expect(measureEdgeName(frame, [50, 2], 8)).toBe("Rectangle top");
    expect(measureEdgeName(frame, [97, 25], 8)).toBe("Rectangle right");
    expect(measureEdgeName(frame, [50, 25], 8)).toBe("Rectangle");
    expect(measureEdgeName(null, [50, 25], 8)).toBe("Page");
  });

  it("Escape clears the readouts with the measurement @level:gesture", async () => {
    const { fake, g } = harness();
    measurePage(fake);
    await g
      .tool(createMeasureHandler)
      .drag({ from: [200, 346], to: [200, 358] })
      .key("Escape")
      .settle();
    expect(settingsOf(fake).get(MEASURE_TOOL_ID)).toEqual({});
  });
});

// ── 09.33 Eyedropper ────────────────────────────────────────────────────

const EYEDROPPER = "paged.tool.eyedropper";
const BADGE = { kind: "rectangle", id: "badge" } as ElementId;
const FOLD = { kind: "rectangle", id: "fold" } as ElementId;
/** The red fold, as the page's pixels show it. */
const RED: [number, number, number] = [0xe9, 0x43, 0x2f];

/** A realm that decodes a page snapshot to one color (Node has no
 *  `createImageBitmap`): what the tool reads under the click. */
function paintedPage(rgb: [number, number, number]) {
  const g = globalThis as Record<string, unknown>;
  const before = {
    createImageBitmap: g.createImageBitmap,
    OffscreenCanvas: g.OffscreenCanvas,
  };
  g.createImageBitmap = async () => ({ width: 100, height: 100, close() {} });
  g.OffscreenCanvas = class {
    getContext() {
      return {
        drawImage() {},
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: Uint8ClampedArray.from(
            { length: w * h * 4 },
            (_, i) => [...rgb, 255][i % 4]!,
          ),
        }),
      };
    }
  };
  return () => Object.assign(g, before);
}

/** The Badge selected, the page painted red, the document's defaults a
 *  Paper fill and a 1 pt Black stroke. */
function eyedropperOnBadge(settings: ToolSettings) {
  const h = harness({
    selection: [BADGE],
    hitTest: () => FOLD,
    toolSettings: { [EYEDROPPER]: settings as Record<string, string> },
    snapshot: () => ({ pngBytes: [0], widthPx: 100, heightPx: 100 }),
  });
  const client = h.fake.shell.client as Record<string, unknown>;
  let swatches: { selfId: string; name: string }[] = [];
  client.collection = async (name: string) =>
    name === "pages"
      ? [{ selfId: "page-1", sizePt: [612, 792] }]
      : name === "swatches"
        ? swatches
        : [];
  client.documentMeta = async () => ({
    defaultFillColor: "Color/Paper",
    defaultStrokeColor: "Color/Black",
    defaultStrokeWeight: 1,
  });
  const mutate = client.mutate as (m: unknown) => Promise<unknown>;
  client.mutate = async (m: {
    op: string;
    args: { spec: { name: string } };
  }) => {
    if (m.op === "createSwatch")
      swatches = [{ selfId: "Color/sampled", name: m.args.spec.name }];
    return mutate(m);
  };
  client.elementProperties = async (id: ElementId) => ({
    id,
    kind: id.kind,
    entries:
      id === FOLD
        ? [
            ["frameFillColor", "colorRef", "Color/Red"],
            ["frameStrokeColor", "colorRef", "Color/None"],
            ["frameOpacity", "length", 60],
            ["frameDropShadowMode", "enum", "drop"],
            ["frameDropShadowDistance", "length", 4],
          ].map(([path, type, value]) => ({ path, value: { type, value } }))
        : [
            "frameFillColor",
            "frameStrokeColor",
            "frameOpacity",
            "frameDropShadowMode",
            "frameDropShadowDistance",
          ].map((path) => ({ path, value: { type: "length", value: 0 } })),
  });
  return h;
}

/** The paths each write of the last batch sets, by target. */
function batchPaths(fake: ReturnType<typeof harness>["fake"]) {
  const last = fake.mutations().at(-1) as {
    op: string;
    args: { ops: { op: string; args: { path?: string } }[] };
  };
  return last.args.ops.map((o) => o.args.path ?? o.op);
}

describe("DL-09.33 — Eyedropper: a pixel sample sets the chosen paint only; Object appearance shows what it copies and keeps what the target keeps", () => {
  it("Pixel color applied to the Badge's fill: the fill and the default fill change, the stroke, opacity and effects do not, the preview names the color @level:gesture", async () => {
    covers(
      "tool:paged.tool.eyedropper",
      "setting:paged.tool.eyedropper.applyTo",
    );
    const restore = paintedPage(RED);
    try {
      const { fake, g } = eyedropperOnBadge({ mode: "pixel" });
      await g.tool(createEyedropperHandler).click([50, 50]).settle();
      const writes = fake.mutations();
      expect(writes.map((m) => (m as { op: string }).op)).toEqual([
        "createSwatch",
        "batch",
      ]);
      expect(writes[1]).toEqual({
        op: "batch",
        args: {
          ops: [
            {
              op: "setDocumentDefaults",
              args: {
                fillColor: "Color/sampled",
                strokeColor: "Color/Black",
                strokeWeight: 1,
              },
            },
            {
              op: "setElementProperty",
              args: {
                elementId: BADGE,
                path: "frameFillColor",
                value: { type: "colorRef", value: "Color/sampled" },
              },
            },
          ],
        },
      } as never);
      expect(settingsOf(fake).get(EYEDROPPER).preview).toBe("#E9432F");

      // Apply to Stroke: the stroke and the default stroke, the fill kept.
      const stroke = eyedropperOnBadge({ mode: "pixel", applyTo: "stroke" });
      await stroke.g.tool(createEyedropperHandler).click([50, 50]).settle();
      expect(batchPaths(stroke.fake)).toEqual([
        "setDocumentDefaults",
        "frameStrokeColor",
      ]);
      const defaults = (
        stroke.fake.mutations().at(-1) as {
          args: { ops: { args: Record<string, unknown> }[] };
        }
      ).args.ops[0]!.args;
      expect(defaults).toEqual({
        fillColor: "Color/Paper",
        strokeColor: "Color/sampled",
        strokeWeight: 1,
      });
    } finally {
      restore();
    }
  });

  it("Object appearance: Alt+click reviews what the click would copy; Keep opacity and Keep effects leave them on the Badge @level:gesture", async () => {
    covers(
      "setting:paged.tool.eyedropper.opacity",
      "setting:paged.tool.eyedropper.effects",
    );
    const review = eyedropperOnBadge({ mode: "object" });
    await review.g
      .tool(createEyedropperHandler)
      .click([50, 50], { mods: ["alt"] })
      .settle();
    expect(review.fake.mutations()).toEqual([]);
    expect(settingsOf(review.fake).get(EYEDROPPER).preview).toBe(
      "Fill, Stroke, Opacity, Effects",
    );
    await review.g.tool(createEyedropperHandler).click([50, 50]).settle();
    expect(batchPaths(review.fake)).toEqual([
      "frameFillColor",
      "frameStrokeColor",
      "frameOpacity",
      "frameDropShadowMode",
      "frameDropShadowDistance",
    ]);

    const keep = eyedropperOnBadge({
      mode: "object",
      opacity: "keep",
      effects: "keep",
    });
    await keep.g.tool(createEyedropperHandler).click([50, 50]).settle();
    expect(batchPaths(keep.fake)).toEqual([
      "frameFillColor",
      "frameStrokeColor",
    ]);
    expect(settingsOf(keep.fake).get(EYEDROPPER).preview).toBe("Fill, Stroke");
  });

  it("the bar shows Sample size and Apply to for a pixel, Opacity and Effects for Object appearance, the preview always", () => {
    const spec = BUILT_IN_TOOLS.find((t) => t.id === EYEDROPPER)!.options!;
    const keys = (values: ToolSettings) =>
      shownToolOptions(spec, values).map((f) => f.key);
    expect(keys({ ...TOOL_OPTION_DEFAULTS[EYEDROPPER] })).toEqual([
      "mode",
      "sampleSize",
      "applyTo",
      "preview",
    ]);
    expect(
      keys({ ...TOOL_OPTION_DEFAULTS[EYEDROPPER], mode: "object" }),
    ).toEqual(["mode", "opacity", "effects", "preview"]);
  });
});
