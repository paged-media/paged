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

// Which handles a box shows, and where (editor ADR 1260).

import { describe, expect, test } from "bun:test";

import {
  HANDLE_HIT_PX,
  handlesOf,
  lineEndsOf,
  lineSlope,
  type PlacedHandle,
} from "../../src/overlays/handle-layout";

const names = (handles: readonly PlacedHandle[]) => handles.map((h) => h.name);
const at = (handles: readonly PlacedHandle[], name: string) =>
  handles.find((h) => h.name === name)!.at;

/** Does a handle's hit square cover the point (page space, unturned)? */
const covered = (
  handles: readonly PlacedHandle[],
  [x, y]: readonly [number, number],
  scale: number,
) => {
  const half = HANDLE_HIT_PX / 2 / scale;
  return handles.some(
    (h) => Math.abs(h.at[0] - x) < half && Math.abs(h.at[1] - y) < half,
  );
};

describe("handlesOf", () => {
  test("a box with room has all eight, on its edges", () => {
    const h = handlesOf({ bounds: [10, 20, 110, 220] }, 1);
    expect(names(h)).toHaveLength(8);
    expect(at(h, "northWest")).toEqual([20, 10]);
    expect(at(h, "east")).toEqual([220, 60]);
  });

  test("a box as small as its handles keeps a body to move it by", () => {
    for (const [w, h, scale] of [
      [16, 8, 1],
      [4, 4, 2],
      [100, 6, 1],
      [30, 30, 0.25],
    ] as const) {
      const box = { bounds: [0, 0, h, w] as [number, number, number, number] };
      const handles = handlesOf(box, scale);
      expect(names(handles)).toContain("southEast");
      expect(covered(handles, [w / 2, h / 2], scale)).toBe(false);
      // Its corners too: a press anywhere on it moves it.
      expect(covered(handles, [w * 0.1, h * 0.1], scale)).toBe(false);
    }
  });

  test("a side with no room for a middle handle has none", () => {
    expect(names(handlesOf({ bounds: [0, 0, 8, 100] }, 1))).toEqual([
      "northWest",
      "north",
      "northEast",
      "southEast",
      "south",
      "southWest",
    ]);
  });

  test("on a turned box the handles stand off along its own axes", () => {
    // A quarter turn about the origin: x → y, y → −x.
    const h = handlesOf(
      { bounds: [0, 0, 8, 100], itemTransform: [0, 1, -1, 0, 0, 0] },
      1,
    );
    const [x, y] = at(h, "north");
    expect(x).toBeCloseTo(6);
    expect(y).toBeCloseTo(50);
  });
});

describe("a line", () => {
  test("has a handle on each end, whichever way it runs", () => {
    expect(lineSlope([0, 0], [100, 40])).toBe("down");
    expect(lineSlope([0, 40], [100, 0])).toBe("up");
    expect(lineSlope([100, 40], [0, 0])).toBe("down");
    expect(lineSlope([5, 5], [5, 5])).toBeNull();
    const box = { bounds: [0, 0, 40, 100] as [number, number, number, number] };
    const down = lineEndsOf(box, "down", 1);
    expect(names(down)).toEqual(["northWest", "southEast"]);
    expect(down.map((h) => h.at)).toEqual([
      [0, 0],
      [100, 40],
    ]);
    const up = lineEndsOf(box, "up", 1);
    expect(names(up)).toEqual(["southWest", "northEast"]);
    expect(up.map((h) => h.at)).toEqual([
      [0, 40],
      [100, 0],
    ]);
  });

  test("a short one can still be taken by its middle", () => {
    const handles = lineEndsOf({ bounds: [5, 0, 5, 10] }, "down", 1);
    expect(covered(handles, [5, 5], 1)).toBe(false);
  });
});
