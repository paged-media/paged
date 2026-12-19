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

// Direct Layout CB-2c (editor ADR 1255): the frame tools' shared options
// (09.29: the ratio a drag keeps, the fitting rule a new frame carries) and
// the frames and shapes family (10.03: the Polygon and Polygon Frame tools
// read one set; the next drag is named), over the fake editor and the
// gesture DSL. What the engine makes of them is apps/canvas/test/tools/
// dl-frames-and-type.dom.test.tsx; the bar that sets them,
// apps/canvas/test/control-bar/frame-and-type-tools.dom.test.tsx.

import { describe, expect, it } from "bun:test";

import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import { createEllipseHandler } from "../src/handlers/ellipse-tool";
import {
  FRAME_OPTION_FIELDS,
  FRAME_SETTINGS_ID,
} from "../src/handlers/frame-options";
import { nextDragOf, nextDragWords } from "../src/handlers/next-drag";
import {
  createPolygonHandler,
  polygonOptionsOf,
} from "../src/handlers/polygon-tool";
import { createRectangleHandler } from "../src/handlers/rectangle-tool";
import { TOOL_OPTION_DEFAULTS } from "../src/tool-option-defaults";
import { harness, leaves, rb } from "./support";

const FRAME = FRAME_SETTINGS_ID;
const POLYGON = "paged.tool.polygon";

type Leaf = {
  op: string;
  args: {
    bounds?: number[];
    anchors?: { anchor: number[] }[];
    path?: string;
    elementId?: { kind: string; id: string };
    value?: { type: string; value: unknown };
  };
};
const leafList = (fake: Parameters<typeof leaves>[0]) =>
  leaves(fake) as unknown as Leaf[];

/** The box a polygon's anchors span, `[top, left, bottom, right]`. */
function anchorBox(fake: Parameters<typeof leaves>[0]): number[] {
  const anchors = leafList(fake).find((m) => m.op === "insertPath")!.args
    .anchors!;
  const xs = anchors.map((a) => a.anchor[0]!);
  const ys = anchors.map((a) => a.anchor[1]!);
  return rb([
    Math.min(...ys),
    Math.min(...xs),
    Math.max(...ys),
    Math.max(...xs),
  ]);
}

describe("Frame tools: the ratio a drag keeps (Direct Layout 09.29)", () => {
  it("4∶3: a drag 200 pt across and 40 pt down makes a 200 × 150 frame with each of the three frame tools @level:gesture", async () => {
    covers(
      "tool:paged.tool.rectangleFrame",
      "tool:paged.tool.ellipseFrame",
      "tool:paged.tool.polygonFrame",
      "setting:paged.tool.frame.ratio",
    );
    const drag = { from: [100, 100], to: [300, 140] } as const;
    const settings = { [FRAME]: { ratio: "4:3" } };

    const rect = harness({ toolSettings: settings });
    await rect.g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag(drag)
      .settle();
    expect(rb(leafList(rect.fake)[0]!.args.bounds!)).toEqual([
      100, 100, 250, 300,
    ]);

    const oval = harness({ toolSettings: settings });
    await oval.g
      .tool(() => createEllipseHandler({ frame: true }))
      .drag(drag)
      .settle();
    const insertOval = leafList(oval.fake).find((m) => m.op === "insertOval")!;
    expect(rb(insertOval.args.bounds!)).toEqual([100, 100, 250, 300]);

    // A square-sided polygon inscribed in the 200 × 150 box: its anchors
    // span its width and reach its top.
    const poly = harness({
      toolSettings: { ...settings, [POLYGON]: { sides: 4 } },
    });
    await poly.g
      .tool(() => createPolygonHandler({ frame: true }))
      .drag(drag)
      .settle();
    expect(anchorBox(poly.fake)).toEqual([100, 100, 250, 300]);
  });

  it("the ratio is the frames': the Rectangle shape tool draws the drag as it is; Free leaves the frame free @level:gesture", async () => {
    const shape = harness({ toolSettings: { [FRAME]: { ratio: "4:3" } } });
    await shape.g
      .tool(() => createRectangleHandler())
      .drag({ from: [100, 100], to: [300, 140] })
      .settle();
    expect(
      leafList(shape.fake).find((m) => m.op === "insertFrame")!.args.bounds,
    ).toEqual([100, 100, 140, 300]);

    const free = harness({ toolSettings: { [FRAME]: { ratio: "free" } } });
    await free.g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [100, 100], to: [300, 140] })
      .settle();
    expect(free.fake.mutations()).toEqual([
      {
        op: "insertFrame",
        args: { pageId: "page-1", bounds: [100, 100, 140, 300] },
      },
    ]);
  });
});

