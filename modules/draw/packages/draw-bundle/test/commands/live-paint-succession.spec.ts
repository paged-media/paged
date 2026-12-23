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

// What becomes of painted regions and edges after an edit (draw ADR 378),
// over arrangements written by hand.

import type { AnchorTable } from "@paged-media/vector-geometry";
import { describe, expect, it } from "bun:test";

import { gapClosure } from "../../src/commands/live-paint-closure";
import {
  edgeSuccession,
  faceSuccession,
} from "../../src/commands/live-paint-succession";
import type { PageEdge, PageGap } from "../../src/handlers/planar-regions";

type P = [number, number];
const corner = (p: P) => ({ anchor: p, left: p, right: p });
const box = (x: number, y: number, w: number, h: number) =>
  (
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ] as P[]
  ).map(corner);
const face = (id: string, x: number, y: number, w: number, h: number) => ({
  id,
  anchors: box(x, y, w, h),
  subpathStarts: [0],
});
const shape = (x: number, y: number, w: number, h: number): AnchorTable => ({
  anchors: box(x, y, w, h),
  subpathStarts: [0],
  subpathOpen: [false],
});
const line = (...points: P[]): AnchorTable => ({
  anchors: points.map(corner),
  subpathStarts: [0],
  subpathOpen: [true],
});
const edge = (id: string, ...points: P[]): PageEdge => ({
  id,
  inputs: id.split("~")[0]!.split("-").map(Number),
  anchors: points.map(corner),
  closed: false,
  drawn: true,
  faceIds: [],
});
const none = new Set<string>();
const red = { face: "0#0", fill: "red" };

describe("faces after an edit", () => {
  it("a face alone under its paths is told by its id", () => {
    const out = faceSuccession({
      records: [red],
      before: new Map(),
      faces: [face("0#0", 500, 500, 10, 10)],
      opened: none,
    });
    expect(out).toEqual({ next: [red], waiting: [], lost: [], questions: [] });
  });

  it("renumbered faces keep their own paint", () => {
    const out = faceSuccession({
      records: [red, { face: "0#1", fill: "blue" }],
      before: new Map([
        ["0#0", shape(0, 0, 10, 10)],
        ["0#1", shape(50, 0, 10, 10)],
      ]),
      faces: [face("0#0", 50, 0, 10, 10), face("0#1", 0, 0, 10, 10)],
      opened: none,
    });
    expect(out.next).toEqual([
      { face: "0#1", fill: "red" },
      { face: "0#0", fill: "blue" },
    ]);
    expect(out.questions).toEqual([]);
  });

  const split = {
    records: [red],
    before: new Map([["0#0", shape(0, 0, 100, 20)]]),
    faces: [face("0#0", 0, 0, 45, 20), face("0#1", 55, 0, 45, 20)],
    opened: none,
  };
  it("a split face waits for an answer, and takes it", () => {
    const asked = faceSuccession(split);
    expect(asked.next).toEqual([]);
    expect(asked.waiting).toEqual([red]);
    expect(asked.questions).toMatchObject([
      { kind: "split", from: ["0#0"], to: ["0#0", "0#1"], paints: ["red"] },
    ]);
    const id = asked.questions[0]!.id;
    expect(faceSuccession({ ...split, answers: { [id]: "all" } }).next).toEqual(
      [red, { face: "0#1", fill: "red" }],
    );
    const empty = faceSuccession({ ...split, answers: { [id]: "none" } });
    expect([empty.next, empty.lost, empty.questions]).toEqual([[], [], []]);
  });

  const joined = (other: string) => ({
    records: [red, { face: "0#1", fill: other }],
    before: new Map([
      ["0#0", shape(0, 0, 45, 20)],
      ["0#1", shape(55, 0, 45, 20)],
    ]),
    faces: [face("0#0", 0, 0, 100, 20)],
    opened: none,
  });
  it("joined faces of one color need no answer; two colors do", () => {
    expect(faceSuccession(joined("red")).next).toEqual([red]);
    const asked = faceSuccession(joined("blue"));
    expect(asked.questions).toMatchObject([
      { kind: "merged", to: ["0#0"], paints: ["red", "blue"] },
    ]);
    expect(asked.waiting).toHaveLength(2);
    const id = asked.questions[0]!.id;
    expect(
      faceSuccession({ ...joined("blue"), answers: { [id]: "blue" } }).next,
    ).toEqual([{ face: "0#0", fill: "blue" }]);
  });

  it("the one unpainted face that took its place gets the paint", () => {
    const at = (faces: ReturnType<typeof face>[]) =>
      faceSuccession({
        records: [{ face: "0-1#0", fill: "red" }],
        before: new Map([["0-1#0", shape(0, 0, 20, 20)]]),
        faces,
        opened: none,
      });
    expect(at([face("0#0", 1, 1, 20, 20)]).next).toEqual([red]);
    // A far larger region is not the one that was painted.
    expect(at([face("0#0", 0, 0, 200, 200)]).lost).toHaveLength(1);
  });

  it("an open face takes no paint", () => {
    const out = faceSuccession({
      records: [red],
      before: new Map(),
      faces: [face("0#0", 0, 0, 10, 10)],
      opened: new Set(["0#0"]),
    });
    expect(out.lost).toEqual([red]);
  });
});

