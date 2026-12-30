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

import { describe, expect, it } from "bun:test";

import {
  nearestOnPolyline,
  polylineDistance,
  polylineLength,
} from "../src/index";

describe("a polyline", () => {
  it("the nearest point is found on the right segment", () => {
    const near = nearestOnPolyline(
      [12, 4],
      [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    )!;
    expect(near.point).toEqual([10, 4]);
    expect(near.distance).toBeCloseTo(2, 12);
  });
  it("is a point, or nothing", () => {
    expect(polylineDistance([3, 4], [[0, 0]])).toBe(5);
    expect(polylineDistance([3, 4], [])).toBe(Infinity);
  });

  it("is as long as its segments", () => {
    expect(
      polylineLength([
        [0, 0],
        [3, 4],
        [3, 10],
      ]),
    ).toBe(11);
  });
});
