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

// PAGE SPACE vs THE STORED MATRIX, on both engines (`../../src/page-origin.ts`).
//
// Every case runs twice, against a fake engine answering the way the
// PUBLISHED engine does (`itemTransform` in spread space, no `pageOrigin`)
// and the way core's page-space fix does (paged-media/core#70: the page's
// origin folded into `itemTransform`, reported as `pageOrigin`). The
// documents sit on InDesign's facing spread, where NEITHER page starts at
// the spread's origin (verso (-612, -396), recto (0, -396)) — the case
// where the two answers differ. Each case asserts where the artwork ENDS
// UP (stored anchors through the stored transform), not which ops were
// sent.

import { beforeEach, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { type Affine, type AnchorTable } from "@paged-media/vector-geometry";

import {
  bindTraceRegions,
  pixelToPageAffine,
  traceFinishBatchFor,
  traceInsertBatchFor,
  tracePlanFor,
} from "../../src/commands/image-trace";
import { TRACE_DEFAULTS } from "../../src/trace-engine";
import {
  pageOriginOf,
  spreadTableOf,
  storedTransformOf,
} from "../../src/page-origin";
import { FakeEngine, RT, SHAPES, VERSO, outlineDelta } from "./fake-engine";

type Vec = [number, number];

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;
const square = (n: number, at: Vec = [0, 0]): Vec[] => [
  [at[0], at[1]],
  [at[0] + n, at[1]],
  [at[0] + n, at[1] + n],
  [at[0], at[1] + n],
];
const outlineOf = (t: AnchorTable): Vec[][] => {
  const starts = t.subpathStarts.length > 0 ? t.subpathStarts : [0];
  return starts.map((s, i) =>
    t.anchors
      .slice(s, starts[i + 1] ?? t.anchors.length)
      .map((a) => [a.anchor[0], a.anchor[1]] as Vec),
  );
};
const near = (got: readonly Vec[][], want: readonly Vec[][]) =>
  expect(
    outlineDelta(got, want),
    `got ${JSON.stringify(got)}\nwant ${JSON.stringify(want)}`,
  ).toBeLessThan(1e-6);
describe("page-origin helpers", () => {
  it("reads `pageOrigin` when the engine sends one, [0, 0] otherwise", () => {
    expect(pageOriginOf({ pageOrigin: [-612, -396] })).toEqual([-612, -396]);
    expect(pageOriginOf({})).toEqual([0, 0]);
    expect(pageOriginOf(null)).toEqual([0, 0]);
    expect(pageOriginOf({ pageOrigin: [1, Number.NaN] })).toEqual([0, 0]);
    expect(pageOriginOf({ pageOrigin: "x" })).toEqual([0, 0]);
  });

  it("stored = translate(pageOrigin) ∘ itemTransform; null stays null at the spread's origin", () => {
    expect(storedTransformOf([0, 1, -1, 0, 10, 20], [-612, -396])).toEqual([
      0, 1, -1, 0, -602, -376,
    ]);
    expect(storedTransformOf(null, [-612, -396])).toEqual([
      1, 0, 0, 1, -612, -396,
    ]);
    expect(storedTransformOf(null, [0, 0])).toBeNull();
    const m: Affine = [2, 0, 0, 2, 5, 5];
    expect(storedTransformOf(m, [0, 0])).toBe(m);
  });

  it("a page-space table moves into its spread by the origin, anchors and handles", () => {
    const t: AnchorTable = {
      anchors: [{ anchor: [1, 2], left: [0, 2], right: [2, 2] }],
      subpathStarts: [0],
    };
    expect(spreadTableOf(t, [0, 0])).toBe(t);
    expect(spreadTableOf(t, [-10, 5]).anchors[0]).toEqual({
      anchor: [-9, 7],
      left: [-10, 7],
      right: [-8, 7],
    });
  });
});

describe.each(SHAPES)("page space on the %s-space engine", (shape) => {
  let engine: FakeEngine;
  beforeEach(() => {
    engine = new FakeEngine(shape);
  });

  // ---------------------------------------------- framePath on a new path

  describe("a new path re-tabled by framePath lands on its page", () => {
    it("Image Trace: a holed region lands on the frame", async () => {
      engine.addPath("frame", VERSO, square(100), RT(5, 150, 150));
      const [g] = engine.elementGeometry([poly("frame")]);
      const result = {
        width: 100,
        height: 100,
        clusters: 1,
        truncated: 0,
        speckles: 0,
        regions: [
          {
            color: [200, 10, 10] as [number, number, number],
            pixels: 2000,
            contours: [square(80, [10, 10]), square(20, [40, 40])].map((c) => ({
              area: 1,
              anchors: c.map((p) => ({ anchor: p, left: p, right: p })),
            })),
          },
        ],
      };
      const common = {
        source: poly("frame"),
        sourceUri: "spec.png",
        result,
        scale: 1,
        sourcePixels: [100, 100] as [number, number],
        options: TRACE_DEFAULTS,
      };
      const plan = tracePlanFor({
        ...common,
        pageId: g!.pageId!,
        pageOrigin: pageOriginOf(g),
        pixelToPage: pixelToPageAffine(
          g!.bounds,
          (g!.itemTransform ?? null) as Affine | null,
          100,
          100,
        )!,
      });
      // Where it belongs: the same trace through the STORED transform.
      const truth = tracePlanFor({
        ...common,
        pageId: g!.pageId!,
        pixelToPage: pixelToPageAffine(
          g!.bounds,
          engine.storedTransform("frame"),
          100,
          100,
        )!,
      });
      const inserted = engine.mutate(traceInsertBatchFor(plan));
      expect(inserted.applied).toBe(true);
      const bindings = bindTraceRegions(plan, inserted.minted)!;
      const finish = engine.mutate(
        traceFinishBatchFor({
          plan,
          bindings,
          record: {} as never,
          sourceEnvelope: null,
        }),
      );
      expect(finish.applied).toBe(true);
      near(
        engine.spreadOutline(String(bindings[0]!.keep.id)),
        outlineOf(truth.regions[0]!.table),
      );
    });
  });
});
