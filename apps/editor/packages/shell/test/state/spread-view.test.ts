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

// Facing pages side by side on the canvas (engine ADR 1011, amendment 2):
// which pages are seen as one spread, where the rulers count from, where a
// guide lands, and what the page decorations leave to the neighbour.

import { describe, expect, test } from "bun:test";

import {
  guideSpan,
  layoutPageRects,
  pageNeighbours,
  spreadOnCanvas,
  spreadRectOnCanvas,
} from "../../src/cockpit/canvas-frame/page-layout";
import {
  runsOf,
  snapToRuler,
  spreadZeros,
  type RulerFrame,
} from "../../src/cockpit/canvas-frame/ruler-frame";
import {
  rulerRunTicks,
  rulerStep,
} from "../../src/cockpit/canvas-frame/ruler-marks";
import {
  bleedCorners,
  captionPlace,
} from "../../src/overlays/page-decorations";
import { proofBox } from "../../src/overlays/proof-surface";
import { currentPageIndex } from "../../src/state/current-page";

const W = 595.276;
const H = 841.89;
/** Five A4 pages, facing: page 1 right of the spine, then 2–3, then 4–5. */
const ORIGINS: [number, number][] = [
  [W, 0],
  [0, H + 24],
  [W, H + 24],
  [0, 2 * (H + 24)],
  [W, 2 * (H + 24)],
];
const facing = layoutPageRects(
  ORIGINS.map(() => [W, H] as const),
  ORIGINS,
);

describe("the pages seen as one spread", () => {
  test("touch side by side; a page alone is its own", () => {
    expect(spreadOnCanvas(facing, 0)).toEqual([0]);
    expect(spreadOnCanvas(facing, 1)).toEqual([1, 2]);
    expect(spreadOnCanvas(facing, 2)).toEqual([1, 2]);
    expect(spreadOnCanvas(facing, 9)).toEqual([]);
    const r = spreadRectOnCanvas(facing, 2)!;
    expect([r.x, r.y, r.h]).toEqual([0, H + 24, H]);
    expect(r.w).toBeCloseTo(2 * W, 6);
    expect(pageNeighbours(facing, 1)).toEqual({ left: false, right: true });
    expect(pageNeighbours(facing, 2)).toEqual({ left: true, right: false });
    expect(pageNeighbours(facing, 0)).toEqual({ left: false, right: false });
  });

  test("a page somebody put elsewhere stands alone, a stack has no spreads", () => {
    const moved = facing.map((r, i) => (i === 2 ? { ...r, x: 2000 } : r));
    expect(spreadOnCanvas(moved, 1)).toEqual([1]);
    expect(spreadOnCanvas(moved, 2)).toEqual([2]);
    const stack = layoutPageRects(ORIGINS.map(() => [W, H] as const));
    expect(spreadOnCanvas(stack, 1)).toEqual([1]);
  });

  test("a spread seen whole has its left page as the current one", () => {
    const r = spreadRectOnCanvas(facing, 1)!;
    const scale = 0.61;
    for (const off of [0, 1e-9, -1e-9, 0.002]) {
      const camera = {
        scale,
        tx: 500 - (r.x + r.w / 2 + off) * scale,
        ty: 400 - (r.y + r.h / 2) * scale,
      };
      expect(currentPageIndex(facing, camera, [1000, 800])).toBe(1);
    }
  });
});

const MM = 72 / 25.4;
const frameAt = (current: number, view: [number, number]): RulerFrame => ({
  unitName: "mm",
  unit: "mm",
  ptPerUnit: MM,
  ...spreadZeros(facing, current, view),
});

describe("what the rulers count from", () => {
  test("the viewed spread across, every spread in view down", () => {
    const top = H + 24;
    // The end of page 1 and the whole of 2–3 in view, 3 the current page.
    const f = frameAt(2, [H - 50, top + H]);
    expect(f.x).toBe(0);
    expect(f.y).toEqual([
      { zero: 0, from: -Infinity, to: top },
      { zero: top, from: top, to: Infinity },
    ]);
    // Page 1 alone counts across from its own left edge, the spine.
    expect(frameAt(0, [0, H]).x).toBe(W);
    // No document: the canvas's own origin.
    expect(spreadZeros([], 0, [0, 100])).toEqual({
      x: 0,
      y: [{ zero: 0, from: -Infinity, to: Infinity }],
    });
  });

  test("spreads somebody put beside each other: the viewed one's zero holds", () => {
    const beside = [
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 300, y: 40, w: 100, h: 100 },
    ];
    expect(spreadZeros(beside, 1, [0, 200]).y.map((z) => z.zero)).toEqual([40]);
    expect(spreadZeros(beside, 0, [0, 200]).y.map((z) => z.zero)).toEqual([0]);
  });

  test("the runs of the vertical ruler meet where the next spread begins", () => {
    const top = H + 24;
    const f = frameAt(1, [0, 2 * H]);
    const camera = { scale: 0.5, tx: 0, ty: 0 };
    const { y } = runsOf(f, camera, [800, H]);
    expect(y.map((r) => r.zero)).toEqual([0, top / 2]);
    expect(y[0]!.to).toBe(y[1]!.from);
  });
});

