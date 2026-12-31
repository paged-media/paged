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

// ORACLE — Illustrator's PERSPECTIVE GRID against the engine's (engine
// ADR 1554).
//
// The recording (`tooling/oracle/illustrator/probes/perspective-grid.jsx`) draws
// four rectangles and an ellipse on each plane of Illustrator's default
// two-point grid: with the grid shown and a plane active,
// `pathItems.rectangle(top, left, width, height)` takes its arguments as
// that PLANE's coordinates and comes back projected. What is asserted:
//
//   1. THE TWO-POINT STRUCTURE: the walls' ground lines run to vanishing
//      points on ONE horizontal horizon, and the floor's two vanishing
//      points ARE those two.
//   2. THE SAME PLANES: on a grid with those vanishing points,
//      `drawOnPerspective` from one corner of every recorded rectangle to
//      the opposite one finds the other two to 0.1 pt.
//
// CONVENTION (recorded, not a defect): Illustrator maps an ellipse's control
// points and keeps its FOUR anchors; the engine divides a curve until the
// projective error is under its tolerance, so a strongly foreshortened
// ellipse gets more anchors and stays on the true conic. It passes through
// every one of Illustrator's four.
//
// `PageItem.bringInPerspective` answers PARM for every plane and position in
// Illustrator 30.1, so the attach-by-drag verb has no scriptable oracle;
// drawing on the plane exercises the same plane map.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { HeadlessHost } from "@paged-media/plugin-sdk";

import type { ArgsOf } from "../../src/commands/drawing";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { onEngine, openOracleHost, pathsOf } from "./engine";
import { loadOracle } from "./oracle";

interface Params {
  plane: "left" | "right" | "floor";
  shape: "rectangle" | "ellipse";
}
type P = [number, number];

const FIXTURE = loadOracle<Params>("perspective-grid");
const PLANES = ["right", "left", "floor"] as const;

const anchorsOf = (plane: Params["plane"], shape: Params["shape"]): P[][] =>
  FIXTURE.cases
    .filter((c) => c.parameters.plane === plane && c.parameters.shape === shape)
    .map((c) =>
      c.measured.paths[0]!.anchors.map((a) => [a.anchor[0], a.anchor[1]] as P),
    );

const near = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Where the lines `a`–`b` and `c`–`d` cross. */
function crossing([a, b]: [P, P], [c, d]: [P, P]): P {
  const u: P = [b[0] - a[0], b[1] - a[1]];
  const v: P = [d[0] - c[0], d[1] - c[1]];
  const t =
    ((c[0] - a[0]) * v[1] - (c[1] - a[1]) * v[0]) / (u[0] * v[1] - u[1] * v[0]);
  return [a[0] + u[0] * t, a[1] + u[1] * t];
}

/** Where a side of the plane's rectangles vanishes: the side from the first
 *  corner to the last, or (`up`) to the second. The largest rectangle shows it
 *  best. */
function vanishing(plane: Params["plane"], up = false): P {
  const [a, b, c, d] = anchorsOf(plane, "rectangle").sort(
    (p, q) => near(q[0]!, q[2]!) - near(p[0]!, p[2]!),
  )[0] as [P, P, P, P];
  return up ? crossing([a, b], [d, c]) : crossing([a, d], [b, c]);
}

describe("oracle — the perspective grid (Illustrator 30.1) [plugin-draw.distortion-tools]", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openOracleHost();
  });
  afterAll(() => h?.dispose());
  const page = F1_MULTI_SHAPE.pageId;
  const right = vanishing("right");
  const left = vanishing("left");

  /** The outline of `shape` drawn on `plane` from `from` to `to`. */
  const drawn = (plane: Params["plane"], shape: Params["shape"], f: P, t: P) =>
    onEngine(h, [], async ({ apply }) => {
      const set = (change: Omit<ArgsOf<"setPerspectiveGrid">, "page">) =>
        h.host.document.mutate({
          op: "setPerspectiveGrid",
          args: { page, ...change },
        });
      await set({ kind: 2 });
      await set({ handle: "horizon", to: [0, (right[1] + left[1]) / 2] });
      await set({ handle: "vpLeft", to: left[0] < right[0] ? left : right });
      await set({ handle: "vpRight", to: left[0] < right[0] ? right : left });
      const args = { page, plane, shape, from: f, to: t };
      const made = await apply({ op: "drawOnPerspective", args });
      if (!made.applied || !made.createdId) throw new Error("not drawn");
      const [path] = await pathsOf(h, made.createdId);
      return path!.anchors.map((a) => [a.anchor[0], a.anchor[1]] as P);
    });

  it("records Illustrator, 15 cases: four rectangles and an ellipse per plane", () => {
    expect(FIXTURE.produced_by.app).toContain("Illustrator");
    expect(FIXTURE.cases).toHaveLength(15);
  });

  it("two-point structure: verticals stay vertical, both ground lines vanish on ONE horizontal horizon, the floor vanishes at those two points", () => {
    for (const plane of ["right", "left"] as const)
      for (const [a, b, c, d] of anchorsOf(plane, "rectangle")) {
        expect(Math.abs(a![0] - b![0])).toBeLessThan(1e-3);
        expect(Math.abs(c![0] - d![0])).toBeLessThan(1e-3);
      }
    expect(Math.abs(right[1] - left[1])).toBeLessThan(0.5);
    const pair = [vanishing("floor"), vanishing("floor", true)];
    for (const wall of [right, left])
      expect(Math.min(...pair.map((p) => near(p, wall)))).toBeLessThan(0.5);
  });

  for (const plane of PLANES)
    it(`${plane} plane: a rectangle between two of Illustrator's corners has its other two (0.1 pt)`, async () => {
      for (const corners of anchorsOf(plane, "rectangle")) {
        const ours = await drawn(plane, "rectangle", corners[0]!, corners[2]!);
        expect(ours).toHaveLength(4);
        for (const corner of corners)
          expect(Math.min(...ours.map((o) => near(o, corner)))).toBeLessThan(
            0.1,
          );
      }
    });

  it("CONVENTION — Illustrator keeps an ellipse's four anchors; the engine's lies on the true conic and passes through them", async () => {
    for (const plane of PLANES) {
      const [quadrants] = anchorsOf(plane, "ellipse");
      const [a, b, c, d] = quadrants as [P, P, P, P];
      // The corners of the box round it: its sides touch the quadrants.
      const along = vanishing(plane);
      const up = (p: P): P =>
        plane === "floor" ? vanishing(plane, true) : [p[0], p[1] + 1];
      const from = crossing([a, up(a)], [b, along]);
      const to = crossing([c, up(c)], [d, along]);
      const ours = await drawn(plane, "ellipse", from, to);
      expect(ours.length).toBeGreaterThanOrEqual(4);
      for (const q of quadrants!)
        expect(Math.min(...ours.map((o) => near(o, q)))).toBeLessThan(0.1);
    }
  });
});
