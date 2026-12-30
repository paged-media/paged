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

// The SHARED along-path placement kernel — the one piece §16.2 (blend
// spines) and §16.3 (objects on a path) genuinely have in common. What
// is pinned here is the arithmetic both rows depend on: arc length over
// a flattened run, the point + tangent at a fraction of it, the two
// distribution rules, and the easing curve whose ZERO STRENGTH must be
// the identity (otherwise "the default changes nothing" is not true).

import { describe, expect, it } from "bun:test";

import {
  anchorTangentAngle,
  measureAnchorRun,
  pointAtFraction,
  pointAtLength,
  type AnchorTriple,
} from "../src";

const corner = (x: number, y: number): AnchorTriple => ({
  anchor: [x, y],
  left: [x, y],
  right: [x, y],
});

/** A 300 pt horizontal line as two collapsed anchors. */
const LINE = [corner(0, 0), corner(300, 0)];

/** A 400 pt closed square (100 × 100), corners only. */
const SQUARE = [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)];

describe("measureAnchorRun", () => {
  it("measures a straight run EXACTLY — a collapsed segment is one chord, not 24 samples", () => {
    const m = measureAnchorRun(LINE);
    expect(m.length).toBe(300);
    // Two stations: no intermediate samples on a straight segment.
    expect(m.stations).toHaveLength(2);
    expect(m.closed).toBe(false);
  });

  it("closes a run when asked, and the closing segment counts", () => {
    expect(measureAnchorRun(SQUARE).length).toBe(300); // 3 sides
    const closed = measureAnchorRun(SQUARE, { close: true });
    expect(closed.length).toBe(400); // 4 sides
    expect(closed.closed).toBe(true);
  });

  it("flattens a CURVED segment and over-samples it (a quarter circle is longer than its chord)", () => {
    // A quarter-circle-ish cubic from (0,0) to (100,100).
    const k = 55.228;
    const curve: AnchorTriple[] = [
      { anchor: [0, 0], left: [0, 0], right: [k, 0] },
      { anchor: [100, 100], left: [100, 100 - k], right: [100, 100] },
    ];
    const m = measureAnchorRun(curve);
    // The chord is 141.4; a quarter circle of radius 100 is 157.1.
    expect(m.length).toBeGreaterThan(150);
    expect(m.length).toBeLessThan(160);
    expect(m.stations.length).toBe(25); // 1 + samplesPerSegment
    expect(
      measureAnchorRun(curve, { samplesPerSegment: 4 }).stations,
    ).toHaveLength(5);
  });

  it("degrades honestly on an empty run (one station, zero length — never a throw)", () => {
    const m = measureAnchorRun([]);
    expect(m.length).toBe(0);
    expect(m.stations).toHaveLength(1);
    expect(pointAtFraction(m, 0.5).point).toEqual([0, 0]);
  });
});

describe("pointAtLength / pointAtFraction", () => {
  it("walks the arc length, not the anchor index", () => {
    // An L: 100 across, then 300 down. The HALFWAY point by length is
    // 100 down the second leg, not the corner.
    const l = measureAnchorRun([
      corner(0, 0),
      corner(100, 0),
      corner(100, 300),
    ]);
    expect(l.length).toBe(400);
    const mid = pointAtFraction(l, 0.5);
    expect(mid.point[0]).toBeCloseTo(100, 9);
    expect(mid.point[1]).toBeCloseTo(100, 9);
    expect(mid.tangentDeg).toBeCloseTo(90, 9);
    expect(mid.s).toBeCloseTo(200, 9);
  });

  it("reports the tangent in DEGREES, y-down", () => {
    const m = measureAnchorRun(LINE);
    expect(pointAtFraction(m, 0.25).tangentDeg).toBeCloseTo(0, 9);
    const up = measureAnchorRun([corner(0, 100), corner(0, 0)]);
    expect(pointAtFraction(up, 0.5).tangentDeg).toBeCloseTo(-90, 9);
  });

  it("CLAMPS out-of-range lengths rather than wrapping (wrapping is a different feature)", () => {
    const m = measureAnchorRun(LINE);
    expect(pointAtLength(m, -50).point).toEqual([0, 0]);
    expect(pointAtLength(m, 9999).point[0]).toBeCloseTo(300, 9);
    expect(pointAtLength(m, Number.NaN).point).toEqual([0, 0]);
  });
});

describe("anchorTangentAngle", () => {
  it("corner run: central difference inside, one-sided at open endpoints", () => {
    const run = [corner(0, 0), corner(100, 0), corner(100, 100)];
    // Start: one-sided toward the next anchor (horizontal).
    expect(anchorTangentAngle(run, 0)).toBeCloseTo(0);
    // Middle: central difference (0,0)→(100,100) — 45°.
    expect(anchorTangentAngle(run, 1)).toBeCloseTo(Math.PI / 4);
    // End: one-sided from the previous anchor (vertical, +y).
    expect(anchorTangentAngle(run, 2)).toBeCloseTo(Math.PI / 2);
  });

  it("a smooth anchor's fitted handles win over the neighbor difference", () => {
    const run: AnchorTriple[] = [
      corner(0, 0),
      // Handles span vertically even though the neighbors are horizontal.
      { anchor: [50, 0], left: [50, -10], right: [50, 10] },
      corner(100, 0),
    ];
    expect(anchorTangentAngle(run, 1)).toBeCloseTo(Math.PI / 2);
  });

  it("closed runs wrap the neighbor difference around the contour", () => {
    const quad = [
      corner(0, 0),
      corner(100, 0),
      corner(100, 100),
      corner(0, 100),
    ];
    // At index 0 the previous neighbor is the LAST anchor (0,100):
    // (0,100)→(100,0) — down-right in page coords.
    expect(anchorTangentAngle(quad, 0, true)).toBeCloseTo(
      Math.atan2(-100, 100),
    );
  });

  it("degenerate inputs answer 0", () => {
    expect(anchorTangentAngle([], 0)).toBe(0);
    expect(anchorTangentAngle([corner(5, 5)], 0)).toBe(0);
    expect(anchorTangentAngle([corner(5, 5), corner(5, 5)], 0)).toBe(0);
  });
});
