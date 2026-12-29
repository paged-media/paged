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

// The footprint the measures read while a gesture runs (editor ADR 1260).

import { describe, expect, test } from "bun:test";

import type { ElementGeometryItem } from "@paged-media/client";

import {
  carriedBox,
  liveFootprint,
} from "../../../src/panels/geometry/live-footprint";

const item = (
  kind: string,
  bounds: [number, number, number, number],
): ElementGeometryItem =>
  ({
    id: { kind, id: `${kind}-1` },
    pageId: "p1",
    bounds,
    itemTransform: null,
  }) as unknown as ElementGeometryItem;

const box = (top: number, left: number, bottom: number, right: number) => ({
  top,
  left,
  bottom,
  right,
});

describe("liveFootprint", () => {
  test("a page item answers for itself, saved back to front or not", () => {
    const rest = { box: box(0, 0, 10, 20), leaf: null };
    const live = item("rectangle", [5, 6, 15, 26]);
    expect(
      liveFootprint(rest, [item("rectangle", [0, 0, 10, 20])], [live]),
    ).toMatchObject({
      box: box(5, 6, 15, 26),
      leaf: { bounds: [5, 6, 15, 26] },
    });
  });

  test("a group goes along with its own box: moved, and scaled", () => {
    const rest = { box: box(10, 10, 30, 50), leaf: null };
    const at = [item("group", [8, 8, 32, 52])];
    expect(
      liveFootprint(rest, at, [item("group", [18, 28, 42, 72])]).box,
    ).toEqual(box(20, 30, 40, 70));
    expect(
      liveFootprint(rest, at, [item("group", [8, 8, 56, 96])]).box,
    ).toEqual(box(12, 12, 52, 92));
  });

  test("a flat box is moved, not divided by its zero side", () => {
    expect(
      carriedBox(box(5, 0, 5, 100), box(5, 0, 5, 100), box(9, 0, 9, 200)),
    ).toEqual(box(9, 0, 9, 200));
  });
});