describe("edges after an edit", () => {
  const paint = { edge: "0~0", stroke: "red", weight: 2, of: 1 };
  const before = new Map([["0~0", line([0, 0], [100, 0])]]);

  it("one that lies where it did keeps its paint under a new number", () => {
    const out = edgeSuccession({
      records: [paint],
      before,
      edges: [edge("0~0", [100, 0], [100, 90]), edge("0~1", [0, 0], [100, 0])],
    });
    expect(out.next).toEqual([{ ...paint, edge: "0~1", of: 2 }]);
  });

  it("one a path now crosses is split: ask", () => {
    const out = edgeSuccession({
      records: [paint],
      before,
      edges: [edge("0~0", [0, 0], [30, 0]), edge("0~1", [30, 0], [100, 0])],
    });
    expect(out.questions).toMatchObject([
      { kind: "split", target: "edge", to: ["0~0", "0~1"] },
    ]);
  });

  it("one that moved is told by its id while its path has as many edges", () => {
    const moved = edge("0~0", [0, 50], [100, 50]);
    expect(
      edgeSuccession({ records: [paint], before, edges: [moved] }).next,
    ).toEqual([paint]);
    expect(
      edgeSuccession({
        records: [paint],
        before,
        edges: [moved, edge("0~1", [0, 80], [100, 80])],
      }).lost,
    ).toEqual([paint]);
  });
});

describe("a gap no wider than the gap size", () => {
  const gap = (from: P, to: P): PageGap => ({
    id: "0/0",
    input: 0,
    subpath: 0,
    from,
    to,
    dangling: [true, true],
    faceIds: [],
  });
  it("is one whose ends are near each other", () => {
    expect(gapClosure(gap([0, 0], [3, 0]), [], 3)).toEqual({ kind: "join" });
    expect(gapClosure(gap([0, 0], [3, 0]), [], 2)).toBeNull();
    expect(gapClosure(gap([0, 0], [0, 0]), [], 0)).toBeNull();
  });
  it("or whose loose ends both stop near another path", () => {
    const lid = edge("1~0", [-10, -2], [60, -2]);
    expect(gapClosure(gap([0, 0], [50, 0]), [lid], 3)).toEqual({
      kind: "reach",
      from: [0, -2],
      to: [50, -2],
    });
    expect(gapClosure(gap([0, 0], [50, 0]), [lid], 1)).toBeNull();
    // Its own path does not close it.
    const own = edge("0~0", [-10, -2], [60, -2]);
    expect(gapClosure(gap([0, 0], [50, 0]), [own], 3)).toBeNull();
  });
});
