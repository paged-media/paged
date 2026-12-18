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

// The editor's one reference point (editor ADR 1254): nine origins on the
// item's own turned box, its mirror undone, and a resize that keeps the
// chosen point where it is on the page whatever the turn or the mirror.
// The pure half; the bar-and-inspector proof over the real engine is the
// canvas app's `reference-point-r04.dom.test.tsx`.

import { describe, expect, test } from "bun:test";

import {
  boxReadout,
  createEditorScope,
  decomposeTransform,
  DEFAULT_ORIGIN,
  leafReadout,
  linkedSize,
  moveDelta,
  originFractions,
  originOfKey,
  pageBoxOf,
  REFERENCE_ORIGINS,
  referencePointOf,
  resizedBounds,
  resizedBox,
  setLinkedProportions,
  setReferenceOrigin,
  type ItemTransform,
  type ReferenceLeaf,
} from "../../src";

const IN = 72;
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

/** A transform that turns by `deg` (clockwise on the page) about the
 *  origin, mirrors along x when `flip`, then moves to (tx, ty). */
function turned(deg: number, flip = false, tx = 0, ty = 0): number[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const f = flip ? -1 : 1;
  // M = R · diag(f, 1)
  return [c * f, s * f, -s, c, tx, ty];
}

function apply(m: ItemTransform, x: number, y: number): [number, number] {
  const [a, b, c, d, tx, ty] = m ?? [1, 0, 0, 1, 0, 0];
  return [a! * x + c! * y + tx!, b! * x + d! * y + ty!];
}

describe("the nine origins", () => {
  test("are row-major from the top left, and the default is the top left", () => {
    expect(DEFAULT_ORIGIN).toBe(0);
    expect(REFERENCE_ORIGINS.map(originFractions)).toEqual([
      { fx: 0, fy: 0 },
      { fx: 0.5, fy: 0 },
      { fx: 1, fy: 0 },
      { fx: 0, fy: 0.5 },
      { fx: 0.5, fy: 0.5 },
      { fx: 1, fy: 0.5 },
      { fx: 0, fy: 1 },
      { fx: 0.5, fy: 1 },
      { fx: 1, fy: 1 },
    ]);
    expect(originOfKey("c")).toBe(4);
    expect(originOfKey("se")).toBe(8);
    expect(originOfKey("bogus")).toBeNull();
  });

  test("one store per editor, origin and link kept apart", () => {
    const a = referencePointOf(createEditorScope());
    const b = referencePointOf(createEditorScope());
    setReferenceOrigin(a, 4);
    setLinkedProportions(a, true);
    expect(a.get()).toEqual({ origin: 4, linked: true });
    expect(b.get()).toEqual({ origin: 0, linked: false });
  });
});

describe("the decomposition is the engine's", () => {
  test("a mirror folds into x while the turn is within 90°, else into y", () => {
    expect(decomposeTransform(turned(30, true))).toMatchObject({
      flipH: true,
      flipV: false,
    });
    close(decomposeTransform(turned(30, true)).angleDeg, 30);
    const h = decomposeTransform([-1, 0, 0, 1, 0, 0]);
    expect(h).toMatchObject({ flipH: true, flipV: false });
    close(h.angleDeg, 0);
    const v = decomposeTransform([1, 0, 0, -1, 0, 0]);
    expect(v).toMatchObject({ flipH: false, flipV: true });
    close(Math.abs(v.angleDeg), 0);
  });
});

describe("R04's numbers: a 6.8 in frame resized to 4.8 in", () => {
  const leaf: ReferenceLeaf = {
    // top, left, bottom, right: 3.555 in from the left, 6.8 × 2 in.
    bounds: [IN, 3.555 * IN, 3 * IN, (3.555 + 6.8) * IN],
    transform: null,
  };

  test("about the centre, the left edge moves to 4.555 in", () => {
    const b = resizedBounds(4, leaf, 4.8 * IN, 2 * IN)!;
    close(b[1] / IN, 4.555);
    close((b[3] - b[1]) / IN, 4.8);
  });

  test("about every origin the chosen point stays and the width is 4.8 in", () => {
    for (const origin of REFERENCE_ORIGINS) {
      const before = leafReadout(origin, leaf);
      const b = resizedBounds(origin, leaf, 4.8 * IN, 2 * IN)!;
      const after = leafReadout(origin, { ...leaf, bounds: b });
      close(after.x, before.x);
      close(after.y, before.y);
      close(after.width / IN, 4.8);
      const { fx } = originFractions(origin);
      close(b[1] / IN, 3.555 + fx * 2);
    }
  });

  test("turned, mirrored or both, the point stays on the page and the size is the item's own", () => {
    for (const [deg, flip] of [
      [90, false],
      [30, false],
      [0, true],
      [-120, true],
    ] as const) {
      const m = turned(deg, flip, 300, 200);
      const item: ReferenceLeaf = { ...leaf, transform: m };
      for (const origin of REFERENCE_ORIGINS) {
        const before = leafReadout(origin, item);
        close(before.width / IN, 6.8);
        close(before.height / IN, 2);
        const b = resizedBounds(origin, item, 4.8 * IN, 2 * IN)!;
        const after = leafReadout(origin, { ...item, bounds: b });
        close(after.x, before.x);
        close(after.y, before.y);
        close(after.width / IN, 4.8);
      }
    }
  });

  test("a mirrored item's top left is the top left the user sees", () => {
    // Mirrored about its own middle: same page box, sides swapped inside.
    const mid = (3.555 + 3.4) * IN * 2;
    const item: ReferenceLeaf = { ...leaf, transform: [-1, 0, 0, 1, mid, 0] };
    const page = pageBoxOf(item);
    const r = leafReadout(0, item);
    close(r.x, page.left);
    close(r.y, page.top);
    expect(r.flipH).toBe(true);
    // The inner corner that is at the top left on the page.
    const inner = apply(item.transform, item.bounds[3]!, item.bounds[0]!);
    close(inner[0], page.left);
  });

  test("linked proportions: the height follows the width's ratio", () => {
    const r = leafReadout(4, leaf);
    const size = linkedSize(r, 4.8 * IN, null, true);
    close(size.width / IN, 4.8);
    close(size.height / IN, (2 * 4.8) / 6.8);
    expect(linkedSize(r, 4.8 * IN, null, false).height).toBe(r.height);
    const byH = linkedSize(r, null, 1 * IN, true);
    close(byH.width / IN, 3.4);
  });

  test("a sheared item reads its page box and does not resize in its own axes", () => {
    const sheared: ReferenceLeaf = { ...leaf, transform: [1, 0, 0.3, 1, 0, 0] };
    const r = leafReadout(0, sheared);
    expect(r.own).toBe(false);
    expect(resizedBounds(0, sheared, 4.8 * IN, 2 * IN)).toBeNull();
  });
});

describe("a page box (several objects, a group)", () => {
  const box = { top: 10, left: 20, bottom: 110, right: 220 };

  test("reads and resizes about the chosen point of the page box", () => {
    expect(boxReadout(4, box)).toMatchObject({
      x: 120,
      y: 60,
      width: 200,
      height: 100,
      own: false,
    });
    expect(resizedBox(4, box, 100, 50)).toEqual({
      top: 35,
      left: 70,
      bottom: 85,
      right: 170,
    });
    expect(moveDelta(boxReadout(8, box), 300, null)).toEqual([80, 0]);
  });
});