describe("a guide dropped on the canvas", () => {
  const view: [number, number] = [1200, 900];
  const camera = { scale: 0.61, tx: 40, ty: -(H + 24) * 0.61 + 40 };
  const f = frameAt(1, [H, 2 * H]);

  test("lands on a whole number of the ruler's unit, counted as it counts", () => {
    const x = snapToRuler(f, camera, view, "x", W + 101);
    expect((x / MM) % 1).toBeCloseTo(0, 6);
    expect(Math.abs(x - W - 101)).toBeLessThanOrEqual(MM / 2 + 1e-9);
    // Down the second spread: whole millimetres from ITS top.
    const y = snapToRuler(f, camera, view, "y", H + 24 + 100);
    expect(((y - H - 24) / MM) % 1).toBeCloseTo(0, 6);
  });

  test("goes where the pointer is while a context counts in its own unit", () => {
    const ws = { ...f, unit: null };
    expect(snapToRuler(ws, camera, view, "x", 100.3)).toBe(100.3);
  });
});

describe("the decorations of a page with a neighbour", () => {
  test("zoomed out, a caption keeps to the spread's outside", () => {
    expect(captionPlace(facing, 1, 1)).toBe("below");
    expect(captionPlace(facing, 1, 0.2)).toBe("side");
    expect(captionPlace(facing, 2, 0.2)).toBe("right");
    // The middle page of three has no side of its own.
    const three = [0, 1, 2].map((i) => ({ x: i * 100, y: 0, w: 100, h: 100 }));
    const below = { x: 0, y: 110, w: 300, h: 100 };
    expect(
      [0, 1, 2].map((i) => captionPlace([...three, below], i, 0.2)),
    ).toEqual(["side", null, "right"]);
  });

  const bleed = {
    selfId: "p",
    bleedTopPt: 9,
    bleedLeftPt: 9,
    bleedBottomPt: 9,
    bleedRightPt: 9,
  };

  test("nothing bleeds into the spine", () => {
    const r = facing[2]!;
    expect(proofBox(r, bleed, true, pageNeighbours(facing, 2))).toEqual({
      x: r.x,
      y: r.y - 9,
      w: r.w + 9,
      h: r.h + 18,
    });
  });

  test("the bleed's corners go around the spread, and need a bleed", () => {
    const two = [
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 100, y: 0, w: 100, h: 100 },
    ];
    const d = bleedCorners(two, [bleed, bleed], 1);
    expect(d.split("M ").length - 1).toBe(4);
    expect(d).toContain("M -9 5 V -9 h 14");
    expect(d).toContain("H 209 v 14");
    expect(bleedCorners(two, [undefined, undefined], 1)).toBe("");
  });
});

describe("the steps of a ruler in millimetres", () => {
  test("count in quarters of a hundred, as the design draws them", () => {
    const steps = [60, 30, 12, 6, 2.3, 1.2, 0.6, 0.25].map((scale) =>
      rulerStep(scale, 0, 420, "mm"),
    );
    expect(steps).toEqual([1, 2, 5, 10, 25, 50, 100, 250]);
    // Every five millimetres a tick between two labels.
    const run = { zero: 0, from: 0, to: 2.3 * 50 };
    expect(rulerRunTicks(2.3, [run], false, "mm")).toEqual(
      [5, 10, 15, 20, 30, 35, 40, 45].map((mm) => expect.closeTo(mm * 2.3, 6)),
    );
  });
});

describe("a guide's stretch on the canvas (engine ADR 1011, amendment 3)", () => {
  const rects = new Map(facing.map((r, i) => [`p${i + 1}`, r] as const));

  test("a page guide is drawn across its page only", () => {
    expect(guideSpan(rects, "p3", "vertical")).toEqual({
      from: H + 24,
      to: 2 * H + 24,
    });
    expect(guideSpan(rects, "p3", "horizontal")).toEqual({
      from: W,
      to: 2 * W,
    });
  });

  test("a guide of the spread across both pages and out onto the pasteboard", () => {
    // Pages 2 and 3 meet at the spine: a horizontal guide of their spread
    // runs a page's width out beyond each, whichever page it is measured from.
    const across = { from: -W, to: 3 * W };
    expect(guideSpan(rects, "p2", "horizontal", true)).toEqual(across);
    expect(guideSpan(rects, "p3", "horizontal", true)).toEqual(across);
    // A vertical one runs half the gap between spreads above and below.
    expect(guideSpan(rects, "p2", "vertical", true)).toEqual({
      from: H + 12,
      to: 2 * H + 36,
    });
    // A page alone in its spread: the page and the pasteboard beside it.
    expect(guideSpan(rects, "p1", "horizontal", true)).toEqual({
      from: 0,
      to: 3 * W,
    });
    expect(guideSpan(rects, "nope", "horizontal", true)).toBeNull();
  });
});