describe("Frame tools: the fitting rule a new frame carries (Direct Layout 09.29)", () => {
  it("Fill and crop on the Rectangle Frame tool: the frame and its frameFittingType in one batch, and no picture loaded @level:gesture", async () => {
    covers(
      "tool:paged.tool.rectangleFrame",
      "setting:paged.tool.frame.fitting",
    );
    const { fake, g } = harness({
      toolSettings: { [FRAME]: { fitting: "FillProportionally" } },
    });
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    expect(fake.mutations()).toHaveLength(1);
    expect(fake.mutations()[0]).toEqual({
      op: "batch",
      args: {
        ops: [
          {
            op: "insertFrame",
            args: { pageId: "page-1", bounds: [72, 72, 144, 216] },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: { kind: "rectangle", id: "$created" },
              path: "frameFittingType",
              value: { type: "text", value: "FillProportionally" },
            },
          },
        ],
      },
    } as Mutation);
    // A rule for a later placement: nothing is placed now.
    expect(
      leafList(fake).some((m) =>
        ["placeImage", "replaceImageBytes"].includes(m.op),
      ),
    ).toBe(false);
  });

  it("a gridified frame drag gives every cell the rule, in the one batch @level:gesture", async () => {
    const { fake, g } = harness({
      toolSettings: { [FRAME]: { fitting: "Proportionally" } },
    });
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({
        from: [72, 72],
        to: [372, 272],
        steps: 4,
        keys: [{ at: 2, key: "ArrowRight" }],
      })
      .settle();
    expect(fake.mutations()).toHaveLength(1);
    expect(leafList(fake).map((m) => m.op)).toEqual([
      "insertFrame",
      "setElementProperty",
      "insertFrame",
      "setElementProperty",
    ]);
    expect(
      leafList(fake)
        .filter((m) => m.op === "setElementProperty")
        .map((m) => m.args.value?.value),
    ).toEqual(["Proportionally", "Proportionally"]);
  });

  it("None (the default) writes no rule; the Ellipse and Polygon Frame tools write the rule on their oval and polygon, in the insert's batch @level:gesture", async () => {
    expect(TOOL_OPTION_DEFAULTS[FRAME]).toEqual({
      ratio: "free",
      fitting: "None",
    });
    const none = harness({});
    await none.g
      .tool(() => createEllipseHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    expect(leafList(none.fake).map((m) => m.op)).toEqual(["insertOval"]);

    const fill = { [FRAME]: { fitting: "FillProportionally" } };
    const oval = harness({ toolSettings: fill });
    await oval.g
      .tool(() => createEllipseHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    expect(oval.fake.mutations()).toHaveLength(1);
    expect(leafList(oval.fake).map((m) => m.op)).toEqual([
      "insertOval",
      "setElementProperty",
    ]);
    expect(leafList(oval.fake)[1]!.args).toEqual({
      elementId: { kind: "oval", id: "$created" },
      path: "frameFittingType",
      value: { type: "text", value: "FillProportionally" },
    });

    const poly = harness({ toolSettings: fill });
    await poly.g
      .tool(() => createPolygonHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    expect(poly.fake.mutations()).toHaveLength(1);
    const fitting = leafList(poly.fake).filter(
      (m) => m.args.path === "frameFittingType",
    );
    expect(fitting.map((m) => m.args.elementId)).toEqual([
      { kind: "polygon", id: "$created" },
    ]);
    expect(leafList(poly.fake)[0]!.op).toBe("insertPath");

    // A shape is no frame: the Ellipse tool writes no rule.
    const shape = harness({ toolSettings: fill });
    await shape.g
      .tool(() => createEllipseHandler())
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    expect(
      leafList(shape.fake).some((m) => m.args.path === "frameFittingType"),
    ).toBe(false);
  });

  it("the options name every fitting the engine fits a picture by, and the ratios", () => {
    const [ratio, fitting] = FRAME_OPTION_FIELDS;
    expect(
      ratio!.kind === "select" && ratio!.options.map((o) => o.value),
    ).toEqual(["free", "1:1", "4:3", "3:2", "16:9", "3:4", "2:3"]);
    expect(
      fitting!.kind === "select" && fitting!.options.map((o) => o.value),
    ).toEqual([
      "None",
      "FillProportionally",
      "Proportionally",
      "ContentToFrame",
      "CenterContent",
    ]);
    // The brief's words for the two the bar shows first.
    expect(
      ratio!.kind === "select" && ratio!.options.map((o) => o.label)[2],
    ).toBe("4∶3");
    expect(
      fitting!.kind === "select" &&
        fitting!.options.find((o) => o.value === "FillProportionally")!.label,
    ).toBe("Fill and crop");
  });
});

describe("Frames and shapes: one polygon set, the next drag named (Direct Layout 10.03)", () => {
  it("six sides set once: the Polygon Frame and the Polygon both commit six sides; the frame writes no paint, the polygon writes the graphic default @level:gesture", async () => {
    covers(
      "tool:paged.tool.polygonFrame",
      "tool:paged.tool.polygon",
      "setting:paged.tool.polygon.sides",
    );
    // Both tools' bars show the one `paged.tool.polygon` set.
    const specOf = (id: string) =>
      BUILT_IN_TOOLS.find((t) => t.id === id)!.options!;
    expect(specOf("paged.tool.polygonFrame").toolId).toBe(POLYGON);
    expect(specOf("paged.tool.polygon").toolId).toBe(POLYGON);
    expect(specOf("paged.tool.polygonFrame").fields).toBe(
      specOf("paged.tool.polygon").fields,
    );

    const settings = { [POLYGON]: { sides: 6, star: false } };
    const sidesOf = (fake: Parameters<typeof leaves>[0]) =>
      leafList(fake)
        .filter((m) => m.args.path === "frameShapeSides")
        .map((m) => m.args.value?.value);
    const painted = (fake: Parameters<typeof leaves>[0]) =>
      leafList(fake).some((m) => m.args.path === "frameStrokeColor");

    const frame = harness({ toolSettings: settings });
    await frame.g
      .tool(() => createPolygonHandler({ frame: true }))
      .drag({ from: [100, 100], to: [300, 300] })
      .settle();
    const shape = harness({ toolSettings: settings });
    await shape.g
      .tool(() => createPolygonHandler())
      .drag({ from: [100, 100], to: [300, 300] })
      .settle();
    expect(sidesOf(frame.fake)).toEqual([6]);
    expect(sidesOf(shape.fake)).toEqual([6]);
    expect(painted(frame.fake)).toBe(false);
    expect(painted(shape.fake)).toBe(true);
  });

  it("the next drag, named from the tool in hand and the shared set", () => {
    const at = (values: Record<string, unknown>) => ({
      getValue: (ns: string, key: string) =>
        ns === POLYGON ? (values[key] as never) : undefined,
    });
    const words = (id: string, values: Record<string, unknown> = {}) => {
      const next = nextDragOf(id, polygonOptionsOf(at(values)));
      return next ? nextDragWords(next) : null;
    };
    expect(words("paged.tool.rectangleFrame")).toBe("Empty rectangular frame");
    expect(words("paged.tool.ellipseFrame")).toBe("Empty elliptical frame");
    expect(words("paged.tool.polygonFrame", { sides: 6 })).toBe(
      "Empty 6-sided frame",
    );
    expect(words("paged.tool.polygon", { sides: 6 })).toBe(
      "Painted 6-sided polygon",
    );
    expect(
      words("paged.tool.polygonFrame", { sides: 5, star: true, starInset: 50 }),
    ).toBe("Empty 5-point star frame");
    expect(words("paged.tool.rectangle")).toBe("Painted rectangle");
    expect(words("paged.tool.ellipse")).toBe("Painted ellipse");
    // Nothing set: InDesign's hexagon.
    expect(nextDragOf("paged.tool.polygon", polygonOptionsOf(at({})))).toEqual({
      kind: "shape",
      geometry: "polygon",
      sides: 6,
    });
    expect(words("paged.tool.select")).toBeNull();
  });
});
